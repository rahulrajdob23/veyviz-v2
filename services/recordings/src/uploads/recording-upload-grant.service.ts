import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
import { RecordingIngestUploadMediaSchema, RecordingUploadGrantReplySchema, type RecordingUploadRequest } from '@veyviz/contracts/dist/recording-upload-grant';
import type { RecordingIngestInput } from '../dto/media.dto';
import { StorageService } from '../services/storage.service';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';
import { RecordingUploadGrantEntity } from './recording-upload-grant.model';
import { RecordingStorageError, type StoredRecordingObject } from '../storage/object-storage';

export type VerifiedRecordingUpload = { grant: RecordingUploadGrantEntity; reference: StoredRecordingObject; captureFingerprint: string; sizeBytes: number; md5Base64: string };

export class RecordingSourceDeletePendingError extends Error {
  constructor(readonly code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' | 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' | 'RECORDING_UPLOAD_BINDING_CHANGED') { super(code); }
}
export type RecordingSourceDeleteScope = { tenantId: string; cameraId: string; recordingId: string; siteId?: string; reference: StoredRecordingObject };

@Injectable()
export class RecordingUploadGrantService {
  constructor(@InjectModel(RecordingUploadGrantEntity.name) private readonly grants: Model<RecordingUploadGrantEntity>,
    private readonly storage: StorageService, private readonly writes: RecordingSiteWriteBarrierService,
    private readonly authorizer: RecordingCleanupAuthorizer) {}

  async assertSourceDeleteAllowed(scope: RecordingSourceDeleteScope, now = Date.now()): Promise<void> {
    const { tenantId, cameraId, recordingId, siteId, reference } = scope;
    if (reference.tenantId !== tenantId || reference.cameraId !== cameraId) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
    if (await this.writes.hasOutstandingUploadCapability(tenantId, siteId, now)) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_CAPABILITY_PENDING');
    const grant = await this.grants.findOne({ tenantId, 'object.objectKey': reference.objectKey }).lean().exec();
    if (!grant) return; // Legacy source has no grant-backed writer; the site capability check still applies.
    const object = grant.object;
    if (grant.tenantId !== tenantId || grant.cameraId !== cameraId || grant.recordingId !== recordingId || siteId !== undefined && grant.siteId !== siteId ||
      object.tenantId !== tenantId || object.cameraId !== cameraId || object.objectKey !== reference.objectKey ||
      (object.provider ?? 'gcs') !== (reference.provider ?? 'gcs') || object.bindingId !== reference.bindingId || object.bindingRevision !== reference.bindingRevision ||
      object.bucketName !== reference.bucketName || !grant.objectVersion || reference.version !== grant.objectVersion || grant.purpose !== 'recording-capture' || !grant.createOnly)
      throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
    if (grant.expiresAt.getTime() > now) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_CAPABILITY_PENDING');
    // Expiry prevents a new request. It does not settle a PUT accepted before expiry;
    // consumed acknowledges ingest, not every possible replay of the native capability.
    // No provider-qualified settlement receipt exists in this grant schema yet.
    throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
  }

  async issue(tenantId: string, cameraId: string, siteId: string, request: RecordingUploadRequest) {
    const id = randomUUID(), now = Date.now(), ttlSeconds = request.ttlSeconds ?? 300;
    const expiresAt = now + ttlSeconds * 1000;
    const objectKey = `tenants/${tenantId}/recordings/${cameraId}/${request.recordingId}/${id}/clip.mp4`;
    // These selectors are owner configuration, never request fields. Historical rows retain their own binding.
    const bindingId = process.env.RECORDING_MEDIA_UPLOAD_BINDING_ID?.trim();
    const bindingRevision = process.env.RECORDING_MEDIA_UPLOAD_BINDING_REVISION?.trim();
    if (Boolean(bindingId) !== Boolean(bindingRevision)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const object = this.storage.resolveUploadObjectReference({ tenantId, cameraId, objectKey, ...(bindingId ? { bindingId, bindingRevision } : {}) });
    const legacy = request.sizeBytes === undefined;
    if (legacy && (object.bindingId || object.provider && object.provider !== 'gcs' || !object.bucketName)) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    await this.writes.reserveUpload(tenantId, siteId, expiresAt);
    await this.writes.withActiveWrite(tenantId, siteId, async session => {
      const pending = await this.grants.countDocuments({ tenantId, status: 'reserved', expiresAt: { $gt: new Date() } }).session(session).exec();
      if (pending >= 32) throw new ServiceUnavailableException('recording upload admission limit reached');
      await this.grants.create([{ id, tenantId, cameraId, siteId, recordingId: request.recordingId, purpose: 'recording-capture',
        object, createOnly: true, mode: legacy ? 'legacy-gcs' : 'verified', sizeBytes: request.sizeBytes, contentType: request.contentType, md5Base64: request.md5Base64,
        createdAt: new Date(now), expiresAt: new Date(expiresAt), status: 'reserved' }], { session });
    });
    const signed = legacy ? await this.storage.createLegacyStoredObjectUpload(object, { expectedContentType: request.contentType, expiresAt })
      : await this.storage.createStoredObjectUpload(object, { expectedContentType: request.contentType,
        expectedSizeBytes: request.sizeBytes!, md5Base64: request.md5Base64!, expiresAt });
    if (signed.exp !== expiresAt) throw new ConflictException('recording upload signer expiry mismatch');
    return RecordingUploadGrantReplySchema.parse({ uploadGrantId: id, uploadUrl: signed.url, method: signed.method,
      expiresAt, expiresInSeconds: ttlSeconds, headers: signed.headers, recordingMedia: { uploadGrantId: id,
        ...(object.bucketName ? { bucket: object.bucketName, objectKey: object.objectKey } : {}) },
      ...(object.bucketName ? { bucket: object.bucketName, objectKey: object.objectKey } : {}) });
  }

  async verify(tenantId: string, dto: RecordingIngestInput): Promise<VerifiedRecordingUpload> {
    const media = RecordingIngestUploadMediaSchema.parse(dto.media);
    const grant = await this.grants.findOne('uploadGrantId' in media ? { tenantId, id: media.uploadGrantId }
      : { tenantId, recordingId: dto.recordingId, cameraId: dto.camera.id, siteId: dto.site?.id,
        'object.bucketName': media.bucket, 'object.objectKey': media.objectKey }).lean().exec();
    if (!grant || grant.tenantId !== tenantId || grant.recordingId !== dto.recordingId || grant.cameraId !== dto.camera.id || grant.siteId !== dto.site?.id ||
      grant.purpose !== 'recording-capture' || grant.createOnly !== true || grant.status === 'cleanup_pending') throw new NotFoundException('recording upload grant unavailable');
    if (media.bucket !== undefined && (media.bucket !== grant.object.bucketName || media.objectKey !== grant.object.objectKey)) throw new NotFoundException('recording upload object does not match owner grant');
    if (grant.status !== 'consumed' && grant.expiresAt.getTime() <= Date.now()) throw new ConflictException('recording upload grant expired');
    const reference = { ...grant.object, ...(grant.objectVersion ? { version: grant.objectVersion } : {}) };
    const actual = await this.storage.inspectStoredObjectUpload(reference);
    const createdAt = Date.parse(actual.timeCreated);
    if (!Number.isSafeInteger(actual.sizeBytes) || actual.sizeBytes <= 0 || actual.sizeBytes > 536870912 ||
      (grant.sizeBytes !== undefined && actual.sizeBytes !== grant.sizeBytes) || (media.sizeBytes !== undefined && media.sizeBytes !== actual.sizeBytes) || actual.contentType !== grant.contentType ||
      (grant.md5Base64 !== undefined && actual.md5Base64 !== grant.md5Base64) || !/^[A-Za-z0-9+/]{21}[AQgw]==$/.test(actual.md5Base64) || !actual.version ||
      !Number.isFinite(createdAt) || createdAt < grant.createdAt.getTime() - 5000 || createdAt > grant.expiresAt.getTime()) throw new ConflictException('recording upload bytes differ from owner grant');
    if (grant.objectVersion && actual.version !== grant.objectVersion) throw new ConflictException('recording uploaded version changed');
    const captureFingerprint = createHash('sha256').update(JSON.stringify([dto.recordingId, dto.camera.id, dto.site?.id, dto.floor.id, dto.zone.id,
      dto.time.start, dto.time.end, media.durationSeconds ?? null, grant.id])).digest('hex');
    if (grant.status === 'consumed' && grant.captureFingerprint !== captureFingerprint) throw new ConflictException('recording upload grant already bound to another capture');
    return { grant, reference: { ...reference, version: actual.version }, captureFingerprint, sizeBytes: actual.sizeBytes, md5Base64: actual.md5Base64 };
  }

  async consume(upload: VerifiedRecordingUpload, session: ClientSession) {
    const { grant, reference, captureFingerprint } = upload;
    const row = await this.grants.findOne({ tenantId: grant.tenantId, id: grant.id }).session(session).lean().exec();
    if (!row || row.status === 'cleanup_pending') throw new ConflictException('recording upload grant unavailable');
    if (row.status === 'consumed') {
      if (row.captureFingerprint !== captureFingerprint || row.objectVersion !== reference.version) throw new ConflictException('recording upload grant already consumed');
      return;
    }
    if (row.expiresAt.getTime() <= Date.now()) throw new ConflictException('recording upload grant expired');
    const saved = await this.grants.updateOne({ tenantId: grant.tenantId, id: grant.id, status: 'reserved', expiresAt: { $gt: new Date() } },
      { $set: { status: 'consumed', captureFingerprint, objectVersion: reference.version, sizeBytes: upload.sizeBytes, md5Base64: upload.md5Base64, consumedAt: new Date() } }, { session }).exec();
    if (saved.modifiedCount !== 1) throw new ConflictException('recording upload grant changed');
  }

  /** Called after recording byte deletion completes and after tenant upload capabilities drain. */
  async purgeTenant(tenantId: string, purgeId?: string): Promise<number> {
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    const rows = await this.grants.find({ tenantId }).sort({ id: 1 }).limit(100).lean().exec();
    const deadline = Date.now() + 5_000;
    let deleted = 0;
    for (const row of rows) {
      if (Date.now() >= deadline) throw new ConflictException('recording upload grant purge pending');
      if (row.expiresAt.getTime() > Date.now()) throw new ConflictException('recording upload capability drain pending');
      if (row.status !== 'consumed') {
        await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
        const claimed = await this.grants.updateOne({ tenantId, id: row.id, status: row.status, expiresAt: { $lte: new Date() } }, { $set: { status: 'cleanup_pending' } }).exec();
        if (claimed.matchedCount !== 1) throw new ConflictException('recording upload cleanup ownership changed');
        let reference: StoredRecordingObject | undefined;
        try {
          const actual = await this.storage.inspectStoredObjectUpload(row.object);
          reference = { ...row.object, version: actual.version };
          await this.grants.updateOne({ tenantId, id: row.id, status: 'cleanup_pending' }, { $set: { objectVersion: actual.version, sizeBytes: actual.sizeBytes, md5Base64: actual.md5Base64 } }).exec();
        } catch (error) {
          if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error;
          // Expiry stops new requests, but does not prove that a previously begun
          // native PUT cannot still commit. Keep its last binding for reconciliation.
          throw new ConflictException('recording upload completion disposition unknown');
        }
        if (reference) {
          const retention = await this.storage.inspectStoredObjectRetention(reference);
          if (retention.state !== 'clear') throw new ConflictException('recording orphan upload disposition blocked');
          await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
          await this.storage.deleteStoredObject(reference);
          try { await this.storage.readStoredObjectMetadata(reference); throw new ConflictException('recording orphan upload delete pending'); }
          catch (error) { if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error; }
          // The observed version is gone, but an unconsumed bearer upload has no
          // terminal native-request receipt. Keep its recovery binding so a late
          // completion cannot become an untracked tenant object after purge.
          throw new ConflictException('recording upload completion disposition unknown');
        }
      }
      await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
      deleted += (await this.grants.deleteOne({ tenantId, id: row.id }).exec()).deletedCount;
    }
    if (await this.grants.exists({ tenantId })) throw new ConflictException('recording upload grant purge pending');
    return deleted;
  }
}
