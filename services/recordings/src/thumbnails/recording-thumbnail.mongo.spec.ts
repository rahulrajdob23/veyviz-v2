import { randomUUID, createHash } from 'node:crypto';
import { createConnection } from 'mongoose';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { RecordingThumbnailJobEntity, RecordingThumbnailJobSchema } from './recording-thumbnail-job.model';
import { RecordingSiteWriteBarrierEntity, RecordingSiteWriteBarrierSchema } from '../models/recording-site-write-barrier.model';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import { RecordingThumbnailService } from './recording-thumbnail.service';
import { RecordingDeletionIntentEntity, RecordingDeletionIntentSchema } from '../models/recording-deletion-intent.model';
import { RecordingRetentionPolicyEntity, RecordingRetentionPolicySchema } from '../models/recording-retention-policy.model';
import { RecordingStorageError } from '../storage/object-storage';
import { RecordingCleanupService } from '../retention/recording-cleanup.service';
const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('durable background thumbnails with actual Mongo owner transactions', () => {
  jest.setTimeout(30000);
  beforeEach(() => { process.env.RECORDING_THUMBNAIL_WORKER_ENABLED = 'true'; jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 })); });
  afterEach(() => { delete process.env.RECORDING_THUMBNAIL_WORKER_ENABLED; jest.restoreAllMocks(); });
  async function fixture() {
    const db = await createConnection(uri!, { dbName: `thumbnail_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const recordings = db.model(RecordingEntity.name, RecordingSchema), jobs = db.model(RecordingThumbnailJobEntity.name, RecordingThumbnailJobSchema),
      barriers = db.model(RecordingSiteWriteBarrierEntity.name, RecordingSiteWriteBarrierSchema), intents = db.model(RecordingDeletionIntentEntity.name, RecordingDeletionIntentSchema), policies = db.model(RecordingRetentionPolicyEntity.name, RecordingRetentionPolicySchema);
    await Promise.all([recordings.init(), jobs.init(), barriers.init(), intents.init(), policies.init()]);
    const authority = { assertActor: jest.fn(), assertAllowed: jest.fn(async () => undefined), assertTenantWriteAllowed: jest.fn(async () => undefined), assertPurgeAllowed: jest.fn(async () => undefined) };
    const writes = new RecordingSiteWriteBarrierService(barriers, authority as never), bytes = Buffer.from([255,216,255,217]);
    const nativeReceipt = (session: any, input: any) => ({ nativeWriteSettled: true, protocol: session.protocol, bindingHash: input.bindingHash, sessionHash: session.sessionHash,
      sizeBytes: input.expectedSizeBytes, contentType: input.expectedContentType, md5Base64: input.md5Base64, version: '17', timeCreated: new Date().toISOString() });
    const storage = { storedObjectCapabilities: jest.fn(() => ({ immutableVersions: true, verifiedUpload: true, manualDelete: true })),
      createNativeUploadSession: jest.fn(async (_object: unknown, input: any) => ({ url: 'https://upload.invalid/native', method: 'PUT', headers: {}, exp: input.expiresAt,
        session: { version: 1, protocol: 's3-multipart-single-v1', bindingHash: input.bindingHash, sessionHash: `sha256:${'1'.repeat(64)}`, targetHash: `sha256:${'2'.repeat(64)}`, nonce: randomUUID(), uploadId: 'fixture-private-id' } })),
      completeNativeUploadSession: jest.fn(async (_object: unknown, session: any, input: any) => nativeReceipt(session, input)),
      reconcileNativeUploadSession: jest.fn(async (_object: unknown, session: any, input: any) => nativeReceipt(session, input)), abortNativeUploadSession: jest.fn(),
      inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })), deleteStoredObject: jest.fn(async () => undefined),
      readStoredObjectMetadata: jest.fn(async (reference: any) => ({ immutableVersion: true, version: reference.version, sizeBytes: reference.objectKey.endsWith('.jpg') ? 4 : 10 })) };
    const service = () => new RecordingThumbnailService(jobs, recordings, storage as never, writes, authority as never);
    const row = (await recordings.create({ id: 'recording', tenantId: 'tenant', cameraId: 'camera', siteId: 'site', identityVersion: 1, tStart: 1, tEnd: 2,
      vaultKey: 'tenants/tenant/recordings/camera/recording/unique/clip.mp4', storageProvider: 's3', storageBindingId: 'binding', storageBindingRevision: 'r1', storageObjectVersion: '7', sizeBytes: 10 })).toObject();
    const admit = () => writes.withActiveWrite('tenant', 'site', session => service().admit(row, session));
    const renderer = { render: jest.fn(async () => ({ bytes, md5Base64: createHash('md5').update(bytes).digest('base64') })) };
    const cleanup = new RecordingCleanupService(recordings, intents, policies, storage as never, authority as never, { assertSourceDeleteAllowed: async () => undefined } as never);
    const actor = () => ({ principalId: 'human', assertion: 'test-proof', idempotencyKey: randomUUID(), authorizedUntil: Date.now() + 29000 });
    return { db, recordings, jobs, storage, authority, service, writes, row, admit, renderer, cleanup, actor, close: async () => { await db.dropDatabase(); await db.close(); } };
  }
  it('rolls job admission and its recording fence back in the same owner transaction', async () => {
    const f = await fixture(); try {
      await expect(f.writes.withActiveWrite('tenant', 'site', async session => { await f.service().admit(f.row, session); throw new Error('rollback'); })).rejects.toThrow('rollback');
      expect(await f.jobs.countDocuments()).toBe(0); expect((await f.recordings.findOne({ id: 'recording' }).lean().exec())?.thumbnailJobId).toBeUndefined();
    } finally { await f.close(); }
  });
  it('persists native descriptor and active source fence before PUT, then publishes only its settled native version', async () => {
    const f = await fixture(); try {
      await f.admit(); jest.mocked(fetch).mockImplementationOnce(async () => {
        expect(await f.jobs.findOne().lean().exec()).toMatchObject({ stage: 'uploading', nativeSession: { uploadId: 'fixture-private-id' } });
        expect(await f.recordings.findOne().lean().exec()).toMatchObject({ thumbnailWriteFence: 'active' }); return new Response(null, { status: 200 });
      });
      expect(await f.service().runNext(f.renderer as never)).toBe(true);
      expect(await f.recordings.findOne().lean().exec()).toMatchObject({ thumbnailWriteFence: 'settled', thumbnailReference: { version: '17', bindingRevision: 'r1' } });
      expect(await f.jobs.findOne().lean().exec()).toMatchObject({ state: 'completed', stage: 'settled', output: { version: '17' } });
      expect(JSON.stringify(await f.jobs.findOne().lean().exec())).not.toContain('https://upload.invalid');
    } finally { await f.close(); }
  });
  it('keeps an ambiguous native PUT across restart, blocks source deletion, and reconciles without another PUT or native completion', async () => {
    const f = await fixture(); try {
      await f.admit(); jest.mocked(fetch).mockRejectedValueOnce(new Error('response lost'));
      expect(await f.service().runNext(f.renderer as never)).toBe(false);
      const current = (await f.recordings.findOne().lean().exec())!;
      expect(await f.cleanup.remove(current, { mode: 'manual', actor: f.actor() })).toMatchObject({ status: 'pending', reasonCode: 'THUMBNAIL_WRITER_PENDING' });
      expect(await f.jobs.findOne().lean().exec()).toMatchObject({ state: 'pending', stage: 'uploading' });
      await f.jobs.updateMany({}, { $unset: { nextAttemptAt: 1 } }).exec();
      expect(await f.service().runNext(f.renderer as never)).toBe(true);
      expect(f.storage.createNativeUploadSession).toHaveBeenCalledTimes(1); expect(fetch).toHaveBeenCalledTimes(1);
      expect(f.storage.completeNativeUploadSession).not.toHaveBeenCalled(); expect(f.storage.reconcileNativeUploadSession).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });
  it('lets cleanup win against a queued job without any background source read or native write', async () => {
    const f = await fixture(); try {
      await f.admit(); const current = (await f.recordings.findOne().lean().exec())!;
      expect(await f.cleanup.remove(current, { mode: 'manual', actor: f.actor() })).toMatchObject({ deleted: true });
      expect(await f.service().runNext(f.renderer as never)).toBe(false);
      expect(f.renderer.render).not.toHaveBeenCalled(); expect(f.storage.createNativeUploadSession).not.toHaveBeenCalled();
      await f.service().prepareTenantPurge('tenant', 'purge'); expect(await f.service().finishTenantPurge('tenant', 'purge')).toBe(1);
    } finally { await f.close(); }
  });
  it('atomically refuses cleanup if a background claim races the earlier source snapshot', async () => {
    const f = await fixture(); let release!: () => void;
    try {
      await f.admit(); const snapshot = (await f.recordings.findOne().lean().exec())!;
      let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
      const render = f.renderer.render.getMockImplementation()!;
      f.renderer.render.mockImplementationOnce(async () => { entered(); await held; return render(); });
      const work = f.service().runNext(f.renderer as never); await started;
      expect(await f.cleanup.remove(snapshot, { mode: 'manual', actor: f.actor() })).toMatchObject({ deleted: false, status: 'blocked', reasonCode: 'RECORDING_CHANGED' });
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(await f.recordings.countDocuments()).toBe(1);
      release(); await work;
    } finally { release?.(); await f.close(); }
  });
  it('releases a pre-native derivation failure so manual deletion is not held by an output that was never written', async () => {
    const f = await fixture(); try {
      await f.admit(); f.renderer.render.mockRejectedValueOnce(new Error('source unsupported'));
      expect(await f.service().runNext(f.renderer as never)).toBe(false);
      const row = (await f.recordings.findOne().lean().exec())!;
      expect(row.thumbnailWriteFence).toBe('not_started'); expect(await f.jobs.findOne().lean().exec()).toMatchObject({ state: 'queued', stage: 'none' });
      expect(await f.cleanup.remove(row, { mode: 'manual', actor: f.actor() })).toMatchObject({ deleted: true });
      expect(f.storage.createNativeUploadSession).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });
  it('cannot let a stalled old pre-native release clear a newer worker fence after lease takeover', async () => {
    const f = await fixture(); let releaseOld!: () => void, releaseNew!: () => void;
    try {
      await f.admit();
      const actual = f.writes.withActiveWrite.bind(f.writes); let calls = 0, oldReady!: () => void, newReady!: () => void;
      const oldAtRelease = new Promise<void>(resolve => { oldReady = resolve; }), oldHold = new Promise<void>(resolve => { releaseOld = resolve; }),
        newAtRender = new Promise<void>(resolve => { newReady = resolve; }), newHold = new Promise<void>(resolve => { releaseNew = resolve; });
      jest.spyOn(f.writes, 'withActiveWrite').mockImplementation(async (tenant, site, write) => {
        calls += 1; if (calls === 2) { oldReady(); await oldHold; } return actual(tenant, site, write);
      });
      const oldRenderer = { render: jest.fn(async () => { throw new Error('before native'); }) };
      const old = f.service().runNext(oldRenderer as never); await oldAtRelease;
      const originalToken = (await f.jobs.findOne().lean().exec())!.leaseToken;
      await f.jobs.updateOne({}, { $set: { leaseExpiresAt: new Date(0) } }).exec();
      const render = f.renderer.render.getMockImplementation()!;
      f.renderer.render.mockImplementationOnce(async () => { newReady(); await newHold; return render(); });
      const newer = f.service().runNext(f.renderer as never); await newAtRender;
      expect((await f.jobs.findOne().lean().exec())!.leaseToken).not.toBe(originalToken);
      releaseOld(); expect(await old).toBe(false);
      const row = (await f.recordings.findOne().lean().exec())!; expect(row.thumbnailWriteFence).toBe('active');
      expect(await f.cleanup.remove(row, { mode: 'manual', actor: f.actor() })).toMatchObject({ reasonCode: 'THUMBNAIL_WRITER_PENDING' });
      releaseNew(); expect(await newer).toBe(true);
    } finally { releaseOld?.(); releaseNew?.(); await f.close(); }
  });

  it('has future-only explicit feature admission and does not backfill existing rows when disabled', async () => {
    const f = await fixture(); try {
      process.env.RECORDING_THUMBNAIL_WORKER_ENABLED = 'false'; await f.admit();
      expect(await f.jobs.countDocuments()).toBe(0); expect((await f.recordings.findOne().lean().exec())?.thumbnailJobId).toBeUndefined();
      expect(f.storage.createNativeUploadSession).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  it('retains a settled output if its publication CAS fails', async () => {
    const f = await fixture(); try {
      await f.admit(); f.storage.completeNativeUploadSession.mockImplementationOnce(async (_object: unknown, session: any, input: any) => {
        await f.recordings.updateOne({}, { $set: { vaultKey: 'changed' } }).exec();
        return { nativeWriteSettled: true, protocol: session.protocol, bindingHash: input.bindingHash, sessionHash: session.sessionHash, sizeBytes: 4, contentType: 'image/jpeg', md5Base64: input.md5Base64, version: '17', timeCreated: new Date().toISOString() };
      });
      expect(await f.service().runNext(f.renderer as never)).toBe(false);
      expect(await f.jobs.findOne().lean().exec()).toMatchObject({ state: 'pending', stage: 'settled', output: { version: '17' } });
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });
  it('retains original and replacement output versions without deleting a replaced current head', async () => {
    const f = await fixture(); try {
      await f.admit(); await f.service().runNext(f.renderer as never);
      f.storage.readStoredObjectMetadata.mockImplementation(async (reference: any) => ({ immutableVersion: true, version: reference.version ?? '18', sizeBytes: 4 }));
      await expect(f.service().prepareTenantPurge('tenant', 'purge')).rejects.toThrow('thumbnail cleanup pending');
      expect(await f.jobs.findOne().lean().exec()).toMatchObject({ state: 'completed', stage: 'settled', output: { version: '17' }, outputReplacement: { version: '18' } });
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
      await expect(f.service().prepareTenantPurge('tenant', 'purge')).rejects.toThrow(); expect(await f.jobs.countDocuments()).toBe(1);
    } finally { await f.close(); }
  });
  it('keeps the settled reference across unknown post-delete head and a replacement observed after restart', async () => {
    const f = await fixture(); try {
      await f.admit(); await f.service().runNext(f.renderer as never); let deleted = false;
      f.storage.deleteStoredObject.mockImplementation(async () => { deleted = true; });
      f.storage.readStoredObjectMetadata.mockImplementation(async (reference: any) => {
        if (!deleted) return { immutableVersion: true, version: '17', sizeBytes: 4 };
        if (reference.version) throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
        throw new Error('head unavailable');
      });
      await expect(f.service().prepareTenantPurge('tenant', 'purge')).rejects.toThrow('thumbnail cleanup pending');
      expect(await f.jobs.findOne().lean().exec()).toMatchObject({ stage: 'settled', output: { version: '17' } });
      f.storage.readStoredObjectMetadata.mockImplementation(async (reference: any) => {
        if (reference.version === '17') throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
        return { immutableVersion: true, version: '18', sizeBytes: 4 };
      });
      await expect(f.service().prepareTenantPurge('tenant', 'purge')).rejects.toThrow();
      expect(f.storage.deleteStoredObject).toHaveBeenCalledTimes(1);
      expect(await f.jobs.findOne().lean().exec()).toMatchObject({ output: { version: '17' }, outputReplacement: { version: '18' } });
    } finally { await f.close(); }
  });
  it('marks disposal only after exact native version and unversioned head are both absent', async () => {
    const f = await fixture(); try {
      await f.admit(); await f.service().runNext(f.renderer as never); let exists = true;
      f.storage.readStoredObjectMetadata.mockImplementation(async () => { if (!exists) throw new RecordingStorageError('STORAGE_OBJECT_MISSING'); return { immutableVersion: true, version: '17', sizeBytes: 4 }; });
      f.storage.deleteStoredObject.mockImplementation(async () => { exists = false; });
      await f.service().prepareTenantPurge('tenant', 'purge');
      expect(await f.jobs.findOne().lean().exec()).toMatchObject({ state: 'disposed', output: { version: '17' } });
      await expect(f.service().finishTenantPurge('tenant', 'purge')).rejects.toThrow(); // Original owner row remains.
      await f.recordings.deleteMany({ tenantId: 'tenant' }).exec();
      expect(await f.service().finishTenantPurge('tenant', 'purge')).toBe(1); expect(await f.jobs.countDocuments()).toBe(0);
    } finally { await f.close(); }
  });

  it('never repeats an uncertain completion or overlaps it with purge abort', async () => {
    const f = await fixture(); try {
      await f.admit(); f.storage.completeNativeUploadSession.mockRejectedValueOnce(new Error('completion lost'));
      await f.service().runNext(f.renderer as never);
      f.storage.reconcileNativeUploadSession.mockRejectedValue(new Error('native state unavailable'));
      await expect(f.service().prepareTenantPurge('tenant', 'purge')).rejects.toThrow('thumbnail cleanup pending');
      expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled(); expect(await f.jobs.countDocuments()).toBe(1);
      expect(await f.recordings.countDocuments()).toBe(1);
    } finally { await f.close(); }
  });
});
