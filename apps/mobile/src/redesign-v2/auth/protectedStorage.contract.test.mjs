import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { createProtectedStorage, clearLegacyProtectedSession } = loadServiceModule('../redesign-v2/auth/protectedStorage.ts');
function module(overrides = {}) {
  return { read: async () => ({ status: 'ok', value: 'sealed-context', hardwareVerified: true }),
    write: async () => ({ status: 'ok', hardwareVerified: true }), delete: async () => {},
    cancel: async () => {}, canUseBiometrics: async () => true, ...overrides };
}

test('native success without verified hardware cannot release or persist session authority', async () => {
  const storage = createProtectedStorage(module({ read: async () => ({ status: 'ok', value: 'unverified' }), write: async () => ({ status: 'ok' }) }));
  await assert.rejects(storage.getItemAsync('session'));
  await assert.rejects(storage.setItemAsync('session', 'context'));
});

test('native Use password and lockout remain typed terminal outcomes', async () => {
  for (const reason of ['use-password', 'lockout']) {
    const storage = createProtectedStorage(module({ read: async () => ({ status: 'retry', reason }) }));
    await assert.rejects(storage.getItemAsync('session'), (error) => error.code === reason);
  }
});

test('cancelling the owned crypto transaction suppresses a late native success', async () => {
  let finish;
  let id;
  let cancelled;
  const storage = createProtectedStorage(module({
    read: (attempt) => { id = attempt; return new Promise((resolve) => { finish = resolve; }); },
    cancel: async (attempt) => { cancelled = attempt; },
  }));
  const pending = storage.getItemAsync('session');
  await storage.cancel();
  assert.equal(cancelled, id);
  finish({ status: 'ok', value: 'late-context', hardwareVerified: true });
  await assert.rejects(pending, (error) => error.code === 'cancelled');
});

test('overlapping reads cannot open a second native prompt', async () => {
  let finish;
  let reads = 0;
  const storage = createProtectedStorage(module({ read: () => { reads++; return new Promise((resolve) => { finish = resolve; }); } }));
  const first = storage.getItemAsync('session');
  await assert.rejects(storage.getItemAsync('session'), (error) => error.code === 'busy');
  assert.equal(reads, 1);
  finish({ status: 'absent' });
  assert.equal(await first, null);
});

test('deleting an envelope invalidates the owned read before a late success can release it', async () => {
  let finish;
  const calls = [];
  const storage = createProtectedStorage(module({
    read: (id) => { calls.push(['read', id]); return new Promise((resolve) => { finish = resolve; }); },
    cancel: async (id) => { calls.push(['cancel', id]); },
    delete: async (key) => { calls.push(['delete', key]); },
  }));
  const reading = storage.getItemAsync('session');
  await storage.deleteItemAsync('session');
  assert.deepEqual(calls, [['read', calls[0][1]], ['cancel', calls[0][1]], ['delete', 'session']]);
  finish({ status: 'ok', value: 'late-session', hardwareVerified: true });
  await assert.rejects(reading, (error) => error.code === 'cancelled');
});

test('missing native module has no permissive storage fallback', async () => {
  const storage = createProtectedStorage({});
  assert.equal(await storage.canUseBiometrics(), false);
  await assert.rejects(storage.getItemAsync('session'), /unavailable/);
  await assert.rejects(storage.setItemAsync('session', 'context'), /unavailable/);
  await assert.rejects(storage.deleteItemAsync('session'), /unavailable/);
  await assert.rejects(storage.hasSession('session'), /unavailable/);
  await assert.rejects(clearLegacyProtectedSession({}), /unavailable/);
});

test('ciphertext presence metadata never counts as biometric authentication', async () => {
  let reads = 0;
  const storage = createProtectedStorage(module({ hasSession: async () => true,
    read: async () => { reads++; return { status: 'ok', value: 'unverified', hardwareVerified: false }; } }));
  assert.equal(await storage.hasSession('session'), true);
  assert.equal(reads, 0);
  await assert.rejects(storage.getItemAsync('session'));
});

test('native language configuration completes before a read and is never applied to encrypted writes', async () => {
  const calls = [];
  const storage = createProtectedStorage(module({
    configureLanguage: async (language) => { calls.push(['language', language]); },
    read: async () => { calls.push(['read']); return { status: 'absent' }; },
    write: async () => { calls.push(['write']); return { status: 'ok', hardwareVerified: true }; },
  }));
  await storage.getItemAsync('session');
  await storage.setItemAsync('session', 'context');
  assert.deepEqual(calls, [['language', 'en'], ['read'], ['write']]);
});

test('cancellation during language configuration cannot open a late fingerprint prompt', async () => {
  let finish;
  let reads = 0;
  const storage = createProtectedStorage(module({
    configureLanguage: () => new Promise((resolve) => { finish = resolve; }),
    read: async () => { reads++; return { status: 'ok', hardwareVerified: true }; },
  }));
  const pending = storage.getItemAsync('session');
  await storage.cancel();
  finish();
  await assert.rejects(pending, (error) => error.code === 'cancelled');
  assert.equal(reads, 0);
});
