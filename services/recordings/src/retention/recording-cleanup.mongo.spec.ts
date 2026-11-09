import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { RecordingDeletionIntentEntity, RecordingDeletionIntentSchema } from '../models/recording-deletion-intent.model';
import { RecordingRetentionPolicyEntity, RecordingRetentionPolicySchema } from '../models/recording-retention-policy.model';
import { RecordingSourceDeletePendingError } from '../uploads/recording-upload-grant.service';
import { RecordingStorageError } from '../storage/object-storage';
import { RecordingCleanupService } from './recording-cleanup.service';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('RecordingCleanupService actual owner Mongo recovery and CAS', () => {
  jest.setTimeout(30_000);
  async function fixture() {
    const connection = await createConnection(uri!, { dbName: `recording_cleanup_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const recordings = connection.model(RecordingEntity.name, RecordingSchema);
    const intents = connection.model(RecordingDeletionIntentEntity.name, RecordingDeletionIntentSchema);
    const policies = connection.model(RecordingRetentionPolicyEntity.name, RecordingRetentionPolicySchema);
    await Promise.all([recordings.init(), intents.init(), policies.init()]);
    const row = (await recordings.create({ tenantId: 'tenant-A', id: 'recording-A', cameraId: 'resource-A', identityVersion: 1,
      tStart: 1000, tEnd: 2000, vaultKey: 'tenants/tenant-A/recordings/resource-A/recording-A.mp4', storageBucket: 'bucket-original' })).toObject();
    let head: string | undefined = '7';
    const versions = new Set(['7']);
    const storage = {
      storedObjectCapabilities: jest.fn(() => ({ manualDelete: true, immutableVersions: true })),
      inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })),
      readStoredObjectMetadata: jest.fn(async reference => {
        const version = reference.version ?? head;
        if (!version || !versions.has(version)) throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
        return { version, immutableVersion: true, sizeBytes: 100 };
      }),
      deleteStoredObject: jest.fn(async reference => { versions.delete(reference.version); if (head === reference.version) head = undefined; }),
    };
    const authorizer = { assertAllowed: jest.fn(async () => undefined), assertActor: jest.fn(), assertPurgeAllowed: jest.fn(async () => undefined) };
    const uploadGrants = { assertSourceDeleteAllowed: jest.fn(async () => undefined) };
    const service = () => new RecordingCleanupService(recordings, intents, policies, storage as never, authorizer as never, uploadGrants as never);
    const actor = () => ({ principalId: 'human-A', assertion: 'test-only-authority-stub', authorizedUntil: Date.now() + 29_000, idempotencyKey: 'confirmation-A' });
    const close = async () => { await connection.dropDatabase(); await connection.close(); };
    return { recordings, intents, service, row, storage, actor, close, uploadGrants, replace: () => { head = '8'; versions.add('8'); } };
  }

  it('preserves the source and durable pending intent across cold restart with unknown native writer', async () => {
    const f = await fixture(); try {
      f.uploadGrants.assertSourceDeleteAllowed.mockResolvedValueOnce(undefined).mockRejectedValue(new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN'));
      const pending = await f.service().remove(f.row, { mode: 'manual', actor: f.actor() });
      expect(pending).toMatchObject({ status: 'pending', reasonCode: 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' });
      expect(await f.recordings.countDocuments({ tenantId: 'tenant-A' })).toBe(1);
      expect((await f.intents.findOne({ id: pending.operationId }).lean().exec())?.status).toBe('pending');
      expect((await f.service().remove(f.row, { mode: 'manual', actor: f.actor() })).status).toBe('pending');
      expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  it('persists a failed provider binding across a cold service instance and completes the same operation on retry', async () => {
    const f = await fixture();
    try {
      f.storage.deleteStoredObject.mockRejectedValueOnce(new Error('provider unavailable'));
      const pending = await f.service().remove(f.row, { mode: 'manual', actor: f.actor() });
      expect(pending.status).toBe('pending');
      expect(await f.recordings.countDocuments({ tenantId: 'tenant-A' }).exec()).toBe(1);
      expect((await f.intents.findOne({ tenantId: 'tenant-A', id: pending.operationId }).lean().exec())?.objects[0].reference.version).toBe('7');
      const complete = await f.service().remove((await f.recordings.findOne({ tenantId: 'tenant-A' }).lean().exec())!, { mode: 'manual', actor: f.actor() });
      expect(complete).toMatchObject({ status: 'completed', operationId: pending.operationId });
      expect(await f.recordings.countDocuments({ tenantId: 'tenant-A' }).exec()).toBe(0);
      expect((await f.intents.findOne({ tenantId: 'tenant-A', id: pending.operationId }).lean().exec())?.status).toBe('completed');
    } finally { await f.close(); }
  });

  it('allows one lease winner across independent owner instances', async () => {
    const f = await fixture();
    try {
      let entered!: () => void, release!: () => void;
      const ready = new Promise<void>(resolve => { entered = resolve; });
      const hold = new Promise<void>(resolve => { release = resolve; });
      const actualDelete = f.storage.deleteStoredObject.getMockImplementation()!;
      f.storage.deleteStoredObject.mockImplementationOnce(async ref => { entered(); await hold; await actualDelete(ref); });
      const first = f.service().remove(f.row, { mode: 'manual', actor: f.actor() });
      await ready;
      const concurrent = await f.service().remove(f.row, { mode: 'manual', actor: f.actor() });
      expect(concurrent).toMatchObject({ status: 'pending', reasonCode: 'CLEANUP_IN_PROGRESS' });
      release();
      expect((await first).deleted).toBe(true);
      expect(f.storage.deleteStoredObject).toHaveBeenCalledTimes(1);
      expect(await f.intents.countDocuments({ tenantId: 'tenant-A' }).exec()).toBe(1);
    } finally { await f.close(); }
  });
  it.each([false, true])('keeps both native references through Mongo restart after unknown head, old marker=%s', async legacyMarker => {
    const f = await fixture();
    try {
      const read = f.storage.readStoredObjectMetadata.getMockImplementation()!;
      const remove = f.storage.deleteStoredObject.getMockImplementation()!;
      let removed = false, failHead = true;
      f.storage.deleteStoredObject.mockImplementation(async reference => { await remove(reference); removed = true; });
      f.storage.readStoredObjectMetadata.mockImplementation(async reference => {
        if (removed && !reference.version && failHead) { failHead = false; throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
        return read(reference);
      });
      const first = await f.service().remove(f.row, { mode: 'manual', actor: f.actor() });
      expect(first.status).toBe('pending');
      expect((await f.intents.findOne({ tenantId: 'tenant-A', id: first.operationId }).lean().exec())?.objects[0].disposition).toBe('pending');
      if (legacyMarker) await f.intents.updateOne({ tenantId: 'tenant-A', id: first.operationId }, { $set: { 'objects.0.disposition': 'deleted' } }).exec();
      f.replace();
      const row = (await f.recordings.findOne({ tenantId: 'tenant-A' }).lean().exec())!;
      const retry = await f.service().remove(row, { mode: 'manual', actor: f.actor() });
      expect(retry).toMatchObject({ status: 'blocked', reasonCode: 'STORAGE_OBJECT_CHANGED' });
      const persisted = await f.intents.findOne({ tenantId: 'tenant-A', id: first.operationId }).lean().exec();
      expect(persisted?.objects[0]).toMatchObject({ disposition: 'pending', reference: { version: '7' }, replacementReference: { version: '8' } });
      expect(await f.recordings.countDocuments({ tenantId: 'tenant-A' }).exec()).toBe(1);
      expect(f.storage.deleteStoredObject).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  });

  it('carries the original provider version into a later purge rather than deleting a replacement generation', async () => {
    const f = await fixture();
    try {
      f.storage.deleteStoredObject.mockRejectedValueOnce(new Error('provider unavailable'));
      await f.service().remove(f.row, { mode: 'manual', actor: f.actor() });
      f.replace();
      const row = (await f.recordings.findOne({ tenantId: 'tenant-A' }).lean().exec())!;
      const blocked = await f.service().remove(row, { mode: 'tenant_purge', purgeId: 'purge-A' });
      expect(blocked).toMatchObject({ status: 'blocked', reasonCode: 'STORAGE_OBJECT_CHANGED' });
      expect(f.storage.deleteStoredObject.mock.calls.every(([ref]) => ref.version === '7')).toBe(true);
      expect(await f.recordings.countDocuments({ tenantId: 'tenant-A' }).exec()).toBe(1);
      expect(await f.intents.countDocuments({ tenantId: 'tenant-A' }).exec()).toBe(2);
    } finally { await f.close(); }
  });
  it('does not mark an orphan recovery intent complete from an older deleted marker while a replacement exists', async () => {
    const f = await fixture();
    try {
      f.storage.deleteStoredObject.mockRejectedValueOnce(new Error('provider unavailable'));
      const first = await f.service().remove(f.row, { mode: 'manual', actor: f.actor() });
      await f.recordings.deleteOne({ tenantId: 'tenant-A', id: 'recording-A' }).exec();
      await f.intents.updateOne({ tenantId: 'tenant-A', id: first.operationId }, { $set: { 'objects.0.disposition': 'deleted' } }).exec();
      f.replace();
      const recovered = await f.service().completedManual('tenant-A', 'recording-A', ['resource-A'], f.actor());
      expect(recovered).toMatchObject({ status: 'blocked', reasonCode: 'STORAGE_OBJECT_CHANGED' });
      expect((await f.intents.findOne({ tenantId: 'tenant-A', id: first.operationId }).lean().exec())?.objects[0]).toMatchObject({ reference: { version: '7' }, replacementReference: { version: '8' }, disposition: 'pending' });
    } finally { await f.close(); }
  });
});
