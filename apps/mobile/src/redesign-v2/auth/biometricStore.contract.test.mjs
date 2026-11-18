import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { BIOMETRIC_ENABLED_KEY, BIOMETRIC_SESSION_KEY, BiometricSessionStore } = loadServiceModule(
  '../redesign-v2/auth/biometricStore.ts',
);
const { protectedOptions } = loadServiceModule('../redesign-v2/auth/protectedStorage.ts');

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

function createRuntime(options = {}) {
  const calls = [];
  const values = new Map();
  const secureStore = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
    canUseBiometricAuthentication: () => options.canUseBiometrics ?? true,
    async getItemAsync(key, secureOptions) {
      calls.push({ kind: 'get', key, options: secureOptions });
      if (options.throwOnAccess) throw new Error('secure store unavailable');
      if (options.invalidated && key === BIOMETRIC_SESSION_KEY) return null;
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value, secureOptions) {
      calls.push({ kind: 'set', key, options: secureOptions });
      if (options.throwOnAccess) throw new Error('secure store unavailable');
      if (
        options.dropOversizedWrites &&
        key === BIOMETRIC_SESSION_KEY &&
        Buffer.byteLength(value, 'utf8') > 2_048
      ) {
        return;
      }
      values.set(key, value);
    },
    async deleteItemAsync(key, secureOptions) {
      calls.push({ kind: 'delete', key, options: secureOptions });
      if (options.throwOnDelete) throw new Error('secure store delete failed');
      if (key !== BIOMETRIC_SESSION_KEY) values.delete(key);
    },
    async read(_id, key) {
      const value = await this.getItemAsync(key, protectedOptions(this));
      return value === null ? { status: 'absent' } : { status: 'ok', value, hardwareVerified: true };
    },
    async write(_id, key, value) {
      await this.setItemAsync(key, value, protectedOptions(this));
      return { status: 'ok', hardwareVerified: true };
    },
    async delete(key) {
      calls.push({ kind: 'delete', key });
      if (options.throwOnDelete) throw new Error('native delete failed');
      values.delete(key);
    },
    async cancel() {},
    async canUseBiometrics() { return this.canUseBiometricAuthentication?.() ?? false; },
    async hasSession(key) { return values.has(key); },
  };
  const sessions = {
    async clearLocalState() {
      calls.push({ kind: 'clear-local' });
      if (options.throwOnClear) throw new Error('local session clear failed');
    },
  };
  return { calls, secureStore, sessions, values };
}

const session = {
  accessToken: 'access-secret',
  refreshToken: 'refresh-secret',
  expiresAt: '2030-01-01T00:00:00.000Z',
  sessionId: 'session-id',
  deviceId: 'device-id',
  tenantId: 'tenant-id',
  principalId: 'principal-id',
  authMode: 'native-credential',
};

test('screen-lock enrollment works without fingerprints and keeps its method on renewal', async () => {
  const runtime = createRuntime({ canUseBiometrics: false });
  let screenLock = false;
  const hardware = { ...runtime.secureStore,
    canUseScreenLock: async () => true,
    usesScreenLock: async () => screenLock,
    async enroll(id, key, value, useScreenLock) {
      screenLock = useScreenLock;
      return this.write(id, key, value);
    },
  };
  const store = new BiometricSessionStore({ secureStore: runtime.secureStore, hardwareModule: hardware, sessions: runtime.sessions });
  try {
    await store.enable(session, 'screen-lock');
    assert.equal(await store.usesScreenLock(), true);
    await store.update({ ...session, refreshToken: 'rotated-refresh' });
    const result = await store.read();
    assert.equal(result.status, 'ok');
    assert.equal(result.session.refreshToken, 'rotated-refresh');
    assert.equal(await store.usesScreenLock(), true);
    await store.disable();
    assert.equal(await store.isEnabled(), false);
    assert.equal(await store.hasSavedSession(), false);
  } finally { store.release(); }
});

test('a second unlock method cannot replace a working enrollment', async () => {
  const runtime = createRuntime();
  const hardware = { ...runtime.secureStore, canUseScreenLock: async () => true };
  const store = new BiometricSessionStore({ secureStore: runtime.secureStore, hardwareModule: hardware, sessions: runtime.sessions });
  try {
    await store.enable(session);
    await assert.rejects(store.enable(session, 'screen-lock'));
    assert.equal(await store.isEnabled(), true);
    assert.equal((await store.read()).status, 'ok');
  } finally { store.release(); }
});

test('public encrypted updates save newest minimized context without a private read or clearing live authority', async () => {
  const runtime = createRuntime({ canUseBiometrics: false });
  runtime.values.set(BIOMETRIC_ENABLED_KEY, 'true');
  const store = new BiometricSessionStore({ secureStore: runtime.secureStore, hardwareModule: runtime.secureStore, sessions: runtime.sessions });
  await store.update({ ...session, refreshToken: 'rotated-refresh' });
  const saved = JSON.parse(runtime.values.get(BIOMETRIC_SESSION_KEY));
  assert.equal(saved.refreshToken, 'rotated-refresh');
  assert.equal(saved.accessToken, undefined);
  assert.equal(runtime.calls.some((call) => call.kind === 'clear-local' || (call.kind === 'get' && call.key === BIOMETRIC_SESSION_KEY)), false);
  store.release();
});

test('obsolete queued encrypted updates cannot overwrite the current envelope', async () => {
  const runtime = createRuntime();
  runtime.values.set(BIOMETRIC_ENABLED_KEY, 'true');
  let finish;
  let writeStarted;
  const started = new Promise((resolve) => { writeStarted = resolve; });
  const hardware = { ...runtime.secureStore, write: async (_id, key, value) => {
    writeStarted();
    await new Promise((resolve) => { finish = resolve; });
    runtime.values.set(key, value);
    return { status: 'ok', hardwareVerified: true };
  } };
  const store = new BiometricSessionStore({ secureStore: runtime.secureStore, hardwareModule: hardware, sessions: runtime.sessions });
  const first = store.update({ ...session, refreshToken: 'current-refresh' });
  let obsoleteCurrent = true;
  const obsolete = store.update({ ...session, refreshToken: 'obsolete-refresh' }, () => obsoleteCurrent);
  await started;
  obsoleteCurrent = false;
  finish();
  await first;
  await assert.rejects(obsolete, (error) => error.code === 'cancelled');
  assert.equal(JSON.parse(runtime.values.get(BIOMETRIC_SESSION_KEY)).refreshToken, 'current-refresh');
  store.release();
});

test('encrypted update cannot create an enrollment when its flag is absent', async () => {
  const runtime = createRuntime();
  const store = new BiometricSessionStore({ secureStore: runtime.secureStore, hardwareModule: runtime.secureStore, sessions: runtime.sessions });
  await assert.rejects(store.update(session), /not enabled/);
  assert.equal(runtime.values.has(BIOMETRIC_SESSION_KEY), false);
  store.release();
});

test('saved ciphertext presence does not read the protected token or prompt', async () => {
  const runtime = createRuntime();
  runtime.values.set(BIOMETRIC_SESSION_KEY, 'sealed');
  const store = new BiometricSessionStore({ secureStore: runtime.secureStore, hardwareModule: runtime.secureStore, sessions: runtime.sessions });
  assert.equal(await store.hasSavedSession(), true);
  assert.equal(runtime.calls.length, 0);
  store.release();
});

test('server cleanup attempts native and legacy removal and refuses either deletion failure', async () => {
  for (const failing of ['native', 'legacy']) {
    const runtime = createRuntime();
    const deletions = [];
    const hardware = { ...runtime.secureStore,
      cancel: async () => { deletions.push('cancel'); },
      delete: async () => { deletions.push('native'); if (failing === 'native') throw new Error('native delete refused'); },
    };
    const legacy = { ...runtime.secureStore,
      deleteItemAsync: async (key, options) => {
        if (key === BIOMETRIC_SESSION_KEY) {
          deletions.push('legacy');
          assert.equal(options.requireAuthentication, true);
          if (failing === 'legacy') throw new Error('legacy delete refused');
        } else deletions.push('flag');
      },
    };
    const store = new BiometricSessionStore({ secureStore: legacy, hardwareModule: hardware, sessions: runtime.sessions });
    await assert.rejects(store.clearForServerSwitch(), /could not be removed/);
    assert.deepEqual(deletions.sort(), ['flag', 'legacy', 'native']);
    store.release();
  }
});

test('store wiring uses the injected authenticated native boundary', async () => {
  const runtime = createRuntime();
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });
  await store.enable(session);

  const write = runtime.calls.find(
    (call) => call.kind === 'set' && call.key === BIOMETRIC_SESSION_KEY,
  );
  assert.ok(write, 'protected session write reached expo-secure-store');
  const expected = protectedOptions(runtime.secureStore);
  assert.equal(write.options?.requireAuthentication, true);
  assert.equal(write.options?.keychainAccessible, expected.keychainAccessible);
  assert.equal(write.options?.keychainService, expected.keychainService);
});

test('enabling clears the resumable unprotected session only after protected writes', async () => {
  const runtime = createRuntime();
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });
  await store.enable(session);

  const relevant = runtime.calls
    .filter((call) => call.kind === 'set' || call.kind === 'clear-local')
    .map((call) => (call.kind === 'set' ? `${call.kind}:${call.key}` : call.kind));
  assert.deepEqual(relevant, [
    `set:${BIOMETRIC_SESSION_KEY}`,
    `set:${BIOMETRIC_ENABLED_KEY}`,
    'clear-local',
  ]);
  assert.equal(
    runtime.calls.some((call) => call.kind === 'get' && call.key === BIOMETRIC_SESSION_KEY),
    false,
  );
});

test('launch capability checks read only the unprotected enabled flag', async () => {
  const runtime = createRuntime();
  runtime.values.set(BIOMETRIC_ENABLED_KEY, 'true');
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });

  assert.equal(await store.isEnabled(), true);
  assert.equal(await store.canUseBiometrics(), true);
  assert.deepEqual(
    runtime.calls.map((call) => ({
      key: call.key,
      requireAuthentication: call.options?.requireAuthentication,
    })),
    [{ key: BIOMETRIC_ENABLED_KEY, requireAuthentication: false }],
  );
});

test('stored material contains only resumable session fields and never a password', async () => {
  const runtime = createRuntime();
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });
  await store.enable({
    ...session,
    accessToken: 'x'.repeat(7_000),
    password: 'never-store-this',
  });

  const stored = runtime.values.get(BIOMETRIC_SESSION_KEY);
  assert.equal(stored.includes('never-store-this'), false);
  assert.equal(stored.includes('password'), false);
  assert.equal(stored.includes('accessToken'), false);
  assert.ok(Buffer.byteLength(stored, 'utf8') <= 2_048);
  assert.deepEqual(normalize(JSON.parse(stored)), {
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
    sessionId: session.sessionId,
    deviceId: session.deviceId,
    tenantId: session.tenantId,
    principalId: session.principalId,
    authMode: session.authMode,
  });
});

test('a valid protected session round-trips only while biometric mode is enabled', async () => {
  const runtime = createRuntime();
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });
  await store.enable(session);

  assert.equal(await store.isEnabled(), true);
  assert.deepEqual(normalize(await store.read()), {
    status: 'ok',
    session: {
      refreshToken: session.refreshToken,
      expiresAt: session.expiresAt,
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      tenantId: session.tenantId,
      principalId: session.principalId,
      authMode: session.authMode,
    },
  });

  await store.disable();
  assert.equal(await store.isEnabled(), false);
  assert.deepEqual(normalize(await store.read()), { status: 'absent' });
});

// The error this mock throws is the one the installed Android module actually produces.
// A KeyPermanentlyInvalidatedException never reaches JavaScript on this path - SecureStore's
// own getItemImpl catches it and returns null instead (SecureStoreModule.kt, "The requested
// key has been permanently invalidated. Returning null"), which is the separate test below.
// What DOES arrive here is DecryptException, wrapping any security failure the keystore
// raises while decoding, worded by SecureStoreExceptions.kt exactly as written below. Mocking
// the exception the module swallows tested a branch the phone can never take.
test('an undecryptable protected entry returns unreadable and invalidates biometric state', async () => {
  const runtime = createRuntime();
  runtime.values.set(BIOMETRIC_ENABLED_KEY, 'true');
  runtime.values.set(BIOMETRIC_SESSION_KEY, JSON.stringify(session));
  runtime.secureStore.getItemAsync = async (key, secureOptions) => {
    runtime.calls.push({ kind: 'get', key, options: secureOptions });
    if (key === BIOMETRIC_SESSION_KEY) {
      throw new Error(
        `Could not decrypt the value for key '${BIOMETRIC_SESSION_KEY}' under keychain 'veyviz.mobile.v2.biometric'. Caused by: unknown`,
      );
    }
    return runtime.values.get(key) ?? null;
  };
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });

  assert.deepEqual(normalize(await store.read()), { status: 'unreadable' });
  assert.equal(runtime.values.has(BIOMETRIC_ENABLED_KEY), false);
  assert.equal(runtime.values.has(BIOMETRIC_SESSION_KEY), false);
});

test('a missing protected entry reports storage failure without blaming fingerprint enrollment', async () => {
  const runtime = createRuntime();
  runtime.values.set(BIOMETRIC_ENABLED_KEY, 'true');
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });

  assert.deepEqual(normalize(await store.read()), { status: 'storage-failure' });
  assert.equal(runtime.values.has(BIOMETRIC_ENABLED_KEY), false);
  assert.equal(runtime.values.has(BIOMETRIC_SESSION_KEY), false);
});

test('a readable legacy entry is normalized so its access token never leaves protected storage', async () => {
  const runtime = createRuntime();
  runtime.values.set(BIOMETRIC_ENABLED_KEY, 'true');
  runtime.values.set(BIOMETRIC_SESSION_KEY, JSON.stringify(session));
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });

  assert.deepEqual(normalize(await store.read()), {
    status: 'ok',
    session: {
      refreshToken: session.refreshToken,
      expiresAt: session.expiresAt,
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      tenantId: session.tenantId,
      principalId: session.principalId,
      authMode: session.authMode,
    },
  });
});

test('corrupt or incomplete protected material is never partially trusted', async () => {
  for (const stored of ['{not json', JSON.stringify({ accessToken: 'only-one-field' })]) {
    const runtime = createRuntime();
    runtime.values.set(BIOMETRIC_ENABLED_KEY, 'true');
    runtime.values.set(BIOMETRIC_SESSION_KEY, stored);
    const store = new BiometricSessionStore({
      secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
      sessions: runtime.sessions,
    });

    assert.deepEqual(normalize(await store.read()), { status: 'storage-failure' });
    assert.equal(runtime.values.has(BIOMETRIC_ENABLED_KEY), false);
    assert.equal(runtime.values.has(BIOMETRIC_SESSION_KEY), false);
  }
});

test('unavailable secure storage and unusable biometrics return no session', async () => {
  const unavailable = createRuntime({ throwOnAccess: true });
  const unavailableStore = new BiometricSessionStore({
    secureStore: unavailable.secureStore,
    hardwareModule: unavailable.secureStore,
    sessions: unavailable.sessions,
  });
  assert.deepEqual(normalize(await unavailableStore.read()), { status: 'absent' });
  await assert.rejects(
    unavailableStore.enable(session),
    /Unable to enable biometric session protection/,
  );

  const unusable = createRuntime({ canUseBiometrics: false });
  unusable.values.set(BIOMETRIC_ENABLED_KEY, 'true');
  unusable.values.set(BIOMETRIC_SESSION_KEY, JSON.stringify(session));
  const unusableStore = new BiometricSessionStore({
    secureStore: unusable.secureStore,
    hardwareModule: unusable.secureStore,
    sessions: unusable.sessions,
  });
  // A sensor that cannot be used RIGHT NOW is not evidence that the owner's fingerprint
  // enrolment is finished. expo-secure-store answers false here for a sensor that is merely
  // busy and for a state the phone could not determine, and this used to delete the
  // enrolment outright over it - a full sign-in from scratch for a condition that clears
  // itself. The entry survives and another go is offered.
  assert.deepEqual(normalize(await unusableStore.read()), { status: 'retry', reason: 'failed' });
  assert.equal(unusable.values.get(BIOMETRIC_ENABLED_KEY), 'true');
  assert.equal(unusable.values.has(BIOMETRIC_SESSION_KEY), true);
  // Writing a new one is still refused: an entry that cannot be sealed must not be promised.
  await assert.rejects(
    unusableStore.enable(session),
    /Unable to enable biometric session protection/,
  );
});

test('failed duplicate cleanup rolls back the biometric copy and enabled flag', async () => {
  const runtime = createRuntime({ throwOnClear: true });
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });

  await assert.rejects(store.enable(session), /Unable to enable biometric session protection/);
  assert.equal(runtime.values.has(BIOMETRIC_ENABLED_KEY), false);
  assert.equal(runtime.values.has(BIOMETRIC_SESSION_KEY), false);
});

test('enable refuses a value the store would silently drop and preserves the local session', async () => {
  const runtime = createRuntime({ dropOversizedWrites: true });
  const store = new BiometricSessionStore({
    secureStore: runtime.secureStore,
    hardwareModule: runtime.secureStore,
    sessions: runtime.sessions,
  });

  await assert.rejects(
    store.enable({
      ...session,
      refreshToken: 'x'.repeat(2_100),
    }),
    /Unable to enable biometric session protection/,
  );
  assert.equal(
    runtime.calls.some((call) => call.kind === 'clear-local'),
    false,
  );
  assert.equal(runtime.values.has(BIOMETRIC_ENABLED_KEY), false);
  assert.equal(runtime.values.has(BIOMETRIC_SESSION_KEY), false);
});
