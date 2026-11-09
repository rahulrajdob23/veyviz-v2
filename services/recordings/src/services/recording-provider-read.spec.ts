import { Readable } from 'node:stream';
import { RecordingsService } from './recordings.service';

function fixture(change: Record<string, unknown> = {}) {
  const record = { identityVersion: 1, id: 'rec-a', tenantId: 'tenant-a', cameraId: 'cam-a',
    storageProvider: 'nas', storageBindingId: 'nas-a', storageBindingRevision: 'v1', storageObjectVersion: 'inode-version',
    vaultKey: 'tenants/tenant-a/recordings/cam-a/rec-a.mp4', ...change };
  const storage = { storedObjectCapabilities: jest.fn().mockReturnValue({ read: true }),
    inspectStoredObjectAvailability: jest.fn().mockResolvedValue('available'),
    readStoredObjectMetadata: jest.fn().mockResolvedValue({ sizeBytes: 128, version: 'inode-version' }),
    openStoredObjectRead: jest.fn().mockResolvedValue({ stream: Readable.from('video') }), hasObject: jest.fn(), createReadStream: jest.fn() };
  const model = { findOne: jest.fn().mockReturnValue({ lean: () => ({ exec: async () => record }) }) };
  const service = new RecordingsService(model as never, {} as never, storage as never, { assertReadAllowed: jest.fn() } as never);
  return { service, storage };
}
describe('persisted provider read routing', () => {
  it('keeps passive metadata bound to its owner without video reads, even after a default bucket change', async () => {
    const { service, storage } = fixture();
    const data = await service.getMediaMetadata('rec-a', 'tenant-a', ['cam-a']);
    expect(data).toMatchObject({ ownerStream: true, bucket: undefined, storedObject: { provider: 'nas', bindingId: 'nas-a', bindingRevision: 'v1', version: 'inode-version' } });
    expect(storage.openStoredObjectRead).not.toHaveBeenCalled(); expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled();
    expect(storage.inspectStoredObjectAvailability).not.toHaveBeenCalled(); expect(storage.createReadStream).not.toHaveBeenCalled();
  });
  it('opens only after explicit content request with exact stored source and current camera scope', async () => {
    const { service, storage } = fixture(); const signal = new AbortController().signal;
    await service.openOwnedMedia('rec-a', 'tenant-a', ['cam-a'], 'bytes=0-63', signal);
    expect(storage.openStoredObjectRead).toHaveBeenCalledWith(expect.objectContaining({ provider: 'nas', version: 'inode-version' }),
      { expectedContentType: 'video/mp4', expectedSizeBytes: 128, rangeHeader: 'bytes=0-63', signal });
  });
  it.each([{ storageBindingRevision: undefined }, { storageObjectVersion: undefined }, { vaultKey: 'tenants/other/recordings/cam-a/a.mp4' }])('denies incomplete or foreign source binding before I/O', async change => {
    const { service, storage } = fixture(change);
    await expect(service.openOwnedMedia('rec-a', 'tenant-a', ['cam-a'])).rejects.toThrow('binding unavailable');
    expect(storage.openStoredObjectRead).not.toHaveBeenCalled(); expect(storage.storedObjectCapabilities).not.toHaveBeenCalled();
  });
  it('denies foreign camera before source metadata or bytes', async () => {
    const { service, storage } = fixture();
    await expect(service.openOwnedMedia('rec-a', 'tenant-a', ['cam-b'])).rejects.toThrow('not found');
    expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled(); expect(storage.openStoredObjectRead).not.toHaveBeenCalled();
  });
  it('pins a legacy GCS generation without changing the original bucket', async () => {
    const { service, storage } = fixture({ storageProvider: 'gcs', storageBindingId: undefined, storageBindingRevision: undefined,
      storageBucket: 'original-bucket', storageObjectVersion: '7' });
    const metadata = await service.getMediaMetadata('rec-a', 'tenant-a', ['cam-a']);
    expect(metadata).toMatchObject({ ownerStream: true, storedObject: { provider: 'gcs', bucketName: 'original-bucket', version: '7' } });
    await service.openOwnedMedia('rec-a', 'tenant-a', ['cam-a']);
    expect(storage.openStoredObjectRead).toHaveBeenCalledWith(expect.objectContaining({ bucketName: 'original-bucket', version: '7' }), expect.anything());
  });
  it('refuses a missing original bucket instead of reinterpreting legacy media through the current default', async () => {
    const { service, storage } = fixture({ storageProvider: 'gcs', storageBindingId: undefined, storageBindingRevision: undefined, storageBucket: undefined });
    await expect(service.getMediaMetadata('rec-a', 'tenant-a', ['cam-a'])).rejects.toThrow('binding unavailable');
    expect(storage.openStoredObjectRead).not.toHaveBeenCalled();
  });
  it('missing bound thumbnail never opens the video or synthesizes a still', async () => {
    const { service, storage } = fixture();
    await expect(service.getThumbnailMetadata('rec-a', 'tenant-a', ['cam-a'])).rejects.toThrow('thumbnail unavailable');
    expect(storage.openStoredObjectRead).not.toHaveBeenCalled(); expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled();
  });
});
