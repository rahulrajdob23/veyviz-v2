import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('failed cleanup keeps the old runtime closed while deletion remains retryable', async () => {
  const storage = memoryStorage(); let failDelete = true; let calls = 0;
  const secureStorage = { ...storage, deleteItemAsync: async (key) => {
    if (failDelete) throw new Error('storage unavailable'); await storage.deleteItemAsync(key);
  } };
  const api = { triageLnprHit: async () => { calls += 1; throw new Error('offline'); } };
  const runtime = new Runtime({ secureStorage, randomBytes: randomBytes(), api });
  await runtime.triage(session, 'visit-1', { decision: 'escalated' });
  const queued = storage.value;
  assert.equal(await runtime.purgeAllAuthorities(), false);
  // Cold cleanup constructs a second instance while the shared namespace is blocked.
  const duringFailure = new Runtime({ secureStorage, randomBytes: randomBytes(43), api });
  assert.equal((await runtime.triage(session, 'visit-1', { decision: 'resolved' })).reason, 'authority-closed');
  assert.equal((await duringFailure.triage(session, 'visit-1', { decision: 'resolved' })).reason, 'authority-closed');
  assert.equal((await runtime.retryPending(session, 'visit-1')).status, 'local-error');
  assert.equal(calls, 1); assert.equal(storage.value, queued);
  failDelete = false;
  assert.equal(await duringFailure.purgeAllAuthorities(), true); assert.equal(storage.value, null);
  assert.equal((await runtime.triage(session, 'visit-1', { decision: 'resolved' })).reason, 'authority-closed');
  assert.equal((await duringFailure.triage(session, 'visit-1', { decision: 'resolved' })).reason, 'authority-closed');
  assert.equal((await duringFailure.pending(session, 'visit-1')).ok, false);
  assert.equal(calls, 1); assert.equal(storage.value, null);
  const afterCleanup = new Runtime({ secureStorage, randomBytes: randomBytes(79), api });
  assert.equal((await afterCleanup.triage(session, 'visit-1', { decision: 'resolved' })).status, 'retryable-error');
  assert.equal(calls, 2);
  assert.equal((await afterCleanup.pending(session, 'visit-1')).intent.decision, 'resolved');
});

test('purge closes queued and new confirmation synchronously before storage work starts', async () => {
  const storage = memoryStorage(); let calls = 0;
  const runtime = new Runtime({ secureStorage: storage, randomBytes: randomBytes(), api: { triageLnprHit: async () => { calls += 1; return ok('visit-1'); } } });
  const queued = runtime.triage(session, 'visit-1', { decision: 'escalated' });
  const purge = runtime.purgeAllAuthorities();
  assert.equal((await runtime.triage(session, 'visit-1', { decision: 'resolved' })).reason, 'authority-closed');
  assert.equal((await queued).reason, 'authority-closed');
  assert.equal(await purge, true); assert.equal(storage.value, null); assert.equal(calls, 0);
  assert.equal((await runtime.pending(session, 'visit-1')).ok, false);
});

test('purge during deferred confirmation persistence removes its completed write and prevents sending', async () => {
  const storage = memoryStorage(); const entered = deferred(); const release = deferred(); let calls = 0;
  const secureStorage = { ...storage, setItemAsync: async (key, value) => { entered.resolve(); await release.promise; await storage.setItemAsync(key, value); } };
  const runtime = new Runtime({ secureStorage, randomBytes: randomBytes(), api: { triageLnprHit: async () => { calls += 1; return ok('visit-1'); } } });
  const confirm = runtime.triage(session, 'visit-1', { decision: 'escalated' });
  await entered.promise;
  const cleaner = new Runtime({ secureStorage, randomBytes: randomBytes(), api: { triageLnprHit: async () => { throw new Error('cleanup must not send'); } } });
  const purge = cleaner.purgeAllAuthorities();
  assert.equal((await runtime.triage(session, 'visit-1', { decision: 'resolved' })).reason, 'authority-closed');
  assert.equal((await runtime.retryPending(session, 'visit-1')).status, 'local-error');
  release.resolve();
  assert.equal((await confirm).reason, 'authority-closed');
  assert.equal(await purge, true); assert.equal(storage.value, null); assert.equal(calls, 0);
  const fresh = new Runtime({ secureStorage, randomBytes: randomBytes(), api: { triageLnprHit: async () => { calls += 1; throw new Error('offline'); } } });
  assert.equal((await fresh.triage(session, 'visit-1', { decision: 'resolved' })).status, 'retryable-error');
  const freshQueue = storage.value;
  assert.ok(freshQueue); assert.equal(calls, 1);
  assert.equal((await runtime.triage(session, 'visit-1', { decision: 'escalated' })).reason, 'authority-closed');
  assert.equal(storage.value, freshQueue); assert.equal(calls, 1);
});

test('deferred cold retry read is invalidated before any replay or replacement key', async () => {
  const storage = memoryStorage();
  const initial = new Runtime({ secureStorage: storage, randomBytes: randomBytes(), api: { triageLnprHit: async () => { throw new Error('offline'); } } });
  await initial.triage(session, 'visit-1', { decision: 'escalated', note: 'old actor only' });
  const entered = deferred(); const release = deferred(); let calls = 0;
  const secureStorage = { ...storage, getItemAsync: async () => { const beforePurge = storage.value; entered.resolve(); await release.promise; return beforePurge; } };
  const runtime = new Runtime({ secureStorage, randomBytes: async () => { throw new Error('no key'); }, api: { triageLnprHit: async () => { calls += 1; return ok('visit-1'); } } });
  const retry = runtime.retryPending(session, 'visit-1'); await entered.promise;
  const cleaner = new Runtime({ secureStorage, api: { triageLnprHit: async () => { throw new Error('cleanup must not send'); } } });
  const purge = cleaner.purgeAllAuthorities(); release.resolve();
  assert.equal((await retry).status, 'local-error'); assert.equal(await purge, true);
  assert.equal(storage.value, null); assert.equal(calls, 0);
  assert.equal((await runtime.pending(session, 'visit-1')).ok, false);
});

test('late accepted response after purge cannot remove the new authenticated runtime queue', async () => {
  const storage = memoryStorage(); const entered = deferred(); const response = deferred(); let calls = 0;
  const old = new Runtime({ secureStorage: storage, randomBytes: randomBytes(), api: { triageLnprHit: async () => { calls += 1; entered.resolve(); return response.promise; } } });
  const accepted = old.triage(session, 'visit-1', { decision: 'escalated' }); await entered.promise;
  const cleaner = new Runtime({ secureStorage: storage, api: { triageLnprHit: async () => { throw new Error('cleanup must not send'); } } });
  assert.equal(await cleaner.purgeAllAuthorities(), true); assert.equal(storage.value, null);
  const fresh = new Runtime({ secureStorage: storage, randomBytes: randomBytes(91), api: { triageLnprHit: async () => { throw new Error('offline'); } } });
  // Same authority AND visit: an unguarded old remove would delete this fresh intent.
  const nextSession = session;
  await fresh.triage(nextSession, 'visit-1', { decision: 'resolved', note: 'new actor note' });
  const newQueue = storage.value;
  response.resolve(ok('visit-1'));
  assert.equal((await accepted).reason, 'authority-closed');
  assert.equal(storage.value, newQueue); assert.equal(calls, 1);
  assert.equal((await old.triage(session, 'visit-1', { decision: 'escalated' })).reason, 'authority-closed');
  assert.equal((await fresh.pending(nextSession, 'visit-1')).intent.note, 'new actor note');
});

test('pending metadata and cold retry preserve exact decision, note and key without foreign leakage', async () => {
  const storage = memoryStorage();
  let originalKey;
  const initial = new Runtime({ secureStorage: storage, randomBytes: randomBytes(), api: {
    triageLnprHit: async (_session, _visit, input) => { originalKey = input.idempotencyKey; throw new Error('response lost'); },
  } });
  await initial.triage(session, 'visit-1', { decision: 'authorized_by_manager', note: 'owner note' });
  let calls = 0;
  const reopened = new Runtime({ secureStorage: storage, randomBytes: async () => { throw new Error('retry must not mint a key'); }, api: {
    triageLnprHit: async (_session, visit, input) => {
      calls += 1; assert.equal(input.idempotencyKey, originalKey);
      assert.equal(input.decision, 'authorized_by_manager'); assert.equal(input.note, 'owner note');
      return ok(visit, true);
    },
  } });
  assert.equal((await reopened.pending({ ...session, principalId: 'different-actor' }, 'visit-1')).intent, null);
  assert.equal((await reopened.pending({ ...session, tenantId: 'different-tenant' }, 'visit-1')).intent, null);
  assert.equal((await reopened.pending(session, 'different-visit')).intent, null);
  assert.equal((await reopened.retryPending({ ...session, principalId: 'different-actor' }, 'visit-1')).status, 'local-error');
  assert.equal(calls, 0); assert.ok(storage.value.includes('owner note'));
  const metadata = await reopened.pending(session, 'visit-1');
  assert.equal(metadata.intent.decision, 'authorized_by_manager');
  assert.equal(metadata.intent.note, 'owner note');
  assert.equal('idempotencyKey' in metadata.intent, false);
  assert.equal((await reopened.retryPending(session, 'visit-1')).status, 'recorded');
  assert.equal(calls, 1); assert.equal(storage.value, null);
  assert.equal((await reopened.retryPending(session, 'visit-1')).status, 'local-error');
  assert.equal(calls, 1);
});

test('simultaneous durable retry sends one decision and does not mint replacement keys', async () => {
  const storage = memoryStorage();
  const first = new Runtime({ secureStorage: storage, randomBytes: randomBytes(), api: { triageLnprHit: async () => { throw new Error('offline'); } } });
  await first.triage(session, 'visit-1', { decision: 'escalated' });
  let calls = 0; let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const runtime = new Runtime({ secureStorage: storage, randomBytes: async () => { throw new Error('no new key'); }, api: {
    triageLnprHit: async (_session, visit) => { calls += 1; await gate; return ok(visit); },
  } });
  const a = runtime.retryPending(session, 'visit-1');
  const b = runtime.retryPending(session, 'visit-1');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1); release();
  assert.equal((await a).status, 'recorded'); assert.equal((await b).status, 'recorded');
  assert.equal(calls, 1);
});

const currentDir = path.dirname(fileURLToPath(import.meta.url));

const Runtime = loadServiceModule('mobileLnprTriageRuntime.ts', {
  requireOverrides: {
    'expo-crypto': { getRandomBytesAsync: async (length) => new Uint8Array(length) },
  },
  // The runtime checks `instanceof Uint8Array` on the bytes the fakes below hand it.
  // Those are built out here, so the module has to see this realm's Uint8Array.
  globals: { Uint8Array },
}).NativeMobileLnprTriageRuntime;
const session = {
  accessToken: 'redacted', tenantId: 'tenant-a', principalId: 'operator-a', sessionId: 'session-a',
};

function memoryStorage(initial = null) {
  let value = initial;
  return {
    get value() { return value; },
    getItemAsync: async () => value,
    setItemAsync: async (_key, next) => { value = next; },
    deleteItemAsync: async () => { value = null; },
  };
}

function randomBytes(seed = 1) {
  let next = seed;
  return async (length) => {
    const bytes = Uint8Array.from({ length }, (_unused, index) => (next + index) % 256);
    next += length;
    return bytes;
  };
}

function ok(visitId, replayed = false) {
  return { ok: true, data: { status: 'recorded', visitId, replayed, occurredAt: '2026-07-17T10:00:00.000Z' }, meta: {} };
}

test('lost response and process restart reuse one durable idempotency key', async () => {
  const storage = memoryStorage();
  const keys = [];
  const first = new Runtime({
    api: { triageLnprHit: async (_session, _visitId, input) => { keys.push(input.idempotencyKey); throw new Error('lost'); } },
    secureStorage: storage,
    randomBytes: randomBytes(3),
  });
  assert.equal((await first.triage(session, 'visit-1', { decision: 'escalated' })).status, 'retryable-error');
  assert.ok(storage.value);
  const restarted = new Runtime({
    api: { triageLnprHit: async (_session, visitId, input) => { keys.push(input.idempotencyKey); return ok(visitId, true); } },
    secureStorage: storage,
    randomBytes: randomBytes(99),
  });
  const result = await restarted.triage(session, 'visit-1', { decision: 'escalated' });
  assert.equal(result.status, 'recorded');
  assert.equal(result.replayed, true);
  assert.equal(keys[0], keys[1]);
  assert.match(keys[0], /^lnpr_v1_[A-Za-z0-9_-]{43}$/);
  assert.equal(storage.value, null);
});

test('concurrent double tap is a single authoritative mutation', async () => {
  const storage = memoryStorage();
  let release;
  let calls = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const runtime = new Runtime({
    api: { triageLnprHit: async (_session, visitId) => { calls += 1; await gate; return ok(visitId); } },
    secureStorage: storage,
    randomBytes: randomBytes(),
  });
  const first = runtime.triage(session, 'visit-1', { decision: 'escalated' });
  const second = runtime.triage(session, 'visit-1', { decision: 'escalated' });
  assert.equal(first, second);
  release();
  assert.equal((await first).status, 'recorded');
  assert.equal(calls, 1);
});

test('tenant and principal namespaces never reuse keys', async () => {
  const storage = memoryStorage();
  const calls = [];
  const runtime = new Runtime({
    api: { triageLnprHit: async (authority, _visitId, input) => {
      calls.push({ tenantId: authority.tenantId, principalId: authority.principalId, key: input.idempotencyKey });
      return { ok: false, error: { status: 503, code: 'UNAVAILABLE', retryable: true, message: 'hidden' }, meta: {} };
    } },
    secureStorage: storage,
    randomBytes: randomBytes(),
  });
  await runtime.triage(session, 'visit-1', { decision: 'escalated' });
  await runtime.triage({ ...session, tenantId: 'tenant-b' }, 'visit-1', { decision: 'escalated' });
  await runtime.triage({ ...session, principalId: 'operator-b' }, 'visit-1', { decision: 'escalated' });
  assert.equal(new Set(calls.map((row) => row.key)).size, 3);
});

test('401, 403, retryable and conflict outcomes fail closed without upstream detail', async () => {
  for (const [status, retryable, expected] of [
    [401, false, 'unauthorized'], [403, false, 'forbidden'], [503, true, 'retryable-error'], [409, false, 'rejected'],
  ]) {
    const runtime = new Runtime({
      api: { triageLnprHit: async () => ({ ok: false, error: { status, code: 'PRIVATE', retryable, message: 'secret upstream detail' }, meta: {} }) },
      secureStorage: memoryStorage(),
      randomBytes: randomBytes(status),
    });
    const result = await runtime.triage(session, 'visit-1', { decision: 'escalated' });
    assert.equal(result.status, expected);
    assert.equal(JSON.stringify(result).includes('secret upstream detail'), false);
  }
});

test('malformed storage and invalid authority never send a mutation', async () => {
  let calls = 0;
  const runtime = new Runtime({
    api: { triageLnprHit: async () => { calls += 1; return ok('visit-1'); } },
    secureStorage: memoryStorage('{version:1,intents:bad}'),
    randomBytes: randomBytes(),
  });
  assert.equal((await runtime.triage(session, 'visit-1', { decision: 'escalated' })).status, 'local-error');
  assert.equal((await runtime.triage({ ...session, tenantId: '' }, 'visit-1', { decision: 'escalated' })).status, 'local-error');
  assert.equal(calls, 0);
});

test('source contains no weak randomness, logging or direct non-mobile route', () => {
  const source = fs.readFileSync(path.join(currentDir, 'mobileLnprTriageRuntime.ts'), 'utf8');
  assert.doesNotMatch(source, /Math\.random|console\.|\/api\/lpr/);
  assert.match(source, /getRandomBytesAsync/);
});
