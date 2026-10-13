import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { createProtectedStorage, protectedOptions, PROTECTED_OPTIONS } = loadServiceModule(
  '../redesign-v2/auth/protectedStorage.ts',
);

function createSecureStoreSpy(options = {}) {
  const calls = [];
  const values = new Map();
  const secureStore = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
    canUseBiometricAuthentication: () => options.canUseBiometrics ?? true,
    async getItemAsync(key, secureOptions) {
      calls.push({ kind: 'get', key, options: secureOptions });
      if (options.throwOnAccess) throw new Error('secure store unavailable');
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value, secureOptions) {
      calls.push({ kind: 'set', key, options: secureOptions });
      if (options.throwOnAccess) throw new Error('secure store unavailable');
      values.set(key, value);
    },
    async deleteItemAsync(key, secureOptions) {
      calls.push({ kind: 'delete', key, options: secureOptions });
      if (options.throwOnAccess) throw new Error('secure store unavailable');
      values.delete(key);
    },
  };
  return { calls, secureStore, values };
}

test('protected operations reach the expo-secure-store boundary with the full gate', async () => {
  const { calls, secureStore } = createSecureStoreSpy();
  const storage = createProtectedStorage(secureStore);
  await storage.setItemAsync('k', 'v');
  await storage.getItemAsync('k');
  await storage.deleteItemAsync('k');

  assert.equal(calls.length, 3);
  const expected = protectedOptions(secureStore);
  for (const call of calls) {
    assert.equal(call.options?.requireAuthentication, true, call.kind);
    assert.equal(call.options?.keychainAccessible, expected.keychainAccessible, call.kind);
    assert.equal(call.options?.keychainService, PROTECTED_OPTIONS.keychainService, call.kind);
  }
});

test('protected options name a dedicated authenticated keychain service', () => {
  assert.equal(PROTECTED_OPTIONS.requireAuthentication, true);
  assert.equal(PROTECTED_OPTIONS.keychainService, 'veyviz.mobile.v2.biometric');
});

test('biometric capability fails closed when unavailable, missing, or throwing', async () => {
  const unavailable = createSecureStoreSpy({ canUseBiometrics: false });
  assert.equal(await createProtectedStorage(unavailable.secureStore).canUseBiometrics(), false);

  const missing = createSecureStoreSpy();
  delete missing.secureStore.canUseBiometricAuthentication;
  assert.equal(await createProtectedStorage(missing.secureStore).canUseBiometrics(), false);

  const throwing = createSecureStoreSpy();
  throwing.secureStore.canUseBiometricAuthentication = () => {
    throw new Error('native capability probe failed');
  };
  assert.equal(await createProtectedStorage(throwing.secureStore).canUseBiometrics(), false);
});

test('an invalid secure-store module never becomes a permissive storage fallback', async () => {
  const storage = createProtectedStorage({});
  assert.equal(await storage.canUseBiometrics(), false);
  await assert.rejects(storage.getItemAsync('k'), /Secure storage is unavailable/);
  await assert.rejects(storage.setItemAsync('k', 'v'), /Secure storage is unavailable/);
});
