#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

process.env.NODE_TLS_REJECT_UNAUTHORIZED =
  process.env.NODE_TLS_REJECT_UNAUTHORIZED ??
  (String(process.env.ASVS_BASE_URL || 'https://hub.localtest.me').includes('localtest.me')
    ? '0'
    : '1');

function parseArgs(argv) {
  const baseUrl = process.env.ASVS_BASE_URL || 'https://hub.localtest.me';
  return {
    json: argv.includes('--json'),
    baseUrl,
    gatewayBase:
      process.env.ASVS_GATEWAY_BASE ||
      `${baseUrl.replace(/\/$/, '')}/connector-api`,
    username: process.env.ASVS_AUTH_USER || 'admin',
    password: process.env.ASVS_AUTH_PASS || 'admin123!',
    tenant: process.env.ASVS_AUTH_TENANT || 'demo',
  };
}

function detail(status, body) {
  if (!body) return `status=${status}`;
  return `status=${status}, body=${body}`;
}

async function readBody(response) {
  const text = await response.text();
  return text.length > 240 ? `${text.slice(0, 240)}...` : text;
}

function summarizeBody(text) {
  return text.length > 240 ? `${text.slice(0, 240)}...` : text;
}

function parseJsonPayload(stdout, stderr) {
  const trimmed = (stdout || '').trim();
  if (!trimmed) {
    throw new Error(stderr?.trim() || 'browser login helper did not produce JSON');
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

function loginViaBrowser(options) {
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

function isSessionCookieName(name) {
  if (typeof name !== 'string' || !name.length) {
    return false;
  }
  return /^(?:__Host-|__Secure-)?next-auth\.session-token(?:\.\d+)?$/.test(name);
}

function findSessionCookie(cookies) {
  return cookies.find((cookie) => isSessionCookieName(cookie?.name));
}

function hasCookieAttribute(cookie, attribute) {
  if (!cookie) return false;
  switch (attribute) {
    case 'secure':
      return Boolean(cookie.secure);
    case 'httponly':
      return Boolean(cookie.httpOnly);
    case 'samesite':
      return typeof cookie.sameSite === 'string' && cookie.sameSite.length > 0;
    default:
      return false;
  }
}

function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

const FORBIDDEN_AUDIT_KEYS = new Set([
  'password',
  'passphrase',
  'secret',
  'authorization',
  'cookie',
  'id_token',
  'refresh_token',
  'access_token',
  'token',
  'email',
  'phone',
]);

function findForbiddenAuditKeys(value, pathPrefix = 'context') {
  const violations = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      violations.push(...findForbiddenAuditKeys(entry, `${pathPrefix}[${index}]`));
    });
    return violations;
  }
  if (!value || typeof value !== 'object') {
    return violations;
  }
  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.trim().toLowerCase();
    if (FORBIDDEN_AUDIT_KEYS.has(normalized)) {
      violations.push(`${pathPrefix}.${key}`);
    }
    violations.push(...findForbiddenAuditKeys(nested, `${pathPrefix}.${key}`));
  }
  return violations;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const results = [];

  try {
    const browserSession = loginViaBrowser(options);
    const sessionCookie = findSessionCookie(browserSession.cookies ?? []);
    results.push({
      name: 'cookie.session.secure',
      ok: hasCookieAttribute(sessionCookie, 'secure'),
      detail: sessionCookie
        ? `Session cookie secure=${sessionCookie.secure}`
        : 'No session cookie found after browser sign-in.',
    });
    results.push({
      name: 'cookie.session.samesite',
      ok: hasCookieAttribute(sessionCookie, 'samesite'),
      detail: sessionCookie
        ? `Session cookie sameSite=${sessionCookie.sameSite ?? 'missing'}`
        : 'No session cookie found after browser sign-in.',
    });
    results.push({
      name: 'cookie.session.httponly',
      ok: hasCookieAttribute(sessionCookie, 'httponly'),
      detail: sessionCookie
        ? `Session cookie httpOnly=${sessionCookie.httpOnly}`
        : 'No session cookie found after browser sign-in.',
    });

    const csrfBlockResponse = await fetch(`${options.baseUrl}/web-api/alerts`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: browserSession.cookieHeader,
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      },
      body: '{}',
      redirect: 'manual',
    });
    const csrfBlockBody = await readBody(csrfBlockResponse);
    results.push({
      name: 'csrf.cross-site-mutation.blocked',
      ok:
        csrfBlockResponse.status === 403 &&
        csrfBlockBody.includes('cross-site mutation request blocked'),
      detail: detail(csrfBlockResponse.status, csrfBlockBody),
    });

    const fakeJwt = [
      base64UrlJson({ alg: 'HS256', typ: 'JWT' }),
      base64UrlJson({
        iss: `http://localhost:8080/realms/${options.tenant}`,
        sub: 'asvs-runtime-check',
        aud: 'hub-api',
        exp: Math.floor(Date.now() / 1000) + 600,
      }),
      'invalid-signature',
    ].join('.');

    const malformedBearer = await fetch(`${options.gatewayBase}/api/iam/roles`, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${fakeJwt}`,
      },
    });
    const malformedBearerBody = await readBody(malformedBearer);
    results.push({
      name: 'jwt.malformed-bearer.rejected',
      ok: malformedBearer.status === 401,
      detail: detail(malformedBearer.status, malformedBearerBody),
    });

    const auditResponse = await fetch(`${options.baseUrl}/web-api/iam/audit?limit=500`, {
      method: 'GET',
      headers: {
        cookie: browserSession.cookieHeader,
      },
    });
    const auditText = await auditResponse.text();
    const auditSummary = summarizeBody(auditText);
    let auditRecords = [];
    if (auditResponse.status === 200) {
      const auditPayload = JSON.parse(auditText);
      auditRecords = Array.isArray(auditPayload?.data) ? auditPayload.data : [];
    }

    const authReject = auditRecords.find((record) => record?.action === 'auth.bearer.reject');
    const csrfReject = auditRecords.find((record) => record?.action === 'web.bff.csrf.reject');

    results.push({
      name: 'audit.auth-reject.logged',
      ok: Boolean(authReject?.requestId && authReject?.reason),
      detail: authReject
        ? `found auth.bearer.reject requestId=${authReject.requestId ?? 'missing'}`
        : `audit lookup failed: ${detail(auditResponse.status, auditSummary)}`,
    });
    results.push({
      name: 'audit.csrf-reject.logged',
      ok: Boolean(
        csrfReject?.requestId &&
          csrfReject?.sourceIp &&
          csrfReject?.actorId &&
          csrfReject?.decision === 'deny',
      ),
      detail: csrfReject
        ? `found web.bff.csrf.reject actorId=${csrfReject.actorId ?? 'missing'}`
        : `audit lookup failed: ${detail(auditResponse.status, auditSummary)}`,
    });

    const forbiddenAuditPaths = auditRecords.flatMap((record, index) =>
      findForbiddenAuditKeys(
        record?.context && typeof record.context === 'object' ? record.context : {},
        `audit[${index}].context`,
      ),
    );
    results.push({
      name: 'audit.sensitive-context.redacted',
      ok: forbiddenAuditPaths.length === 0,
      detail:
        forbiddenAuditPaths.length === 0
          ? 'Audit contexts do not expose forbidden sensitive keys.'
          : `Forbidden keys found in audit context: ${forbiddenAuditPaths
              .slice(0, 6)
              .join(', ')}`,
    });

    if (!browserSession.session?.user) {
      results.push({
        name: 'session.bootstrap',
        ok: false,
        detail: 'Login succeeded but session payload is missing user details.',
      });
    }
  } catch (error) {
    results.push({
      name: 'runtime.coverage.bootstrap',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const payload = {
    suite: 'asvs-runtime-coverage',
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
