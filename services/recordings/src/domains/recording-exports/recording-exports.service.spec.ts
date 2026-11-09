import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RecordingExportsDomainService } from './recording-exports.service';

describe('RecordingExportsDomainService', () => {
  const internalToken = 'recordings-test-token';

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = internalToken;
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('binds request and read commands to normalized tenant, principal, and camera scope', async () => {
    const exports = {
      request: jest.fn().mockResolvedValue({ id: 'job-1', status: 'queued' }),
      read: jest.fn().mockResolvedValue({ id: 'job-1', status: 'queued' }),
    };
    const service = new RecordingExportsDomainService(exports as never);

    await service.request({
      internalToken,
      tenantId: ' tenant-a ',
      principalId: 'principal-1',
      recordingId: 'rec-1',
      idempotencyKey: 'request-1',
      allowedCameraIds: ['cam-1'],
    });
    await service.status({
      internalToken,
      tenantId: ' tenant-a ',
      principalId: 'principal-1',
      jobId: 'job-1',
      allowedCameraIds: ['cam-1'],
    });

    expect(exports.request).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalId: 'principal-1',
      recordingId: 'rec-1',
      idempotencyKey: 'request-1',
      allowedCameraIds: ['cam-1'],
    });
    expect(exports.read).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalId: 'principal-1',
      jobId: 'job-1',
      allowedCameraIds: ['cam-1'],
    });
  });

  it('rejects worker commands without the recordings internal token', () => {
    const exports = { claim: jest.fn() };
    const service = new RecordingExportsDomainService(exports as never);

    expect(() =>
      service.claim({
        internalToken: 'wrong-token',
        tenantId: 'tenant-a',
        workerId: 'worker-a',
      }),
    ).toThrow(ForbiddenException);
    expect(exports.claim).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['non-array', 'cam-1'],
    ['empty', []],
    ['blank', [' ', '\t']],
  ])('denies principal request and read when camera scope is %s', (_case, allowedCameraIds) => {
    const exports = {
      request: jest.fn(),
      read: jest.fn(),
    };
    const service = new RecordingExportsDomainService(exports as never);

    expect(() =>
      service.request({
        internalToken,
        tenantId: 'tenant-a',
        principalId: 'principal-1',
        recordingId: 'rec-1',
        idempotencyKey: 'request-1',
        allowedCameraIds,
      } as never),
    ).toThrow(new NotFoundException('recording export job not found'));
    expect(() =>
      service.read({
        internalToken,
        tenantId: 'tenant-a',
        principalId: 'principal-1',
        jobId: 'job-1',
        allowedCameraIds,
      } as never),
    ).toThrow(new NotFoundException('recording export job not found'));
    expect(exports.request).not.toHaveBeenCalled();
    expect(exports.read).not.toHaveBeenCalled();
  });

  it('normalizes a non-empty principal camera scope without affecting worker authorization', async () => {
    const exports = {
      request: jest.fn().mockResolvedValue({ id: 'job-1', status: 'queued' }),
      claim: jest.fn().mockResolvedValue({ job: null }),
    };
    const service = new RecordingExportsDomainService(exports as never);

    await service.request({
      internalToken,
      tenantId: 'tenant-a',
      principalId: 'principal-1',
      recordingId: 'rec-1',
      idempotencyKey: 'request-1',
      allowedCameraIds: [' cam-1 ', '', 'cam-2'],
    });
    await service.claim({
      internalToken,
      tenantId: 'tenant-a',
      workerId: 'worker-a',
    });

    expect(exports.request).toHaveBeenCalledWith(
      expect.objectContaining({ allowedCameraIds: ['cam-1', 'cam-2'] }),
    );
    expect(exports.claim).toHaveBeenCalledWith({ tenantId: 'tenant-a', workerId: 'worker-a' });
  });

  it('authenticates and binds the private download primitive without returning a storage location', async () => {
    const stream = { pipe: jest.fn() };
    const exports = {
      openDownload: jest.fn().mockResolvedValue({
        stream,
        statusCode: 206,
        contentLength: 100,
        contentType: 'video/mp4',
        acceptRanges: 'bytes',
        contentRange: 'bytes 0-99/1000',
      }),
    };
    const service = new RecordingExportsDomainService(exports as never);

    const result = await service.download({
      internalToken,
      tenantId: ' tenant-a ',
      principalId: 'principal-1',
      jobId: 'job-1',
      allowedCameraIds: [' cam-1 '],
      rangeHeader: 'bytes=0-99',
    });

    expect(exports.openDownload).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalId: 'principal-1',
      jobId: 'job-1',
      allowedCameraIds: ['cam-1'],
      rangeHeader: 'bytes=0-99',
    });
    expect(result).toEqual(expect.objectContaining({ stream, statusCode: 206 }));
    expect(JSON.stringify({ ...result, stream: undefined })).not.toMatch(
      /gs:\/\/|bucket|objectKey|signedUrl|https?:\/\//i,
    );
  });

  it('rejects an unauthenticated private download before owner lookup', () => {
    const exports = { openDownload: jest.fn() };
    const service = new RecordingExportsDomainService(exports as never);

    expect(() =>
      service.download({
        internalToken: 'wrong-token',
        tenantId: 'tenant-a',
        principalId: 'principal-1',
        jobId: 'job-1',
        allowedCameraIds: ['cam-1'],
      }),
    ).toThrow(ForbiddenException);
    expect(exports.openDownload).not.toHaveBeenCalled();
  });
});

describe('selected export interval owner projection', () => {
  it('retains requested UTC interval and actual completed frame evidence', async () => {
    const tokenBefore = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'interval-test-token';
    try {
      const jobs = { request: jest.fn().mockResolvedValue({}), complete: jest.fn().mockResolvedValue({}) };
      const service = new RecordingExportsDomainService(jobs as never);
      const selectedInterval = { from: 1000, to: 3000 };
      await service.request({ tenantId: 'tenant-a', internalToken: 'interval-test-token', principalId: 'viewer', recordingId: 'recording',
        idempotencyKey: 'request-key', allowedCameraIds: ['camera'], selectedInterval });
      expect(jobs.request).toHaveBeenCalledWith(expect.objectContaining({ selectedInterval }));
      const actualFrameBounds = { from: 1020, to: 2980 };
      await service.complete({ tenantId: 'tenant-a', internalToken: 'interval-test-token', workerId: 'worker', jobId: 'job', claimToken: 'claim',
        nativeWriteState: 'confirmed', sizeBytes: 42, checksumSha256: 'a'.repeat(64), actualFrameBounds, durationMs: 1960 });
      expect(jobs.complete).toHaveBeenCalledWith(expect.objectContaining({ actualFrameBounds, durationMs: 1960, nativeWriteState: 'confirmed' }));
    } finally {
      if (tokenBefore === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = tokenBefore;
    }
  });
});
