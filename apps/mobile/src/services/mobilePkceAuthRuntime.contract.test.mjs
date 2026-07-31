import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) {
    return cache.get(resolvedPath).exports;
  }

  const source = fs.readFileSync(resolvedPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);

  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) {
      return nodeRequire(specifier);
    }

    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, cache);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    Response,
    fetch,
    setTimeout,
    clearTimeout,
    URL,
    process: {
      env: {
        EXPO_PUBLIC_MOBILE_OIDC_ISSUER: 'https://auth.veyviz.example/realms/mobile',
        EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID: 'veyviz-mobile',
        EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI: 'veyviz://auth/callback',
        EXPO_PUBLIC_MOBILE_TENANT_ID: 'tenant-a',
      },
    },
    console,
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function loadRuntime() {
  return loadTypeScriptModule(path.join(currentDir, 'mobilePkceAuthRuntime.ts'));
}

const session = {
  accessToken: 'access-token-1',
  refreshToken: 'refresh-token-1',
  expiresAt: '2030-07-08T01:00:00.000Z',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
  principalId: 'user-a',
};

const device = {
  deviceId: 'device-1',
  platform: 'ios',
  appVersion: '1.0.0',
  osVersion: '18.0',
};

function authorization(overrides = {}) {
  return {
    code: 'auth-code-1',
    codeVerifier: 'v'.repeat(64),
    redirectUri: 'veyviz://auth/callback',
    callbackUrl: 'veyviz://auth/callback?code=auth-code-1&state=state-1',
    state: 'state-1',
    expectedState: 'state-1',
    nonce: 'nonce-1',
    expectedNonce: 'nonce-1',
    ...overrides,
  };
}

test('exchanges only authorization code, verifier, redirect, tenant hint, and device through the BFF port', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  const exchangeInputs = [];
  const savedSessions = [];
  let cleared = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async (input) => {
        exchangeInputs.push(input);
        return { ok: true, data: session, meta: {} };
      },
      me: async () => ({
        ok: true,
        data: { principalIds: ['user-a'], roles: [], permissions: [], scopedPermissions: [] },
        meta: {},
      }),
    },
    authorizationClient: {
      authorize: async () => authorization(),
    },
    sessionRuntime: {
      saveSession: async (value) => {
        savedSessions.push(value);
      },
      clearLocalState: async () => {
        cleared += 1;
      },
    },
  });

  const result = await runtime.startLogin({
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(plain(exchangeInputs), [
    {
      code: 'auth-code-1',
      codeVerifier: 'v'.repeat(64),
      redirectUri: 'veyviz://auth/callback',
      tenantId: 'tenant-a',
      device,
    },
  ]);
  assert.deepEqual(plain(savedSessions), [session]);
  assert.equal(cleared, 1);
  assert.equal(JSON.stringify(exchangeInputs).includes('password'), false);
  assert.equal(JSON.stringify(exchangeInputs).includes('mfa'), false);
  assert.equal(JSON.stringify(exchangeInputs).includes('access-token-1'), false);
  assert.equal(JSON.stringify(exchangeInputs).includes('refresh-token-1'), false);
});

test('clears local state when authorization fails before BFF exchange', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let cleared = 0;
  let exchanged = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async () => {
        exchanged += 1;
        return { ok: true, data: session, meta: {} };
      },
    },
    authorizationClient: {
      authorize: async () => {
        throw new Error('user cancelled');
      },
    },
    sessionRuntime: {
      saveSession: async () => {},
      clearLocalState: async () => {
        cleared += 1;
      },
    },
  });

  const result = await runtime.startLogin({
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UNAUTHENTICATED');
  assert.equal(cleared, 2);
  assert.equal(exchanged, 0);
});

test('clears local state when BFF exchange fails and does not save failed sessions', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let cleared = 0;
  let saved = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async () => ({
        ok: false,
        error: {
          code: 'MOBILE_PERMISSION_DENIED',
          message: 'Tenant denied.',
          retryable: false,
        },
        meta: {},
      }),
    },
    authorizationClient: {
      authorize: async () => authorization(),
    },
    sessionRuntime: {
      saveSession: async () => {
        saved += 1;
      },
      clearLocalState: async () => {
        cleared += 1;
      },
    },
  });

  const result = await runtime.startLogin({
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(cleared, 1);
  assert.equal(saved, 0);
});

test('validates public auth config before launching browser', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let authorized = 0;
  let cleared = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async () => ({ ok: true, data: session, meta: {} }),
    },
    authorizationClient: {
      authorize: async () => {
        authorized += 1;
        return authorization();
      },
    },
    sessionRuntime: {
      saveSession: async () => {},
      clearLocalState: async () => {
        cleared += 1;
      },
    },
  });

  const result = await runtime.startLogin({
    issuer: '',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    device,
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(authorized, 0);
  assert.equal(cleared, 1);
});

test('builds native PKCE config from public Expo env and caller-provided device metadata', () => {
  const { createPkceConfigFromEnv } = loadRuntime();
  const config = createPkceConfigFromEnv(device);

  assert.deepEqual(plain(config), {
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  });
});

test('requires explicit native issuer, client, and redirect configuration', () => {
  const { createPkceConfigFromEnv } = loadRuntime();
  assert.deepEqual(plain(createPkceConfigFromEnv(device, {})), {
    issuer: '',
    clientId: '',
    redirectUri: '',
    device,
  });
});

test('rejects mismatched callbacks and one-time state replay before exchange', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let exchangeCount = 0;
  let nextAuthorization = authorization({ expectedState: 'different-state' });
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async () => {
        exchangeCount += 1;
        return { ok: true, data: session, meta: {} };
      },
      me: async () => ({
        ok: true,
        data: { principalIds: ['user-a'], roles: [], permissions: [], scopedPermissions: [] },
        meta: {},
      }),
    },
    authorizationClient: { authorize: async () => nextAuthorization },
    sessionRuntime: { saveSession: async () => {}, clearLocalState: async () => {} },
  });
  const config = {
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  };

  const mismatch = await runtime.startLogin(config);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error.code, 'MOBILE_VALIDATION_FAILED');

  nextAuthorization = authorization({ state: 'single-use', expectedState: 'single-use' });
  assert.equal((await runtime.startLogin(config)).ok, true);
  nextAuthorization = authorization({ state: 'single-use', expectedState: 'single-use' });
  const replay = await runtime.startLogin(config);
  assert.equal(replay.ok, false);
  assert.equal(replay.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(exchangeCount, 1);
});

test('declares system-browser authorization code flow with PKCE S256', () => {
  const source = fs.readFileSync(path.join(currentDir, 'mobilePkceAuthRuntime.ts'), 'utf8');
  assert.match(source, /promptAsync\(discovery\)/);
  assert.match(source, /CodeChallengeMethod\.S256/);
  assert.match(source, /\['openid', 'profile', 'email', 'offline_access'\]/);
  assert.doesNotMatch(source, /WebView/);
});

test('rejects untrusted issuer, client, and redirect before opening the system browser', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let opened = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {},
    authorizationClient: {
      authorize: async () => {
        opened += 1;
        return authorization();
      },
    },
    sessionRuntime: { saveSession: async () => {}, clearLocalState: async () => {} },
  });
  const base = {
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  };
  for (const candidate of [
    { ...base, issuer: 'https://evil.example/realms/mobile' },
    { ...base, clientId: 'evil-mobile' },
    { ...base, redirectUri: 'evil://auth/callback' },
  ]) {
    const result = await runtime.startLogin(candidate);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  }
  assert.equal(opened, 0);
});

test('permits a discovered tenant only under the signed realm base and binds the realm to tenant id', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let opened = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {},
    trustPolicy: {
      issuers: [],
      issuerRealmBaseUrls: ['https://hub.veyviz.com/keycloak/realms'],
      clientIds: ['hub-mobile'],
      redirectUris: ['veyviz://auth/callback'],
    },
    authorizationClient: {
      authorize: async () => {
        opened += 1;
        throw new Error('stop after trust validation');
      },
    },
    sessionRuntime: { saveSession: async () => {}, clearLocalState: async () => {} },
  });
  const trusted = await runtime.startLogin({
    issuer: 'https://hub.veyviz.com/keycloak/realms/kgf-studio',
    clientId: 'hub-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'kgf-studio',
    device,
  });
  assert.equal(trusted.ok, false);
  assert.equal(opened, 1);

  const mismatched = await runtime.startLogin({
    issuer: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    clientId: 'hub-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'kgf-studio',
    device,
  });
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(opened, 1);
});

test('never persists wrong-tenant, wrong-device, expired, or principal-mismatched sessions', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let returnedSession = session;
  let saves = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async () => ({ ok: true, data: returnedSession, meta: {} }),
      me: async () => ({
        ok: true,
        data: { principalIds: ['user-a'], roles: [], permissions: [], scopedPermissions: [] },
        meta: {},
      }),
    },
    authorizationClient: {
      authorize: async () =>
        authorization({
          state: cryptoState(),
          expectedState: cryptoState.last,
          callbackUrl: `veyviz://auth/callback?code=x&state=${cryptoState.last}`,
        }),
    },
    sessionRuntime: {
      saveSession: async () => {
        saves += 1;
      },
      clearLocalState: async () => {},
    },
  });
  const config = {
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  };
  for (const invalid of [
    { ...session, tenantId: 'tenant-b' },
    { ...session, deviceId: 'device-2' },
    { ...session, expiresAt: '2020-01-01T00:00:00.000Z' },
  ]) {
    returnedSession = invalid;
    const result = await runtime.startLogin(config);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_INVALID_AUTH_SESSION');
  }
  returnedSession = { ...session, principalId: 'user-b' };
  const mismatch = await runtime.startLogin(config);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error.code, 'MOBILE_AUTHORITY_MISMATCH');
  assert.equal(saves, 0);
});

test('rejects nonce mismatch before code exchange', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  let exchanges = 0;
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async () => {
        exchanges += 1;
        return { ok: true, data: session, meta: {} };
      },
    },
    authorizationClient: {
      authorize: async () => authorization({ nonce: 'nonce-a', expectedNonce: 'nonce-b' }),
    },
    sessionRuntime: { saveSession: async () => {}, clearLocalState: async () => {} },
  });
  const result = await runtime.startLogin({
    issuer: 'https://auth.veyviz.example/realms/mobile',
    clientId: 'veyviz-mobile',
    redirectUri: 'veyviz://auth/callback',
    tenantId: 'tenant-a',
    device,
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(exchanges, 0);
});

let stateCounter = 0;
function cryptoState() {
  cryptoState.last = `state-${++stateCounter}`;
  return cryptoState.last;
}
cryptoState.last = '';

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('uses direct Expo public environment reads so PKCE trust is embedded', () => {
  const source = fs.readFileSync(path.join(currentDir, 'mobilePkceAuthRuntime.ts'), 'utf8');

  for (const key of [
    'EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS',
    'EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS',
    'EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS',
  ]) {
    assert.match(source, new RegExp(`process\\.env\\.${key}`));
  }
  assert.match(source, /env:\s*NativePkceEnv\s*=\s*expoPublicPkceEnv\(\)/);
});
