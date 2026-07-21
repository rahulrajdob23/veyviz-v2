import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'liveSurfacePresentation.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
const { presentLiveSurface } = module.exports;

const snapshot = (state, reason) => ({
  cameraResourceId: 'resource-1',
  surface: 'fullscreen',
  state,
  ...(reason ? { reason } : {}),
  lifecycleGeneration: 1,
});

test('shows progress while requesting, connecting and recovering', () => {
  for (const state of ['requesting', 'connecting', 'recovering']) {
    const view = presentLiveSurface(snapshot(state));
    assert.equal(view.busy, true);
    assert.equal(view.retryable, false);
  }
});

test('keeps permission denial terminal and camera outage retryable', () => {
  const denied = presentLiveSurface(snapshot('unavailable', 'permission_denied'));
  assert.equal(denied.title, 'Access denied');
  assert.equal(denied.retryable, false);
  assert.match(denied.detail, /account/i);

  const source = presentLiveSurface(snapshot('unavailable', 'camera_source_unavailable'));
  assert.equal(source.title, 'Camera unavailable');
  assert.equal(source.retryable, true);
});

test('uses a live badge only after the coordinator reports playing', () => {
  assert.equal(presentLiveSurface(snapshot('connecting')).showLiveBadge, false);
  assert.equal(presentLiveSurface(snapshot('playing')).showLiveBadge, true);
});

test('distinguishes offline and preview-budget pause without developer wording', () => {
  assert.equal(presentLiveSurface(snapshot('offline', 'network_unavailable')).retryable, true);
  const paused = presentLiveSurface(snapshot('paused', 'preview_budget_evicted'));
  assert.equal(paused.title, 'Preview paused');
  assert.equal(paused.retryable, false);
});
