import { StorageService } from '../services/storage.service';

describe('Alerts legacy GCS upload compatibility', () => {
  function fixture() {
    const getSignedUrl = jest.fn(async (_options: unknown) => ['https://synthetic-signer.invalid/create-only']);
    const file = jest.fn(() => ({ getSignedUrl })), bucket = jest.fn(() => ({ file }));
    const object = { bucketName: 'original-alert-bucket', objectKey: 'tenants/tenant-a/alerts/alert-a/grant-a/snapshot.jpg' };
    const service = Object.assign(Object.create(StorageService.prototype), { objects: { resolve: jest.fn(() => ({ adapter: { capabilities: { verifiedUpload: true } }, object })) } }) as StorageService;
    Object.defineProperty(service, 'storage', { get: () => ({ bucket }) });
    const reference = { ...object, owner: 'alerts' as const, provider: 'gcs' as const, tenantId: 'tenant-a', cameraId: 'camera-a' };
    return { service, reference, getSignedUrl, bucket, file };
  }

  it('signs the retained original bucket with the provider generation-zero create-only precondition', async () => {
    const { service, reference, getSignedUrl, bucket, file } = fixture(), expiresAt = Date.now() + 120000;
    await expect(service.createLegacyStoredObjectUpload(reference, { expectedContentType: 'image/jpeg', expiresAt })).resolves.toEqual({
      url: 'https://synthetic-signer.invalid/create-only', method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, exp: expiresAt,
    });
    expect(bucket).toHaveBeenCalledWith('original-alert-bucket');
    expect(file).toHaveBeenCalledWith(reference.objectKey);
    expect(getSignedUrl).toHaveBeenCalledWith({ version: 'v4', action: 'write', expires: expiresAt, contentType: 'image/jpeg', queryParams: { ifGenerationMatch: '0' } });
  });

  it('never treats a configured S3 provider binding as a legacy GCS signing target', async () => {
    const { service, reference, getSignedUrl } = fixture();
    await expect(service.createLegacyStoredObjectUpload({ ...reference, provider: 's3', bindingId: 'archive', bindingRevision: 'r1' },
      { expectedContentType: 'image/jpeg', expiresAt: Date.now() + 120000 })).rejects.toThrow();
    expect(getSignedUrl).not.toHaveBeenCalled();
  });
});
