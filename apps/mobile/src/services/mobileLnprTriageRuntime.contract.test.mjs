import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadRuntime() {
  const sourcePath = path.join(currentDir, 'mobileLnprTriageRuntime.ts');
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  const require = (id) => id === 'expo-crypto'
    ? { getRandomBytesAsync: async (length) => new Uint8Array(length) }
    : nodeRequire(id);
  vm.runInContext(compiled, vm.createContext({
    module, exports: module.exports, require, Date, Map, Set, Uint8Array,
    Object, JSON, Number, RegExp,
  }), { filename: sourcePath });
  return module.exports.NativeMobileLnprTriageRuntime;
}

const Runtime = loadRuntime();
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
