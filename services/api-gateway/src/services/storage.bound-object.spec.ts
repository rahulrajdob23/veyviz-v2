import { Readable } from 'node:stream';
import type { Storage } from '@google-cloud/storage';
import { StoredObjectClient } from '@veyviz/data-authority/dist/storage/stored-object-client';
import { StorageService, MediaRangeNotSatisfiableException } from './storage.service';

describe('Gateway persisted private object routing', () => {
  const reference = { provider: 'gcs' as const, bindingId: 'gcs-old', bindingRevision: 'r1', tenantId: 'tenant-a', cameraId: 'cam-a', objectKey: 'tenants/tenant-a/recordings/cam-a/rec-a/clip.mp4', version: '17' };
  const binding = { provider: 'gcs', id: 'gcs-old', revision: 'r1', tenantId: 'tenant-a', cameraIds: ['cam-a'], bucketName: 'historical-private-bucket' };
  function fixture() {
    const stream = Readable.from([Buffer.from('fixture')]);
    const file = jest.fn(() => ({ getMetadata: jest.fn().mockResolvedValue([{ size: '7', contentType: 'video/mp4', generation: '17' }]), createReadStream: jest.fn(() => stream) }));
    const bucket = jest.fn(() => ({ file }));
    const objects = new StoredObjectClient(() => ({ bucket }) as unknown as Storage, JSON.stringify([binding]));
    const service = Object.assign(Object.create(StorageService.prototype), { objects }) as StorageService;
    return { service, bucket, file, stream };
  }
  it('uses the saved binding and generation with private 206 headers', async () => {
    const { service, bucket, file, stream } = fixture();
    const result = await service.openStoredObjectRead(reference, { expectedContentType: 'video/mp4', expectedSizeBytes: 7, rangeHeader: 'bytes=2-4' });
    expect(result).toMatchObject({ statusCode: 206, contentLength: 3, headers: { 'accept-ranges': 'bytes', 'content-range': 'bytes 2-4/7' } });
    expect(bucket).toHaveBeenCalledWith('historical-private-bucket');
    expect(file).toHaveBeenLastCalledWith(reference.objectKey, { generation: '17' });
    stream.destroy();
  });
  it('rejects missing bindings, mismatched tenant and unsafe ranges before opening bytes', async () => {
    const { service, file } = fixture();
    await expect(service.openStoredObjectRead({ ...reference, bindingRevision: 'missing' }, {})).rejects.toMatchObject({ code: 'STORAGE_BINDING_UNAVAILABLE' });
    await expect(service.openStoredObjectRead({ ...reference, tenantId: 'tenant-b' }, {})).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
    expect(file).not.toHaveBeenCalled();
    await expect(service.openStoredObjectRead(reference, { rangeHeader: 'bytes=7-' })).rejects.toBeInstanceOf(MediaRangeNotSatisfiableException);
  });
  it('does not open owner filesystem media from an unmounted Gateway', async () => {
    const objects = new StoredObjectClient(() => null, JSON.stringify([{ ...binding, provider: 'nas', bucketName: undefined, rootPath: '/mnt/owner-nas', volumeId: 'nas-volume' }]));
    const service = Object.assign(Object.create(StorageService.prototype), { objects }) as StorageService;
    await expect(service.openStoredObjectRead({ ...reference, provider: 'nas' }, {})).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  });
});
