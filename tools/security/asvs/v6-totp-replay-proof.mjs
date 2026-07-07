#!/usr/bin/env node
import crypto from 'node:crypto';

process.env.NODE_TLS_REJECT_UNAUTHORIZED =
  process.env.NODE_TLS_REJECT_UNAUTHORIZED ??
  (String(process.env.ASVS_BASE_URL || 'https://hub.localtest.me').includes('localtest.me')
    ? '0'
    : '1');

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    realm: process.env.ASVS_AUTH_TENANT || 'demo',
    keycloakBase:
      process.env.ASVS_KEYCLOAK_PUBLIC_BASE_URL ||
      process.env.KEYCLOAK_PUBLIC_BASE_URL ||
      'https://auth.hub.localtest.me/keycloak',
    adminRealm: process.env.ASVS_KEYCLOAK_ADMIN_REALM || 'master',
    adminUser: process.env.ASVS_KEYCLOAK_ADMIN_USER || process.env.KEYCLOAK_ADMIN || 'admin',
    adminPassword:
      process.env.ASVS_KEYCLOAK_ADMIN_PASSWORD ||
      process.env.KEYCLOAK_ADMIN_PASSWORD ||
      'Keycloak@2025',
    passwordGrantClientId: process.env.ASVS_KEYCLOAK_PASSWORD_GRANT_CLIENT_ID || 'hub-e2e',
    passwordGrantClientSecret:
      process.env.ASVS_KEYCLOAK_PASSWORD_GRANT_CLIENT_SECRET ||
      process.env.KEYCLOAK_CLIENT_SECRET_E2E ||
      process.env.KEYCLOAK_BOOTSTRAP_CLIENT_SECRET ||
      '',
  };
}

function detail(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return text ? `status=${status}, body=${text}` : `status=${status}`;
}

async function readJson(response) {
  const text = await response.text();
  if (!text) {
    return { text, value: null };
  }
  try {
    return { text, value: JSON.parse(text) };
  } catch {
    return { text, value: null };
  }
}

async function requireOk(response, context) {
  if (response.ok) {
    return response;
  }
  const body = await response.text();
  throw new Error(`${context}: ${detail(response.status, body)}`);
}

function normalizeBase32(input) {
  return input.replace(/=+$/g, '').toUpperCase().replace(/[^A-Z2-7]/g, '');
}

function decodeBase32(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = normalizeBase32(input);
  let bits = '';
  for (const char of cleaned) {
    const index = alphabet.indexOf(char);
    if (index < 0) {
      throw new Error(`invalid base32 character: ${char}`);
    }
    bits += index.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    bytes.push(Number.parseInt(bits.slice(index, index + 8), 2));
  }
  return Buffer.from(bytes);
}

function currentStep(periodSeconds) {
  return Math.floor(Date.now() / 1000 / periodSeconds);
}

async function waitForStableWindow(periodSeconds, minimumSecondsRemaining = 20) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const secondsIntoWindow = nowSeconds % periodSeconds;
  const secondsRemaining = periodSeconds - secondsIntoWindow;
  if (secondsRemaining >= minimumSecondsRemaining) {
    return;
  }
  const waitMs = (secondsRemaining + 1) * 1000;
  await new Promise((resolve) => setTimeout(resolve, waitMs));
}

function generateTotp(secret, periodSeconds = 30, digits = 6) {
  const counter = currentStep(periodSeconds);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto
    .createHmac('sha1', decodeBase32(secret))
    .update(counterBuffer)
    .digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binaryCode = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binaryCode % 10 ** digits).padStart(digits, '0');
}

async function getAdminToken(options) {
  const tokenResponse = await fetch(
    `${options.keycloakBase}/realms/${options.adminRealm}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: 'admin-cli',
        username: options.adminUser,
        password: options.adminPassword,
      }),
    },
  );
  await requireOk(tokenResponse, 'admin token request failed');
  const payload = await tokenResponse.json();
  const token = payload?.access_token;
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error('admin token response did not include access_token');
  }
  return token;
}

async function adminRequest(options, accessToken, pathname, init = {}) {
  const response = await fetch(`${options.keycloakBase}/admin/realms/${options.realm}${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  return response;
}

async function createProofUser(options, accessToken, username, password, totpSecret) {
  const createPayload = {
    username,
    email: username,
    enabled: true,
    emailVerified: true,
    totp: true,
    requiredActions: [],
    credentials: [
      {
        type: 'password',
        value: password,
        temporary: false,
      },
      {
        type: 'otp',
        userLabel: 'asvs-v6-totp-proof',
        credentialData: JSON.stringify({
          subType: 'totp',
          digits: 6,
          counter: 0,
          period: 30,
          algorithm: 'HmacSHA1',
          secretEncoding: 'BASE32',
        }),
        secretData: JSON.stringify({
          value: normalizeBase32(totpSecret),
        }),
      },
    ],
  };

  const createResponse = await adminRequest(options, accessToken, '/users', {
    method: 'POST',
    body: JSON.stringify(createPayload),
  });
  await requireOk(createResponse, 'proof user creation failed');

  const location = createResponse.headers.get('location') ?? '';
  const userId = location.split('/').pop()?.trim();
  if (!userId) {
    throw new Error('proof user creation did not return a user id');
  }

  const readResponse = await adminRequest(options, accessToken, `/users/${userId}`);
  await requireOk(readResponse, 'proof user lookup failed');
  const userRecord = await readResponse.json();
  userRecord.requiredActions = [];

  const updateResponse = await adminRequest(options, accessToken, `/users/${userId}`, {
    method: 'PUT',
    body: JSON.stringify(userRecord),
  });
  await requireOk(updateResponse, 'proof user required-action reset failed');
  return userId;
}

async function deleteProofUser(options, accessToken, userId) {
  if (!userId) return;
  try {
    const deleteResponse = await adminRequest(options, accessToken, `/users/${userId}`, {
      method: 'DELETE',
    });
    if (deleteResponse.status !== 204 && deleteResponse.status !== 404) {
      const body = await deleteResponse.text();
      console.error(`proof user cleanup failed: ${detail(deleteResponse.status, body)}`);
    }
  } catch (error) {
    console.error(
      `proof user cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function readRealm(options, accessToken) {
  const response = await adminRequest(options, accessToken, '');
  await requireOk(response, 'realm lookup failed');
  return response.json();
}

async function passwordGrant(options, username, password, totpCode) {
  const response = await fetch(
    `${options.keycloakBase}/realms/${options.realm}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: options.passwordGrantClientId,
        client_secret: options.passwordGrantClientSecret,
        username,
        password,
        totp: totpCode,
      }),
    },
  );
  const parsed = await readJson(response);
  return {
    status: response.status,
    text: parsed.text,
    value: parsed.value,
  };
}

function summarizeGrantResponse(grantResult) {
  if (grantResult.status === 200) {
    return `status=200, access_token=${Boolean(grantResult.value?.access_token)}, refresh_token=${Boolean(grantResult.value?.refresh_token)}`;
  }
  const error = grantResult.value?.error ?? 'unknown_error';
  const description = grantResult.value?.error_description ?? grantResult.text ?? '';
  return detail(grantResult.status, `${error}${description ? `:${description}` : ''}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const results = [];
  let userId = null;
  let accessToken = '';

  try {
    accessToken = await getAdminToken(options);
    const realm = await readRealm(options, accessToken);
    results.push({
      name: 'keycloak.otp.non_reusable.policy',
      ok: realm?.otpPolicyCodeReusable === false,
      detail:
        realm?.otpPolicyCodeReusable === false
          ? 'otpPolicyCodeReusable=false'
          : `otpPolicyCodeReusable=${String(realm?.otpPolicyCodeReusable)}`,
    });

    const username = `asvs-v6-totp-${Date.now()}@local.test`;
    const password = `AsvsOtp!${crypto.randomBytes(8).toString('hex')}A`;
    const totpSecret = 'JBSWY3DPEHPK3PXP';

    userId = await createProofUser(options, accessToken, username, password, totpSecret);
    await waitForStableWindow(30, 20);
    const code = generateTotp(totpSecret);
    const firstGrant = await passwordGrant(options, username, password, code);
    const secondGrant = await passwordGrant(options, username, password, code);

    const replayRejected =
      firstGrant.status === 200 &&
      secondGrant.status === 401 &&
      String(secondGrant.text).includes('invalid_grant');

    results.push({
      name: 'totp.replay.rejected',
      ok: replayRejected,
      detail: `first=${summarizeGrantResponse(firstGrant)}, second=${summarizeGrantResponse(secondGrant)}`,
    });
  } catch (error) {
    results.push({
      name: 'totp.replay.rejected',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await deleteProofUser(options, accessToken, userId);
  }

  const payload = {
    suite: 'asvs-v6-totp-replay',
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
