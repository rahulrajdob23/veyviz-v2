import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
import { RecordingEntity } from '../models/recording.model';
import { RecordingThumbnailJobEntity } from './recording-thumbnail-job.model';
import { RecordingThumbnailRenderer, THUMBNAIL_MAX_INPUT } from './recording-thumbnail-renderer';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';
import { StorageService } from '../services/storage.service';
import { RecordingStorageError, type NativeUploadCompletion } from '../storage/object-storage';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const enabled = () => /^(true|1|on)$/i.test(process.env.RECORDING_THUMBNAIL_WORKER_ENABLED?.trim() ?? 'false');
@Injectable()
export class RecordingThumbnailService {
  constructor(@InjectModel(RecordingThumbnailJobEntity.name) private readonly jobs: Model<RecordingThumbnailJobEntity>,
    @InjectModel(RecordingEntity.name) private readonly recordings: Model<RecordingEntity>, private readonly storage: StorageService,
    private readonly writes: RecordingSiteWriteBarrierService, private readonly authority: RecordingCleanupAuthorizer) {}

  /** Called only inside genuine ingest's existing owner transaction, never by a browse route. */
  async admit(row: RecordingEntity, session: ClientSession) {
    if (!enabled() || row.thumbnailKey || row.thumbnailReference || row.thumbnailJobId || !row.siteId || !row.storageObjectVersion ||
      !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes! <= 0 || row.sizeBytes! > THUMBNAIL_MAX_INPUT) return;
    const source = { tenantId: row.tenantId, cameraId: row.cameraId, objectKey: row.vaultKey, provider: row.storageProvider ?? 'gcs' as const,
      ...(row.storageBindingId ? { bindingId: row.storageBindingId, bindingRevision: row.storageBindingRevision } : { bucketName: row.storageBucket }), version: row.storageObjectVersion };
    const capabilities = this.storage.storedObjectCapabilities(source);
    if (!capabilities.immutableVersions || !capabilities.verifiedUpload || !['gcs', 's3'].includes(source.provider)) return;
    if (await this.jobs.countDocuments({ tenantId: row.tenantId, state: { $in: ['queued', 'running', 'pending'] } }).session(session).limit(32).exec() >= 32) return;
    const id = hash([row.tenantId, row.id, source]);
    const output = { ...source, version: undefined, objectKey: row.vaultKey.slice(0, row.vaultKey.lastIndexOf('/') + 1) + `thumbnail-${id}.jpg` };
    await this.jobs.updateOne({ tenantId: row.tenantId, id }, { $setOnInsert: { id, tenantId: row.tenantId, cameraId: row.cameraId, siteId: row.siteId,
      recordingId: row.id, source, output, sourceSizeBytes: row.sizeBytes, state: 'queued', stage: 'none', createdAt: new Date(), updatedAt: new Date() } }, { upsert: true, session }).exec();
    const attached = await this.recordings.updateOne({ tenantId: row.tenantId, id: row.id, cleanupOperationId: { $exists: false }, thumbnailJobId: { $exists: false } },
      { $set: { thumbnailJobId: id, thumbnailWriteFence: 'not_started' } }, { session }).exec();
    if (!attached.matchedCount) throw new Error('THUMBNAIL_ADMISSION_CHANGED');
  }

  async runNext(renderer = new RecordingThumbnailRenderer(this.storage)): Promise<boolean> {
    const now = new Date();
    const candidate = await this.jobs.findOne({ cancelRequested: { $ne: true }, state: { $in: ['queued', 'running', 'pending'] },
      $and: [{ $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: now } }] },
        { $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: now } }] }] }).sort({ createdAt: 1 }).lean().exec();
    if (!candidate) return false;
    const token = randomUUID(); let job: RecordingThumbnailJobEntity | null = null;
    try {
      await this.writes.withActiveWrite(candidate.tenantId, candidate.siteId, async session => {
        job = await this.jobs.findOneAndUpdate({ tenantId: candidate.tenantId, id: candidate.id, state: candidate.state, stage: candidate.stage, cancelRequested: { $ne: true },
          $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: now } }] },
        { $set: { state: 'running', leaseToken: token, leaseExpiresAt: new Date(Date.now() + 90000), updatedAt: new Date() }, $inc: { attempts: 1 } }, { new: true, session }).lean().exec();
        if (!job) throw new Error('THUMBNAIL_LEASE_LOST');
        const attached = await this.recordings.updateOne({ tenantId: candidate.tenantId, id: candidate.recordingId, cameraId: candidate.cameraId,
          thumbnailJobId: candidate.id, cleanupOperationId: { $exists: false }, vaultKey: candidate.source.objectKey, storageObjectVersion: candidate.source.version },
        { $set: { thumbnailWriteFence: 'active' } }, { session }).exec();
        if (!attached.matchedCount) throw new Error('THUMBNAIL_SOURCE_CHANGED');
      });
      const current = job as RecordingThumbnailJobEntity | null; if (!current) return false;
      const signal = AbortSignal.timeout(60000);
      const move = async (stage: RecordingThumbnailJobEntity['stage'], set: Record<string, unknown> = {}) => {
        await this.authority.assertTenantWriteAllowed(current.tenantId);
        if (!await this.recordings.exists({ tenantId: current.tenantId, id: current.recordingId, cameraId: current.cameraId, thumbnailJobId: current.id, thumbnailWriteFence: 'active', cleanupOperationId: { $exists: false }, vaultKey: current.source.objectKey, storageObjectVersion: current.source.version })) throw new Error('THUMBNAIL_SOURCE_CHANGED');
        const changed = await this.jobs.updateOne({ tenantId: current.tenantId, id: current.id, leaseToken: token,
          leaseExpiresAt: { $gt: new Date() }, stage: current.stage, cancelRequested: { $ne: true } }, { $set: { stage, ...set, updatedAt: new Date() } }).exec();
        if (!changed.matchedCount) throw new Error('THUMBNAIL_LEASE_LOST');
        current.stage = stage; Object.assign(current, set);
      };
      let completion: NativeUploadCompletion;
      if (current.stage !== 'none') {
        if (!current.nativeSession || !current.nativeInput) throw new Error('THUMBNAIL_NATIVE_UNKNOWN');
        completion = await this.storage.reconcileNativeUploadSession(current.output, current.nativeSession, { ...current.nativeInput, signal });
      } else {
        const rendered = await renderer.render(current.source, current.sourceSizeBytes, signal);
        const nativeInput = { expectedContentType: 'image/jpeg', expectedSizeBytes: rendered.bytes.length, md5Base64: rendered.md5Base64,
          expiresAt: Date.now() + 60000, bindingHash: `sha256:${hash([current.id, current.output, rendered.bytes.length, rendered.md5Base64])}` };
        await move('initializing', { nativeInput }); // Native creation is single-attempt; never repeat after uncertainty.
        const started = await this.storage.createNativeUploadSession(current.output, { ...nativeInput, signal });
        if (started.session.bindingHash !== nativeInput.bindingHash || started.exp !== nativeInput.expiresAt) throw new Error('THUMBNAIL_NATIVE_BINDING');
        await move('issued', { nativeSession: started.session }); // Raw bearer URL stays in this stack frame only.
        await move('uploading');
        const response = await fetch(started.url, { method: 'PUT', headers: started.headers, body: new Uint8Array(rendered.bytes), redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
        if (!response.ok) { await response.body?.cancel(); throw new Error('THUMBNAIL_NATIVE_UNKNOWN'); }
        await response.body?.cancel();
        await move('uploaded'); await move('finalizing');
        completion = await this.storage.completeNativeUploadSession(current.output, started.session, { ...nativeInput, signal });
      }
      this.validateCompletion(current, completion);
      const output = { ...current.output, version: completion.version };
      const pinned = await this.jobs.updateOne({ tenantId: current.tenantId, id: current.id, leaseToken: token, leaseExpiresAt: { $gt: new Date() } },
        { $set: { stage: 'settled', output, nativeCompletion: completion, updatedAt: new Date() } }).exec();
      if (!pinned.matchedCount) throw new Error('THUMBNAIL_LEASE_LOST');
      // A lost publication CAS must never discard the settled output or its cleanup reference.
      await this.writes.withActiveWrite(current.tenantId, current.siteId, async session => {
        const published = await this.recordings.updateOne({ tenantId: current.tenantId, id: current.recordingId, cameraId: current.cameraId,
          thumbnailJobId: current.id, thumbnailWriteFence: 'active', cleanupOperationId: { $exists: false },
          vaultKey: current.source.objectKey, storageObjectVersion: current.source.version },
        { $set: { thumbnailReference: output, thumbnailKey: output.objectKey, thumbnailBucket: output.bucketName,
          thumbnailObjectVersion: completion.version, thumbnailGeneratedAt: Date.now(), thumbnailWriteFence: 'settled' } }, { session }).exec();
        if (!published.matchedCount) throw new Error('THUMBNAIL_PUBLICATION_PENDING');
        const finished = await this.jobs.updateOne({ tenantId: current.tenantId, id: current.id, leaseToken: token, cancelRequested: { $ne: true }, stage: 'settled' },
          { $set: { state: 'completed', updatedAt: new Date() }, $unset: { leaseToken: 1, leaseExpiresAt: 1, reasonCode: 1, nextAttemptAt: 1 } }, { session }).exec();
        if (!finished.matchedCount) throw new Error('THUMBNAIL_PUBLICATION_PENDING');
      });
      return true;
    } catch {
      const beforeNative = await this.jobs.findOne({ tenantId: candidate.tenantId, id: candidate.id, leaseToken: token, stage: 'none' }).lean().exec();
      if (beforeNative) {
        try {
          await this.writes.withActiveWrite(candidate.tenantId, candidate.siteId, async session => {
            const released = await this.jobs.updateOne({ tenantId: candidate.tenantId, id: candidate.id, leaseToken: token, stage: 'none' },
              { $set: { state: (beforeNative.attempts ?? 0) < 3 ? 'queued' : 'cancelled', reasonCode: 'THUMBNAIL_DERIVATION_UNAVAILABLE', nextAttemptAt: new Date(Date.now() + 60000) },
                $unset: { leaseToken: 1, leaseExpiresAt: 1 } }, { session }).exec();
            if (!released.matchedCount) throw new Error('THUMBNAIL_LEASE_LOST');
            const cleared = await this.recordings.updateOne({ tenantId: candidate.tenantId, id: candidate.recordingId, thumbnailJobId: candidate.id, thumbnailWriteFence: 'active' },
              { $set: { thumbnailWriteFence: 'not_started' } }, { session }).exec();
            if (!cleared.matchedCount) throw new Error('THUMBNAIL_LEASE_LOST');
          });
        } catch { /* Lost authority or takeover preserves the current writer fence. */ }
        return false;
      }
      const released = await this.jobs.updateOne({ tenantId: candidate.tenantId, id: candidate.id, leaseToken: token },
        { $set: { state: 'pending', reasonCode: 'THUMBNAIL_RECOVERY_PENDING', nextAttemptAt: new Date(Date.now() + 60000), updatedAt: new Date() }, $unset: { leaseToken: 1, leaseExpiresAt: 1 } }).exec();
      if (!released.matchedCount) await this.jobs.updateOne({ tenantId: candidate.tenantId, id: candidate.id, state: { $in: ['queued', 'pending', 'running'] },
        $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: new Date() } }] }, { $set: { nextAttemptAt: new Date(Date.now() + 60000) } }).exec();
      if (!await this.recordings.exists({ tenantId: candidate.tenantId, id: candidate.recordingId })) await this.jobs.updateOne({ tenantId: candidate.tenantId, id: candidate.id, stage: 'none' },
        { $set: { state: 'cancelled' }, $unset: { leaseToken: 1, leaseExpiresAt: 1 } }).exec();
      return false;
    }
  }

  private validateCompletion(job: RecordingThumbnailJobEntity, receipt: NativeUploadCompletion) {
    const input = job.nativeInput, session = job.nativeSession;
    if (!input || !session || receipt.nativeWriteSettled !== true || receipt.bindingHash !== input.bindingHash || receipt.sessionHash !== session.sessionHash ||
      receipt.protocol !== session.protocol || receipt.contentType !== 'image/jpeg' || receipt.sizeBytes !== input.expectedSizeBytes || receipt.md5Base64 !== input.md5Base64 || !receipt.version ||
      !Number.isFinite(Date.parse(receipt.timeCreated))) throw new Error('THUMBNAIL_NATIVE_BINDING');
  }

  /** Runs after the tenant fence; no new worker may start native work in PURGING. */
  async prepareTenantPurge(tenantId: string, purgeId?: string) {
    await this.authority.assertPurgeAllowed(tenantId, purgeId);
    await this.jobs.updateMany({ tenantId, state: { $nin: ['disposed', 'cancelled'] } }, { $set: { cancelRequested: true } }).exec();
    const deadline = Date.now() + 5000;
    const rows = await this.jobs.find({ tenantId, state: { $nin: ['disposed', 'cancelled'] } }).sort({ createdAt: 1 }).limit(2).lean().exec();
    for (const job of rows) {
      if (Date.now() >= deadline) throw new ConflictException('Recording thumbnail cleanup pending');
      if (job.leaseExpiresAt && job.leaseExpiresAt.getTime() > Date.now()) throw new ConflictException('Recording thumbnail writer drain pending');
      await this.authority.assertPurgeAllowed(tenantId, purgeId);
      if (job.stage === 'none') { await this.finishCancelled(job); continue; }
      try {
        if (!job.nativeSession || !job.nativeInput) throw new Error('THUMBNAIL_NATIVE_UNKNOWN');
        if (job.stage !== 'settled' && job.stage !== 'aborted') {
          try {
            const completion = await this.storage.reconcileNativeUploadSession(job.output, job.nativeSession, job.nativeInput);
            this.validateCompletion(job, completion); job.output = { ...job.output, version: completion.version }; job.stage = 'settled';
            await this.jobs.updateOne({ tenantId, id: job.id }, { $set: { output: job.output, stage: 'settled', nativeCompletion: completion } }).exec();
          } catch (error) {
            if (!['issued', 'uploading', 'uploaded'].includes(job.stage)) throw error;
            const won = await this.jobs.updateOne({ tenantId, id: job.id, stage: job.stage }, { $set: { stage: 'aborting' } }).exec();
            if (!won.matchedCount) throw new Error('THUMBNAIL_NATIVE_UNKNOWN');
            await this.authority.assertPurgeAllowed(tenantId, purgeId);
            const aborted = await this.storage.abortNativeUploadSession(job.output, job.nativeSession, job.nativeInput);
            if (aborted.nativeWriteSettled !== true || aborted.bindingHash !== job.nativeInput.bindingHash || aborted.sessionHash !== job.nativeSession.sessionHash || aborted.protocol !== job.nativeSession.protocol) throw new Error('THUMBNAIL_NATIVE_UNKNOWN');
            if (aborted.outcome === 'completed' && aborted.completion) {
              this.validateCompletion(job, aborted.completion); job.output = { ...job.output, version: aborted.completion.version }; job.stage = 'settled';
            } else if (aborted.outcome === 'aborted') job.stage = 'aborted';
            else throw new Error('THUMBNAIL_NATIVE_UNKNOWN');
            await this.jobs.updateOne({ tenantId, id: job.id }, { $set: { output: job.output, stage: job.stage, nativeAbort: aborted, ...(aborted.completion ? { nativeCompletion: aborted.completion } : {}) } }).exec();
          }
        }
        if (job.stage === 'settled') {
          await this.assertNoReplacement(job);
          try {
            const hold = await this.providerCall(() => this.storage.inspectStoredObjectRetention(job.output));
            if (hold.state !== 'clear') throw new Error('THUMBNAIL_HELD');
            await this.authority.assertPurgeAllowed(tenantId, purgeId);
            await this.providerCall(() => this.storage.deleteStoredObject(job.output));
          } catch (error) { if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error; }
        }
        await this.confirmOutputAbsent(job);
        await this.authority.assertPurgeAllowed(tenantId, purgeId);
        await this.finishCancelled(job);
      } catch { throw new ConflictException('Recording thumbnail cleanup pending'); }
    }
    if (await this.jobs.exists({ tenantId, state: { $nin: ['disposed', 'cancelled'] } })) throw new ConflictException('Recording thumbnail cleanup pending');
  }
  private async providerCall<T>(operation: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([operation(), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('THUMBNAIL_PROVIDER_PENDING')), 2000); })]); }
    finally { if (timer) clearTimeout(timer); }
    // A late exact-version delete may finish after timeout; the durable job remains unsettled until readback proves disposition.
  }
  private async head(job: RecordingThumbnailJobEntity) {
    try {
      const metadata = await this.providerCall(() => this.storage.readStoredObjectMetadata({ ...job.output, version: undefined }));
      if (!metadata.version || !metadata.immutableVersion) throw new Error('THUMBNAIL_HEAD_UNKNOWN');
      if (metadata.version !== job.output.version) {
        job.outputReplacement = { ...job.output, version: metadata.version };
        await this.jobs.updateOne({ tenantId: job.tenantId, id: job.id }, { $set: { outputReplacement: job.outputReplacement } }).exec();
        throw new Error('THUMBNAIL_REPLACEMENT_HELD');
      }
      return metadata;
    } catch (error) { if (error instanceof RecordingStorageError && error.code === 'STORAGE_OBJECT_MISSING') return undefined; throw error; }
  }
  private async assertNoReplacement(job: RecordingThumbnailJobEntity) {
    if (job.outputReplacement) {
      try { await this.providerCall(() => this.storage.readStoredObjectMetadata(job.outputReplacement!)); throw new Error('THUMBNAIL_REPLACEMENT_HELD'); }
      catch (error) { if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error; }
    }
    await this.head(job);
  }
  private async confirmOutputAbsent(job: RecordingThumbnailJobEntity) {
    if (job.output.version) {
      try { await this.providerCall(() => this.storage.readStoredObjectMetadata(job.output)); throw new Error('THUMBNAIL_DISPOSITION_PENDING'); }
      catch (error) { if (!(error instanceof RecordingStorageError) || error.code !== 'STORAGE_OBJECT_MISSING') throw error; }
    }
    await this.assertNoReplacement(job);
    if (await this.head(job)) throw new Error('THUMBNAIL_DISPOSITION_PENDING');
  }
  private async finishCancelled(job: RecordingThumbnailJobEntity) {
    await this.jobs.updateOne({ tenantId: job.tenantId, id: job.id }, { $set: { state: 'disposed', updatedAt: new Date() }, $unset: { leaseToken: 1, leaseExpiresAt: 1 } }).exec();
    await this.recordings.updateOne({ tenantId: job.tenantId, id: job.recordingId, thumbnailJobId: job.id }, { $set: { thumbnailWriteFence: 'settled' } }).exec();
  }
  async finishTenantPurge(tenantId: string, purgeId?: string) {
    await this.authority.assertPurgeAllowed(tenantId, purgeId);
    if (await this.jobs.exists({ tenantId, state: { $nin: ['disposed', 'cancelled'] } }) || await this.recordings.exists({ tenantId })) throw new ConflictException('Recording thumbnail cleanup pending');
    await this.authority.assertPurgeAllowed(tenantId, purgeId);
    return (await this.jobs.deleteMany({ tenantId, state: { $in: ['disposed', 'cancelled'] } }).exec()).deletedCount;
  }
}
