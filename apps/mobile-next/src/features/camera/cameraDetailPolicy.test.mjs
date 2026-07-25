import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'cameraDetailPolicy.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
// Node's own loader only strips TypeScript types unflagged from ~22.18/23.6
// onward, and this repo's declared floor is Node >=20.10.0. The relative
// import this module now has is transpiled and evaluated the same way the
// primary module above is, instead of asking Node's loader to resolve it.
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

function ownerCamera(state = {}, location = {}) {
  return {
    id: 'tenant-site-floor-cam-01',
    mobileP0: {
      identity: {
        resourceId: 'tenant-site-floor-cam-01',
        cameraId: 'cam-01',
        siteId: 'site-1',
        floorId: 'floor-1',
        zoneId: 'zone-1',
      },
      location: {
        cameraName: 'Main Entrance',
        siteName: 'Builders Edappally',
        floorName: 'First Floor',
        zoneName: 'Stairs',
        ...location,
      },
      state: {
        registrationStatus: 'registered',
        agentConnection: 'online',
        sourceAvailability: 'available',
        currentPlayback: 'idle',
        healthAvailability: 'unavailable',
        storageHealth: 'unknown',
        ...state,
      },
      capabilities: { live: true, recordings: true },
    },
  };
}

test('unknown health and absent storage or firmware stay truthful and do not become degraded', () => {
  const summary = policy.cameraSummaryFromOwner(ownerCamera(), 'tenant-site-floor-cam-01');
  assert.ok(summary);
  const health = policy.compactCameraHealth(summary.state);
  assert.equal(health.find((row) => row.label === 'Health').value, 'Not available');
  assert.equal(
    health.some((row) => row.label === 'Storage'),
    false,
  );
  assert.equal(
    health.some((row) => row.label === 'Firmware'),
    false,
  );
  assert.equal(JSON.stringify(health).toLowerCase().includes('degraded'), false);
});

test('actual playing state wins over unknown inventory health', () => {
  const summary = policy.cameraSummaryFromOwner(
    ownerCamera({
      agentConnection: 'unknown',
      sourceAvailability: 'unknown',
      currentPlayback: 'playing',
    }),
    'tenant-site-floor-cam-01',
  );
  assert.equal(policy.cameraLiveStateLabel(summary.state), 'Playing');
});

test('offline is explicit without inventing a health diagnosis', () => {
  const summary = policy.cameraSummaryFromOwner(
    ownerCamera({
      agentConnection: 'offline',
      sourceAvailability: 'unavailable',
      currentPlayback: 'offline',
    }),
    'tenant-site-floor-cam-01',
  );
  assert.equal(policy.cameraLiveStateLabel(summary.state), 'Offline');
  assert.equal(policy.compactCameraHealth(summary.state)[0].tone, 'warning');
});

test('denied and wrong-tenant/not-found states are user-safe', () => {
  assert.equal(
    policy.cameraDetailFailureMessage({ code: 'HTTP_403', retryable: false }),
    'This camera is not available for this account.',
  );
  assert.equal(
    policy.cameraDetailFailureMessage({ code: 'HTTP_404', retryable: false }),
    'This camera is no longer available.',
  );
});

test('a bare 401 does not diagnose an expired session', () => {
  // Camera Detail used to hardcode HTTP_401 -> "Your session has expired" on
  // its own, even though the session might still be perfectly valid for
  // every other screen. It now goes through the same shared decision as
  // Dashboard, Alerts, Analytics, Plates, Notifications and Live.
  const message = policy.cameraDetailFailureMessage({ code: 'HTTP_401', retryable: false });
  assert.ok(!/expired/i.test(message));
  assert.equal(message, 'This camera could not be loaded. Retry.');
});

test('all related destinations carry the exact canonical identity, never text search', () => {
  const canonical = 'tenant-site-floor-cam-01';
  assert.deepEqual(JSON.parse(JSON.stringify(policy.exactCanonicalCameraFilter(canonical))), {
    cameraId: canonical,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(policy.cameraAlertDestination(canonical))), {
    pathname: '/(tabs)/alerts',
    params: { cameraResourceId: canonical },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(policy.cameraRecordingDestination(canonical))), {
    pathname: '/(tabs)/recordings',
    params: { cameraResourceId: canonical },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(policy.cameraLiveDestination(canonical))), {
    pathname: '/live/[cameraResourceId]',
    params: { cameraResourceId: canonical },
  });
});

test('primary camera title rejects raw canonical and short identities', () => {
  assert.equal(
    policy.cameraSummaryFromOwner(
      ownerCamera({}, { cameraName: 'tenant-site-floor-cam-01' }),
      'tenant-site-floor-cam-01',
    ),
    undefined,
  );
  assert.equal(
    policy.cameraSummaryFromOwner(
      ownerCamera({}, { cameraName: 'cam-01' }),
      'tenant-site-floor-cam-01',
    ),
    undefined,
  );
});

test('screen source contains one Open Live and no operator diagnostics controls', () => {
  const screen = fs.readFileSync(
    path.resolve(currentDir, '../../../app/camera/[cameraResourceId].tsx'),
    'utf8',
  );
  assert.equal((screen.match(/>Open Live</g) ?? []).length, 1);
  assert.equal(/Technical Specs|Run Diagnostics|Reboot|Copy ID/.test(screen), false);
});
