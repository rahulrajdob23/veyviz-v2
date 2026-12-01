import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Storage } from '@google-cloud/storage';
import { createHash, randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { GcsRecordingObjectStorage } from '@veyviz/data-authority/dist/storage/gcs-object-storage';
import type { ObjectUploadReservation } from '@veyviz/data-authority/dist/storage/object-storage';
import { LprSnapshotUploadRequestSchema, LPR_SNAPSHOT_UPLOAD_TTL_MS } from '@veyviz/contracts/dist/lpr-snapshot-upload-v1';
import { LprRecognitionMaterializer } from '../domains/lpr-recognition-materializer.service';
import { withLprTenantWrite } from '../domains/lpr-tenant-fence';
import { LPR_SNAPSHOT_UPLOAD_MODEL, LPR_SNAPSHOT_ADMISSION_MODEL } from './lpr-snapshot-upload.model';

type Grant = Record<string, any>;
const segment = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
export function managedSnapshotPointer(payload: Record<string, unknown>) {
  const body = payload.body && typeof payload.body === 'object' && !Array.isArray(payload.body)
    ? payload.body as Record<string, any> : payload;
  const snapshot = body.snapshot && typeof body.snapshot === 'object' && !Array.isArray(body.snapshot)
    ? body.snapshot as Record<string, unknown> : {};
  return [snapshot.bucket, snapshot.objectKey, snapshot.publicUrl, snapshot.url, body.snapshotUrl].some(value => {
    if (typeof value !== 'string') return false;
    try { return decodeURIComponent(value).toLowerCase().includes('/lpr/snapshots/'); }
    catch { throw new BadRequestException('Invalid snapshot pointer'); }
  });
}

@Injectable()
export class LprSnapshotUploadService implements OnModuleInit, OnModuleDestroy {
  private readonly storage = new GcsRecordingObjectStorage(() => new Storage({ timeout: 5000, retryOptions: { autoRetry: false } }));
  private readonly logger = new Logger(LprSnapshotUploadService.name);
  private cleanupTimer?: ReturnType<typeof setInterval>;
  private cleaning = false;
  constructor(@InjectModel(LPR_SNAPSHOT_UPLOAD_MODEL) private readonly grants: Model<Grant>,
    private readonly materializer: LprRecognitionMaterializer,
    @InjectModel(LPR_SNAPSHOT_ADMISSION_MODEL) private readonly admissions: Model<Grant>) {}

  onModuleInit() {
    this.cleanupTimer = setInterval(() => { void this.reconcileExpired().catch(() => this.logger.warn('LPR snapshot cleanup scan failed')); }, 60_000);
    this.cleanupTimer.unref();
  }
  onModuleDestroy() { if (this.cleanupTimer) clearInterval(this.cleanupTimer); }

  async issue(tenantId: string, principalId: string, raw: unknown) {
    if (!segment(tenantId) || !segment(principalId)) throw new BadRequestException('Invalid upload authority');
    const request = LprSnapshotUploadRequestSchema.parse(raw);
    const indexes = await this.grants.collection.indexes();
    const required = [
      ['lpr_snapshot_request_v1', { tenantId: 1, principalId: 1, requestId: 1 }],
      ['lpr_snapshot_object_v1', { tenantId: 1, 'object.bucketName': 1, 'object.objectKey': 1 }],
    ] as const;
    if (required.some(([name, key]) => !indexes.some(index => index.name === name && index.unique === true &&
      JSON.stringify(index.key) === JSON.stringify(key) && !index.partialFilterExpression && !index.sparse)))
      throw new ServiceUnavailableException('LPR snapshot identity indexes unavailable');
    if (!indexes.some(index => index.name === 'lpr_snapshot_recognition_v1' && index.unique === true &&
      JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, recognitionId: 1 }) &&
      JSON.stringify(index.partialFilterExpression) === JSON.stringify({ state: { $in: ['reserved', 'settled'] } }) && !index.sparse))
      throw new ServiceUnavailableException('LPR snapshot recognition index unavailable');
    const admissionIndexes = await this.admissions.collection.indexes();
    if (!admissionIndexes.some(index => index.name === 'lpr_snapshot_admission_v1' && index.unique === true &&
      JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, principalId: 1 }) && !index.partialFilterExpression && !index.sparse))
      throw new ServiceUnavailableException('LPR snapshot admission index unavailable');
    if (this.grants.db !== this.admissions.db) throw new ServiceUnavailableException('LPR snapshot transactional owner unavailable');
    const bucket = process.env.LPR_SNAPSHOT_BUCKET?.trim();
    if (!bucket || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) throw new ServiceUnavailableException('LPR snapshot storage unavailable');
    const recognitionId = this.materializer.recognitionIdentity({ tenantId, body: request });
    if (!recognitionId) throw new BadRequestException('Invalid recognition identity');
    const requestDigest = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const id = randomUUID(), createdAt = Date.now(), expiresAt = createdAt + LPR_SNAPSHOT_UPLOAD_TTL_MS;
    const extension = request.contentType === 'image/png' ? 'png' : request.contentType === 'image/webp' ? 'webp' : 'jpg';
    if (!segment(request.camera.id)) throw new BadRequestException('Invalid upload camera');
    const object = { bucketName: bucket, objectKey: `tenants/${tenantId}/lpr/snapshots/${request.camera.id}/${id}.${extension}` };
    const input: ObjectUploadReservation = { expectedContentType: request.contentType, expectedSizeBytes: request.sizeBytes,
      md5Base64: request.md5Base64, expiresAt };
    const grant = await withLprTenantWrite(this.grants.db, tenantId, async session => {
      let selected: Grant | null = await this.grants.findOne({ tenantId, principalId, requestId: request.requestId }).session(session).lean();
      if (selected && selected.requestDigest !== requestDigest) throw new ConflictException('Upload request identity conflicts');
      if (!selected) {
        await this.admissions.updateOne({ tenantId, principalId },
          { $setOnInsert: { tenantId, principalId, grantIds: [] } }, { upsert: true, session });
        const admission = await this.admissions.updateOne({ tenantId, principalId, $expr: { $lt: [{ $size: '$grantIds' }, 8] } },
          { $push: { grantIds: id } }, { session });
        if (admission.modifiedCount !== 1) throw new ServiceUnavailableException('LPR snapshot admission limit reached');
        const [created] = await this.grants.create([{ id, tenantId, principalId, requestId: request.requestId, requestDigest, recognitionId,
          cameraId: request.camera.id, object, input, state: 'reserved', createdAt, expiresAt, nextCleanupAt: expiresAt }], { session });
        selected = created.toObject();
      }
      if (!selected || selected.state !== 'reserved' || selected.expiresAt <= Date.now()) throw new ConflictException('Upload request no longer active');
      const attempt = await this.grants.updateOne({ _id: selected._id, state: 'reserved', expiresAt: { $gt: Date.now() }, signingAttempts: { $lt: 5 } },
        { $inc: { signingAttempts: 1 } }, { session });
      if (attempt.modifiedCount !== 1) throw new ConflictException('LPR upload signing attempts exhausted');
      return selected;
    });
    const started = await this.storage.createUpload(grant.object, grant.input);
    return { data: { uploadGrantId: grant.id, uploadUrl: started.url, method: started.method, headers: started.headers,
      expiresAt: grant.expiresAt, snapshot: { bucket: grant.object.bucketName, objectKey: grant.object.objectKey } } };
  }

  async verify(tenantId: string, principalId: string, cameraId: string, recognitionId: string, bucket: string, objectKey: string) {
    const grant = await this.grants.findOne({ tenantId, principalId, cameraId, recognitionId,
      'object.bucketName': bucket, 'object.objectKey': objectKey }).lean();
    if (!grant || !['reserved', 'settled'].includes(grant.state)) throw new ConflictException('LPR upload grant unavailable');
    if (grant.state !== 'settled' && grant.expiresAt <= Date.now()) throw new ConflictException('LPR upload grant expired');
    const receipt = grant.receipt ?? await this.storage.inspectUploadedObject(grant.object);
    if (receipt.contentType !== grant.input.expectedContentType || receipt.sizeBytes !== grant.input.expectedSizeBytes ||
      receipt.md5Base64 !== grant.input.md5Base64 || !/^[1-9][0-9]*$/.test(receipt.version) || !Number.isFinite(Date.parse(receipt.timeCreated)) ||
      Date.parse(receipt.timeCreated) < grant.createdAt - 5000 || Date.parse(receipt.timeCreated) > grant.expiresAt)
      throw new ConflictException('LPR upload settlement invalid');
    if (!grant.receipt) {
      const stream = await this.storage.read({ ...grant.object, version: receipt.version },
        { start: 0, end: Math.min(15, receipt.sizeBytes - 1), version: receipt.version, sizeBytes: receipt.sizeBytes });
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const bytes = Buffer.concat(chunks);
      const image = receipt.contentType === 'image/jpeg' ? bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) :
        receipt.contentType === 'image/png' ? bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) :
          receipt.contentType === 'image/webp' && bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
      if (!image) throw new ConflictException('LPR snapshot content invalid');
      const won = await withLprTenantWrite(this.grants.db, tenantId, async session => {
        const updated = await this.grants.updateOne({ tenantId, id: grant.id, state: 'reserved', expiresAt: { $gt: Date.now() } },
          { $set: { state: 'settled', receipt } }, { session });
        if (updated.modifiedCount !== 1) return false;
        const released = await this.admissions.updateOne({ tenantId, principalId, grantIds: grant.id }, { $pull: { grantIds: grant.id } }, { session });
        if (released.modifiedCount !== 1) throw new ServiceUnavailableException('LPR snapshot admission inconsistent');
        return true;
      });
      if (!won) {
        const current = await this.grants.findOne({ tenantId, id: grant.id, state: 'settled' }).lean();
        if (!current || JSON.stringify(current.receipt) !== JSON.stringify(receipt)) throw new ConflictException('LPR upload settlement conflict');
      }
    }
    return { provider: 'gcs', owner: 'lpr', tenantId, cameraId, bucketName: bucket, objectKey,
      version: receipt.version, sizeBytes: receipt.sizeBytes, contentType: receipt.contentType };
  }

  async reconcileExpired(now = Date.now()) {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      const rows = await this.grants.find({ state: { $in: ['reserved', 'expired'] }, nextCleanupAt: { $lte: now }, expiresAt: { $lte: now } })
        .sort({ nextCleanupAt: 1, _id: 1 }).limit(32).lean();
      for (const row of rows) {
        try {
          await this.reconcileOne(row, now);
        } catch {
          this.logger.warn('LPR snapshot cleanup deferred');
          await withLprTenantWrite(this.grants.db, row.tenantId, async session => {
            await this.grants.updateOne({ _id: row._id, state: row.state, nextCleanupAt: row.nextCleanupAt },
              { $set: { nextCleanupAt: now + 15 * 60_000 } }, { session });
          }).catch(() => this.logger.warn('LPR snapshot cleanup deferral unavailable'));
        }
      }
    } finally { this.cleaning = false; }
  }

  private async reconcileOne(row: Grant, now: number) {
    if (!segment(row.tenantId) || !segment(row.principalId) || !segment(row.cameraId) ||
      row.object?.bucketName !== process.env.LPR_SNAPSHOT_BUCKET?.trim() ||
      row.object?.objectKey !== `tenants/${row.tenantId}/lpr/snapshots/${row.cameraId}/${row.id}.${row.input?.expectedContentType === 'image/png' ? 'png' : row.input?.expectedContentType === 'image/webp' ? 'webp' : 'jpg'}` ||
      !/^[0-9a-f-]{36}$/.test(row.id)) throw new ConflictException('LPR cleanup binding invalid');
    const claimed = await withLprTenantWrite(this.grants.db, row.tenantId, async session => {
      const result = await this.grants.updateOne({ _id: row._id, state: row.state, nextCleanupAt: row.nextCleanupAt, expiresAt: { $lte: now } },
        { $set: { state: 'expired', nextCleanupAt: now + 15 * 60_000 } }, { session });
      if (result.modifiedCount !== 1) return false;
      if (row.state === 'reserved') {
        const released = await this.admissions.updateOne({ tenantId: row.tenantId, principalId: row.principalId, grantIds: row.id },
          { $pull: { grantIds: row.id } }, { session });
        if (released.modifiedCount !== 1) throw new ServiceUnavailableException('LPR snapshot admission inconsistent');
      }
      return true;
    });
    if (!claimed) return;
    try {
      const metadata = await this.storage.inspectUploadedObject(row.object);
      if (metadata.sizeBytes !== row.input.expectedSizeBytes || metadata.contentType !== row.input.expectedContentType ||
        metadata.md5Base64 !== row.input.md5Base64 || Date.parse(metadata.timeCreated) < row.createdAt - 5000)
        throw new ConflictException('LPR orphan object differs from reservation');
      await this.storage.delete(row.object, metadata.version);
    } catch (error) {
      if ((error as { code?: string }).code !== 'STORAGE_OBJECT_MISSING') throw error;
    }
  }

  async verifyRecognition(payload: Record<string, unknown>) {
    const body = payload.body && typeof payload.body === 'object' && !Array.isArray(payload.body)
      ? payload.body as Record<string, any> : payload;
    const snapshot = body.snapshot && typeof body.snapshot === 'object' && !Array.isArray(body.snapshot)
      ? body.snapshot as Record<string, unknown> : {};
    if (!managedSnapshotPointer(payload)) return undefined;
    if (typeof snapshot.bucket !== 'string' || typeof snapshot.objectKey !== 'string' || snapshot.publicUrl || snapshot.url || body.snapshotUrl ||
      !/^tenants\/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\/lpr\/snapshots\/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(snapshot.objectKey))
      throw new BadRequestException('Invalid managed LPR snapshot pointer');
    const tenantId = payload.tenantId, uploader = payload.uploader as Record<string, unknown> | undefined;
    const camera = body.camera as Record<string, unknown> | undefined;
    const recognitionId = this.materializer.recognitionIdentity(payload);
    if (!segment(tenantId) || !segment(uploader?.principalId) || !segment(camera?.id) || !recognitionId)
      throw new ConflictException('LPR upload authority unavailable');
    return this.verify(tenantId, uploader.principalId, camera.id, recognitionId, snapshot.bucket, snapshot.objectKey);
  }
}
