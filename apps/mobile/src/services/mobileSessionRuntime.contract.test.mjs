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
    process: { env: {} },
    console,
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function loadRuntime() {
  return loadTypeScriptModule(path.join(currentDir, 'mobileSessionRuntime.ts'));
}

function createSecureStorage() {
  const values = new Map();
  return {
    values,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
}

function createCacheStorage() {
  const values = new Map();
  return {
    values,
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async removeItem(key) {
      values.delete(key);
    },
    async keys() {
      return [...values.keys()];
    },
  };
}

function createApi(overrides = {}) {
  return {
    refreshSession: async () => ok(sessionTwo),
    unregisterDevice: async () => ok({ unregistered: true }),
    logout: async () => ok({ loggedOut: true }),
    logoutAll: async () => ok({ loggedOutAll: true }),
    ...overrides,
  };
}

const sessionOne = {
  accessToken: 'access-token-1',
  refreshToken: 'refresh-token-1',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

const sessionTwo = {
  accessToken: 'access-token-2',
  refreshToken: 'refresh-token-2',
  sessionId: 'session-2',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

test('stores session material only through secure storage', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi(),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  const loaded = await runtime.loadSession();

  assert.deepEqual(plain(loaded), sessionOne);
  assert.equal(secureStorage.values.size, 1);
  assert.equal(cacheStorage.values.size, 0);
});

test('refresh success rotates stored session atomically through the BFF port', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const inputs = [];
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      refreshSession: async (input) => {
        inputs.push(input);
        return ok(sessionTwo);
      },
    }),
    secureStorage,
  });

  await runtime.saveSession(sessionOne);
  const result = await runtime.refreshStoredSession();

  assert.equal(result.ok, true);
  assert.deepEqual(plain(inputs), [
    {
      tenantId: 'tenant-a',
      refreshToken: 'refresh-token-1',
      sessionId: 'session-1',
      deviceId: 'device-1',
    },
  ]);
  assert.deepEqual(plain(await runtime.loadSession()), sessionTwo);
});

test('launch and foreground bootstrap restore fresh sessions and refresh expiring sessions', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const refreshInputs = [];
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      refreshSession: async (input) => {
        refreshInputs.push(input);
        return ok({ ...sessionTwo, expiresAt: '2026-07-10T12:30:00.000Z' });
      },
    }),
    secureStorage,
    clock: () => new Date('2026-07-10T12:00:00.000Z'),
  });

  await runtime.saveSession({ ...sessionOne, expiresAt: '2026-07-10T12:30:00.000Z' });
  const launch = await runtime.bootstrapForLaunch();
  assert.equal(launch.status, 'authenticated');
  assert.equal(launch.source, 'stored');
  assert.equal(refreshInputs.length, 0);

  await runtime.saveSession({ ...sessionOne, expiresAt: '2026-07-10T12:00:30.000Z' });
  const foreground = await runtime.bootstrapForForeground();
  assert.equal(foreground.status, 'authenticated');
  assert.equal(foreground.source, 'refreshed');
  assert.equal(refreshInputs.length, 1);
});

test('bootstrap reports signed-out and refresh errors without fake authentication', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      refreshSession: async () => err('MOBILE_SESSION_EXPIRED', 'Session expired.'),
    }),
    secureStorage,
  });

  assert.deepEqual(plain(await runtime.bootstrapForLaunch()), {
    status: 'signed-out',
    session: null,
  });
  await runtime.saveSession(sessionOne);
  const failed = await runtime.bootstrapForForeground();
  assert.equal(failed.status, 'error');
  assert.equal(failed.error.code, 'MOBILE_SESSION_EXPIRED');
  assert.equal(await runtime.loadSession(), null);
});

test('refresh failure clears secure auth, offline metadata, and temporary media handoffs', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      refreshSession: async () =>
        err('MOBILE_SESSION_EXPIRED', 'Refresh token was revoked.'),
    }),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/me', { userId: 'user-1' });
  await runtime.rememberMediaHandoffForCurrentViewOnly('camera-1', { token: 'stream-token' });
  assert.equal(cacheStorage.values.size, 1);
  const result = await runtime.refreshStoredSession();

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_SESSION_EXPIRED');
  assert.equal(await runtime.loadSession(), null);
  assert.equal(cacheStorage.values.size, 0);
});

test('logout clears local state even when backend logout fails', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      logout: async () => err('MOBILE_UPSTREAM_UNAVAILABLE', 'Logout service unavailable.'),
    }),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]);
  const result = await runtime.logoutCurrentSession();

  assert.equal(result.ok, false);
  assert.equal(await runtime.loadSession(), null);
  assert.equal(cacheStorage.values.size, 0);
});

test('unregisters the current device before logout and cleans local state when unregister fails', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const calls = [];
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      unregisterDevice: async (_session, deviceId) => {
        calls.push(['unregister', deviceId]);
        return err('MOBILE_UPSTREAM_UNAVAILABLE', 'Unregister failed.');
      },
      logout: async () => {
        calls.push(['logout']);
        return ok({ loggedOut: true });
      },
    }),
    secureStorage,
  });

  await runtime.saveSession(sessionOne);
  const result = await runtime.logoutCurrentSession();

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.deepEqual(calls, [['unregister', 'device-1'], ['logout']]);
  assert.equal(await runtime.loadSession(), null);
});

test('registration failure revocation clears local state in finally', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      logout: async () => {
        throw new Error('revocation unavailable');
      },
    }),
    secureStorage,
  });

  await runtime.saveSession(sessionOne);
  const result = await runtime.revokeSessionAfterRegistrationFailure(sessionOne);

  assert.equal(result.ok, false);
  assert.equal(await runtime.loadSession(), null);
});

test('refresh exception clears secure auth and cache state', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      refreshSession: async () => {
        throw new Error('network down');
      },
    }),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/me', { userId: 'user-1' });
  const result = await runtime.refreshStoredSession();

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(result.error.retryable, true);
  assert.equal(await runtime.loadSession(), null);
  assert.equal(cacheStorage.values.size, 0);
});

test('logout exceptions still clear secure auth and cache state', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      logout: async () => {
        throw new Error('logout rejected');
      },
    }),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]);
  const result = await runtime.logoutCurrentSession();

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(await runtime.loadSession(), null);
  assert.equal(cacheStorage.values.size, 0);
});

test('logout-all exceptions still clear secure auth and cache state', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      logoutAll: async () => {
        throw new Error('logout-all rejected');
      },
    }),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]);
  const result = await runtime.logoutAllSessions();

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(await runtime.loadSession(), null);
  assert.equal(cacheStorage.values.size, 0);
});

test('offline cache is limited to approved metadata resources', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi(),
    secureStorage: createSecureStorage(),
    cacheStorage,
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  assert.equal(await runtime.cacheMetadata('/app/config', { flags: {} }), true);
  assert.equal(await runtime.cacheMetadata('/me', { userId: 'user-1' }), true);
  assert.equal(await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]), true);
  assert.equal(await runtime.cacheMetadata('/dashboard', { cards: [] }), false);
  assert.equal(await runtime.cacheMetadata('/cameras/camera-1/stream-token', { token: 'secret' }), false);
  assert.equal(await runtime.cacheMetadata('/alerts/alert-1/acknowledge', { ok: true }, 'POST'), false);

  assert.equal(cacheStorage.values.size, 3);
  const cached = await runtime.readCachedMetadata('/me');
  assert.deepEqual(plain(cached), {
    data: { userId: 'user-1' },
    cachedAt: '2026-07-08T00:00:00.000Z',
    stale: true,
  });
});

function ok(data) {
  return { ok: true, data, meta: {} };
}

function err(code, message) {
  return {
    ok: false,
    error: {
      code,
      message,
      retryable: false,
    },
    meta: {},
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}
