import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'analyticsPolicy.ts');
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

const section = (status = 'available', data = {}) => ({
  status,
  metrics: [],
  points: [],
  buckets: [],
  cameras: [],
  ...data,
});

const response = (overrides = {}) => ({
  generatedAt: '2026-07-21T00:00:00.000Z',
  scope: {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['camera-a'],
    window: '24h',
    from: '2026-07-20T00:00:00.000Z',
    to: '2026-07-21T00:00:00.000Z',
  },
  sections: {
    overview: section(),
    alerts: section(),
    cameras: section(),
    occupancy: section(),
    lpr: section(),
    ...overrides,
  },
});

test('exposes all five explicitly typed, owner-backed sections', () => {
  assert.deepEqual(Array.from(policy.visibleAnalyticsSections(response())), [
    'overview',
    'alerts',
    'cameras',
    'occupancy',
    'lpr',
  ]);
  assert.deepEqual(
    { ...policy.ANALYTICS_OWNER_SOURCE },
    {
      overview: 'Analytics',
      alerts: 'Alerts',
      cameras: 'Analytics',
      occupancy: 'Analytics',
      lpr: 'License Plate Recognition',
    },
  );
});

test('hides unavailable capabilities and keeps partial owner data visible', () => {
  const visible = policy.visibleAnalyticsSections(
    response({ alerts: section('unavailable'), occupancy: section('partial') }),
  );
  assert.deepEqual(Array.from(visible), ['overview', 'cameras', 'occupancy', 'lpr']);
  assert.match(policy.analyticsSectionMessage(section('partial')), /temporarily unavailable/i);
  assert.match(policy.analyticsSectionMessage(section('available')), /No analytics data/i);
});

test('time and section changes are independent and preserve site scope', () => {
  const initial = { section: 'alerts', window: '24h', siteId: 'site-a' };
  const changedWindow = policy.selectAnalyticsWindow(initial, '30d');
  assert.deepEqual({ ...changedWindow }, { section: 'alerts', window: '30d', siteId: 'site-a' });
  const changedSection = policy.selectAnalyticsSection(changedWindow, 'occupancy');
  assert.deepEqual(
    { ...changedSection },
    { section: 'occupancy', window: '30d', siteId: 'site-a' },
  );
});

test('rejects owner responses for a different site, tenant or time window', () => {
  const expected = { tenantId: 'tenant-a', siteId: 'site-a', window: '24h' };
  assert.equal(policy.assertAnalyticsScope(response(), expected), true);
  const wrongSite = response();
  wrongSite.scope.siteId = 'site-b';
  assert.equal(policy.assertAnalyticsScope(wrongSite, expected), false);
  const wrongWindow = response();
  wrongWindow.scope.window = '7d';
  assert.equal(policy.assertAnalyticsScope(wrongWindow, expected), false);
  const wrongTenant = response();
  wrongTenant.scope.tenantId = 'tenant-b';
  assert.equal(policy.assertAnalyticsScope(wrongTenant, expected), false);
});

test('uses explicit metric contracts and never labels vehicle hits as person hits', () => {
  const metrics = policy.displayMetrics('lpr', [
    { key: 'totalVisits', value: 12 },
    { key: 'monitoredHits', value: 2 },
    { key: 'personWatchlistHits', value: 99 },
  ]);
  assert.deepEqual(
    metrics.map(({ label, value }) => ({ label, value })),
    [
      { label: 'Vehicle visits', value: '12' },
      { label: 'Vehicle watchlist hits', value: '2' },
    ],
  );
  assert.equal(
    metrics.some((metric) => /person/i.test(metric.label)),
    false,
  );
  assert.deepEqual(
    policy
      .displayMetrics('alerts', [
        { key: 'total', value: 0 },
        { key: 'suspicious', value: 7 },
      ])
      .map(({ label, value }) => ({ label, value })),
    [{ label: 'Total alerts', value: '0' }],
  );
});

test('does not render raw camera IDs in the camera breakdown', () => {
  const cameras = policy.displayNamedCameras(
    section('available', {
      cameras: [
        { id: 'camera-secret-a', status: 'online' },
        { id: 'camera-secret-b', name: 'Reception', status: 'offline' },
      ],
    }),
  );
  assert.equal(cameras.length, 1);
  assert.equal(cameras[0].name, 'Reception');
});

test('Dashboard workspace and denial semantics remain explicit', () => {
  assert.equal(policy.ANALYTICS_SECTION_LABEL.overview, 'Overview');
  assert.equal(
    policy.analyticsFailureMessage({ code: 'HTTP_403', retryable: false }),
    'Analytics are not available for this account.',
  );
});

test('Analytics reports only a server-stated session expiry, never a bare 401', () => {
  assert.equal(
    policy.analyticsFailureMessage({ code: 'MOBILE_SESSION_EXPIRED', retryable: false }),
    'Your session has expired. Sign in again.',
  );
  assert.equal(
    policy.analyticsFailureMessage({ code: 'HTTP_401', retryable: false }),
    'Analytics could not be loaded. Retry.',
  );
});
