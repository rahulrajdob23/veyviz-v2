import { randomUUID, createHash } from 'node:crypto';
import { appendFileSync, readFileSync, lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { createConnection, type Connection, type Model } from 'mongoose';
import { RecordingUploadRequestSchema } from '@veyviz/contracts/dist/recording-upload-grant';
import { RecordingUploadGrantEntity, RecordingUploadGrantSchema } from '../uploads/recording-upload-grant.model';
import { RecordingUploadGrantService } from '../uploads/recording-upload-grant.service';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { RecordingDeletionIntentEntity, RecordingDeletionIntentSchema } from '../models/recording-deletion-intent.model';
import { RecordingRetentionPolicyEntity, RecordingRetentionPolicySchema } from '../models/recording-retention-policy.model';
import { RecordingSiteWriteBarrierEntity, RecordingSiteWriteBarrierSchema } from '../models/recording-site-write-barrier.model';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import { RecordingExportJobEntity, RecordingExportJobSchema } from '../models/recording-export-job.model';
import { RecordingExportJobsService } from '../services/recording-export-jobs.service';
import { RecordingCleanupService } from '../retention/recording-cleanup.service';
import { RecordingThumbnailJobEntity, RecordingThumbnailJobSchema } from '../thumbnails/recording-thumbnail-job.model';
import { RecordingThumbnailService } from '../thumbnails/recording-thumbnail.service';
import { RecordingStorageError } from '../storage/object-storage';

const privateRoot = '/run/veyviz-private/capture-predicate-owner';
const phase = process.env.RECORDINGS_RECOVERY_PHASE;
const build = process.env.BUILD_ID ?? '';
const md5 = 'AAAAAAAAAAAAAAAAAAAAAA==';
const ledgerPath = `${privateRoot}/recordings-recovery-mongo-native-calls.jsonl`;
function record(tenant: string, operation: string) { appendFileSync(ledgerPath, JSON.stringify({ tenant, operation }) + '\n', { mode: 0o600 }); }
function calls(tenant: string, operation: string) { return readFileSync(ledgerPath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(x => x.tenant === tenant && x.operation === operation).length; }
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Executed three times by the root's serial Cloud steps, with real server restarts between phases.
// Provider functions below are explicit instrumentation stubs; this proves DB recovery, not provider durability.
describe(`Recordings full database process recovery: ${phase}`, () => {
  jest.setTimeout(60000);
  let db: Connection, completedCases = 0;
  const authority = { assertActor: jest.fn(), assertAllowed: jest.fn(async () => undefined), assertTenantWriteAllowed: jest.fn(async () => undefined), assertPurgeAllowed: jest.fn(async () => undefined) };
  beforeAll(async () => {
    if (process.platform !== 'linux' || process.env.RECORDINGS_CLOUD_FIXTURE !== '1' || process.env.RECORDINGS_RECOVERY_FIXTURE !== '1' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(build) || !['prepare', 'verify-graceful', 'verify-crash'].includes(phase ?? '')) throw new Error('Owned Cloud recovery phase required');
    if (lstatSync(privateRoot).isSymbolicLink() || realpathSync(privateRoot) !== privateRoot || lstatSync(`${privateRoot}/owner`).isSymbolicLink() || readFileSync(`${privateRoot}/owner`, 'utf8') !== build) throw new Error('Private custody owner mismatch');
    const value = process.env.RECORDINGS_RECOVERY_MONGO_URI ?? '', uri = new URL(value), name = `recordings_recovery_${build.replaceAll('-', '')}`;
    if (uri.protocol !== 'mongodb:' || uri.hostname !== 'recordings-recovery-mongo' || uri.port !== '27017' || uri.pathname !== '/' + name || uri.username || uri.password || uri.hash || uri.search !== '?replicaSet=recordings_recovery_rs&directConnection=true') throw new Error('Exact isolated recovery Mongo required');
    db = await createConnection(value, { serverSelectionTimeoutMS: 5000, writeConcern: { w: 'majority', j: true } }).asPromise();
    const hello = await db.db!.admin().command({ hello: 1 });
    expect(hello.setName).toBe('recordings_recovery_rs'); expect(hello.isWritablePrimary).toBe(true);
    const marker = await db.collection('recovery_control').findOne({ _id: 'owner' } as never);
    expect(marker).toMatchObject({ buildId: build, kind: 'recordings-recovery-mongo', sentinel: `committed-${build}`, volume: `recordings-recovery-mongo-${build}-data` });
    process.env.RECORDING_THUMBNAIL_WORKER_ENABLED = 'true';
    if (phase === 'prepare') writeFileSync(ledgerPath, '', { mode: 0o600, flag: 'wx' });
    else if (lstatSync(ledgerPath).isSymbolicLink() || !lstatSync(ledgerPath).isFile()) throw new Error('Private native-call ledger mismatch');
  });
  afterAll(async () => { delete process.env.RECORDING_THUMBNAIL_WORKER_ENABLED; jest.restoreAllMocks(); await db?.close(); });

  async function owners(tenant: string) {
    const grants: Model<RecordingUploadGrantEntity> = db.models[RecordingUploadGrantEntity.name] ?? db.model<RecordingUploadGrantEntity>(RecordingUploadGrantEntity.name, RecordingUploadGrantSchema);
    const recordings: Model<RecordingEntity> = db.models[RecordingEntity.name] ?? db.model<RecordingEntity>(RecordingEntity.name, RecordingSchema);
    const intents: Model<RecordingDeletionIntentEntity> = db.models[RecordingDeletionIntentEntity.name] ?? db.model<RecordingDeletionIntentEntity>(RecordingDeletionIntentEntity.name, RecordingDeletionIntentSchema);
    const policies: Model<RecordingRetentionPolicyEntity> = db.models[RecordingRetentionPolicyEntity.name] ?? db.model<RecordingRetentionPolicyEntity>(RecordingRetentionPolicyEntity.name, RecordingRetentionPolicySchema);
    const barriers: Model<RecordingSiteWriteBarrierEntity> = db.models[RecordingSiteWriteBarrierEntity.name] ?? db.model<RecordingSiteWriteBarrierEntity>(RecordingSiteWriteBarrierEntity.name, RecordingSiteWriteBarrierSchema);
    const exports: Model<RecordingExportJobEntity> = db.models[RecordingExportJobEntity.name] ?? db.model<RecordingExportJobEntity>(RecordingExportJobEntity.name, RecordingExportJobSchema);
    const thumbnails: Model<RecordingThumbnailJobEntity> = db.models[RecordingThumbnailJobEntity.name] ?? db.model<RecordingThumbnailJobEntity>(RecordingThumbnailJobEntity.name, RecordingThumbnailJobSchema);
    await Promise.all([grants, recordings, intents, policies, barriers, exports, thumbnails].map(model => model.init()));
    const writes = new RecordingSiteWriteBarrierService(barriers, authority as never);
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { record(tenant, 'unexpected-put'); throw new Error('All real network access is disabled in this proof'); });
    const native = (input: any) => ({ version: 1, protocol: 's3-multipart-single-v1', bindingHash: input.bindingHash, sessionHash: `sha256:${'a'.repeat(64)}`, targetHash: `sha256:${'b'.repeat(64)}`, nonce: randomUUID(), uploadId: 'private-fixture-native-id' });
    const receipt = (session: any, input: any) => ({ nativeWriteSettled: true, protocol: session.protocol, bindingHash: session.bindingHash, sessionHash: session.sessionHash,
      sizeBytes: input.expectedSizeBytes, contentType: input.expectedContentType, md5Base64: input.md5Base64, version: '17', timeCreated: '2026-11-09T00:00:00.000Z' });
    const uploadStorage = {
      resolveUploadObjectReference: jest.fn((value: any) => ({ ...value, provider: 's3', bindingId: 'binding', bindingRevision: 'r1' })),
      createNativeUploadSession: jest.fn(async (_ref: unknown, input: any) => { record(tenant, 'upload-init'); return { url: 'https://upload.invalid/native', method: 'PUT', headers: {}, exp: input.expiresAt, session: native(input) }; }),
      completeNativeUploadSession: jest.fn(async () => { record(tenant, 'upload-complete'); throw new Error('native completion reply lost'); }),
      reconcileNativeUploadSession: jest.fn(async () => { record(tenant, 'upload-reconcile'); throw new Error('native state remains unknown'); }),
      abortNativeUploadSession: jest.fn(async () => { record(tenant, 'upload-abort'); throw new Error('must not abort uncertain completion'); }),
      deleteStoredObject: jest.fn(async () => { record(tenant, 'upload-delete'); throw new Error('must not delete uncertain completion'); }),
    };
    const uploads = new RecordingUploadGrantService(grants, uploadStorage as never, writes, authority as never);
    const exportStorage = { storedObjectCapabilities: jest.fn(() => ({ immutableVersions: true, manualDelete: true })),
      readStoredObjectMetadata: jest.fn(async () => { record(tenant, 'export-head'); throw new Error('must not infer writer settlement from HEAD'); }),
      deleteStoredObject: jest.fn(async () => { record(tenant, 'export-delete'); }), inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })) };
    const exportOwner = new RecordingExportJobsService(exports, {} as never, exportStorage as never, authority as never);
    const thumbnailStorage = { storedObjectCapabilities: jest.fn(() => ({ immutableVersions: true, verifiedUpload: true, manualDelete: true })),
      createNativeUploadSession: jest.fn(async (_ref: unknown, input: any) => { record(tenant, 'thumbnail-init'); return { url: 'https://upload.invalid/thumbnail', method: 'PUT', headers: {}, exp: input.expiresAt, session: native(input) }; }),
      completeNativeUploadSession: jest.fn(async () => { record(tenant, 'thumbnail-complete'); throw new Error('unexpected completion replay'); }),
      reconcileNativeUploadSession: jest.fn(async (_ref: unknown, session: any, input: any) => { record(tenant, 'thumbnail-reconcile'); return receipt(session, input); }) };
    const thumbnailOwner = new RecordingThumbnailService(thumbnails, recordings, thumbnailStorage as never, writes, authority as never);
    let replacement = phase !== 'prepare';
    const cleanupStorage = { storedObjectCapabilities: jest.fn(() => ({manualDelete:true,immutableVersions:true})), inspectStoredObjectRetention: jest.fn(async()=>({state:'clear'})),
      readStoredObjectMetadata: jest.fn(async (ref:any)=>{
        // The first exact-version delete may have committed despite its lost response.
        // A later read observes old7 absent and a different current head8; never delete8.
        if (replacement && ref.version === '7') throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
        return {version:ref.version ?? (replacement?'8':'7'),immutableVersion:true,sizeBytes:100};
      }),
      deleteStoredObject: jest.fn(async()=>{record(tenant,'cleanup-delete');throw new Error('native delete response unknown');}) };
    const cleanupOwner = new RecordingCleanupService(recordings,intents,policies,cleanupStorage as never,authority as never,{assertSourceDeleteAllowed:async()=>undefined} as never);
    const actor = () => ({principalId:'human',assertion:'isolated-authority-stub',authorizedUntil:Date.now()+29000,idempotencyKey:`confirmation-${tenant}`});
    return { grants, recordings, intents, policies, exports, thumbnails, writes, uploads, uploadStorage, exportOwner, thumbnailOwner,cleanupOwner,actor,replaced:()=>{replacement=true;} };
  }
  const dto = (grantId: string) => ({ recordingId: 'capture', camera: { id: 'camera' }, site: { id: 'site' }, floor: { id: 'floor' }, zone: { id: 'zone' }, time: { start: Date.now() - 1000, end: Date.now() }, media: { uploadGrantId: grantId } });
  const tenants = phase === 'prepare' ? ['recovery-graceful', 'recovery-crash'] : [phase === 'verify-graceful' ? 'recovery-graceful' : 'recovery-crash'];
  for (const tenant of tenants) it(`preserves and safely resumes ${tenant} owner journals`, async () => {
    const f = await owners(tenant), control = db.collection('recovery_control');
    if (phase === 'prepare') {
      const request = RecordingUploadRequestSchema.parse({ recordingId: 'capture', camera: { id: 'camera' }, sizeBytes: 42, md5Base64: md5, ttlSeconds: 900 });
      const issued = await f.uploads.issue(tenant, 'camera', 'site', request);
      await expect(f.uploads.verify(tenant, dto(issued.uploadGrantId))).rejects.toThrow();
      const upload = (await f.grants.findOne({ tenantId: tenant, id: issued.uploadGrantId }).lean().exec())!;
      expect(upload.nativeSession?.state).toBe('completion_unknown');
      const now = new Date(), jobId = `export-${tenant}`, token = 'original-token', worker = 'original-worker';
      const binding = f.exportOwner as unknown as { hashBinding: (...parts: string[]) => string };
      await f.exports.create({ identityVersion: 1, id: jobId, tenantId: tenant, recordingId: 'capture', cameraId: 'camera', principalBindingHash: 'sha256:' + 'c'.repeat(64), idempotencyKeyHash: 'sha256:' + 'd'.repeat(64), requestFingerprint: 'sha256:' + 'e'.repeat(64),
        sourceBucket: 'fixture', sourceObjectKey: `tenants/${tenant}/recordings/capture.mp4`, outputBucket: 'fixture', outputObjectKey: `tenants/${tenant}/recordings/exports/${jobId}/capture.mp4`, status: 'running', nativeWriteState: 'unknown',
        attemptCount: 1, maxAttempts: 3, availableAt: now, expiresAt: new Date(now.getTime()-1000), purgeAt: new Date(now.getTime()+600000), leaseTokenHash: binding.hashBinding('lease',tenant,token), leaseOwnerHash: binding.hashBinding('worker',tenant,worker), leaseExpiresAt: new Date(now.getTime()-500), auditTrail: [], createdAt: now, updatedAt: now });
      await f.exportOwner.fail({ tenantId: tenant, workerId: worker, jobId, claimToken: token, retryable: true, code: 'writer_drained' }, now);
      const row = (await f.recordings.create({ id: `thumbnail-${tenant}`, tenantId: tenant, cameraId: 'camera', siteId: 'site', identityVersion: 1, tStart: 1, tEnd: 2, vaultKey: `tenants/${tenant}/recordings/camera/thumb/clip.mp4`, storageProvider: 's3', storageBindingId: 'binding', storageBindingRevision: 'r1', storageObjectVersion: '7', sizeBytes: 10 })).toObject();
      await f.writes.withActiveWrite(tenant, 'site', session => f.thumbnailOwner.admit(row, session));
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { record(tenant, 'thumbnail-put'); throw new Error('PUT response lost'); });
      await f.thumbnails.updateMany({ tenantId: { $ne: tenant } }, { $set: { nextAttemptAt: new Date(Date.now()+3600000) } }).exec();
      expect(await f.thumbnailOwner.runNext({ render: async () => ({ bytes: Buffer.from([255,216,255,217]), md5Base64: createHash('md5').update(Buffer.from([255,216,255,217])).digest('base64') }) } as never)).toBe(false); jest.restoreAllMocks();
      const thumbnail = (await f.thumbnails.findOne({ tenantId: tenant }).lean().exec())!;
      expect(thumbnail.stage).toBe('uploading');
      const cleanupRow = (await f.recordings.create({id:`cleanup-source-${tenant}`,tenantId:tenant,cameraId:'camera',identityVersion:1,tStart:1,tEnd:2,
        vaultKey:`tenants/${tenant}/recordings/conflict.mp4`,storageProvider:'s3',storageBindingId:'binding',storageBindingRevision:'r1'})).toObject();
      const first = await f.cleanupOwner.remove(cleanupRow,{mode:'manual',actor:f.actor()}); expect(first.status).toBe('pending');
      expect(await f.intents.findOne({tenantId:tenant,id:first.operationId}).lean().exec()).toMatchObject({objects:[{reference:{version:'7'},requireHeadAbsence:true,disposition:'pending'}]});
      expect(calls(tenant,'cleanup-delete')).toBe(1);
      f.replaced();
      const blocked = await f.cleanupOwner.remove((await f.recordings.findOne({tenantId:tenant,id:cleanupRow.id}).lean().exec())!,{mode:'manual',actor:f.actor()});
      expect(blocked).toMatchObject({status:'blocked',operationId:first.operationId,reasonCode:'STORAGE_OBJECT_CHANGED'});
      const cleanup = (await f.intents.findOne({tenantId:tenant,id:first.operationId}).lean().exec())!;
      expect(cleanup.objects[0]).toMatchObject({reference:{version:'7'},replacementReference:{version:'8'},requireHeadAbsence:true});
      expect(calls(tenant,'cleanup-delete')).toBe(1);
      const cleanupId = first.operationId;
      await control.insertOne({ _id: `proof-${tenant.split('-')[1]}`, preparedBuildId: build, uploadGrantId: upload.id, uploadObject: upload.object, nativeSession: upload.nativeSession,
        exportJobId: jobId, exportLease: binding.hashBinding('lease',tenant,token), thumbnailJobId: thumbnail.id, thumbnailSource: thumbnail.source, thumbnailOutput: thumbnail.output, thumbnailSession: thumbnail.nativeSession, cleanupId, cleanupObjectsHash: hash(cleanup.objects) } as never, { writeConcern: { w: 'majority', j: true } });
    } else {
      const saved: any = await control.findOne({ _id: `proof-${tenant.split('-')[1]}` } as never); expect(saved.preparedBuildId).toBe(build);
      expect((await control.findOne({ _id: 'transaction' } as never))?.value).toBe('committed');
      const upload = (await f.grants.findOne({ tenantId: tenant, id: saved.uploadGrantId }).lean().exec())!;
      expect(upload.object).toEqual(saved.uploadObject); expect(upload.nativeSession).toEqual(saved.nativeSession); expect(upload.nativeSession?.state).toBe('completion_unknown');
      await expect(f.uploads.verify(tenant, dto(saved.uploadGrantId))).rejects.toThrow();
      expect(calls(tenant,'upload-reconcile')).toBe(1); expect(calls(tenant,'upload-init')).toBe(1); expect(calls(tenant,'upload-complete')).toBe(1); expect(calls(tenant,'upload-abort')).toBe(0); expect(calls(tenant,'upload-delete')).toBe(0);
      expect(await f.exportOwner.claim({ tenantId: tenant, workerId: 'other-worker' })).toEqual({ job: null });
      expect(await f.exportOwner.purgeTenant(tenant,'purge')).toEqual({ deleted: 0, complete: false });
      expect(await f.exports.findOne({ tenantId: tenant,id:saved.exportJobId }).lean().exec()).toMatchObject({ nativeWriteState:'unknown',leaseTokenHash:saved.exportLease });
      expect(calls(tenant,'export-head')).toBe(0); expect(calls(tenant,'export-delete')).toBe(0);
      const intent = (await f.intents.findOne({tenantId:tenant,id:saved.cleanupId}).lean().exec())!; expect(hash(intent.objects)).toBe(saved.cleanupObjectsHash);
      const cleanupRow=(await f.recordings.findOne({tenantId:tenant,id:`cleanup-source-${tenant}`}).lean().exec())!;
      expect(await f.cleanupOwner.remove(cleanupRow,{mode:'manual',actor:f.actor()})).toMatchObject({status:'blocked',operationId:saved.cleanupId,reasonCode:'STORAGE_OBJECT_CHANGED'});
      expect(calls(tenant,'cleanup-delete')).toBe(1);
      const pending = (await f.thumbnails.findOne({tenantId:tenant,id:saved.thumbnailJobId}).lean().exec())!;
      expect(pending.source).toEqual(saved.thumbnailSource); expect(pending.output).toEqual(saved.thumbnailOutput); expect(pending.nativeSession).toEqual(saved.thumbnailSession);
      await f.thumbnails.updateMany({tenantId:{$ne:tenant}},{$set:{nextAttemptAt:new Date(Date.now()+3600000)}}).exec();
      await f.thumbnails.updateOne({tenantId:tenant,id:saved.thumbnailJobId},{ $unset:{nextAttemptAt:1} }).exec();
      expect(await f.thumbnailOwner.runNext({render:async()=>{throw new Error('must not reread source');}} as never)).toBe(true);
      expect(calls(tenant,'unexpected-put')).toBe(0); expect(calls(tenant,'thumbnail-init')).toBe(1); expect(calls(tenant,'thumbnail-put')).toBe(1); expect(calls(tenant,'thumbnail-complete')).toBe(0); expect(calls(tenant,'thumbnail-reconcile')).toBe(1);
      expect(await f.recordings.findOne({tenantId:tenant,id:`thumbnail-${tenant}`}).lean().exec()).toMatchObject({thumbnailWriteFence:'settled',thumbnailReference:{version:'17'}});
    }
    completedCases += 1;
  });
  afterAll(() => { if (!['prepare','verify-graceful','verify-crash'].includes(phase??'')) return; writeFileSync(`${privateRoot}/recordings-recovery-mongo-${phase}.json`, JSON.stringify({ buildId:build,phase,phaseCasesExpected:tenants.length,phaseCasesCompleted:completedCases,semanticChecksComplete:completedCases===tenants.length,scope:'isolated retained-disk DB-process recovery with instrumented provider stubs', acceptance:'Jest assertions and external process/volume receipts jointly required' })+'\n',{mode:0o600,flag:'wx'}); });
});
