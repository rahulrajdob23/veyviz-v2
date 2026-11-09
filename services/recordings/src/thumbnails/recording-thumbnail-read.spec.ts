import { RecordingsService } from '../services/recordings.service';
describe('cached generated thumbnail metadata stays passive and exact-version bound', () => {
  const reference = { tenantId: 'tenant', cameraId: 'camera', provider: 's3' as const, bindingId: 'binding', bindingRevision: 'r1', objectKey: 'tenants/tenant/recordings/camera/recording/thumbnail.jpg', version: '17' };
  function fixture() {
    const row = { id: 'recording', tenantId: 'tenant', identityVersion: 1, cameraId: 'camera', storageProvider: 's3', storageBindingId: 'binding', thumbnailReference: reference };
    const model = { findOne: jest.fn(() => ({ lean: () => ({ exec: async () => row }) })) };
    const storage = { readStoredObjectMetadata: jest.fn(async () => ({ version: '17', immutableVersion: true, contentType: 'image/jpeg', sizeBytes: 100 })), createReadStream: jest.fn() };
    const thumbnails = { admit: jest.fn(), runNext: jest.fn() };
    const service = new RecordingsService(model as never, {} as never, storage as never, undefined, undefined, undefined, undefined, thumbnails as never);
    return { service, storage, thumbnails };
  }
  it('reads only JPEG metadata without opening original video or enqueueing work', async () => {
    const f = fixture(); expect(await f.service.getThumbnailMetadata('recording', 'tenant', ['camera'])).toMatchObject({ storedObject: reference, contentType: 'image/jpeg', sizeBytes: 100 });
    expect(f.storage.readStoredObjectMetadata).toHaveBeenCalledWith(reference); expect(f.storage.createReadStream).not.toHaveBeenCalled(); expect(f.thumbnails.admit).not.toHaveBeenCalled(); expect(f.thumbnails.runNext).not.toHaveBeenCalled();
  });
  it('denies wrong camera before metadata I/O and rejects wrong stored JPEG version', async () => {
    const f = fixture(); await expect(f.service.getThumbnailMetadata('recording', 'tenant', ['other'])).rejects.toThrow('not found');
    expect(f.storage.readStoredObjectMetadata).not.toHaveBeenCalled();
    f.storage.readStoredObjectMetadata.mockResolvedValue({ version: '18', immutableVersion: true, contentType: 'image/jpeg', sizeBytes: 100 });
    await expect(f.service.getThumbnailMetadata('recording', 'tenant', ['camera'])).rejects.toThrow('thumbnail unavailable');
  });
});
