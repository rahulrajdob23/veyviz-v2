import { randomUUID } from 'node:crypto';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { RecordingDeletionIntentEntity, RecordingDeletionIntentSchema } from '../models/recording-deletion-intent.model';
import { RecordingRetentionPolicyEntity, RecordingRetentionPolicySchema } from '../models/recording-retention-policy.model';
import { RecordingCleanupService } from '../retention/recording-cleanup.service';
import { RecordingStorageError } from '../storage/object-storage';
import { createConnection } from 'mongoose';
import { RecordingUploadGrantEntity, RecordingUploadGrantSchema } from './recording-upload-grant.model';
import { RecordingUploadGrantService, recordingNativeGrantBindingHash } from './recording-upload-grant.service';
import { RecordingSiteWriteBarrierEntity, RecordingSiteWriteBarrierSchema } from '../models/recording-site-write-barrier.model';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('recording source deletion native terminal receipts with owner Mongo', () => {
  jest.setTimeout(30000);
  async function fixture() {
    const connection = await createConnection(uri!, { dbName: `source_delete_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const grants = connection.model(RecordingUploadGrantEntity.name, RecordingUploadGrantSchema), barriers = connection.model(RecordingSiteWriteBarrierEntity.name, RecordingSiteWriteBarrierSchema);
    await Promise.all([grants.init(), barriers.init()]);
    const now = Date.now(), id = randomUUID();
    const row: RecordingUploadGrantEntity = { id, tenantId: 'tenant', cameraId: 'camera', siteId: 'site', recordingId: 'recording', purpose: 'recording-capture',
      object: { tenantId: 'tenant', cameraId: 'camera', provider: 's3', bindingId: 'binding', bindingRevision: 'r1', objectKey: `tenants/tenant/recordings/camera/recording/${id}/clip.mp4` },
      createOnly: true, mode: 'verified', sizeBytes: 42, contentType: 'video/mp4', md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', createdAt: new Date(now - 10000),
      expiresAt: new Date(now + 60000), status: 'consumed', objectVersion: '17', captureFingerprint: 'captured', consumedAt: new Date(now - 1000), nativeWriteSettledAt: new Date(now - 2000) };
    const bindingHash = recordingNativeGrantBindingHash(row), protocol = 's3-multipart-single-v1' as const;
    const descriptor = { version: 1 as const, protocol, bindingHash, sessionHash: `sha256:${'1'.repeat(64)}`, targetHash: `sha256:${'2'.repeat(64)}`, nonce: randomUUID(), uploadId: 'fixture-native-id' };
    row.nativeSession = { state: 'settled', protocol, bindingHash, descriptor };
    row.nativeCompletion = { nativeWriteSettled: true, protocol, bindingHash, sessionHash: descriptor.sessionHash, sizeBytes: 42, contentType: 'video/mp4',
      md5Base64: row.md5Base64!, version: '17', timeCreated: new Date(now - 3000).toISOString() };
    await grants.create(row);
    await barriers.create({ _id: JSON.stringify(['tenant', 'site']), tenantId: 'tenant', siteId: 'site', archived: false, activityVersion: 0, uploadsExpireAt: now + 900000 });
    const writes = new RecordingSiteWriteBarrierService(barriers, {} as never), storage = { deleteStoredObject: jest.fn(), readStoredObjectMetadata: jest.fn() };
    const service = () => new RecordingUploadGrantService(grants, storage as never, writes, {} as never);
    const scope = { tenantId: 'tenant', cameraId: 'camera', recordingId: 'recording', siteId: 'site', reference: { ...row.object, version: '17' } };
    return { connection, grants, storage, service, scope, now, id, close: async () => { await connection.dropDatabase(); await connection.close(); } };
  }

  it('allows exact consumed settled source across cold owner restart while unrelated site URLs remain live', async () => {
    const f = await fixture(); try {
      await expect(f.service().assertSourceDeleteAllowed(f.scope, f.now)).resolves.toBeUndefined();
      await expect(f.service().assertSourceDeleteAllowed(f.scope, f.now)).resolves.toBeUndefined();
      await expect(f.service().assertSourceDeleteAllowed({ ...f.scope, reference: { ...f.scope.reference, version: '18' } }, f.now)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_BINDING_CHANGED' });
      expect(await f.grants.countDocuments({ tenantId: 'tenant' })).toBe(1);
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.storage.readStoredObjectMetadata).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  it.each(['manual', 'retention'] as const)('completes %s cleanup through the actual consumed native grant gate, hold gate and pinned source version', async mode => {
    const f = await fixture(); try {
      const recordings = f.connection.model(RecordingEntity.name, RecordingSchema), intents = f.connection.model(RecordingDeletionIntentEntity.name, RecordingDeletionIntentSchema),
        policies = f.connection.model(RecordingRetentionPolicyEntity.name, RecordingRetentionPolicySchema);
      await Promise.all([recordings.init(), intents.init(), policies.init()]);
      await policies.create({ tenantId: 'tenant', cameraId: 'camera', revision: 1, enabled: true, retentionMs: 100, effectiveFrom: new Date(f.now - 10000), configuredBy: 'human' });
      const row = (await recordings.create({ tenantId: 'tenant', cameraId: 'camera', siteId: 'site', id: 'recording', identityVersion: 1,
        vaultKey: f.scope.reference.objectKey, storageProvider: 's3', storageBindingId: 'binding', storageBindingRevision: 'r1', storageObjectVersion: '17',
        tStart: f.now - 2000, tEnd: f.now - 1000, retentionPolicyRevision: 1, retentionBoundAt: new Date(f.now - 500), retainUntil: new Date(f.now - 900) })).toObject();
      let exists = true;
      const storage = { storedObjectCapabilities: jest.fn(() => ({ manualDelete: true, immutableVersions: true })),
        inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })),
        readStoredObjectMetadata: jest.fn(async () => { if (!exists) throw new RecordingStorageError('STORAGE_OBJECT_MISSING'); return { version: '17', immutableVersion: true, sizeBytes: 42 }; }),
        deleteStoredObject: jest.fn(async () => { exists = false; }) };
      const authorizer = { assertActor: jest.fn(), assertAllowed: jest.fn(async () => undefined), assertPurgeAllowed: jest.fn(async () => undefined) };
      const cleanup = new RecordingCleanupService(recordings, intents, policies, storage as never, authorizer as never, f.service());
      const actor = { principalId: 'human', authorizedUntil: Date.now() + 29000, assertion: 'test-authority-stub', idempotencyKey: 'confirmation' };
      const result = await cleanup.remove(row, { mode, ...(mode === 'manual' ? { actor } : {}) });
      expect(result).toMatchObject({ deleted: true, status: 'completed' });
      expect(storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ provider: 's3', bindingId: 'binding', bindingRevision: 'r1', version: '17', objectKey: f.scope.reference.objectKey }));
      expect(storage.inspectStoredObjectRetention).toHaveBeenCalled();
      if (mode === 'manual') expect(authorizer.assertAllowed.mock.calls.length).toBeGreaterThan(1);
      expect(await recordings.countDocuments({ tenantId: 'tenant' })).toBe(0);
      expect(await f.grants.countDocuments({ tenantId: 'tenant', status: 'consumed' })).toBe(1);
    } finally { await f.close(); }
  });

  it('does not promote a forged or ambiguous persisted completion into source deletion authority', async () => {
    const f = await fixture(); try {
      await f.grants.updateOne({ tenantId: 'tenant', id: f.id }, { $set: { 'nativeCompletion.sessionHash': `sha256:${'9'.repeat(64)}` } }).exec();
      await expect(f.service().assertSourceDeleteAllowed(f.scope, f.now)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' });
      await expect(f.service().assertSourceDeleteAllowed(f.scope, f.now + 1000000)).rejects.toMatchObject({ code: 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' });
      expect(await f.grants.countDocuments({ tenantId: 'tenant' })).toBe(1);
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });
});
