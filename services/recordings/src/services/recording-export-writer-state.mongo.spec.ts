import { createHash, randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { RecordingExportJobEntity, RecordingExportJobSchema } from '../models/recording-export-job.model';
import { RecordingExportJobsService } from './recording-export-jobs.service';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('Recording export native writer actual Mongo recovery fence', () => {
  jest.setTimeout(30000);
  async function fixture(expired = true) {
    const db = await createConnection(uri!, { dbName: `export_writer_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const jobs = db.model(RecordingExportJobEntity.name, RecordingExportJobSchema); await jobs.init();
    const now = new Date();
    const hash = (...values: string[]) => `sha256:${createHash('sha256').update(values.join('\0')).digest('hex')}`;
    // Use the owner hash implementation, including its namespace and canonical encoding.
    const storage = { storedObjectCapabilities: jest.fn(() => ({ immutableVersions: true, manualDelete: true })),
      readStoredObjectMetadata: jest.fn().mockRejectedValue(Object.assign(new Error(), { code: 'STORAGE_OBJECT_MISSING' })),
      deleteStoredObject: jest.fn(), inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })) };
    const auth = { assertTenantWriteAllowed: jest.fn(async () => undefined), assertPurgeAllowed: jest.fn(async () => undefined) };
    const service = () => new RecordingExportJobsService(jobs, {} as never, storage as never, auth as never);
    const owner = service() as unknown as { hashBinding: (...values: string[]) => string };
    const tokenHash = owner.hashBinding('lease', 'tenant-a', 'original-token'), workerHash = owner.hashBinding('worker', 'tenant-a', 'worker-a');
    await jobs.create({ identityVersion: 1, id: 'job-a', tenantId: 'tenant-a', principalBindingHash: hash('principal'), recordingId: 'rec-a', cameraId: 'camera-a',
      idempotencyKeyHash: hash('key'), requestFingerprint: hash('request'), sourceBucket: 'original', sourceObjectKey: 'tenants/tenant-a/recordings/camera-a/rec-a.mp4',
      outputBucket: 'original', outputObjectKey: 'tenants/tenant-a/recordings/exports/job-a/rec-a.mp4', status: 'running', nativeWriteState: 'unknown',
      attemptCount: 1, maxAttempts: 3, availableAt: now, expiresAt: new Date(now.getTime() + (expired ? -1000 : 30000)), purgeAt: new Date(now.getTime() + 60000),
      leaseTokenHash: tokenHash, leaseOwnerHash: workerHash, leaseExpiresAt: new Date(now.getTime() + (expired ? -500 : 10000)), auditTrail: [], createdAt: now, updatedAt: now });
    return { jobs, storage, service, now, tokenHash, workerHash, close: async () => { await db.dropDatabase(); await db.close(); } };
  }

  it('keeps unknown native writer across restart and rejects another claim or HEAD404 disposal', async () => {
    const f = await fixture(); try {
      await f.service().fail({ tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-a', claimToken: 'original-token', retryable: true, code: 'writer_drained' }, f.now);
      const saved = await f.jobs.findOne({ id: 'job-a' }).lean().exec();
      expect(saved).toMatchObject({ status: 'failed', nativeWriteState: 'unknown', leaseTokenHash: f.tokenHash, leaseOwnerHash: f.workerHash });
      expect(saved?.writerDrainedAt).toBeUndefined();
      expect(await f.service().claim({ tenantId: 'tenant-a', workerId: 'other-worker' }, f.now)).toEqual({ job: null });
      expect(await f.service().purgeTenant('tenant-a', 'purge-a')).toEqual({ deleted: 0, complete: false });
      expect(await f.jobs.countDocuments({ id: 'job-a' })).toBe(1);
      expect(f.storage.readStoredObjectMetadata).not.toHaveBeenCalled();
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
      await expect(f.service().fail({ tenantId: 'tenant-a', workerId: 'other-worker', jobId: 'job-a', claimToken: 'original-token', retryable: false, nativeWriteState: 'confirmed', code: 'writer_drained' }, f.now)).rejects.toThrow();
    } finally { await f.close(); }
  });

  it('allows only original known-settled late acknowledgement then idempotent absence cleanup', async () => {
    const f = await fixture(); try {
      await f.service().fail({ tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-a', claimToken: 'original-token', retryable: false, nativeWriteState: 'not_started', code: 'writer_drained' }, f.now);
      expect(await f.jobs.findOne({ id: 'job-a' }).lean().exec()).toMatchObject({ nativeWriteState: 'not_started', writerDrainedAt: f.now });
      expect((await f.jobs.findOne({ id: 'job-a' }).lean().exec())?.leaseTokenHash).toBeUndefined();
      expect(await f.service().purgeTenant('tenant-a', 'purge-a')).toEqual({ deleted: 1, complete: true });
      expect(await f.jobs.countDocuments({ id: 'job-a' })).toBe(0);
    } finally { await f.close(); }
  });

  it('recovers one persisted completion through a fresh owner after a metadata interruption and denies changed or expired replay', async () => {
    const f = await fixture(false);
    try {
      const input = { tenantId: 'tenant-a', workerId: 'worker-a', jobId: 'job-a', claimToken: 'original-token',
        nativeWriteState: 'confirmed' as const, sizeBytes: 4096 };
      const unavailable = Object.assign(new Error('temporary metadata outage'), { code: 'ECONNRESET' });
      f.storage.readStoredObjectMetadata.mockRejectedValueOnce(unavailable).mockResolvedValueOnce({
        version: '12345', immutableVersion: true, sizeBytes: input.sizeBytes, contentType: 'video/mp4',
      });
      await expect(f.service().complete(input, f.now)).rejects.toBe(unavailable);
      expect(await f.jobs.findOne({ id: 'job-a' }).lean().exec()).toMatchObject({
        status: 'running', leaseTokenHash: f.tokenHash,
      });

      // Discard the successful call's response and replay it through a fresh owner instance.
      await f.service().complete(input, f.now);
      const restarted = f.service();
      await expect(restarted.complete(input, f.now)).resolves.toEqual({ id: 'job-a', status: 'completed' });
      for (const changed of [{ tenantId: 'tenant-b' }, { workerId: 'other-worker' }, { claimToken: 'wrong-token' }, { sizeBytes: 4097 }]) {
        await expect(restarted.complete({ ...input, ...changed }, f.now)).rejects.toMatchObject({ status: 404 });
      }
      await expect(restarted.complete(input, new Date(f.now.getTime() + 30000))).rejects.toMatchObject({ status: 404 });
      expect(f.storage.readStoredObjectMetadata).toHaveBeenCalledTimes(2);
      const saved = await f.jobs.findOne({ id: 'job-a' }).lean().exec();
      expect(saved).toMatchObject({ status: 'completed', outputReference: { tenantId: 'tenant-a', cameraId: 'camera-a', version: '12345' } });
      expect(saved?.leaseTokenHash).toBeUndefined();
      expect(saved?.auditTrail.filter(event => event.event === 'completed')).toHaveLength(1);
    } finally { await f.close(); }
  });
});
