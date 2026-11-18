import { Readable } from 'node:stream';
import type { StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import { encodeAlertThumbnail } from './alert-thumbnail';
import { StorageService } from './storage.service';

jest.mock('./alert-thumbnail', () => ({
  ...jest.requireActual('./alert-thumbnail'),
  encodeAlertThumbnail: jest.fn(),
}));

const object = {
  owner: 'alerts',
  provider: 'gcs',
  tenantId: 'tenant-a',
  cameraId: 'camera-a',
  bucketName: 'fixture',
  objectKey: 'tenants/tenant-a/alerts/event/grant-id/snapshot.png',
  version: '123',
} satisfies StoredRecordingObject;
const type = 'image/png';
const size = 2048;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const waitForWarm = () => new Promise<void>(resolve => setImmediate(resolve));

describe('private alert snapshot thumbnails', () => {
  let service: StorageService;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(encodeAlertThumbnail).mockResolvedValue(jpeg);
    service = new StorageService();
  });
  afterEach(() => service.onModuleDestroy());

  function storage() {
    const stream = Readable.from([Buffer.alloc(size)]);
    const open = jest.spyOn(service, 'openStoredObjectRead').mockResolvedValue({
      stream, statusCode: 200, contentType: type, contentLength: size, headers: { 'accept-ranges': 'bytes' },
    });
    const metadata = jest.spyOn(service, 'readStoredObjectMetadata').mockResolvedValue({
      version: object.version, sizeBytes: size, contentType: type, immutableVersion: true,
    });
    return { open, metadata, stream };
  }

  it('returns the original immediately for a cold list row and encodes the exact source generation once', async () => {
    const { open, metadata, stream } = storage();
    await expect(service.getAlertSnapshotThumbnail(object, type, size)).resolves.toBeUndefined();
    await waitForWarm();
    await expect(service.getAlertSnapshotThumbnail(object, type, size)).resolves.toBe(jpeg.toString('base64'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(object, {
      expectedContentType: type, expectedSizeBytes: size, signal: expect.any(AbortSignal),
    });
    expect(encodeAlertThumbnail).toHaveBeenCalledWith(stream, 'png_pipe');
    expect(metadata).toHaveBeenCalledWith({ ...object, version: undefined });
  });

  it('falls back for a replaced generation or missing source', async () => {
    const { metadata } = storage();
    service.prewarmAlertSnapshotThumbnail(object, type, size);
    await waitForWarm();
    metadata.mockRejectedValueOnce(new Error('Storage unavailable'));
    await expect(service.getAlertSnapshotThumbnail(object, type, size)).resolves.toBeUndefined();
    metadata.mockResolvedValueOnce({ version: '124', sizeBytes: size, contentType: type, immutableVersion: true });
    await expect(service.getAlertSnapshotThumbnail(object, type, size)).resolves.toBeUndefined();
    expect(metadata).toHaveBeenCalledTimes(2);
  });

  it('falls back for non-beneficial encodes and prevents a quiesced tenant job from caching results', async () => {
    const { open, metadata } = storage();
    jest.mocked(encodeAlertThumbnail).mockResolvedValueOnce(Buffer.alloc(size));
    service.prewarmAlertSnapshotThumbnail(object, type, size);
    await waitForWarm();
    expect(metadata).not.toHaveBeenCalled();
    service.prewarmAlertSnapshotThumbnail(object, type, size);
    const signal = open.mock.calls[1][1].signal;
    service.evictTenantSnapshotThumbnails(object.tenantId);
    expect(signal?.aborted).toBe(true);
    await waitForWarm();
    expect(encodeAlertThumbnail).toHaveBeenCalledTimes(1);
  });
});
