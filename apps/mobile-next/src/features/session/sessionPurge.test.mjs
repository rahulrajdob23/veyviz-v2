import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'sessionPurge.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(
  compiled,
  {
    module,
    exports: module.exports,
    require: () => ({}),
    Promise,
  },
  { filename: sourcePath },
);
const policy = module.exports;

test('purges metadata, Alerts, Recordings and Live without restoring on logout', async () => {
  const calls = [];
  const result = await policy.purgeMobilePrivateState({
    clearMetadata: async () => calls.push('metadata'),
    clearAlertMedia: async () => calls.push('alerts'),
    clearRecordingMedia: async () => calls.push('recordings'),
    clearLive: async () => calls.push('live'),
    restoreLiveOwner: async () => calls.push('restore'),
  });
  assert.equal(result.complete, true);
  assert.deepEqual(new Set(calls), new Set(['metadata', 'alerts', 'recordings', 'live']));
});

test('clear-cache mode restores the empty Live owner only after purge', async () => {
  const calls = [];
  const dependencies = {
    clearMetadata: async () => calls.push('metadata'),
    clearAlertMedia: async () => calls.push('alerts'),
    clearRecordingMedia: async () => calls.push('recordings'),
    clearLive: async () => calls.push('live'),
    restoreLiveOwner: async () => calls.push('restore'),
  };
  const result = await policy.purgeMobilePrivateState(dependencies, true);
  assert.equal(result.complete, true);
  assert.equal(calls.at(-1), 'restore');
});

test('reports an incomplete purge when any private store rejects', async () => {
  const result = await policy.purgeMobilePrivateState({
    clearMetadata: async () => undefined,
    clearAlertMedia: async () => {
      throw new Error('storage unavailable');
    },
    clearRecordingMedia: async () => undefined,
    clearLive: async () => undefined,
  });
  assert.equal(result.complete, false);
});
