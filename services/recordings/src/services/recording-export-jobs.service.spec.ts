import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  RecordingExportJobsService,
  sanitizeRecordingExportAuditText,
} from './recording-export-jobs.service';
import { PrivateObjectNotFoundError } from './storage.service';
import type { RecordingExportJobEntity } from '../models/recording-export-job.model';

describe('RecordingExportJobsService', () => {
  const now = new Date('2026-07-13T10:00:00.000Z');

  beforeEach(() => {
    process.env.GCS_RECORDINGS_BUCKET = 'approved-recordings';
    delete process.env.RECORDING_EXPORT_RETRY_BASE_SECONDS;
  });

  afterEach(() => {
    delete process.env.GCS_RECORDINGS_BUCKET;
    delete process.env.RECORDING_EXPORT_RETRY_BASE_SECONDS;
  });

  const baseJob = (
    overrides: Partial<RecordingExportJobEntity> = {},
  ): RecordingExportJobEntity => ({
    identityVersion: 1,
    id: 'job-1',
    tenantId: 'tenant-a',
    principalBindingHash: 'sha256:principal',
    recordingId: 'rec-1',
    cameraId: 'cam-1',
    idempotencyKeyHash: 'sha256:idempotency',
    requestFingerprint: 'sha256:fingerprint',
    sourceBucket: 'approved-recordings',
    sourceObjectKey: 'tenants/tenant-a/recordings/cam-1/rec-1/clip.mp4',
    outputBucket: 'approved-recordings',
    outputObjectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
    status: 'queued',
    nativeWriteState: 'not_started',
    attemptCount: 0,
    maxAttempts: 3,
    availableAt: now,
    auditTrail: [],
    expiresAt: new Date(now.getTime() + 60_000),
    purgeAt: new Date(now.getTime() + 120_000),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  const makeService = () => {
    const findOneExec = jest.fn();
    const findExec = jest.fn().mockResolvedValue([]);
    const findOneAndUpdate = jest.fn();
    const model = {
      findOne: jest.fn().mockReturnValue({
        lean: () => ({ exec: findOneExec }),
        select: () => ({ lean: () => ({ exec: findOneExec }) }),
        sort: () => ({
          select: () => ({
            lean: () => ({ exec: findOneExec }),
          }),
        }),
      }),
      find: jest.fn().mockReturnValue({
        sort: () => ({
          limit: () => ({
            lean: () => ({ exec: findExec }),
          }),
        }),
      }),
      findOneAndUpdate,
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1, matchedCount: 1 }),
      deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
      create: jest.fn(),
    };
    const recordings = {
      getMediaMetadata: jest.fn().mockImplementation(async (recordingId: string) => ({
        id: recordingId,
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        bucket: 'approved-recordings',
        objectKey: `tenants/tenant-a/recordings/cam-1/${recordingId}/clip.mp4`,
        contentType: 'video/mp4',
      })),
    };
    const storage = {
      storedObjectCapabilities: jest.fn().mockReturnValue({ verifiedUpload: true, immutableVersions: true, manualDelete: true }),
      readStoredObjectMetadata: jest.fn().mockResolvedValue({ sizeBytes: 4096, contentType: 'video/mp4', version: '12345', immutableVersion: true, checksumSha256: 'a'.repeat(64) }),
      inspectStoredObjectRetention: jest.fn().mockResolvedValue({ state: 'clear' }),
      deleteStoredObject: jest.fn().mockResolvedValue(undefined),
      hasObject: jest.fn().mockResolvedValue(true),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      openPrivateObjectRead: jest.fn().mockResolvedValue({
        stream: { pipe: jest.fn() },
        statusCode: 200,
        contentLength: 1234,
        contentType: 'video/mp4',
        acceptRanges: 'bytes',
        etag: 'opaque-etag',
      }),
    };
    const service = new RecordingExportJobsService(
      model as never,
      recordings as never,
      storage as never,
      { assertTenantWriteAllowed: jest.fn().mockResolvedValue(undefined), assertPurgeAllowed: jest.fn().mockResolvedValue(undefined) } as never,
    );
    return {
      service,
      model,
      recordings,
      storage,
      findOneExec,
      findExec,
      findOneAndUpdate,
    };
  };
  const expectNoQueryEffects = ({ model, storage }: ReturnType<typeof makeService>) => {
    for (const write of [model.create, model.updateOne, model.updateMany, model.findOneAndUpdate, model.deleteOne]) expect(write).not.toHaveBeenCalled();
    for (const provider of Object.values(storage)) expect(provider).not.toHaveBeenCalled();
  };

  it('hides legacy exports without downloading or returning their idempotent identity', async () => {
    const { service, storage, model, findOneExec } = makeService();
    const legacy = baseJob({ identityVersion: undefined, status: 'completed' });
    findOneExec.mockResolvedValue(legacy);
    await expect(service.read({ tenantId: 'tenant-a', principalId: 'principal-1', jobId: 'job-1' }, now))
      .rejects.toBeInstanceOf(NotFoundException);
    await expect(service.openDownload({ tenantId: 'tenant-a', principalId: 'principal-1', jobId: 'job-1', allowedCameraIds: ['cam-1'] }, now))
      .rejects.toBeInstanceOf(NotFoundException);
    model.create.mockRejectedValue({ code: 11000 });
    await expect(service.request({ tenantId: 'tenant-a', principalId: 'principal-1', recordingId: 'rec-1', idempotencyKey: 'legacy-key' }, now))
      .rejects.toBeInstanceOf(ConflictException);
    expect(storage.openPrivateObjectRead).not.toHaveBeenCalled();
    expect(model.updateOne).not.toHaveBeenCalled();
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(legacy.identityVersion).toBeUndefined();
  });

  it('requires provenance in worker selection and atomic claim while leaving expiry cleanup reachable', async () => {
    const { service, model, findOneExec, findOneAndUpdate } = makeService();
    findOneExec.mockResolvedValue({ tenantId: 'tenant-a' });
    await service.nextWorkerTenant(now);
    const selection = model.findOne.mock.calls[0][0];
    expect(selection.$or[0].$and).toEqual(expect.arrayContaining([{ status: { $ne: 'expired' } }, { expiresAt: { $lte: now } }]));
    expect(selection.$or.slice(1).every((branch: { $and: object[] }) => branch.$and.some((condition) => 'identityVersion' in condition))).toBe(true);
    findOneAndUpdate.mockResolvedValue(null);
    await expect(service.claim({ tenantId: 'tenant-a', workerId: 'worker-1' }, now)).resolves.toEqual({ job: null });
    expect(findOneAndUpdate.mock.calls[0][0]).toEqual(expect.objectContaining({ identityVersion: 1 }));
    expect(model.find.mock.calls[0][0]).not.toHaveProperty('identityVersion');
  });

  it('creates a tenant/principal/recording-bound idempotent request with a private output target', async () => {
    const { service, model, recordings, findOneExec } = makeService();
    findOneExec.mockResolvedValue(null);
    model.create.mockImplementation(async (row) => row);

    const result = await service.request(
      {
        tenantId: 'tenant-a',
        principalId: 'user-subject-1',
        recordingId: 'rec-1',
        idempotencyKey: 'mobile-request-1',
        allowedCameraIds: ['cam-1'],
      },
      now,
    );

    const persisted = model.create.mock.calls[0][0] as Record<string, unknown>;
    expect(recordings.getMediaMetadata).toHaveBeenCalledWith('rec-1', 'tenant-a', ['cam-1']);
    expect(persisted).toEqual(
      expect.objectContaining({
        identityVersion: 1,
        tenantId: 'tenant-a',
        recordingId: 'rec-1',
        cameraId: 'cam-1',
        status: 'queued',
        outputBucket: 'approved-recordings',
      }),
    );
    expect(persisted.outputObjectKey).toMatch(
      /^tenants\/tenant-a\/recordings\/exports\/[0-9a-f-]+\/rec-1\.mp4$/,
    );
    expect(persisted.principalBindingHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(persisted.idempotencyKeyHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(JSON.stringify(persisted)).not.toContain('user-subject-1');
    expect(JSON.stringify(persisted)).not.toContain('mobile-request-1');
    expect(JSON.stringify(result)).not.toMatch(/signedUrl|https?:\/\//i);
  });

  it('returns the same job for an idempotent replay and rejects key reuse for another recording', async () => {
    const { service, model, findOneExec } = makeService();
    findOneExec.mockResolvedValueOnce(null);
    model.create.mockImplementation(async (row) => row);
    const input = {
      tenantId: 'tenant-a',
      principalId: 'principal-1',
      recordingId: 'rec-1',
      idempotencyKey: 'same-key',
    };
    const first = await service.request(input, now);
    const persisted = model.create.mock.calls[0][0];

    findOneExec.mockResolvedValueOnce(persisted);
    await expect(service.request(input, now)).resolves.toEqual(first);
    expect(model.create).toHaveBeenCalledTimes(1);

    findOneExec.mockResolvedValueOnce(persisted);
    await expect(service.request({ ...input, recordingId: 'rec-2' }, now)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('does not stamp a job when the marked recording read is denied', async () => {
    const { service, model, recordings } = makeService();
    recordings.getMediaMetadata.mockRejectedValue(new NotFoundException('Recording not found'));
    await expect(service.request({ tenantId: 'tenant-a', principalId: 'principal-1', recordingId: 'legacy-recording',
      idempotencyKey: 'legacy-key' }, now)).rejects.toBeInstanceOf(NotFoundException);
    expect(model.create).not.toHaveBeenCalled();
    expect(model.findOne).not.toHaveBeenCalled();
  });

  it('reads completed metadata only for the bound principal and current camera scope', async () => {
    const { service, model, findOneExec } = makeService();
    findOneExec.mockResolvedValue(
      baseJob({
        status: 'completed',
        output: {
          bucket: 'approved-recordings',
          objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
          contentType: 'video/mp4',
          sizeBytes: 1234,
          createdAt: now,
        },
      }),
    );

    const result = await service.read(
      {
        tenantId: 'tenant-a',
        principalId: 'principal-1',
        jobId: 'job-1',
        allowedCameraIds: ['cam-1'],
      },
      now,
    );

    const filter = model.findOne.mock.calls[0][0] as Record<string, unknown>;
    expect(filter).toEqual(expect.objectContaining({ tenantId: 'tenant-a', id: 'job-1' }));
    expect(filter.principalBindingHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(result).toEqual(
      expect.objectContaining({
        status: 'completed',
        output: expect.objectContaining({
          contentType: 'video/mp4',
          sizeBytes: 1234,
        }),
      }),
    );
    expect(result).not.toHaveProperty('principalBindingHash');
    expect(result).not.toHaveProperty('sourceObjectKey');
    expect(result).not.toHaveProperty('leaseTokenHash');
    expect((result as { output?: Record<string, unknown> }).output).not.toHaveProperty('bucket');
    expect((result as { output?: Record<string, unknown> }).output).not.toHaveProperty('objectKey');
    expect(JSON.stringify(result)).not.toMatch(/signedUrl|downloadUrl|https?:\/\//i);

    await expect(
      service.read(
        {
          tenantId: 'tenant-a',
          principalId: 'principal-1',
          jobId: 'job-1',
          allowedCameraIds: ['cam-2'],
        },
        now,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('opens a completed private export stream only for the bound principal and camera scope', async () => {
    const { service, storage, findOneExec } = makeService();
    findOneExec.mockResolvedValue(
      baseJob({
        status: 'completed',
        output: {
          bucket: 'approved-recordings',
          objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
          contentType: 'video/mp4',
          sizeBytes: 1234,
          createdAt: now,
        },
      }),
    );

    const result = await service.openDownload(
      {
        tenantId: 'tenant-a',
        principalId: 'principal-1',
        jobId: 'job-1',
        allowedCameraIds: ['cam-1'],
        rangeHeader: 'bytes=100-199',
      },
      now,
    );

    expect(storage.openPrivateObjectRead).toHaveBeenCalledWith({
      bucketName: 'approved-recordings',
      objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
      expectedContentType: 'video/mp4',
      expectedSizeBytes: 1234,
      rangeHeader: 'bytes=100-199',
    });
    expect(result).toEqual(
      expect.objectContaining({
        statusCode: 200,
        contentLength: 1234,
        contentType: 'video/mp4',
        acceptRanges: 'bytes',
        etag: 'opaque-etag',
      }),
    );
    expect(JSON.stringify({ ...result, stream: undefined })).not.toMatch(
      /gs:\/\/|bucket|objectKey|signedUrl|https?:\/\//i,
    );
  });

  it.each([
    ['missing tenant', { tenantId: undefined, allowedCameraIds: ['cam-1'] }],
    ['missing principal', { principalId: undefined, allowedCameraIds: ['cam-1'] }],
    ['missing job', { jobId: undefined, allowedCameraIds: ['cam-1'] }],
    ['missing scope', { allowedCameraIds: undefined }],
    ['empty scope', { allowedCameraIds: [] }],
    ['wrong camera', { allowedCameraIds: ['cam-2'] }],
    ['queued job', { allowedCameraIds: ['cam-1'], status: 'queued' }],
    ['missing output', { allowedCameraIds: ['cam-1'], output: undefined }],
  ])('uses the indistinguishable not-found response for %s', async (_case, variant) => {
    const { service, storage, findOneExec } = makeService();
    findOneExec.mockResolvedValue(
      baseJob({
        status:
          ('status' in variant
            ? (variant.status as RecordingExportJobEntity['status'])
            : undefined) ?? 'completed',
        output:
          'output' in variant
            ? variant.output
            : {
                bucket: 'approved-recordings',
                objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
                contentType: 'video/mp4',
                sizeBytes: 1234,
                createdAt: now,
              },
      }),
    );

    await expect(
      service.openDownload(
        {
          tenantId: 'tenantId' in variant ? (variant.tenantId as string | undefined) : 'tenant-a',
          principalId:
            'principalId' in variant ? (variant.principalId as string | undefined) : 'principal-1',
          jobId: 'jobId' in variant ? (variant.jobId as string | undefined) : 'job-1',
          allowedCameraIds: variant.allowedCameraIds,
        } as never,
        now,
      ),
    ).rejects.toEqual(new NotFoundException('recording export job not found'));
    expect(storage.openPrivateObjectRead).not.toHaveBeenCalled();
  });

  it('uses the same not-found response for wrong tenant or principal and missing storage output', async () => {
    const { service, storage, findOneExec } = makeService();
    findOneExec.mockResolvedValueOnce(null);
    await expect(
      service.openDownload(
        {
          tenantId: 'wrong-tenant',
          principalId: 'wrong-principal',
          jobId: 'job-1',
          allowedCameraIds: ['cam-1'],
        },
        now,
      ),
    ).rejects.toEqual(new NotFoundException('recording export job not found'));

    findOneExec.mockResolvedValueOnce(
      baseJob({
        status: 'completed',
        output: {
          bucket: 'approved-recordings',
          objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
          contentType: 'video/mp4',
          sizeBytes: 1234,
          createdAt: now,
        },
      }),
    );
    storage.openPrivateObjectRead.mockRejectedValueOnce(new PrivateObjectNotFoundError());
    await expect(
      service.openDownload(
        {
          tenantId: 'tenant-a',
          principalId: 'principal-1',
          jobId: 'job-1',
          allowedCameraIds: ['cam-1'],
        },
        now,
      ),
    ).rejects.toEqual(new NotFoundException('recording export job not found'));
  });

  it.each(['not_started', 'confirmed', 'unknown'] as const)('projects expiry without mutating the job or provider for native writer state %s', async nativeWriteState => {
    const f = makeService(), due = baseJob({ status: 'completed', nativeWriteState, expiresAt: new Date(now.getTime() - 1),
      output: { bucket: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4', contentType: 'video/mp4', sizeBytes: 1234, createdAt: now } });
    const before = JSON.stringify(due); f.findOneExec.mockResolvedValue(due);
    const result = await f.service.read({ tenantId: 'tenant-a', principalId: 'principal-1', jobId: 'job-1', allowedCameraIds: ['cam-1'] }, now);
    expect(result.status).toBe('expired'); expect(result).not.toHaveProperty('output');
    expect(JSON.stringify(due)).toBe(before); expect(f.findOneExec).toHaveBeenCalledTimes(1); expectNoQueryEffects(f);
  });

  it.each([['current camera', ['cam-1']], ['revoked camera', ['cam-2']]] as const)('denies a due download for %s without cleanup or any provider access', async (_case, allowedCameraIds) => {
    const f = makeService(), { service, storage, findOneExec } = f;
    const due = baseJob({
      status: 'completed',
      expiresAt: new Date(now.getTime() - 1),
      output: {
        bucket: 'approved-recordings',
        objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
        contentType: 'video/mp4',
        sizeBytes: 1234,
        createdAt: now,
      },
    });
    findOneExec.mockResolvedValue(due);

    await expect(
      service.openDownload(
        {
          tenantId: 'tenant-a',
          principalId: 'principal-1',
          jobId: 'job-1',
          allowedCameraIds: [...allowedCameraIds],
        },
        now,
      ),
    ).rejects.toEqual(new NotFoundException('recording export job not found'));
    expect(storage.openPrivateObjectRead).not.toHaveBeenCalled();
    expectNoQueryEffects(f);
  });

  it('atomically claims only queued settled work with a hashed lease token', async () => {
    const { service, model, findOneAndUpdate } = makeService();
    findOneAndUpdate.mockImplementation(async (_filter, update) =>
      baseJob({
        status: 'running',
        attemptCount: 1,
        leaseTokenHash: update.$set.leaseTokenHash,
        leaseOwnerHash: update.$set.leaseOwnerHash,
        leaseExpiresAt: update.$set.leaseExpiresAt,
      }),
    );

    const result = await service.claim({ tenantId: 'tenant-a', workerId: 'worker-a' }, now);

    const [filter, update] = findOneAndUpdate.mock.calls[0];
    expect(filter.status).toBe('queued');
    expect(filter.availableAt).toEqual({ $lte: now });
    expect(filter.$or).toBeUndefined();
    expect(filter.$expr).toEqual({ $lt: ['$attemptCount', '$maxAttempts'] });
    expect(update.$inc).toEqual({ attemptCount: 1 });
    expect(update.$set.leaseTokenHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(update.$set.leaseOwnerHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(update.$set.leaseTokenHash).not.toBe(result.job?.claimToken);
    expect(result.job?.source.objectKey).toMatch(/^tenants\/tenant-a\/recordings\//);
    expect(result.job?.outputTarget.objectKey).toMatch(/^tenants\/tenant-a\/recordings\/exports\//);
    expect(JSON.stringify(result.job)).not.toMatch(/signedUrl|https?:\/\//i);
    expect(model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'running',
        leaseExpiresAt: { $lte: now },
      }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'failed' }) }),
    );
  });

  it('discovers tenants with claimable, stale, or due-expiry work for the owner worker', async () => {
    const { service, model, findOneExec } = makeService();
    findOneExec.mockResolvedValue({ tenantId: 'tenant-a' });

    await expect(service.nextWorkerTenant(now)).resolves.toBe('tenant-a');

    const filter = model.findOne.mock.calls[0][0];
    expect(filter.$or).toHaveLength(3);
    expect(JSON.stringify(filter)).toContain('$attemptCount');
    expect(JSON.stringify(filter)).toContain('$maxAttempts');
    expect(JSON.stringify(filter)).toContain('leaseExpiresAt');
    expect(JSON.stringify(filter)).toContain('expiresAt');
  });

  it('completes only an active worker lease after the exact private output object exists', async () => {
    const { service, storage, findOneExec, findOneAndUpdate } = makeService();
    findOneExec.mockResolvedValue(baseJob({ status: 'running', attemptCount: 1 }));
    findOneAndUpdate.mockImplementation(async (_filter, update) =>
      baseJob({ status: 'completed', output: update.$set.output }),
    );

    await expect(
      service.complete(
        {
          tenantId: 'tenant-a',
          workerId: 'worker-a',
          jobId: 'job-1',
          claimToken: 'claim-secret',
          nativeWriteState: 'confirmed',
          sizeBytes: 4096,
          checksumSha256: 'a'.repeat(64),
        },
        now,
      ),
    ).resolves.toEqual({ id: 'job-1', status: 'completed' });

    expect(storage.readStoredObjectMetadata).toHaveBeenCalledWith(expect.objectContaining({ bucketName: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4' }));
    const [filter, update] = findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'job-1',
        status: 'running',
        leaseExpiresAt: { $gt: now },
      }),
    );
    expect(filter.leaseTokenHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(update.$set.output).toEqual(expect.objectContaining({
      bucket: 'approved-recordings',
      objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
      contentType: 'video/mp4',
      sizeBytes: 4096,
      checksumSha256: 'a'.repeat(64),
      createdAt: now,
    }));
    expect(JSON.stringify(update)).not.toContain('claim-secret');
  });

  it('replays only the same committed worker, claim and completion receipt while the row remains valid', async () => {
    const { service, model, storage, findOneAndUpdate } = makeService();
    const input = { tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-1', claimToken: 'claim-secret',
      nativeWriteState: 'confirmed' as const, sizeBytes: 4096, checksumSha256: 'a'.repeat(64) };
    let row = baseJob({ status: 'running', attemptCount: 1 });
    model.findOne.mockImplementation((filter: any) => ({ lean: () => ({ exec: async () => {
      if (filter.status === 'completed') return row.status === 'completed' && row.completionReceipt?.digest === filter['completionReceipt.digest'] &&
        row.expiresAt > now && row.purgeAt > now && !row.purgeId && !row.outputCleanup ? row : null;
      return row.status === 'running' ? row : null;
    } }) }) as never);
    findOneAndUpdate.mockImplementation(async (_filter, update) => {
      row = baseJob({ ...update.$set, status: 'completed' }); return row;
    });
    expect(await service.complete(input, now)).toEqual({ id: 'job-1', status: 'completed' });
    expect(await service.complete(input, now)).toEqual({ id: 'job-1', status: 'completed' });
    expect(storage.readStoredObjectMetadata).toHaveBeenCalledTimes(1);
    for (const changed of [{ claimToken: 'other' }, { workerId: 'other' }, { sizeBytes: 4097 }, { checksumSha256: 'b'.repeat(64) }]) {
      await expect(service.complete({ ...input, ...changed }, now)).rejects.toBeInstanceOf(NotFoundException);
    }
    const receipt = row.completionReceipt;
    row.completionReceipt = undefined;
    await expect(service.complete(input, now)).rejects.toBeInstanceOf(NotFoundException);
    row.completionReceipt = receipt;
    row.expiresAt = now;
    await expect(service.complete(input, now)).rejects.toBeInstanceOf(NotFoundException);
    row.expiresAt = new Date(now.getTime() + 60_000);
    row.purgeId = 'purge';
    await expect(service.complete(input, now)).rejects.toBeInstanceOf(NotFoundException);
    row.purgeId = undefined;
    row.outputCleanup = { state: 'pending' };
    await expect(service.complete(input, now)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('uses current time for the replay query and rejects a completion that expires before it returns', async () => {
    const { service, model, findOneAndUpdate, findOneExec } = makeService();
    const input = { tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-1', claimToken: 'claim-secret',
      nativeWriteState: 'confirmed' as const, sizeBytes: 4096 };
    const expiresAt = new Date(now.getTime() + 2);
    const queryAt = new Date(now.getTime() + 1);
    let row = baseJob({ status: 'running', expiresAt });
    findOneExec.mockResolvedValue(row);
    findOneAndUpdate.mockImplementation(async (_filter, update) => {
      row = baseJob({ ...update.$set, expiresAt });
      return row;
    });
    await service.complete(input, now);

    jest.useFakeTimers({ now });
    try {
      findOneExec.mockResolvedValueOnce(null).mockImplementationOnce(async () => {
        jest.setSystemTime(queryAt);
        return null;
      }).mockImplementationOnce(async () => {
        jest.setSystemTime(expiresAt);
        return row;
      });

      await expect(service.complete(input)).rejects.toBeInstanceOf(NotFoundException);
      expect(model.findOne).toHaveBeenLastCalledWith(expect.objectContaining({
        status: 'completed', expiresAt: { $gt: queryAt }, purgeAt: { $gt: queryAt },
      }));
      expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([undefined, 'unknown'] as const)('retains the original writer fence for unknown failure state %s, even after expiry', async nativeWriteState => {
    const { service, findOneAndUpdate, storage } = makeService();
    findOneAndUpdate.mockResolvedValue(baseJob({ status: 'failed', nativeWriteState: 'unknown', attemptCount: 1 }));
    const result = await service.fail({ tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-1', claimToken: 'original-token',
      retryable: true, code: 'writer_drained', nativeWriteState }, now);
    expect(result.status).toBe('failed');
    const [filter, update] = findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual(expect.objectContaining({ tenantId: 'tenant-a', identityVersion: 1, status: { $in: ['running', 'failed'] } }));
    expect(filter.leaseTokenHash).toMatch(/^sha256:/);
    expect(filter.leaseOwnerHash).toMatch(/^sha256:/);
    expect(filter).not.toHaveProperty('leaseExpiresAt');
    expect(update.$set).toEqual(expect.objectContaining({ nativeWriteState: 'unknown', status: 'failed', failureCode: 'native_write_unknown' }));
    expect(update.$set).not.toHaveProperty('writerDrainedAt');
    expect(update.$unset).toEqual({ writerDrainedAt: '' });
    expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled();
  });

  it('does not treat an unmarked complete call as native settlement proof', async () => {
    const { service, findOneAndUpdate, storage } = makeService();
    findOneAndUpdate.mockResolvedValue(baseJob({ status: 'failed', nativeWriteState: 'unknown' }));
    await expect(service.complete({ tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-1', claimToken: 'original-token', sizeBytes: 4096 }, now))
      .rejects.toBeInstanceOf(ConflictException);
    expect(findOneAndUpdate.mock.calls[0][1].$unset).toEqual({ writerDrainedAt: '' });
    expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled();
  });

  it.each([undefined, 'unknown'] as const)('never uses HEAD404 or old completed cleanup to discard unknown native writer %s', async nativeWriteState => {
    const { service, findExec, model, storage } = makeService();
    const due = baseJob({ nativeWriteState, expiresAt: new Date(now.getTime() - 1), status: 'failed',
      writerDrainedAt: now, outputCleanup: { state: 'completed', completedAt: now } });
    findExec.mockResolvedValue([due]);
    await expect(service.expire({ tenantId: 'tenant-a', workerId: 'worker-a' }, now)).resolves.toEqual({ expired: 0 });
    expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled();
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
    expect(model.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ $set: expect.objectContaining({ outputCleanup: expect.objectContaining({ state: 'blocked', reasonCode: 'native_write_unknown' }) }) }));
    expect(model.deleteOne).not.toHaveBeenCalled();
  });

  it.each(['confirmed', 'not_started'] as const)('accepts only matching original late known-settled acknowledgement %s', async nativeWriteState => {
    const { service, findOneExec, findOneAndUpdate, storage } = makeService();
    findOneExec.mockResolvedValue(baseJob({ status: 'failed', nativeWriteState: 'unknown', purgeId: 'purge-1', leaseExpiresAt: new Date(now.getTime() - 1) }));
    findOneAndUpdate.mockResolvedValue(baseJob({ status: 'failed', nativeWriteState }));
    await service.fail({ tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-1', claimToken: 'original-token', retryable: false, code: 'writer_drained', nativeWriteState }, now);
    const [filter, update] = findOneAndUpdate.mock.calls[0];
    expect(filter.leaseTokenHash).toMatch(/^sha256:/);
    expect(filter.leaseOwnerHash).toMatch(/^sha256:/);
    expect(update.$set).toEqual(expect.objectContaining({ writerDrainedAt: now, nativeWriteState }));
    expect(update.$unset).toHaveProperty('leaseTokenHash');
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
  });

  it('renews only an active matching lease without rotating or exposing its token', async () => {
    const { service, findOneAndUpdate } = makeService();
    findOneAndUpdate.mockImplementation(async (_filter, update) =>
      baseJob({
        status: 'running',
        leaseExpiresAt: update.$set.leaseExpiresAt,
      }),
    );

    const result = await service.renew(
      {
        tenantId: 'tenant-a',
        workerId: 'worker-a',
        jobId: 'job-1',
        claimToken: 'claim-secret',
      },
      now,
    );

    const [filter, update] = findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'job-1',
        status: 'running',
        leaseExpiresAt: { $gt: now },
      }),
    );
    expect(filter.leaseTokenHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(update.$push.auditTrail).toEqual(
      expect.objectContaining({ event: 'lease_renewed', actorType: 'worker' }),
    );
    expect(result).toEqual(expect.objectContaining({ id: 'job-1', status: 'running' }));
    expect(JSON.stringify(result)).not.toContain('claim-secret');
  });

  it('queues retryable failures with backoff and redacts secrets from durable failure/audit state', async () => {
    process.env.RECORDING_EXPORT_RETRY_BASE_SECONDS = '10';
    const { service, findOneExec, findOneAndUpdate } = makeService();
    findOneExec.mockResolvedValue(baseJob({ status: 'running', attemptCount: 1 }));
    findOneAndUpdate.mockImplementation(async (_filter, update) =>
      baseJob({
        status: update.$set.status,
        attemptCount: 1,
        availableAt: update.$set.availableAt,
      }),
    );

    const result = await service.fail(
      {
        tenantId: 'tenant-a',
        workerId: 'worker-a',
        jobId: 'job-1',
        claimToken: 'claim-secret',
        retryable: true,
        nativeWriteState: 'not_started',
        code: 'provider timeout',
        message:
          'GET https://storage.googleapis.com/b/o?X-Goog-Signature=raw Bearer abc.def token=top-secret',
      },
      now,
    );

    const update = findOneAndUpdate.mock.calls[0][1];
    expect(result).toEqual(
      expect.objectContaining({
        status: 'queued',
        availableAt: new Date(now.getTime() + 10_000),
      }),
    );
    expect(update.$set.failureCode).toBe('provider_timeout');
    expect(update.$set.failureMessage).toContain('?[REDACTED]');
    expect(update.$set.failureMessage).toContain('Bearer [REDACTED]');
    expect(update.$set.failureMessage).toContain('token=[REDACTED]');
    expect(update.$set.failureMessage).not.toMatch(/raw|abc\.def|top-secret/);
    expect(update.$push.auditTrail).toEqual(
      expect.objectContaining({ event: 'retry_queued', reasonCode: 'provider_timeout' }),
    );
  });

  it('ends retryable work as failed when the attempt budget is exhausted', async () => {
    const { service, findOneExec, findOneAndUpdate } = makeService();
    findOneExec.mockResolvedValue(baseJob({ status: 'running', attemptCount: 3, maxAttempts: 3 }));
    findOneAndUpdate.mockImplementation(async (_filter, update) =>
      baseJob({ status: update.$set.status, attemptCount: 3, maxAttempts: 3 }),
    );

    await expect(
      service.fail(
        {
          tenantId: 'tenant-a',
          workerId: 'worker-a',
          jobId: 'job-1',
          claimToken: 'claim-secret',
          retryable: true,
          nativeWriteState: 'not_started',
          code: 'timeout',
        },
        now,
      ),
    ).resolves.toEqual(
      expect.objectContaining({ status: 'failed', attemptCount: 3, maxAttempts: 3 }),
    );
    expect(findOneAndUpdate.mock.calls[0][1].$set).toEqual(
      expect.objectContaining({ status: 'failed', failedAt: now }),
    );
  });

  it('expires due jobs, deletes only their exact approved output object, and keeps audit state', async () => {
    const { service, storage, findExec, findOneAndUpdate } = makeService();
    const due = baseJob({
      status: 'completed',
      expiresAt: new Date(now.getTime() - 1),
      output: {
        bucket: 'approved-recordings',
        objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4',
        contentType: 'video/mp4',
        sizeBytes: 100,
        createdAt: new Date(now.getTime() - 10_000),
      },
    });
    findExec.mockResolvedValue([due]);
    findOneAndUpdate.mockImplementation(async (_filter, update) =>
      baseJob({ status: 'expired', expiresAt: due.expiresAt, expiredAt: update.$set.expiredAt }),
    );

    await expect(
      service.expire({ tenantId: 'tenant-a', workerId: 'worker-a', limit: 10 }, now),
    ).resolves.toEqual({ expired: 1 });
    expect(storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ bucketName: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4', version: '12345' }));
    expect(findOneAndUpdate.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'expired', expiredAt: now }),
        $push: {
          auditTrail: expect.objectContaining({ event: 'expired', actorType: 'worker' }),
        },
      }),
    );
  });

  it('lets the existing worker claim path discover and dispose expired output without a principal query', async () => {
    const { service, storage, model, findExec, findOneExec, findOneAndUpdate } = makeService();
    const due = baseJob({ status: 'completed', nativeWriteState: 'confirmed', expiresAt: new Date(now.getTime() - 1),
      output: { bucket: 'approved-recordings', objectKey: 'tenants/tenant-a/recordings/exports/job-1/rec-1.mp4', contentType: 'video/mp4', sizeBytes: 1234, createdAt: now } });
    findOneExec.mockResolvedValue({ tenantId: 'tenant-a' }); findExec.mockResolvedValue([due]);
    findOneAndUpdate.mockImplementation(async (_filter, update) => update.$set?.status === 'expired' ? { ...due, status: 'expired', expiredAt: now } : null);
    const tenantId = await service.nextWorkerTenant(now);
    expect(tenantId).toBe('tenant-a');
    expect(model.findOne.mock.calls[0][0].$or[0].$and).toEqual(expect.arrayContaining([{ expiresAt: { $lte: now } }, { status: { $ne: 'expired' } }]));
    await expect(service.claim({ tenantId: tenantId!, workerId: 'expiry-worker' }, now)).resolves.toEqual({ job: null });
    expect(storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ version: '12345', bucketName: 'approved-recordings', objectKey: due.outputObjectKey }));
    expect(findOneAndUpdate.mock.calls[0][1].$push.auditTrail).toEqual(expect.objectContaining({ event: 'expired', actorType: 'worker' }));
    expect(findOneAndUpdate.mock.calls[1][0]).toEqual(expect.objectContaining({ status: 'queued', expiresAt: { $gt: now } }));
    expect(model.deleteOne).not.toHaveBeenCalled();
  });

  it('sanitizes audit text without retaining signed query parameters or credentials', () => {
    const sanitized = sanitizeRecordingExportAuditText(
      `https://storage.googleapis.com/b/o?X-Goog-Credential=cred&X-Goog-Signature=sig authorization=secret ${'x'.repeat(400)}`,
    );
    expect(sanitized).toContain('?[REDACTED]');
    expect(sanitized).toContain('authorization=[REDACTED]');
    expect(sanitized).not.toMatch(/Credential=cred|Signature=sig|authorization=secret/);
    expect(sanitized?.length).toBeLessThanOrEqual(240);
  });

  it.each(['held', 'unknown'])('keeps the exact output recovery binding when provider retention is %s', async state => {
    const { service, storage, model, findExec, findOneAndUpdate } = makeService();
    findExec.mockResolvedValue([baseJob({ status: 'completed', expiresAt: new Date(now.getTime() - 1) })]);
    storage.inspectStoredObjectRetention.mockResolvedValue({ state });
    await expect(service.expire({ tenantId: 'tenant-a', workerId: 'worker-a' }, now)).resolves.toEqual({ expired: 0 });
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
    expect(findOneAndUpdate).not.toHaveBeenCalled();
    expect(model.updateOne).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ $set: expect.objectContaining({ outputCleanup: expect.objectContaining({ state: 'blocked', reference: expect.objectContaining({ version: '12345' }), nextAttemptAt: new Date(now.getTime() + 60000) }) }) }));
  });

  it('persists the immutable version before deletion and retains it after a provider failure', async () => {
    const { service, storage, model, findExec, findOneAndUpdate } = makeService();
    findExec.mockResolvedValue([baseJob({ status: 'completed', expiresAt: new Date(now.getTime() - 1) })]);
    storage.deleteStoredObject.mockRejectedValue({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
    await expect(service.expire({ tenantId: 'tenant-a', workerId: 'worker-a' }, now)).resolves.toEqual({ expired: 0 });
    expect(model.updateOne.mock.invocationCallOrder[0]).toBeLessThan(storage.deleteStoredObject.mock.invocationCallOrder[0]);
    expect(model.updateOne).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ $set: expect.objectContaining({ outputCleanup: expect.objectContaining({ state: 'blocked', reference: expect.objectContaining({ version: '12345' }) }) }) }));
    expect(findOneAndUpdate).not.toHaveBeenCalled();
    expect(model.deleteOne).not.toHaveBeenCalled();
  });

  it('does not infer a drained writer from lease expiry', async () => {
    const { service, storage, findExec } = makeService();
    findExec.mockResolvedValue([baseJob({ status: 'running', expiresAt: new Date(now.getTime() - 1), leaseExpiresAt: new Date(now.getTime() - 1000) })]);
    await expect(service.expire({ tenantId: 'tenant-a', workerId: 'worker-a' }, now)).resolves.toEqual({ expired: 0 });
    expect(storage.readStoredObjectMetadata).not.toHaveBeenCalled();
    expect(storage.deleteStoredObject).not.toHaveBeenCalled();
  });

  it('rejects a selected interval without authoritative capture mapping before creating a job', async () => {
    const { service, model } = makeService();
    await expect(service.request({ tenantId: 'tenant-a', principalId: 'principal-1', recordingId: 'rec-1', idempotencyKey: 'range-1', selectedInterval: { from: 1, to: 1000 } }, now)).rejects.toThrow('authoritative capture');
    expect(model.create).not.toHaveBeenCalled();
  });
});
