#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? '1';

function parseArgs(argv) {
  const hubBase = process.env.HARDENING_HUB_BASE || 'https://hub.localtest.me';
  const parsed = {
    profile: 'local',
    runtime: false,
    json: false,
    envFile: '',
    hubBase,
    gatewayBase:
      process.env.HARDENING_GATEWAY_BASE || `${hubBase.replace(/\/$/, '')}/connector-api`,
  };

  for (const arg of argv) {
    if (arg === '--runtime') parsed.runtime = true;
    if (arg === '--json') parsed.json = true;
    if (arg.startsWith('--profile=')) parsed.profile = arg.split('=')[1] || 'local';
    if (arg.startsWith('--env-file=')) parsed.envFile = arg.split('=')[1] || '';
    if (arg.startsWith('--hub-base=')) parsed.hubBase = arg.split('=')[1] || parsed.hubBase;
    if (arg.startsWith('--gateway-base=')) {
      parsed.gatewayBase = arg.split('=')[1] || parsed.gatewayBase;
    }
  }

  return parsed;
}

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`env file not found: ${filePath}`);
  }
  const text = fs.readFileSync(filePath, 'utf8');
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    map.set(key, value);
  }
  return map;
}

function getEnvValue(key, envMap) {
  const processValue = process.env[key];
  if (typeof processValue === 'string' && processValue.trim()) {
    return processValue.trim();
  }
  return (envMap.get(key) || '').trim();
}

function getEnvValueWithSource(key, envMap) {
  const processValue = process.env[key];
  if (typeof processValue === 'string' && processValue.trim()) {
    return { value: processValue.trim(), source: 'process' };
  }
  const fileValue = (envMap.get(key) || '').trim();
  return { value: fileValue, source: fileValue ? 'file' : 'missing' };
}

function hasAny(text, snippets) {
  return snippets.some((snippet) => text.includes(snippet));
}

function isWeakSecret(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase();
  if (!normalized) return true;
  const weakPatterns = [
    '__replace',
    'replace_with',
    'set_at_',
    'change-me',
    'local-dev',
    'example',
    'token-for-',
  ];
  return weakPatterns.some((pattern) => normalized.includes(pattern));
}

function addResult(results, name, ok, detail) {
  results.push({ name, ok, detail });
}

async function runtimeChecks(results, hubBase, gatewayBase) {
  async function requestRaw(url, method) {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    return await new Promise((resolve, reject) => {
      const req = client.request(
        target,
        {
          method,
          rejectUnauthorized: process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
        },
        (response) => {
          response.resume();
          response.on('end', () => resolve(response));
        },
      );
      req.on('error', reject);
      req.end();
    });
  }

  async function check(name, url, expectedStatuses, init = {}) {
    try {
      const response = await fetch(url, { redirect: 'manual', ...init });
      const ok = expectedStatuses.includes(response.status);
      addResult(
        results,
        name,
        ok,
        `status=${response.status}, expected=${expectedStatuses.join('/')}`,
      );
      return response;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addResult(
        results,
        name,
        false,
        `status=unreachable, expected=${expectedStatuses.join('/')}, error=${message}`,
      );
      return null;
    }
  }

  await check('runtime.gateway.healthz', `${gatewayBase}/api/healthz`, [200]);
  await check('runtime.edge.healthz', `${hubBase}/api/healthz`, [200]);
  await check('runtime.edge.api.protected.block', `${hubBase}/api/iam/roles`, [404]);
  await check(
    'runtime.edge.ingest-bootstrap.https-only',
    `${hubBase}/ingest-bootstrap/api/service-clients/bootstrap-cert`,
    [400, 401, 405],
    { method: 'GET' },
  );
  await check(
    'runtime.edge.ingest-api.mtls-protected',
    `${hubBase}/ingest-api/api/media/alerts`,
    [401],
    { method: 'POST' },
  );
  await check('runtime.edge.web-api.redirect', `${hubBase}/web-api/iam/roles`, [302, 307]);
  await check('runtime.query-token.block', `${hubBase}/web-api/alerts?access_token=blocked`, [400]);

  await check(
    'runtime.keycloak.admin.blocked',
    `${hubBase}/keycloak/admin/master/console/`,
    [403, 404],
  );
  await check(
    'runtime.keycloak.realm.reachable',
    `${hubBase}/keycloak/realms/demo/.well-known/openid-configuration`,
    [200],
  );
  await check('runtime.edge.api.docs.block', `${hubBase}/api/docs`, [404]);
  await check('runtime.edge.api.metrics.block', `${hubBase}/api/metrics`, [404]);

  const appRoute = await check('runtime.app.route.redirect', `${hubBase}/settings`, [302, 307]);
  const appFrameHeader = appRoute?.headers?.get('x-frame-options') || '';
  addResult(
    results,
    'runtime.app.frame.deny',
    appFrameHeader.toUpperCase() === 'DENY',
    `x-frame-options=${appFrameHeader || 'missing'}`,
  );
  const appCspHeader = appRoute?.headers?.get('content-security-policy') || '';
  addResult(
    results,
    'runtime.app.csp.present',
    appCspHeader.includes("object-src 'none'") && appCspHeader.includes("base-uri 'none'"),
    `content-security-policy=${appCspHeader || 'missing'}`,
  );
  addResult(
    results,
    'runtime.app.csp.frame-ancestors',
    appCspHeader.includes("frame-ancestors 'none'"),
    `content-security-policy=${appCspHeader || 'missing'}`,
  );
  try {
    const response = await requestRaw(`${hubBase}/`, 'TRACE');
    addResult(
      results,
      'runtime.trace.blocked',
      [405, 404].includes(response.statusCode || 0),
      `status=${response.statusCode || 'missing'}, expected=405/404`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addResult(
      results,
      'runtime.trace.blocked',
      false,
      `status=unreachable, expected=405/404, error=${message}`,
    );
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const envFileName = args.envFile || (args.profile === 'prod' ? '.env.vm' : '.env.local.vm');
  const envPath = path.join(repoRoot, envFileName);
  const caddyPath = path.join(repoRoot, 'docker', 'caddy', 'Caddyfile');
  const composePath = path.join(repoRoot, 'docker-compose.vm.yml');
  const env = parseEnvFile(envPath);
  const caddy = fs.readFileSync(caddyPath, 'utf8');
  const compose = fs.readFileSync(composePath, 'utf8');
  const results = [];

  addResult(
    results,
    'caddy.mode-b.api.block',
    hasAny(caddy, ['handle /api/* {', 'respond "Unrouted API path" 404']),
    'Mode B block should exist for edge /api/*',
  );
  addResult(
    results,
    'caddy.mode-b.public.api.health',
    hasAny(caddy, ['handle /api/health* {', 'handle /api/healthz* {']),
    'Public health routes should stay exposed on edge',
  );
  addResult(
    results,
    'caddy.mode-b.public.api.legal.current',
    caddy.includes('handle /api/legal/public/current* {'),
    'Public legal document metadata should be explicitly exposed before the edge /api/* block',
  );
  addResult(
    results,
    'caddy.ingest.routes.present',
    hasAny(caddy, [
      'handle /ingest-bootstrap/* {',
      'handle /ingest-api/* {',
      'x-machine-ingress-kind "service-client"',
    ]),
    'External ingest bootstrap and mTLS routes should be explicitly defined at the edge',
  );
  addResult(
    results,
    'caddy.client-ca.bundle',
    caddy.includes('trust_pool file /run/device-ca/client-ca-bundle.crt'),
    'Caddy should trust the combined client CA bundle for device and service-client mTLS',
  );
  addResult(
    results,
    'caddy.mode-b.public.api.docs.blocked',
    !caddy.includes('handle /api/docs* {'),
    'Swagger docs should not be publicly exposed at edge',
  );
  addResult(
    results,
    'caddy.mode-b.public.api.metrics.blocked',
    !caddy.includes('handle /api/metrics* {'),
    'Prometheus metrics should not be publicly exposed at edge',
  );
  addResult(
    results,
    'caddy.keycloak.admin.blocked',
    hasAny(caddy, ['@app_keycloak_admin_console', 'respond "Forbidden" 403']),
    'Keycloak admin console should be blocked on public edge',
  );
  addResult(
    results,
    'caddy.keycloak.admin.host.restricted',
    hasAny(caddy, [
      '{$KEYCLOAK_ADMIN_PUBLIC_HOST',
      'basic_auth {',
      '{$KEYCLOAK_ADMIN_BASIC_AUTH_USER}',
      '{$KEYCLOAK_ADMIN_BASIC_AUTH_HASH}',
    ]),
    'Dedicated Keycloak admin host should be protected by a separate basic-auth gate',
  );
  addResult(
    results,
    'caddy.keycloak.frame.override',
    hasAny(caddy, [
      'handle /keycloak* {',
      "header_down Content-Security-Policy \"frame-ancestors 'self'",
      'header_down -X-Frame-Options',
    ]),
    'Keycloak iframe override should be present via CSP frame-ancestors and X-Frame-Options removal',
  );
  addResult(
    results,
    'caddy.non-keycloak.frame.deny',
    caddy.includes('X-Frame-Options "DENY"'),
    'App routes should deny framing',
  );
  addResult(
    results,
    'caddy.security.headers.hsts',
    caddy.includes('Strict-Transport-Security'),
    'Strict-Transport-Security should be configured',
  );
  addResult(
    results,
    'caddy.security.headers.nosniff',
    caddy.includes('X-Content-Type-Options'),
    'X-Content-Type-Options should be configured',
  );
  addResult(
    results,
    'caddy.security.headers.referrer-policy',
    caddy.includes('Referrer-Policy'),
    'Referrer-Policy should be configured',
  );
  addResult(
    results,
    'caddy.security.headers.permissions-policy',
    caddy.includes('Permissions-Policy'),
    'Permissions-Policy should be configured',
  );
  addResult(
    results,
    'caddy.security.headers.csp',
    hasAny(caddy, ['Content-Security-Policy', "object-src 'none'", "base-uri 'none'"]),
    'Content-Security-Policy should define base-uri none and object-src none',
  );
  addResult(
    results,
    'caddy.security.headers.csp.frame-ancestors',
    caddy.includes("frame-ancestors 'none'") && caddy.includes("frame-ancestors 'self'"),
    'CSP should deny framing by default and explicitly scope Keycloak framing',
  );
  addResult(
    results,
    'caddy.tls.protocols',
    caddy.includes('protocols tls1.2 tls1.3'),
    'TLS should explicitly pin TLS 1.2 and TLS 1.3',
  );
  addResult(
    results,
    'caddy.tls.ciphers',
    caddy.includes('ciphers TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384'),
    'TLS cipher suites should be explicitly pinned to recommended forward-secret suites',
  );
  addResult(
    results,
    'caddy.trace.blocked',
    hasAny(caddy, ['@trace method TRACE', 'respond @trace "TRACE disabled" 405']),
    'TRACE method should be explicitly disabled',
  );
  addResult(
    results,
    'compose.mediamtx.localhost.bindings',
    hasAny(compose, [
      '127.0.0.1:8554:8554/tcp',
      '127.0.0.1:8888:8888/tcp',
      '127.0.0.1:8889:8889/tcp',
      '127.0.0.1:8000:8000/udp',
    ]),
    'Media ports should bind to localhost only in local profile',
  );

  const requireFlag = (key, expected, rationale) => {
    const actual = getEnvValue(key, env);
    addResult(
      results,
      `env.${key}`,
      actual.toLowerCase() === String(expected).toLowerCase(),
      `${rationale}; actual=${actual || 'missing'}`,
    );
  };

  requireFlag(
    'BFF_ENFORCE_BROWSER_ONLY',
    'true',
    'Browser should be forced through /web-api in Mode B',
  );
  requireFlag(
    'IAM_ALLOW_LEGACY_PERMISSION_KEYS',
    'false',
    'Legacy permission keys must stay disabled',
  );
  requireFlag(
    'IAM_ENABLE_PERMISSION_ALIASES',
    args.profile === 'prod' ? 'true' : 'false',
    'Permission alias policy should match profile',
  );

  const cors = getEnvValue('CORS_ALLOWED_ORIGINS', env);
  addResult(
    results,
    'env.CORS_ALLOWED_ORIGINS',
    cors.startsWith('https://') && !cors.includes('*'),
    `should be explicit https origin; actual=${cors || 'missing'}`,
  );
  const trustedProxyCidrs = getEnvValue('API_TRUSTED_PROXY_CIDRS', env);
  addResult(
    results,
    'env.API_TRUSTED_PROXY_CIDRS',
    args.profile === 'local'
      ? !trustedProxyCidrs || !trustedProxyCidrs.includes('*')
      : !!trustedProxyCidrs && !trustedProxyCidrs.includes('*'),
    args.profile === 'local'
      ? `local profile may omit trusted proxy CIDRs when traffic is direct; actual=${trustedProxyCidrs || 'missing'}`
      : `should list explicit trusted proxy CIDRs; actual=${trustedProxyCidrs || 'missing'}`,
  );
  const internalServiceToken = getEnvValue('INTERNAL_SERVICE_TOKEN', env);
  addResult(
    results,
    'env.INTERNAL_SERVICE_TOKEN.strength',
    !isWeakSecret(internalServiceToken),
    'must not be empty/placeholder/default-like',
  );
  const metricsToken = getEnvValue('METRICS_INTERNAL_TOKEN', env);
  addResult(
    results,
    'env.METRICS_INTERNAL_TOKEN.strength',
    !isWeakSecret(metricsToken),
    'must not be empty/placeholder/default-like',
  );
  addResult(
    results,
    'env.METRICS_INTERNAL_TOKEN.separate',
    Boolean(metricsToken) && metricsToken !== internalServiceToken,
    'must be dedicated and different from INTERNAL_SERVICE_TOKEN',
  );
  const mediaPublishPass = getEnvValue('MEDIA_MTX_PUBLISH_PASS', env);
  const mediaReadPass = getEnvValue('MEDIA_MTX_READ_PASS', env);
  addResult(
    results,
    'env.MEDIA_MTX_PUBLISH_PASS.strength',
    !isWeakSecret(mediaPublishPass) && mediaPublishPass.length >= 12,
    'publish pass should be strong',
  );
  addResult(
    results,
    'env.MEDIA_MTX_READ_PASS.strength',
    !isWeakSecret(mediaReadPass) && mediaReadPass.length >= 12,
    'read pass should be strong',
  );

  if (args.profile === 'prod') {
    requireFlag(
      'DEVICE_MTLS_ENFORCE',
      'true',
      'Device certificate endpoints should enforce mTLS in prod profile',
    );
    requireFlag(
      'IAM_ALLOW_ADMIN_IAM_BOOTSTRAP',
      'false',
      'IAM bootstrap bypass must be disabled by default in prod profile',
    );
    requireFlag('VAULT_MOCK', 'false', 'Vault mock mode must be disabled in prod profile');

    const snapshotHosts = getEnvValue('ALERT_SNAPSHOT_ALLOWED_HOSTS', env);
    addResult(
      results,
      'env.ALERT_SNAPSHOT_ALLOWED_HOSTS',
      !!snapshotHosts && !snapshotHosts.includes('*'),
      `must list explicit allowed hosts; actual=${snapshotHosts || 'missing'}`,
    );

    const appHost = getEnvValue('APP_HOST', env).toLowerCase();
    addResult(
      results,
      'env.APP_HOST.not-localtest',
      !!appHost && !appHost.includes('localtest.me'),
      `production host should not be localtest; actual=${appHost || 'missing'}`,
    );

    const caddyTls = getEnvValue('CADDY_TLS', env).toLowerCase();
    addResult(
      results,
      'env.CADDY_TLS.not-internal',
      caddyTls === '' || caddyTls === 'tls',
      `prod should not use internal CA; actual=${caddyTls || 'empty (acme auto)'}`,
    );
    const keycloakAdminPublicHost = getEnvValue('KEYCLOAK_ADMIN_PUBLIC_HOST', env).toLowerCase();
    addResult(
      results,
      'env.KEYCLOAK_ADMIN_PUBLIC_HOST.present',
      !!keycloakAdminPublicHost,
      `admin host should be configured; actual=${keycloakAdminPublicHost || 'missing'}`,
    );
    addResult(
      results,
      'env.KEYCLOAK_ADMIN_PUBLIC_HOST.distinct',
      !!keycloakAdminPublicHost && keycloakAdminPublicHost !== appHost,
      `admin host should differ from APP_HOST; actual=${keycloakAdminPublicHost || 'missing'}`,
    );
    const keycloakAdminAllowedIps = getEnvValue('KEYCLOAK_ADMIN_ALLOWED_IPS', env);
    const keycloakAdminBasicAuthUser = getEnvValue('KEYCLOAK_ADMIN_BASIC_AUTH_USER', env);
    const keycloakAdminBasicAuthHash = getEnvValue('KEYCLOAK_ADMIN_BASIC_AUTH_HASH', env);
    const keycloakAdminEnforceIpAllowlist = getEnvValue(
      'KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST',
      env,
    ).toLowerCase();
    addResult(
      results,
      'env.KEYCLOAK_ADMIN_BASIC_AUTH_USER.present',
      !!keycloakAdminBasicAuthUser,
      `admin basic-auth username should be configured; actual=${keycloakAdminBasicAuthUser || 'missing'}`,
    );
    addResult(
      results,
      'env.KEYCLOAK_ADMIN_BASIC_AUTH_HASH.present',
      !!keycloakAdminBasicAuthHash,
      `admin basic-auth hash should be configured; actual=${keycloakAdminBasicAuthHash || 'missing'}`,
    );
    addResult(
      results,
      'env.KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST.boolean',
      keycloakAdminEnforceIpAllowlist === 'true' || keycloakAdminEnforceIpAllowlist === 'false',
      `must be explicitly true or false; actual=${keycloakAdminEnforceIpAllowlist || 'missing'}`,
    );
    addResult(
      results,
      'env.KEYCLOAK_ADMIN_ALLOWED_IPS',
      keycloakAdminEnforceIpAllowlist !== 'true' ||
        (!!keycloakAdminAllowedIps &&
          !keycloakAdminAllowedIps.includes('*') &&
          !keycloakAdminAllowedIps.includes('0.0.0.0/0') &&
          !keycloakAdminAllowedIps.includes('::/0')),
      keycloakAdminEnforceIpAllowlist === 'true'
        ? `must list explicit allowed admin source CIDRs when enabled; actual=${keycloakAdminAllowedIps || 'missing'}`
        : `optional while disabled; actual=${keycloakAdminAllowedIps || 'missing'}`,
    );

    const prodSecrets = [
      'INTERNAL_SERVICE_TOKEN',
      'NEXTAUTH_SECRET',
      'KEYCLOAK_CLIENT_SECRET_WEB',
      'KEYCLOAK_ADMIN_PASSWORD',
      'KEYCLOAK_ADMIN_BASIC_AUTH_HASH',
      'REDIS_PASSWORD',
      'REDIS_OCCUPANCY_WRITER_PASSWORD',
      'TURN_PASS',
    ];
    for (const key of prodSecrets) {
      const { value, source } = getEnvValueWithSource(key, env);
      const allowPlaceholderInFileOnly = source === 'file' && isWeakSecret(value);
      addResult(
        results,
        `env.${key}.strength`,
        allowPlaceholderInFileOnly || !isWeakSecret(value),
        allowPlaceholderInFileOnly
          ? 'placeholder in env file; runtime secret injection required'
          : 'must not be empty/placeholder/default-like',
      );
    }

    const authRedisSecret = getEnvValueWithSource('AUTH_REDIS_PASSWORD', env);
    if (authRedisSecret.value) {
      const allowPlaceholderInFileOnly =
        authRedisSecret.source === 'file' && isWeakSecret(authRedisSecret.value);
      addResult(
        results,
        'env.AUTH_REDIS_PASSWORD.strength',
        allowPlaceholderInFileOnly || !isWeakSecret(authRedisSecret.value),
        allowPlaceholderInFileOnly
          ? 'placeholder in env file; runtime secret injection required'
          : 'must not be placeholder/default-like when configured',
      );
    } else {
      addResult(
        results,
        'env.AUTH_REDIS_PASSWORD.fallback',
        true,
        'not set; runtime renderer falls back to REDIS_PASSWORD for migration compatibility',
      );
    }
  } else {
    const localMtls = getEnvValue('DEVICE_MTLS_ENFORCE', env).toLowerCase();
    addResult(
      results,
      'env.DEVICE_MTLS_ENFORCE.local',
      localMtls === 'false' || localMtls === 'true',
      'local profile allows false or true',
    );
  }

  if (args.runtime) {
    await runtimeChecks(results, args.hubBase, args.gatewayBase);
  }

  const payload = {
    suite: 'production-hardening',
    profile: args.profile,
    runtime: args.runtime,
    generatedAtUtc: new Date().toISOString(),
    results: results.map((result) => ({
      name: result.name,
      ok: result.ok,
      detail: result.detail,
    })),
  };

  let failed = false;
  for (const result of results) {
    if (!args.json) {
      const line = `${result.ok ? 'PASS' : 'FAIL'} ${result.name} - ${result.detail}`;
      console.log(line);
    }
    if (!result.ok) failed = true;
  }

  if (failed) {
    if (args.json) {
      console.log(JSON.stringify(payload, null, 2));
    }
    process.exit(1);
  }

  if (args.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(
    `production-hardening-check PASSED profile=${args.profile} runtime=${args.runtime ? 'on' : 'off'}`,
  );
}

main().catch((error) => {
  console.error(`production-hardening-check FAILED: ${error.message}`);
  process.exit(1);
});
