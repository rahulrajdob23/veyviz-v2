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
      if (specifier === 'expo-auth-session') {
        return {
          generateHexStringAsync: async () => 'a'.repeat(64),
        };
      }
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
    console,
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function loadDeviceIdentity() {
  return loadTypeScriptModule(path.join(currentDir, 'mobileDeviceIdentity.ts'));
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

test('creates and persists a secure per-install mobile device id', async () => {
  const { getOrCreateMobileDeviceInfo } = loadDeviceIdentity();
  const secureStorage = createSecureStorage();
  let randomCalls = 0;

  const first = await getOrCreateMobileDeviceInfo({
    secureStorage,
    platform: 'ios',
    appVersion: '1.0.0',
    osVersion: '18.0',
    randomId: async () => {
      randomCalls += 1;
      return `mob_${'b'.repeat(64)}`;
    },
  });
  const second = await getOrCreateMobileDeviceInfo({
    secureStorage,
    platform: 'ios',
    appVersion: '1.0.1',
    osVersion: '18.1',
    randomId: async () => {
      throw new Error('should reuse stored id');
    },
  });

  assert.equal(first.deviceId, `mob_${'b'.repeat(64)}`);
  assert.equal(second.deviceId, first.deviceId);
  assert.equal(second.appVersion, '1.0.1');
  assert.equal(randomCalls, 1);
  assert.equal(secureStorage.values.size, 1);
});

test('replaces malformed stored device ids instead of reusing them', async () => {
  const { getOrCreateMobileDeviceInfo } = loadDeviceIdentity();
  const secureStorage = createSecureStorage();
  await secureStorage.setItemAsync('veyviz.mobile.device-id.v1', 'ios-development-device');

  const device = await getOrCreateMobileDeviceInfo({
    secureStorage,
    platform: 'android',
    appVersion: '1.0.0',
    randomId: async () => `mob_${'c'.repeat(32)}`,
  });

  assert.equal(device.deviceId, `mob_${'c'.repeat(32)}`);
  assert.equal(device.platform, 'android');
});

test('expo random fallback returns a valid stored device id shape', async () => {
  const { getOrCreateMobileDeviceInfo } = loadDeviceIdentity();
  const secureStorage = createSecureStorage();

  const device = await getOrCreateMobileDeviceInfo({
    secureStorage,
    platform: 'ios',
    appVersion: '1.0.0',
  });

  assert.match(device.deviceId, /^mob_[a-f0-9]{32,128}$/);
});
