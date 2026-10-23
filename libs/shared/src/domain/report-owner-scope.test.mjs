import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { resolveReportOwnerScope } = require('../../dist/domain/report-owner-scope.js');
const request = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['local-a'], allowedCameraIds: ['resource-a'], from: 100, to: 200 };
const camera = { tenantId: 'tenant-a', siteId: 'site-a', id: 'resource-a', cameraId: 'local-a' };
const lookup = (rows = [camera], sites = [{ id: 'site-a', tenantId: 'tenant-a' }]) => async (cmd, body) => cmd === 'sites.list' ? { data: sites } :
  { data: rows.slice((body.query.page - 1) * 200, body.query.page * 200), meta: { page: body.query.page, limit: 200 } };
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
