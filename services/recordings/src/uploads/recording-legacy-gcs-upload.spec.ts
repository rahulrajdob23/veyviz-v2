import { StorageService } from '../services/storage.service';

const project = process.env.GCS_PROJECT_ID, bindings = process.env.RECORDINGS_STORAGE_BINDINGS_JSON;
beforeEach(() => { process.env.GCS_PROJECT_ID = 'upload-source-test'; delete process.env.RECORDINGS_STORAGE_BINDINGS_JSON; });
afterAll(() => {
  if (project === undefined) delete process.env.GCS_PROJECT_ID; else process.env.GCS_PROJECT_ID = project;
  if (bindings === undefined) delete process.env.RECORDINGS_STORAGE_BINDINGS_JSON; else process.env.RECORDINGS_STORAGE_BINDINGS_JSON = bindings;
});
function fixture() {
  const getSignedUrl = jest.fn().mockResolvedValue(['https://upload.example/clip']);
  const file = jest.fn().mockReturnValue({ getSignedUrl }), bucket = jest.fn().mockReturnValue({ file });
  const service = new StorageService();
  Object.defineProperty(service, 'storageClient', { value: { bucket }, writable: true });
  const reference = { tenantId: 'tenant', cameraId: 'camera', bucketName: 'original-owned-bucket', objectKey: 'tenants/tenant/recordings/camera/recording/grant/clip.mp4' };
  return { service, reference, getSignedUrl, bucket, file };
}
it('keeps old Content-Type-only GCS clients while signing native create-only and original bucket identity', async () => {
  const { service, reference, getSignedUrl, bucket, file } = fixture(), expiresAt = Date.now() + 60_000;
  await expect(service.createLegacyStoredObjectUpload(reference, { expectedContentType: 'video/mp4', expiresAt })).resolves.toEqual({
    url: 'https://upload.example/clip', method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, exp: expiresAt,
  });
  expect(bucket).toHaveBeenCalledWith('original-owned-bucket'); expect(file).toHaveBeenCalledWith(reference.objectKey);
  expect(getSignedUrl).toHaveBeenCalledWith({ version: 'v4', action: 'write', expires: expiresAt, contentType: 'video/mp4', queryParams: { ifGenerationMatch: '0' } });
});
it('refuses expired/overlong grants, existing versions and non-video writes before native signing', async () => {
  const { service, reference, getSignedUrl } = fixture();
  for (const input of [{ expectedContentType: 'video/mp4', expiresAt: Date.now() - 1 },
    { expectedContentType: 'video/mp4', expiresAt: Date.now() + 910000 }, { expectedContentType: 'image/jpeg', expiresAt: Date.now() + 60000 }]) {
    await expect(service.createLegacyStoredObjectUpload(reference, input)).rejects.toHaveProperty('code', 'STORAGE_CAPABILITY_UNSUPPORTED');
  }
  await expect(service.createLegacyStoredObjectUpload({ ...reference, version: '7' }, { expectedContentType: 'video/mp4', expiresAt: Date.now() + 60000 })).rejects.toHaveProperty('code', 'STORAGE_CAPABILITY_UNSUPPORTED');
  expect(getSignedUrl).not.toHaveBeenCalled();
});
