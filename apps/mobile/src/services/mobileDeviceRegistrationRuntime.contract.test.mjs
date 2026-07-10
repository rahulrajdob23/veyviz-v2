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

function loadTypeScriptModule(sourcePath, cache = new Map(), requireOverrides = {}) {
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
      if (specifier in requireOverrides) return requireOverrides[specifier];
      if (specifier === 'expo-auth-session') {
        return { generateHexStringAsync: async () => 'a'.repeat(64) };
      }
      return nodeRequire(specifier);
    }

    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, cache, requireOverrides);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    process: { env: {} },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function loadRuntime(requireOverrides = {}) {
  return loadTypeScriptModule(
    path.join(currentDir, 'mobileDeviceRegistrationRuntime.ts'),
    new Map(),
    requireOverrides,
  );
}

function createSecureStorage() {
  const values = new Map();
  return {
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

const session = {
  accessToken: 'access-token-1',
  sessionId: 'session-1',
  deviceId: 'device-session-1',
  tenantId: 'tenant-a',
};

test('registers the secure native device with push token when available', async () => {
  const calls = [];
  const { NativeMobileDeviceRegistrationRuntime } = loadRuntime();
  const runtime = new NativeMobileDeviceRegistrationRuntime({
    api: {
      async registerDevice(activeSession, device) {
        calls.push({ activeSession, device });
        return { ok: true, data: { registered: true }, meta: { requestId: 'req-device' } };
      },
    },
    secureStorage: createSecureStorage(),
    platform: 'ios',
    appVersion: '1.0.0',
    osVersion: '18.0',
    pushTokenProvider: async () => 'ExponentPushToken[test-token]',
  });

  const result = await runtime.registerCurrentDevice(session);

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].activeSession, session);
  assert.equal(calls[0].device.platform, 'ios');
  assert.equal(calls[0].device.appVersion, '1.0.0');
  assert.equal(calls[0].device.osVersion, '18.0');
  assert.match(calls[0].device.deviceId, /^mob_[a-f0-9]{32,128}$/);
  assert.equal(calls[0].device.pushToken, 'ExponentPushToken[test-token]');
});

test('registers the device without push token when provider is absent or denied', async () => {
  const calls = [];
  const { NativeMobileDeviceRegistrationRuntime } = loadRuntime();
  const runtime = new NativeMobileDeviceRegistrationRuntime({
    api: {
      async registerDevice(_session, device) {
        calls.push(device);
        return { ok: true, data: { registered: true }, meta: {} };
      },
    },
    secureStorage: createSecureStorage(),
    platform: 'android',
    appVersion: '1.0.0',
    pushTokenProvider: async () => undefined,
  });

  const result = await runtime.registerCurrentDevice(session);

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].platform, 'android');
  assert.equal(calls[0].pushToken, undefined);
});

test('revokes the authenticated session when registration is rejected', async () => {
  const calls = [];
  const { NativeMobileDeviceRegistrationRuntime } = loadRuntime();
  const runtime = new NativeMobileDeviceRegistrationRuntime({
    api: {
      async registerDevice() {
        return {
          ok: false,
          error: { code: 'MOBILE_PERMISSION_DENIED', message: 'Denied.', retryable: false },
          meta: {},
        };
      },
    },
    secureStorage: createSecureStorage(),
    platform: 'android',
    appVersion: '1.0.0',
  });

  const result = await runtime.registerCurrentDeviceOrRevokeSession(session, {
    async revokeSessionAfterRegistrationFailure(activeSession) {
      calls.push(activeSession);
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.deepEqual(calls, [session]);
});

test('revokes the authenticated session when registration throws and does not fake success', async () => {
  const calls = [];
  const { NativeMobileDeviceRegistrationRuntime } = loadRuntime();
  const runtime = new NativeMobileDeviceRegistrationRuntime({
    api: {
      async registerDevice() {
        throw new Error('registration transport failed');
      },
    },
    secureStorage: createSecureStorage(),
    platform: 'ios',
    appVersion: '1.0.0',
  });

  const result = await runtime.registerCurrentDeviceOrRevokeSession(session, {
    async revokeSessionAfterRegistrationFailure(activeSession) {
      calls.push(activeSession);
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(result.error.retryable, true);
  assert.deepEqual(calls, [session]);
});

test('optional Expo push provider returns undefined when notifications module is unavailable', async () => {
  const { createOptionalExpoPushTokenProvider } = loadRuntime();
  const provider = createOptionalExpoPushTokenProvider();

  await assert.doesNotReject(provider());
  assert.equal(await provider(), undefined);
});

test('optional Expo push provider reads a granted Expo token without exposing provider payloads', async () => {
  const { createOptionalExpoPushTokenProvider } = loadRuntime({
    'expo-notifications': {
      getPermissionsAsync: async () => ({ status: 'granted' }),
      requestPermissionsAsync: async () => {
        throw new Error('should not request when already granted');
      },
      getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[granted-token]' }),
    },
  });
  const provider = createOptionalExpoPushTokenProvider();

  assert.equal(await provider(), 'ExponentPushToken[granted-token]');
});
test('optional Expo push provider does not read public Expo env token overrides', async () => {
  const source = fs.readFileSync(path.join(currentDir, 'mobileDeviceRegistrationRuntime.ts'), 'utf8');

  assert.doesNotMatch(source, /EXPO_PUBLIC_MOBILE_PUSH_TOKEN/);
});
