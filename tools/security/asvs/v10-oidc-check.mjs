#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    baseUrl: process.env.ASVS_BASE_URL || 'https://hub.localtest.me',
    username: process.env.ASVS_AUTH_USER || 'admin',
    password: process.env.ASVS_AUTH_PASS || 'admin123!',
    tenant: process.env.ASVS_AUTH_TENANT || 'demo',
  };
}

function repoPath(...segments) {
  return path.join(process.cwd(), ...segments);
}

function run(command) {
  const result = spawnSync(command, {
    cwd: process.cwd(),
    shell: true,
    encoding: 'utf8',
    env: process.env,
  });

  return {
    ok: result.status === 0,
    detail: result.status === 0 ? 'passed' : (result.stderr || result.stdout || '').trim(),
  };
}

function hasProviderChecks(source) {
  return (
    source.includes("checks: ['pkce', 'state', 'nonce']") ||
    source.includes('checks: ["pkce", "state", "nonce"]')
  );
}

function parseJsonPayload(stdout, stderr) {
  const trimmed = (stdout || '').trim();
  if (!trimmed) {
    throw new Error(stderr?.trim() || 'command did not produce JSON output');
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error(stderr?.trim() || trimmed);
  }
}

function hasServerSideTokenProxy(source) {
  const resolvesTokenViaJwt = /getToken\(\s*{\s*req,\s*secret:\s*process\.env\.NEXTAUTH_SECRET\s*}\s*\)/s.test(
    source,
  );
  const resolvesTokenViaSessionStore =
    /requireRequestAuth\(\s*req\s*\)/s.test(source) &&
    /auth\.accessToken/.test(source);
  const forwardsBearer = /upstreamHeaders\.set\(\s*['"]Authorization['"]\s*,\s*`Bearer \$\{accessToken\}`\s*\)/s.test(
    source,
  );
  return (resolvesTokenViaJwt || resolvesTokenViaSessionStore) && forwardsBearer;
}

function hasSensitiveTokenFields(value) {
  if (!value || typeof value !== 'object') return false;

  if (Array.isArray(value)) {
    return value.some((entry) => hasSensitiveTokenFields(entry));
  }

  for (const [key, nested] of Object.entries(value)) {
    if (key === 'accessToken' || key === 'refreshToken' || key === 'idToken') {
      return true;
    }
    if (hasSensitiveTokenFields(nested)) {
      return true;
    }
  }

  return false;
}

function browserLogin(options) {
  const result = spawnSync(
    'node tools/security/asvs/oidc-browser-session.mjs --json',
    {
      cwd: process.cwd(),
      shell: true,
      encoding: 'utf8',
      env: {
        ...process.env,
        ASVS_BASE_URL: options.baseUrl,
        ASVS_AUTH_USER: options.username,
        ASVS_AUTH_PASS: options.password,
        ASVS_AUTH_TENANT: options.tenant,
      },
    },
  );

  const payload = parseJsonPayload(result.stdout || '', result.stderr || '');
  if (result.status !== 0 || payload.ok === false) {
    throw new Error(payload.error || result.stderr?.trim() || 'browser login helper failed');
  }
  return payload;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const nextAuthSource = fs.readFileSync(
    repoPath('apps', 'web', 'pages', 'api', 'auth', '[...nextauth].ts'),
    'utf8',
  );
  const bffSource = fs.readFileSync(
    repoPath('apps', 'web', 'app', 'web-api', '[...path]', 'route.ts'),
    'utf8',
  );
  const keycloakSource = fs.readFileSync(
    repoPath('apps', 'web', 'lib', 'auth', 'keycloak.ts'),
    'utf8',
  );
  const realm = JSON.parse(
    fs.readFileSync(repoPath('keycloak', 'realm-demo.json'), 'utf8').replace(/^\uFEFF/, ''),
  );
  const hubWebClient = (realm.clients ?? []).find((client) => client.clientId === 'hub-web');

  const results = [];

  try {
    const browserSession = browserLogin(options);
    const tokensOnlyServerSide = !hasSensitiveTokenFields(browserSession.session);
    const bffUsesServerToken = hasServerSideTokenProxy(bffSource);

    results.push({
      name: 'bff.tokens.server-only',
      ok: Boolean(browserSession.session?.user) && tokensOnlyServerSide && bffUsesServerToken,
      detail:
        Boolean(browserSession.session?.user) && tokensOnlyServerSide && bffUsesServerToken
          ? 'Session payload omits OAuth tokens and the BFF injects the bearer token server-side.'
          : 'Session payload leaked tokens or the BFF no longer proxies the bearer token server-side.',
    });
  } catch (error) {
    results.push({
      name: 'bff.tokens.server-only',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  results.push({
    name: 'oauth.client.pkce-state-nonce',
    ok: hasProviderChecks(nextAuthSource),
    detail: hasProviderChecks(nextAuthSource)
      ? 'NextAuth Keycloak provider requires pkce, state, and nonce.'
      : 'NextAuth Keycloak provider is missing one or more of pkce/state/nonce checks.',
  });

  const jwtValidation = run(
    'pnpm --filter @veyviz/api-gateway test -- auth/oidc.guard.spec.ts',
  );
  results.push({
    name: 'resource-server.jwt.audience-bound',
    ok: jwtValidation.ok,
    detail:
      jwtValidation.detail ||
      'OIDC guard tests verify issuer, audience, and algorithm constraints.',
  });

  const userSubIdentity =
    nextAuthSource.includes('id: profile.sub') &&
    !nextAuthSource.includes('CredentialsProvider(');
  results.push({
    name: 'oidc.client.user.sub-identity',
    ok: userSubIdentity,
    detail: userSubIdentity
      ? 'NextAuth derives the relying-party user id from the stable sub claim.'
      : 'Stable sub-based identity mapping is not evidenced for all login paths.',
  });

  const passwordGrantDisabled =
    !nextAuthSource.includes('CredentialsProvider(') &&
    hubWebClient?.directAccessGrantsEnabled === false;
  results.push({
    name: 'oauth.client.password-grant.disabled',
    ok: passwordGrantDisabled,
    detail: passwordGrantDisabled
      ? 'The interactive hub-web client no longer exposes the password grant in code or in the checked-in Keycloak client config.'
      : 'The interactive hub-web client still exposes a credentials/password-grant path.',
  });

  const redirectAllowlist =
    Array.isArray(hubWebClient?.redirectUris) &&
    hubWebClient.redirectUris.length > 0 &&
    hubWebClient.redirectUris.every(
      (uri) => typeof uri === 'string' && !uri.includes('*'),
    );
  results.push({
    name: 'keycloak.redirect-uri.allowlist',
    ok: redirectAllowlist,
    detail: redirectAllowlist
      ? 'hub-web redirect URIs are pre-registered exact values without wildcards.'
      : 'hub-web redirect URI allowlist is missing or contains wildcard values.',
  });

  const confidentialBackchannel =
    hubWebClient?.publicClient === false &&
    hubWebClient?.clientAuthenticatorType === 'client-secret' &&
    nextAuthSource.includes('clientSecret') &&
    /client_secret:\s*config\.clientSecret/.test(keycloakSource);
  results.push({
    name: 'keycloak.confidential-client.backchannel-auth',
    ok: confidentialBackchannel,
    detail: confidentialBackchannel
      ? 'hub-web is a confidential client and server-side token refresh uses the client secret.'
      : 'Confidential client authentication for backchannel requests is not fully evidenced.',
  });

  const refreshRotation = realm.revokeRefreshToken === true;
  results.push({
    name: 'keycloak.refresh-token.rotation',
    ok: refreshRotation,
    detail: refreshRotation
      ? 'The checked-in Keycloak realm enables refresh token rotation and replay invalidation.'
      : 'The checked-in Keycloak realm does not enable refresh token rotation.',
  });

  const payload = {
    suite: 'asvs-v10-oidc',
    generatedAtUtc: new Date().toISOString(),
    results,
  };

  const failed = results.some((result) => !result.ok);
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
    process.exit(failed ? 1 : 0);
  }

  for (const result of results) {
    console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name} - ${result.detail}`);
  }
  if (failed) {
    process.exit(1);
  }
}

main();
