import { BadRequestException } from '@nestjs/common';
import { AlertsMediaOwnerService } from './media-owner.service';

describe('AlertsMediaOwnerService', () => {
  beforeEach(() => {
    process.env.GCS_ALERTS_BUCKET = 'alerts-bucket';
    process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS = '300';
  });

  afterEach(() => {
    delete process.env.GCS_ALERTS_BUCKET;
    delete process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS;
    delete process.env.ALERT_MEDIA_INGEST_ALLOWED_BUCKETS;
  });

  it('owns the alert bucket, object key, TTL, and signed PUT decision', async () => {
    const createSignedUploadUrl = jest.fn().mockResolvedValue({
      url: 'https://upload.example/alert',
      exp: 1780000900000,
    });
    const service = new AlertsMediaOwnerService({
      createSignedUploadUrl,
    } as never);

    await expect(
      service.createUploadUrl(
        {
          alertId: 'alert-1',
          kind: 'snapshot',
          contentType: 'image/png',
          fileName: '../camera frame.png',
          ttlSeconds: 120,
        },
        'kgf-studio',
      ),
    ).resolves.toEqual({
      bucket: 'alerts-bucket',
      objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot-camera-frame.png',
      uploadUrl: 'https://upload.example/alert',
      method: 'PUT',
      expiresAt: 1780000900000,
      expiresInSeconds: 120,
      headers: { 'Content-Type': 'image/png' },
      alertMedia: {
        bucket: 'alerts-bucket',
        objectKey:
          'tenants/kgf-studio/alerts/alert-1/snapshot-camera-frame.png',
      },
    });
    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/kgf-studio/alerts/alert-1/snapshot-camera-frame.png',
      { contentType: 'image/png', ttlSeconds: 120 },
    );
  });

  it('rejects ingest buckets outside the Alerts owner allowlist', () => {
    const service = new AlertsMediaOwnerService({} as never);
    expect(() =>
      service.assertIngestAllowed({
        snapshot: { bucket: 'foreign-bucket', objectKey: 'key' },
      } as never),
    ).toThrow(BadRequestException);
  });
});
