import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { of, throwError, TimeoutError } from 'rxjs';
import { MediaService } from './media.service';
import { RecordingIngestSchema } from '../../dto/media.dto';

describe('MediaService', () => {
  it('preserves optional recording site for owner camera/site validation', () => {
    const input = { recordingId: 'synthetic-recording', camera: { id: 'resource-a' },
      site: { id: 'site-a' }, floor: { id: 'floor-a' }, zone: { id: 'zone-a' },
      time: { start: 100, end: 200 }, media: { bucket: 'bucket', objectKey: 'tenants/tenant-a/clip.mp4' } };
    expect(RecordingIngestSchema.parse(input).site).toEqual({ id: 'site-a' });
    expect(RecordingIngestSchema.safeParse({ ...input, site: { id: '' } }).success).toBe(false);
    expect(RecordingIngestSchema.parse({ ...input, site: undefined }).site).toBeUndefined();
  });
  const authenticatedViewer = {
    sub: 'viewer-1',
    tenantId: 'kgf-studio',
    principalType: 'user' as const,
    roles: ['viewer'],
    permissions: ['alerts.alerts.read'],
    raw: {},
  };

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
      resolvePermissions: jest.fn().mockResolvedValue(['alerts.ingest.write']),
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
    const lprSend = jest.fn();
    (service as any).recordingsClient = { send: recordingsSend };
    (service as any).alertsClient = { send: alertsSend };
    (service as any).lprClient = { send: lprSend };
    return {
      service,
      recordingsSend,
      alertsSend,
      lprSend,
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

  it('authorizes the owner-resolved camera with current IAM before forwarding its server binding',async()=>{
    const {service,alertsSend,permissionsResolver}=createService(),body={alertId:'alert-1',type:'intrusion',timestamp:1,camera:{id:'short'},floor:{id:'floor'},zone:{id:'zone'},snapshot:{bucket:'alerts-bucket',objectKey:'tenant/file'}};
    const preflight={version:1,tenantId:'kgf-studio',inputHash:'a'.repeat(64),canonicalRegistryId:'floor-camera',resolutionIdentityHash:'b'.repeat(64)};
    const user={sub:'client-a',tenantId:'kgf-studio',principalType:'client' as const,authnMethod:'service-client-mtls' as const,roles:[],permissions:['alerts.ingest.write'],raw:{}};
    alertsSend.mockReturnValueOnce(of(preflight)).mockReturnValueOnce(of({id:'alert-1'}));
    await expect(service.ingestAlert(body,'kgf-studio',{user,sourceIp:'192.0.2.2'})).resolves.toEqual({id:'alert-1'});
    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith('kgf-studio','client','client-a',{cameraId:'floor-camera',sourceIp:'192.0.2.2'});
    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();expect(alertsSend).toHaveBeenNthCalledWith(1,{cmd:'alerts.ingest.camera.preflight.v1'},expect.objectContaining({tenantId:'kgf-studio',body}));
    expect(alertsSend).toHaveBeenNthCalledWith(2,{cmd:'alerts.ingest'},expect.objectContaining({tenantId:'kgf-studio',body,cameraAdmission:{...preflight,principalType:'client',principalId:'client-a'}}));
    alertsSend.mockClear();await expect(service.ingestAlert({...body,snapshot:{...body.snapshot,publicUrl:'data:image/jpeg;base64,AA=='}},'kgf-studio',{user})).rejects.toThrow('alert_ingest_inline_media_unavailable');expect(alertsSend).not.toHaveBeenCalled();
    await expect(service.ingestAlert({...body,metadata:{snapshotUrl:'data:image/jpeg;base64,AA=='}},'kgf-studio',{user})).rejects.toThrow('alert_ingest_inline_media_unavailable');expect(alertsSend).not.toHaveBeenCalled();
    alertsSend.mockClear().mockReturnValueOnce(of(preflight));permissionsResolver.resolvePermissions.mockResolvedValueOnce([]);
    await expect(service.ingestAlert(body,'kgf-studio',{user})).rejects.toThrow('alert_ingest_forbidden');expect(alertsSend).toHaveBeenCalledTimes(1);
    alertsSend.mockClear().mockReturnValueOnce(of({...preflight,tenantId:'foreign'}));await expect(service.ingestAlert(body,'kgf-studio',{user})).rejects.toThrow('alert_ingest_forbidden');expect(alertsSend).toHaveBeenCalledTimes(1);
    alertsSend.mockClear().mockReturnValueOnce(throwError(()=>new Error('private target detail')));await expect(service.ingestAlert(body,'kgf-studio',{user})).rejects.toThrow('alert_ingest_forbidden');expect(alertsSend).toHaveBeenCalledTimes(1);
    alertsSend.mockClear().mockReturnValueOnce(of(preflight)).mockReturnValueOnce(throwError(()=>new Error('private changed binding detail')));await expect(service.ingestAlert(body,'kgf-studio',{user})).rejects.toThrow('alert_ingest_forbidden');expect(alertsSend).toHaveBeenCalledTimes(2);

    const reset = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
    for (const error of [reset, new TimeoutError()]) {
      const freshSend = jest.fn().mockReturnValueOnce(of(preflight)).mockReturnValueOnce(of({ id: 'alert-1' }));
      const close = jest.fn();
      const factory = jest.spyOn(service as any, 'createAlertsClient').mockReturnValue({ send: freshSend, close });
      try {
        alertsSend.mockClear().mockReturnValueOnce(throwError(() => error));
        await expect(service.ingestAlert(body, 'kgf-studio', { user })).resolves.toEqual({ id: 'alert-1' });
        expect(alertsSend.mock.calls.map(([pattern]) => pattern)).toEqual([{ cmd: 'alerts.ingest.camera.preflight.v1' }]);
        expect(freshSend.mock.calls.map(([pattern]) => pattern)).toEqual([
          { cmd: 'alerts.ingest.camera.preflight.v1' }, { cmd: 'alerts.ingest' },
        ]);
        expect(factory).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledTimes(1);
      } finally {
        factory.mockRestore();
      }
    }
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

  it('delegates alert ingest bucket policy to the Alerts owner', async () => {
    const { service, alertsSend } = createService();
    alertsSend.mockReturnValue(
      throwError(() => ({
        statusCode: 400,
        message:
          'alert media bucket is not in the configured media bucket allowlist',
      })),
    );

    await expect(
      service.ingestAlert(
        {
          alertId: 'alert-1',
          camera: { id: 'full-screen-cinemas-ground-cam-1' },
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
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(alertsSend).toHaveBeenCalledTimes(1);
  });

  it('delegates recording ingest bucket policy to the Recordings owner', async () => {
    const { service, recordingsSend } = createService();
    recordingsSend.mockReturnValue(
      throwError(() => ({
        statusCode: 400,
        message:
          'recording media bucket is not in the configured media bucket allowlist',
      })),
    );

    await expect(
      service.ingestRecording(
        {
          recordingId: 'recording-1',
          camera: { id: 'full-screen-cinemas-ground-cam-1' },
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
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(recordingsSend).toHaveBeenCalledTimes(1);
  });

  it('allows recording ingest to reference current alert-uploaded clip media', async () => {
    const { service, recordingsSend } = createService();
    recordingsSend.mockReturnValue(of({ acknowledged: true }));

    await expect(
      service.ingestRecording(
        {
          recordingId: 'recording-1',
          camera: { id: 'full-screen-cinemas-ground-cam-1' },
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

  it('delegates alert upload decisions to the Alerts owner', async () => {
    const { service, alertsSend, createSignedUploadUrl } = createService();
    const decision = {
      bucket: 'alerts-bucket',
      objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.png',
      uploadUrl: 'https://storage-upload.example.test/signed',
      method: 'PUT',
      expiresAt: 1780000900000,
      expiresInSeconds: 120,
      headers: { 'Content-Type': 'image/png' },
      alertMedia: {
        bucket: 'alerts-bucket',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.png',
      },
    };
    alertsSend.mockReturnValue(of(decision));
    const body = {
      alertId: 'alert-1',
      kind: 'snapshot' as const,
      contentType: 'image/png' as const,
      fileName: '../camera frame.png',
      ttlSeconds: 120,
    };

    await expect(
      service.createAlertMediaUploadUrl(body, 'kgf-studio'),
    ).resolves.toEqual(decision);

    expect(alertsSend).toHaveBeenCalledWith(
      { cmd: 'alerts.media_upload_url' },
      {
        tenantId: 'kgf-studio',
        internalToken: 'test-internal-token',
        body,
      },
    );
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('delegates recording upload decisions to the Recordings owner', async () => {
    const { service, recordingsSend, createSignedUploadUrl } = createService();
    const decision = {
      bucket: 'recordings-bucket',
      objectKey: 'tenants/kgf-studio/recordings/recording-1/clip.mp4',
      uploadUrl: 'https://storage-upload.example.test/signed',
      method: 'PUT',
      expiresAt: 1780000900000,
      expiresInSeconds: 180,
      headers: { 'Content-Type': 'video/mp4' },
      recordingMedia: {
        bucket: 'recordings-bucket',
        objectKey: 'tenants/kgf-studio/recordings/recording-1/clip.mp4',
      },
    };
    recordingsSend.mockReturnValue(of(decision));
    const body = {
      recordingId: 'recording-1',
      camera: { id: 'rpi-studio:cam-front' },
      contentType: 'video/mp4' as const,
      ttlSeconds: 180,
    };

    await expect(
      service.createRecordingMediaUploadUrl(body, 'kgf-studio'),
    ).resolves.toEqual(decision);

    expect(recordingsSend).toHaveBeenCalledWith(
      { cmd: 'recordings.media_upload_url' },
      {
        tenantId: 'kgf-studio',
        internalToken: 'test-internal-token',
        body,
      },
    );
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('returns the Recordings owner short-camera validation as a clear bad request', async () => {
    const { service, recordingsSend } = createService();
    const message =
      'floor.id is required when recording upload uses a short camera.id';
    recordingsSend.mockReturnValue(
      throwError(() => ({
        status: 'error',
        message: JSON.stringify({ statusCode: 400, message }),
      })),
    );

    await expect(
      service.createRecordingMediaUploadUrl(
        {
          recordingId: 'recording-1',
          contentType: 'video/mp4',
          camera: { id: 'cam-01' },
        },
        'pukalakkatt-builders',
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ message }),
    });
  });

  it.each([
    ['preview', 'snapshot'],
    ['thumbnail', 'thumbnail'],
  ] as const)('streams tenant-scoped alert %s without issuing a signed read URL', async (kind, ownerKind) => {
    const { service, alertsSend, createReadStream, permissionsResolver } =
      createService();
    const fileName = `alert-1-${ownerKind}.jpg`;
    const objectKey = `tenants/kgf-studio/alerts/alert-1/${ownerKind}.jpg`;
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'alerts-bucket',
        objectKey,
        contentType: 'image/jpeg',
        fileName,
      }),
    );

    const result = await (service as any).streamAlertMedia({
      alertId: 'alert-1',
      kind,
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
      contentDisposition: `inline; filename="${fileName}"`,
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
        kind: ownerKind,
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(createReadStream).toHaveBeenCalledWith(
      'alerts-bucket',
      objectKey,
      { rangeHeader: undefined },
    );
    expect(JSON.stringify(result)).not.toContain('storage.googleapis.com');
  });

  it('streams the verified owner thumbnail only after tenant and camera checks', async () => {
    const { service, alertsSend, createReadStream } = createService();
    const jpeg = Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]);
    const request = { alertId: 'alert-1', kind: 'thumbnail', tenantId: 'kgf-studio', user: authenticatedViewer } as const;
    const storedObject = {
      owner: 'alerts',
      tenantId: 'kgf-studio',
      cameraId: 'cam-1',
      objectKey: 'tenants/kgf-studio/alerts/alert-1/grant/snapshot.png',
      version: '123',
    };
    const metadata = {
      id: request.alertId,
      tenantId: request.tenantId,
      cameraId: 'cam-1',
      objectKey: storedObject.objectKey,
      contentType: 'image/png',
      storedObject,
      thumbnailJpegBase64: jpeg.toString('base64'),
    };
    alertsSend.mockReturnValue(of(metadata));
    const result = await service.streamAlertMedia(request);
    const chunks = [];
    for await (const chunk of result.stream) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(jpeg);
    expect(result).toMatchObject({
      contentType: 'image/jpeg',
      contentLength: jpeg.length,
      contentDisposition: 'inline; filename="alert-1-thumbnail.jpg"',
      headers: { 'cache-control': 'private, no-store' },
      statusCode: 200,
    });
    alertsSend.mockReturnValueOnce(of({ ...metadata, tenantId: 'different-tenant' }));
    await expect(service.streamAlertMedia(request)).rejects.toThrow(NotFoundException);
    alertsSend.mockReturnValueOnce(of({ ...metadata, cameraId: 'cam-2' }));
    await expect(service.streamAlertMedia(request)).rejects.toThrow(NotFoundException);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it('fails closed before owner or storage access when media scope has no authenticated principal', async () => {
    const { service, alertsSend, createReadStream, permissionsResolver } =
      createService();

    await expect(
      (service as any).streamAlertMedia({
        alertId: 'alert-1',
        kind: 'preview',
        tenantId: 'kgf-studio',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(alertsSend).not.toHaveBeenCalled();
    expect(createReadStream).not.toHaveBeenCalled();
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

  it('returns not found instead of 500 when the private alert media object is absent', async () => {
    const { service, alertsSend, createReadStream } = createService();
    createReadStream.mockRejectedValueOnce({
      code: 404,
      message:
        'No such object: legacy-alerts/tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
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
        user: authenticatedViewer,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createReadStream).toHaveBeenCalledTimes(1);
  });

  it('does not report a still as missing when storage refuses the gateway permission to read it', async () => {
    const { service, alertsSend, createReadStream } = createService();
    createReadStream.mockRejectedValueOnce({
      code: 403,
      message:
        "veyviz-api-gateway-core-846879@veyviz-product.iam.gserviceaccount.com does not have storage.objects.get access to the Google Cloud Storage object. Permission 'storage.objects.get' denied on resource '//storage.googleapis.com/projects/_/buckets/veyviz-product-alerts/objects/tenants/kgf-studio/alerts/alert-1/snapshot.jpg'",
    });
    alertsSend.mockReturnValue(
      of({
        id: 'alert-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'veyviz-product-alerts',
        objectKey: 'tenants/kgf-studio/alerts/alert-1/snapshot.jpg',
        contentType: 'image/jpeg',
        fileName: 'alert-1-snapshot.jpg',
      }),
    );

    const failure = await (service as any)
      .streamAlertMedia({
        alertId: 'alert-1',
        kind: 'preview',
        tenantId: 'kgf-studio',
        user: authenticatedViewer,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect(failure).not.toBeInstanceOf(NotFoundException);
    expect((failure as Error).message).not.toMatch(/not found/i);
    expect((failure as Error).message).not.toMatch(
      /veyviz-product-alerts|storage\.googleapis\.com|gserviceaccount/i,
    );
    expect(createReadStream).toHaveBeenCalledTimes(1);
  });

  it('preserves owner rejection for alert media outside the read allowlist', async () => {
    const { service, alertsSend, createReadStream } = createService();
    alertsSend.mockReturnValue(
      throwError(() => ({ statusCode: 404, message: 'alert media not found' })),
    );

    await expect(
      (service as any).streamAlertMedia({
        alertId: 'alert-1',
        kind: 'preview',
        tenantId: 'kgf-studio',
        user: authenticatedViewer,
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
        user: authenticatedViewer,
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

  it('streams an LPR visit snapshot through the app proxy under the LNPR read scope', async () => {
    const { service, lprSend, createReadStream, permissionsResolver } =
      createService();
    lprSend.mockReturnValue(
      of({
        id: 'visit-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'veyviz-product-alerts',
        objectKey: 'tenants/kgf-studio/lpr/visit-1-exit.jpg',
        contentType: 'image/jpeg',
      }),
    );

    const result = await (service as any).streamLprVisitSnapshot({
      visitId: 'visit-1',
      kind: 'exit',
      tenantId: 'kgf-studio',
      user: authenticatedViewer,
      sourceIp: '127.0.0.1',
    });

    expect(result).toMatchObject({
      contentType: 'image/jpeg',
      contentDisposition: 'inline; filename="visit-1-exit-snapshot.jpg"',
      statusCode: 200,
    });
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'kgf-studio',
      'user',
      ['viewer-1'],
      'analytics.lnpr.read',
      '127.0.0.1',
    );
    expect(lprSend).toHaveBeenCalledWith(
      { cmd: 'lpr.visit_session.media_metadata' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        id: 'visit-1',
        kind: 'exit',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(createReadStream).toHaveBeenCalledWith(
      'veyviz-product-alerts',
      'tenants/kgf-studio/lpr/visit-1-exit.jpg',
      { rangeHeader: undefined },
    );
    expect(JSON.stringify(result)).not.toContain('storage.googleapis.com');
  });

  it('reports a refused LPR snapshot object as unreadable, never as absent', async () => {
    const { service, lprSend, createReadStream } = createService();
    createReadStream.mockRejectedValueOnce({
      code: 403,
      message:
        'veyviz-api-gateway-core-846879@veyviz-product.iam.gserviceaccount.com does not have storage.objects.get access to the Google Cloud Storage object.',
    });
    lprSend.mockReturnValue(
      of({
        id: 'visit-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'veyviz-product-alerts',
        objectKey: 'tenants/kgf-studio/lpr/visit-1-entry.jpg',
      }),
    );

    const failure = await (service as any)
      .streamLprVisitSnapshot({
        visitId: 'visit-1',
        kind: 'entry',
        tenantId: 'kgf-studio',
        user: authenticatedViewer,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect(failure).not.toBeInstanceOf(NotFoundException);
    expect((failure as Error).message).not.toMatch(
      /veyviz-product-alerts|gserviceaccount/i,
    );
  });

  it('keeps an absent LPR snapshot a not-found and never reaches storage out of camera scope', async () => {
    const { service, lprSend, createReadStream, permissionsResolver } =
      createService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue([
      'other-cam',
    ]);
    lprSend.mockReturnValue(
      of({
        id: 'visit-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'veyviz-product-alerts',
        objectKey: 'tenants/kgf-studio/lpr/visit-1-entry.jpg',
      }),
    );

    await expect(
      (service as any).streamLprVisitSnapshot({
        visitId: 'visit-1',
        kind: 'entry',
        tenantId: 'kgf-studio',
        user: authenticatedViewer,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createReadStream).not.toHaveBeenCalled();

    lprSend.mockReturnValue(
      throwError(() => ({ statusCode: 404, message: 'media not found' })),
    );
    await expect(
      (service as any).streamLprVisitSnapshot({
        visitId: 'visit-2',
        kind: 'entry',
        tenantId: 'kgf-studio',
        user: authenticatedViewer,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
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

  it('maps unavailable recording thumbnails to not found instead of leaking a 500', async () => {
    const { service, recordingsSend, createReadStream } = createService();
    recordingsSend.mockReturnValue(
      throwError(() => new Error('Recording rec-legacy thumbnail unavailable')),
    );

    await expect(
      (service as any).streamRecordingThumbnail({
        recordingId: 'rec-legacy',
        tenantId: 'kgf-studio',
        user: {
          sub: 'viewer-1',
          tenantId: 'kgf-studio',
          principalType: 'user',
          roles: ['viewer'],
          permissions: ['recording.files.read'],
          raw: {},
        },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it('streams generated recording thumbnails through the app proxy', async () => {
    const { service, recordingsSend, createReadStream } = createService();
    createReadStream.mockResolvedValueOnce({
      stream: Readable.from(Buffer.from('jpeg')),
      contentType: 'image/jpeg',
      contentLength: 4,
      statusCode: 200,
      headers: {
        'accept-ranges': 'bytes',
      },
    });
    recordingsSend.mockReturnValue(
      of({
        id: 'recording-1',
        tenantId: 'kgf-studio',
        cameraId: 'cam-1',
        bucket: 'recordings-bucket',
        objectKey:
          'tenants/kgf-studio/recordings/cam-1/recording-1/thumbnail.jpg',
        contentType: 'image/jpeg',
        fileName: 'thumbnail.jpg',
      }),
    );

    const result = await (service as any).streamRecordingThumbnail({
      recordingId: 'recording-1',
      tenantId: 'kgf-studio',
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
      statusCode: 200,
      contentType: 'image/jpeg',
      contentDisposition: 'inline; filename="thumbnail.jpg"',
    });
    expect(recordingsSend).toHaveBeenCalledWith(
      { cmd: 'recordings.thumbnail_metadata' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        id: 'recording-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(createReadStream).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/kgf-studio/recordings/cam-1/recording-1/thumbnail.jpg',
      { rangeHeader: undefined },
    );
  });
  it('preserves owner rejection for recording media outside the read allowlist', async () => {
    const { service, recordingsSend, createReadStream } = createService();
    recordingsSend.mockReturnValue(
      throwError(() => ({
        statusCode: 404,
        message: 'recording media not found',
      })),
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
