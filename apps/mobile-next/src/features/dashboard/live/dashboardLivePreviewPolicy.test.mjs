import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'dashboardLivePreviewPolicy.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
const policy = module.exports;

function camera(overrides = {}) {
  return {
    identity: {
      resourceId: 'urn:veyviz:camera:tenant:site:agent:camera-01',
      cameraId: 'camera-01',
      agentId: 'agent-01',
      siteId: 'site-01',
      ...(overrides.identity ?? {}),
    },
    location: { cameraName: 'Front entrance' },
    sourceStatus: 'online',
    availability: 'available',
    capabilities: {
      live: true,
      qualitySelection: false,
      snapshot: false,
      recordings: true,
      audio: false,
      diagnostics: false,
      reboot: false,
    },
    freshness: { observedAt: '2026-07-22T00:00:00.000Z', completeness: 'complete' },
    ...overrides,
  };
}

test('selects only the first real API camera and preserves all owner identities', () => {
  const first = camera();
  const second = camera({
    identity: {
      resourceId: 'urn:veyviz:camera:tenant:site:agent:camera-02',
      cameraId: 'camera-02',
      agentId: 'agent-01',
    },
  });
  const selected = policy.selectDashboardLivePreview([first, second]);
  assert.equal(selected, first);
  assert.equal(selected.identity.resourceId, first.identity.resourceId);
  assert.equal(selected.identity.cameraId, first.identity.cameraId);
  assert.equal(selected.identity.agentId, first.identity.agentId);
});

test('hides cameras with incomplete identity or unsupported live capability', () => {
  assert.equal(
    policy.selectDashboardLivePreview([
      camera({ identity: { resourceId: '', cameraId: 'x', agentId: 'a' } }),
    ]),
    undefined,
  );
  assert.equal(
    policy.selectDashboardLivePreview([
      camera({ identity: { resourceId: 'r', cameraId: '', agentId: 'a' } }),
    ]),
    undefined,
  );
  assert.equal(
    policy.selectDashboardLivePreview([
      camera({ identity: { resourceId: 'r', cameraId: 'c', agentId: '' } }),
    ]),
    undefined,
  );
  assert.equal(
    policy.selectDashboardLivePreview([
      camera({ capabilities: { ...camera().capabilities, live: false } }),
    ]),
    undefined,
  );
});

test('does not preview denied, empty, unsupported or unavailable sources', () => {
  for (const availability of ['denied', 'empty', 'unsupported', 'unavailable']) {
    assert.equal(policy.selectDashboardLivePreview([camera({ availability })]), undefined);
  }
  assert.equal(
    policy.selectDashboardLivePreview([camera({ availability: 'stale' })])?.availability,
    'stale',
  );
});
