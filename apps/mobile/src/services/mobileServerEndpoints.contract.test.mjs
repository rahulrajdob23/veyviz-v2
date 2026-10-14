import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, env = {}, cache = new Map()) {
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
    if (!specifier.startsWith('.')) return nodeRequire(specifier);
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, env, cache);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    Date,
    URL,
    AbortController,
    AbortSignal,
    process: { env },
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

// A fresh module graph per call: the selected server is module state, so tests must
// not inherit each other's choice.
function loadEndpoints(apiBaseUrl) {
  const env = apiBaseUrl === undefined ? {} : { EXPO_PUBLIC_API_BASE_URL: apiBaseUrl };
  const cache = new Map();
  const load = (fileName) => loadTypeScriptModule(path.join(currentDir, fileName), env, cache);
  return {
    endpoints: load('mobileServerEndpoints.ts'),
    load,
  };
}

// Shaped as the platform module, not as the app's own NativeSecureStorage: the session
// runtime and the biometric store both take one of these, and only the second one needs
// canUseBiometricAuthentication. `refuseDeleteOf` is the invalidated-keystore-key case -
// a delete the platform is allowed to reject - which is the realistic way a server switch
// fails closed.
function createSecureStorage({ refuseDeleteOf = [] } = {}) {
  const values = new Map();
  const serviceValues = new Map();
  const protectedValues = new Map();
  let nativeReads = 0;
  const refused = new Set(refuseDeleteOf);
  const qualified = (key, options) => `${options?.keychainService ?? ''}::${key}`;
  return {
    values,
    protectedValues,
    nativeReadCount: () => nativeReads,
    getProtectedValue: (key) => protectedValues.get(key) ?? null,
    getFlagValue: (key) => serviceValues.get(`veyviz.mobile.v2.biometric-state::${key}`) ?? null,
    async getItemAsync(key, options) {
      return (options?.keychainService ? serviceValues.get(qualified(key, options)) : values.get(key)) ?? null;
    },
    async setItemAsync(key, value, options) {
      if (options?.keychainService) serviceValues.set(qualified(key, options), value);
      else values.set(key, value);
    },
    async deleteItemAsync(key, options) {
      const map = options?.keychainService ? serviceValues : values;
      const entry = options?.keychainService ? qualified(key, options) : key;
      if (refused.has(key) && map.has(entry)) throw new Error('That legacy keystore key could not be deleted.');
      map.delete(entry);
    },
    canUseBiometricAuthentication: () => true,
    hardwareModule: {
      canUseBiometrics: async () => true,
      hasSession: async (key) => protectedValues.has(key),
      read: async (_attempt, key) => {
        nativeReads += 1;
        return protectedValues.has(key)
          ? { status: 'ok', value: protectedValues.get(key), hardwareVerified: true } : { status: 'absent' };
      },
      write: async (_attempt, key, value) => { protectedValues.set(key, value); return { status: 'ok', hardwareVerified: true }; },
      cancel: async () => undefined,
      delete: async (key) => {
        if (refused.has(key) && protectedValues.has(key)) throw new Error('That native keystore key could not be deleted.');
        protectedValues.delete(key);
      },
    },
  };
}

const ENROLLED_SESSION = {
  accessToken: 'cloud-access-token',
  refreshToken: 'cloud-refresh-token',
  expiresAt: '2099-01-01T00:00:00.000Z',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'kgf-studio',
  principalId: 'principal-1',
  authMode: 'native-credential',
};

// The app builds both of these against one secure store, and the wiring under test is
// entirely in their constructors, so nothing here may stub either of them.
function wireRealSessionHolders(load, secureStorage) {
  const sessions = load('mobileSessionRuntime.ts');
  const biometrics = load('../redesign-v2/auth/biometricStore.ts');
  const runtime = new sessions.NativeMobileSessionRuntime({ api: {}, secureStorage });
  const store = new biometrics.BiometricSessionStore({
    secureStore: secureStorage,
    hardwareModule: secureStorage.hardwareModule,
    sessions: runtime,
  });
  return { runtime, store, keys: biometrics };
}

// Values built inside the vm realm carry that realm's prototypes, so deepEqual has to
// compare plain structure rather than references.
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

const BOX = { name: 'Front desk box', baseUrl: 'https://box.veyviz.invalid', kind: 'onprem' };

test('seeds the build-time address as the cloud server on first run', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();

  // Before anything is loaded the app already answers with the build-time address,
  // so a shipped install that never adds a server behaves exactly as it does today.
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');

  const result = await endpoints.loadMobileServerEndpoints(secureStorage);

  assert.equal(result.ok, true);
  assert.deepEqual(plain(result.data), {
    servers: [
      {
        id: 'veyviz-cloud',
        name: 'Veyviz Cloud',
        baseUrl: 'https://hub.veyviz.com',
        kind: 'cloud',
      },
    ],
    selectedId: 'veyviz-cloud',
  });
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
  assert.deepEqual([...secureStorage.values.keys()], ['veyviz.mobile.servers.v1']);
});

test('keeps the fail-loud sentinel when no server is configured anywhere', async () => {
  const { endpoints } = loadEndpoints(undefined);
  const secureStorage = createSecureStorage();

  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://mobile-api-unconfigured.invalid');
  const result = await endpoints.loadMobileServerEndpoints(secureStorage);

  assert.equal(result.ok, true);
  assert.deepEqual(plain(result.data), { servers: [], selectedId: null });
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://mobile-api-unconfigured.invalid');
  assert.equal(secureStorage.values.size, 0);
});

test('a saved server survives a restart and an explicit address still wins', async () => {
  const secureStorage = createSecureStorage();
  const first = loadEndpoints('https://hub.veyviz.com').endpoints;
  await first.loadMobileServerEndpoints(secureStorage);
  await first.saveMobileServer(secureStorage, BOX);
  await first.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  const afterRestart = loadEndpoints('https://hub.veyviz.com').endpoints;
  const reloaded = await afterRestart.loadMobileServerEndpoints(secureStorage);

  assert.equal(reloaded.ok, true);
  assert.equal(reloaded.data.selectedId, 'https://box.veyviz.invalid');
  assert.equal(afterRestart.resolveMobileApiBaseUrl(), 'https://box.veyviz.invalid');
  assert.equal(
    afterRestart.resolveMobileApiBaseUrl('https://explicit.veyviz.invalid'),
    'https://explicit.veyviz.invalid',
  );
});

test('switching server repoints the media runtimes built afterwards', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const playback = load('mobileRecordingPlaybackRuntime.ts');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);

  const sources = [];
  const started = async () => {
    const runtime = playback.createExpoRecordingPlaybackRuntimeFromEnv((source) =>
      sources.push(source),
    );
    return runtime.startPlayback({
      session: { accessToken: 'access-secret', tenantId: 'kgf' },
      recordingId: 'recording-1',
    });
  };

  assert.equal((await started()).ok, true);
  assert.equal(
    sources.at(-1).uri,
    'https://hub.veyviz.com/api/mobile/v1/recordings/recording-1/clip',
  );

  const saved = await endpoints.saveMobileServer(secureStorage, BOX);
  assert.equal(saved.ok, true);
  // Adding a server is not choosing it.
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');

  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');
  assert.equal(switched.ok, true);
  assert.equal((await started()).ok, true);
  assert.equal(
    sources.at(-1).uri,
    'https://box.veyviz.invalid/api/mobile/v1/recordings/recording-1/clip',
  );
});

test('signed-in state is dropped before the new server address is visible', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  const clearedWhileAddressWas = [];
  const release = endpoints.registerMobileServerSessionClear(async () => {
    clearedWhileAddressWas.push(endpoints.resolveMobileApiBaseUrl());
  });

  await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  // The address recorded inside the clear is the OLD one. That ordering is the whole
  // security boundary: no token issued by one server can be built into a request to
  // another, because the session is already gone before the address changes.
  assert.deepEqual(clearedWhileAddressWas, ['https://hub.veyviz.com']);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://box.veyviz.invalid');

  release();
  await endpoints.selectMobileServer(secureStorage, 'veyviz-cloud');
  assert.deepEqual(clearedWhileAddressWas, ['https://hub.veyviz.com']);
});

test('a session that cannot be cleared keeps the phone on its current server', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);
  endpoints.registerMobileServerSessionClear(async () => {
    throw new Error('keychain locked');
  });

  const blocked = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'MOBILE_SERVER_SWITCH_BLOCKED');
  assert.equal(blocked.error.retryable, true);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
});

// The registration above is only worth having if the thing that actually holds the
// session performs it. Construct the real session runtime, not a stub.
test('the real session runtime drops its stored session when the server changes', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const sessions = load('mobileSessionRuntime.ts');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  new sessions.NativeMobileSessionRuntime({ api: {}, secureStorage });
  await secureStorage.setItemAsync(
    'veyviz.mobile.session.v1',
    JSON.stringify({ accessToken: 'cloud-access-token', tenantId: 'kgf' }),
  );

  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(switched.ok, true);
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.session.v1'), null);
});

// The test above is true and, on the phone this ships to, proves nothing: an enrolled
// owner has no unprotected session to delete, because enable() deletes it on purpose. The
// refresh token lives under a second key that used to have no clear registered at all, so
// the switch threw away an empty entry and the cloud token survived it. Real store, real
// enrolment, real key name.
test('a fingerprint-sealed session is destroyed when the server changes', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  const { store } = wireRealSessionHolders(load, secureStorage);
  await secureStorage.setItemAsync('veyviz.mobile.session.v1', JSON.stringify(ENROLLED_SESSION));
  await store.enable(ENROLLED_SESSION);

  // This is the state the defect lived in, asserted rather than described: the only copy
  // of the refresh token on this phone is the sealed one.
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.session.v1'), null);
  assert.match(
    await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'),
    /cloud-refresh-token/,
  );
  assert.equal(await secureStorage.getFlagValue('veyviz.mobile.v2.biometric-enabled'), 'true');

  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(switched.ok, true);
  assert.equal(await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'), null);
  assert.equal(await secureStorage.getFlagValue('veyviz.mobile.v2.biometric-enabled'), null);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://box.veyviz.invalid');
});

// MOBILE_SERVER_SWITCH_BLOCKED was advertised and unreachable: the one registered clear
// always resolved. A keystore key the platform refuses to delete is the ordinary way it
// fires, and it must fire with the sealed token still on the phone.
test('a sealed session that cannot be deleted keeps the phone on its current server', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage({
    refuseDeleteOf: ['veyviz.mobile.v2.biometric-session'],
  });
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  const { store } = wireRealSessionHolders(load, secureStorage);
  await store.enable(ENROLLED_SESSION);
  await secureStorage.setItemAsync('veyviz.mobile.session.v1', JSON.stringify(ENROLLED_SESSION));

  const blocked = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'MOBILE_SERVER_SWITCH_BLOCKED');
  assert.equal(blocked.error.retryable, true);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
  assert.match(
    await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'),
    /cloud-refresh-token/,
  );
  // The other holder still ran and its state is gone, so the message may not claim the
  // switch was a no-op. It says what is certainly true and what to do about the rest.
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.session.v1'), null);
  assert.match(blocked.error.message, /stayed on its current server - sign in again/);
});

test('the signed-in state held in memory is dropped before the address moves', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  // Stands in for the ref AuthenticatedApp holds and the live pool starts every camera
  // on. Nulled synchronously, as RedesignV2App does it, because a React state update
  // lands a tick after the address has already changed - and a lease renewal fires on a
  // timer, inside that tick.
  const inMemory = { current: { accessToken: 'cloud-access-token' } };
  endpoints.registerMobileServerSessionClear(async () => {
    inMemory.current = null;
    await Promise.resolve();
  });

  const whatAStreamWouldSend = () => ({
    host: endpoints.resolveMobileApiBaseUrl(),
    token: inMemory.current?.accessToken ?? null,
  });
  const before = whatAStreamWouldSend();
  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');
  const after = whatAStreamWouldSend();

  assert.equal(switched.ok, true);
  // The pair that must never exist is the new host holding the old token.
  assert.deepEqual(before, { host: 'https://hub.veyviz.com', token: 'cloud-access-token' });
  assert.deepEqual(after, { host: 'https://box.veyviz.invalid', token: null });
});

// The in-memory holder is React state, so the wiring itself is what this file can guard.
// If the registration or the synchronous null goes, the test above still passes over a
// stand-in while the real app leaks - which is the whole failure this suite exists for.
//
// Everything below is asserted against the BODY of the registered clear, cut out of the
// file first, and in order. Matching the calls anywhere in a 700-line component was the
// hole in the previous version of this test: moving `await controller.signOut()` into an
// unrelated button handler, or leaving the revoke behind after the local state had already
// been destroyed, both kept it green while the app did the wrong thing.
test('the app registers its in-memory session holder, and clears it in the right order', () => {
  const source = fs.readFileSync(path.join(currentDir, '../redesign-v2/RedesignV2App.tsx'), 'utf8');

  // Anchored on there being exactly one. The match below takes the FIRST registration in
  // the file, so a second one inserted above it would quietly become the thing every
  // assertion here is made about, while the real in-memory holder went unchecked.
  assert.equal(
    (source.match(/registerMobileServerSessionClear\(/g) ?? []).length,
    1,
    'RedesignV2App must register exactly one clear - the assertions below name the first',
  );
  const registered = source.match(
    /registerMobileServerSessionClear\(async \(\) => \{([\s\S]*?)\n\s*\}\),/,
  );
  assert.ok(registered, 'RedesignV2App must register a clear with mobileServerEndpoints');
  const body = registered[1];

  // The synchronous half: the ref is nulled before the first await, so a lease renewal
  // firing on a timer inside that tick has nothing to renew with.
  assert.match(
    body,
    /^\s*const leaving = sessionRef\.current;\s*\n\s*sessionRef\.current = null;/,
    'the in-memory session must be captured and nulled before the first await',
  );

  const steps = [
    'await runtimes.livePool.stopAll();',
    'if (leaving) await controller.sessions.revokeCapturedSession(leaving);',
    'runtimes.acknowledgement.purgeAllAuthorities(),',
    'runtimes.triageRuntime.purgeAllAuthorities(),',
    'await controller.signOut();',
  ];
  let cursor = -1;
  for (const step of steps) {
    const at = body.indexOf(step);
    assert.ok(at >= 0, `the registered clear must call: ${step}`);
    assert.ok(at > cursor, `${step} must come after the step before it`);
    cursor = at;
  }
  assert.match(body, /await purgeMobileAuthorityIntents\(/);
  assert.match(body, /finally\s*\{\s*await controller\.signOut\(\);/);
});

test('queued intent refusals block server change, attempt both stores and still revoke locally', async () => {
  for (const refusedStore of ['acknowledgement', 'triage']) {
    const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
    const storage = createSecureStorage();
    await endpoints.loadMobileServerEndpoints(storage);
    await endpoints.saveMobileServer(storage, BOX);
    const deleted = [];
    let refuseDelete = true;
    const intentStorage = {
      ...storage,
      async deleteItemAsync(key, options) {
        deleted.push(key);
        if (refuseDelete && key.includes(refusedStore === 'acknowledgement' ? 'acknowledgement' : 'triage')) throw new Error('delete refused');
        await storage.deleteItemAsync(key, options);
      },
    };
    const ack = new (load('mobileAlertAcknowledgementRuntime.ts').NativeMobileAlertAcknowledgementRuntime)({ api: {}, secureStorage: intentStorage });
    const triageModule = loadServiceModule('mobileLnprTriageRuntime.ts', {
      requireOverrides: {
        'expo-crypto': { getRandomBytesAsync: async () => { throw new Error('Purge must not generate an idempotency key.'); } },
      },
    });
    const triage = new triageModule.NativeMobileLnprTriageRuntime({ api: {}, secureStorage: intentStorage });
    let signedOut = false;
    endpoints.registerMobileServerSessionClear(async () => {
      try {
        await endpoints.purgeMobileAuthorityIntents(storage, [
          () => ack.purgeAllAuthorities(), () => triage.purgeAllAuthorities(),
        ]);
      } finally { signedOut = true; }
    });
    const result = await endpoints.selectMobileServer(storage, 'https://box.veyviz.invalid');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_SERVER_SWITCH_BLOCKED');
    assert.equal(deleted.length, 2, 'both actual intent stores must attempt deletion');
    assert.equal(signedOut, true);
    assert.equal(await endpoints.hasPendingMobileAuthorityCleanup(storage), true);
    assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
    const restarted = loadEndpoints('https://hub.veyviz.com').endpoints;
    assert.equal(await restarted.hasPendingMobileAuthorityCleanup(storage), true, 'restart must preserve the entry gate');
    refuseDelete = false;
    await restarted.purgeMobileAuthorityIntents(storage, [() => ack.purgeAllAuthorities(), () => triage.purgeAllAuthorities()]);
    assert.equal(await restarted.hasPendingMobileAuthorityCleanup(storage), false);
  }
});

test('strict intent cleanup waits for rejection and accepts only explicit deletion success', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const storage = createSecureStorage();
  let secondFinished = false;
  await assert.rejects(endpoints.purgeMobileAuthorityIntents(storage, [
    () => { throw new Error('synchronous deletion failure'); },
    async () => { await Promise.resolve(); secondFinished = true; return true; },
  ]), /Queued actions could not be cleared/);
  assert.equal(secondFinished, true);
  await assert.rejects(endpoints.purgeMobileAuthorityIntents(storage, [async () => undefined]), /Queued actions/);
  await endpoints.purgeMobileAuthorityIntents(storage, [async () => true, async () => true]);
  assert.equal(await endpoints.hasPendingMobileAuthorityCleanup(storage), false);
  assert.equal(await endpoints.hasPendingMobileAuthorityCleanup({ getItemAsync: async () => { throw new Error('unavailable'); } }), true);
});

test('entry holds the cleanup retry gate above signed-in tree replacement', () => {
  const source = fs.readFileSync(path.join(currentDir, '../redesign-v2/RedesignV2App.tsx'), 'utf8');
  const resolved = source.slice(source.indexOf('function ResolvedApp('));
  assert.ok(resolved.indexOf('if (cleanupBlocked)') < resolved.indexOf("controller.destination?.route === 'Tabs'"));
  assert.match(resolved, /hasPendingMobileAuthorityCleanup\(controller\.secureStorage\)/);
  assert.match(resolved, /purgeMobileAuthorityIntents\(controller\.secureStorage, \[/);
  assert.match(source, /switchAccount: \(\) => changeAuthority\(controller\.switchAccount\)/);
  assert.match(source, /switchWorkspace: \(workspace\) => changeAuthority\(\(\) => controller\.switchWorkspace\(workspace\)\)/);
});

// The registered clear above is where the revoke has to live, and this is why. signOut()
// asks the session runtime to log out, and the runtime reads the session back out of the
// phone before it revokes anything - by which point its own registered clear has taken it,
// and for a fingerprint-enrolled owner there was never an unprotected copy to take. So the
// old server kept the session live until it expired on its own.
test('the old server is revoked from the session in hand, not from storage', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const sessions = load('mobileSessionRuntime.ts');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  const revoked = [];
  const runtime = new sessions.NativeMobileSessionRuntime({
    api: {
      logout: async (session) => {
        // Recorded at the moment of the call: a revoke that lands after the address has
        // moved is a revoke sent to the new box about a session it never issued.
        revoked.push({
          host: endpoints.resolveMobileApiBaseUrl(),
          token: session.accessToken,
        });
        return { ok: true, data: {}, meta: {} };
      },
    },
    secureStorage,
  });
  await secureStorage.setItemAsync('veyviz.mobile.session.v1', JSON.stringify(ENROLLED_SESSION));

  // What AuthenticatedApp holds in memory and hands to revokeCapturedSession.
  const held = { ...ENROLLED_SESSION };
  endpoints.registerMobileServerSessionClear(() => runtime.revokeCapturedSession(held));

  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(switched.ok, true);
  assert.deepEqual(revoked, [{ host: 'https://hub.veyviz.com', token: 'cloud-access-token' }]);

  // And the half that used to be relied on: asking the runtime to log out now finds no
  // stored session and calls nobody, so it revokes nothing at all.
  const bySignOut = await runtime.logoutCurrentSession();
  assert.equal(bySignOut.ok, true);
  assert.equal(bySignOut.data.alreadySignedOut, true);
  assert.equal(revoked.length, 1);
});

test('a revoke the old server never answers does not strand the phone on it', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const sessions = load('mobileSessionRuntime.ts');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  // The ordinary reason to reach for a box is that the cloud has stopped answering, so a
  // revoke that cannot be delivered must not be able to hold the phone on the dead server.
  const runtime = new sessions.NativeMobileSessionRuntime({
    api: {
      logout: async () => {
        throw new Error('Network request failed.');
      },
    },
    secureStorage,
  });
  endpoints.registerMobileServerSessionClear(() =>
    runtime.revokeCapturedSession({ ...ENROLLED_SESSION }),
  );

  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(switched.ok, true);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://box.veyviz.invalid');
});

// Concurrently these holders interleaved, and one of them signs the owner out - which
// deletes the same two fingerprint keys another holder is deleting in the opposite order.
// Which one won changed from run to run, so no comment about what a refusal left behind
// could be true. They run one at a time now.
test('the holders are cleared one at a time, never interleaved', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  const trace = [];
  const holder = (name) => async () => {
    trace.push(`${name}:start`);
    await Promise.resolve();
    await Promise.resolve();
    trace.push(`${name}:end`);
  };
  endpoints.registerMobileServerSessionClear(holder('session'));
  endpoints.registerMobileServerSessionClear(holder('fingerprint'));
  endpoints.registerMobileServerSessionClear(holder('signOut'));

  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(switched.ok, true);
  assert.deepEqual(trace, [
    'session:start',
    'session:end',
    'fingerprint:start',
    'fingerprint:end',
    'signOut:start',
    'signOut:end',
  ]);
});

test('a holder that refuses does not skip the holders after it', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  const ran = [];
  endpoints.registerMobileServerSessionClear(async () => {
    ran.push('refused');
    throw new Error('keychain locked');
  });
  endpoints.registerMobileServerSessionClear(async () => {
    ran.push('after');
  });

  const blocked = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');

  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'MOBILE_SERVER_SWITCH_BLOCKED');
  // The thrown Error is built in this file's realm, not the module's, so its message does
  // not survive the instanceof check inside errorMessage - the same realm boundary plain()
  // exists for. The reported sentence is the fallback, and it is still the refusal.
  assert.match(blocked.error.message, /signed-in session could not be cleared/);
  // Stopping at the first refusal would leave the phone half-cleared with no record of it.
  assert.deepEqual(ran, ['refused', 'after']);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
});

// The saved lists on this phone are cached copies of what a server owns, and the SAME
// business carries the same tenantId on our cloud and on a box in their own building - so
// keyed by business and account alone, the cloud's pinned cameras were read straight back
// as the box's the moment the phone was pointed at it.
test("one server's cached lists are never read back as another server's", async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const canonical = load('canonicalLocalState.ts');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);

  const written = new Map();
  const local = new canonical.CanonicalDeviceLocalState({
    getItem: (key) => written.get(key) ?? null,
    setItem: (key, value) => {
      written.set(key, value);
    },
    removeItem: (key) => {
      written.delete(key);
    },
  });
  const pin = { targetType: 'camera', targetId: 'camera-1' };
  await local.upsertPin('kgf-studio', 'principal-1', pin);
  assert.deepEqual(plain(await local.pins('kgf-studio', 'principal-1')), [pin]);

  const switched = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');
  assert.equal(switched.ok, true);

  // Same business, same account, different machine - and the box has never heard of it.
  assert.deepEqual(plain(await local.pins('kgf-studio', 'principal-1')), []);

  // Going back finds it where it was left, which is what makes this a namespace and not a
  // wipe: the cloud's copy was never the box's to show, and never the box's to destroy.
  await endpoints.selectMobileServer(secureStorage, 'veyviz-cloud');
  assert.deepEqual(plain(await local.pins('kgf-studio', 'principal-1')), [pin]);
});

test('a server can be forgotten, and forgetting the selected one clears the session', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);
  await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');
  wireRealSessionHolders(load, secureStorage);
  await secureStorage.setItemAsync(
    'veyviz.mobile.session.v1',
    JSON.stringify({ accessToken: 'box-access-token' }),
  );

  const unknown = await endpoints.forgetMobileServer(secureStorage, 'not-on-this-phone');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'MOBILE_SERVER_UNKNOWN');

  const forgotten = await endpoints.forgetMobileServer(secureStorage, 'https://box.veyviz.invalid');
  assert.equal(forgotten.ok, true);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.session.v1'), null);

  // Forgetting the last one empties the entry, which is the persist() branch that had no
  // caller at all while servers could only ever be added.
  const emptied = await endpoints.forgetMobileServer(secureStorage, 'veyviz-cloud');
  assert.equal(emptied.ok, true);
  assert.deepEqual(plain(emptied.data), { servers: [], selectedId: null });
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.servers.v1'), null);
});

// seedFromBuild rewrites the seeded cloud entry's address from the build, and it used to
// do that by assigning module state directly - past commit(), past every registered
// holder. So an app update that repointed the cloud host moved a signed-in phone onto a
// different server with both copies of the old server's session still on it.
test('an app update that repoints the cloud host is a switch, not a quiet rewrite', async () => {
  const secureStorage = createSecureStorage();
  const first = loadEndpoints('https://hub.veyviz.com').endpoints;
  await first.loadMobileServerEndpoints(secureStorage);
  assert.equal(first.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');

  // The phone as the update finds it: signed in on the cloud, fingerprint enrolled, so the
  // only copy of the refresh token is the sealed one.
  const afterUpdate = loadEndpoints('https://hub2.veyviz.com');
  const { store } = wireRealSessionHolders(afterUpdate.load, secureStorage);
  await secureStorage.setItemAsync('veyviz.mobile.session.v1', JSON.stringify(ENROLLED_SESSION));
  await store.enable(ENROLLED_SESSION);
  assert.match(
    await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'),
    /cloud-refresh-token/,
  );

  const reloaded = await afterUpdate.endpoints.loadMobileServerEndpoints(secureStorage);

  assert.equal(reloaded.ok, true);
  assert.equal(afterUpdate.endpoints.resolveMobileApiBaseUrl(), 'https://hub2.veyviz.com');
  assert.equal(await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'), null);
  assert.equal(await secureStorage.getFlagValue('veyviz.mobile.v2.biometric-enabled'), null);
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.session.v1'), null);
});

test('a cloud host that moved stays put when the old session cannot be destroyed', async () => {
  const secureStorage = createSecureStorage({
    refuseDeleteOf: ['veyviz.mobile.v2.biometric-session'],
  });
  const first = loadEndpoints('https://hub.veyviz.com').endpoints;
  await first.loadMobileServerEndpoints(secureStorage);

  const afterUpdate = loadEndpoints('https://hub2.veyviz.com');
  const { store } = wireRealSessionHolders(afterUpdate.load, secureStorage);
  await store.enable(ENROLLED_SESSION);

  const blocked = await afterUpdate.endpoints.loadMobileServerEndpoints(secureStorage);

  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'MOBILE_SERVER_SWITCH_BLOCKED');
  assert.equal(afterUpdate.endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
  assert.match(
    await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'),
    /cloud-refresh-token/,
  );
});

// This test used to be called 'the first-run seed is not a switch' and asserted cleared === 0
// for the whole first-run branch, which is where the hole was: every handset already in the
// field has never had a servers key written, so the update that repoints the cloud host
// takes the first-run branch and skipped the clear entirely. Nothing is cleared on a
// GENUINELY FRESH install - which is what this now says, and all it says.
test('a fresh install pays nothing for the seed: no sign-out, no keystore delete', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  let cleared = 0;
  endpoints.registerMobileServerSessionClear(async () => {
    cleared += 1;
  });

  const loaded = await endpoints.loadMobileServerEndpoints(secureStorage);

  // No session was ever stored on this phone, so there is no old server holding a token: the
  // resolver was already answering with this same build address. Seeding only makes it
  // selectable, so signing the owner out to do it would be a sign-out for nothing.
  assert.equal(loaded.ok, true);
  assert.equal(cleared, 0);
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
});

// The upgrade that actually carries a host change is a FIRST run: the servers key has never
// been written on any handset in the field, so the seeded-entry rewrite above cannot be what
// protects it - that only ever reaches the second and later launches of a build. Both
// sessions here are written through the real modules that own their keys, so renaming either
// key fails this test rather than silently blinding the check.
test('the first launch after a host change is a switch when a session is already held', async () => {
  const secureStorage = createSecureStorage();
  const afterUpdate = loadEndpoints('https://hub2.veyviz.com');
  const { runtime } = wireRealSessionHolders(afterUpdate.load, secureStorage);

  // Signed in on the old cloud host, not enrolled, and no servers key: exactly the state a
  // shipped install is in when it is handed a build with a different address.
  await runtime.saveSession(ENROLLED_SESSION);
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.servers.v1'), null);

  const loaded = await afterUpdate.endpoints.loadMobileServerEndpoints(secureStorage);

  assert.equal(loaded.ok, true);
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.session.v1'), null);
  assert.equal(afterUpdate.endpoints.resolveMobileApiBaseUrl(), 'https://hub2.veyviz.com');
});

// The other copy, and the one that matters more: an enrolled owner has no unprotected
// session at all, so the only token on the phone is the fingerprint-sealed refresh token.
test('a first launch destroys the sealed refresh token before seeding the new host', async () => {
  const secureStorage = createSecureStorage();
  const afterUpdate = loadEndpoints('https://hub2.veyviz.com');
  const { store } = wireRealSessionHolders(afterUpdate.load, secureStorage);
  await store.enable(ENROLLED_SESSION);
  assert.match(
    await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'),
    /cloud-refresh-token/,
  );

  const loaded = await afterUpdate.endpoints.loadMobileServerEndpoints(secureStorage);

  assert.equal(loaded.ok, true);
  assert.equal(await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'), null);
  assert.equal(await secureStorage.getFlagValue('veyviz.mobile.v2.biometric-enabled'), null);
  assert.equal(afterUpdate.endpoints.resolveMobileApiBaseUrl(), 'https://hub2.veyviz.com');
});

// Every other refusal keeps the phone on the address it was already on. This one cannot: on
// a first run the address being left was never written down, so there is no old address to
// hold - and the build-address fallback IS the new host. Holding nothing is the only answer
// that does not pair the new host with a token the old one issued.
test('a first launch that cannot destroy the held session stops answering at all', async () => {
  const secureStorage = createSecureStorage({
    refuseDeleteOf: ['veyviz.mobile.v2.biometric-session'],
  });
  const afterUpdate = loadEndpoints('https://hub2.veyviz.com');
  const { store } = wireRealSessionHolders(afterUpdate.load, secureStorage);
  await store.enable(ENROLLED_SESSION);

  const blocked = await afterUpdate.endpoints.loadMobileServerEndpoints(secureStorage);

  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'MOBILE_SERVER_SWITCH_BLOCKED');
  assert.match(
    await secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'),
    /cloud-refresh-token/,
  );
  assert.equal(
    afterUpdate.endpoints.resolveMobileApiBaseUrl(),
    'https://mobile-api-unconfigured.invalid',
  );
  // Nothing was written down either, so a relaunch takes the same branch and tries again.
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.servers.v1'), null);
});

// The id used to be the host with every non-alphanumeric run turned into a dash, and a
// slug is not an identity. Distinct machines collapsed onto one entry, so the second save
// silently overwrote the first and pointed its name at somebody else's server.
test('first launch detects native ciphertext without an enabled flag or biometric decrypt', async () => {
  const secureStorage = createSecureStorage();
  const afterUpdate = loadEndpoints('https://hub2.veyviz.com');
  wireRealSessionHolders(afterUpdate.load, secureStorage);
  secureStorage.protectedValues.set('veyviz.mobile.v2.biometric-session', 'orphaned encrypted envelope');
  assert.equal(secureStorage.getFlagValue('veyviz.mobile.v2.biometric-enabled'), null);
  const loaded = await afterUpdate.endpoints.loadMobileServerEndpoints(secureStorage);
  assert.equal(loaded.ok, true);
  assert.equal(secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'), null);
  assert.equal(secureStorage.nativeReadCount(), 0);
});

test('refused legacy namespace deletion blocks host change even when native deletion succeeds', async () => {
  const { endpoints, load } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage({ refuseDeleteOf: ['veyviz.mobile.v2.biometric-session'] });
  await endpoints.loadMobileServerEndpoints(secureStorage);
  await endpoints.saveMobileServer(secureStorage, BOX);
  const { store } = wireRealSessionHolders(load, secureStorage);
  await store.enable(ENROLLED_SESSION);
  const legacyOptions = { keychainService: 'veyviz.mobile.v2.biometric', requireAuthentication: true };
  await secureStorage.setItemAsync('veyviz.mobile.v2.biometric-session', 'legacy sealed refresh', legacyOptions);
  // Allow the native namespace to clear, while the distinct legacy namespace refuses.
  secureStorage.hardwareModule.delete = async (key) => { secureStorage.protectedValues.delete(key); };
  const blocked = await endpoints.selectMobileServer(secureStorage, 'https://box.veyviz.invalid');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'MOBILE_SERVER_SWITCH_BLOCKED');
  assert.equal(secureStorage.getProtectedValue('veyviz.mobile.v2.biometric-session'), null);
  assert.equal(await secureStorage.getItemAsync('veyviz.mobile.v2.biometric-session', legacyOptions), 'legacy sealed refresh');
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://hub.veyviz.com');
});

test('hosts that used to slug alike stay separate servers, and none of them is ours', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);

  await endpoints.saveMobileServer(secureStorage, BOX);
  await endpoints.saveMobileServer(secureStorage, {
    name: 'Back office box',
    baseUrl: 'https://box-veyviz.invalid',
    kind: 'onprem',
  });
  await endpoints.saveMobileServer(secureStorage, {
    name: 'Front desk box, second port',
    baseUrl: 'https://box.veyviz.invalid:8443',
    kind: 'onprem',
  });
  // A customer box that happens to live at our own cloud's host used to be handed the
  // seeded id outright, and seedFromBuild then rewrote its address to ours on next launch.
  await endpoints.saveMobileServer(secureStorage, {
    name: "Customer's own box",
    baseUrl: 'https://veyviz.cloud',
    kind: 'onprem',
  });

  const saved = endpoints.mobileServerEndpoints().servers;
  assert.deepEqual(plain(saved.map((server) => server.id)), [
    'veyviz-cloud',
    'https://box.veyviz.invalid',
    'https://box-veyviz.invalid',
    'https://box.veyviz.invalid:8443',
    'https://veyviz.cloud',
  ]);
  assert.equal(new Set(saved.map((server) => server.id)).size, saved.length);

  const afterUpdate = loadEndpoints('https://hub2.veyviz.com').endpoints;
  const reloaded = await afterUpdate.loadMobileServerEndpoints(secureStorage);
  assert.equal(reloaded.ok, true);
  assert.deepEqual(
    plain(reloaded.data.servers.find((server) => server.id === 'https://veyviz.cloud')),
    {
      id: 'https://veyviz.cloud',
      name: "Customer's own box",
      baseUrl: 'https://veyviz.cloud',
      kind: 'onprem',
    },
  );
});

test('a build address the app would refuse cannot be the fallback either', async () => {
  const { endpoints } = loadEndpoints('http://box.lan:8080');
  const secureStorage = createSecureStorage();

  // seedFromBuild already refused this address, so answering with it left the phone on
  // something that could never become a selectable entry - and so with no way back.
  assert.equal(endpoints.resolveMobileApiBaseUrl(), 'https://mobile-api-unconfigured.invalid');
  const loaded = await endpoints.loadMobileServerEndpoints(secureStorage);
  assert.equal(loaded.ok, true);
  assert.deepEqual(plain(loaded.data), { servers: [], selectedId: null });
});

test('refuses addresses the rest of the app would reject later anyway', async () => {
  const { endpoints } = loadEndpoints('https://hub.veyviz.com');
  const secureStorage = createSecureStorage();
  await endpoints.loadMobileServerEndpoints(secureStorage);

  const insecure = await endpoints.saveMobileServer(secureStorage, {
    ...BOX,
    baseUrl: 'http://192.168.1.50:8080',
  });
  const unnamed = await endpoints.saveMobileServer(secureStorage, { ...BOX, name: '   ' });
  const unknown = await endpoints.selectMobileServer(secureStorage, 'not-on-this-phone');

  assert.equal(insecure.ok, false);
  assert.equal(insecure.error.code, 'MOBILE_SERVER_ADDRESS_INVALID');
  assert.equal(unnamed.ok, false);
  assert.equal(unnamed.error.code, 'MOBILE_SERVER_NAME_REQUIRED');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'MOBILE_SERVER_UNKNOWN');
  assert.equal(endpoints.mobileServerEndpoints().servers.length, 1);
});

test('every create*FromEnv factory takes its address from the resolver', () => {
  const factories = [
    'veyvizPorts.ts',
    'mobileWhepSessionRuntime.ts',
    'mobileAlertEvidenceRuntime.ts',
    'mobileRecordingPlaybackRuntime.ts',
    'mobileRecordingMediaRuntime.ts',
    'mobileRecordingExportDownloadRuntime.ts',
  ];

  for (const fileName of factories) {
    const source = fs.readFileSync(path.join(currentDir, fileName), 'utf8');
    assert.match(source, /resolveMobileApiBaseUrl\(/, `${fileName} must resolve its base URL`);
    assert.doesNotMatch(
      source,
      /EXPO_PUBLIC_API_BASE_URL/,
      `${fileName} must not read the build-time address directly - it is inlined at bundle time`,
    );
  }

  const owners = fs
    .readdirSync(currentDir)
    .filter(
      (name) =>
        name.endsWith('.ts') &&
        fs.readFileSync(path.join(currentDir, name), 'utf8').includes('EXPO_PUBLIC_API_BASE_URL'),
    );
  assert.deepEqual(owners, ['mobileServerEndpoints.ts']);
});
