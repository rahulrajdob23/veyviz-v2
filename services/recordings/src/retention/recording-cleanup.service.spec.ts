import { RecordingCleanupService } from './recording-cleanup.service';
import { RecordingCleanupAuthorizationError } from './recording-cleanup-authorizer.service';
import { RecordingSourceDeletePendingError } from '../uploads/recording-upload-grant.service';
import { RecordingStorageError } from '../storage/object-storage';
import type { RecordingEntity } from '../models/recording.model';

const query = (value: unknown) => ({ lean: () => ({ exec: async () => value }), exec: async () => value });

describe('RecordingCleanupService durable disposition', () => {
  const actor = () => ({ principalId: 'human-A', authorizedUntil: Date.now() + 29_000, idempotencyKey: 'confirmation-A', assertion: 'test-request-proof' });
  function fixture(overrides: Partial<RecordingEntity> = {}) {
    let row: RecordingEntity | null = { id: 'recording-A', tenantId: 'tenant-A', cameraId: 'resource-A', identityVersion: 1,
      tStart: 1000, tEnd: 2000, storageBucket: 'old-bucket', vaultKey: 'tenants/tenant-A/recordings/resource-A/recording-A.mp4', ...overrides };
    let intent: any;
    const persisted = new Map<string, any>();
    const recordings = {
      findOne: jest.fn(() => query(row)), exists: jest.fn(async () => row),
      updateOne: jest.fn((_filter, update) => { if (row) Object.assign(row, update.$set); return query({ matchedCount: row ? 1 : 0 }); }),
      deleteOne: jest.fn(() => { row = null; return query({ deletedCount: 1 }); }),
    };
    const intents = {
      findOneAndUpdate: jest.fn((filter, update) => {
        intent = persisted.get(filter.id);
        if (update.$setOnInsert) { intent ??= structuredClone(update.$setOnInsert); persisted.set(filter.id, intent); }
        if (update.$set) Object.assign(intent, update.$set);
        return query(structuredClone(intent));
      }),
      findOne: jest.fn(filter => query(persisted.get(filter.id))),
      updateOne: jest.fn((filter, update) => {
        intent = persisted.get(filter.id);
        if (update.$set) Object.assign(intent, structuredClone(update.$set));
        if (update.$unset) for (const key of Object.keys(update.$unset)) delete intent[key];
        return query({ matchedCount: 1 });
      }),
    };
    const policies = { findOne: jest.fn(() => query({ revision: 1, enabled: true, retentionMs: 1000, effectiveFrom: new Date(500) })) };
    let headExists = true;
    let generation = '7';
    const storage = {
      storedObjectCapabilities: jest.fn(() => ({ manualDelete: true, immutableVersions: true })),
      inspectStoredObjectRetention: jest.fn(async () => ({ state: 'clear' })),
      readStoredObjectMetadata: jest.fn(async (reference) => {
        if (!headExists || reference.version && reference.version !== generation) throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
        return { immutableVersion: true, version: generation, sizeBytes: 100 };
      }),
      deleteStoredObject: jest.fn(async () => { headExists = false; }),
    };
    const authorizer = { assertActor: jest.fn(), assertAllowed: jest.fn(async () => undefined), assertPurgeAllowed: jest.fn(async () => undefined) };
    const uploadGrants = { assertSourceDeleteAllowed: jest.fn(async () => undefined) };
    const service = () => new RecordingCleanupService(recordings as never, intents as never, policies as never, storage as never, authorizer as never, uploadGrants as never);
    return { service, recordings, intents, storage, authorizer, policies, uploadGrants, getRow: () => row!, getIntent: () => intent,
      replace: () => { headExists = true; generation = '8'; } };
  }

  it('keeps live native upload capabilities ahead of manual deletion and metadata removal', async () => {
    const f = fixture(); f.uploadGrants.assertSourceDeleteAllowed.mockRejectedValue(new RecordingSourceDeletePendingError('RECORDING_UPLOAD_CAPABILITY_PENDING'));
    expect(await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() })).toMatchObject({ deleted: false, status: 'pending', reasonCode: 'RECORDING_UPLOAD_CAPABILITY_PENDING' });
    expect(f.authorizer.assertAllowed).toHaveBeenCalled();
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.recordings.deleteOne).not.toHaveBeenCalled();
  });

  it('rechecks writer drain at the irreversible boundary and keeps metadata after late uncertainty', async () => {
    const f = fixture(); f.uploadGrants.assertSourceDeleteAllowed.mockResolvedValueOnce(undefined).mockRejectedValue(new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN'));
    expect(await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() })).toMatchObject({ deleted: false, status: 'pending', reasonCode: 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' });
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled(); expect(f.recordings.deleteOne).not.toHaveBeenCalled();
    expect(f.getIntent().status).toBe('pending');
  });

  it('pins the generation durably before deletion and retains the original bucket', async () => {
    const f = fixture();
    const result = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(result.status).toBe('completed');
    expect(f.storage.deleteStoredObject).toHaveBeenCalledWith(expect.objectContaining({ bucketName: 'old-bucket', version: '7', tenantId: 'tenant-A' }));
    const pinCall = f.intents.updateOne.mock.calls.findIndex(([, update]) => update.$set?.objects?.[0]?.reference.version === '7');
    expect(pinCall).toBeGreaterThanOrEqual(0);
    expect(f.getIntent().objects[0].disposition).toBe('deleted');
    expect(f.recordings.deleteOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-A', id: 'recording-A', cameraId: 'resource-A' }));
  });

  it('retains metadata and exact intent on provider failure, then resumes after process restart', async () => {
    const f = fixture();
    f.storage.deleteStoredObject.mockRejectedValueOnce(new Error('provider down'));
    const first = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(first).toEqual(expect.objectContaining({ deleted: false, status: 'pending' }));
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
    expect(f.getIntent().objects[0].reference.version).toBe('7');
    const second = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(second.operationId).toBe(first.operationId);
    expect(second.status).toBe('completed');
  });

  it('bounds a hung provider attempt without losing the version or claiming metadata completion', async () => {
    jest.useFakeTimers();
    try {
      const f = fixture();
      f.storage.deleteStoredObject.mockImplementationOnce(() => new Promise<void>(() => undefined));
      const pending = f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
      await jest.runAllTimersAsync();
      expect(await pending).toMatchObject({ status: 'pending', reasonCode: 'STORAGE_OPERATION_TIMEOUT' });
      expect(f.getIntent().objects[0].reference.version).toBe('7');
      expect(f.recordings.deleteOne).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });

  it('treats only actual provider absence as idempotent success', async () => {
    const f = fixture();
    f.storage.readStoredObjectMetadata.mockRejectedValue(new RecordingStorageError('STORAGE_OBJECT_MISSING'));
    expect((await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() })).deleted).toBe(true);
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
  });
  it.each([false, true])('never skips an unproven head after restart, including old terminal marker=%s', async legacyMarker => {
    const f = fixture();
    const read = f.storage.readStoredObjectMetadata.getMockImplementation()!;
    const remove = f.storage.deleteStoredObject.getMockImplementation()!;
    let deleted = false, failHead = true;
    f.storage.deleteStoredObject.mockImplementation(async () => { await remove(); deleted = true; });
    f.storage.readStoredObjectMetadata.mockImplementation(async reference => {
      if (deleted && !reference.version && failHead) { failHead = false; throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
      return read(reference);
    });
    const first = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(first.status).toBe('pending');
    expect(f.getIntent().objects[0].disposition).toBe('pending');
    if (legacyMarker) f.getIntent().objects[0].disposition = 'deleted';
    f.replace();
    const next = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(next).toMatchObject({ status: 'blocked', reasonCode: 'STORAGE_OBJECT_CHANGED' });
    expect(f.getIntent().objects[0]).toMatchObject({ disposition: 'pending', reference: { version: '7' }, replacementReference: { version: '8' } });
    expect(f.storage.deleteStoredObject).toHaveBeenCalledTimes(1);
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
  });
  it('lets a fresh authorized purge take over dormant manual work without repinning a replacement', async () => {
    const f = fixture();
    f.storage.deleteStoredObject.mockRejectedValueOnce(new Error('provider down'));
    const first = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(first.status).toBe('pending');
    f.replace();
    const purge = await f.service().remove(f.getRow(), { mode: 'tenant_purge', purgeId: 'purge-A' });
    expect(purge.operationId).not.toBe(first.operationId);
    expect(purge.reasonCode).toBe('STORAGE_OBJECT_CHANGED');
    expect(f.getIntent().objects[0].reference.version).toBe('7');
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
  });

  it('blocks replacement generation and preserves the pinned recovery binding', async () => {
    const f = fixture();
    f.storage.deleteStoredObject.mockImplementationOnce(async () => { f.replace(); });
    const result = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(result).toEqual(expect.objectContaining({ status: 'blocked', reasonCode: 'STORAGE_OBJECT_CHANGED' }));
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
    expect(f.getIntent().objects[0].reference.version).toBe('7');
  });

  it('honors holds for manual deletion while an early TTL does not constrain an authorized human', async () => {
    const held = fixture({ retentionHold: true });
    expect((await held.service().remove(held.getRow(), { mode: 'manual', actor: actor() })).reasonCode).toBe('RECORDING_HELD');
    expect(held.storage.deleteStoredObject).not.toHaveBeenCalled();
    const future = fixture({ retainUntil: new Date(Date.now() + 86400_000) });
    expect((await future.service().remove(future.getRow(), { mode: 'manual', actor: actor() })).deleted).toBe(true);
  });

  it('rechecks revocation before the irreversible provider call', async () => {
    const f = fixture();
    f.authorizer.assertAllowed.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
      .mockRejectedValue(new RecordingCleanupAuthorizationError('ACTION_NOT_AUTHORIZED'));
    expect((await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() })).status).toBe('blocked');
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
  });

  it('does not grant NAS unlink capability through IAM', async () => {
    const f = fixture();
    f.storage.storedObjectCapabilities.mockReturnValue({ manualDelete: false, immutableVersions: false });
    expect((await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() })).reasonCode).toBe('STORAGE_CAPABILITY_UNSUPPORTED');
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
  });
  it.each(['held', 'unknown'])('blocks provider retention %s independently from app TTL and explicit manual grants', async state => {
    const f = fixture();
    f.storage.inspectStoredObjectRetention.mockResolvedValue({ state });
    const receipt = await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() });
    expect(receipt.deleted).toBe(false);
    expect(receipt.reasonCode).toBe(state === 'held' ? 'STORAGE_OBJECT_HELD' : 'STORAGE_RETENTION_UNKNOWN');
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
  });

  it('does not cross a tenant object boundary or accept unverified recording identity', async () => {
    const f = fixture({ vaultKey: 'tenants/tenant-B/recordings/other.mp4' });
    expect((await f.service().remove(f.getRow(), { mode: 'manual', actor: actor() })).status).toBe('blocked');
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
    const unverified = fixture({ identityVersion: undefined });
    expect((await unverified.service().remove(unverified.getRow(), { mode: 'tenant_purge', purgeId: 'operation-A' })).reasonCode).toBe('RECORDING_IDENTITY_UNVERIFIED');
  });

  it('requires immutable persisted policy clocks, skips unknown/not-due policy, and uses no human bypass', async () => {
    const f = fixture({ retentionPolicyRevision: 1, retentionBoundAt: new Date(600), retainUntil: new Date(3000) });
    expect((await f.service().remove(f.getRow(), { mode: 'retention' })).deleted).toBe(true);
    expect(f.authorizer.assertAllowed).not.toHaveBeenCalled();
    const future = fixture({ retentionPolicyRevision: 1, retentionBoundAt: new Date(600), retainUntil: new Date(Date.now() + 1000) });
    expect((await future.service().remove(future.getRow(), { mode: 'retention' })).reasonCode).toBe('RETENTION_NOT_ELIGIBLE');
    const unknown = fixture();
    expect((await unknown.service().remove(unknown.getRow(), { mode: 'retention' })).reasonCode).toBe('RETENTION_NOT_ELIGIBLE');
  });

  it('revalidates current owner purge authority before every physical action', async () => {
    const f = fixture();
    f.authorizer.assertPurgeAllowed.mockResolvedValueOnce(undefined).mockRejectedValue(new RecordingCleanupAuthorizationError('ACTION_NOT_AUTHORIZED'));
    expect((await f.service().remove(f.getRow(), { mode: 'tenant_purge', purgeId: 'operation-A' })).deleted).toBe(false);
    expect(f.storage.deleteStoredObject).not.toHaveBeenCalled();
    expect(f.recordings.deleteOne).not.toHaveBeenCalled();
  });
});
