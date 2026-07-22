import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'mobilePkceAuthRuntime.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(
  compiled,
  {
    module,
    exports: module.exports,
    require: () => ({}),
    URL,
    Date,
    Set,
    Promise,
    Uint8Array,
    setTimeout,
    clearTimeout,
  },
  { filename: sourcePath },
);
const { NativePkceAuthRuntime } = module.exports;

const config = {
  issuer: 'https://id.example/realms/tenant-a',
  clientId: 'hub-mobile',
  redirectUri: 'veyviz://auth/callback',
  tenantId: 'tenant-a',
  scopes: ['openid'],
  device: {
    deviceId: 'mob_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    platform: 'android',
    appVersion: '1.0.0',
  },
};
const trustPolicy = {
  issuers: [config.issuer],
  issuerRealmBaseUrls: [],
  clientIds: [config.clientId],
  redirectUris: [config.redirectUri],
};
const validAuthorization = {
  code: 'authorization-code',
  codeVerifier: 'a'.repeat(43),
  redirectUri: config.redirectUri,
  callbackUrl: `${config.redirectUri}?code=authorization-code&state=state-a`,
  state: 'state-a',
  expectedState: 'state-a',
  nonce: 'nonce-a',
  expectedNonce: 'nonce-a',
};

function createHarness(authorization = validAuthorization, sessionOverride = {}) {
  const calls = { exchange: 0, save: 0, clear: 0 };
  const session = {
    accessToken: 'access-token-value',
    refreshToken: 'refresh-token-value',
    expiresAt: '2027-07-22T00:00:00.000Z',
    sessionId: 'session-a',
    deviceId: config.device.deviceId,
    tenantId: config.tenantId,
    principalId: 'principal-a',
    authMode: 'pkce',
    ...sessionOverride,
  };
  const runtime = new NativePkceAuthRuntime({
    api: {
      async exchangeAuthorizationCode() {
        calls.exchange += 1;
        return { ok: true, data: session, meta: {} };
      },
      async me() {
        return {
          ok: true,
          data: {
            principalType: 'user',
            principalIds: ['principal-a'],
            roles: [],
            permissions: [],
            scopedPermissions: [],
          },
          meta: {},
        };
      },
    },
    sessionRuntime: {
      async saveSession() {
        calls.save += 1;
      },
      async clearLocalState() {
        calls.clear += 1;
      },
    },
    authorizationClient: {
      async authorize() {
        return { ...authorization };
      },
    },
    trustPolicy,
    clock: () => new Date('2026-07-22T00:00:00.000Z'),
  });
  return { runtime, calls };
}

test('valid tenant-bound PKCE exchanges and stores exactly one session', async () => {
  const { runtime, calls } = createHarness();
  const result = await runtime.startLogin(config);
  assert.equal(result.ok, true);
  assert.equal(calls.exchange, 1);
  assert.equal(calls.save, 1);
});

for (const [name, mutation] of [
  ['wrong verifier', { codeVerifier: 'short' }],
  ['state mismatch', { state: 'state-b' }],
  ['nonce mismatch', { nonce: 'nonce-b' }],
  ['wrong redirect', { redirectUri: 'veyviz://auth/other' }],
]) {
  test(`${name} fails before code exchange`, async () => {
    const { runtime, calls } = createHarness({ ...validAuthorization, ...mutation });
    const result = await runtime.startLogin(config);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
    assert.equal(calls.exchange, 0);
    assert.equal(calls.save, 0);
  });
}

test('untrusted issuer and client ID fail before opening authorization', async () => {
  for (const invalid of [
    { ...config, issuer: 'https://untrusted.example/realms/tenant-a' },
    { ...config, clientId: 'other-mobile' },
  ]) {
    const { runtime, calls } = createHarness();
    const result = await runtime.startLogin(invalid);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
    assert.equal(calls.exchange, 0);
  }
});

test('a consumed state cannot be replayed', async () => {
  const { runtime, calls } = createHarness();
  assert.equal((await runtime.startLogin(config)).ok, true);
  const replay = await runtime.startLogin(config);
  assert.equal(replay.ok, false);
  assert.equal(replay.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(calls.exchange, 1);
});

test('wrong-tenant or wrong-device session fails closed', async () => {
  for (const sessionOverride of [
    { tenantId: 'tenant-b' },
    { deviceId: 'mob_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
  ]) {
    const { runtime, calls } = createHarness(validAuthorization, sessionOverride);
    const result = await runtime.startLogin(config);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_INVALID_AUTH_SESSION');
    assert.equal(calls.save, 0);
  }
});
