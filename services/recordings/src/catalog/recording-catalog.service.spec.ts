import { RecordingCatalogService } from './recording-catalog.service';
import { CatalogRequestSchema, CatalogEventsRequestSchema } from '@veyviz/contracts/dist/recording-catalog';
import { CatalogReadRequestSchema, CatalogCoverageRequestSchema } from '@veyviz/contracts/dist/recording-catalog';
import { Types } from 'mongoose';

const authority = { principalId: 'viewer', recordingCameraIds: [], alertCameraIds: [], exportCameraIds: [], deleteCameraIds: [] };
describe('Recordings composition source ownership', () => {
  it('does not query either source or restricted totals when neither scope is authorized', async () => {
    const recordings = { find: jest.fn(), countDocuments: jest.fn() };
    const alerts = { clips: jest.fn(), read: jest.fn(), events: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.list(CatalogRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: {} }));
    expect(result).toMatchObject({ data: [], meta: { total: null, ownerTotals: { recordings: 0, alerts: 0 }, occurrenceCount: 0, hasNextPage: false } });
    expect(recordings.find).not.toHaveBeenCalled(); expect(recordings.countDocuments).not.toHaveBeenCalled(); expect(alerts.clips).not.toHaveBeenCalled();
  });
  it('does not use Alert permission to look up a Recording or leak missing-source details', async () => {
    const recordings = { findOne: jest.fn() };
    const alerts = { read: jest.fn(), events: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    await expect(service.events(CatalogEventsRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, alertCameraIds: ['camera'] }, owner: 'recordings', sourceId: 'id', query: {} }))).rejects.toThrow('Catalog source not found');
    expect(recordings.findOne).not.toHaveBeenCalled(); expect(alerts.events).not.toHaveBeenCalled();
  });
  it('rejects an owner response carrying another camera before composing data or counts', async () => {
    const alerts = { clips: jest.fn().mockResolvedValue({ data: [{ key: { owner: 'alerts', at: 1, tie: '000000000000000000000001' },
      item: { sourceOwner: 'alerts', sortAt: 1, cameraId: 'restricted-camera' } }], total: 99 }) };
    const service = new RecordingCatalogService({} as never, alerts as never);
    await expect(service.list(CatalogRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test',
      authority: { ...authority, alertCameraIds: ['allowed-camera'] }, query: {} }))).rejects.toThrow('out-of-scope');
  });
  it('reads an exact Recording outside loaded pages with tenant and Recording-only camera authority', async () => {
    const row = { tenantId: 'tenant-a', identityVersion: 1, _id: new Types.ObjectId('000000000000000000000001'), id: 'deep-link-file', cameraId: 'camera-a', tStart: 0, tEnd: 20, vaultKey: 'private-key' };
    const query = { select: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(row) };
    const recordings = { findOne: jest.fn().mockReturnValue(query) };
    const alerts = { read: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.read(CatalogReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['camera-a'] }, owner: 'recordings', sourceId: 'deep-link-file' }));
    expect(result.item).toMatchObject({ sourceOwner: 'recordings', sourceId: 'deep-link-file', capture: { from: 0, to: 20 }, actions: { export: false, delete: false } });
    expect(recordings.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', identityVersion: 1, cameraId: { $in: ['camera-a'] }, $or: [{ id: 'deep-link-file' }] });
    expect(alerts.read).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('private-key');
  });
  it('does not look up Alert deep links using Recording permission, or accept a wrong-camera owner response', async () => {
    const alerts = { read: jest.fn() };
    const service = new RecordingCatalogService({} as never, alerts as never);
    await expect(service.read(CatalogReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['camera-a'] }, owner: 'alerts', sourceId: 'event' }))).rejects.toThrow('not found');
    expect(alerts.read).not.toHaveBeenCalled();
    alerts.read.mockResolvedValue({ item: { sourceOwner: 'alerts', cameraId: 'restricted', occurrence: {} } });
    await expect(service.read(CatalogReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, alertCameraIds: ['allowed'] }, owner: 'alerts', sourceId: 'event' }))).rejects.toThrow('invalid source');
  });
  it('scopes bounded coverage traversal before metadata selection and retains unknown Alert clip bounds', async () => {
    const query = { select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([{ cameraId: 'camera-a', tStart: 0, tEnd: 100 }]) };
    const recordings = { find: jest.fn().mockReturnValue(query) };
    const alerts = { clips: jest.fn().mockResolvedValue({ data: [], total: 2 }) };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.coverage(CatalogCoverageRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['camera-a'], alertCameraIds: ['camera-a'] }, query: { from: 0, to: 40, cameraId: 'camera-a', floorId: 'floor-a' } }));
    expect(recordings.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', identityVersion: 1, cameraId: { $in: ['camera-a'] }, floorId: 'floor-a', tStart: { $lte: 40 }, tEnd: { $gte: 0 } });
    expect(query.select).toHaveBeenCalledWith({ cameraId: 1, tStart: 1, tEnd: 1 });
    expect(query.limit).toHaveBeenCalledWith(5001);
    expect(result).toMatchObject({ data: [{ cameraId: 'camera-a', from: 0, to: 40 }], meta: { complete: true, dataThrough: 40, intervalBasis: 'recording_capture_metadata_not_verified_media', sources: { alerts: { captureBounds: 'unknown', occurrenceWindowCount: 2 } } } });
  });
  it('returns no restricted coverage counts or traversal when the requested camera is unauthorized', async () => {
    const recordings = { find: jest.fn() };
    const alerts = { clips: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.coverage(CatalogCoverageRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['other'], alertCameraIds: ['other'] }, query: { from: 0, to: 40, cameraId: 'restricted' } }));
    expect(recordings.find).not.toHaveBeenCalled(); expect(alerts.clips).not.toHaveBeenCalled();
    expect(result).toMatchObject({ data: [], meta: { dataThrough: null, sources: { recordings: { authorized: false }, alerts: { authorized: false, occurrenceWindowCount: null } } } });
  });
});
