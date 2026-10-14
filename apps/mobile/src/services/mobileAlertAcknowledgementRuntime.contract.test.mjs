import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

const Runtime = loadServiceModule(
  'mobileAlertAcknowledgementRuntime.ts',
).NativeMobileAlertAcknowledgementRuntime;
const sessionA = {
  accessToken: 'secret-a', tenantId: 'tenant-a', principalId: 'principal-a', sessionId: 'session-a',
};

function memoryStorage(initial = null) {
  let value = initial;
  const calls = [];
  return {
    calls,
    get value() { return value; },
    getItemAsync: async (key, options) => { calls.push({ op: 'get', key, options }); return value; },
    setItemAsync: async (key, next, options) => { calls.push({ op: 'set', key, options }); value = next; },
    deleteItemAsync: async (key, options) => { calls.push({ op: 'delete', key, options }); value = null; },
  };
}

function randomFactory(seed = 1) {
  let value = seed;
  return async (length) => {
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) bytes[index] = value++ % 256;
    return bytes;
  };
}

function apiResult(data) { return { ok: true, data, meta: {} }; }
// The service loader returns VM objects; compare every metadata field in the test realm.
function pendingShape(result) {
  return result.ok ? { ...result, intent: result.intent ? { ...result.intent } : null } : { ...result };
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function apiError(status, code, retryable = false, message = 'sensitive upstream detail') {
  return { ok: false, error: { status, code, retryable, message }, meta: {} };
}

test('lost response and process restart reuse exactly the same durable opaque idempotency key', async () => {
  const storage = memoryStorage();
  const keys = [];
  const first = new Runtime({
    api: { acknowledgeAlert: async (_session, _alert, input) => { keys.push(input.idempotencyKey); throw new Error('lost'); } },
    secureStorage: storage,
    randomBytes: randomFactory(11),
  });
  assert.equal((await first.acknowledge(sessionA, 'alert-1')).status, 'retryable-error');
  assert.ok(storage.value);

  const restarted = new Runtime({
    api: { acknowledgeAlert: async (_session, _alert, input) => {
      keys.push(input.idempotencyKey);
      return apiResult({ acknowledgement: { status: 'acknowledged' } });
    } },
    secureStorage: storage,
    randomBytes: randomFactory(97),
  });
  const result = await restarted.acknowledge(sessionA, 'alert-1');
  assert.equal(result.status, 'acknowledged');
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.match(keys[0], /^ack_v1_[A-Za-z0-9_-]{43}$/);
  assert.equal(storage.value, null);
});

test('note and idempotency key are one durable intent across loss, changed retry and restart', async () => {
  const storage = memoryStorage();
  const inputs = [];
  const first = new Runtime({
    api: { acknowledgeAlert: async (_session, _alert, input) => { inputs.push(input); throw new Error('lost'); } },
    secureStorage: storage, randomBytes: randomFactory(11),
  });
  assert.equal((await first.acknowledge(sessionA, 'alert-1', { note: '  Gate checked  ' })).status, 'retryable-error');
  assert.equal(JSON.parse(storage.value).intents[0].note, 'Gate checked');
  await first.acknowledge(sessionA, 'alert-1', { note: 'A different retry note' });
  assert.deepEqual(inputs[1], inputs[0]);
  const restarted = new Runtime({
    api: { acknowledgeAlert: async (_session, _alert, input) => { inputs.push(input); return apiResult({ status: 'acknowledged' }); } },
    secureStorage: storage, randomBytes: randomFactory(97),
  });
  assert.equal((await restarted.acknowledge(sessionA, 'alert-1')).status, 'acknowledged');
  assert.deepEqual(inputs[2], inputs[0]);
  assert.equal(storage.value, null);
});

test('cold reopen and token renewal expose only this authenticated actor alert pending note', async () => {
  const storage = memoryStorage();
  const api = { acknowledgeAlert: async () => { throw new Error('response lost'); } };
  const first = new Runtime({ secureStorage: storage, api, randomBytes: randomFactory() });
  await first.acknowledge(sessionA, 'alert-1', { note: 'Original saved note' });
  const cold = new Runtime({ secureStorage: storage, api, randomBytes: randomFactory(90) });
  assert.deepEqual(pendingShape(await cold.pending({ ...sessionA, accessToken: 'renewed-token' }, 'alert-1')), { ok: true, intent: { note: 'Original saved note' } });
  assert.deepEqual(pendingShape(await cold.pending({ ...sessionA, principalId: 'principal-b' }, 'alert-1')), { ok: true, intent: null });
  assert.deepEqual(pendingShape(await cold.pending({ ...sessionA, tenantId: 'tenant-b' }, 'alert-1')), { ok: true, intent: null });
  assert.deepEqual(pendingShape(await cold.pending(sessionA, 'alert-2')), { ok: true, intent: null });
  assert.deepEqual(pendingShape(await cold.pending({ ...sessionA, principalId: undefined }, 'alert-1')), { ok: false });
  assert.deepEqual(pendingShape(await cold.pending(sessionA, '../invalid')), { ok: false });
});

test('same actor token-renewal retry sends original saved body and key with the current token', async () => {
  const storage = memoryStorage(); const calls = [];
  const api = { acknowledgeAlert: async (session, _alert, input) => { calls.push({ session, input }); throw new Error('lost'); } };
  const runtime = new Runtime({ secureStorage: storage, api, randomBytes: randomFactory() });
  await runtime.acknowledge(sessionA, 'alert-1', { note: 'Original before renewal' });
  const renewed = { ...sessionA, accessToken: 'renewed-token' };
  assert.equal((await runtime.pending(renewed, 'alert-1')).intent.note, 'Original before renewal');
  await runtime.acknowledge(renewed, 'alert-1', { note: 'Attempted replacement' });
  assert.deepEqual(calls[1].input, calls[0].input);
  assert.equal(calls[1].session.accessToken, 'renewed-token');
});

test('purge closes all old instances synchronously before queued acknowledgement can persist or send', async () => {
  const storage = memoryStorage(); let calls = 0;
  const api = { acknowledgeAlert: async () => { calls += 1; return apiResult({ status: 'acknowledged' }); } };
  const old = new Runtime({ secureStorage: storage, api, randomBytes: randomFactory() });
  const cleaner = new Runtime({ secureStorage: storage, api });
  const queued = old.acknowledge(sessionA, 'alert-1', { note: 'Old queued note' });
  const purge = cleaner.purgeAllAuthorities();
  assert.equal((await old.acknowledge(sessionA, 'alert-2')).reason, 'authority-closed');
  assert.equal((await queued).reason, 'authority-closed');
  assert.equal(await purge, true);
  assert.equal(calls, 0); assert.equal(storage.value, null);
  assert.deepEqual(pendingShape(await old.pending(sessionA, 'alert-1')), { ok: false });
});

test('purge waits for deferred old note persistence then deletes it before any network write', async () => {
  const storage = memoryStorage(), entered = deferred(), release = deferred(); let calls = 0;
  const secureStorage = { ...storage, setItemAsync: async (key, value, options) => { entered.resolve(); await release.promise; await storage.setItemAsync(key, value, options); } };
  const api = { acknowledgeAlert: async () => { calls += 1; return apiResult({ status: 'acknowledged' }); } };
  const old = new Runtime({ secureStorage, api, randomBytes: randomFactory() });
  const pending = old.acknowledge(sessionA, 'alert-1', { note: 'Old pending write' });
  await entered.promise;
  const cleaner = new Runtime({ secureStorage, api });
  const purge = cleaner.purgeAllAuthorities();
  release.resolve();
  assert.equal((await pending).reason, 'authority-closed');
  assert.equal(await purge, true);
  assert.equal(calls, 0); assert.equal(storage.value, null);
  const fresh = new Runtime({ secureStorage, api: { acknowledgeAlert: async () => { throw new Error('lost'); } }, randomBytes: randomFactory(80) });
  await fresh.acknowledge(sessionA, 'alert-1', { note: 'Fresh note' });
  assert.equal((await old.acknowledge(sessionA, 'alert-1')).reason, 'authority-closed');
  assert.equal((await fresh.pending(sessionA, 'alert-1')).intent.note, 'Fresh note');
});

test('late accepted acknowledgement cannot delete a new same-authority same-alert note after cleanup', async () => {
  const storage = memoryStorage(), entered = deferred(), response = deferred();
  const old = new Runtime({ secureStorage: storage, randomBytes: randomFactory(), api: { acknowledgeAlert: async () => { entered.resolve(); return response.promise; } } });
  const pending = old.acknowledge(sessionA, 'alert-1', { note: 'Old accepted note' });
  await entered.promise;
  const cleaner = new Runtime({ secureStorage: storage, api: { acknowledgeAlert: async () => { throw new Error('must not send'); } } });
  assert.equal(await cleaner.purgeAllAuthorities(), true);
  const fresh = new Runtime({ secureStorage: storage, randomBytes: randomFactory(88), api: { acknowledgeAlert: async () => { throw new Error('lost'); } } });
  await fresh.acknowledge(sessionA, 'alert-1', { note: 'New same actor note' });
  const nextQueue = storage.value;
  response.resolve(apiResult({ status: 'acknowledged' }));
  assert.equal((await pending).reason, 'authority-closed');
  assert.equal(storage.value, nextQueue);
  assert.equal((await old.confirmTerminalReceipt({ tenantId: 'tenant-a', principalId: 'principal-a' }, 'alert-1', { status: 'acknowledged' })).reason, 'authority-closed');
  assert.equal((await fresh.pending(sessionA, 'alert-1')).intent.note, 'New same actor note');
});

test('failed deletion blocks fresh instances and an instance born blocked stays closed after retry cleanup', async () => {
  const storage = memoryStorage(); let failDelete = true; let calls = 0;
  const secureStorage = { ...storage, deleteItemAsync: async (key, options) => { if (failDelete) throw new Error('blocked'); await storage.deleteItemAsync(key, options); } };
  const api = { acknowledgeAlert: async () => { calls += 1; throw new Error('lost'); } };
  const old = new Runtime({ secureStorage, api, randomBytes: randomFactory() });
  await old.acknowledge(sessionA, 'alert-1', { note: 'Old retained note' });
  const before = storage.value;
  assert.equal(await old.purgeAuthority({ tenantId: 'tenant-a', principalId: 'principal-a' }), false);
  const blocked = new Runtime({ secureStorage, api, randomBytes: randomFactory(90) });
  assert.equal((await old.acknowledge(sessionA, 'alert-1')).reason, 'authority-closed');
  assert.equal((await blocked.acknowledge(sessionA, 'alert-1')).reason, 'authority-closed');
  assert.deepEqual(pendingShape(await blocked.pending(sessionA, 'alert-1')), { ok: false });
  assert.equal(calls, 1); assert.equal(storage.value, before);
  failDelete = false;
  assert.equal(await blocked.purgeAllAuthorities(), true);
  assert.equal((await blocked.acknowledge(sessionA, 'alert-1')).reason, 'authority-closed');
  const fresh = new Runtime({ secureStorage, api, randomBytes: randomFactory(120) });
  await fresh.acknowledge(sessionA, 'alert-1', { note: 'Fresh after cleanup' });
  assert.equal(calls, 2);
  assert.equal((await fresh.pending(sessionA, 'alert-1')).intent.note, 'Fresh after cleanup');
});

test('deferred pending note read cannot expose old metadata after shared cleanup begins', async () => {
  const storage = memoryStorage();
  const first = new Runtime({ secureStorage: storage, api: { acknowledgeAlert: async () => { throw new Error('lost'); } }, randomBytes: randomFactory() });
  await first.acknowledge(sessionA, 'alert-1', { note: 'Old note must not surface' });
  const entered = deferred(), release = deferred();
  const secureStorage = { ...storage, getItemAsync: async () => { const snapshot = storage.value; entered.resolve(); await release.promise; return snapshot; } };
  const cold = new Runtime({ secureStorage, api: { acknowledgeAlert: async () => { throw new Error('must not send'); } } });
  const pending = cold.pending(sessionA, 'alert-1'); await entered.promise;
  const cleaner = new Runtime({ secureStorage, api: { acknowledgeAlert: async () => { throw new Error('must not send'); } } });
  const purge = cleaner.purgeAllAuthorities(); release.resolve();
  assert.deepEqual(pendingShape(await pending), { ok: false });
  assert.equal(await purge, true); assert.equal(storage.value, null);
});

test('legacy no-note intent cannot acquire a different body during retry', async () => {
  const storage = memoryStorage();
  const inputs = [];
  const runtime = new Runtime({
    api: { acknowledgeAlert: async (_session, _alert, input) => { inputs.push(input); throw new Error('lost'); } },
    secureStorage: storage, randomBytes: randomFactory(),
  });
  await runtime.acknowledge(sessionA, 'alert-1');
  const restarted = new Runtime({
    api: { acknowledgeAlert: async (_session, _alert, input) => { inputs.push(input); return apiResult({ status: 'acknowledged' }); } },
    secureStorage: storage, randomBytes: randomFactory(50),
  });
  await restarted.acknowledge(sessionA, 'alert-1', { note: 'New note after restart' });
  assert.deepEqual(inputs[1], inputs[0]);
  assert.equal(inputs[1].note, undefined);
});

test('concurrent note confirmations coalesce into one original acknowledgement write', async () => {
  const storage = memoryStorage();
  const inputs = [];
  const runtime = new Runtime({
    api: { acknowledgeAlert: async (_session, _alert, input) => { inputs.push(input); return apiResult({ status: 'acknowledged' }); } },
    secureStorage: storage, randomBytes: randomFactory(),
  });
  const first = runtime.acknowledge(sessionA, 'alert-1', { note: 'First confirmed note' });
  const second = runtime.acknowledge(sessionA, 'alert-1', { note: 'Second tap' });
  assert.equal(second, first);
  assert.equal((await first).status, 'acknowledged');
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].note, 'First confirmed note');
});

test('notes are bounded, protected and cannot cross acknowledgement authority', async () => {
  const storage = memoryStorage();
  const calls = [];
  const runtime = new Runtime({
    api: { acknowledgeAlert: async (session, _alert, input) => { calls.push({ session, input }); throw new Error('lost'); } },
    secureStorage: storage, randomBytes: randomFactory(),
  });
  const invalid = await runtime.acknowledge(sessionA, 'too-long', { note: 'x'.repeat(1001) });
  assert.equal(invalid.reason, 'invalid-note');
  assert.equal(calls.length, 0);
  await runtime.acknowledge(sessionA, 'alert-1', { note: 'Actor A note' });
  await runtime.acknowledge({ ...sessionA, principalId: 'principal-b' }, 'alert-1', { note: 'Actor B note' });
  assert.equal(calls[0].input.note, 'Actor A note');
  assert.equal(calls[1].input.note, 'Actor B note');
  assert.notEqual(calls[0].input.idempotencyKey, calls[1].input.idempotencyKey);
  for (const call of storage.calls.filter(row => row.op === 'set')) assert.equal(call.options.requireAuthentication, false);
  await runtime.purgeAuthority({ tenantId: 'tenant-a', principalId: 'principal-a' });
  assert.deepEqual(JSON.parse(storage.value).intents.map(row => row.note), ['Actor B note']);
});

test('concurrent taps are one API call and the exact same promise', async () => {
  const storage = memoryStorage();
  let release;
  let calls = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const runtime = new Runtime({
    api: { acknowledgeAlert: async () => { calls += 1; await gate; return apiResult({ status: 'resolved' }); } },
    secureStorage: storage,
    randomBytes: randomFactory(),
  });
  const one = runtime.acknowledge(sessionA, 'alert-1');
  const two = runtime.acknowledge(sessionA, 'alert-1');
  assert.equal(one, two);
  release();
  assert.equal((await one).status, 'acknowledged');
  assert.equal(calls, 1);
});

test('HTTP success without an authoritative terminal state retains the durable intent', async () => {
  const storage = memoryStorage();
  const runtime = new Runtime({
    api: { acknowledgeAlert: async () => apiResult({ accepted: true, message: 'queued' }) },
    secureStorage: storage,
    randomBytes: randomFactory(),
  });
  assert.equal((await runtime.acknowledge(sessionA, 'alert-1')).status, 'pending-confirmation');
  assert.ok(storage.value);
  assert.equal(
    (await runtime.confirmTerminalReceipt(
      { tenantId: 'tenant-a', principalId: 'principal-a' },
      'alert-1',
      { alert: { state: 'open' } },
    )).status,
    'pending-confirmation',
  );
  assert.ok(storage.value);
  const confirmed = await runtime.confirmTerminalReceipt(
    { tenantId: 'tenant-a', principalId: 'principal-a' },
    'alert-1',
    { data: { alert: { state: 'closed' } } },
  );
  assert.equal(confirmed.status, 'acknowledged');
  assert.equal(confirmed.terminalStatus, 'closed');
  assert.equal(storage.value, null);
});

test('tenant and principal scopes cannot reuse another authority idempotency key', async () => {
  const storage = memoryStorage();
  const calls = [];
  const runtime = new Runtime({
    api: { acknowledgeAlert: async (session, _alert, input) => {
      calls.push({ tenant: session.tenantId, principal: session.principalId, key: input.idempotencyKey });
      return apiResult({ accepted: true });
    } },
    secureStorage: storage,
    randomBytes: randomFactory(),
  });
  await runtime.acknowledge(sessionA, 'alert-1');
  await runtime.acknowledge({ ...sessionA, tenantId: 'tenant-b' }, 'alert-1');
  await runtime.acknowledge({ ...sessionA, principalId: 'principal-b' }, 'alert-1');
  assert.equal(new Set(calls.map((call) => call.key)).size, 3);
  assert.equal(JSON.parse(storage.value).intents.length, 3);
});

test('explicit authority purge removes only that tenant and account', async () => {
  const storage = memoryStorage();
  const runtime = new Runtime({
    api: { acknowledgeAlert: async () => apiResult({ accepted: true }) },
    secureStorage: storage,
    randomBytes: randomFactory(),
  });
  await runtime.acknowledge(sessionA, 'alert-1');
  await runtime.acknowledge({ ...sessionA, tenantId: 'tenant-b' }, 'alert-2');
  assert.equal(await runtime.purgeAuthority({ tenantId: 'tenant-a', principalId: 'principal-a' }), true);
  const remaining = JSON.parse(storage.value).intents;
  assert.deepEqual(remaining.map((row) => row.tenantId), ['tenant-b']);
  assert.equal(await runtime.purgeAllAuthorities(), true);
  assert.equal(storage.value, null);
});

test('malformed and oversized stores fail closed, retire damage, and never send a command', async () => {
  const badNote = JSON.stringify({ version: 1, intents: [{ tenantId: 'tenant-a', principalId: 'principal-a', alertId: 'alert-1', idempotencyKey: `ack_v1_${'A'.repeat(43)}`, createdAt: '2026-10-14T00:00:00.000Z', note: 'x'.repeat(1001) }] });
  for (const initial of ['{"version":1,"intents":"bad"}', 'x'.repeat(12_289), badNote]) {
    let calls = 0;
    const storage = memoryStorage(initial);
    const runtime = new Runtime({
      api: { acknowledgeAlert: async () => { calls += 1; return apiResult({ status: 'acknowledged' }); } },
      secureStorage: storage,
      randomBytes: randomFactory(),
    });
    const result = await runtime.acknowledge(sessionA, 'alert-1');
    assert.equal(result.status, 'local-error');
    assert.equal(result.reason, 'secure-storage');
    assert.equal(calls, 0);
    assert.equal(storage.value, null);
  }
});

test('a failed durable write or invalid random source fails before the API mutation', async () => {
  let calls = 0;
  const badStorage = {
    getItemAsync: async () => null,
    setItemAsync: async () => { throw new Error('locked'); },
    deleteItemAsync: async () => undefined,
  };
  const api = { acknowledgeAlert: async () => { calls += 1; return apiResult({ status: 'acknowledged' }); } };
  const writeFailure = new Runtime({ api, secureStorage: badStorage, randomBytes: randomFactory() });
  assert.equal((await writeFailure.acknowledge(sessionA, 'alert-1')).reason, 'secure-storage');
  const randomFailure = new Runtime({
    api,
    secureStorage: memoryStorage(),
    randomBytes: async () => new Uint8Array(2),
  });
  assert.equal((await randomFailure.acknowledge(sessionA, 'alert-1')).reason, 'random-source');
  assert.equal(calls, 0);
});

test('bounded namespace never evicts unresolved intents', async () => {
  const storage = memoryStorage();
  let calls = 0;
  const runtime = new Runtime({
    api: { acknowledgeAlert: async () => { calls += 1; return apiResult({ accepted: true }); } },
    secureStorage: storage,
    randomBytes: randomFactory(),
    maxPendingIntents: 2,
  });
  await runtime.acknowledge(sessionA, 'alert-1');
  await runtime.acknowledge(sessionA, 'alert-2');
  const full = await runtime.acknowledge(sessionA, 'alert-3');
  assert.equal(full.status, 'local-error');
  assert.equal(full.reason, 'namespace-full');
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(storage.value).intents.map((row) => row.alertId), ['alert-1', 'alert-2']);
});

test('401, 403, retryable, and rejected failures are safely classified without exposing messages', async () => {
  const cases = [
    [apiError(401, 'MOBILE_SESSION_EXPIRED'), 'unauthorized'],
    [apiError(403, 'MOBILE_PERMISSION_DENIED'), 'forbidden'],
    [apiError(503, 'MOBILE_UPSTREAM_UNAVAILABLE', true), 'retryable-error'],
    [apiError(409, 'MOBILE_ALERT_STATE_CONFLICT'), 'rejected'],
  ];
  for (let index = 0; index < cases.length; index += 1) {
    const [response, expected] = cases[index];
    const storage = memoryStorage();
    const runtime = new Runtime({
      api: { acknowledgeAlert: async () => response },
      secureStorage: storage,
      randomBytes: randomFactory(index + 1),
    });
    const result = await runtime.acknowledge(sessionA, `alert-${index}`);
    assert.equal(result.status, expected);
    assert.equal(JSON.stringify(result).includes('sensitive upstream detail'), false);
    assert.ok(storage.value, 'non-terminal API errors retain intent');
  }
});

test('missing tenant/principal and invalid identifiers fail before storage or network', async () => {
  let calls = 0;
  const storage = memoryStorage();
  const runtime = new Runtime({
    api: { acknowledgeAlert: async () => { calls += 1; return apiResult({ status: 'acknowledged' }); } },
    secureStorage: storage,
    randomBytes: randomFactory(),
  });
  assert.equal((await runtime.acknowledge({ ...sessionA, principalId: undefined }, 'alert-1')).reason, 'invalid-authority');
  assert.equal((await runtime.acknowledge(sessionA, '../bad alert')).reason, 'invalid-alert');
  assert.equal(calls, 0);
  assert.equal(storage.calls.length, 0);
});

test('all SecureStore operations request non-interactive device-only behavior and source has no weak randomness/logging', async () => {
  const storage = memoryStorage();
  const runtime = new Runtime({
    api: { acknowledgeAlert: async () => apiResult({ status: 'acknowledged' }) },
    secureStorage: storage,
    randomBytes: randomFactory(),
  });
  await runtime.acknowledge(sessionA, 'alert-1');
  assert.ok(storage.calls.length >= 3);
  for (const call of storage.calls) assert.equal(call.options?.requireAuthentication, false);
  const source = fs.readFileSync(path.join(currentDir, 'mobileAlertAcknowledgementRuntime.ts'), 'utf8');
  assert.doesNotMatch(source, /Math\.random|console\.|accessToken|refreshToken/);
  assert.match(source, /AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY/);
  assert.match(source, /getRandomBytesAsync/);
});
