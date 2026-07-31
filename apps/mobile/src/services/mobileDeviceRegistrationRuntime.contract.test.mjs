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

function loadTypeScriptModule(
  sourcePath,
  cache = new Map(),
  requireOverrides = {},
  processEnv = {},
) {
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
      if (specifier === 'expo-crypto') {
        return {
          getRandomBytesAsync: async (byteCount) => new Uint8Array(byteCount).fill(0xab),
        };
      }
      if (specifier === 'expo-crypto') {
        return {
          getRandomBytesAsync: async (size) => new Uint8Array(size).fill(0xaa),
        };
      }
      return nodeRequire(specifier);
    }

    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, cache, requireOverrides, processEnv);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    process: { env: processEnv },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function loadRuntime(requireOverrides = {}, processEnv = {}) {
  const unavailableNotifications = {
    AndroidImportance: { DEFAULT: 3 },
    setNotificationChannelAsync: async () => {
      throw new Error('notifications unavailable');
    },
    getPermissionsAsync: async () => {
      throw new Error('notifications unavailable');
    },
    requestPermissionsAsync: async () => {
      throw new Error('notifications unavailable');
    },
    getExpoPushTokenAsync: async () => {
      throw new Error('notifications unavailable');
    },
  };
  return loadTypeScriptModule(
    path.join(currentDir, 'mobileDeviceRegistrationRuntime.ts'),
    new Map(),
    {
      'expo-notifications': unavailableNotifications,
      'react-native': { Platform: { OS: 'ios' } },
      ...requireOverrides,
    },
    processEnv,
  );
}

function applyAndroidSecurityPlugin(processEnv, initialPermissions) {
  const source = fs.readFileSync(
    path.resolve(currentDir, '..', '..', 'plugins', 'withAndroidSecurity.js'),
    'utf8',
  );
  const module = { exports: {} };
  const context = vm.createContext({
    module,
    exports: module.exports,
    process: { env: processEnv },
    require(specifier) {
      assert.equal(specifier, 'expo/config-plugins');
      return {
        withAndroidManifest(config, action) {
          return action(config);
        },
        withMainActivity(config, action) {
          action({
            ...config,
            modResults: {
              language: 'kt',
              contents:
                'package ai.veyviz.mobile.v1\nclass MainActivity { fun onCreate(savedInstanceState: Any?) { super.onCreate(savedInstanceState) } }',
            },
          });
          return config;
        },
      };
    },
  });
  vm.runInContext(source, context, { filename: 'withAndroidSecurity.js' });

  return module.exports({
    modResults: {
      manifest: {
        $: {},
        application: [{ $: {} }],
        'uses-permission': initialPermissions.map((name) => ({ $: { 'android:name': name } })),
      },
    },
  }).modResults.manifest;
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

test('registers an ephemeral Expo token through the tenant-bound server device route', async () => {
  const calls = [];
  const { NativeMobileDeviceRegistrationRuntime } = loadRuntime();
  const runtime = new NativeMobileDeviceRegistrationRuntime({
    api: {
      async registerDevice(activeSession, device) {
        calls.push({ activeSession, device });
        return { ok: true, data: { registered: true }, meta: { requestId: 'req-device' } };
      },
      async unregisterDevice() {
        return { ok: true, data: {}, meta: {} };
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
  assert.equal(calls[0].activeSession.tenantId, 'tenant-a');
  assert.equal(calls[0].device.pushToken, 'ExponentPushToken[test-token]');
});

test('builds local device identity without collecting a push token', async () => {
  const calls = [];
  const { NativeMobileDeviceRegistrationRuntime } = loadRuntime();
  const runtime = new NativeMobileDeviceRegistrationRuntime({
    api: {
      async registerDevice(_session, device) {
        calls.push(device);
        return { ok: true, data: { registered: true }, meta: {} };
      },
      async unregisterDevice() {
        return { ok: true, data: {}, meta: {} };
      },
    },
    secureStorage: createSecureStorage(),
    platform: 'android',
    appVersion: '1.0.0',
    pushTokenProvider: async () => undefined,
  });

  const device = await runtime.buildDeviceInfo();

  assert.equal(calls.length, 0);
  assert.equal(device.platform, 'android');
  assert.equal(device.pushToken, undefined);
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
      async unregisterDevice() {
        return { ok: true, data: {}, meta: {} };
      },
    },
    secureStorage: createSecureStorage(),
    platform: 'android',
    appVersion: '1.0.0',
    pushTokenProvider: async () => 'ExponentPushToken[test-token]',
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

test('revokes the authenticated session without calling registration and does not fake success', async () => {
  const calls = [];
  const { NativeMobileDeviceRegistrationRuntime } = loadRuntime();
  const runtime = new NativeMobileDeviceRegistrationRuntime({
    api: {
      async registerDevice() {
        throw new Error('registration transport failed');
      },
      async unregisterDevice() {
        return { ok: true, data: {}, meta: {} };
      },
    },
    secureStorage: createSecureStorage(),
    platform: 'ios',
    appVersion: '1.0.0',
    pushTokenProvider: async () => 'ExponentPushToken[test-token]',
  });

  const result = await runtime.registerCurrentDeviceOrRevokeSession(session, {
    async revokeSessionAfterRegistrationFailure(activeSession) {
      calls.push(activeSession);
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'NATIVE_PUSH_REGISTRATION_FAILED');
  assert.equal(result.error.retryable, true);
  assert.deepEqual(calls, [session]);
});

test('optional Expo push provider returns undefined when notifications module is unavailable', async () => {
  const { createOptionalExpoPushTokenProvider } = loadRuntime();
  const provider = createOptionalExpoPushTokenProvider({
    enabled: true,
    projectId: 'project-123',
  });

  await assert.doesNotReject(provider());
  assert.equal(await provider(), undefined);
});

test('optional Expo push provider stays inert unless explicitly enabled', async () => {
  let calls = 0;
  const { createOptionalExpoPushTokenProvider } = loadRuntime({
    'expo-notifications': {
      getPermissionsAsync: async () => {
        calls += 1;
        return { status: 'granted' };
      },
      requestPermissionsAsync: async () => {
        calls += 1;
        return { status: 'granted' };
      },
      getExpoPushTokenAsync: async () => {
        calls += 1;
        return { data: 'ExponentPushToken[token]' };
      },
    },
  });
  const provider = createOptionalExpoPushTokenProvider();

  assert.equal(await provider(), undefined);
  assert.equal(calls, 0);
});

test('optional Expo push provider requires a configured EAS project id', async () => {
  let calls = 0;
  const { createOptionalExpoPushTokenProvider } = loadRuntime(
    {
      'expo-notifications': {
        getPermissionsAsync: async () => {
          calls += 1;
          return { status: 'granted' };
        },
        requestPermissionsAsync: async () => {
          calls += 1;
          return { status: 'granted' };
        },
        getExpoPushTokenAsync: async () => {
          calls += 1;
          return { data: 'ExponentPushToken[token]' };
        },
      },
    },
    {
      EXPO_PUBLIC_MOBILE_PUSH_ENABLED: 'true',
    },
  );

  assert.equal(await createOptionalExpoPushTokenProvider()(), undefined);
  assert.equal(calls, 0);
});

test('optional Expo push provider requests permission and returns an ephemeral token when configured', async () => {
  const calls = [];
  const { createOptionalExpoPushTokenProvider } = loadRuntime({
    'expo-notifications': {
      AndroidImportance: { DEFAULT: 3 },
      setNotificationChannelAsync: async (id, options) => {
        calls.push({ channel: { id, options } });
      },
      getPermissionsAsync: async () => {
        calls.push('get-permission');
        return { status: 'undetermined' };
      },
      requestPermissionsAsync: async () => {
        calls.push('request-permission');
        return { status: 'granted' };
      },
      getExpoPushTokenAsync: async (options) => {
        calls.push({ token: options });
        return { data: 'ExponentPushToken[token]' };
      },
    },
    'react-native': { Platform: { OS: 'android' } },
  });

  assert.equal(
    await createOptionalExpoPushTokenProvider({
      enabled: true,
      projectId: 'project-123',
    })(),
    'ExponentPushToken[token]',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      channel: {
        id: 'veyviz-alerts',
        options: { name: 'Veyviz alerts', importance: 3 },
      },
    },
    'get-permission',
    'request-permission',
    { token: { projectId: 'project-123' } },
  ]);
});

test('optional Expo push provider returns undefined when permission is denied', async () => {
  let tokenCalls = 0;
  const { createOptionalExpoPushTokenProvider } = loadRuntime({
    'expo-notifications': {
      AndroidImportance: { DEFAULT: 3 },
      setNotificationChannelAsync: async () => undefined,
      getPermissionsAsync: async () => ({ status: 'denied' }),
      requestPermissionsAsync: async () => ({ status: 'denied' }),
      getExpoPushTokenAsync: async () => {
        tokenCalls += 1;
        return { data: 'ExponentPushToken[token]' };
      },
    },
  });

  assert.equal(
    await createOptionalExpoPushTokenProvider({
      enabled: true,
      projectId: 'project-123',
    })(),
    undefined,
  );
  assert.equal(tokenCalls, 0);
});

test('Android notification permissions default to removed', () => {
  const manifest = applyAndroidSecurityPlugin({}, [
    'android.permission.INTERNET',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.READ_APP_BADGE',
    'com.google.android.c2dm.permission.RECEIVE',
    'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
    'com.sec.android.provider.badge.permission.READ',
  ]);
  const permissions = Object.fromEntries(
    manifest['uses-permission'].map((entry) => [entry.$['android:name'], entry.$['tools:node']]),
  );

  assert.equal(permissions['android.permission.INTERNET'], undefined);
  assert.equal(permissions['android.permission.POST_NOTIFICATIONS'], 'remove');
  assert.equal(permissions['android.permission.READ_APP_BADGE'], 'remove');
  assert.equal(permissions['com.google.android.c2dm.permission.RECEIVE'], 'remove');
  assert.equal(
    permissions['com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE'],
    'remove',
  );
  assert.equal(permissions['com.sec.android.provider.badge.permission.READ'], 'remove');
});

test('Android notification permissions are retained only for an explicitly enabled push build', () => {
  const manifest = applyAndroidSecurityPlugin({ EXPO_PUBLIC_MOBILE_PUSH_ENABLED: 'true' }, [
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'com.google.android.c2dm.permission.RECEIVE',
  ]);
  const permissions = Object.fromEntries(
    manifest['uses-permission'].map((entry) => [entry.$['android:name'], entry.$['tools:node']]),
  );

  assert.equal(permissions['android.permission.POST_NOTIFICATIONS'], undefined);
  assert.equal(permissions['android.permission.RECEIVE_BOOT_COMPLETED'], undefined);
  assert.equal(permissions['com.google.android.c2dm.permission.RECEIVE'], undefined);
});
test('optional Expo push provider does not read public Expo env token overrides', async () => {
  const source = fs.readFileSync(
    path.join(currentDir, 'mobileDeviceRegistrationRuntime.ts'),
    'utf8',
  );

  assert.doesNotMatch(source, /EXPO_PUBLIC_MOBILE_PUSH_TOKEN/);
  const providerSource = source.slice(
    source.indexOf('export function createOptionalExpoPushTokenProvider'),
    source.indexOf('function unavailableRegistration'),
  );
  assert.doesNotMatch(providerSource, /console\.|setItemAsync|registerDevice/);
});
