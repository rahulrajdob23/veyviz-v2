import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

function loadRuntime(requireOverrides = {}) {
  return loadServiceModule('mobileSessionRuntime.ts', { requireOverrides });
}

function createSecureStorage() {
  const values = new Map();
  const deletions = [];
  return {
    values,
    deletions,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      deletions.push(key);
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
    me: async (session) =>
      ok({
        principalIds: [session.principalId],
        roles: [],
        permissions: [],
        scopedPermissions: [],
      }),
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
  principalId: 'user-a',
  expiresAt: '2030-07-10T12:30:00.000Z',
};

const sessionTwo = {
  accessToken: 'access-token-2',
  refreshToken: 'refresh-token-2',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
  principalId: 'user-a',
  expiresAt: '2030-07-10T12:30:00.000Z',
};

test('password session material stays in memory and never reaches persistent storage', async () => {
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
  assert.equal(secureStorage.values.size, 0);
  assert.equal(cacheStorage.values.size, 0);
});

test('a new runtime cannot restore a password session and removes legacy ungated material', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  secureStorage.values.set('veyviz.mobile.session.v1', JSON.stringify(sessionOne));
  const runtime = new NativeMobileSessionRuntime({ api: createApi(), secureStorage });
  assert.equal(await runtime.loadSession(), null);
  assert.equal(secureStorage.values.has('veyviz.mobile.session.v1'), false);
});

test('logout revokes the held enrolled session after ordinary local storage was cleared', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const revoked = [];
  const runtime = new NativeMobileSessionRuntime({ api: createApi({ logout: async (session) => { revoked.push(session); return ok({}); } }), secureStorage: createSecureStorage() });
  await runtime.saveSession(sessionOne);
  await runtime.clearLocalState();
  assert.equal((await runtime.logoutCurrentSession(sessionOne)).ok, true);
  assert.deepEqual(plain(revoked), [sessionOne]);
});

test('cancelled protected refresh cannot publish renewed authority', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  let finish;
  const runtime = new NativeMobileSessionRuntime({ api: createApi({ refreshSession: () => new Promise((resolve) => { finish = resolve; }) }), secureStorage: createSecureStorage() });
  const pending = runtime.refreshProtectedSession(sessionOne);
  runtime.cancelPendingAuthority();
  finish(ok(sessionTwo));
  assert.equal((await pending).ok, false);
  assert.equal(await runtime.loadSession(), null);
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

test('refreshes a protected session context without accepting or requiring an access token', async () => {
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
  const { accessToken: _discarded, expiresAt: _discardedExpiry, ...protectedContext } = sessionOne;

  const result = await runtime.refreshProtectedSession(protectedContext);

  assert.equal(result.ok, true);
  assert.deepEqual(plain(inputs), [
    {
      tenantId: 'tenant-a',
      refreshToken: 'refresh-token-1',
      sessionId: 'session-1',
      deviceId: 'device-1',
    },
  ]);
  assert.equal(await runtime.loadSession(), null);
});

test('coalesces concurrent refreshes when Keycloak rotates refresh tokens', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      refreshSession: async () => {
        calls += 1;
        await gate;
        return ok(sessionTwo);
      },
    }),
    secureStorage,
  });

  await runtime.saveSession(sessionOne);
  const first = runtime.refreshStoredSession();
  const second = runtime.refreshStoredSession();
  release();
  const [firstResult, secondResult] = await Promise.all([first, second]);

  assert.equal(calls, 1);
  assert.equal(firstResult.ok, true);
  assert.equal(secondResult.ok, true);
  assert.deepEqual(plain(await runtime.loadSession()), sessionTwo);
});

test('account API absence preserves the issued replacement without claiming account access', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ me: async () => err('mobile_api_unavailable', 'Unavailable.', false, 404) }),
    secureStorage,
  });
  await runtime.saveSession(sessionOne);

  const result = await runtime.refreshStoredSession();

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'mobile_api_unavailable');
  assert.deepEqual(plain(result.retainedSession), sessionTwo);
  assert.deepEqual(plain(await runtime.loadSession()), sessionTwo);
});

test('a protected rotation survives an account denial only in the returned authentication context', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ me: async () => err('MOBILE_PERMISSION_DENIED', 'Denied.', false, 403) }),
    secureStorage,
  });
  const result = await runtime.refreshProtectedSession(sessionOne);
  assert.equal(result.ok, false);
  assert.deepEqual(plain(result.retainedSession), sessionTwo);
  assert.equal(await runtime.loadSession(), null);
});

test('a revoked or mismatched account rejects the replacement and clears stored authority', async () => {
  for (const access of [
    err('MOBILE_UNAUTHENTICATED', 'Revoked.', false, 401),
    ok({ principalIds: ['another-principal'] }),
  ]) {
    const { NativeMobileSessionRuntime } = loadRuntime();
    const secureStorage = createSecureStorage();
    const runtime = new NativeMobileSessionRuntime({
      api: createApi({ me: async () => access }), secureStorage,
    });
    await runtime.saveSession(sessionOne);
    const result = await runtime.refreshStoredSession();
    assert.equal(result.ok, false);
    assert.equal(result.retainedSession, undefined);
    assert.equal(await runtime.loadSession(), null);
  }
});

test('an account exception after rotation retains the replacement for recovery', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ me: async () => { throw new Error('Network unavailable.'); } }), secureStorage,
  });
  await runtime.saveSession(sessionOne);
  const result = await runtime.refreshStoredSession();
  assert.equal(result.ok, false);
  assert.equal(result.error.retryable, true);
  assert.deepEqual(plain(result.retainedSession), sessionTwo);
  assert.deepEqual(plain(await runtime.loadSession()), sessionTwo);
});

test('a fresh stored session survives account API unavailability at cold bootstrap', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ me: async () => err('mobile_api_unavailable', 'Unavailable.', false, 404) }),
    secureStorage, clock: () => new Date('2026-07-10T12:00:00.000Z'),
  });
  await runtime.saveSession(sessionOne);
  const result = await runtime.bootstrapForLaunch();
  assert.equal(result.status, 'error');
  assert.deepEqual(plain(result.session), sessionOne);
  assert.deepEqual(plain(await runtime.loadSession()), sessionOne);
});

test('a disabled refresh route is unavailable rather than evidence of a dead saved credential', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ refreshSession: async () => err('mobile_api_unavailable', 'Unavailable.', false, 404) }),
    secureStorage,
  });
  await runtime.saveSession(sessionOne);
  const result = await runtime.refreshStoredSession();
  assert.equal(result.ok, false);
  assert.equal(result.error.retryable, true);
  assert.equal(result.retainedSession, undefined);
  assert.deepEqual(plain(await runtime.loadSession()), sessionOne);
});

test('late validation failure cannot return authority after sign-out', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  let rejectValidation;
  let validationStarted;
  const started = new Promise((resolve) => { validationStarted = resolve; });
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ me: async () => {
      validationStarted();
      return new Promise((_resolve, reject) => { rejectValidation = reject; });
    } }),
    secureStorage, clock: () => new Date('2026-07-10T12:00:00.000Z'),
  });
  const checking = runtime.revalidateProtectedSession(sessionOne);
  await started;
  await runtime.clearLocalState();
  rejectValidation(new Error('Network unavailable.'));
  const result = await checking;
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_SESSION_CONTEXT_CHANGED');
  assert.equal(result.retainedSession, undefined);
});

for (const replaceAccount of [false, true]) {
  test(`foreground bootstrap cannot retain old authority after ${replaceAccount ? 'account replacement' : 'sign-out'}`, async () => {
    const { NativeMobileSessionRuntime } = loadRuntime();
    const secureStorage = createSecureStorage();
    let finishRefresh;
    let refreshStarted;
    const started = new Promise((resolve) => { refreshStarted = resolve; });
    const runtime = new NativeMobileSessionRuntime({
      api: createApi({ refreshSession: async () => {
        refreshStarted();
        return new Promise((resolve) => { finishRefresh = resolve; });
      } }),
      secureStorage,
      clock: () => new Date('2026-07-10T12:00:00.000Z'),
    });
    await runtime.saveSession({ ...sessionOne, expiresAt: '2026-07-10T12:00:30.000Z' });
    const checking = runtime.bootstrapForForeground();
    await started;
    await runtime.clearLocalState();
    const replacement = { ...sessionTwo, tenantId: 'replacement-business', sessionId: 'replacement-session' };
    if (replaceAccount) await runtime.saveSession(replacement);
    finishRefresh(ok(sessionTwo));
    const result = await checking;
    assert.equal(result.status, 'error');
    assert.equal(result.error.code, 'MOBILE_SESSION_CONTEXT_CHANGED');
    assert.equal(result.session, null);
    assert.deepEqual(plain(await runtime.loadSession()), replaceAccount ? replacement : null);
  });
}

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
  await runtime.saveSession({ ...sessionOne, expiresAt: '2020-01-01T00:00:00.000Z' });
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
      refreshSession: async () => err('MOBILE_SESSION_EXPIRED', 'Refresh token was revoked.'),
    }),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]);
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

test('logout revokes local authority before remote cleanup completes', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  let releaseLogout;
  let logoutStarted = false;
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      logout: async () => {
        logoutStarted = true;
        return new Promise((resolve) => {
          releaseLogout = () => resolve(ok({ loggedOut: true }));
        });
      },
    }),
    secureStorage,
  });

  await runtime.saveSession(sessionOne);
  const pending = runtime.logoutCurrentSession();
  while (!logoutStarted) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(await runtime.loadSession(), null);
  releaseLogout();
  assert.equal((await pending).ok, true);
});

test('logout does not call unsupported server device registration endpoints', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const calls = [];
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({
      unregisterDevice: async () => {
        calls.push(['unregister']);
        return ok({});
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

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [['logout']]);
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

test('retryable refresh exception preserves secure auth and bounded offline metadata', async () => {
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
  await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]);
  const result = await runtime.refreshStoredSession();

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(result.error.retryable, true);
  assert.deepEqual(plain(await runtime.loadSession()), sessionOne);
  assert.equal(cacheStorage.values.size, 1);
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

  await runtime.saveSession(sessionOne);
  assert.equal(await runtime.cacheMetadata('/app/config', { flags: {} }), false);
  assert.equal(await runtime.cacheMetadata('/me', { userId: 'user-1' }), false);
  assert.equal(await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]), true);
  assert.equal(await runtime.cacheMetadata('/dashboard', { cards: [] }), false);
  assert.equal(
    await runtime.cacheMetadata('/cameras/camera-1/stream-token', { token: 'secret' }),
    false,
  );
  assert.equal(
    await runtime.cacheMetadata('/alerts/alert-1/acknowledge', { ok: true }, 'POST'),
    false,
  );

  assert.equal(cacheStorage.values.size, 1);
  const cached = await runtime.readCachedMetadata('/sites');
  assert.deepEqual(plain(cached), {
    data: [{ id: 'site-1' }],
    cachedAt: '2026-07-08T00:00:00.000Z',
    stale: true,
  });
});

test('offline metadata requires a held authenticated scope and disappears after authority is cleared', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const cacheStorage = createCacheStorage();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({ api: createApi(), secureStorage, cacheStorage });

  assert.equal(await runtime.cacheMetadata('/sites', [{ id: 'site-a' }]), false);
  assert.equal(await runtime.readCachedMetadata('/sites'), null);

  await runtime.saveSession(sessionOne);
  assert.equal(await runtime.cacheMetadata('/sites', [{ id: 'site-a' }]), true);
  await secureStorage.deleteItemAsync('veyviz.mobile.session.v1');
  assert.deepEqual(plain((await runtime.readCachedMetadata('/sites')).data), [{ id: 'site-a' }]);
  await runtime.clearLocalState();
  assert.equal(await runtime.readCachedMetadata('/sites'), null);
});

test('rejects incomplete token material and preserves same-principal metadata on refresh rotation', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  const cacheStorage = createCacheStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi(),
    secureStorage,
    cacheStorage,
  });

  await assert.rejects(
    runtime.saveSession({ accessToken: 'access-only' }),
    /incomplete native mobile session/,
  );
  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]);
  assert.equal((await runtime.refreshStoredSession()).ok, true);
  assert.equal(cacheStorage.values.size, 1);
});

test('Expo SecureStore uses device-only access after first unlock without interactive background prompts', async () => {
  const calls = [];
  const values = new Map();
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 42,
    async getItemAsync(key, options) {
      calls.push(['get', key, options]);
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value, options) {
      calls.push(['set', key, options]);
      values.set(key, value);
    },
    async deleteItemAsync(key, options) {
      calls.push(['delete', key, options]);
      values.delete(key);
    },
  };
  const { createExpoSecureSessionStorage } = loadRuntime({
    'expo-secure-store': secureStore,
  });
  const storage = createExpoSecureSessionStorage();

  await storage.setItemAsync('session', 'secret');
  assert.equal(await storage.getItemAsync('session'), 'secret');
  await storage.deleteItemAsync('session');

  const authorityCalls = calls
    .filter(([, key]) => key === 'session')
    .map(([operation, key]) => [operation, key]);
  assert.deepEqual(authorityCalls, [
    ['get', 'session'],
    ['set', 'session'],
    ['get', 'session'],
    ['get', 'session'],
    ['delete', 'session'],
  ]);
  assert.ok(
    calls.every(
      ([, , options]) =>
        options.keychainAccessible === 42 && options.requireAuthentication === false,
    ),
  );
});

test('Expo SecureStore chunks large encrypted values below the platform warning threshold', async () => {
  const values = new Map();
  const writes = [];
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 42,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      writes.push([key, value]);
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
  const { createExpoSecureSessionStorage } = loadRuntime({ 'expo-secure-store': secureStore });
  const storage = createExpoSecureSessionStorage();
  const payload = 'x'.repeat(5_000);

  await storage.setItemAsync('session', payload);
  assert.equal(await storage.getItemAsync('session'), payload);
  assert.ok(writes.every(([, value]) => value.length <= 1_800));
  assert.equal(writes.filter(([key]) => /^session\.chunk\.[ab]\.\d+$/.test(key)).length, 3);
  await storage.deleteItemAsync('session');
  assert.equal(values.size, 0);
});

test('Expo SecureStore fails closed and removes a partial encrypted session', async () => {
  const values = new Map();
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 42,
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
  const { createExpoSecureSessionStorage } = loadRuntime({ 'expo-secure-store': secureStore });
  const storage = createExpoSecureSessionStorage();
  await storage.setItemAsync('session', 'x'.repeat(5_000));
  values.delete('session.chunk.a.1');

  assert.equal(await storage.getItemAsync('session'), null);
  assert.equal(values.size, 0);
});

test('Expo SecureStore retains the last committed session when a chunk rotation fails', async () => {
  const values = new Map();
  let failKey;
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 42,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      if (key === failKey) throw new Error('injected write failure');
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
  const { createExpoSecureSessionStorage } = loadRuntime({ 'expo-secure-store': secureStore });
  const storage = createExpoSecureSessionStorage();
  const original = 'a'.repeat(5_000);
  const replacement = 'b'.repeat(5_000);
  await storage.setItemAsync('session', original);
  failKey = 'session.chunk.b.1';

  await assert.rejects(storage.setItemAsync('session', replacement), /injected write failure/);
  assert.equal(await storage.getItemAsync('session'), original);
  failKey = undefined;
  await storage.setItemAsync('session', replacement);
  assert.equal(await storage.getItemAsync('session'), replacement);
});

test('Expo SecureStore serializes concurrent rotations and the final write wins', async () => {
  const values = new Map();
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 42,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      await new Promise((resolve) => setTimeout(resolve, key.includes('.chunk.') ? 1 : 0));
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
  const { createExpoSecureSessionStorage } = loadRuntime({ 'expo-secure-store': secureStore });
  const storage = createExpoSecureSessionStorage();
  const first = 'a'.repeat(5_000);
  const second = 'b'.repeat(5_000);
  await Promise.all([
    storage.setItemAsync('session', first),
    storage.setItemAsync('session', second),
  ]);
  assert.equal(await storage.getItemAsync('session'), second);
});

test('Expo SecureStore reads and retires legacy v1 chunk manifests', async () => {
  const values = new Map([
    ['session', 'veyviz-secure-chunks-v1:2'],
    ['session.chunk.0', 'legacy-'],
    ['session.chunk.1', 'session'],
  ]);
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 42,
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
  const { createExpoSecureSessionStorage } = loadRuntime({ 'expo-secure-store': secureStore });
  const storage = createExpoSecureSessionStorage();
  assert.equal(await storage.getItemAsync('session'), 'legacy-session');
  await storage.deleteItemAsync('session');
  assert.equal(values.size, 0);
});

test('Expo SecureStore removes the authority pointer before chunk cleanup', async () => {
  const values = new Map();
  let failCleanup = false;
  const secureStore = {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 42,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      if (failCleanup && key.includes('.chunk.')) throw new Error('cleanup interrupted');
      values.delete(key);
    },
  };
  const { createExpoSecureSessionStorage } = loadRuntime({ 'expo-secure-store': secureStore });
  const storage = createExpoSecureSessionStorage();
  await storage.setItemAsync('session', 'x'.repeat(5_000));
  failCleanup = true;
  await assert.rejects(storage.deleteItemAsync('session'), /cleanup interrupted/);
  assert.equal(await storage.getItemAsync('session'), null);
});

test('clears metadata when tenant or account context changes', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const cacheStorage = createCacheStorage();
  const secureStorage = createSecureStorage();
  const runtime = new NativeMobileSessionRuntime({
    api: createApi(),
    secureStorage,
    cacheStorage,
  });

  await runtime.saveSession(sessionOne);
  await runtime.cacheMetadata('/sites', [{ id: 'site-1' }]);
  await runtime.saveSession({ ...sessionOne, tenantId: 'tenant-b' });
  assert.equal(cacheStorage.values.size, 0);
  assert.ok(secureStorage.deletions.includes('veyviz.mobile.session.v1'));
  assert.equal(secureStorage.values.has('veyviz.mobile.session.v1'), false);
  assert.equal((await runtime.loadSession()).tenantId, 'tenant-b');
});

function ok(data) {
  return { ok: true, data, meta: {} };
}

function err(code, message, retryable = false, status = undefined) {
  return {
    ok: false,
    error: {
      code,
      message,
      retryable,
      ...(status === undefined ? {} : { status }),
    },
    meta: {},
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('a delayed refresh cannot resurrect a session after account replacement', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  let releaseRefresh;
  const refreshResponse = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ refreshSession: async () => refreshResponse }),
    secureStorage,
    cacheStorage: createCacheStorage(),
  });
  await runtime.saveSession(sessionOne);
  const oldRefresh = runtime.refreshStoredSession();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const replacement = {
    ...sessionOne,
    accessToken: 'tenant-b-access',
    refreshToken: 'tenant-b-refresh',
    sessionId: 'tenant-b-session',
    tenantId: 'tenant-b',
    principalId: 'user-b',
  };
  await runtime.saveSession(replacement);
  releaseRefresh(ok(sessionTwo));
  const stale = await oldRefresh;
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, 'MOBILE_SESSION_CONTEXT_CHANGED');
  assert.deepEqual(plain(await runtime.loadSession()), replacement);
});

test('a delayed terminal refresh failure cannot delete a replacement account', async () => {
  const { NativeMobileSessionRuntime } = loadRuntime();
  const secureStorage = createSecureStorage();
  let releaseRefresh;
  const refreshResponse = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const runtime = new NativeMobileSessionRuntime({
    api: createApi({ refreshSession: async () => refreshResponse }),
    secureStorage,
    cacheStorage: createCacheStorage(),
  });
  await runtime.saveSession(sessionOne);
  const oldRefresh = runtime.refreshStoredSession();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const replacement = {
    ...sessionOne,
    accessToken: 'tenant-b-access',
    refreshToken: 'tenant-b-refresh',
    sessionId: 'tenant-b-session',
    tenantId: 'tenant-b',
    principalId: 'user-b',
  };
  await runtime.saveSession(replacement);
  releaseRefresh(err('MOBILE_AUTH_FAILED', 'Old refresh rejected'));
  const stale = await oldRefresh;
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, 'MOBILE_SESSION_CONTEXT_CHANGED');
  assert.deepEqual(plain(await runtime.loadSession()), replacement);
});
