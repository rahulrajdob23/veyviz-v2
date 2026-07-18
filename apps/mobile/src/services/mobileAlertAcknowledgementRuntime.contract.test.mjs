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
  const sourcePath = path.join(currentDir, 'mobileAlertAcknowledgementRuntime.ts');
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInContext(compiled, vm.createContext({
    module,
    exports: module.exports,
    require: nodeRequire,
    Date,
    Map,
    Set,
    Uint8Array,
    Object,
    JSON,
    Number,
    RegExp,
  }), { filename: sourcePath });
  return module.exports.NativeMobileAlertAcknowledgementRuntime;
}

const Runtime = loadRuntime();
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
  for (const initial of ['{"version":1,"intents":"bad"}', 'x'.repeat(12_289)]) {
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
