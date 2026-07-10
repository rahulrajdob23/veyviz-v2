import { of } from 'rxjs';
import { RecordingExportWorkerService } from './recording-export-worker.service';

describe('RecordingExportWorkerService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.restoreAllMocks();
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'internal-token',
      MOBILE_RECORDING_EXPORT_WORKER_ID: 'recordings-worker-1',
      MOBILE_RECORDING_EXPORT_BUCKET: 'exports-bucket',
      MOBILE_RECORDING_EXPORT_ALLOWED_BUCKETS: 'exports-bucket',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('copies a completed MP4 export to a private tenant-scoped object and completes the job', async () => {
    const { service, send, recordings, storage } = makeService([
      {
        data: {
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          jobId: 'job-1',
          recordingId: 'recording-1',
          cameraId: 'cam-1',
          status: 'running',
          format: 'mp4',
          includeWatermark: false,
        },
      },
      { data: { status: 'completed' } },
    ]);
    recordings.getMediaMetadata.mockResolvedValue({
      id: 'recording-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      bucket: 'recordings-bucket',
      objectKey: 'tenants/tenant-a/recordings/cam-1/recording-1.mp4',
      contentType: 'video/mp4',
      fileName: 'recording-1.mp4',
    });
    storage.isEnabled.mockReturnValue(true);
    storage.copyObject.mockResolvedValue({
      bucket: 'exports-bucket',
      objectKey: 'tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
    });

    await expect(service.processNextJob()).resolves.toBe(true);

    expect(recordings.getMediaMetadata).toHaveBeenCalledWith(
      'recording-1',
      'tenant-a',
      ['cam-1'],
    );
    expect(storage.copyObject).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/tenant-a/recordings/cam-1/recording-1.mp4',
      'exports-bucket',
      'tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'mobile.recording-export.complete' },
      {
        id: 'job-1',
        internalToken: 'internal-token',
        body: {
          tenantId: 'tenant-a',
          recordingId: 'recording-1',
          workerId: 'recordings-worker-1',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
        },
      },
    );
  });

  it('fails watermark jobs honestly without copying media', async () => {
    const { service, send, storage } = makeService([
      {
        data: {
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          jobId: 'job-1',
          recordingId: 'recording-1',
          status: 'running',
          format: 'mp4',
          includeWatermark: true,
        },
      },
      { data: { status: 'failed' } },
    ]);

    await expect(service.processNextJob()).resolves.toBe(true);

    expect(storage.copyObject).not.toHaveBeenCalled();
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'mobile.recording-export.fail' },
      expect.objectContaining({
        id: 'job-1',
        internalToken: 'internal-token',
        body: expect.objectContaining({
          reason: 'watermark_backend_pending',
          retryable: false,
        }),
      }),
    );
  });

  it('watermarks and completes MP4 exports when watermark processing is explicitly enabled', async () => {
    process.env.MOBILE_RECORDING_EXPORT_WATERMARK_ENABLED = 'true';
    const { service, send, recordings, storage } = makeService([
      {
        data: {
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          jobId: 'job-1',
          recordingId: 'recording-1',
          cameraId: 'cam-1',
          status: 'running',
          format: 'mp4',
          includeWatermark: true,
        },
      },
      { data: { status: 'completed' } },
    ]);
    recordings.getMediaMetadata.mockResolvedValue({
      id: 'recording-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      bucket: 'recordings-bucket',
      objectKey: 'tenants/tenant-a/recordings/cam-1/recording-1.mp4',
      contentType: 'video/mp4',
      fileName: 'recording-1.mp4',
    });
    storage.isEnabled.mockReturnValue(true);
    const watermark = jest
      .spyOn(service as never, 'createWatermarkedExport')
      .mockResolvedValue(undefined as never);

    await expect(service.processNextJob()).resolves.toBe(true);

    expect(watermark).toHaveBeenCalledWith(
      'recordings-bucket',
      'tenants/tenant-a/recordings/cam-1/recording-1.mp4',
      'exports-bucket',
      'tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
    );
    expect(storage.copyObject).not.toHaveBeenCalled();
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'mobile.recording-export.complete' },
      expect.objectContaining({
        body: expect.objectContaining({
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
        }),
      }),
    );
  });

  it('fails closed when the destination export bucket is not allowed', async () => {
    process.env.MOBILE_RECORDING_EXPORT_ALLOWED_BUCKETS = 'other-bucket';
    const { service, send, storage } = makeService([
      {
        data: {
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          jobId: 'job-1',
          recordingId: 'recording-1',
          status: 'running',
          format: 'mp4',
          includeWatermark: false,
        },
      },
      { data: { status: 'failed' } },
    ]);

    await expect(service.processNextJob()).resolves.toBe(true);

    expect(storage.copyObject).not.toHaveBeenCalled();
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'mobile.recording-export.fail' },
      expect.objectContaining({
        body: expect.objectContaining({
          reason: 'export_bucket_not_allowed',
          retryable: false,
        }),
      }),
    );
  });

  it('fails closed when no explicit destination export bucket allowlist is configured', async () => {
    delete process.env.MOBILE_RECORDING_EXPORT_ALLOWED_BUCKETS;
    const { service, send, storage } = makeService([
      {
        data: {
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          jobId: 'job-1',
          recordingId: 'recording-1',
          status: 'running',
          format: 'mp4',
          includeWatermark: false,
        },
      },
      { data: { status: 'failed' } },
    ]);

    await expect(service.processNextJob()).resolves.toBe(true);

    expect(storage.copyObject).not.toHaveBeenCalled();
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'mobile.recording-export.fail' },
      expect.objectContaining({
        body: expect.objectContaining({
          reason: 'export_bucket_not_allowed',
          retryable: false,
        }),
      }),
    );
  });

  it('does nothing when no job is claimed', async () => {
    const { service, send, storage } = makeService([{ data: null }]);

    await expect(service.processNextJob()).resolves.toBe(false);

    expect(send).toHaveBeenCalledTimes(1);
    expect(storage.copyObject).not.toHaveBeenCalled();
  });
});

function makeService(topologyResponses: unknown[]) {
  const recordings = {
    getMediaMetadata: jest.fn(),
  };
  const storage = {
    isEnabled: jest.fn(),
    copyObject: jest.fn(),
    downloadObjectToFile: jest.fn(),
    uploadFile: jest.fn(),
  };
  const service = new RecordingExportWorkerService(recordings as never, storage as never);
  const send = jest.fn((() => of(topologyResponses.shift())) as never);
  (service as unknown as { topologyClient: unknown }).topologyClient = {
    send,
    close: jest.fn(),
  };
  jest.spyOn(
    (service as unknown as { logger: { log: jest.Mock; warn: jest.Mock } }).logger,
    'log',
  ).mockImplementation(() => undefined);
  jest.spyOn(
    (service as unknown as { logger: { log: jest.Mock; warn: jest.Mock } }).logger,
    'warn',
  ).mockImplementation(() => undefined);
  return { service, send, recordings, storage };
}
