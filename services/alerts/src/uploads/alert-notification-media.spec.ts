import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { AlertMediaUploadGrantService } from './alert-media-upload-grant.service';

function fixture(kind: 'snapshot' | 'alertRecording' = 'snapshot', contentType = 'image/jpeg', bytes = Buffer.from([255, 216, 255, 0])) {
  const object = { owner: 'alerts', provider: 's3', tenantId: 'tenant-a', cameraId: 'camera-a', bindingId: 'original', bindingRevision: 'r1', objectKey: 'tenants/tenant-a/alerts/alert-a/grant-a/media' };
  const reference = { ...object, version: 'native-version' };
  const row = { id: 'alert-a', tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a', [kind + 'StoredObject']: reference,
    [kind + 'UploadGrantId']: 'grant-a', [kind + 'ContentType']: contentType, [kind + 'SizeBytes']: bytes.length };
  const grant = { id: 'grant-a', tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a', alertId: 'alert-a', kind, purpose: `alert-${kind}`, object,
    consumedAt: new Date(), status: 'consumed', objectVersion: 'native-version', sizeBytes: bytes.length, contentType, md5Base64: createHash('md5').update(bytes).digest('base64') };
  const alerts = { findOne: jest.fn(() => ({ lean: () => ({ exec: async () => row }) })) }, grants = { findOne: jest.fn(() => ({ lean: () => ({ exec: async () => grant }) })) };
  const stream = Readable.from([bytes]), storage = { openStoredObjectRead: jest.fn(async (_ref: unknown, _options: unknown) => ({ stream, statusCode: 200, contentType, contentLength: bytes.length })) };
  const workspace = { generation: jest.fn(async () => 0) };
  const service = new AlertMediaUploadGrantService(grants as never, alerts as never, storage as never, workspace as never);
  jest.spyOn(service, 'currentScope').mockResolvedValue({ cameraId: 'camera-a', siteId: 'site-a' });
  const read = (maxBytes = 1024) => service.readNotificationMedia({ tenantId: 'tenant-a', alertId: 'alert-a', cameraId: 'camera-a', kind, maxBytes });
  return { service, row, grant, storage, workspace, stream, read, reference };
}

describe('Alerts owner private notification bytes', () => {
  it.each([
    ['snapshot', 'image/jpeg', Buffer.from([255, 216, 255, 0])],
    ['snapshot', 'image/png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
    ['snapshot', 'image/webp', Buffer.from('RIFFxxxxWEBP')],
    ['alertRecording', 'video/mp4', Buffer.from([0, 0, 0, 12, 102, 116, 121, 112, 109, 112, 52, 50])],
  ] as const)('reads bound %s %s bytes from the original native version', async (kind, contentType, bytes) => {
    const f = fixture(kind, contentType, bytes);
    await expect(f.read()).resolves.toMatchObject({ content: bytes, contentType });
    expect(f.storage.openStoredObjectRead).toHaveBeenCalledWith(f.reference, expect.objectContaining({ expectedContentType: contentType, expectedSizeBytes: bytes.length, signal: expect.any(AbortSignal) }));
  });

  it('denies foreign purpose/version references before opening a provider stream', async () => {
    const f = fixture(); f.grant.purpose = 'forensics-evidence';
    await expect(f.read()).rejects.toThrow('binding unavailable');
    expect(f.storage.openStoredObjectRead).not.toHaveBeenCalled();
  });

  it('enforces the provider attachment cap without fetching an oversized object', async () => {
    const f = fixture();
    await expect(f.read(3)).resolves.toBeUndefined();
    expect(f.storage.openStoredObjectRead).not.toHaveBeenCalled();
  });

  it('honors the actual workspace quiesce fence before private media read', async () => {
    const f = fixture(); f.workspace.generation.mockRejectedValueOnce(new Error('workspace quiescing'));
    await expect(f.read()).rejects.toThrow('quiescing');
    expect(f.storage.openStoredObjectRead).not.toHaveBeenCalled();
  });

  it('destroys a provider stream that delivers more than its reserved native size', async () => {
    const f = fixture(); const stream = Readable.from([Buffer.from([255, 216, 255, 0, 1])]);
    f.storage.openStoredObjectRead.mockResolvedValueOnce({ stream, statusCode: 200, contentType: 'image/jpeg', contentLength: 4 });
    await expect(f.read()).rejects.toThrow('exceeds bound');
    expect(stream.destroyed).toBe(true);
  });

  it('keeps legacy GCS URL handling separate without inventing a provider reference', async () => {
    const f = fixture(); Reflect.deleteProperty(f.row, 'snapshotStoredObject');
    await expect(f.read()).resolves.toBeNull();
    expect(f.storage.openStoredObjectRead).not.toHaveBeenCalled();
  });
  it('rejects actual streamed bytes that differ from the consumed native checksum', async () => {
    const f = fixture(); f.grant.md5Base64 = 'AAAAAAAAAAAAAAAAAAAAAA==';
    await expect(f.read()).rejects.toThrow('checksum differs');
  });
});
