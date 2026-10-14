import { BadRequestException } from '@nestjs/common';
import { RecordingsMediaOwnerService } from './media-owner.service';
import { of } from 'rxjs';

describe('RecordingsMediaOwnerService', () => {
  beforeEach(() => {
    process.env.GCS_RECORDINGS_BUCKET = 'recordings-bucket';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterEach(() => {
    delete process.env.GCS_RECORDINGS_BUCKET;
    delete process.env.GCS_ALERTS_BUCKET;
    delete process.env.RECORDING_MEDIA_UPLOAD_URL_TTL_SECONDS;
    delete process.env.RECORDING_MEDIA_INGEST_ALLOWED_BUCKETS;
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('owns canonical recording keys, TTL, and signed PUT decisions', async () => {
    const reserveUpload = jest.fn().mockResolvedValue(undefined);
    const createSignedUploadUrl = jest.fn().mockImplementation(async (_bucket, _key, options) => ({
      url: 'https://upload.example/recording', exp: options.expiresAt,
    }));
    const service = new RecordingsMediaOwnerService({
      createSignedUploadUrl,
    } as never, { send: jest.fn(({ cmd }) => of(cmd === 'cameras.list'
      ? { data: [{ tenantId: 'kgf-studio', id: 'kgf-studio-ground-cam-02', cameraId: 'local-02', siteId: 'site-a' }], meta: { page: 1, limit: 2 } }
      : { data: [{ tenantId: 'kgf-studio', id: 'site-a' }] })) } as never, { reserveUpload } as never);

    await expect(
      service.createUploadUrl(
        {
          recordingId: 'recording-1',
          camera: { id: 'kgf-studio-ground-cam-02' },
          floor: { id: 'ground' },
          contentType: 'video/mp4',
          ttlSeconds: 180,
        },
        'kgf-studio',
      ),
    ).resolves.toMatchObject({
      bucket: 'recordings-bucket',
      objectKey: 'tenants/kgf-studio/recordings/kgf-studio-ground-cam-02/recording-1/clip.mp4',
      method: 'PUT',
      expiresInSeconds: 180,
    });
    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/kgf-studio/recordings/kgf-studio-ground-cam-02/recording-1/clip.mp4',
      { contentType: 'video/mp4', expiresAt: expect.any(Number) },
    );
    const expiresAt = createSignedUploadUrl.mock.calls[0][2].expiresAt;
    expect(reserveUpload).toHaveBeenCalledWith('kgf-studio', 'site-a', expiresAt);
    expect(reserveUpload.mock.invocationCallOrder[0]).toBeLessThan(createSignedUploadUrl.mock.invocationCallOrder[0]);
  });

  it('rejects short camera ids instead of constructing a resource identity', async () => {
    const service = new RecordingsMediaOwnerService({} as never);
    await expect(
      service.createUploadUrl(
        {
          recordingId: 'recording-1',
          camera: { id: 'cam-02' },
          contentType: 'video/mp4',
        },
        'kgf-studio',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not sign after reservation refusal and retains the reservation after signing failure', async () => {
    const reserveUpload = jest.fn().mockRejectedValueOnce(new Error('site closed'));
    const createSignedUploadUrl = jest.fn().mockRejectedValue(new Error('signer unavailable'));
    const topology = { send: jest.fn(({ cmd }) => of(cmd === 'cameras.list'
      ? { data: [{ tenantId: 'tenant-a', id: 'resource-a', cameraId: 'local-a', siteId: 'site-a' }], meta: { page: 1, limit: 2 } }
      : { data: [{ tenantId: 'tenant-a', id: 'site-a' }] })) };
    const service = new RecordingsMediaOwnerService({ createSignedUploadUrl } as never, topology as never, { reserveUpload } as never);
    const input = { recordingId: 'recording-a', camera: { id: 'resource-a' }, contentType: 'video/mp4' as const };
    await expect(service.createUploadUrl(input, 'tenant-a')).rejects.toThrow('site closed');
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
    reserveUpload.mockResolvedValueOnce(undefined);
    await expect(service.createUploadUrl(input, 'tenant-a')).rejects.toThrow('signer unavailable');
    expect(reserveUpload).toHaveBeenCalledTimes(2);
    expect(createSignedUploadUrl.mock.calls[0][2].expiresAt).toBe(reserveUpload.mock.calls[1][2]);
  });

  it('rejects ingest buckets outside the Recordings owner allowlist', () => {
    const service = new RecordingsMediaOwnerService({} as never);
    expect(() =>
      service.assertIngestAllowed({
        media: { bucket: 'foreign-bucket', objectKey: 'key' },
      } as never),
    ).toThrow(BadRequestException);
  });
});
