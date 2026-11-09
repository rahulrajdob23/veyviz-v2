import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RecordingCatalogQuerySchema, CatalogRequestSchema, RecordingCatalogItemSchema, CatalogEventsRequestSchema, uniqueCatalogOccurrences, catalogOccurrenceIdentity, CatalogCoverageQuerySchema, CatalogReadRequestSchema, CatalogWindowEventsQuerySchema, CatalogWindowEventsRequestSchema } = require('../dist/recording-catalog.js');
const authority = { principalId: 'viewer', recordingCameraIds: ['camera-a'], alertCameraIds: [], exportCameraIds: [], deleteCameraIds: [] };

test('catalog preserves epoch zero and rejects inverted time or unsupported classification', () => {
  assert.equal(RecordingCatalogQuerySchema.parse({ from: '0', to: '0' }).from, 0);
  assert.equal(RecordingCatalogQuerySchema.safeParse({ from: 20, to: 10 }).success, false);
  assert.equal(RecordingCatalogQuerySchema.safeParse({ kind: 'continuous' }).success, false);
  assert.equal(RecordingCatalogQuerySchema.safeParse({ severity: 'critical' }).success, false);
  assert.equal(RecordingCatalogQuerySchema.safeParse({ limit: 101 }).success, false);
});
test('internal owner requests require distinct explicit camera authorities', () => {
  const payload = { tenantId: 'tenant', internalToken: 'private-token', authority, query: {} };
  assert.deepEqual(CatalogRequestSchema.parse(payload).authority.alertCameraIds, []);
  assert.equal(CatalogRequestSchema.safeParse({ ...payload, authority: { ...authority, alertCameraIds: undefined } }).success, false);
  assert.equal(CatalogRequestSchema.safeParse({ ...payload, allowedCameraIds: ['other'] }).success, false);
  assert.equal(CatalogEventsRequestSchema.safeParse({ ...payload, owner: 'recordings', sourceId: 'file', query: {}, principalId: 'forged' }).success, false);
});
test('public projection rejects private object coordinates and direct media URLs', () => {
  const base = { id: 'alerts:event', sourceOwner: 'alerts', sourceId: 'event', cameraId: 'camera', cameraName: null,
    siteId: null, floorId: null, zoneId: null, sortAt: 0, capture: null, kind: 'event_clip', availability: 'unknown', objectIdentity: 'unknown',
    media: { owner: 'alerts', sourceId: 'event', thumbnail: false, playback: true }, actions: { export: true, delete: false },
    occurrence: null, events: { authorized: true, count: null, deferred: true } };
  assert.equal(RecordingCatalogItemSchema.safeParse(base).success, true);
  assert.equal(RecordingCatalogItemSchema.safeParse({ ...base, storageBucket: 'private' }).success, false);
  assert.equal(RecordingCatalogItemSchema.safeParse({ ...base, media: { ...base.media, url: 'https://storage.example/private' } }).success, false);
});
test('the same occurrence on continuous marker and retained clip counts once, incident remains separate', () => {
  const event = { eventId: 'occurrence', cameraId: 'camera', incidentId: 'incident' };
  const another = { ...event, eventId: 'another-occurrence' };
  assert.equal(uniqueCatalogOccurrences([event, { ...event }, another]).length, 2);
  assert.notEqual(catalogOccurrenceIdentity({ cameraId: 'a:b', eventId: 'c' }), catalogOccurrenceIdentity({ cameraId: 'a', eventId: 'b:c' }));
});
test('coverage requires an explicit bounded UTC window and deep links carry no list filters', () => {
  assert.deepEqual(CatalogCoverageQuerySchema.parse({ from: '0', to: '0' }), { from: 0, to: 0 });
  for (const query of [{}, { from: 20, to: 10 }, { from: 0, to: 32 * 86_400_000 }, { from: 0, to: 1, cursor: 'page' }]) {
    assert.equal(CatalogCoverageQuerySchema.safeParse(query).success, false);
  }
  const request = { tenantId: 'tenant', internalToken: 'test', authority, owner: 'recordings', sourceId: 'deep-link-file' };
  assert.equal(CatalogReadRequestSchema.safeParse(request).success, true);
  assert.equal(CatalogReadRequestSchema.safeParse({ ...request, query: { page: 1 } }).success, false);
});
test('independent camera-window events require no invented source and retain strict epoch-zero bounds', () => {
  assert.deepEqual(CatalogWindowEventsQuerySchema.parse({ cameraId: 'canonical-camera', from: '0', to: '0' }), { cameraId: 'canonical-camera', from: 0, to: 0, limit: 100 });
  for (const query of [{ from: 0, to: 1 }, { cameraId: 'camera', from: 2, to: 1 },
    { cameraId: 'camera', from: 0, to: 32 * 86_400_000 }, { cameraId: 'camera', from: 0, to: 1, limit: 101 },
    { cameraId: 'camera', from: 0, to: 1, sourceId: 'invented' }, { cameraId: 'camera', from: 0, to: 1, cameraIds: ['forged'] },
    { cameraId: 'camera', from: Number.MAX_SAFE_INTEGER, to: Number.MAX_SAFE_INTEGER }]) {
    assert.equal(CatalogWindowEventsQuerySchema.safeParse(query).success, false);
  }
  assert.equal(CatalogWindowEventsRequestSchema.safeParse({ tenantId: 'tenant', internalToken: 'test', authority, query: { cameraId: 'camera', from: 0, to: 1 } }).success, true);
});
