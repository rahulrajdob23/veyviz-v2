import { NotFoundException } from '@nestjs/common';
import { RecordingExportWorker } from './recording-export.worker';

describe('RecordingExportWorker', () => {
  beforeEach(() => {
    process.env.GCS_RECORDINGS_BUCKET = 'approved-recordings';
    process.env.RECORDING_EXPORT_WORKER_ID = 'worker-test';
    process.env.RECORDING_EXPORT_WORKER_POLL_INTERVAL_MS = '100';
    process.env.RECORDING_EXPORT_WORKER_RENEW_INTERVAL_MS = '10';
  });

  afterEach(() => {
    delete process.env.GCS_RECORDINGS_BUCKET;
    delete process.env.RECORDING_EXPORT_WORKER_ID;
    delete process.env.RECORDING_EXPORT_WORKER_POLL_INTERVAL_MS;
    delete process.env.RECORDING_EXPORT_WORKER_RENEW_INTERVAL_MS;
    delete process.env.RECORDING_EXPORT_WORKER_ENABLED;
  });

  const claim = (overrides: Record<string, unknown> = {}) => ({
    id: 'job-1',
    tenantId: 'tenant-a',
    recordingId: 'rec-1',
    cameraId: 'cam-1',
    status: 'running' as const,
    attemptCount: 1,
    maxAttempts: 3,
    claimToken: 'claim-secret',
    leaseExpiresAt: new Date(Date.now() + 10_000),
    source: {
      bucket: 'approved-recordings',
      objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
      contentType: 'video/mp4',
    },
    outputTarget: {
      bucket: 'approved-recordings',
      objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
      contentType: 'video/mp4',
    },
    ...overrides,
  });

  const makeWorker = (job = claim()) => {
    const jobs = {
      nextWorkerTenant: jest.fn().mockResolvedValue('tenant-a'),
      claim: jest.fn().mockResolvedValue({ job }),
      renew: jest.fn().mockResolvedValue({
        id: job.id,
        status: 'running',
        leaseExpiresAt: new Date(Date.now() + 10_000),
      }),
      complete: jest.fn().mockResolvedValue({ id: job.id, status: 'completed' }),
      fail: jest.fn().mockResolvedValue({ id: job.id, status: 'queued' }),
    };
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      copyPrivateObject: jest.fn().mockResolvedValue({ sizeBytes: 4096 }),
    };
    const mediaOwner = { assertReadAllowed: jest.fn() };
    return {
      worker: new RecordingExportWorker(jobs as never, storage as never, mediaOwner as never),
      jobs,
      storage,
      mediaOwner,
    };
  };

  it('claims, privately copies, and completes an export without creating a URL', async () => {
    const { worker, jobs, storage, mediaOwner } = makeWorker();

    await expect(worker.processNext()).resolves.toBe(true);

    expect(jobs.claim).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      workerId: 'worker-test',
    });
    expect(mediaOwner.assertReadAllowed).toHaveBeenCalledWith('approved-recordings');
    expect(storage.copyPrivateObject).toHaveBeenCalledWith({
      sourceBucket: 'approved-recordings',
      sourceObjectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
      destinationBucket: 'approved-recordings',
      destinationObjectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
      contentType: 'video/mp4',
    });
    expect(jobs.complete).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      workerId: 'worker-test',
      jobId: 'job-1',
      claimToken: 'claim-secret',
      sizeBytes: 4096,
    });
    expect(jobs.fail).not.toHaveBeenCalled();
    expect(JSON.stringify(storage.copyPrivateObject.mock.calls)).not.toMatch(
      /signedUrl|publicUrl|https?:\/\//i,
    );
  });

  it('does not claim jobs while private storage authority is unavailable', async () => {
    const { worker, jobs, storage } = makeWorker();
    storage.isEnabled.mockReturnValue(false);

    await expect(worker.processNext()).resolves.toBe(false);
    expect(jobs.nextWorkerTenant).not.toHaveBeenCalled();
    expect(jobs.claim).not.toHaveBeenCalled();
  });

  it('queues a transient copy failure for retry under the active lease', async () => {
    const { worker, jobs, storage } = makeWorker();
    storage.copyPrivateObject.mockRejectedValue(
      Object.assign(new Error('temporary storage outage'), { code: 503 }),
    );

    await expect(worker.processNext()).resolves.toBe(true);

    expect(jobs.fail).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      workerId: 'worker-test',
      jobId: 'job-1',
      claimToken: 'claim-secret',
      retryable: true,
      code: 'storage_503',
      message: 'temporary storage outage',
    });
    expect(jobs.complete).not.toHaveBeenCalled();
  });

  it('fails invalid tenant/output bindings without touching storage', async () => {
    const invalid = claim({
      outputTarget: {
        bucket: 'approved-recordings',
        objectKey: 'tenants/tenant-b/recordings/exports/job-1/rec-1.mp4',
        contentType: 'video/mp4',
      },
    });
    const { worker, jobs, storage } = makeWorker(invalid);

    await expect(worker.processNext()).resolves.toBe(true);

    expect(storage.copyPrivateObject).not.toHaveBeenCalled();
    expect(jobs.fail).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'job-1',
        retryable: false,
        code: 'invalid_object_binding',
      }),
    );
  });

  it('does not complete or fail after renewal proves the lease was lost', async () => {
    const deferred = createDeferred<{ sizeBytes: number }>();
    const job = claim({ leaseExpiresAt: new Date(Date.now() + 1_000) });
    const { worker, jobs, storage } = makeWorker(job);
    storage.copyPrivateObject.mockReturnValue(deferred.promise);
    jobs.renew.mockRejectedValue(new NotFoundException('active claim not found'));

    const processing = worker.processNext();
    await waitFor(() => storage.copyPrivateObject.mock.calls.length === 1);
    await waitFor(() => jobs.renew.mock.calls.length >= 1);
    deferred.resolve({ sizeBytes: 4096 });
    await processing;

    expect(jobs.complete).not.toHaveBeenCalled();
    expect(jobs.fail).not.toHaveBeenCalled();
  });

  it('stops polling, drains the active copy, and claims no new work during shutdown', async () => {
    const deferred = createDeferred<{ sizeBytes: number }>();
    const { worker, jobs, storage } = makeWorker();
    storage.copyPrivateObject.mockReturnValue(deferred.promise);

    worker.onModuleInit();
    await waitFor(() => storage.copyPrivateObject.mock.calls.length === 1);
    let shutdownComplete = false;
    const shutdown = worker.onModuleDestroy().then(() => {
      shutdownComplete = true;
    });
    await delay(10);
    expect(shutdownComplete).toBe(false);

    deferred.resolve({ sizeBytes: 4096 });
    await shutdown;

    expect(jobs.complete).toHaveBeenCalledTimes(1);
    expect(jobs.nextWorkerTenant).toHaveBeenCalledTimes(1);
    expect(jobs.claim).toHaveBeenCalledTimes(1);
  });
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000) {
  const expiresAt = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= expiresAt) throw new Error('condition was not met before timeout');
    await delay(5);
  }
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
