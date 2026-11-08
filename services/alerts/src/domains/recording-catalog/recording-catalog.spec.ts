import { Types } from 'mongoose';
import { AlertsRecordingCatalogService, alertCatalogItem } from './recording-catalog.service';
import { CatalogSourceRequestSchema, CatalogAlertEventsRequestSchema, CatalogAlertReadRequestSchema } from '@veyviz/contracts/dist/recording-catalog';

const authority = { principalId: 'viewer', recordingCameraIds: ['recording-only'], alertCameraIds: ['alert-only'], exportCameraIds: [], deleteCameraIds: [] };
function model(rows: unknown[] = [], total = rows.length) {
  const queries: unknown[] = [];
  const query = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(rows) };
  return { queries, query, find: jest.fn((filter: unknown) => { queries.push(filter); return query; }), countDocuments: jest.fn((filter: unknown) => { queries.push(filter); return { maxTimeMS: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(total) }; }) };
}
describe('Alerts catalog owner authorization and metadata-only browse', () => {
  it('filters tenant, alert-authorized cameras, lineage and epoch-zero before paging/counting', async () => {
    const db = model();
    const service = new AlertsRecordingCatalogService(db as never);
    await service.clips(CatalogSourceRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: { from: 0, to: 0, floorId: 'floor' }, after: null, take: 3 }));
    const base = db.queries[1] as Record<string, unknown>;
    expect(base).toMatchObject({ tenantId: 'tenant-a', cameraId: { $in: ['alert-only'] }, floorId: 'floor', ts: { $gte: 0, $lte: 0 } });
    expect(db.queries[0]).toEqual({ $and: [base, {}] });
    expect(db.query.limit).toHaveBeenCalledWith(3);
  });
  it('never counts or queries Alert rows using Recording-only camera permission', async () => {
    const db = model([], 999);
    const service = new AlertsRecordingCatalogService(db as never);
    const page = await service.clips(CatalogSourceRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: { cameraId: 'recording-only' }, after: null, take: 3 }));
    expect(page).toEqual({ data: [], total: 0 });
    expect(db.find).not.toHaveBeenCalled();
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
  it('exact clip lookup applies tenant and current Alert camera scope plus retained-media predicate', async () => {
    const query = { lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(null) };
    const db = { findOne: jest.fn().mockReturnValue(query) };
    const service = new AlertsRecordingCatalogService(db as never);
    expect(await service.read(CatalogAlertReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, sourceId: 'outside-loaded-page' }))).toEqual({ item: null });
    expect(db.findOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', cameraId: { $in: ['alert-only'] },
      $and: [ { $or: [{ id: 'outside-loaded-page' }] }, expect.objectContaining({ $or: expect.arrayContaining([{ alertRecordingUrl: { $type: 'string', $ne: '' } }]) }) ] }));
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
