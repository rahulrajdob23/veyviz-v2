import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadRuntime() {
  const sourcePath = path.join(currentDir, 'mobileMediaSelectionRuntime.ts');
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInContext(compiled, vm.createContext({ module, exports: module.exports, require: () => ({}) }), {
    filename: sourcePath,
  });
  return module.exports.NativeMediaSelectionRuntime;
}

test('binds an opaque selection handle to ordered native-held BFF state', async () => {
  const NativeMediaSelectionRuntime = loadRuntime();
  const nonces = ['snapshot_nonce_1234567890', 'handle_nonce_123456789012', 'snapshot_nonce_abcdefghij'];
  const runtime = new NativeMediaSelectionRuntime({ nonceFactory: async () => nonces.shift() });

  assert.equal((await runtime.replaceOrderedBffState('recording', ['rec-1', 'rec-2'])).ok, true);
  const selected = await runtime.createSelectionHandle('recording', 1);
  assert.equal(selected.ok, true);
  assert.equal(selected.data.resourceId, undefined);
  assert.match(selected.data.selectionHandle, /^media-selection-v1_/);
  assert.deepEqual(
    JSON.parse(JSON.stringify(runtime.resolveSelectionHandle(selected.data.selectionHandle, 'recording'))),
    { ok: true, data: 'rec-2', meta: {} },
  );

  await runtime.replaceOrderedBffState('recording', ['rec-3']);
  const stale = runtime.resolveSelectionHandle(selected.data.selectionHandle, 'recording');
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, 'MOBILE_VALIDATION_FAILED');
});

test('rejects duplicate state, invalid indexes, and cross-resource handles', async () => {
  const NativeMediaSelectionRuntime = loadRuntime();
  const runtime = new NativeMediaSelectionRuntime({ nonceFactory: async () => 'secure_nonce_1234567890' });
  assert.equal((await runtime.replaceOrderedBffState('camera', ['cam-1', 'cam-1'])).ok, false);
  assert.equal((await runtime.replaceOrderedBffState('camera', ['cam-1'])).ok, true);
  assert.equal((await runtime.createSelectionHandle('camera', 4)).ok, false);
  const selected = await runtime.createSelectionHandle('camera', 0);
  assert.equal(selected.ok, true);
  assert.equal(runtime.resolveSelectionHandle(selected.data.selectionHandle, 'recording').ok, false);
});

test('rejects late screen generations and context-confused selections', async () => {
  const NativeMediaSelectionRuntime = loadRuntime();
  let nonce = 0;
  const runtime = new NativeMediaSelectionRuntime({
    nonceFactory: async () => `secure_context_nonce_${String(++nonce).padStart(4, '0')}`,
  });
  const dashboard = { screenId: 'c01-dashboard-operator-center', generation: 4 };
  const live = { screenId: 'd01-live-grid-high-visibility', generation: 5 };

  assert.equal((await runtime.replaceOrderedBffState('camera', ['cam-old'], dashboard)).ok, true);
  assert.equal((await runtime.replaceOrderedBffState('camera', ['cam-current'], live)).ok, true);
  assert.equal((await runtime.replaceOrderedBffState('camera', ['cam-late'], dashboard)).ok, false);

  const wrongScreen = await runtime.createSelectionHandle('camera', 0, dashboard);
  assert.equal(wrongScreen.ok, false);
  const selected = await runtime.createSelectionHandle('camera', 0, live);
  assert.equal(selected.ok, true);
  assert.equal(runtime.resolveSelectionHandle(selected.data.selectionHandle, 'camera', dashboard).ok, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(runtime.resolveSelectionHandle(selected.data.selectionHandle, 'camera', live))),
    { ok: true, data: 'cam-current', meta: {} },
  );
});
