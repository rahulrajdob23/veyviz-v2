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

  const makeWorker = (job = claim(), exporter?: unknown) => {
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
      worker: new RecordingExportWorker(jobs as never, storage as never, mediaOwner as never, exporter as never),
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
      message: 'Recording export operation did not complete',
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

  it('acknowledges writer drainage only after the actual copy settles under a lost lease', async () => {
    const deferred = createDeferred<{ sizeBytes: number }>();
    const job = claim({ leaseExpiresAt: new Date(Date.now() + 1_000) });
    const { worker, jobs, storage } = makeWorker(job);
    storage.copyPrivateObject.mockReturnValue(deferred.promise);
    jobs.renew.mockRejectedValue(new NotFoundException('active claim not found'));

    const processing = worker.processNext();
    await waitFor(() => storage.copyPrivateObject.mock.calls.length === 1);
    await waitFor(() => jobs.renew.mock.calls.length >= 1);
    expect(jobs.fail).not.toHaveBeenCalled();
    deferred.resolve({ sizeBytes: 4096 });
    await processing;

    expect(jobs.complete).not.toHaveBeenCalled();
    expect(jobs.fail).toHaveBeenCalledWith(expect.objectContaining({ code: 'writer_drained', retryable: false }));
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
  const boundClaim = (selected = true) => claim({
    source: { bucket: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4', contentType: 'video/mp4', sizeBytes: 4096,
      capture: { from: 0, to: 10_000 }, reference: { tenantId: 'tenant-a', cameraId: 'cam-1', bucketName: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4', version: 'source-version' } },
    outputTarget: { bucket: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4', contentType: 'video/mp4',
      reference: { tenantId: 'tenant-a', cameraId: 'cam-1', bucketName: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4', purpose: 'recording-export', exportJobId: 'job-1' } },
    ...(selected ? { selectedInterval: { from: 2000, to: 4000 } } : {}),
  });
  it('runs actual interval exporter for a selected UTC job and completes with frame bounds and checksum', async () => {
    const exporter = { export: jest.fn().mockResolvedValue({ sizeBytes: 1000, checksumSha256: 'a'.repeat(64), actualFrameBounds: { from: 2000, to: 3966 }, durationMs: 2000 }), copy: jest.fn() };
    const { worker, jobs, storage } = makeWorker(boundClaim(), exporter);
    await worker.processNext();
    expect(exporter.export).toHaveBeenCalledWith(expect.objectContaining({ selectedInterval: { from: 2000, to: 4000 }, source: expect.objectContaining({ capture: { from: 0, to: 10_000 }, sizeBytes: 4096 }) }));
    expect(storage.copyPrivateObject).not.toHaveBeenCalled(); expect(exporter.copy).not.toHaveBeenCalled();
    expect(jobs.complete).toHaveBeenCalledWith(expect.objectContaining({ sizeBytes: 1000, actualFrameBounds: { from: 2000, to: 3966 }, durationMs: 2000, checksumSha256: 'a'.repeat(64) }));
  });
  it('uses the version-bound whole object transfer when no interval was requested', async () => {
    const exporter = { export: jest.fn(), copy: jest.fn().mockResolvedValue({ sizeBytes: 4096, checksumSha256: 'a'.repeat(64) }) };
    const { worker, jobs, storage } = makeWorker(boundClaim(false), exporter);
    await worker.processNext();
    expect(exporter.copy).toHaveBeenCalledTimes(1); expect(exporter.export).not.toHaveBeenCalled();
    expect(storage.copyPrivateObject).not.toHaveBeenCalled(); expect(jobs.complete).toHaveBeenCalledWith(expect.objectContaining({ sizeBytes: 4096 }));
  });
  it('rejects an Alert-owned or foreign-camera stored source without any transfer or trim', async () => {
    const job = boundClaim();
    const changed = { ...job, source: { ...job.source, reference: { tenantId: 'tenant-a', cameraId: 'foreign-camera', owner: 'alerts', objectKey: job.source.objectKey, version: 'v1' } } };
    const exporter = { export: jest.fn(), copy: jest.fn() };
    const { worker, jobs, storage } = makeWorker(changed, exporter);
    await worker.processNext();
    expect(exporter.export).not.toHaveBeenCalled(); expect(exporter.copy).not.toHaveBeenCalled(); expect(storage.copyPrivateObject).not.toHaveBeenCalled();
    expect(jobs.fail).toHaveBeenCalledWith(expect.objectContaining({ code: 'invalid_object_binding', retryable: false }));
  });
  it('aborts the selected reader on lease loss, waits for settlement, then acknowledges drain without completion', async () => {
    let observed: AbortSignal | undefined;
    const exporter = { export: jest.fn().mockImplementation(async (input: { signal: AbortSignal }) => {
      observed = input.signal;
      await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }));
      throw Object.assign(new Error('aborted'), { code: 'export_aborted' });
    }) };
    const { worker, jobs } = makeWorker(boundClaim(), exporter);
    jobs.renew.mockRejectedValue(new NotFoundException('claim expired'));
    await worker.processNext();
    expect(observed?.aborted).toBe(true);
    expect(jobs.complete).not.toHaveBeenCalled();
    expect(jobs.fail).toHaveBeenCalledWith(expect.objectContaining({ code: 'writer_drained', retryable: false }));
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
