import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'alertFilterReferences.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
const nodeRequire = createRequire(import.meta.url);
const require = (specifier) =>
  specifier === '@veyviz/contracts'
    ? {
        MobileCameraSummarySchema: {
          safeParse(value) {
            return value?.identity?.resourceId && value?.location?.cameraName
              ? { success: true, data: value }
              : { success: false };
          },
        },
      }
    : nodeRequire(specifier);
vm.runInNewContext(
  compiled,
  { module, exports: module.exports, require },
  { filename: sourcePath },
);
const { buildAlertFilterReferences } = module.exports;

const state = {
  registrationStatus: 'registered',
  agentConnection: 'online',
  sourceAvailability: 'available',
  currentPlayback: 'idle',
  healthAvailability: 'available',
  storageHealth: 'healthy',
};
const capabilities = {
  live: true,
  qualitySelection: false,
  snapshot: false,
  recordings: true,
  audio: false,
  diagnostics: false,
  reboot: false,
};
const freshness = {
  generatedAt: '2026-07-22T00:00:00.000Z',
  completeness: 'complete',
};

test('uses owner canonical identities and human-readable P0 locations for Alert filters', () => {
  const references = buildAlertFilterReferences(
    [
      {
        id: 'owner-camera-resource',
        siteId: 'site-a',
        mobileP0: {
          identity: {
            resourceId: 'owner-camera-resource',
            cameraId: 'cam-01',
            siteId: 'site-a',
            floorId: 'floor-a',
            zoneId: 'zone-a',
          },
          location: {
            cameraName: 'Main Entrance',
            siteName: 'Customer Site',
            floorName: 'Ground Floor',
            zoneName: 'Reception',
          },
          state,
          capabilities,
          freshness,
        },
      },
    ],
    [{ id: 'zone-a', siteId: 'site-a', name: 'Reception' }],
    'site-a',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(references)), {
    floors: [{ id: 'floor-a', label: 'Ground Floor' }],
    zones: [{ id: 'zone-a', label: 'Reception' }],
    cameras: [{ id: 'owner-camera-resource', label: 'Main Entrance' }],
  });
});

test('excludes other-site references and never constructs a camera resource id', () => {
  const references = buildAlertFilterReferences(
    [
      { id: 'canonical-a', cameraId: 'short-a', siteId: 'site-a', name: 'Camera A' },
      { id: 'canonical-b', cameraId: 'short-b', siteId: 'site-b', name: 'Camera B' },
    ],
    [{ id: 'zone-b', siteId: 'site-b', name: 'Other tenant zone' }],
    'site-a',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(references.cameras)), [
    { id: 'canonical-a', label: 'Camera A' },
  ]);
  assert.equal(JSON.stringify(references).includes('short-a'), false);
  assert.equal(references.zones.length, 0);
});
