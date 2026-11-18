import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ClientSession, Model } from 'mongoose';
import { RecordingIngestUploadMediaSchema, RecordingUploadGrantReplySchema, RecordingNativeUploadSessionSchema,
  RecordingNativeUploadCompletionSchema, RecordingNativeUploadAbortSchema, type RecordingUploadRequest } from '@veyviz/contracts/dist/recording-upload-grant';
import type { RecordingIngestInput } from '../dto/media.dto';
import { StorageService } from '../services/storage.service';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';
import { RecordingUploadGrantEntity } from './recording-upload-grant.model';
import { RecordingStorageError, type StoredRecordingObject } from '../storage/object-storage';

export type VerifiedRecordingUpload = { grant: RecordingUploadGrantEntity; reference: StoredRecordingObject; captureFingerprint: string; captureKind?: 'continuous'; sizeBytes: number; md5Base64: string };

export class RecordingSourceDeletePendingError extends ConflictException {
  constructor(readonly code: 'RECORDING_UPLOAD_CAPABILITY_PENDING' | 'RECORDING_UPLOAD_DISPOSITION_UNKNOWN' | 'RECORDING_UPLOAD_BINDING_CHANGED') { super(code); }
}
export type RecordingSourceDeleteScope = { tenantId: string; cameraId: string; recordingId: string; siteId?: string; reference: StoredRecordingObject };

export function recordingNativeGrantBindingHash(grant: RecordingUploadGrantEntity): string {
  const object = grant.object;
  return `sha256:${createHash('sha256').update(JSON.stringify([grant.tenantId, grant.cameraId, grant.siteId, grant.recordingId, grant.id, grant.purpose,
    object.owner ?? 'recordings', object.purpose ?? null, object.exportJobId ?? null, object.provider ?? 'gcs', object.bindingId ?? null, object.bindingRevision ?? null, object.bucketName ?? null, object.objectKey,
    grant.sizeBytes ?? null, grant.contentType, grant.md5Base64 ?? null, grant.expiresAt.getTime()])).digest('hex')}`;
}

export function hasSettledRecordingNativeWrite(grant: RecordingUploadGrantEntity, now = Date.now(), allowLateCleanup = false): boolean {
  const session = grant.nativeSession, descriptor = RecordingNativeUploadSessionSchema.safeParse(session?.descriptor),
    completion = RecordingNativeUploadCompletionSchema.safeParse(grant.nativeCompletion);
  if (grant.mode !== 'verified' || session?.state !== 'settled' || !descriptor.success || !completion.success ||
    !(grant.nativeWriteSettledAt instanceof Date) || !Number.isFinite(grant.nativeWriteSettledAt.getTime()) ||
    grant.nativeWriteSettledAt.getTime() < grant.createdAt.getTime() || grant.nativeWriteSettledAt.getTime() > now) return false;
  const expected = recordingNativeGrantBindingHash(grant), receipt = completion.data;
  const protocol = grant.object.provider === 's3' ? 's3-multipart-single-v1' : !grant.object.provider || grant.object.provider === 'gcs' ? 'gcs-resumable-v1' : undefined;
  return session.bindingHash === expected && descriptor.data.bindingHash === expected && receipt.bindingHash === expected &&
    session.protocol === protocol && session.protocol === descriptor.data.protocol && receipt.protocol === descriptor.data.protocol && receipt.sessionHash === descriptor.data.sessionHash &&
    receipt.version === grant.objectVersion && receipt.sizeBytes === grant.sizeBytes && receipt.contentType === grant.contentType && receipt.md5Base64 === grant.md5Base64 &&
    Date.parse(receipt.timeCreated) >= grant.createdAt.getTime() - 5000 &&
    Date.parse(receipt.timeCreated) <= (allowLateCleanup ? grant.nativeWriteSettledAt.getTime() : grant.expiresAt.getTime());
}

@Injectable()
export class RecordingUploadGrantService {
  constructor(@InjectModel(RecordingUploadGrantEntity.name) private readonly grants: Model<RecordingUploadGrantEntity>,
    private readonly storage: StorageService, private readonly writes: RecordingSiteWriteBarrierService,
    private readonly authorizer: RecordingCleanupAuthorizer) {}

  async assertSourceDeleteAllowed(scope: RecordingSourceDeleteScope, now = Date.now()): Promise<void> {
    const { tenantId, cameraId, recordingId, siteId, reference } = scope;
    if (reference.tenantId !== tenantId || reference.cameraId !== cameraId || (reference.owner ?? 'recordings') !== 'recordings' || reference.purpose || reference.exportJobId)
      throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
    const grant = await this.grants.findOne({ tenantId, 'object.objectKey': reference.objectKey }).lean().exec();
    if (!grant) {
      if (await this.writes.hasOutstandingUploadCapability(tenantId, siteId, now)) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_CAPABILITY_PENDING');
      return; // Legacy source without a matching grant still observes the site capability fence.
    }
    const object = grant.object;
    if (grant.tenantId !== tenantId || grant.cameraId !== cameraId || grant.recordingId !== recordingId || siteId !== undefined && grant.siteId !== siteId ||
      object.tenantId !== tenantId || object.cameraId !== cameraId || object.objectKey !== reference.objectKey ||
      (object.owner ?? 'recordings') !== (reference.owner ?? 'recordings') || object.purpose || object.exportJobId ||
      (object.provider ?? 'gcs') !== (reference.provider ?? 'gcs') || object.bindingId !== reference.bindingId || object.bindingRevision !== reference.bindingRevision ||
      object.bucketName !== reference.bucketName || !grant.objectVersion || reference.version !== grant.objectVersion || grant.purpose !== 'recording-capture' || !grant.createOnly)
      throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
    if (grant.nativeSession && object.objectKey !== `tenants/${tenantId}/recordings/${cameraId}/${recordingId}/${grant.id}/clip.mp4`)
      throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
    // A terminal single-use native session cannot create another object with its old part URL.
    // Other site reservations do not hold this distinct immutable source once its own receipt is verified.
    if (grant.status === 'consumed' && hasSettledRecordingNativeWrite(grant, now)) return;
    if (grant.expiresAt.getTime() > now || await this.writes.hasOutstandingUploadCapability(tenantId, siteId, now))
      throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_CAPABILITY_PENDING');
    // Legacy PUT expiry or consumed status alone cannot settle an already accepted native request.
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
    const grant: RecordingUploadGrantEntity = { id, tenantId, cameraId, siteId, recordingId: request.recordingId, purpose: 'recording-capture',
      object, createOnly: true, mode: legacy ? 'legacy-gcs' : 'verified', sizeBytes: request.sizeBytes, contentType: request.contentType, md5Base64: request.md5Base64,
      createdAt: new Date(now), expiresAt: new Date(expiresAt), status: 'reserved' };
    if (!legacy) {
      if (object.provider && !['gcs', 's3'].includes(object.provider)) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
      grant.nativeSession = { state: 'initializing', protocol: object.provider === 's3' ? 's3-multipart-single-v1' : 'gcs-resumable-v1',
        bindingHash: recordingNativeGrantBindingHash(grant) };
    }
    await this.writes.reserveUpload(tenantId, siteId, expiresAt);
    await this.writes.withActiveWrite(tenantId, siteId, async session => {
      const pending = await this.grants.countDocuments({ tenantId, status: { $in: ['reserved', 'cleanup_pending'] }, $or: [
        { expiresAt: { $gt: new Date() } }, { 'nativeSession.state': { $in: ['initializing', 'issued', 'finalizing', 'completion_unknown', 'aborting', 'abort_unknown'] } },
      ] }).session(session).exec();
      if (pending >= 32) throw new ServiceUnavailableException('recording upload admission limit reached');
      await this.grants.create([grant], { session });
    });
    const signed = legacy ? await this.storage.createLegacyStoredObjectUpload(object, { expectedContentType: request.contentType, expiresAt })
      : await this.storage.createNativeUploadSession(object, this.nativeInput(grant));
    if (signed.exp !== expiresAt || signed.exp <= Date.now()) throw new ConflictException('recording upload signer expiry mismatch');
    if (!legacy) {
      const descriptor = RecordingNativeUploadSessionSchema.parse('session' in signed ? signed.session : undefined);
      if (descriptor.bindingHash !== grant.nativeSession!.bindingHash || descriptor.protocol !== grant.nativeSession!.protocol) throw new ConflictException('recording native upload binding changed');
      await this.writes.withActiveWrite(tenantId, siteId, async session => {
        const saved = await this.grants.updateOne({ tenantId, id, status: 'reserved', 'nativeSession.state': 'initializing',
          'nativeSession.bindingHash': descriptor.bindingHash }, { $set: { nativeSession: { ...grant.nativeSession!, state: 'issued', descriptor } } }, { session }).exec();
        if (saved.modifiedCount !== 1) throw new ConflictException('recording native upload initialization changed');
      });
    }
    return RecordingUploadGrantReplySchema.parse({ uploadGrantId: id, uploadUrl: signed.url, method: signed.method,
      expiresAt, expiresInSeconds: ttlSeconds, headers: signed.headers, recordingMedia: { uploadGrantId: id,
        ...(object.bucketName ? { bucket: object.bucketName, objectKey: object.objectKey } : {}) },
      ...(object.bucketName ? { bucket: object.bucketName, objectKey: object.objectKey } : {}) });
  }

  async verify(tenantId: string, dto: RecordingIngestInput): Promise<VerifiedRecordingUpload> {
    const media = RecordingIngestUploadMediaSchema.parse(dto.media);
    const captureKind = dto.captureKind;
    if (captureKind !== undefined && captureKind !== 'continuous') throw new BadRequestException('Invalid recording capture kind');
    let grant = await this.grants.findOne('uploadGrantId' in media ? { tenantId, id: media.uploadGrantId }
      : { tenantId, recordingId: dto.recordingId, cameraId: dto.camera.id, siteId: dto.site?.id,
        'object.bucketName': media.bucket, 'object.objectKey': media.objectKey }).lean().exec();
    if (!grant || grant.tenantId !== tenantId || grant.recordingId !== dto.recordingId || grant.cameraId !== dto.camera.id || grant.siteId !== dto.site?.id ||
      grant.purpose !== 'recording-capture' || grant.createOnly !== true || grant.status === 'cleanup_pending') throw new NotFoundException('recording upload grant unavailable');
    if (media.bucket !== undefined && (media.bucket !== grant.object.bucketName || media.objectKey !== grant.object.objectKey)) throw new NotFoundException('recording upload object does not match owner grant');
    if (grant.status !== 'consumed' && grant.expiresAt.getTime() <= Date.now()) throw new ConflictException('recording upload grant expired');
    if (captureKind && (grant.mode !== 'verified' || !('uploadGrantId' in media))) throw new BadRequestException('Continuous capture requires a verified recording upload grant');
    const reference = { ...grant.object, ...(grant.objectVersion ? { version: grant.objectVersion } : {}) };
    const native = grant.nativeSession;
    if (native && (['initializing', 'aborting', 'abort_unknown', 'aborted'].includes(native.state) || native.bindingHash !== recordingNativeGrantBindingHash(grant))) throw new ConflictException('recording native upload unavailable');
    const descriptor = native ? RecordingNativeUploadSessionSchema.parse(native.descriptor) : undefined;
    if (descriptor && (descriptor.bindingHash !== native!.bindingHash || descriptor.protocol !== native!.protocol)) throw new ConflictException('recording native upload binding changed');
    let finalizer = false;
    if (descriptor && native!.state === 'issued') {
      const nativeGrant = grant;
      finalizer = await this.writes.withActiveWrite(tenantId, nativeGrant.siteId, async session => {
        const claimed = await this.grants.updateOne({ tenantId, id: nativeGrant.id, status: 'reserved', 'nativeSession.state': 'issued',
          'nativeSession.descriptor.sessionHash': descriptor.sessionHash }, { $set: { 'nativeSession.state': 'finalizing' } }, { session }).exec();
        return claimed.modifiedCount === 1;
      });
    }
    let actual: Awaited<ReturnType<StorageService['inspectStoredObjectUpload']>>;
    try {
      actual = descriptor ? RecordingNativeUploadCompletionSchema.parse(await (finalizer
        ? this.storage.completeNativeUploadSession(reference, descriptor, this.nativeInput(grant))
        : this.storage.reconcileNativeUploadSession(reference, descriptor, this.nativeInput(grant)))) : await this.storage.inspectStoredObjectUpload(reference);
    } catch (error) {
      if (finalizer) {
        try { await this.grants.updateOne({ tenantId, id: grant.id, 'nativeSession.state': 'finalizing',
          'nativeSession.descriptor.sessionHash': descriptor!.sessionHash }, { $set: { 'nativeSession.state': 'completion_unknown' } }).exec(); } catch { /* The retained finalizing fence also forbids another mutation. */ }
      }
      if (error instanceof RecordingStorageError && error.code === 'STORAGE_NATIVE_UPLOAD_PENDING') throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
      throw error;
    }
    const createdAt = Date.parse(actual.timeCreated);
    if (!Number.isSafeInteger(actual.sizeBytes) || actual.sizeBytes <= 0 || actual.sizeBytes > 536870912 ||
      (grant.sizeBytes !== undefined && actual.sizeBytes !== grant.sizeBytes) || (media.sizeBytes !== undefined && media.sizeBytes !== actual.sizeBytes) || actual.contentType !== grant.contentType ||
      (grant.md5Base64 !== undefined && actual.md5Base64 !== grant.md5Base64) || !/^[A-Za-z0-9+/]{21}[AQgw]==$/.test(actual.md5Base64) || !actual.version ||
      !Number.isFinite(createdAt) || createdAt < grant.createdAt.getTime() - 5000 || createdAt > grant.expiresAt.getTime()) throw new ConflictException('recording upload bytes differ from owner grant');
    if (grant.objectVersion && actual.version !== grant.objectVersion) throw new ConflictException('recording uploaded version changed');
    if (descriptor) {
      const completion = RecordingNativeUploadCompletionSchema.parse(actual);
      if (completion.bindingHash !== descriptor.bindingHash || completion.protocol !== descriptor.protocol || completion.sessionHash !== descriptor.sessionHash)
        throw new ConflictException('recording native upload completion binding changed');
      if (native!.state === 'settled') {
        if (!hasSettledRecordingNativeWrite(grant) || !isDeepStrictEqual(grant.nativeCompletion, completion)) throw new ConflictException('recording native upload receipt changed');
      } else {
        const settledAt = new Date(Date.now()), nativeGrant = grant;
        await this.writes.withActiveWrite(nativeGrant.tenantId, nativeGrant.siteId, async session => {
          const saved = await this.grants.updateOne({ tenantId, id: nativeGrant.id, status: 'reserved', 'nativeSession.state': { $in: ['finalizing', 'completion_unknown'] },
            'nativeSession.bindingHash': descriptor.bindingHash, 'nativeSession.descriptor.sessionHash': descriptor.sessionHash },
          { $set: { 'nativeSession.state': 'settled', nativeCompletion: completion, nativeWriteSettledAt: settledAt, objectVersion: completion.version } }, { session }).exec();
          if (saved.modifiedCount !== 1) {
            const current = await this.grants.findOne({ tenantId, id: nativeGrant.id }).session(session).lean().exec();
            if (!current || current.status === 'cleanup_pending' || !hasSettledRecordingNativeWrite(current) || !isDeepStrictEqual(current.nativeCompletion, completion))
              throw new ConflictException('recording native upload completion changed');
          }
        });
        grant = { ...grant, nativeSession: { ...native!, state: 'settled' }, nativeCompletion: completion, nativeWriteSettledAt: settledAt, objectVersion: completion.version };
      }
    }
    const captureFingerprint = createHash('sha256').update(JSON.stringify([dto.recordingId, dto.camera.id, dto.site?.id, dto.floor.id, dto.zone.id,
      dto.time.start, dto.time.end, media.durationSeconds ?? null, grant.id, ...(captureKind ? [captureKind] : [])])).digest('hex');
    if (grant.status === 'consumed' && grant.captureFingerprint !== captureFingerprint) throw new ConflictException('recording upload grant already bound to another capture');
    return { grant, reference: { ...reference, version: actual.version }, captureFingerprint, ...(captureKind ? { captureKind } : {}), sizeBytes: actual.sizeBytes, md5Base64: actual.md5Base64 };
  }

  async consume(upload: VerifiedRecordingUpload, session: ClientSession) {
    const { grant, reference, captureFingerprint } = upload;
    const row = await this.grants.findOne({ tenantId: grant.tenantId, id: grant.id }).session(session).lean().exec();
    if (!row || row.status === 'cleanup_pending') throw new ConflictException('recording upload grant unavailable');
    if ((grant.nativeSession || row.nativeSession) && (!hasSettledRecordingNativeWrite(row) || !isDeepStrictEqual(row.nativeCompletion, grant.nativeCompletion) || row.objectVersion !== reference.version))
      throw new ConflictException('recording native upload not settled');
    if (row.status === 'consumed') {
      if (row.captureFingerprint !== captureFingerprint || row.objectVersion !== reference.version) throw new ConflictException('recording upload grant already consumed');
      return;
    }
    if (row.expiresAt.getTime() <= Date.now()) throw new ConflictException('recording upload grant expired');
    const saved = await this.grants.updateOne({ tenantId: grant.tenantId, id: grant.id, status: 'reserved', expiresAt: { $gt: new Date() } },
      { $set: { status: 'consumed', captureFingerprint, objectVersion: reference.version, sizeBytes: upload.sizeBytes, md5Base64: upload.md5Base64, consumedAt: new Date() } }, { session }).exec();
    if (saved.modifiedCount !== 1) throw new ConflictException('recording upload grant changed');
  }

  private nativeInput(grant: RecordingUploadGrantEntity) {
    if (grant.mode !== 'verified' || !grant.nativeSession || !Number.isSafeInteger(grant.sizeBytes) || grant.sizeBytes! <= 0 || grant.sizeBytes! > 536_870_912 ||
      grant.contentType !== 'video/mp4' || !grant.md5Base64 || !/^[A-Za-z0-9+/]{21}[AQgw]==$/.test(grant.md5Base64) ||
      !Number.isFinite(grant.expiresAt.getTime()) || grant.nativeSession.bindingHash !== recordingNativeGrantBindingHash(grant)) throw new ConflictException('recording native upload binding changed');
    return { expectedContentType: grant.contentType, expectedSizeBytes: grant.sizeBytes!, md5Base64: grant.md5Base64,
      expiresAt: grant.expiresAt.getTime(), bindingHash: grant.nativeSession.bindingHash };
  }

  private async settleNativeCleanup(grant: RecordingUploadGrantEntity, purgeId?: string): Promise<{ grant: RecordingUploadGrantEntity; absent: boolean }> {
    if (hasSettledRecordingNativeWrite(grant, Date.now(), true)) return { grant, absent: false };
    const native = grant.nativeSession, descriptor = RecordingNativeUploadSessionSchema.safeParse(native?.descriptor);
    if (!native || native.state === 'initializing' || !descriptor.success) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
    if (native.bindingHash !== recordingNativeGrantBindingHash(grant) || descriptor.data.bindingHash !== native.bindingHash || descriptor.data.protocol !== native.protocol)
      throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
    let completion: ReturnType<typeof RecordingNativeUploadCompletionSchema.parse> | undefined;
    if (native.state === 'issued') {
      await this.authorizer.assertPurgeAllowed(grant.tenantId, purgeId);
      const claimed = await this.grants.updateOne({ tenantId: grant.tenantId, id: grant.id, status: 'cleanup_pending', 'nativeSession.state': 'issued',
        'nativeSession.descriptor.sessionHash': descriptor.data.sessionHash }, { $set: { 'nativeSession.state': 'aborting' } }).exec();
      if (claimed.modifiedCount !== 1) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
      try {
        await this.authorizer.assertPurgeAllowed(grant.tenantId, purgeId);
        const abort = RecordingNativeUploadAbortSchema.parse(await this.storage.abortNativeUploadSession(grant.object, descriptor.data, this.nativeInput(grant)));
        if (abort.protocol !== descriptor.data.protocol || abort.bindingHash !== native.bindingHash || abort.sessionHash !== descriptor.data.sessionHash)
          throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
        if (abort.outcome === 'completed') completion = abort.completion;
        else {
          await this.authorizer.assertPurgeAllowed(grant.tenantId, purgeId);
          const saved = await this.grants.updateOne({ tenantId: grant.tenantId, id: grant.id, status: 'cleanup_pending', 'nativeSession.state': 'aborting',
            'nativeSession.descriptor.sessionHash': descriptor.data.sessionHash }, { $set: { 'nativeSession.state': 'aborted', nativeAbort: abort } }).exec();
          if (saved.modifiedCount !== 1) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
          grant = { ...grant, nativeSession: { ...native, state: 'aborted' }, nativeAbort: abort };
        }
      } catch (error) {
        try { await this.grants.updateOne({ tenantId: grant.tenantId, id: grant.id, 'nativeSession.state': 'aborting',
          'nativeSession.descriptor.sessionHash': descriptor.data.sessionHash }, { $set: { 'nativeSession.state': 'abort_unknown' } }).exec(); } catch { /* The aborting fence remains durable. */ }
        if (error instanceof RecordingStorageError && ['STORAGE_CAPABILITY_UNSUPPORTED', 'STORAGE_NATIVE_UPLOAD_PENDING'].includes(error.code)) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
        throw error;
      }
    } else if (native.state !== 'aborted') {
      // An accepted completion may still be executing. Never race it with another
      // Complete/Abort request, even after its caller or operation lease expires.
      try { completion = RecordingNativeUploadCompletionSchema.parse(await this.storage.reconcileNativeUploadSession(grant.object, descriptor.data, this.nativeInput(grant))); }
      catch (error) { if (error instanceof RecordingStorageError && ['STORAGE_OBJECT_MISSING', 'STORAGE_NATIVE_UPLOAD_PENDING'].includes(error.code)) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN'); throw error; }
    }
    if (completion) {
      const settled: RecordingUploadGrantEntity = { ...grant, nativeSession: { ...native, state: 'settled' }, nativeCompletion: completion,
        nativeWriteSettledAt: new Date(Date.now()), objectVersion: completion.version };
      if (!hasSettledRecordingNativeWrite(settled, Date.now(), true)) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
      await this.authorizer.assertPurgeAllowed(grant.tenantId, purgeId);
      const saved = await this.grants.updateOne({ tenantId: grant.tenantId, id: grant.id, status: 'cleanup_pending',
        'nativeSession.state': { $in: ['finalizing', 'completion_unknown', 'aborting', 'abort_unknown', 'settled'] },
        'nativeSession.descriptor.sessionHash': descriptor.data.sessionHash }, { $set: { 'nativeSession.state': 'settled', nativeCompletion: completion,
          nativeWriteSettledAt: settled.nativeWriteSettledAt, objectVersion: completion.version } }).exec();
      if (saved.modifiedCount !== 1) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
      return { grant: settled, absent: false };
    }
    const abort = RecordingNativeUploadAbortSchema.safeParse(grant.nativeAbort);
    if (!abort.success || abort.data.outcome !== 'aborted' || abort.data.bindingHash !== native.bindingHash || abort.data.sessionHash !== descriptor.data.sessionHash ||
      abort.data.protocol !== descriptor.data.protocol || await this.storage.inspectStoredObjectAvailability(grant.object) !== 'missing')
      throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
    return { grant, absent: true };
  }

  /** Called after recording byte deletion completes and after tenant upload capabilities drain. */
  async purgeTenant(tenantId: string, purgeId?: string): Promise<number> {
    await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
    const rows = await this.grants.find({ tenantId }).sort({ id: 1 }).limit(100).lean().exec();
    const deadline = Date.now() + 5_000;
    let deleted = 0;
    for (const persisted of rows) {
      let row: RecordingUploadGrantEntity = persisted;
      if (Date.now() >= deadline) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
      if (row.expiresAt.getTime() > Date.now()) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_CAPABILITY_PENDING');
      if (row.status === 'consumed' && !hasSettledRecordingNativeWrite(row)) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
      if (row.status !== 'consumed') {
        await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
        const claimed = await this.grants.updateOne({ tenantId, id: row.id, status: row.status, expiresAt: { $lte: new Date() } }, { $set: { status: 'cleanup_pending' } }).exec();
        if (claimed.matchedCount !== 1) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_BINDING_CHANGED');
        if (row.nativeSession) {
          const settled = await this.settleNativeCleanup({ ...row, status: 'cleanup_pending' }, purgeId);
          row = settled.grant;
          if (!settled.absent) {
            const reference = { ...row.object, version: row.objectVersion! };
            const availability = await this.storage.inspectStoredObjectAvailability(reference);
            if (availability === 'unknown') throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
            if (availability === 'available') {
              const retention = await this.storage.inspectStoredObjectRetention(reference);
              if (retention.state !== 'clear') throw new ConflictException('recording orphan upload disposition blocked');
              await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
              await this.storage.deleteStoredObject(reference);
              try { await this.storage.readStoredObjectMetadata(reference); throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN'); }
              catch (error) { if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error; }
            }
          }
          await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
          deleted += (await this.grants.deleteOne({ tenantId, id: row.id, status: 'cleanup_pending', 'nativeSession.state': row.nativeSession!.state }).exec()).deletedCount;
          continue;
        }
        let reference: StoredRecordingObject | undefined;
        try {
          const actual = await this.storage.inspectStoredObjectUpload(row.object);
          reference = { ...row.object, version: actual.version };
          await this.grants.updateOne({ tenantId, id: row.id, status: 'cleanup_pending' }, { $set: { objectVersion: actual.version, sizeBytes: actual.sizeBytes, md5Base64: actual.md5Base64 } }).exec();
        } catch (error) {
          if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error;
          // Expiry stops new requests, but does not prove that a previously begun
          // native PUT cannot still commit. Keep its last binding for reconciliation.
          throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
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
          throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
        }
      }
      await this.authorizer.assertPurgeAllowed(tenantId, purgeId);
      deleted += (await this.grants.deleteOne({ tenantId, id: row.id }).exec()).deletedCount;
    }
    if (await this.grants.exists({ tenantId })) throw new RecordingSourceDeletePendingError('RECORDING_UPLOAD_DISPOSITION_UNKNOWN');
    return deleted;
  }
}
