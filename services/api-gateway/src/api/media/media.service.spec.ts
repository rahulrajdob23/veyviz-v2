import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { of, throwError } from 'rxjs';
import { MediaService } from './media.service';

describe('MediaService', () => {
  beforeEach(() => {
    process.env.RECORDINGS_SERVICE_HOST = 'recordings-service';
    process.env.ALERTS_SERVICE_HOST = 'alerts-service';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    process.env.GCS_ALERTS_BUCKET = 'alerts-bucket';
    process.env.GCS_RECORDINGS_BUCKET = 'recordings-bucket';
  });

  afterEach(() => {
    delete process.env.RECORDINGS_SERVICE_HOST;
    delete process.env.ALERTS_SERVICE_HOST;
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.GCS_ALERTS_BUCKET;
    delete process.env.GCS_RECORDINGS_BUCKET;
    delete process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS;
    delete process.env.ALERT_MEDIA_INGEST_ALLOWED_BUCKETS;
    delete process.env.RECORDING_MEDIA_INGEST_ALLOWED_BUCKETS;
  });

  function createService() {
    const createSignedUploadUrl = jest.fn().mockResolvedValue({
      url: 'https://storage-upload.example.test/signed',
      exp: 1780000900000,
    });
    const createReadStream = jest.fn().mockResolvedValue({
      stream: Readable.from(Buffer.from('media-bytes')),
      contentType: 'image/jpeg',
      contentLength: 11,
      statusCode: 200,
      headers: {
        'accept-ranges': 'bytes',
      },
    });
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new MediaService(
      {
        createSignedUploadUrl,
        createReadStream,
      } as any,
      permissionsResolver as any,
    );
    const recordingsSend = jest.fn();
    const alertsSend = jest.fn();
    (service as any).recordingsClient = { send: recordingsSend };
    (service as any).alertsClient = { send: alertsSend };
    return {
      service,
      recordingsSend,
      alertsSend,
      createSignedUploadUrl,
      createReadStream,
      permissionsResolver,
    };
  }

  it('sends recording ingest through the internal recordings RPC envelope', async () => {
    const { service, recordingsSend } = createService();
    recordingsSend.mockReturnValue(of({ acknowledged: true }));
    const body = {
      recordingId: 'recording-1',
      camera: { id: 'full-screen-cinemas-ground-cam-03' },
      floor: { id: 'full-screen-cinemas-ground' },
      zone: { id: 'entrance' },
      time: { start: 1780000000000, end: 1780000060000 },
      media: {
        bucket: 'recordings-bucket',
        objectKey:
          'tenants/kgf-studio/recordings/full-screen-cinemas-ground-cam-03/recording-1.mp4',
      },
    };

    await expect(
      service.ingestRecording(body as any, 'kgf-studio'),
    ).resolves.toEqual({ acknowledged: true });

    expect(recordingsSend).toHaveBeenCalledWith(
      { cmd: 'recordings.ingest' },
      {
        tenantId: 'kgf-studio',
        internalToken: 'test-internal-token',
        body,
      },
    );
  });

  it('sends alert ingest through the internal alerts RPC envelope', async () => {
    const { service, alertsSend } = createService();
    alertsSend.mockReturnValue(of({ id: 'alert-1' }));
    const body = {
      alertId: 'alert-1',
      camera: { id: 'cam-03' },
      floor: { id: 'full-screen-cinemas-ground' },
      snapshot: {
        bucket: 'alerts-bucket',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
      },
    };

    await expect(
      service.ingestAlert(body as any, 'kgf-studio'),
    ).resolves.toEqual({ id: 'alert-1' });

    expect(alertsSend).toHaveBeenCalledWith(
      { cmd: 'alerts.ingest' },
      {
        tenantId: 'kgf-studio',
        internalToken: 'test-internal-token',
        body,
      },
    );
  });

  it('preserves downstream bad request errors for recording ingest', async () => {
    const { service, recordingsSend } = createService();
    recordingsSend.mockReturnValue(
      throwError(() => ({
        statusCode: 400,
        message: 'Camera "cam-03" is not registered',
      })),
    );

    await expect(
      service.ingestRecording({ cameraId: 'cam-03' } as any, 'kgf-studio'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects alert ingest when media points at an unapproved bucket', async () => {
    const { service, alertsSend } = createService();

    expect(() =>
      service.ingestAlert(
        {
          alertId: 'alert-1',
          camera: { id: 'cam-1' },
          floor: { id: 'floor-1' },
          zone: { id: 'zone-1' },
          timestamp: 1780000000000,
          type: 'crowd_threshold_exceeded',
          snapshot: {
            bucket: 'legacy-alerts-bucket',
            objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
          },
        } as any,
        'kgf-studio',
      ),
    ).toThrow(BadRequestException);
    expect(alertsSend).not.toHaveBeenCalled();
  });

  it('rejects recording ingest when media points at an unapproved bucket', async () => {
    const { service, recordingsSend } = createService();

    expect(() =>
      service.ingestRecording(
        {
          recordingId: 'recording-1',
          camera: { id: 'cam-1' },
          floor: { id: 'floor-1' },
          zone: { id: 'zone-1' },
          time: { start: 1, end: 2 },
          media: {
            bucket: 'legacy-recordings-bucket',
            objectKey: 'tenants/kgf-studio/recordings/cam-1/recording-1.mp4',
          },
        } as any,
        'kgf-studio',
      ),
    ).toThrow(BadRequestException);
    expect(recordingsSend).not.toHaveBeenCalled();
  });

  it('allows recording ingest to reference current alert-uploaded clip media', async () => {
    const { service, recordingsSend } = createService();
    recordingsSend.mockReturnValue(of({ acknowledged: true }));

    await expect(
      service.ingestRecording(
        {
          recordingId: 'recording-1',
          camera: { id: 'cam-1' },
          floor: { id: 'floor-1' },
          zone: { id: 'zone-1' },
          time: { start: 1, end: 2 },
          media: {
            bucket: 'alerts-bucket',
            objectKey: 'tenants/kgf-studio/alerts/alert-1/clip.mp4',
          },
        } as any,
        'kgf-studio',
      ),
    ).resolves.toEqual({ acknowledged: true });
    expect(recordingsSend).toHaveBeenCalled();
  });

  it('preserves downstream forbidden errors for alert ingest', async () => {
    const { service, alertsSend } = createService();
    alertsSend.mockReturnValue(
      throwError(() => ({
        statusCode: 403,
        message: 'camera access denied',
      })),
    );

    await expect(
      service.ingestAlert({ alertId: 'alert-1' } as any, 'kgf-studio'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('preserves nested downstream not found errors', async () => {
    const { service, alertsSend } = createService();
    alertsSend.mockReturnValue(
      throwError(() => ({
        error: { statusCode: 404, message: 'camera not found' },
      })),
    );

    await expect(
      service.ingestAlert({ alertId: 'alert-1' } as any, 'kgf-studio'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('maps legacy message-only media validation errors to bad requests', async () => {
    const { service, alertsSend } = createService();
    alertsSend.mockReturnValue(
      throwError(() => new Error('Agent "floor-a" is not registered')),
    );

    await expect(
      service.ingestAlert({ alertId: 'alert-1' } as any, 'kgf-studio'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('issues a tenant-scoped signed upload URL for alert snapshots', async () => {
    const { service, createSignedUploadUrl } = createService();

    await expect(
      service.createAlertMediaUploadUrl(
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
      uploadUrl: 'https://storage-upload.example.test/signed',
      method: 'PUT',
      expiresAt: 1780000900000,
      expiresInSeconds: 120,
      headers: {
        'Content-Type': 'image/png',
      },
      alertMedia: {
        bucket: 'alerts-bucket',
        objectKey:
          'tenants/kgf-studio/alerts/alert-1/snapshot-camera-frame.png',
      },
    });

    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/kgf-studio/alerts/alert-1/snapshot-camera-frame.png',
      {
        contentType: 'image/png',
        ttlSeconds: 120,
      },
    );
  });

  it('uses the configured bounded default TTL for alert recording upload URLs', async () => {
    process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS = '300';
    const { service, createSignedUploadUrl } = createService();

    await service.createAlertMediaUploadUrl(
      {
        alertId: 'alert-2',
        kind: 'alertRecording',
        contentType: 'video/mp4',
      },
      'kgf-studio',
    );

    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/kgf-studio/alerts/alert-2/clip.mp4',
      {
        contentType: 'video/mp4',
        ttlSeconds: 300,
      },
    );
  });

  it('does not duplicate the default snapshot filename stem', async () => {
    const { service, createSignedUploadUrl } = createService();

    await service.createAlertMediaUploadUrl(
      {
        alertId: 'alert-3',
        kind: 'snapshot',
        contentType: 'image/jpeg',
        fileName: 'snapshot.jpg',
      },
      'kgf-studio',
    );

    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/kgf-studio/alerts/alert-3/snapshot.jpg',
      {
        contentType: 'image/jpeg',
        ttlSeconds: 300,
      },
    );
  });

  it('uses the authenticated tenant, not caller-supplied body tenant text, for object keys', async () => {
    const { service, createSignedUploadUrl } = createService();

    await service.createAlertMediaUploadUrl(
      {
        alertId: 'shared-alert-id',
        kind: 'snapshot',
        contentType: 'image/jpeg',
        tenantId: 'pukalakkatt-builders',
      } as any,
      'kgf-studio',
    );

    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/kgf-studio/alerts/shared-alert-id/snapshot.jpg',
      {
        contentType: 'image/jpeg',
        ttlSeconds: 300,
      },
    );
  });

  it('keeps identical vendor alert IDs separated by tenant prefix', async () => {
    const { service, createSignedUploadUrl } = createService();

    await service.createAlertMediaUploadUrl(
      {
        alertId: 'shared-alert-id',
        kind: 'snapshot',
        contentType: 'image/jpeg',
      },
      'kgf-studio',
    );
    await service.createAlertMediaUploadUrl(
      {
        alertId: 'shared-alert-id',
        kind: 'snapshot',
        contentType: 'image/jpeg',
      },
      'pukalakkatt-builders',
    );

    expect(createSignedUploadUrl).toHaveBeenNthCalledWith(
      1,
      'alerts-bucket',
      'tenants/kgf-studio/alerts/shared-alert-id/snapshot.jpg',
      {
        contentType: 'image/jpeg',
        ttlSeconds: 300,
      },
    );
    expect(createSignedUploadUrl).toHaveBeenNthCalledWith(
      2,
      'alerts-bucket',
      'tenants/pukalakkatt-builders/alerts/shared-alert-id/snapshot.jpg',
      {
        contentType: 'image/jpeg',
        ttlSeconds: 300,
      },
    );
  });

  it('fails closed when the alert media bucket is not configured', async () => {
    delete process.env.GCS_ALERTS_BUCKET;
    const { service } = createService();

    await expect(
      service.createAlertMediaUploadUrl(
        {
          alertId: 'alert-1',
          kind: 'snapshot',
          contentType: 'image/jpeg',
        },
        'kgf-studio',
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('issues a tenant-scoped signed upload URL for recording clips', async () => {
    const { service, createSignedUploadUrl } = createService();

    await expect(
      service.createRecordingMediaUploadUrl(
        {
          recordingId: 'recording-1',
          camera: { id: 'cam-1' },
          contentType: 'video/mp4',
          fileName: '../clip.mp4',
          ttlSeconds: 180,
        },
        'kgf-studio',
      ),
    ).resolves.toEqual({
      bucket: 'recordings-bucket',
      objectKey: 'tenants/kgf-studio/recordings/cam-1/recording-1/clip.mp4',
      uploadUrl: 'https://storage-upload.example.test/signed',
      method: 'PUT',
      expiresAt: 1780000900000,
      expiresInSeconds: 180,
      headers: {
        'Content-Type': 'video/mp4',
      },
      recordingMedia: {
        bucket: 'recordings-bucket',
        objectKey: 'tenants/kgf-studio/recordings/cam-1/recording-1/clip.mp4',
      },
    });

    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/kgf-studio/recordings/cam-1/recording-1/clip.mp4',
      {
        contentType: 'video/mp4',
        ttlSeconds: 180,
      },
    );
  });

  it('fails closed when the recording media upload bucket is not configured', async () => {
    delete process.env.GCS_RECORDINGS_BUCKET;
    const { service } = createService();

    await expect(
      service.createRecordingMediaUploadUrl(
        {
          recordingId: 'recording-1',
          contentType: 'video/mp4',
        },
        'kgf-studio',
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('streams tenant-scoped alert preview media without issuing a signed read URL', async () => {
    const { service, alertsSend, createReadStream, permissionsResolver } =
      createService();
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'alerts-bucket',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
        contentType: 'image/jpeg',
        fileName: 'alert-1-snapshot.jpg',
      }),
    );

    const result = await (service as any).streamAlertMedia({
      alertId: 'alert-1',
      kind: 'preview',
      tenantId: 'kgf-studio',
      user: {
        sub: 'viewer-1',
        tenantId: 'kgf-studio',
        principalType: 'user',
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        raw: {},
      },
      sourceIp: '127.0.0.1',
    });

    expect(result).toMatchObject({
      contentType: 'image/jpeg',
      contentDisposition: 'inline; filename="alert-1-snapshot.jpg"',
      statusCode: 200,
    });
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'kgf-studio',
      'user',
      ['viewer-1'],
      'alerts.alerts.read',
      '127.0.0.1',
    );
    expect(alertsSend).toHaveBeenCalledWith(
      { cmd: 'alerts.media_metadata' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        id: 'alert-1',
        kind: 'snapshot',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(createReadStream).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
      { rangeHeader: undefined },
    );
    expect(JSON.stringify(result)).not.toContain('storage.googleapis.com');
  });

  it('streams alert recording clips inline through the app proxy', async () => {
    const { service, alertsSend, createReadStream, permissionsResolver } =
      createService();
    createReadStream.mockResolvedValueOnce({
      stream: Readable.from(Buffer.from('partial')),
      contentType: 'video/mp4',
      contentLength: 7,
      statusCode: 206,
      headers: {
        'accept-ranges': 'bytes',
        'content-range': 'bytes 0-6/42',
      },
    });
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'alerts-bucket',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/clip.mp4',
        contentType: 'video/mp4',
        fileName: 'alert-1-clip.mp4',
      }),
    );

    const result = await (service as any).streamAlertMedia({
      alertId: 'alert-1',
      kind: 'clip',
      tenantId: 'kgf-studio',
      rangeHeader: 'bytes=0-6',
      user: {
        sub: 'viewer-1',
        tenantId: 'kgf-studio',
        principalType: 'user',
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        raw: {},
      },
      sourceIp: '127.0.0.1',
    });

    expect(result).toMatchObject({
      contentType: 'video/mp4',
      contentDisposition: 'inline; filename="alert-1-clip.mp4"',
      statusCode: 206,
      headers: expect.objectContaining({
        'content-range': 'bytes 0-6/42',
      }),
    });
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'kgf-studio',
      'user',
      ['viewer-1'],
      'alerts.alerts.read',
      '127.0.0.1',
    );
    expect(alertsSend).toHaveBeenCalledWith(
      { cmd: 'alerts.media_metadata' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        id: 'alert-1',
        kind: 'alertRecording',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(createReadStream).toHaveBeenCalledWith(
      'alerts-bucket',
      'tenants/kgf-studio/alerts/alert-1/clip.mp4',
      { rangeHeader: 'bytes=0-6' },
    );
    expect(JSON.stringify(result)).not.toContain('storage.googleapis.com');
  });

  it('returns not found instead of 500 when private alert media storage is unreadable', async () => {
    const { service, alertsSend, createReadStream } = createService();
    createReadStream.mockRejectedValueOnce({
      code: 403,
      message:
        "Permission 'storage.objects.get' denied on resource '//storage.googleapis.com/projects/_/buckets/legacy-alerts/objects/tenants/kgf-studio/alerts/alert-1/snapshot.jpg'",
    });
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'legacy-alerts',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
        contentType: 'image/jpeg',
        fileName: 'alert-1-snapshot.jpg',
      }),
    );

    await expect(
      (service as any).streamAlertMedia({
        alertId: 'alert-1',
        kind: 'preview',
        tenantId: 'kgf-studio',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it('treats alert media in buckets outside the read allowlist as missing before GCS access', async () => {
    const { service, alertsSend, createReadStream } = createService();
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'legacy-alerts',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
        contentType: 'image/jpeg',
        fileName: 'alert-1-snapshot.jpg',
      }),
    );

    await expect(
      (service as any).streamAlertMedia({
        alertId: 'alert-1',
        kind: 'preview',
        tenantId: 'kgf-studio',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it('denies alert media when the resolved object is outside the authenticated tenant prefix', async () => {
    const { service, alertsSend, createReadStream } = createService();
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'alerts-bucket',
        objectKey: 'tenants/pukalakkatt-builders/alerts/alert-1/snapshot.jpg',
      }),
    );

    await expect(
      (service as any).streamAlertMedia({
        alertId: 'alert-1',
        kind: 'preview',
        tenantId: 'kgf-studio',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it('denies alert media when camera scope excludes the alert camera', async () => {
    const { service, alertsSend, createReadStream, permissionsResolver } =
      createService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue([
      'other-cam',
    ]);
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'alerts-bucket',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
      }),
    );

    await expect(
      (service as any).streamAlertMedia({
        alertId: 'alert-1',
        kind: 'preview',
        tenantId: 'kgf-studio',
        user: {
          sub: 'viewer-1',
          tenantId: 'kgf-studio',
          principalType: 'user',
          roles: ['viewer'],
          permissions: ['alerts.alerts.read'],
          raw: {},
        },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it('streams recording clips through the app proxy and forwards video Range requests', async () => {
    const { service, recordingsSend, createReadStream } = createService();
    createReadStream.mockResolvedValueOnce({
      stream: Readable.from(Buffer.from('partial')),
      contentType: 'video/mp4',
      contentLength: 7,
      statusCode: 206,
      headers: {
        'accept-ranges': 'bytes',
        'content-range': 'bytes 0-6/42',
      },
    });
    recordingsSend.mockReturnValue(
      of({
        id: 'recording-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'recordings-bucket',
        objectKey: 'tenants/kgf-studio/recordings/cam-1/recording-1.mp4',
        contentType: 'video/mp4',
        fileName: 'recording-1.mp4',
      }),
    );

    const result = await (service as any).streamRecordingClip({
      recordingId: 'recording-1',
      tenantId: 'kgf-studio',
      rangeHeader: 'bytes=0-6',
      user: {
        sub: 'viewer-1',
        tenantId: 'kgf-studio',
        principalType: 'user',
        roles: ['viewer'],
        permissions: ['recording.files.read'],
        raw: {},
      },
    });

    expect(result).toMatchObject({
      statusCode: 206,
      contentType: 'video/mp4',
      contentDisposition: 'inline; filename="recording-1.mp4"',
      headers: expect.objectContaining({
        'content-range': 'bytes 0-6/42',
      }),
    });
    expect(recordingsSend).toHaveBeenCalledWith(
      { cmd: 'recordings.media_metadata' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        id: 'recording-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(createReadStream).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/kgf-studio/recordings/cam-1/recording-1.mp4',
      { rangeHeader: 'bytes=0-6' },
    );
  });

  it('treats recording media in buckets outside the read allowlist as missing before GCS access', async () => {
    const { service, recordingsSend, createReadStream } = createService();
    recordingsSend.mockReturnValue(
      of({
        id: 'recording-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'legacy-recordings',
        objectKey: 'tenants/kgf-studio/recordings/cam-1/recording-1.mp4',
        contentType: 'video/mp4',
        fileName: 'recording-1.mp4',
      }),
    );

    await expect(
      (service as any).streamRecordingClip({
        recordingId: 'recording-1',
        tenantId: 'kgf-studio',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createReadStream).not.toHaveBeenCalled();
  });
});
