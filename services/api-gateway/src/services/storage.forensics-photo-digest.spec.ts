import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { StorageService } from './storage.service';

const bytes = Buffer.from('ffd8ff0001020304', 'hex');
const bindingHash = 'sha256:' + 'a'.repeat(64);
const reference = { provider: 'gcs' as const, owner: 'forensics' as const, tenantId: 'tenant-a', cameraId: 'camera-a',
  objectKey: 'tenants/tenant-a/forensics/uploads/subjects/subject-a/photo', bindingId: 'storage-1', bindingRevision: 'r1', version: '123' };
const binding = { tenantId: 'tenant-a', cameraId: 'camera-a', objectKey: reference.objectKey,
  storageBindingId: 'storage-1', storageBindingRevision: 'r1', bindingHash, uploadExpiresAt: Date.now() + 60_000 };
const receipt = { nativeWriteSettled: true, protocol: 'gcs-resumable-v1', bindingHash, sessionHash: 'sha256:' + 'b'.repeat(64),
  sizeBytes: bytes.length, contentType: 'image/jpeg', md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', version: '123',
  timeCreated: '2026-11-10T00:00:00.000Z' };
const opened = (value = bytes) => ({ stream: Readable.from([value]), statusCode: 200 as const,
  contentType: 'image/jpeg', contentLength: value.length, headers: {} });

it('hashes private generation-pinned bytes and rechecks the same version', async () => {
  const service = Object.create(StorageService.prototype) as StorageService;
  const read = jest.spyOn(service, 'openStoredObjectRead').mockImplementation(async () => opened());
  const result = await service.verifyForensicsPhotoSubjectDigest(reference, receipt, binding);
  expect(result).toEqual({ version: '123', sha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex') });
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls.every(([object]) => object.version === '123' && object.tenantId === 'tenant-a')).toBe(true);
});

it('fails closed on scope/version mismatch, short bytes or failed version recheck', async () => {
  const service = Object.create(StorageService.prototype) as StorageService;
  const read = jest.spyOn(service, 'openStoredObjectRead').mockImplementation(async () => opened());
  await expect(service.verifyForensicsPhotoSubjectDigest({ ...reference, tenantId: 'tenant-b' }, receipt, binding)).rejects.toThrow();
  await expect(service.verifyForensicsPhotoSubjectDigest({ ...reference, version: '124' }, receipt, binding)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  read.mockImplementationOnce(async () => opened(bytes.subarray(0, 4)));
  await expect(service.verifyForensicsPhotoSubjectDigest(reference, receipt, binding)).rejects.toThrow();
  read.mockImplementationOnce(async () => opened()).mockRejectedValueOnce(new Error('version changed'));
  await expect(service.verifyForensicsPhotoSubjectDigest(reference, receipt, binding)).rejects.toThrow();
});
