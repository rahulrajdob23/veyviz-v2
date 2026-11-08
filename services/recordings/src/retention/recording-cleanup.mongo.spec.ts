import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { RecordingDeletionIntentEntity, RecordingDeletionIntentSchema } from '../models/recording-deletion-intent.model';
import { RecordingRetentionPolicyEntity, RecordingRetentionPolicySchema } from '../models/recording-retention-policy.model';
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
    const service = () => new RecordingCleanupService(recordings, intents, policies, storage as never, authorizer as never);
    const actor = () => ({ principalId: 'human-A', assertion: 'test-only-authority-stub', authorizedUntil: Date.now() + 29_000, idempotencyKey: 'confirmation-A' });
    const close = async () => { await connection.dropDatabase(); await connection.close(); };
    return { recordings, intents, service, row, storage, actor, close, replace: () => { head = '8'; versions.add('8'); } };
  }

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
});
