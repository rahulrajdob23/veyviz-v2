import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'liveStreamStore.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
const store = module.exports;

test('keeps each stream handle scoped to its canonical camera resource', () => {
  const firstEvents = [];
  const secondEvents = [];
  const stopFirst = store.subscribeLiveStream('resource-1', (url) => firstEvents.push(url));
  const stopSecond = store.subscribeLiveStream('resource-2', (url) => secondEvents.push(url));

  store.observeLiveStream('resource-1')('stream://one');
  store.observeLiveStream('resource-2')('stream://two');

  assert.equal(store.getLiveStream('resource-1'), 'stream://one');
  assert.equal(store.getLiveStream('resource-2'), 'stream://two');
  assert.deepEqual(firstEvents, [undefined, 'stream://one']);
  assert.deepEqual(secondEvents, [undefined, 'stream://two']);
  stopFirst();
  stopSecond();
  store.clearLiveStream('resource-1');
  store.clearLiveStream('resource-2');
});

test('clears a detached stream and notifies only that camera', () => {
  store.observeLiveStream('resource-3')('stream://three');
  store.observeLiveStream('resource-4')('stream://four');
  const firstEvents = [];
  const secondEvents = [];
  const stopFirst = store.subscribeLiveStream('resource-3', (url) => firstEvents.push(url));
  const stopSecond = store.subscribeLiveStream('resource-4', (url) => secondEvents.push(url));

  store.clearLiveStream('resource-3');

  assert.equal(store.getLiveStream('resource-3'), undefined);
  assert.equal(store.getLiveStream('resource-4'), 'stream://four');
  assert.deepEqual(firstEvents, ['stream://three', undefined]);
  assert.deepEqual(secondEvents, ['stream://four']);
  stopFirst();
  stopSecond();
  store.clearLiveStream('resource-4');
});

test('rejects blank resource identities and normalizes blank stream handles to absent', () => {
  assert.throws(() => store.observeLiveStream('  '), /resource ID/i);
  store.observeLiveStream('resource-5')('   ');
  assert.equal(store.getLiveStream('resource-5'), undefined);
});
