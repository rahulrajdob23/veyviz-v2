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
    URL,
    process: {
      env: {
        EXPO_PUBLIC_MOBILE_OIDC_ISSUER: 'https://auth.veyviz.example/realms/mobile',
        EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID: 'veyviz-mobile',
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
  expiresAt: '2026-07-08T01:00:00.000Z',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

const device = {
  deviceId: 'device-1',
  platform: 'ios',
  appVersion: '1.0.0',
  osVersion: '18.0',
};

test('exchanges only authorization code, verifier, redirect, tenant hint, and device through the BFF port', async () => {
  const { NativePkceAuthRuntime } = loadRuntime();
  const exchangeInputs = [];
  const savedSessions = [];
  const runtime = new NativePkceAuthRuntime({
    api: {
      exchangeAuthorizationCode: async (input) => {
        exchangeInputs.push(input);
        return { ok: true, data: session, meta: {} };
      },
    },
    authorizationClient: {
      authorize: async () => ({
        code: 'auth-code-1',
        codeVerifier: 'pkce-verifier-1',
        redirectUri: 'veyviz://auth/callback',
      }),
    },
    sessionRuntime: {
      saveSession: async (value) => {
        savedSessions.push(value);
      },
      clearLocalState: async () => {
        throw new Error('should not clear after success');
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
      codeVerifier: 'pkce-verifier-1',
      redirectUri: 'veyviz://auth/callback',
      tenantId: 'tenant-a',
      device,
    },
  ]);
  assert.deepEqual(plain(savedSessions), [session]);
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
    device,
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UNAUTHENTICATED');
  assert.equal(cleared, 1);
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
      authorize: async () => ({
        code: 'auth-code-1',
        codeVerifier: 'pkce-verifier-1',
        redirectUri: 'veyviz://auth/callback',
      }),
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
        return {
          code: 'auth-code-1',
          codeVerifier: 'pkce-verifier-1',
          redirectUri: 'veyviz://auth/callback',
        };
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

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}
