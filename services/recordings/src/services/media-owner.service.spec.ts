import { BadRequestException } from '@nestjs/common';
import { RecordingsMediaOwnerService } from './media-owner.service';

describe('RecordingsMediaOwnerService', () => {
  beforeEach(() => {
    process.env.GCS_RECORDINGS_BUCKET = 'recordings-bucket';
  });

  afterEach(() => {
    delete process.env.GCS_RECORDINGS_BUCKET;
    delete process.env.GCS_ALERTS_BUCKET;
    delete process.env.RECORDING_MEDIA_UPLOAD_URL_TTL_SECONDS;
    delete process.env.RECORDING_MEDIA_INGEST_ALLOWED_BUCKETS;
  });

  it('owns canonical recording keys, TTL, and signed PUT decisions', async () => {
    const createSignedUploadUrl = jest.fn().mockResolvedValue({
      url: 'https://upload.example/recording',
      exp: 1780000900000,
    });
    const service = new RecordingsMediaOwnerService({
      createSignedUploadUrl,
    } as never);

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
      { contentType: 'video/mp4', ttlSeconds: 180 },
    );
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

  it('rejects ingest buckets outside the Recordings owner allowlist', () => {
    const service = new RecordingsMediaOwnerService({} as never);
    expect(() =>
      service.assertIngestAllowed({
        media: { bucket: 'foreign-bucket', objectKey: 'key' },
      } as never),
    ).toThrow(BadRequestException);
  });
});
