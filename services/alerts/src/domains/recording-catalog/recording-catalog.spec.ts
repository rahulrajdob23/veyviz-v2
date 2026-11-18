import { Types } from 'mongoose';
import { AlertsRecordingCatalogService, alertCatalogItem } from './recording-catalog.service';
import { CatalogSourceRequestSchema, CatalogAlertEventsRequestSchema, CatalogAlertReadRequestSchema, CatalogSourcePageSchema } from '@veyviz/contracts/dist/recording-catalog';
import { ALERT_CLIP_CANDIDATE_INDEX, ALERT_CLIP_CANDIDATE_KEYS, alertRecordingClipFilter } from '../../models/alert.model';

const authority = { principalId: 'viewer', recordingCameraIds: ['recording-only'], alertCameraIds: ['alert-only'], exportCameraIds: [], deleteCameraIds: [] };
function model(rows: unknown[] = [], total = rows.length) {
  const queries: unknown[] = [];
  const query = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), maxTimeMS: jest.fn().mockReturnThis(), hint: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(rows) };
  const indexes = jest.fn().mockResolvedValue([]);
  const count = { maxTimeMS: jest.fn().mockReturnThis(), hint: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(total) };
  const listIndexes = jest.fn(() => ({ toArray: indexes }));
  return { queries, query, indexes, listIndexes, collection: { name: 'alerts' }, db: { db: { runCursorCommand: listIndexes } }, count,
    find: jest.fn((filter: unknown) => { queries.push(filter); return query; }),
    countDocuments: jest.fn((filter: unknown) => { queries.push(filter); return count; }) };
}
describe('Alerts catalog owner authorization and metadata-only browse', () => {
  it('filters tenant, alert-authorized cameras, lineage and epoch-zero before paging/counting', async () => {
    const db = model();
    const service = new AlertsRecordingCatalogService(db as never);
    await service.clips(CatalogSourceRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: { from: 0, to: 0, floorId: 'floor' }, after: null, take: 3 }));
    const base = db.queries[1] as Record<string, unknown>;
    expect(base).toMatchObject({ tenantId: 'tenant-a', cameraId: { $in: ['alert-only'] }, floorId: 'floor', ts: { $gte: 0, $lte: 0 } });
    expect(base.$and).toEqual([alertRecordingClipFilter(false)]);
    expect(db.queries[0]).toEqual({ $and: [base, {}] });
    expect(db.query.limit).toHaveBeenCalledWith(3);
    expect(db.query.maxTimeMS).toHaveBeenCalledWith(5000);
    expect(db.count.maxTimeMS).toHaveBeenCalledWith(5000);
  });
  it('hints only the exact ready index and keeps old-media filtering intact during index creation', async () => {
    const db = model(), service = new AlertsRecordingCatalogService(db as never);
    const input = CatalogSourceRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: {}, after: null, take: 3 });
    const exact = { name: ALERT_CLIP_CANDIDATE_INDEX, key: ALERT_CLIP_CANDIDATE_KEYS, partialFilterExpression: alertRecordingClipFilter(false) };
    await service.clips(input);
    db.indexes.mockResolvedValueOnce([{ ...exact, partialFilterExpression: { alertRecordingStoredObject: { $type: 'object' } } }]);
    await service.clips(input);
    db.indexes.mockResolvedValueOnce([{ spec: exact, buildUUID: 'building' }]);
    await service.clips(input);
    expect(db.query.hint).not.toHaveBeenCalled();
    expect(db.count.hint).not.toHaveBeenCalled();
    db.indexes.mockResolvedValueOnce([exact]);
    await service.clips(input);
    expect(db.query.hint).toHaveBeenCalledWith(ALERT_CLIP_CANDIDATE_INDEX);
    expect(db.count.hint).toHaveBeenCalledWith(ALERT_CLIP_CANDIDATE_INDEX);
    expect(db.listIndexes).toHaveBeenCalledWith({ listIndexes: 'alerts', includeBuildUUIDs: true, maxTimeMS: 1000 });
  });
  it('never counts or queries Alert rows using Recording-only camera permission', async () => {
    const db = model([], 999);
    const service = new AlertsRecordingCatalogService(db as never);
    const page = await service.clips(CatalogSourceRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: { cameraId: 'recording-only' }, after: null, take: 3 }));
    expect(page).toEqual({ data: [], total: 0 });
    expect(db.find).not.toHaveBeenCalled();
    expect(db.listIndexes).not.toHaveBeenCalled();
    const events = await service.events(CatalogAlertEventsRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, cameraId: 'recording-only', from: 0, to: 10, after: null, take: 3 }));
    expect(events).toEqual({ data: [], total: 0 });
    expect(db.countDocuments).not.toHaveBeenCalled();
  });
  it('separates occurrence and incident identity, leaves clip interval/version unknown and strips provider coordinates', () => {
    const item = alertCatalogItem({ _id: new Types.ObjectId('000000000000000000000001'), id: 'event', incidentId: 'incident', tenantId: 'tenant', cameraId: 'camera', ts: 0,
      type: 'vendor_unknown', severity: 'high', alertRecordingBucket: 'private', alertRecordingObjectKey: 'secret/file.mp4', snapshotBucket: 'private', snapshotObjectKey: 'still.jpg', payload: { summary: 'actual summary' } } as never, true);
    expect(item.capture).toBeNull();
    expect(item.occurrence).toMatchObject({ eventId: 'event', incidentId: 'incident', occurredAt: 0, typeKey: 'vendor_unknown', severitySource: 'original_event' });
    expect(item.objectIdentity).toBe('unknown');
    expect(item.actions.delete).toBe(false);
    expect(JSON.stringify(item)).not.toContain('secret/file.mp4');
    expect(JSON.stringify(item)).not.toContain('private');
  });
  it('retains immutable bound Alert clips and mixed legacy references without disclosing storage metadata', async () => {
    const reference = { owner: 'alerts', provider: 's3', bindingId: 'archive', bindingRevision: 'r1', tenantId: 'tenant-a', cameraId: 'alert-only', objectKey: 'tenants/tenant-a/alerts/event-a/grant/clip.mp4', version: 'version-private' };
    const row = { _id: new Types.ObjectId('000000000000000000000001'), id: 'event-a', tenantId: 'tenant-a', cameraId: 'alert-only', ts: 1, type: 'intrusion', severity: 'high',
      alertRecordingStoredObject: reference, alertRecordingContentType: 'video/mp4', alertRecordingSizeBytes: 123 };
    const db = model([row]);
    const service = new AlertsRecordingCatalogService(db as never);
    const result = await service.clips(CatalogSourceRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: {}, after: null, take: 3 }));
    expect(db.queries[1]).toMatchObject({ tenantId: 'tenant-a', cameraId: { $in: ['alert-only'] }, $or: expect.arrayContaining([
      { alertRecordingStoredObject: { $type: 'object' } },
      { alertRecordingBucket: { $type: 'string', $ne: '' }, 'payload.alertRecordingObjectKey': { $type: 'string', $ne: '' } },
      { 'payload.alertRecordingBucket': { $type: 'string', $ne: '' }, alertRecordingObjectKey: { $type: 'string', $ne: '' } },
    ]) });
    expect(result.data[0].item).toMatchObject({ sourceOwner: 'alerts', sourceId: 'event-a', capture: null, availability: 'unknown', media: { playback: true }, actions: { delete: false } });
    expect(JSON.stringify(result)).not.toContain('version-private');
    expect(JSON.stringify(result)).not.toContain(reference.objectKey);
    for (const media of [
      { alertRecordingBucket: 'private', payload: { alertRecordingObjectKey: 'private/key' } },
      { alertRecordingObjectKey: 'private/key', payload: { alertRecordingBucket: 'private' } },
    ]) expect(alertCatalogItem({ ...row, ...media, alertRecordingStoredObject: undefined } as never, true).media.playback).toBe(true);
    for (const changed of [{ tenantId: 'other-tenant' }, { cameraId: 'other-camera' }, { owner: 'recordings' }, { objectKey: 'tenants/other-tenant/alerts/event-a/clip.mp4' }]) {
      expect(alertCatalogItem({ ...row, alertRecordingBucket: 'private', alertRecordingObjectKey: 'private/key', alertRecordingStoredObject: { ...reference, ...changed } } as never, true).media.playback).toBe(false);
    }
  });
  it('exact clip lookup applies tenant and current Alert camera scope plus retained-media predicate', async () => {
    const query = { maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(null) };
    const db = { findOne: jest.fn().mockReturnValue(query) };
    const service = new AlertsRecordingCatalogService(db as never);
    expect(await service.read(CatalogAlertReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, sourceId: 'outside-loaded-page' }))).toEqual({ item: null });
    expect(db.findOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', cameraId: { $in: ['alert-only'] },
      $and: [ { $or: [{ id: 'outside-loaded-page' }] }, expect.objectContaining({ $or: expect.arrayContaining([
        { alertRecordingUrl: { $type: 'string', $ne: '' } }, { alertRecordingStoredObject: { $type: 'object' } },
      ]) }) ] }));
  });
  it('projects opted-in normalized frame evidence only for the bound, retained clip', async () => {
    const frame = { atUtc: 1000, box: { x: 0.2, y: 0.1, width: 0.3, height: 0.4 }, label: 'Person', clipOffsetMs: 250 };
    const reference = { owner: 'alerts', provider: 'gcs', bucketName: 'private', tenantId: 'tenant-a', cameraId: 'alert-only',
      objectKey: 'tenants/tenant-a/alerts/event-a/private-grant/clip.mp4', version: 'private-object-version' };
    const row = { _id: new Types.ObjectId('000000000000000000000001'), id: 'event-a', tenantId: 'tenant-a', cameraId: 'alert-only',
      ts: 1000, type: 'intrusion', severity: 'high', alertRecordingStoredObject: reference, alertRecordingUploadGrantId: 'private-grant',
      alertRecordingContentType: 'video/mp4', alertRecordingSizeBytes: 123, recordingFrameEvidence: { grantId: 'private-grant', objectVersion: reference.version, frame },
      payload: { recordingFrame: frame, bbox: [0.2, 0.1, 0.3, 0.4] } };
    const db = model([row]);
    const service = new AlertsRecordingCatalogService(db as never);
    const request = { tenantId: 'tenant-a', internalToken: 'test', authority, after: null, take: 3 };
    const legacy = await service.clips(CatalogSourceRequestSchema.parse({ ...request, query: {} }));
    expect(legacy.data[0].item.occurrence?.recordingFrame).toBeUndefined();
    expect(db.query.select).not.toHaveBeenCalled();
    const result = CatalogSourcePageSchema.parse(await service.clips(CatalogSourceRequestSchema.parse({ ...request, query: { includeFidelity: true } })));
    expect(db.query.select).toHaveBeenCalledWith('+recordingFrameEvidence');
    expect(result.data[0].item.occurrence?.recordingFrame).toEqual(frame);
    const eventPage = await service.events(CatalogAlertEventsRequestSchema.parse({
      ...request, cameraId: 'alert-only', from: 0, to: 2000, includeFidelity: true,
    }));
    expect(eventPage.data[0].occurrence.recordingFrame).toEqual(frame);
    const lookup = { maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(row) };
    const read = new AlertsRecordingCatalogService({ findOne: jest.fn().mockReturnValue(lookup) } as never);
    expect((await read.read(CatalogAlertReadRequestSchema.parse({ tenantId: request.tenantId, internalToken: request.internalToken, authority, sourceId: 'event-a', includeFidelity: true }))).item?.occurrence?.recordingFrame).toEqual(frame);
    expect(lookup.select).toHaveBeenCalledWith('+recordingFrameEvidence');
    expect(alertCatalogItem(row as never, false, true).occurrence?.recordingFrame).toBeUndefined();
    expect(JSON.stringify(result)).not.toMatch(/private-grant|private-object-version|storage|recordingFrameEvidence/);
    for (const changed of [
      { recordingFrameEvidence: undefined },
      { ts: 2000 },
      { alertRecordingUploadGrantId: 'old-grant' },
      { alertRecordingStoredObject: { ...reference, version: 'new-object-version' } },
      { recordingFrameEvidence: { ...row.recordingFrameEvidence, frame: { ...frame, box: { ...frame.box, width: 0.9 } } } },
    ]) {
      expect(alertCatalogItem({ ...row, ...changed } as never, true, true).occurrence?.recordingFrame).toBeUndefined();
    }
  });
  it('queries the authorized camera UTC event window before bounded paging and scoped counts', async () => {
    const db = model();
    const service = new AlertsRecordingCatalogService(db as never);
    expect(await service.events(CatalogAlertEventsRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, cameraId: 'alert-only', from: 0, to: 0, after: null, take: 3 }))).toEqual({ data: [], total: 0 });
    const base = { tenantId: 'tenant-a', cameraId: 'alert-only', ts: { $gte: 0, $lte: 0 } };
    expect(db.find).toHaveBeenCalledWith({ $and: [base, {}] });
    expect(db.countDocuments).toHaveBeenCalledWith(base);
    expect(db.query.sort).toHaveBeenCalledWith({ ts: -1, _id: 1 });
    expect(db.query.limit).toHaveBeenCalledWith(3);
    expect(db.query.maxTimeMS).toHaveBeenCalledWith(5000);
  });
});
