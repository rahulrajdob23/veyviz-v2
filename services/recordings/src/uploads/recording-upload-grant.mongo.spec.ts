import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { RecordingUploadRequestSchema, type RecordingNativeUploadCompletion } from '@veyviz/contracts/dist/recording-upload-grant';
import { RecordingUploadGrantEntity, RecordingUploadGrantSchema } from './recording-upload-grant.model';
import { RecordingUploadGrantService, recordingNativeGrantBindingHash } from './recording-upload-grant.service';
import { RecordingSiteWriteBarrierEntity, RecordingSiteWriteBarrierSchema } from '../models/recording-site-write-barrier.model';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import type { RecordingIngestInput } from '../dto/media.dto';
import { RecordingStorageError, type StoredRecordingObject } from '../storage/object-storage';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('recording upload grants with real owner Mongo transactions', () => {
  jest.setTimeout(30_000);
  const md5 = 'AAAAAAAAAAAAAAAAAAAAAA==';
  async function fixture() {
    const connection = await createConnection(uri!, { dbName: `recording_upload_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const grants = connection.model(RecordingUploadGrantEntity.name, RecordingUploadGrantSchema);
    const barrierModel = connection.model(RecordingSiteWriteBarrierEntity.name, RecordingSiteWriteBarrierSchema);
    await Promise.all([grants.init(), barrierModel.init()]);
    const captures = connection.collection('upload_capture_transaction_proof');
    const authorizer = { assertPurgeAllowed: jest.fn(async () => undefined), assertTenantWriteAllowed: jest.fn(async () => undefined) };
    const barriers = new RecordingSiteWriteBarrierService(barrierModel, authorizer as never);
    const created = new Map<string, string>();
    const timeCreated = (reference: StoredRecordingObject) => { if (!created.has(reference.objectKey)) created.set(reference.objectKey, new Date().toISOString()); return created.get(reference.objectKey)!; };
    const storage = {
      resolveUploadObjectReference: jest.fn((input: { tenantId: string; cameraId: string; objectKey: string }): StoredRecordingObject => ({ ...input, provider: 's3', bindingId: 'binding', bindingRevision: 'r1' })),
      createStoredObjectUpload: jest.fn(async (_reference: StoredRecordingObject, input: { expiresAt: number }) => ({ url: 'https://upload.invalid/opaque', method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, exp: input.expiresAt })),
      createNativeUploadSession: jest.fn(async (_reference: StoredRecordingObject, input: { expiresAt: number; bindingHash: string }) => ({ url: 'https://upload.invalid/one-shot', method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-MD5': md5 }, exp: input.expiresAt,
        session: { version: 1, protocol: 's3-multipart-single-v1', bindingHash: input.bindingHash, sessionHash: `sha256:${'a'.repeat(64)}`, targetHash: `sha256:${'b'.repeat(64)}`, nonce: randomUUID(), uploadId: 'private-native-upload' } })),
      completeNativeUploadSession: jest.fn(async (reference: StoredRecordingObject, descriptor: { bindingHash: string; sessionHash: string; protocol: string }) => ({ nativeWriteSettled: true, protocol: descriptor.protocol, bindingHash: descriptor.bindingHash, sessionHash: descriptor.sessionHash,
        sizeBytes: 42, contentType: 'video/mp4', md5Base64: md5, version: '17', timeCreated: timeCreated(reference) })),
      reconcileNativeUploadSession: jest.fn(async (reference: StoredRecordingObject, descriptor: { bindingHash: string; sessionHash: string; protocol: string }) => ({ nativeWriteSettled: true, protocol: descriptor.protocol, bindingHash: descriptor.bindingHash, sessionHash: descriptor.sessionHash,
        sizeBytes: 42, contentType: 'video/mp4', md5Base64: md5, version: '17', timeCreated: timeCreated(reference) })),
      abortNativeUploadSession: jest.fn(async (_reference: StoredRecordingObject, descriptor: { bindingHash: string; sessionHash: string; protocol: string }) => ({ nativeWriteSettled: true, protocol: descriptor.protocol, bindingHash: descriptor.bindingHash, sessionHash: descriptor.sessionHash, outcome: 'aborted' })),
      inspectStoredObjectAvailability: jest.fn(async () => 'available'),
      inspectStoredObjectUpload: jest.fn(async (reference: StoredRecordingObject) => ({ sizeBytes: 42, contentType: 'video/mp4', md5Base64: md5, version: '17', timeCreated: timeCreated(reference) })),
      inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })), deleteStoredObject: jest.fn(async () => undefined),
      readStoredObjectMetadata: jest.fn(async () => { throw new RecordingStorageError('STORAGE_OBJECT_MISSING'); }),
    };
    const service = new RecordingUploadGrantService(grants, storage as never, barriers, authorizer as never);
    const request = RecordingUploadRequestSchema.parse({ recordingId: 'recording', camera: { id: 'camera' }, sizeBytes: 42, md5Base64: md5, ttlSeconds: 60 });
    const dto = (grantId: string): RecordingIngestInput => ({ recordingId: 'recording', camera: { id: 'camera' }, site: { id: 'site' }, floor: { id: 'floor' }, zone: { id: 'zone' },
      time: { start: Date.now() - 60000, end: Date.now() - 1000 }, media: { uploadGrantId: grantId, durationSeconds: 59 } });
    return { connection, grants, captures, authorizer, barriers, storage, service, request, dto };
  }

  it('installs the exact source-reference index and preserves historical direct-writer uncertainty across restart', async () => {
    const f = await fixture(); try {
      const grantId = randomUUID(), now = Date.now();
      await f.grants.create({ id: grantId, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'recording', purpose: 'recording-capture',
        object: { tenantId: 'tenant', cameraId: 'camera', provider: 's3', bindingId: 'binding', bindingRevision: 'r1', objectKey: `tenants/tenant/recordings/camera/recording/${grantId}/clip.mp4` },
        mode: 'verified', createOnly: true, sizeBytes: 42, md5Base64: md5, contentType: 'video/mp4', createdAt: new Date(now - 10000), expiresAt: new Date(now + 60000), status: 'reserved' });
      const dto = f.dto(grantId);
      const verified = await f.service.verify('tenant', dto);
      await f.barriers.withActiveWrite('tenant', 'site', session => f.service.consume(verified, session));
      const gate = { tenantId: 'tenant', cameraId: 'camera', recordingId: 'recording', siteId: 'site', reference: verified.reference };
      await expect(f.service.assertSourceDeleteAllowed(gate)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' });
      const future = Date.now() + 900000;
      const cold = new RecordingUploadGrantService(f.grants, f.storage as never, f.barriers, f.authorizer as never);
      await expect(cold.assertSourceDeleteAllowed(gate, future)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' });
      await expect(cold.assertSourceDeleteAllowed({ ...gate, recordingId: 'other-recording' }, future)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_BINDING_CHANGED' });
      const indexes = await f.grants.collection.indexes();
      expect(indexes.find(index => index.name === 'recording_upload_source_reference')?.key).toEqual({ tenantId: 1, 'object.objectKey': 1 });
      const found = await f.grants.findOne({ tenantId: 'tenant', 'object.objectKey': verified.reference.objectKey }).hint('recording_upload_source_reference').lean().exec();
      expect(found?.objectVersion).toBe('17'); expect(found?.status).toBe('consumed');
      expect(await f.grants.countDocuments({ tenantId: 'tenant' })).toBe(1);
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.storage.readStoredObjectMetadata).not.toHaveBeenCalled();
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('rolls consumption and capture attachment back together, then retries from a cold owner idempotently', async () => {
    const f = await fixture();
    try {
      const issued = await f.service.issue('tenant', 'camera', 'site', f.request), dto = f.dto(issued.uploadGrantId);
      const verified = await f.service.verify('tenant', dto);
      await expect(f.barriers.withActiveWrite('tenant', 'site', async session => {
        await f.service.consume(verified, session);
        await f.captures.insertOne({ grantId: issued.uploadGrantId, fingerprint: verified.captureFingerprint, reference: verified.reference }, { session });
        throw new Error('capture write failed after consume');
      })).rejects.toThrow('capture write failed after consume');
      expect(await f.grants.findOne({ tenantId: 'tenant', id: issued.uploadGrantId }).lean().exec()).toMatchObject({ status: 'reserved', nativeSession: { state: 'settled' }, objectVersion: '17', object: { bindingId: 'binding', bindingRevision: 'r1' } });
      expect(await f.captures.countDocuments()).toBe(0);
      await f.barriers.withActiveWrite('tenant', 'site', async session => {
        await f.service.consume(verified, session);
        await f.captures.insertOne({ grantId: issued.uploadGrantId, fingerprint: verified.captureFingerprint, reference: verified.reference }, { session });
      });
      const cold = new RecordingUploadGrantService(f.grants, f.storage as never, f.barriers, f.authorizer as never);
      const retry = await cold.verify('tenant', dto);
      await f.barriers.withActiveWrite('tenant', 'site', session => cold.consume(retry, session));
      expect(await f.captures.countDocuments()).toBe(1);
      expect(await f.grants.findOne({ tenantId: 'tenant', id: issued.uploadGrantId }).lean().exec()).toMatchObject({ status: 'consumed', objectVersion: '17', captureFingerprint: verified.captureFingerprint, sizeBytes: 42, md5Base64: md5 });
      expect(f.storage.inspectStoredObjectUpload).not.toHaveBeenCalled();
      expect(f.storage.createNativeUploadSession).toHaveBeenCalledTimes(1);
      expect(f.storage.completeNativeUploadSession).toHaveBeenCalledTimes(1);
      expect(f.storage.reconcileNativeUploadSession).toHaveBeenLastCalledWith(expect.objectContaining({ bindingId: 'binding', bindingRevision: 'r1', version: '17' }), expect.any(Object), expect.objectContaining({ expectedSizeBytes: 42, md5Base64: md5 }));
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('commits only one of two conflicting captures racing for the same reserved native object', async () => {
    const f = await fixture();
    try {
      const issued = await f.service.issue('tenant', 'camera', 'site', f.request), dto = f.dto(issued.uploadGrantId);
      const a = await f.service.verify('tenant', dto), b = await f.service.verify('tenant', { ...dto, zone: { id: 'another-zone' } });
      const results = await Promise.allSettled([a, b].map(upload => f.barriers.withActiveWrite('tenant', 'site', async session => {
        await f.service.consume(upload, session);
        await f.captures.insertOne({ grantId: issued.uploadGrantId, fingerprint: upload.captureFingerprint }, { session });
      })));
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
      const capture = await f.captures.findOne({ grantId: issued.uploadGrantId });
      expect(await f.captures.countDocuments()).toBe(1);
      expect(await f.grants.findOne({ tenantId: 'tenant', id: issued.uploadGrantId }).lean().exec()).toMatchObject({ status: 'consumed', captureFingerprint: capture!.fingerprint, objectVersion: '17' });
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('counts unresolved expired native sessions when serializing two concurrent admissions at the 32-grant bound', async () => {
    const f = await fixture();
    try {
      const now = Date.now();
      const phases = ['initializing', 'issued', 'finalizing', 'completion_unknown', 'aborting', 'abort_unknown'] as const;
      await f.grants.insertMany(Array.from({ length: 31 }, (_, index) => { const seedId = randomUUID(), phase = phases[index % phases.length]!, grant: RecordingUploadGrantEntity = { id: seedId, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'seed', purpose: 'recording-capture',
        object: { tenantId: 'tenant', cameraId: 'camera', provider: 's3', bindingId: 'binding', bindingRevision: 'r1', objectKey: `tenants/tenant/recordings/camera/seed/${seedId}/clip.mp4` },
        mode: 'verified', createOnly: true, sizeBytes: 42, md5Base64: md5, contentType: 'video/mp4', createdAt: new Date(now - 120000), expiresAt: new Date(now - 1), status: index % 2 ? 'cleanup_pending' : 'reserved' };
        const bindingHash = recordingNativeGrantBindingHash(grant);
        grant.nativeSession = { state: phase, protocol: 's3-multipart-single-v1', bindingHash,
          ...(phase === 'initializing' ? {} : { descriptor: { version: 1 as const, protocol: 's3-multipart-single-v1' as const, bindingHash, sessionHash: `sha256:${'a'.repeat(64)}`, targetHash: `sha256:${'b'.repeat(64)}`, nonce: seedId, uploadId: `private-${seedId}` } }) }; return grant; }));
      const results = await Promise.allSettled([f.service.issue('tenant', 'camera', 'site', f.request), f.service.issue('tenant', 'camera', 'site', f.request)]);
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
      expect(await f.grants.countDocuments({ tenantId: 'tenant' }).exec()).toBe(32);
      expect(f.storage.createNativeUploadSession).toHaveBeenCalledTimes(1); expect(f.storage.createStoredObjectUpload).not.toHaveBeenCalled();
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('keeps an already verified upload unconsumed when archive wins the shared site write fence', async () => {
    const f = await fixture();
    try {
      const issued = await f.service.issue('tenant', 'camera', 'site', f.request), verified = await f.service.verify('tenant', f.dto(issued.uploadGrantId));
      await f.barriers.archive('tenant', 'site');
      await expect(f.barriers.withActiveWrite('tenant', 'site', session => f.service.consume(verified, session))).rejects.toMatchObject({ status: 403 });
      await expect(f.service.issue('tenant', 'camera', 'site', f.request)).rejects.toMatchObject({ status: 403 });
      expect(await f.grants.findOne({ tenantId: 'tenant', id: issued.uploadGrantId }).lean().exec()).toMatchObject({ status: 'reserved' });
      expect(await f.captures.countDocuments()).toBe(0);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('persists the last provider binding/native version after orphan deletion while upload settlement is unknown', async () => {
    const f = await fixture();
    try {
      const now = Date.now(), grantId = randomUUID();
      await f.grants.create({ id: grantId, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'orphan', purpose: 'recording-capture',
        object: { tenantId: 'tenant', cameraId: 'camera', provider: 's3', bindingId: 'binding', bindingRevision: 'r1', objectKey: 'tenants/tenant/recordings/camera/orphan/clip.mp4' },
        mode: 'verified', createOnly: true, sizeBytes: 42, md5Base64: md5, contentType: 'video/mp4', createdAt: new Date(now - 10000), expiresAt: new Date(now - 1), status: 'reserved' });
      await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toMatchObject({ status: 409 });
      expect(await f.grants.findOne({ tenantId: 'tenant', id: grantId }).lean().exec()).toMatchObject({ status: 'cleanup_pending', objectVersion: '17', sizeBytes: 42, md5Base64: md5,
        object: { provider: 's3', bindingId: 'binding', bindingRevision: 'r1' } });
      expect(f.storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ provider: 's3', bindingId: 'binding', bindingRevision: 'r1', version: '17' }));
      const indexes = await f.grants.collection.listIndexes().toArray();
      expect(indexes.some(index => Object.prototype.hasOwnProperty.call(index, 'expireAfterSeconds'))).toBe(false);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });

  it('never aborts an in-flight completion and recovers its terminal proof through a cold owner using read-only reconciliation', async () => {
    const f = await fixture();
    let release!: (value: RecordingNativeUploadCompletion) => void;
    let pending: Promise<{ value?: unknown; error?: unknown }> | undefined;
    const response = new Promise<RecordingNativeUploadCompletion>(resolve => { release = resolve; });
    const now = Date.now(), expiresAt = now + 3000, grantId = randomUUID();
    const grant: RecordingUploadGrantEntity = { id: grantId, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'recording', purpose: 'recording-capture',
      object: { tenantId: 'tenant', cameraId: 'camera', provider: 's3', bindingId: 'binding', bindingRevision: 'r1', objectKey: `tenants/tenant/recordings/camera/recording/${grantId}/clip.mp4` },
      mode: 'verified', createOnly: true, sizeBytes: 42, md5Base64: md5, contentType: 'video/mp4', createdAt: new Date(expiresAt - 60000), expiresAt: new Date(expiresAt), status: 'reserved' };
    const bindingHash = recordingNativeGrantBindingHash(grant);
    const descriptor = { version: 1 as const, protocol: 's3-multipart-single-v1' as const, bindingHash, sessionHash: `sha256:${'a'.repeat(64)}`,
      targetHash: `sha256:${'b'.repeat(64)}`, nonce: grantId, uploadId: `private-${grantId}` };
    grant.nativeSession = { state: 'issued', protocol: descriptor.protocol, bindingHash, descriptor };
    const receipt: RecordingNativeUploadCompletion = { nativeWriteSettled: true, protocol: descriptor.protocol, bindingHash, sessionHash: descriptor.sessionHash,
      sizeBytes: 42, contentType: 'video/mp4', md5Base64: md5, version: '17', timeCreated: new Date(now).toISOString() };
    try {
      await f.grants.create(grant);
      let entered!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      f.storage.completeNativeUploadSession.mockImplementationOnce(async () => { entered(); return response; });
      f.storage.reconcileNativeUploadSession.mockRejectedValue(new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING'));
      pending = f.service.verify('tenant', f.dto(grantId)).then(value => ({ value }), error => ({ error }));
      await Promise.race([started, pending.then(result => { throw result.error ?? new Error('native completion did not remain in flight'); })]);
      expect(await f.grants.findOne({ tenantId: 'tenant', id: grantId }).lean().exec()).toMatchObject({ nativeSession: { state: 'finalizing' } });
      await new Promise(resolve => setTimeout(resolve, Math.max(0, expiresAt - Date.now() + 10)));
      await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toMatchObject({ status: 409, code: 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' });
      expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled(); expect(f.storage.completeNativeUploadSession).toHaveBeenCalledTimes(1);
      expect(await f.grants.findOne({ tenantId: 'tenant', id: grantId }).lean().exec()).toMatchObject({ status: 'cleanup_pending', nativeSession: { state: 'finalizing' } });
      release(receipt);
      expect((await pending).error).toMatchObject({ status: 409 });
      f.storage.reconcileNativeUploadSession.mockResolvedValue(receipt);
      const cold = new RecordingUploadGrantService(f.grants, f.storage as never, f.barriers, f.authorizer as never);
      await expect(cold.purgeTenant('tenant', 'purge')).resolves.toBe(1);
      expect(await f.grants.countDocuments({ tenantId: 'tenant', id: grantId })).toBe(0);
      expect(f.storage.completeNativeUploadSession).toHaveBeenCalledTimes(1); expect(f.storage.abortNativeUploadSession).not.toHaveBeenCalled();
      expect(f.storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ bindingId: 'binding', bindingRevision: 'r1', version: '17' }));
    } finally {
      release(receipt); if (pending) await pending;
      await f.connection.dropDatabase(); await f.connection.close();
    }
  });
});
