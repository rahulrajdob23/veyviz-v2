import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { resolveReportOwnerScope, listReportTenantCameras, listReportSiteCameras } = require('../../dist/domain/report-owner-scope.js');
const request = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['local-a'], allowedCameraIds: ['resource-a'], from: 100, to: 200 };
const camera = { tenantId: 'tenant-a', siteId: 'site-a', id: 'resource-a', cameraId: 'local-a' };
const lookup = (rows = [camera], sites = [{ id: 'site-a', tenantId: 'tenant-a' }]) => async (cmd, body) => cmd === 'sites.list' ? { data: sites } :
  { data: rows.slice((body.query.page - 1) * 200, body.query.page * 200), meta: { page: body.query.page, limit: 200 } };

test('tenant report inventory preserves real sites and canonical cameras; single-site all stays refused', async () => {
  const sites = ['site-a', 'site-b'].map(id => ({id, tenantId: 'tenant-a', status: 'active'}));
  const rows = [camera, {...camera, siteId: 'site-b', id: 'resource-b', cameraId: 'local-b'}];
  const actual = await listReportTenantCameras('tenant-a', lookup(rows, sites));
  assert.deepEqual(actual.siteIds, ['site-a', 'site-b']);
  assert.deepEqual([...actual.keys.keys()], ['resource-a', 'resource-b']);
  assert.deepEqual([...actual.cameraSites], [['resource-a', 'site-a'], ['resource-b', 'site-b']]);
  await assert.rejects(listReportSiteCameras({tenantId: 'tenant-a', siteId: 'all'}, lookup(rows, sites)), /Site/);
  const legacySites = sites.map(({status, ...site}) => site);
  assert.deepEqual((await listReportTenantCameras('tenant-a', lookup(rows, legacySites))).siteIds, actual.siteIds);
  for (const status of [null, '', 'unknown', {}, 0]) {
    await assert.rejects(listReportTenantCameras('tenant-a', lookup(rows, [{...sites[0], status}, sites[1]])), /valid owner/);
  }
  await assert.rejects(listReportTenantCameras('tenant-a', lookup([], sites)), /1 to 500/);
  await assert.rejects(listReportTenantCameras('tenant-a', lookup([{...camera, siteId: 'orphan'}], sites)), /Foreign/);
  await assert.rejects(listReportTenantCameras('tenant-a', lookup([{...camera, tenantId: 'tenant-b'}], sites)), /Foreign/);
  await assert.rejects(listReportTenantCameras('tenant-a', lookup([camera, camera], sites)), /duplicate/);
  const unbounded = Array.from({length: 800}, (_, i) => ({...camera, id: `r-${i}`, cameraId: `l-${i}`}));
  await assert.rejects(listReportTenantCameras('tenant-a', lookup(unbounded, sites)), /truncated/);
});
test('archiving one authorized site preserves aggregate history without granting foreign or restricted cameras', async () => {
  const sites = [
    { id: 'site-a', tenantId: 'tenant-a', status: 'active' },
    { id: 'site-b', tenantId: 'tenant-a', status: 'archived' },
  ];
  const archivedCamera = { ...camera, id: 'resource-b', cameraId: 'local-b', siteId: 'site-b' };
  const rows = [camera, archivedCamera];
  const input = { ...request, siteId: 'all', cameraIds: ['resource-a', 'resource-b'], allowedCameraIds: ['resource-a', 'resource-b'] };
  const actual = await resolveReportOwnerScope(input, lookup(rows, sites));
  assert.deepEqual(actual.siteCameraKeys.map(row => row.siteId), ['site-a', 'site-b']);
  await assert.rejects(resolveReportOwnerScope({ ...input, allowedCameraIds: ['resource-a'] }, lookup(rows, sites)), /permission/);
  await assert.rejects(resolveReportOwnerScope(input, lookup(rows, [sites[0], { ...sites[1], tenantId: 'tenant-b' }])), /Foreign/);
  await assert.rejects(resolveReportOwnerScope(input, lookup([camera, { ...archivedCamera, tenantId: 'tenant-b' }], sites)), /Foreign/);
});

test('summary inventory can establish verified emptiness without accepting foreign camera data', async () => {
  const noSites = await listReportTenantCameras('tenant-a', lookup([], []), true);
  const noCameras = await listReportTenantCameras('tenant-a', lookup([]), true);
  assert.deepEqual(noSites.siteIds, []);
  assert.deepEqual(noCameras.siteIds, ['site-a']);
  assert.equal(noSites.keys.size + noCameras.keys.size, 0);
  await assert.rejects(listReportTenantCameras('tenant-a', lookup([camera], []), true), /Foreign/);
  await assert.rejects(listReportTenantCameras('tenant-a', lookup([], [{ id: 'site-b', tenantId: 'tenant-b' }]), true), /Foreign/);
});

test('canonical aliases, authorization and empty-site validation', async () => {
  const result = await resolveReportOwnerScope(request, lookup());
  assert.deepEqual(result.scope.cameraIds, ['resource-a']);
  assert.deepEqual(result.cameraKeys, ['resource-a', 'local-a']);
  await assert.rejects(resolveReportOwnerScope({ ...request, allowedCameraIds: [] }, lookup()), /permission/);
  await assert.rejects(resolveReportOwnerScope({ ...request, cameraIds: ['missing'] }, lookup()), /tenant\/site/);
  await assert.rejects(resolveReportOwnerScope(request, lookup([{ ...camera, tenantId: 'tenant-b' }])), /Foreign/);
  await assert.rejects(resolveReportOwnerScope(request, lookup([camera, { ...camera, id: 'local-a', cameraId: 'other' }])), /Ambiguous/);
  await assert.rejects(resolveReportOwnerScope(request, lookup([camera, { ...camera, siteId: 'site-b', id: 'other-camera' }],
    [{ id: 'site-a', tenantId: 'tenant-a' }, { id: 'site-b', tenantId: 'tenant-a' }])), /Ambiguous/);
  assert.deepEqual((await resolveReportOwnerScope({ ...request, cameraIds: [], allowedCameraIds: [] }, lookup([]))).scope.cameraIds, []);
  await assert.rejects(resolveReportOwnerScope({ ...request, cameraIds: [] }, lookup([], [])), /Site/);
});

test('aggregate owner scope retains each authorized camera/site pair and rejects foreign permissions', async () => {
  const sites = ['site-a', 'site-b'].map(id => ({ id, tenantId: 'tenant-a' }));
  const rows = [camera, { ...camera, id: 'resource-b', cameraId: 'local-b', siteId: 'site-b' }];
  const aggregate = { ...request, siteId: 'all', cameraIds: ['local-a', 'resource-b'], allowedCameraIds: ['resource-a', 'local-b'] };
  const actual = await resolveReportOwnerScope(aggregate, lookup(rows, sites));
  assert.deepEqual(actual.scope, { tenantId: 'tenant-a', siteId: 'all', cameraIds: ['resource-a', 'resource-b'], from: 100, to: 200 });
  assert.deepEqual(actual.siteCameraKeys, [
    { siteId: 'site-a', cameraKeys: ['resource-a', 'local-a'] },
    { siteId: 'site-b', cameraKeys: ['resource-b', 'local-b'] },
  ]);
  await assert.rejects(resolveReportOwnerScope({ ...aggregate, allowedCameraIds: ['resource-a'] }, lookup(rows, sites)), /permission/);
  await assert.rejects(resolveReportOwnerScope({ ...aggregate, cameraIds: ['foreign-camera'] }, lookup(rows, sites)), /tenant\/site/);
  await assert.rejects(resolveReportOwnerScope(aggregate, lookup([camera, { ...rows[1], tenantId: 'tenant-b' }], sites)), /Foreign/);
});
test('fixed-size bounded paging, repeated pages and malformed metadata fail visibly', async () => {
  const rows = Array.from({ length: 600 }, (_, i) => ({ ...camera, id: `r-${i}`, cameraId: `l-${i}`, name: 'same name' }));
  const large = { ...request, cameraIds: rows.slice(0, 500).map((row) => row.id), allowedCameraIds: rows.slice(0, 500).map((row) => row.cameraId) };
  const pages = [];
  const read = lookup(rows);
  assert.equal((await resolveReportOwnerScope(large, async (cmd, body) => {
    if (cmd === 'cameras.list') pages.push(body.query);
    return read(cmd, body);
  })).scope.cameraIds.length, 500);
  assert.deepEqual(pages.map((page) => [page.page, page.limit]), [[1, 200], [2, 200], [3, 200], [4, 200]]);
  await assert.rejects(resolveReportOwnerScope({ ...large, cameraIds: rows.slice(0, 501).map((row) => row.id), allowedCameraIds: rows.map((row) => row.id) }, lookup(rows)), /permission/);
  await assert.rejects(resolveReportOwnerScope(large, lookup(Array.from({ length: 800 }, (_, i) => ({ ...camera, id: `r-${i}`, cameraId: `l-${i}` })))), /truncated/);
  await assert.rejects(resolveReportOwnerScope(request, async (cmd, body) => cmd === 'sites.list' ? { data: [{ id: 'site-a', tenantId: 'tenant-a' }] } : { data: [], meta: { page: 99, limit: 200 } }), /pagination/);
  await assert.rejects(resolveReportOwnerScope(request, async () => { throw new Error('topology unavailable'); }), /unavailable/);
});
