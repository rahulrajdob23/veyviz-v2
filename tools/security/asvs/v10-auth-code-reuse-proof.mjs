#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const repoRoot = process.cwd();
const webRequire = createRequire(path.join(repoRoot, 'apps', 'web', 'package.json'));
const { chromium, request: playwrightRequest } = webRequire('@playwright/test');

function parseArgs(argv) {
  const outArg = argv.find((arg) => arg.startsWith('--out='));
  return {
    json: argv.includes('--json'),
    outPath:
      outArg?.slice('--out='.length) ??
      path.join(
        repoRoot,
        'docs',
        'security',
        'asvs',
        'v5.0.0-L2',
        'evidence',
        'v10-auth-code-reuse-proof.json',
      ),
    baseUrl: process.env.ASVS_BASE_URL || 'https://hub.localtest.me',
    keycloakPublicBaseUrl:
      process.env.KEYCLOAK_PUBLIC_BASE_URL || 'https://hub.localtest.me/keycloak',
    clientId: process.env.KEYCLOAK_CLIENT_ID_WEB || 'hub-web',
    clientSecret:
      process.env.KEYCLOAK_CLIENT_SECRET_WEB ||
      'pm11dYhILa-1mgoFTLpFP3r8IFOrM2MP0GzHenFpySA',
    tenant:
      process.env.ASVS_AUTH_TENANT ||
      process.env.NEXT_PUBLIC_DEFAULT_TENANT ||
      process.env.KEYCLOAK_DEFAULT_TENANT ||
      'demo',
    username: process.env.ASVS_AUTH_USER || 'admin',
    password: process.env.ASVS_AUTH_PASS || 'admin123!',
  };
}

function normalizeBaseUrl(baseUrl) {
  return baseUrl.replace(/\/$/, '');
}

function shouldIgnoreTls(baseUrl) {
  return baseUrl.includes('localtest.me');
}

async function captureAuthorizationCode(options) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ignoreHTTPSErrors: shouldIgnoreTls(options.baseUrl),
  });
  const page = await context.newPage();
  const redirectUri = `${normalizeBaseUrl(options.baseUrl)}/api/auth/callback/keycloak`;
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  const state = crypto.randomBytes(16).toString('hex');
  const nonce = crypto.randomBytes(16).toString('hex');
  const authUrl = new URL(
    `${normalizeBaseUrl(options.keycloakPublicBaseUrl)}/realms/${encodeURIComponent(options.tenant)}/protocol/openid-connect/auth`,
  );
  authUrl.searchParams.set('client_id', options.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid profile email');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  let callbackUrl = '';
  page.on('request', (request) => {
    if (request.url().includes('/api/auth/callback/keycloak')) {
      callbackUrl = request.url();
    }
  });
  await page.route('**/api/auth/callback/keycloak**', (route) => route.abort());

  try {
    await page.goto(authUrl.toString(), { waitUntil: 'domcontentloaded' });
    await page
      .locator('#username, input[name="username"], input[autocomplete="username"]')
      .first()
      .fill(options.username);
    await page
      .locator('#password, input[name="password"], input[type="password"]')
      .first()
      .fill(options.password);
    await page
      .locator('#kc-login, button[type="submit"], input[type="submit"]')
      .first()
      .click();

    for (let attempt = 0; attempt < 20 && !callbackUrl; attempt += 1) {
      await page.waitForTimeout(500);
    }

    if (!callbackUrl) {
      throw new Error(`authorization callback was not captured; finalUrl=${page.url()}`);
    }
    const code = new URL(callbackUrl).searchParams.get('code');
    if (!code) {
      throw new Error(`authorization code missing in callback URL: ${callbackUrl}`);
    }

    return {
      code,
      codeVerifier,
      redirectUri,
      callbackUrl,
      authUrl: authUrl.toString(),
      finalUrl: page.url(),
    };
  } finally {
    await context.close();
    await browser.close();
  }
}

async function exchangeCode(options, proof) {
  const requestContext = await playwrightRequest.newContext({
    ignoreHTTPSErrors: shouldIgnoreTls(options.baseUrl),
  });
  const tokenUrl = `${normalizeBaseUrl(options.keycloakPublicBaseUrl)}/realms/${encodeURIComponent(options.tenant)}/protocol/openid-connect/token`;
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: options.clientId,
    client_secret: options.clientSecret,
    redirect_uri: proof.redirectUri,
    code_verifier: proof.codeVerifier,
    code: proof.code,
  });

  try {
    const first = await requestContext.post(tokenUrl, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: form.toString(),
    });
    const firstBody = await first.text();

    const second = await requestContext.post(tokenUrl, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: form.toString(),
    });
    const secondBody = await second.text();

    return {
      tokenUrl,
      first: {
        status: first.status(),
        ok: first.ok(),
        body: firstBody,
      },
      second: {
        status: second.status(),
        ok: second.ok(),
        body: secondBody,
      },
    };
  } finally {
    await requestContext.dispose();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const proof = await captureAuthorizationCode(options);
  const exchanges = await exchangeCode(options, proof);
  const payload = {
    generated_at_utc: new Date().toISOString(),
    control_id: 'V10.4.2',
    ok:
      exchanges.first.ok &&
      exchanges.first.status === 200 &&
      !exchanges.second.ok &&
      exchanges.second.status === 400 &&
      /invalid_grant/i.test(exchanges.second.body),
    proof: {
      auth_url: proof.authUrl,
      callback_url: proof.callbackUrl,
      final_browser_url: proof.finalUrl,
      token_url: exchanges.tokenUrl,
      first_exchange: exchanges.first,
      second_exchange: exchanges.second,
    },
  };

  fs.writeFileSync(options.outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(
      `${payload.ok ? 'PASS' : 'FAIL'} V10.4.2 first=${exchanges.first.status} second=${exchanges.second.status}`,
    );
  }

  if (!payload.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
