import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const nodeRequire = createRequire(import.meta.url);

function loadDeviceIdentity() {
  return loadServiceModule('mobileDeviceIdentity.ts', {
    requireOverrides: {
      'expo-crypto': {
        getRandomBytesAsync: async (byteCount) => new Uint8Array(byteCount).fill(0xab),
      },
    },
  });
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

// The stub above can only prove our code calls the function it thinks it calls. It
// cannot prove that function exists. It once did not: the fallback called
// expo-auth-session's generateHexStringAsync, which that package defines but never
// re-exports, so every real sign-in threw before the request left the phone while
// this suite stayed green. Assert the installed package's own entry point.
test('the installed expo-crypto really exports the function the fallback calls', () => {
  const entry = nodeRequire.resolve('expo-crypto');
  const source = fs.readFileSync(entry, 'utf8');

  assert.match(source, /export (async )?function getRandomBytesAsync\b/);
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
