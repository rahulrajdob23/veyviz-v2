import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadPolicy() {
  const sourcePath = path.join(currentDir, 'liveControlPolicy.ts');
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
  return module.exports;
}

function camera({ recordings = false, resourceId = 'camera:tenant-a:cam-1' } = {}) {
  return {
    capabilities: { recordings },
    identity: { resourceId },
  };
}

test('recordings control uses the exact canonical camera route when supported', () => {
  const { liveRecordingDestination } = loadPolicy();
  const destination = liveRecordingDestination(camera({ recordings: true }));
  assert.equal(destination.pathname, '/(tabs)/recordings');
  assert.equal(destination.params.cameraResourceId, 'camera:tenant-a:cam-1');
});

test('recordings control is absent without a real capability or canonical identity', () => {
  const { liveRecordingDestination } = loadPolicy();
  assert.equal(liveRecordingDestination(camera()), undefined);
  assert.equal(
    liveRecordingDestination(camera({ recordings: true, resourceId: '   ' })),
    undefined,
  );
});

test('fullscreen presentation does not expose unsupported inert controls', () => {
  const source = fs.readFileSync(path.join(currentDir, 'LiveFullscreenPresentation.tsx'), 'utf8');
  assert.match(source, /Recordings/);
  assert.doesNotMatch(source, /Snapshot|Audio|Quality|More/);
});

test('reconciled routes preserve single-coordinator playback ownership', () => {
  const grid = fs.readFileSync(path.resolve(currentDir, '../../../app/(tabs)/live.tsx'), 'utf8');
  const fullscreen = fs.readFileSync(
    path.resolve(currentDir, '../../../app/live/[cameraResourceId].tsx'),
    'utf8',
  );
  assert.match(grid, /setVisibleCameras\(\s*'live_grid'/);
  assert.match(grid, /observeLiveStream\(camera\.identity\.resourceId\)/);
  assert.match(grid, /LiveVideoSurface/);
  assert.match(fullscreen, /setVisibleCameras\(\s*'fullscreen'/);
  assert.match(fullscreen, /observeLiveStream\(camera\.identity\.resourceId\)/);
  assert.match(fullscreen, /LiveVideoSurface/);
});
