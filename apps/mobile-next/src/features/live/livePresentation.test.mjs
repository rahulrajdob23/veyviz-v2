import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'livePresentation.ts');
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
  { module, exports: module.exports, require },
  { filename: sourcePath },
);
const policy = module.exports;

function target(overrides = {}) {
  return {
    identity: { resourceId: 'resource-1', cameraId: 'cam-1', agentId: 'agent-1' },
    location: { cameraName: 'Reception' },
    sourceStatus: 'online',
    availability: 'available',
    capabilities: {
      live: true,
      qualitySelection: false,
      snapshot: false,
      recordings: false,
      audio: false,
      diagnostics: false,
      reboot: false,
    },
    freshness: { generatedAt: '2026-07-21T00:00:00.000Z', completeness: 'complete' },
    ...overrides,
  };
}

test('groups by owner zone and preserves canonical identities and owner names', () => {
  const cameras = [
    target({
      identity: { resourceId: 'resource-b', cameraId: 'cam-b', zoneId: 'zone-1' },
      location: { cameraName: 'Back door', zoneName: 'Ground floor', floorName: 'Floor 1' },
      displayOrder: 2,
    }),
    target({
      identity: { resourceId: 'resource-a', cameraId: 'cam-a', zoneId: 'zone-1' },
      location: { cameraName: 'Entrance', zoneName: 'Ground floor', floorName: 'Floor 1' },
      displayOrder: 1,
    }),
    target({
      identity: { resourceId: 'canonical-with-no-zone', cameraId: 'short-camera' },
      location: { cameraName: 'Roof' },
    }),
  ];
  const groups = policy.groupCamerasByZone(cameras);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].zoneId, 'zone-1');
  assert.equal(groups[0].zoneName, 'Ground floor');
  assert.deepEqual(
    Array.from(groups[0].cameras, (camera) => camera.identity.resourceId),
    ['resource-a', 'resource-b'],
  );
  assert.equal(groups[1].zoneName, undefined);
  assert.equal(groups[1].cameras[0].identity.resourceId, 'canonical-with-no-zone');
});

test('never enables a live card without both owner capability and availability', () => {
  assert.equal(policy.canOpenLive(target()), true);
  assert.equal(
    policy.canOpenLive(target({ capabilities: { ...target().capabilities, live: false } })),
    false,
  );
  assert.equal(policy.canOpenLive(target({ availability: 'unavailable' })), false);
  assert.equal(policy.liveSourceStatusLabel(target({ sourceStatus: 'unknown' })), 'Status unknown');
});

test('uses canonical fullscreen route and user-safe failure text', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(policy.liveCameraDestination('canonical-resource'))), {
    pathname: '/live/[cameraResourceId]',
    params: { cameraResourceId: 'canonical-resource' },
  });
  assert.equal(
    policy.liveFailureMessage({ code: 'HTTP_403', retryable: false }),
    'Live cameras are not available for this account.',
  );
});

test('Live reports only a server-stated session expiry, never a bare 401', () => {
  assert.equal(
    policy.liveFailureMessage({ code: 'MOBILE_SESSION_EXPIRED', retryable: false }),
    'Your session has expired. Sign in again.',
  );
  assert.equal(
    policy.liveFailureMessage({ code: 'HTTP_401', retryable: false }),
    'Live cameras could not be loaded. Retry.',
  );
});

test('a row key survives the section headers the list also asks about', () => {
  // Crashed the whole app on a Galaxy F22 the moment the Live tab became
  // reachable: "Cannot read property 'resourceId' of undefined" from the list's
  // key extractor during a viewability update. The row that arrives is not a
  // missing camera, it is the section itself, so a first fix that only guarded
  // against `undefined` left the crash exactly where it was.
  assert.equal(policy.liveRowKey(target(), 0), 'resource-1');
  const [section] = policy.groupCamerasByZone([
    target({ identity: { resourceId: 'r', zoneId: 'z' } }),
  ]);
  assert.equal(policy.liveRowKey(section, 0), 'zone:z');
  assert.equal(policy.liveRowKey(undefined, 3), 'live-row-3');
  assert.equal(policy.liveRowKey({}, 4), 'live-row-4');
});
