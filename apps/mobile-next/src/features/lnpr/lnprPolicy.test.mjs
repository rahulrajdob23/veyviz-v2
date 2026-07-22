import assert from 'node:assert/strict';
import fs from 'node:fs';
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
vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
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

test('denied and wrong-tenant/not-found failures are non-disclosing', () => {
  assert.equal(
    policy.lnprFailureMessage({ code: 'HTTP_403', retryable: false }),
    'Your account cannot view license plate visits.',
  );
  assert.equal(
    policy.lnprFailureMessage({ code: 'HTTP_404', retryable: false }),
    'This visit is no longer available.',
  );
});

test('list and detail source keep pagination and idempotent triage replay semantics', () => {
  const list = fs.readFileSync(path.join(currentDir, 'LnprListScreen.tsx'), 'utf8');
  const detail = fs.readFileSync(path.join(currentDir, 'LnprDetailScreen.tsx'), 'utf8');
  assert.match(list, /load\(state\.page \+ 1, true\)/);
  assert.match(list, /rows\.length < total/);
  assert.match(detail, /idempotencyKeys\.current\.get\(decision\)/);
  assert.match(detail, /Decision already recorded\./);
  assert.match(detail, /lpr\.visits\.annotate/);
});

test('customer LNPR source has no raw ID inputs, export, private URLs, or fabricated plates', () => {
  const source = [
    fs.readFileSync(path.join(currentDir, 'LnprListScreen.tsx'), 'utf8'),
    fs.readFileSync(path.join(currentDir, 'LnprDetailScreen.tsx'), 'utf8'),
  ].join('\n');
  assert.doesNotMatch(source, /placeholder=.*(?:tenant|site|floor|zone|camera).*id/i);
  assert.doesNotMatch(
    source,
    />Export<|requestExport|MediaMTX|signed[-_ ]?url|gcs:\/\/|https:\/\//i,
  );
  assert.doesNotMatch(source, /ABC-1234|Front Door Cam|mock-token/i);
  assert.match(source, /No matching visits/);
  assert.match(source, /Your account cannot make decisions/);
});
