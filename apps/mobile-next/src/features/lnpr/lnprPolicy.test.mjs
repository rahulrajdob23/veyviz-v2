import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'lnprPolicy.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
const nodeRequire = createRequire(sourcePath);
const require = (specifier) =>
  nodeRequire(specifier.startsWith('.') ? `${specifier}.ts` : specifier);
vm.runInNewContext(
  compiled,
  { module, exports: module.exports, require },
  { filename: sourcePath },
);
const policy = module.exports;

function index() {
  return policy.buildLnprLocationIndex({
    site: { id: 'site-1', name: 'Head Office' },
    cameras: [
      {
        id: 'tenant-site-floor-cam-01',
        cameraId: 'cam-01',
        mobileP0: {
          identity: {
            resourceId: 'tenant-site-floor-cam-01',
            cameraId: 'cam-01',
            zoneId: 'zone-1',
          },
          location: { cameraName: 'Vehicle gate', floorName: 'Ground floor' },
        },
      },
    ],
    zones: [{ id: 'zone-1', name: 'Entry lane' }],
  });
}

test('plate free text becomes a bounded body filter and the runtime uses POST search', () => {
  const filters = policy.toOwnerLnprFilters(
    {
      ...policy.DEFAULT_LNPR_FILTERS,
      search: '  KL 07 AB 1234  ',
      period: 'all',
    },
    1_800_000_000_000,
  );
  assert.equal(filters.search, 'KL 07 AB 1234');
  assert.equal(filters.from, undefined);
  const runtime = fs.readFileSync(
    path.resolve(currentDir, '../../../../../libs/mobile-runtime/src/veyvizPorts.ts'),
    'utf8',
  );
  const section = runtime.slice(
    runtime.indexOf('getLnprVisits:'),
    runtime.indexOf('getLnprVisitDetail:'),
  );
  assert.match(section, /\/api\/mobile\/v1\/lpr\/visits\/search/);
  assert.match(section, /method: 'POST'/);
  assert.match(section, /body:/);
  assert.doesNotMatch(section, /withQuery/);
});

test('owner filters combine time, disposition, camera, zone and ordering without deriving identity', () => {
  const now = 1_800_000_000_000;
  const result = policy.toOwnerLnprFilters(
    {
      search: '',
      disposition: 'escalated',
      cameraResourceId: 'tenant-site-floor-cam-01',
      zoneId: 'zone-1',
      period: '7d',
      order: 'occurredAt_asc',
    },
    now,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    disposition: 'escalated',
    cameraId: 'tenant-site-floor-cam-01',
    zoneId: 'zone-1',
    from: now - 7 * 86_400_000,
    to: now,
    order: 'occurredAt_asc',
  });
});

test('owner visit uses human owner names and never promotes raw IDs to labels', () => {
  const result = policy.presentLnprVisit(
    {
      id: 'visit-1',
      cameraId: 'tenant-site-floor-cam-01',
      plateText: '****1234',
      occurredAt: '2026-07-21T12:00:00.000Z',
      zoneId: 'zone-1',
    },
    index(),
  );
  assert.equal(result.location.cameraName, 'Vehicle gate');
  assert.equal(result.location.floorName, 'Ground floor');
  assert.equal(result.location.zoneName, 'Entry lane');
  assert.equal(result.location.siteName, 'Head Office');
  assert.equal(result.plate, '****1234');
});

test('missing plate and malformed owner identity remain truthful', () => {
  const missingPlate = policy.presentLnprVisit({ id: 'visit-1' }, index());
  assert.equal(missingPlate.plate, 'Plate unavailable');
  assert.equal(missingPlate.plateAvailable, false);
  assert.equal(
    policy.presentLnprVisit({ id: 'https://private.example/visit' }, index()),
    undefined,
  );
});

test('detail preserves snapshot states and only routes opaque owner references', () => {
  const detail = policy.presentLnprVisitDetail(
    {
      id: 'visit-1',
      plateText: '****1234',
      relationRefs: { alertRef: 'alert-1', recordingRef: 'recording-1' },
      entrySnapshot: {
        tag: 'entry',
        media: { state: 'available', owner: 'alerts', ref: 'alert-1' },
      },
      exitSnapshot: {
        tag: 'exit',
        media: { state: 'restricted', owner: 'recordings', ref: 'recording-1' },
      },
      decisions: [{ status: 'escalated', occurredAt: '2026-07-21T12:01:00.000Z' }],
    },
    index(),
  );
  assert.equal(detail.snapshots[0].state, 'available');
  assert.equal(detail.snapshots[0].destination.pathname, '/alert/[alertId]');
  assert.equal(detail.snapshots[1].state, 'restricted');
  assert.equal(detail.snapshots[1].destination.pathname, '/recording/[recordingId]');
  assert.equal(detail.decisions[0].status, 'escalated');
});

test('denial is named; an unstated cause like a stale link is only said to have failed', () => {
  assert.equal(
    policy.lnprFailureMessage({ code: 'HTTP_403', retryable: false }),
    'License plate activity is not available for this account.',
  );
  assert.equal(
    policy.lnprFailureMessage({ code: 'HTTP_404', retryable: false }),
    'License plate activity could not be loaded. Retry.',
  );
});

// Source assertions for the shipping LNPR screens live in
// src/ui/lnpr/lnprReconciliation.test.mjs, which reads the routed
// LnprListExperience/LnprDetailExperience rather than unrouted copies.
