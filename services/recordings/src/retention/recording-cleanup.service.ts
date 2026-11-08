import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { RecordingEntity } from '../models/recording.model';
import { RecordingDeletionIntentEntity, type RecordingDeletionMode, type RecordingDeletionObject } from '../models/recording-deletion-intent.model';
import { RecordingRetentionPolicyEntity } from '../models/recording-retention-policy.model';
import { StorageService } from '../services/storage.service';
import { RecordingUploadGrantService, RecordingSourceDeletePendingError } from '../uploads/recording-upload-grant.service';
import { RecordingStorageError, assertRecordingObjectScope } from '../storage/object-storage';
import { RecordingCleanupAuthorizer, RecordingCleanupAuthorizationError, type RecordingManualActionActor } from './recording-cleanup-authorizer.service';

export type RecordingDeletionReceipt = { deleted: boolean; status: 'completed' | 'pending' | 'blocked'; operationId: string; reasonCode?: string };
type CleanupContext = { mode: RecordingDeletionMode; actor?: RecordingManualActionActor; purgeId?: string; deadline?: number };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const dateMs = (value: unknown) => value instanceof Date ? value.getTime() : new Date(value as string).getTime();

@Injectable()
export class RecordingCleanupService {
  constructor(@InjectModel(RecordingEntity.name) private readonly recordings: Model<RecordingEntity>,
    @InjectModel(RecordingDeletionIntentEntity.name) private readonly intents: Model<RecordingDeletionIntentEntity>,
    @InjectModel(RecordingRetentionPolicyEntity.name) private readonly policies: Model<RecordingRetentionPolicyEntity>,
    private readonly storage: StorageService, private readonly authorizer: RecordingCleanupAuthorizer,
    @Optional() private readonly uploadGrants?: RecordingUploadGrantService) {}

  private fingerprint(row: RecordingEntity) {
    return hash([row.tenantId, row.id, row.cameraId, row.identityVersion, row.vaultKey, row.storageBucket,
      row.storageProvider, row.storageBindingId, row.storageBindingRevision, row.storageObjectVersion,
      row.thumbnailBucket, row.thumbnailKey, row.thumbnailObjectVersion, row.thumbnailReference, row.thumbnailJobId, row.tStart, row.tEnd,
      row.retentionPolicyRevision, row.retentionBoundAt, row.retainUntil]);
  }

  private objects(row: RecordingEntity): RecordingDeletionObject[] {
    const reference = { tenantId: row.tenantId, cameraId: row.cameraId, objectKey: row.vaultKey,
      ...(row.storageProvider ? { provider: row.storageProvider } : {}),
      ...(row.storageBindingId ? { bindingId: row.storageBindingId } : {}),
      ...(row.storageBindingRevision ? { bindingRevision: row.storageBindingRevision } : {}),
      ...(!row.storageBindingId && row.storageBucket ? { bucketName: row.storageBucket } : {}),
      ...(row.storageObjectVersion ? { version: row.storageObjectVersion } : {}) };
    assertRecordingObjectScope(reference);
    const result: RecordingDeletionObject[] = [{ role: 'recording', reference, requireHeadAbsence: !reference.version, disposition: 'pending' }];
    if (row.thumbnailReference) {
      assertRecordingObjectScope(row.thumbnailReference);
      if (row.thumbnailReference.tenantId !== row.tenantId || row.thumbnailReference.cameraId !== row.cameraId || (row.thumbnailReference.owner ?? 'recordings') !== 'recordings' || row.thumbnailReference.purpose || !row.thumbnailReference.version) throw new CleanupBlocked('STORAGE_BINDING_INVALID');
      result.push({ role: 'thumbnail', reference: row.thumbnailReference, requireHeadAbsence: false, disposition: 'pending' });
    } else if (row.thumbnailKey) {
      const thumbnail = { tenantId: row.tenantId, cameraId: row.cameraId, objectKey: row.thumbnailKey,
        bucketName: row.thumbnailBucket, ...(row.thumbnailObjectVersion ? { version: row.thumbnailObjectVersion } : {}) };
      assertRecordingObjectScope(thumbnail);
      result.push({ role: 'thumbnail', reference: thumbnail, requireHeadAbsence: !thumbnail.version, disposition: 'pending' });
    }
    return result;
  }

  private async authorize(row: RecordingEntity, context: CleanupContext) {
    if (row.thumbnailWriteFence === 'active') throw new CleanupDeferred('THUMBNAIL_WRITER_PENDING');
    if (row.retentionHold || row.thumbnailRetentionHold) throw new CleanupBlocked('RECORDING_HELD');
    if (context.mode === 'manual') return this.authorizer.assertAllowed(row.tenantId, row.cameraId, context.actor, 'recording.files.delete', row.id);
    if (context.mode === 'tenant_purge') return this.authorizer.assertPurgeAllowed(row.tenantId, context.purgeId);
    const policy = await this.policies.findOne({ tenantId: row.tenantId, cameraId: row.cameraId, revision: row.retentionPolicyRevision }).lean().exec();
    if (!Number.isSafeInteger(row.retentionPolicyRevision) || !policy?.enabled || !Number.isSafeInteger(policy.retentionMs) || policy.retentionMs! <= 0 ||
      !Number.isSafeInteger(row.tStart) || !Number.isSafeInteger(row.tEnd) || row.tEnd < row.tStart ||
      row.tStart < dateMs(policy.effectiveFrom) || dateMs(row.retentionBoundAt) < dateMs(policy.effectiveFrom) ||
      !Number.isFinite(dateMs(row.retentionBoundAt)) || !Number.isFinite(dateMs(row.retainUntil)) ||
      dateMs(row.retainUntil) !== row.tEnd + policy.retentionMs! || dateMs(row.retainUntil) > Date.now()) throw new CleanupBlocked('RETENTION_NOT_ELIGIBLE');
  }

  private async assertSourceWriterDrained(row: RecordingEntity) {
    if (!this.uploadGrants) throw new CleanupDeferred('RECORDING_UPLOAD_AUTHORITY_UNAVAILABLE');
    await this.uploadGrants.assertSourceDeleteAllowed({ tenantId: row.tenantId, cameraId: row.cameraId, recordingId: row.id,
      siteId: row.siteId, reference: this.objects(row)[0].reference });
  }

  async completedManual(tenantId: string, recordingId: string, allowedCameraIds: string[] | undefined, actor: RecordingManualActionActor | undefined) {
    this.authorizer.assertActor(actor);
    const intent = await this.intents.findOne({ tenantId, recordingId, mode: 'manual', principalId: actor!.principalId,
      ...(actor!.idempotencyKey ? { id: this.operationId(tenantId, recordingId, { mode: 'manual', actor }) } : {}) }).lean().exec();
    if (!intent || !allowedCameraIds?.includes(intent.cameraId)) return undefined;
    await this.authorizer.assertAllowed(tenantId, intent.cameraId, actor, 'recording.files.delete', recordingId);
    if (intent.status !== 'completed') await this.recoverAbsentRecord(intent);
    const current = await this.intents.findOne({ tenantId, id: intent.id }).lean().exec();
    if (current) return this.receipt(current);
    return this.receipt(intent);
  }

  private operationId(tenantId: string, id: string, context: CleanupContext, revision?: number) {
    return hash([tenantId, id, context.mode, context.mode === 'manual' ? [context.actor?.principalId, context.actor?.idempotencyKey ?? 'default'] : context.mode === 'retention' ? revision : context.purgeId]);
  }

  async remove(row: RecordingEntity, context: CleanupContext): Promise<RecordingDeletionReceipt> {
    const deadline = context.deadline ?? Date.now() + 20_000;
    const id = this.operationId(row.tenantId, row.id, context, row.retentionPolicyRevision);
    if (!row.id || !row.tenantId || !row.cameraId || row.identityVersion !== 1) return this.failure(id, new CleanupBlocked('RECORDING_IDENTITY_UNVERIFIED'));
    // Scope and original authority are checked even when a previous attempt completed.
    try { await this.authorize(row, context); await this.assertSourceWriterDrained(row); } catch (error) { return this.failure(id, error); }
    let intent: RecordingDeletionIntentEntity;
    try {
      intent = (await this.intents.findOneAndUpdate({ tenantId: row.tenantId, id }, { $setOnInsert: {
        id, tenantId: row.tenantId, recordingId: row.id, cameraId: row.cameraId,
        recordFingerprint: this.fingerprint(row), mode: context.mode, principalId: context.actor?.principalId,
        purgeId: context.purgeId, policyRevision: row.retentionPolicyRevision, objects: this.objects(row), status: 'pending', attempts: 0,
      } }, { upsert: true, new: true }).lean().exec())!;
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) return this.failure(id, error);
      intent = (await this.intents.findOne({ tenantId: row.tenantId, id }).lean().exec())!;
    }
    if (!intent || intent.recordFingerprint !== this.fingerprint(row)) return this.failure(id, new CleanupBlocked('RECORDING_CHANGED'));
    if (intent.status === 'completed') return this.receipt(intent);
    const token = randomUUID();
    intent = (await this.intents.findOneAndUpdate({ tenantId: row.tenantId, id, status: { $ne: 'completed' },
      $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: new Date() } }] },
      { $set: { leaseToken: token, leaseExpiresAt: new Date(Date.now() + 30_000), status: 'pending' }, $inc: { attempts: 1 } }, { new: true }).lean().exec())!;
    if (!intent) return { deleted: false, status: 'pending', operationId: id, reasonCode: 'CLEANUP_IN_PROGRESS' };
    const lease = { tenantId: row.tenantId, id, leaseToken: token };
    try {
      let previousOperationId: string | undefined;
      if (row.cleanupOperationId && row.cleanupOperationId !== id) {
        const previous = await this.intents.findOne({ tenantId: row.tenantId, id: row.cleanupOperationId }).lean().exec();
        if (!previous || previous.recordFingerprint !== intent.recordFingerprint || previous.leaseExpiresAt && dateMs(previous.leaseExpiresAt) > Date.now()) throw new CleanupBlocked('CLEANUP_IN_PROGRESS');
        // An independently authorized retry may take over a dormant operation, but never repin
        // an object which the previous intent already fenced to a provider generation.
        intent.objects = previous.objects;
        await this.saveObjects(lease, intent.objects);
        previousOperationId = previous.id;
      }
      const claimed = await this.recordings.updateOne({ tenantId: row.tenantId, id: row.id, cameraId: row.cameraId, thumbnailWriteFence: { $ne: 'active' },
        $or: [{ cleanupOperationId: { $exists: false } }, { cleanupOperationId: id }, ...(previousOperationId ? [{ cleanupOperationId: previousOperationId }] : [])] }, { $set: { cleanupOperationId: id } }).exec();
      if (!claimed.matchedCount) throw new CleanupBlocked('RECORDING_CHANGED');
      const boundary = async () => {
        if (Date.now() >= deadline) throw new CleanupDeferred('CLEANUP_BUDGET_EXHAUSTED');
        const renewed = await this.intents.updateOne({ ...lease, leaseExpiresAt: { $gt: new Date() } }, { $set: { leaseExpiresAt: new Date(Date.now() + 30_000) } }).exec();
        if (!renewed.matchedCount) throw new CleanupBlocked('CLEANUP_LEASE_LOST');
        const current = await this.recordings.findOne({ tenantId: row.tenantId, id: row.id, cameraId: row.cameraId, cleanupOperationId: id }).lean().exec();
        if (!current || this.fingerprint(current) !== intent.recordFingerprint) throw new CleanupBlocked('RECORDING_CHANGED');
        await this.authorize(current, context);
        await this.assertSourceWriterDrained(current);
        if (Date.now() >= deadline) throw new CleanupDeferred('CLEANUP_BUDGET_EXHAUSTED');
      };
      for (const object of intent.objects) {
        if (object.disposition !== 'pending') {
          if (!object.requireHeadAbsence && !object.replacementReference) continue;
          const disposition = object.disposition;
          // Older persisted deleted/missing markers did not prove current-head absence.
          object.disposition = 'pending';
          await boundary();
          await this.confirmHeadAbsence(object, deadline);
          object.disposition = disposition;
          await this.saveObjects(lease, intent.objects);
          continue;
        }
        await boundary();
        const capabilities = this.storage.storedObjectCapabilities(object.reference);
        if (!capabilities.manualDelete || !capabilities.immutableVersions) throw new CleanupBlocked('STORAGE_CAPABILITY_UNSUPPORTED');
        let disposition: 'deleted' | 'missing';
        try {
          const metadata = await this.providerCall(() => this.storage.readStoredObjectMetadata(object.reference), deadline);
          if (!metadata.immutableVersion || !metadata.version) throw new CleanupBlocked('STORAGE_CAPABILITY_UNSUPPORTED');
          if (object.reference.version && object.reference.version !== metadata.version) throw new CleanupBlocked('STORAGE_OBJECT_CHANGED');
          object.reference.version = metadata.version;
          // Persist exact provider identity before the irreversible operation; restart never repins a different version.
          await this.saveObjects(lease, intent.objects);
          const retention = await this.providerCall(() => this.storage.inspectStoredObjectRetention(object.reference), deadline);
          if (retention.state === 'held') throw new CleanupBlocked('STORAGE_OBJECT_HELD');
          if (retention.state !== 'clear') throw new CleanupBlocked('STORAGE_RETENTION_UNKNOWN');
          await boundary();
          await this.providerCall(() => this.storage.deleteStoredObject(object.reference), deadline);
          disposition = 'deleted';
        } catch (error) {
          if (error instanceof RecordingStorageError && error.code === 'STORAGE_OBJECT_MISSING') disposition = 'missing';
          else throw error;
        }
        if (object.requireHeadAbsence || object.replacementReference) await this.confirmHeadAbsence(object, deadline);
        // Persist terminal disposition only after every required absence proof succeeds.
        object.disposition = disposition;
        await this.saveObjects(lease, intent.objects);
      }
      await boundary();
      const sourceCas = Object.fromEntries(['identityVersion', 'vaultKey', 'storageBucket', 'storageProvider', 'storageBindingId', 'storageBindingRevision',
        'storageObjectVersion', 'thumbnailBucket', 'thumbnailKey', 'thumbnailObjectVersion', 'thumbnailReference', 'thumbnailJobId', 'tStart', 'tEnd', 'retentionPolicyRevision', 'retentionBoundAt', 'retainUntil']
        .map(key => [key, (row as unknown as Record<string, unknown>)[key] ?? { $exists: false }]));
      const result = await this.recordings.deleteOne({ tenantId: row.tenantId, id: row.id, cameraId: row.cameraId, cleanupOperationId: id,
        ...sourceCas, thumbnailWriteFence: { $ne: 'active' }, retentionHold: { $ne: true }, thumbnailRetentionHold: { $ne: true } }).exec();
      if (!result.deletedCount) throw new CleanupBlocked('RECORDING_CHANGED');
      await this.intents.updateOne(lease, { $set: { status: 'completed', completedAt: new Date() }, $unset: { reasonCode: 1, leaseToken: 1, leaseExpiresAt: 1 } }).exec();
      return { deleted: true, status: 'completed', operationId: id };
    } catch (error) {
      const receipt = this.failure(id, error);
      await this.intents.updateOne(lease, { $set: { status: receipt.status, reasonCode: receipt.reasonCode, objects: intent.objects }, $unset: { leaseToken: 1, leaseExpiresAt: 1 } }).exec();
      return receipt;
    }
  }

  private async confirmHeadAbsence(object: RecordingDeletionObject, deadline: number) {
    if (object.replacementReference) {
      try {
        await this.providerCall(() => this.storage.readStoredObjectMetadata(object.replacementReference!), deadline);
        throw new CleanupBlocked('STORAGE_OBJECT_CHANGED');
      } catch (error) {
        if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error;
      }
    }
    try {
      const head = await this.providerCall(() => this.storage.readStoredObjectMetadata({ ...object.reference, version: undefined }), deadline);
      // Never repin the delete target to this replacement or erase its only observed reference.
      object.replacementReference = { ...object.reference, version: head.version };
      throw new CleanupBlocked('STORAGE_OBJECT_CHANGED');
    } catch (error) {
      if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error;
    }
  }

  private async saveObjects(lease: { tenantId: string; id: string; leaseToken: string }, objects: RecordingDeletionObject[]) {
    const result = await this.intents.updateOne({ ...lease, leaseExpiresAt: { $gt: new Date() } }, { $set: { objects } }).exec();
    if (!result.matchedCount) throw new CleanupBlocked('CLEANUP_LEASE_LOST');
  }

  private async providerCall<T>(operation: () => Promise<T>, deadline: number): Promise<T> {
    const remaining = Math.min(2_000, deadline - Date.now());
    if (remaining <= 0) throw new CleanupDeferred('CLEANUP_BUDGET_EXHAUSTED');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([operation(), new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new CleanupDeferred('STORAGE_OPERATION_TIMEOUT')), remaining);
      })]);
    } finally { if (timer) clearTimeout(timer); }
    // A provider may finish later. Its exact version remains durably pinned;
    // timeout never erases that recovery binding or completes metadata deletion.
  }

  private receipt(intent: RecordingDeletionIntentEntity): RecordingDeletionReceipt {
    return { deleted: intent.status === 'completed', status: intent.status, operationId: intent.id, ...(intent.reasonCode ? { reasonCode: intent.reasonCode } : {}) };
  }
  private failure(operationId: string, error: unknown): RecordingDeletionReceipt {
    const known = error instanceof CleanupBlocked || error instanceof CleanupDeferred || error instanceof RecordingCleanupAuthorizationError || error instanceof RecordingStorageError || error instanceof RecordingSourceDeletePendingError;
    const reasonCode = known ? error.code : 'CLEANUP_UNAVAILABLE';
    const blocked = error instanceof CleanupBlocked || error instanceof RecordingCleanupAuthorizationError && error.code !== 'ACTION_AUTHORIZATION_UNAVAILABLE' ||
      error instanceof RecordingStorageError && ['STORAGE_BINDING_INVALID', 'STORAGE_OBJECT_CHANGED', 'STORAGE_CAPABILITY_UNSUPPORTED'].includes(error.code);
    return { deleted: false, status: blocked ? 'blocked' : 'pending', operationId, reasonCode };
  }

  async sweepDue(limit = 50) {
    const rows = await this.recordings.find({ identityVersion: 1, retainUntil: { $lte: new Date() }, retentionPolicyRevision: { $exists: true }, retentionHold: { $ne: true }, thumbnailRetentionHold: { $ne: true } })
      .sort({ retainUntil: 1, id: 1 }).limit(Math.max(1, Math.min(limit, 100))).lean().exec();
    const receipts: RecordingDeletionReceipt[] = [];
    for (const row of rows) receipts.push(await this.remove(row, { mode: 'retention' }));
    return receipts;
  }

  async finishTenantPurge(tenantId: string, purgeId?: string, deadline = Date.now() + 20_000) {
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    const unresolved = await this.intents.find({ tenantId, status: { $ne: 'completed' } }).limit(100).lean().exec();
    for (const intent of unresolved) {
      if (Date.now() >= deadline) return { complete: false, deletedIntents: 0, deletedPolicies: 0 };
      await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
      await this.recoverAbsentRecord(intent, deadline);
    }
    if (await this.intents.exists({ tenantId, status: { $ne: 'completed' } })) return { complete: false, deletedIntents: 0, deletedPolicies: 0 };
    const policies = await this.policies.deleteMany({ tenantId }).exec();
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    const intents = await this.intents.deleteMany({ tenantId, status: 'completed' }).exec();
    return { complete: true, deletedIntents: intents.deletedCount, deletedPolicies: policies.deletedCount };
  }

  private async recoverAbsentRecord(intent: RecordingDeletionIntentEntity, deadline = Date.now() + 20_000) {
    // Crash between metadata removal and marking the intent complete: all object dispositions
    // were durably saved first. Never infer absence from an unknown provider result.
    if (!intent.objects.length || intent.leaseExpiresAt && dateMs(intent.leaseExpiresAt) > Date.now()) return;
    if (await this.recordings.exists({ tenantId: intent.tenantId, id: intent.recordingId })) return;
    try {
      if (!this.uploadGrants) throw new CleanupDeferred('RECORDING_UPLOAD_AUTHORITY_UNAVAILABLE');
      const source = intent.objects.find(object => object.role === 'recording');
      if (!source) throw new CleanupBlocked('RECORDING_IDENTITY_UNVERIFIED');
      await this.uploadGrants.assertSourceDeleteAllowed({ tenantId: intent.tenantId, cameraId: intent.cameraId,
        recordingId: intent.recordingId, reference: source.reference });
    } catch (error) {
      const receipt = this.failure(intent.id, error);
      await this.intents.updateOne({ tenantId: intent.tenantId, id: intent.id, status: { $ne: 'completed' },
        $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: new Date() } }] },
        { $set: { status: receipt.status, reasonCode: receipt.reasonCode } }).exec();
      return;
    }
    for (const object of intent.objects) {
      const pending = object.disposition === 'pending';
      if (pending) {
        try { await this.providerCall(() => this.storage.readStoredObjectMetadata(object.reference), deadline); return; }
        catch (error) { if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') return; }
      }
      if (object.requireHeadAbsence || object.replacementReference) {
        try { await this.confirmHeadAbsence(object, deadline); }
        catch (error) {
          object.disposition = 'pending';
          const receipt = this.failure(intent.id, error);
          await this.intents.updateOne({ tenantId: intent.tenantId, id: intent.id, status: { $ne: 'completed' },
            $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: new Date() } }] },
            { $set: { objects: intent.objects, status: receipt.status, reasonCode: receipt.reasonCode } }).exec();
          return;
        }
      }
      if (pending) object.disposition = 'missing';
    }
    await this.intents.updateOne({ tenantId: intent.tenantId, id: intent.id, status: { $ne: 'completed' },
      $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: new Date() } }] },
      { $set: { objects: intent.objects, status: 'completed', completedAt: new Date() }, $unset: { reasonCode: 1, leaseToken: 1, leaseExpiresAt: 1 } }).exec();
  }
}

class CleanupBlocked extends Error { constructor(readonly code: string) { super(code); } }
class CleanupDeferred extends Error { constructor(readonly code: string) { super(code); } }
