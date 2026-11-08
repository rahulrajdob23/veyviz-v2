import { RecordingCatalogService } from './recording-catalog.service';
import { CatalogRequestSchema, CatalogEventsRequestSchema } from '@veyviz/contracts/dist/recording-catalog';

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
});
