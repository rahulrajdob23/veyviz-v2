import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'alertPolicy.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
// Node's own loader only strips TypeScript types unflagged from ~22.18/23.6
// onward, and this repo's declared floor is Node >=20.10.0. Cross-file
// relative imports are therefore transpiled and evaluated the same way the
// primary module above is, instead of asking Node's loader to resolve them.
const nodeRequire = createRequire(sourcePath);
const require = (specifier) => {
  if (!specifier.startsWith('.')) return nodeRequire(specifier);
  const depPath = path.resolve(path.dirname(sourcePath), `${specifier}.ts`);
  const depCompiled = ts.transpileModule(fs.readFileSync(depPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: depPath,
  }).outputText;
  const depModule = { exports: {} };
  vm.runInNewContext(
    depCompiled,
    { module: depModule, exports: depModule.exports, require: nodeRequire },
    { filename: depPath },
  );
  return depModule.exports;
};
vm.runInNewContext(
  compiled,
  { module, exports: module.exports, crypto: globalThis.crypto, require },
  { filename: sourcePath },
);
const policy = module.exports;

const alert = {
  alertId: 'alert-1',
  camera: { resourceId: 'camera-resource-1', cameraId: 'cam-1' },
  location: { cameraName: 'Reception' },
  title: 'Person detected',
  severity: 'high',
  status: 'open',
  category: 'security',
  occurredAt: '2026-07-22T01:00:00.000Z',
  evidence: { state: 'available', availability: 'available', hasStill: true, hasClip: false },
};

test('severity facets preserve every owner filter except selected severity', () => {
  const filters = {
    severity: 'high',
    status: 'open',
    category: 'security',
    cameraResourceId: 'camera-resource-1',
    search: 'person',
    from: 10,
    to: 20,
    order: 'occurredAt_desc',
  };
  assert.deepEqual(JSON.parse(JSON.stringify(policy.filtersForStableSeverityFacets(filters))), {
    status: 'open',
    category: 'security',
    cameraId: 'camera-resource-1',
    search: 'person',
    from: 10,
    to: 20,
    order: 'occurredAt_desc',
  });
  assert.equal(policy.toOwnerAlertFilters(filters).severity, 'high');
});

test('exact navigation uses canonical camera and explicit recording relationship only', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(policy.alertLiveDestination(alert))), {
    pathname: '/live/[cameraResourceId]',
    params: { cameraResourceId: 'camera-resource-1' },
  });
  assert.equal(policy.relatedRecordingDestination(alert), null);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(policy.relatedRecordingDestination({ ...alert, recordingId: 'recording-1' })),
    ),
    {
      pathname: '/recording/[recordingId]',
      params: { recordingId: 'recording-1' },
    },
  );
});

test('evidence states are truthful and never use Capture Sequence wording', () => {
  const states = {
    processing: 'Evidence is still being prepared.',
    missing: 'No evidence was attached to this alert.',
    expired: 'This evidence has expired.',
    denied: 'Evidence is not available for this account.',
    unavailable: 'Evidence is currently unavailable.',
  };
  for (const [state, expected] of Object.entries(states)) {
    const message = policy.evidenceStateMessage({ ...alert.evidence, state });
    assert.equal(message, expected);
    assert.doesNotMatch(message, /Capture Sequence/i);
  }
});

test('acknowledgement key is stable-sized and uses injected secure entropy', () => {
  const key = policy.createAcknowledgeIdempotencyKey('alert-1', (length) =>
    new Uint8Array(length).fill(7),
  );
  assert.equal(
    key,
    policy.createAcknowledgeIdempotencyKey('alert-1', (length) => new Uint8Array(length).fill(7)),
  );
  assert.match(key, /^mobile-alert-ack:alert-1:0707/);
  assert.ok(key.length >= 8 && key.length <= 200);
});

test('denial, offline and retry failures are user-safe', () => {
  assert.equal(
    policy.alertFailureMessage({ code: 'HTTP_403', retryable: false }),
    'Alerts are not available for this account.',
  );
  assert.equal(
    policy.alertFailureMessage({ code: 'NETWORK_UNAVAILABLE', retryable: true }),
    'Alerts could not be loaded. Check your connection and retry.',
  );
  assert.equal(
    policy.alertFailureMessage({ code: 'HTTP_500', retryable: true }),
    'Alerts could not be loaded. Retry.',
  );
});

test('still, clip, both and none follow owner evidence paths only', () => {
  const evidence = {
    state: 'available',
    availability: 'available',
    hasStill: false,
    hasClip: false,
  };
  assert.deepEqual(Array.from(policy.availableEvidenceKinds(evidence)), []);
  assert.deepEqual(
    Array.from(
      policy.availableEvidenceKinds({
        ...evidence,
        hasStill: true,
        previewPath: '/api/mobile/v1/alerts/a/preview',
      }),
    ),
    ['still'],
  );
  assert.deepEqual(
    Array.from(
      policy.availableEvidenceKinds({
        ...evidence,
        hasClip: true,
        clipPath: '/api/mobile/v1/alerts/a/clip',
      }),
    ),
    ['clip'],
  );
  assert.deepEqual(
    Array.from(
      policy.availableEvidenceKinds({
        ...evidence,
        hasStill: true,
        previewPath: '/api/mobile/v1/alerts/a/preview',
        hasClip: true,
        clipPath: '/api/mobile/v1/alerts/a/clip',
      }),
    ),
    ['still', 'clip'],
  );
  assert.deepEqual(
    Array.from(
      policy.availableEvidenceKinds({
        ...evidence,
        state: 'processing',
        hasStill: true,
        previewPath: '/api/mobile/v1/alerts/a/preview',
      }),
    ),
    [],
  );
});
