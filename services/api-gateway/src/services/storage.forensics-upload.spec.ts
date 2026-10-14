import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ForensicsEvidenceUploadGrant } from '@veyviz/contracts';
import { StorageService } from './storage.service';

describe('private Forensics GCS writes', () => {
  const grant = { tenantId: 'tenant-a', bucket: 'private-evidence', objectKey: 'tenants/tenant-a/forensics/uploads/search/task/result/frame.jpg',
    retentionDays: 30,
    expiresAt: Date.now() + 300000,
    request: { contentType: 'image/jpeg', md5: 'AAAAAAAAAAAAAAAAAAAAAA==', byteLength: 42 } } as ForensicsEvidenceUploadGrant;
  function setup() {
    const service = Object.create(StorageService.prototype) as StorageService;
    const file = { getSignedUrl: jest.fn(async () => ['https://upload.example/synthetic']),
      download: jest.fn(async () => [Buffer.from('ffd8ffe0000000000000000000000000', 'hex')]),
      getMetadata: jest.fn(async () => [{ size: '42', contentType: 'image/jpeg', md5Hash: grant.request.md5, generation: '1',
        timeCreated: '2026-10-15T00:05:00.000Z', temporaryHold: true as boolean | null | undefined, eventBasedHold: true as boolean | null | undefined }]) };
    const bucket = { getMetadata: jest.fn(async () => [{ lifecycle: { rule: [{ action: { type: 'Delete' },
      condition: { age: 30, matchesPrefix: ['tenants/tenant-a/forensics/uploads/'] } }] } }]), file: jest.fn(() => file) };
    Object.defineProperty(service, 'storage', { value: { bucket: jest.fn(() => bucket) } });
    return { service, file, bucket };
  }
  it('signs bytes, MIME, checksum, exact expiry and no-overwrite header', async () => {
    const { service, file } = setup();
    const result = await service.createForensicsEvidenceUploadUrl(grant);
    expect(file.getSignedUrl).toHaveBeenCalledWith({ version: 'v4', action: 'write', expires: grant.expiresAt,
      contentType: 'image/jpeg', contentMd5: grant.request.md5,
      extensionHeaders: { 'Content-Length': '42', 'x-goog-if-generation-match': '0' } });
    expect(result.headers['Content-Length']).toBe('42');
    expect(result.headers['Content-MD5']).toBe(grant.request.md5);
    expect(result.headers['x-goog-if-generation-match']).toBe('0');
    await expect(service.createForensicsEvidenceUploadUrl({ ...grant, expiresAt: 1 })).rejects.toThrow(ConflictException);
  });
  it('reads provider metadata and refuses incomplete upload without leaking provider details', async () => {
    const { service, file } = setup();
    await expect(service.inspectForensicsEvidenceObject(grant)).resolves.toEqual({ byteLength: 42,
      contentType: 'image/jpeg', md5: grant.request.md5, generation: '1', timeCreated: '2026-10-15T00:05:00.000Z',
      temporaryHold: true, eventBasedHold: true });
    file.getMetadata.mockRejectedValueOnce({ code: 404, message: 'private object details' });
    await expect(service.inspectForensicsEvidenceObject(grant)).rejects.toThrow(NotFoundException);
  });
  it.each([null, undefined, false])('preserves provider hold semantics for %s without inferring a released hold', async (hold) => {
    const { service, file } = setup();
    file.getMetadata.mockResolvedValueOnce([{ size: '42', contentType: 'image/jpeg', md5Hash: grant.request.md5,
      generation: '1', timeCreated: '2026-10-15T00:05:00.000Z', temporaryHold: hold, eventBasedHold: hold }]);
    const metadata = await service.inspectForensicsEvidenceObject(grant);
    expect(metadata.temporaryHold).toBe(hold ?? undefined);
    expect(metadata.eventBasedHold).toBe(hold ?? undefined);
  });
  it('refuses NEARLINE-only lifecycle and wrong duration or foreign tenant prefix before any signer call', async () => {
    const { service, file, bucket } = setup();
    for (const rule of [
      { action: { type: 'SetStorageClass' }, condition: { age: 30, matchesPrefix: ['tenants/tenant-a/forensics/uploads/'] } },
      { action: { type: 'Delete' }, condition: { age: 31, matchesPrefix: ['tenants/tenant-a/forensics/uploads/'] } },
      { action: { type: 'Delete' }, condition: { age: 30, matchesPrefix: ['tenants/tenant-b/forensics/uploads/'] } },
    ]) {
      bucket.getMetadata.mockResolvedValueOnce([{ lifecycle: { rule: [rule] } }]);
      await expect(service.createForensicsEvidenceUploadUrl(grant)).rejects.toThrow('does not enforce');
    }
    expect(file.getSignedUrl).not.toHaveBeenCalled();
  });
  it('refuses content with a declared image MIME type and incompatible bytes', async () => {
    const { service, file } = setup();
    file.download.mockResolvedValueOnce([Buffer.from('<html>invalid</html>')]);
    await expect(service.inspectForensicsEvidenceObject(grant)).rejects.toThrow('bytes do not match');
  });
});
