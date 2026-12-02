import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FilterQuery, Model } from 'mongoose';
import type { Readable } from 'node:stream';
import {
  RecordingExportJobEntity,
  type RecordingExportAuditEvent,
  type RecordingExportOutput,
} from '../models/recording-export-job.model';
import { RecordingsService } from './recordings.service';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';
import type { StoredRecordingObject } from '../storage/object-storage';
import {
  PrivateObjectNotFoundError,
  StorageService,
  type PrivateObjectReadResult,
} from './storage.service';

export type RequestRecordingExportInput = {
  tenantId: string;
  principalId: string;
  recordingId: string;
  idempotencyKey: string;
  allowedCameraIds?: string[];
  selectedInterval?: { from: number; to: number };
};

export type ReadRecordingExportInput = {
  tenantId: string;
  principalId: string;
  jobId: string;
  allowedCameraIds?: string[];
};

export type OpenRecordingExportDownloadInput = ReadRecordingExportInput & {
  rangeHeader?: string;
};

export type RecordingExportDownload = Omit<PrivateObjectReadResult, 'stream'> & {
  stream: Readable;
};

export type ClaimRecordingExportInput = {
  tenantId: string;
  workerId: string;
};

export type RecordingNativeWriteState = 'not_started' | 'confirmed' | 'unknown';

export type CompleteRecordingExportInput = {
  tenantId: string;
  workerId: string;
  jobId: string;
  claimToken: string;
  nativeWriteState?: RecordingNativeWriteState;
  sizeBytes: number;
  checksumSha256?: string;
  actualFrameBounds?: { from: number; to: number };
  durationMs?: number;
};

export type RenewRecordingExportInput = {
  tenantId: string;
  workerId: string;
  jobId: string;
  claimToken: string;
};

export type FailRecordingExportInput = {
  tenantId: string;
  workerId: string;
  jobId: string;
  claimToken: string;
  retryable: boolean;
  nativeWriteState?: RecordingNativeWriteState;
  code?: string;
  message?: string;
};

export type ExpireRecordingExportsInput = {
  tenantId: string;
  workerId: string;
  limit?: number;
};

type RecordingExportJobRecord = RecordingExportJobEntity & { _id?: unknown };

type RecordingMediaMetadata = {
  id: string;
  tenantId: string;
  cameraId?: string;
  bucket?: string;
  objectKey: string;
  contentType: string;
  storedObject?: StoredRecordingObject;
  sizeBytes?: number;
  captureFrom?: number;
  captureTo?: number;
};

const OUTPUT_CONTENT_TYPE = 'video/mp4' as const;

@Injectable()
export class RecordingExportJobsService {
  constructor(
    @InjectModel(RecordingExportJobEntity.name)
    private readonly jobModel: Model<RecordingExportJobEntity>,
    private readonly recordings: RecordingsService,
    private readonly storage: StorageService,
    @Optional() private readonly cleanupAuthorizer?: RecordingCleanupAuthorizer,
  ) {}

  async request(input: RequestRecordingExportInput, now = new Date()) {
    const tenantId = this.requireObjectSegment(input.tenantId, 'tenantId');
    const principalId = this.requireBoundValue(input.principalId, 'principalId', 512);
    const recordingId = this.requireBoundValue(input.recordingId, 'recordingId', 512);
    const idempotencyKey = this.requireBoundValue(input.idempotencyKey, 'idempotencyKey', 512);
    await this.assertWriteAllowed(tenantId);
    const source = (await this.recordings.getMediaMetadata(
      recordingId,
      tenantId,
      input.allowedCameraIds,
    )) as RecordingMediaMetadata;
    if (!source.cameraId) {
      throw new BadRequestException('recording camera binding is required for export');
    }
    const sourceReference: StoredRecordingObject = source.storedObject ?? { tenantId, cameraId: source.cameraId, bucketName: source.bucket, objectKey: source.objectKey };
    const sourceMetadata = await this.storage.readStoredObjectMetadata(sourceReference);
    if (!sourceMetadata.version || !sourceMetadata.immutableVersion || sourceMetadata.contentType !== OUTPUT_CONTENT_TYPE || !Number.isSafeInteger(sourceMetadata.sizeBytes) || sourceMetadata.sizeBytes <= 0) throw new ServiceUnavailableException('recording export source is not version bound');
    sourceReference.version = sourceMetadata.version;
    const sourceCapture = Number.isSafeInteger(source.captureFrom) && Number.isSafeInteger(source.captureTo) && source.captureTo! > source.captureFrom! ? { from: source.captureFrom!, to: source.captureTo! } : undefined;
    const selectedInterval = input.selectedInterval;
    if (selectedInterval && (!Number.isSafeInteger(selectedInterval.from) || !Number.isSafeInteger(selectedInterval.to) || selectedInterval.to <= selectedInterval.from || selectedInterval.to - selectedInterval.from > 900000 || !sourceCapture || selectedInterval.from < sourceCapture.from || selectedInterval.to > sourceCapture.to)) throw new BadRequestException('selected export interval is outside the authoritative capture');

    const principalBindingHash = this.hashBinding('principal', tenantId, principalId);
    const idempotencyKeyHash = this.hashBinding(
      'idempotency',
      tenantId,
      principalBindingHash,
      idempotencyKey,
    );
    const requestFingerprint = this.hashBinding(
      'request',
      tenantId,
      principalBindingHash,
      recordingId,
      OUTPUT_CONTENT_TYPE,
      JSON.stringify(selectedInterval ?? null),
    );
    const identityFilter = {
      tenantId,
      principalBindingHash,
      idempotencyKeyHash,
    };
    const existing = await this.findOne(identityFilter);
    if (existing) {
      this.assertIdempotentMatch(existing, requestFingerprint);
      return this.toPrincipalView(existing, now);
    }

    const id = randomUUID();
    const outputBucket = sourceReference.bindingId ? '' : this.requireOutputBucket();
    const outputObjectKey = this.buildOutputObjectKey(tenantId, id, recordingId);
    const expiresAt = new Date(now.getTime() + this.jobLifetimeMs());
    const row: RecordingExportJobRecord = {
      identityVersion: 1,
      id,
      tenantId,
      principalBindingHash,
      recordingId,
      cameraId: source.cameraId,
      idempotencyKeyHash,
      requestFingerprint,
      sourceBucket: source.bucket ?? '',
      sourceObjectKey: source.objectKey,
      sourceReference,
      sourceSizeBytes: sourceMetadata.sizeBytes,
      sourceCapture,
      selectedInterval,
      outputReference: sourceReference.bindingId ? { ...sourceReference, objectKey: outputObjectKey, version: undefined, purpose: 'recording-export', exportJobId: id } : { tenantId, cameraId: source.cameraId, bucketName: outputBucket, objectKey: outputObjectKey, purpose: 'recording-export', exportJobId: id },
      outputBucket,
      outputObjectKey,
      status: 'queued',
      nativeWriteState: 'not_started',
      attemptCount: 0,
      maxAttempts: this.maxAttempts(),
      availableAt: now,
      auditTrail: [this.auditEvent('requested', 'principal', now, principalBindingHash)],
      expiresAt,
      purgeAt: new Date(expiresAt.getTime() + this.purgeDelayMs()),
      createdAt: now,
      updatedAt: now,
    };
    if (!this.storage.storedObjectCapabilities(row.outputReference!).verifiedUpload) throw new ServiceUnavailableException('recording export output provider does not support verified create-only writes');

    try {
      const created = await this.jobModel.create(row);
      try { await this.assertWriteAllowed(tenantId); } catch (error) {
        await this.exec(this.jobModel.updateOne({ tenantId, id, status: 'queued' }, { $set: { expiresAt: now, outputCleanup: { state: 'pending', reference: row.outputReference }, updatedAt: now } }));
        throw error;
      }
      return this.toPrincipalView(this.toPlain(created), now);
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) throw error;
      const duplicate = await this.findOne(identityFilter);
      if (!duplicate) throw new ConflictException('idempotencyKey is already bound to an unverified historical recording export');
      this.assertIdempotentMatch(duplicate, requestFingerprint);
      return this.toPrincipalView(duplicate, now);
    }
  }

  async read(input: ReadRecordingExportInput, now = new Date()) {
    const tenantId = this.requireObjectSegment(input.tenantId, 'tenantId');
    const principalId = this.requireBoundValue(input.principalId, 'principalId', 512);
    const jobId = this.requireBoundValue(input.jobId, 'jobId', 128);
    const principalBindingHash = this.hashBinding('principal', tenantId, principalId);
    const filter = { tenantId, id: jobId, principalBindingHash };
    const job = await this.findOne(filter);
    if (!job) throw new NotFoundException('recording export job not found');
    this.ensureCameraAllowed(job.cameraId, input.allowedCameraIds);

    // Reads project expiry; the existing owner worker commands dispose output.
    return this.toPrincipalView(job, now);
  }

  async openDownload(
    input: OpenRecordingExportDownloadInput,
    now = new Date(),
  ): Promise<RecordingExportDownload> {
    const notFound = () => new NotFoundException('recording export job not found');
    const tenantId = this.downloadBoundValue(input.tenantId, 128);
    const principalId = this.downloadBoundValue(input.principalId, 512);
    const jobId = this.downloadBoundValue(input.jobId, 128);
    const allowedCameraIds = this.downloadCameraScope(input.allowedCameraIds);
    if (!tenantId || !principalId || !jobId || !allowedCameraIds) throw notFound();

    const principalBindingHash = this.hashBinding('principal', tenantId, principalId);
    const job = await this.findOne({ tenantId, id: jobId, principalBindingHash });
    if (!job || !allowedCameraIds.has(job.cameraId) || job.expiresAt.getTime() <= now.getTime()) throw notFound();
    if (
      job.status !== 'completed' ||
      Boolean(job.purgeId || job.outputCleanup) ||
      !job.output ||
      !this.isApprovedOutput(job, job.output) ||
      job.output.contentType !== OUTPUT_CONTENT_TYPE ||
      !Number.isSafeInteger(job.output.sizeBytes) ||
      job.output.sizeBytes <= 0
    ) {
      throw notFound();
    }

    try {
      if (job.output.reference) return await this.storage.openStoredObjectRead(job.output.reference, { expectedContentType: job.output.contentType, expectedSizeBytes: job.output.sizeBytes, rangeHeader: input.rangeHeader });
      return await this.storage.openPrivateObjectRead({
        bucketName: job.output.bucket,
        objectKey: job.output.objectKey,
        expectedContentType: job.output.contentType,
        expectedSizeBytes: job.output.sizeBytes,
        rangeHeader: input.rangeHeader,
      });
    } catch (error) {
      if (error instanceof PrivateObjectNotFoundError) throw notFound();
      throw error;
    }
  }

  async nextWorkerTenant(now = new Date()) {
    const row = await this.jobModel
      .findOne({
        purgeId: { $exists: false },
        $or: [
          {
            $and: [{ status: { $ne: 'expired' } }, { expiresAt: { $lte: now } }, { $or: [{ 'outputCleanup.nextAttemptAt': { $exists: false } }, { 'outputCleanup.nextAttemptAt': { $lte: now } }] }],
          },
          {
            $and: [
              { identityVersion: 1 },
              { expiresAt: { $gt: now } },
              { $expr: { $lt: ['$attemptCount', '$maxAttempts'] } },
              { status: 'queued', nativeWriteState: { $in: ['not_started', 'confirmed'] }, availableAt: { $lte: now } },
            ],
          },
          {
            $and: [
              { identityVersion: 1 },
              { status: 'running' },
              { leaseExpiresAt: { $lte: now } },
              { expiresAt: { $gt: now } },
            ],
          },
        ],
      })
      .sort({ expiresAt: 1, availableAt: 1, createdAt: 1 })
      .select({ tenantId: 1, _id: 0 })
      .lean()
      .exec();
    const tenantId = row?.tenantId?.trim();
    return tenantId || undefined;
  }

  async claim(input: ClaimRecordingExportInput, now = new Date()) {
    const tenantId = this.requireObjectSegment(input.tenantId, 'tenantId');
    const workerId = this.requireBoundValue(input.workerId, 'workerId', 256);
    const workerHash = this.hashBinding('worker', tenantId, workerId);
    await this.expire({ tenantId, workerId, limit: 25 }, now);
    await this.assertWriteAllowed(tenantId);
    await this.failExhaustedLeases(tenantId, now);

    const claimToken = randomBytes(32).toString('base64url');
    const leaseTokenHash = this.hashBinding('lease', tenantId, claimToken);
    const leaseExpiresAt = new Date(now.getTime() + this.leaseDurationMs());
    const claimed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId,
          identityVersion: 1,
          purgeId: { $exists: false },
          outputCleanup: { $exists: false },
          expiresAt: { $gt: now },
          $expr: { $lt: ['$attemptCount', '$maxAttempts'] },
          status: 'queued', nativeWriteState: { $in: ['not_started', 'confirmed'] }, availableAt: { $lte: now },
        },
        {
          $set: {
            status: 'running',
            nativeWriteState: 'unknown',
            leaseTokenHash,
            leaseOwnerHash: workerHash,
            leaseExpiresAt,
            updatedAt: now,
          },
          $inc: { attemptCount: 1 },
          $unset: { failureCode: '', failureMessage: '', failedAt: '', writerDrainedAt: '' },
          $push: {
            auditTrail: this.auditEvent('claimed', 'worker', now, workerHash),
          },
        },
        { sort: { availableAt: 1, createdAt: 1 }, new: true },
      ),
    );
    if (!claimed) return { job: null };

    const job = this.toPlain(claimed);
    try {
      await this.assertWriteAllowed(tenantId);
      this.assertWorkerObjectBindings(job);
    } catch (error) {
      await this.rejectInvalidClaim(job, now);
      throw error;
    }
    return {
      job: {
        id: job.id,
        tenantId: job.tenantId,
        recordingId: job.recordingId,
        cameraId: job.cameraId,
        status: job.status,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
        claimToken,
        leaseExpiresAt: job.leaseExpiresAt,
        source: {
          bucket: job.sourceBucket,
          objectKey: job.sourceObjectKey,
          contentType: OUTPUT_CONTENT_TYPE,
          reference: job.sourceReference,
          capture: job.sourceCapture,
          sizeBytes: job.sourceSizeBytes,
        },
        outputTarget: {
          bucket: job.outputBucket,
          objectKey: job.outputObjectKey,
          contentType: OUTPUT_CONTENT_TYPE,
          reference: job.outputReference,
        },
        selectedInterval: job.selectedInterval,
      },
    };
  }

  async complete(input: CompleteRecordingExportInput, at?: Date) {
    const now = at ?? new Date();
    const binding = this.requireWorkerMutationBinding(input);
    const sizeBytes = this.requirePositiveInteger(input.sizeBytes, 'sizeBytes');
    const checksumSha256 = this.optionalChecksum(input.checksumSha256);
    const nativeWriteState = this.nativeWriteState(input.nativeWriteState);
    if (nativeWriteState !== 'confirmed') {
      await this.recordUnknownWriter(binding, now);
      throw new ConflictException('recording export native writer disposition unknown');
    }
    const { actualFrameBounds, durationMs } = input;
    if ((actualFrameBounds !== undefined && (!Number.isSafeInteger(actualFrameBounds?.from) || !Number.isSafeInteger(actualFrameBounds?.to))) ||
        (durationMs !== undefined && !Number.isFinite(durationMs))) {
      throw new BadRequestException('recording export completion fields are invalid');
    }
    const receiptDigest = this.hashBinding('recording-export-completion-v1', binding.tenantId, binding.jobId,
      binding.workerHash, binding.leaseTokenHash, JSON.stringify([sizeBytes, checksumSha256 ?? null,
        actualFrameBounds ? [actualFrameBounds.from, actualFrameBounds.to] : null, durationMs ?? null, nativeWriteState]));
    const replay = async () => {
      const queriedAt = at ?? new Date();
      const prior = await this.findOne({ tenantId: binding.tenantId, id: binding.jobId, identityVersion: 1,
        status: 'completed', purgeId: { $exists: false }, outputCleanup: { $exists: false },
        expiresAt: { $gt: queriedAt }, purgeAt: { $gt: queriedAt }, 'completionReceipt.version': 1, 'completionReceipt.digest': receiptDigest });
      const checkedAt = (at ?? new Date()).getTime();
      return prior?.identityVersion === 1 && prior.tenantId === binding.tenantId && prior.id === binding.jobId &&
        prior.status === 'completed' && !prior.purgeId && !prior.outputCleanup && prior.expiresAt.getTime() > checkedAt &&
        prior.purgeAt.getTime() > checkedAt && prior.completionReceipt?.version === 1 &&
        prior.completionReceipt.digest === receiptDigest && prior.output && this.isApprovedOutput(prior, prior.output);
    };
    if (await this.acknowledgeDrainedWriter(binding, nativeWriteState, now)) return { id: binding.jobId, status: 'failed' as const };
    let job: RecordingExportJobRecord;
    try { job = await this.findActiveClaim(binding, now); }
    catch (error) {
      if (error instanceof NotFoundException && await replay()) return { id: binding.jobId, status: 'completed' as const };
      throw error;
    }
    this.assertWorkerObjectBindings(job);
    const reference = this.outputObjectReference(job);
    const metadata = await this.storage.readStoredObjectMetadata(reference);
    if (!metadata.version || !metadata.immutableVersion || metadata.sizeBytes !== sizeBytes || metadata.contentType !== OUTPUT_CONTENT_TYPE) throw new BadRequestException('recording export output object is not available');
    if (job.selectedInterval && (!checksumSha256 || metadata.checksumSha256 !== checksumSha256)) throw new BadRequestException('selected export output checksum is not verified');
    if (job.outputReference && checksumSha256 && metadata.checksumSha256 !== checksumSha256) throw new BadRequestException('recording export output checksum is not verified');
    reference.version = metadata.version;
    if (job.selectedInterval && (!input.actualFrameBounds || !Number.isSafeInteger(input.actualFrameBounds.from) || !Number.isSafeInteger(input.actualFrameBounds.to) || input.actualFrameBounds.from < job.selectedInterval.from || input.actualFrameBounds.to >= job.selectedInterval.to || input.actualFrameBounds.to < input.actualFrameBounds.from || !Number.isFinite(input.durationMs) || input.durationMs! <= 0 || input.durationMs! > job.selectedInterval.to - job.selectedInterval.from + 1000)) throw new BadRequestException('selected export frame bounds are not verified');

    const output: RecordingExportOutput = {
      bucket: job.outputBucket,
      objectKey: job.outputObjectKey,
      contentType: OUTPUT_CONTENT_TYPE,
      sizeBytes,
      checksumSha256,
      createdAt: now,
      reference,
      actualFrameBounds: input.actualFrameBounds,
      durationMs: input.durationMs,
    };
    const completed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId: binding.tenantId,
          identityVersion: 1,
          id: binding.jobId,
          status: 'running',
          purgeId: { $exists: false },
          outputCleanup: { $exists: false },
          leaseTokenHash: binding.leaseTokenHash,
          leaseOwnerHash: binding.workerHash,
          leaseExpiresAt: { $gt: now },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: 'completed',
            nativeWriteState: 'confirmed',
            completionReceipt: { version: 1, digest: receiptDigest },
            output,
            outputReference: reference,
            writerDrainedAt: now,
            completedAt: now,
            updatedAt: now,
          },
          $unset: {
            leaseTokenHash: '',
            leaseOwnerHash: '',
            leaseExpiresAt: '',
            failureCode: '',
            failureMessage: '',
            failedAt: '',
          },
          $push: {
            auditTrail: this.auditEvent('completed', 'worker', now, binding.workerHash),
          },
        },
        { new: true },
      ),
    );
    if (!completed) {
      if (await replay()) return { id: binding.jobId, status: 'completed' as const };
      throw new NotFoundException('active recording export claim not found');
    }
    return { id: this.toPlain(completed).id, status: 'completed' as const };
  }

  async renew(input: RenewRecordingExportInput, now = new Date()) {
    const binding = this.requireWorkerMutationBinding(input);
    const leaseExpiresAt = new Date(now.getTime() + this.leaseDurationMs());
    const renewed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId: binding.tenantId,
          identityVersion: 1,
          id: binding.jobId,
          status: 'running',
          purgeId: { $exists: false },
          outputCleanup: { $exists: false },
          leaseTokenHash: binding.leaseTokenHash,
          leaseOwnerHash: binding.workerHash,
          leaseExpiresAt: { $gt: now },
          expiresAt: { $gt: now },
        },
        {
          $set: { leaseExpiresAt, updatedAt: now },
          $push: {
            auditTrail: this.auditEvent('lease_renewed', 'worker', now, binding.workerHash),
          },
        },
        { new: true },
      ),
    );
    if (!renewed) throw new NotFoundException('active recording export claim not found');
    return {
      id: this.toPlain(renewed).id,
      status: 'running' as const,
      leaseExpiresAt,
    };
  }

  async fail(input: FailRecordingExportInput, now = new Date()) {
    const binding = this.requireWorkerMutationBinding(input);
    const nativeWriteState = this.nativeWriteState(input.nativeWriteState);
    if (nativeWriteState === 'unknown') return this.recordUnknownWriter(binding, now);
    if (input.code === 'writer_drained' && await this.acknowledgeDrainedWriter(binding, nativeWriteState, now)) return { id: binding.jobId, status: 'failed' as const, attemptCount: 0, maxAttempts: 0 };
    const job = await this.findActiveClaim(binding, now);
    const failureCode = this.sanitizeFailureCode(input.code);
    const failureMessage = sanitizeRecordingExportAuditText(input.message);
    const retryable = Boolean(input.retryable) && job.attemptCount < job.maxAttempts;
    const status = retryable ? ('queued' as const) : ('failed' as const);
    const availableAt = retryable
      ? new Date(now.getTime() + this.retryDelayMs(job.attemptCount))
      : job.availableAt;
    const event = retryable ? ('retry_queued' as const) : ('failed' as const);
    const failed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId: binding.tenantId,
          identityVersion: 1,
          id: binding.jobId,
          status: 'running',
          purgeId: { $exists: false },
          outputCleanup: { $exists: false },
          leaseTokenHash: binding.leaseTokenHash,
          leaseOwnerHash: binding.workerHash,
          leaseExpiresAt: { $gt: now },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status,
            nativeWriteState,
            availableAt,
            failureCode,
            failureMessage,
            writerDrainedAt: now,
            ...(retryable ? {} : { failedAt: now }),
            updatedAt: now,
          },
          $unset: {
            leaseTokenHash: '',
            leaseOwnerHash: '',
            leaseExpiresAt: '',
          },
          $push: {
            auditTrail: this.auditEvent(event, 'worker', now, binding.workerHash, failureCode),
          },
        },
        { new: true },
      ),
    );
    if (!failed) throw new NotFoundException('active recording export claim not found');
    const record = this.toPlain(failed);
    return {
      id: record.id,
      status: record.status,
      attemptCount: record.attemptCount,
      maxAttempts: record.maxAttempts,
      ...(retryable ? { availableAt: record.availableAt } : {}),
    };
  }

  async expire(input: ExpireRecordingExportsInput, now = new Date()) {
    const tenantId = this.requireObjectSegment(input.tenantId, 'tenantId');
    const workerId = this.requireBoundValue(input.workerId, 'workerId', 256);
    const workerHash = this.hashBinding('worker', tenantId, workerId);
    const limit = Math.min(100, Math.max(1, Math.trunc(input.limit ?? 25)));
    const jobs = await this.jobModel
      .find({
        tenantId,
        status: { $ne: 'expired' },
        expiresAt: { $lte: now },
        $or: [{ 'outputCleanup.nextAttemptAt': { $exists: false } }, { 'outputCleanup.nextAttemptAt': { $lte: now } }],
      })
      .sort({ expiresAt: 1, createdAt: 1 })
      .limit(limit)
      .lean()
      .exec();
    let expired = 0;
    for (const row of jobs) {
      const result = await this.expireRecord(this.toPlain(row), now, workerHash);
      if (result?.status === 'expired') expired += 1;
    }
    return { expired };
  }

  private async findActiveClaim(
    binding: ReturnType<RecordingExportJobsService['requireWorkerMutationBinding']>,
    now: Date,
  ) {
    const job = await this.findOne({
      tenantId: binding.tenantId,
      id: binding.jobId,
      status: 'running',
      purgeId: { $exists: false },
      outputCleanup: { $exists: false },
      leaseTokenHash: binding.leaseTokenHash,
      leaseOwnerHash: binding.workerHash,
      leaseExpiresAt: { $gt: now },
      expiresAt: { $gt: now },
    });
    if (!job) throw new NotFoundException('active recording export claim not found');
    return job;
  }

  private requireWorkerMutationBinding(input: {
    tenantId: string;
    workerId: string;
    jobId: string;
    claimToken: string;
  }) {
    const tenantId = this.requireObjectSegment(input.tenantId, 'tenantId');
    const workerId = this.requireBoundValue(input.workerId, 'workerId', 256);
    const jobId = this.requireBoundValue(input.jobId, 'jobId', 128);
    const claimToken = this.requireBoundValue(input.claimToken, 'claimToken', 256);
    return {
      tenantId,
      jobId,
      workerHash: this.hashBinding('worker', tenantId, workerId),
      leaseTokenHash: this.hashBinding('lease', tenantId, claimToken),
    };
  }

  private async failExhaustedLeases(tenantId: string, now: Date) {
    await this.exec(
      this.jobModel.updateMany(
        {
          tenantId,
          identityVersion: 1,
          status: 'running',
          leaseExpiresAt: { $lte: now },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: 'failed',
            nativeWriteState: 'unknown',
            failureCode: 'writer_not_drained',
            failureMessage: 'Worker lease expired before its writer acknowledged completion',
            failedAt: now,
            updatedAt: now,
          },
          $unset: { writerDrainedAt: '' },
          // Keep the saved token hashes for the eventual settled writer acknowledgement.
          $push: {
            auditTrail: this.auditEvent(
              'failed',
              'system',
              now,
              undefined,
              'writer_not_drained',
            ),
          },
        },
      ),
    );
  }

  private async rejectInvalidClaim(job: RecordingExportJobRecord, now: Date) {
    await this.exec(
      this.jobModel.updateOne(
        { tenantId: job.tenantId, id: job.id, leaseTokenHash: job.leaseTokenHash },
        {
          $set: {
            status: 'failed',
            nativeWriteState: 'not_started',
            writerDrainedAt: now,
            failureCode: 'invalid_object_binding',
            failureMessage: 'Export object metadata is outside the recording owner boundary',
            failedAt: now,
            updatedAt: now,
          },
          $unset: {
            leaseTokenHash: '',
            leaseOwnerHash: '',
            leaseExpiresAt: '',
          },
          $push: {
            auditTrail: this.auditEvent(
              'failed',
              'system',
              now,
              undefined,
              'invalid_object_binding',
            ),
          },
        },
      ),
    );
  }

  private async expireRecord(job: RecordingExportJobRecord, now: Date, workerHash?: string) {
    if (job.status === 'expired' || job.expiresAt.getTime() > now.getTime()) return job;
    const disposed = await this.disposeOutput(job, now);
    if (!disposed) return undefined;
    const expired = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId: job.tenantId,
          id: job.id,
          status: { $ne: 'expired' },
          expiresAt: { $lte: now },
        },
        {
          $set: { status: 'expired', expiredAt: now, updatedAt: now, outputCleanup: { state: 'completed', reference: disposed.reference, completedAt: now } },
          $unset: {
            leaseTokenHash: '',
            leaseOwnerHash: '',
            leaseExpiresAt: '',
          },
          $push: {
            auditTrail: this.auditEvent(
              'expired',
              workerHash ? 'worker' : 'system',
              now,
              workerHash,
            ),
          },
        },
        { new: true },
      ),
    );
    return expired ? this.toPlain(expired) : undefined;
  }

  /** Tenant purge never discards the only recovery pointer to bytes that may still exist. */
  async purgeTenant(tenantId: string, purgeId?: string): Promise<{ deleted: number; complete: boolean }> {
    this.requireObjectSegment(tenantId, 'tenantId');
    if (!this.cleanupAuthorizer) throw new ServiceUnavailableException('export purge authority unavailable');
    await this.cleanupAuthorizer.assertPurgeAllowed(tenantId, purgeId);
    const now = new Date();
    await this.exec(this.jobModel.updateMany({ tenantId, identityVersion: 1 }, { $set: { purgeId, expiresAt: now, updatedAt: now } }));
    const deadline = Date.now() + 5000;
    const rows = await this.jobModel.find({ tenantId, identityVersion: 1 }).sort({ createdAt: 1 }).limit(10).lean().exec();
    let deleted = 0;
    for (const row of rows) {
      if (Date.now() >= deadline) break;
      const job = this.toPlain(row);
      await this.cleanupAuthorizer.assertPurgeAllowed(tenantId, purgeId);
      const disposition = await this.disposeOutput(job, now, purgeId);
      if (!disposition) continue;
      await this.cleanupAuthorizer.assertPurgeAllowed(tenantId, purgeId);
      const result = await this.exec(this.jobModel.deleteOne({ tenantId, id: job.id, identityVersion: 1, purgeId, 'outputCleanup.state': 'completed' }));
      deleted += result.deletedCount ?? 0;
    }
    const remaining = await this.jobModel.findOne({ tenantId }).select({ _id: 1 }).lean().exec();
    return { deleted, complete: !remaining };
  }

  private async assertWriteAllowed(tenantId: string) {
    if (!this.cleanupAuthorizer) throw new ServiceUnavailableException('export admission authority unavailable');
    await this.cleanupAuthorizer.assertTenantWriteAllowed(tenantId);
  }

  private outputObjectReference(job: RecordingExportJobRecord): StoredRecordingObject {
    if (!this.isApprovedOutputTarget(job)) throw new ServiceUnavailableException('recording export output binding is invalid');
    const reference = job.output?.reference ?? job.outputCleanup?.reference ?? job.outputReference ?? { tenantId: job.tenantId, cameraId: job.cameraId, bucketName: job.outputBucket, objectKey: job.outputObjectKey };
    if (reference.tenantId !== job.tenantId || reference.cameraId !== job.cameraId || reference.objectKey !== job.outputObjectKey) throw new ServiceUnavailableException('recording export output binding is invalid');
    this.storage.storedObjectCapabilities(reference); // Exact historical binding must remain registered.
    return { ...reference };
  }

  private async disposeOutput(job: RecordingExportJobRecord, now: Date, purgeId?: string): Promise<{ reference?: StoredRecordingObject } | undefined> {
    const filter = { tenantId: job.tenantId, id: job.id, identityVersion: 1 };
    const block = async (reasonCode: string, reference?: StoredRecordingObject) => {
      await this.exec(this.jobModel.updateOne(filter, { $set: { outputCleanup: { state: 'blocked', reference, reasonCode, nextAttemptAt: new Date(now.getTime() + 60000) }, updatedAt: now } }));
      return undefined;
    };
    if (job.nativeWriteState !== 'not_started' && job.nativeWriteState !== 'confirmed') return block('native_write_unknown', job.outputCleanup?.reference ?? job.outputReference);
    // A timed-out lease is not evidence that an SDK copy/upload has stopped.
    if ((job.status === 'running' || job.failureCode === 'lease_attempts_exhausted' || job.failureCode === 'writer_not_drained') && !job.writerDrainedAt) return block('writer_not_drained', job.outputCleanup?.reference);
    let reference: StoredRecordingObject | undefined;
    try {
      reference = this.outputObjectReference(job);
      if (job.outputCleanup?.state === 'completed') return { reference };
      if (!reference.version) {
        try {
          const metadata = await this.storage.readStoredObjectMetadata(reference);
          if (!metadata.version || !metadata.immutableVersion) return block('immutable_version_unavailable', reference);
          reference.version = metadata.version;
        } catch (error) {
          if ((error as { code?: string })?.code !== 'STORAGE_OBJECT_MISSING') throw error;
          await this.exec(this.jobModel.updateOne(filter, { $set: { outputCleanup: { state: 'completed', reference, completedAt: now }, updatedAt: now } }));
          return { reference };
        }
      }
      // Persist the exact native version before crossing the provider deletion boundary.
      const persisted = await this.exec(this.jobModel.updateOne(filter, { $set: { outputCleanup: { state: 'pending', reference }, updatedAt: now } }));
      if (!persisted.matchedCount) return undefined;
      const retention = await this.storage.inspectStoredObjectRetention(reference);
      if (retention.state !== 'clear') return block(retention.reasonCode ?? 'provider_hold_unknown', reference);
      if (purgeId) await this.cleanupAuthorizer!.assertPurgeAllowed(job.tenantId, purgeId);
      await this.storage.deleteStoredObject(reference);
      await this.exec(this.jobModel.updateOne(filter, { $set: { outputCleanup: { state: 'completed', reference, completedAt: now }, updatedAt: now } }));
      return { reference };
    } catch (error) {
      if (purgeId) await this.cleanupAuthorizer!.assertPurgeAllowed(job.tenantId, purgeId);
      return block((error as { code?: string })?.code ?? 'provider_disposal_unavailable', reference);
    }
  }

  private nativeWriteState(value: unknown): RecordingNativeWriteState {
    if (value === undefined || value === 'unknown') return 'unknown';
    if (value === 'not_started' || value === 'confirmed') return value;
    throw new BadRequestException('recording export native writer state is invalid');
  }

  private async recordUnknownWriter(binding: ReturnType<RecordingExportJobsService['requireWorkerMutationBinding']>, now: Date) {
    // An expired lease may report its own uncertainty; it cannot renew or transfer ownership.
    const updated = await this.exec(this.jobModel.findOneAndUpdate({ tenantId: binding.tenantId, id: binding.jobId, identityVersion: 1,
      status: { $in: ['running', 'failed'] }, leaseTokenHash: binding.leaseTokenHash, leaseOwnerHash: binding.workerHash },
    { $set: { nativeWriteState: 'unknown', status: 'failed', failureCode: 'native_write_unknown',
      failureMessage: 'Native write completion is not established', failedAt: now, updatedAt: now }, $unset: { writerDrainedAt: '' } }, { new: true }));
    if (!updated) throw new NotFoundException('recording export claim binding not found');
    const job = this.toPlain(updated);
    return { id: job.id, status: 'failed' as const, attemptCount: job.attemptCount, maxAttempts: job.maxAttempts };
  }

  private async acknowledgeDrainedWriter(binding: ReturnType<RecordingExportJobsService['requireWorkerMutationBinding']>, nativeWriteState: Exclude<RecordingNativeWriteState, 'unknown'>, now: Date) {
    const job = await this.findOne({ tenantId: binding.tenantId, id: binding.jobId, leaseTokenHash: binding.leaseTokenHash, leaseOwnerHash: binding.workerHash });
    if (!job || (!job.purgeId && !job.outputCleanup && job.expiresAt.getTime() > now.getTime() && (!job.leaseExpiresAt || job.leaseExpiresAt.getTime() > now.getTime()))) return false;
    const drained = await this.exec(this.jobModel.findOneAndUpdate({ tenantId: binding.tenantId, id: binding.jobId, identityVersion: 1, leaseTokenHash: binding.leaseTokenHash, leaseOwnerHash: binding.workerHash, $or: [{ purgeId: { $exists: true } }, { outputCleanup: { $exists: true } }, { expiresAt: { $lte: now } }, { leaseExpiresAt: { $lte: now } }] }, { $set: { nativeWriteState, writerDrainedAt: now, status: 'failed', failureCode: 'writer_drained', updatedAt: now }, $unset: { leaseTokenHash: '', leaseOwnerHash: '', leaseExpiresAt: '' } }, { new: true }));
    return Boolean(drained);
  }

  private assertWorkerObjectBindings(job: RecordingExportJobRecord) {
    if (job.sourceReference) {
      if (job.sourceReference.tenantId !== job.tenantId || job.sourceReference.cameraId !== job.cameraId || job.sourceReference.objectKey !== job.sourceObjectKey || !job.sourceReference.version) throw new ServiceUnavailableException('recording export source binding is invalid');
      this.storage.storedObjectCapabilities(job.sourceReference);
    }
    if (!this.isTenantScopedRecordingKey(job.tenantId, job.sourceObjectKey)) {
      throw new ServiceUnavailableException('recording export source binding is invalid');
    }
    const expectedPrefix = this.outputPrefix(job.tenantId);
    if (
      !this.isApprovedOutputTarget(job) ||
      !job.outputObjectKey.startsWith(expectedPrefix)
    ) {
      throw new ServiceUnavailableException('recording export output binding is invalid');
    }
  }

  private isApprovedOutput(job: RecordingExportJobRecord, output: RecordingExportOutput) {
    return (
      output.bucket === job.outputBucket &&
      output.objectKey === job.outputObjectKey &&
      this.isApprovedOutputTarget(job)
    );
  }

  private isApprovedOutputTarget(job: RecordingExportJobRecord) {
    if (!job.outputObjectKey.startsWith(`${this.outputPrefix(job.tenantId)}${job.id}/`)) return false;
    if (job.outputReference) {
      const reference = job.outputReference;
      if (reference.objectKey !== job.outputObjectKey || reference.tenantId !== job.tenantId || reference.cameraId !== job.cameraId || (reference.purpose && (reference.purpose !== 'recording-export' || reference.exportJobId !== job.id))) return false;
      try { this.storage.storedObjectCapabilities(reference); return true; } catch { return false; }
    }
    return /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(job.outputBucket);
  }

  private toPrincipalView(job: RecordingExportJobRecord, now = new Date()) {
    const status = job.expiresAt.getTime() <= now.getTime() || job.purgeId ? 'expired' as const : job.status;
    const output =
      status === 'completed' && !job.outputCleanup && job.output && this.isApprovedOutput(job, job.output)
        ? {
            contentType: job.output.contentType,
            sizeBytes: job.output.sizeBytes,
            checksumSha256: job.output.checksumSha256,
            actualFrameBounds: job.output.actualFrameBounds,
            durationMs: job.output.durationMs,
            createdAt: job.output.createdAt,
          }
        : undefined;
    return {
      id: job.id,
      tenantId: job.tenantId,
      recordingId: job.recordingId,
      cameraId: job.cameraId,
      selectedInterval: job.selectedInterval,
      status,
      ...(job.outputCleanup ? { cleanupDisposition: { state: job.outputCleanup.state, reasonCode: job.outputCleanup.reasonCode } } : {}),
      attemptCount: job.attemptCount,
      maxAttempts: job.maxAttempts,
      ...(job.status === 'queued' ? { availableAt: job.availableAt } : {}),
      ...(job.failureCode
        ? {
            lastFailure: {
              code: job.failureCode,
              message: sanitizeRecordingExportAuditText(job.failureMessage),
            },
          }
        : {}),
      ...(output ? { output } : {}),
      history: (job.auditTrail ?? []).map((event) => ({
        event: event.event,
        at: event.at,
        ...(event.reasonCode ? { reasonCode: event.reasonCode } : {}),
      })),
      completedAt: job.completedAt,
      failedAt: job.failedAt,
      expiredAt: job.expiredAt,
      expiresAt: job.expiresAt,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  private assertIdempotentMatch(job: RecordingExportJobRecord, requestFingerprint: string) {
    if (job.requestFingerprint !== requestFingerprint) {
      throw new ConflictException(
        'idempotencyKey is already bound to another recording export request',
      );
    }
  }

  private auditEvent(
    event: RecordingExportAuditEvent['event'],
    actorType: RecordingExportAuditEvent['actorType'],
    at: Date,
    actorHash?: string,
    reasonCode?: string,
  ): RecordingExportAuditEvent {
    return { event, actorType, at, actorHash, reasonCode };
  }

  private buildOutputObjectKey(tenantId: string, jobId: string, recordingId: string) {
    const safeRecordingId =
      recordingId
        .replace(/[^A-Za-z0-9_.-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 96) || `recording-${this.hashBinding(recordingId).slice(-16)}`;
    return `${this.outputPrefix(tenantId)}${jobId}/${safeRecordingId}.mp4`;
  }

  private outputPrefix(tenantId: string) {
    return `tenants/${tenantId}/recordings/exports/`;
  }

  private isTenantScopedRecordingKey(tenantId: string, objectKey: string) {
    const cleaned = objectKey.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
    return (
      cleaned.startsWith(`tenants/${tenantId}/recordings/`) ||
      cleaned.startsWith(`${tenantId}/recordings/`)
    );
  }

  private ensureCameraAllowed(cameraId: string, allowedCameraIds?: string[]) {
    if (!Array.isArray(allowedCameraIds)) return;
    const allowed = new Set(allowedCameraIds.map((value) => value.trim()).filter(Boolean));
    if (!allowed.has(cameraId)) {
      throw new NotFoundException('recording export job not found');
    }
  }

  private downloadBoundValue(value: unknown, maxLength: number) {
    if (typeof value !== 'string') return undefined;
    const normalized = value.trim();
    if (!normalized || normalized.length > maxLength) return undefined;
    return normalized;
  }

  private downloadCameraScope(value: unknown) {
    if (!Array.isArray(value)) return undefined;
    const allowed = new Set(
      value
        .filter((cameraId): cameraId is string => typeof cameraId === 'string')
        .map((cameraId) => cameraId.trim())
        .filter(Boolean),
    );
    return allowed.size > 0 ? allowed : undefined;
  }

  private requireOutputBucket() {
    const bucket = process.env.GCS_RECORDINGS_BUCKET?.trim();
    if (!bucket) {
      throw new ServiceUnavailableException('recording export bucket is not configured');
    }
    return bucket;
  }

  private requireObjectSegment(value: string | undefined, field: string) {
    const normalized = value?.trim();
    if (
      !normalized ||
      normalized.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized)
    ) {
      throw new BadRequestException(`${field} is invalid`);
    }
    return normalized;
  }

  private requireBoundValue(value: string | undefined, field: string, maxLength: number) {
    const normalized = value?.trim();
    if (!normalized || normalized.length > maxLength) {
      throw new BadRequestException(`${field} is required and must be at most ${maxLength} chars`);
    }
    return normalized;
  }

  private requirePositiveInteger(value: number, field: string) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new BadRequestException(`${field} must be a positive integer`);
    }
    return value;
  }

  private optionalChecksum(value?: string) {
    const normalized = value?.trim().toLowerCase();
    if (!normalized) return undefined;
    if (!/^[a-f0-9]{64}$/.test(normalized)) {
      throw new BadRequestException('checksumSha256 must be a 64-character hex digest');
    }
    return normalized;
  }

  private sanitizeFailureCode(value?: string) {
    const normalized = value
      ?.trim()
      .replace(/[^A-Za-z0-9_.-]+/g, '_')
      .slice(0, 64);
    return normalized || 'export_failed';
  }

  private hashBinding(...parts: string[]) {
    return `sha256:${createHash('sha256').update(parts.join('\u0000')).digest('hex')}`;
  }

  private maxAttempts() {
    return this.boundedEnv('RECORDING_EXPORT_MAX_ATTEMPTS', 5, 1, 10);
  }

  private leaseDurationMs() {
    return this.boundedEnv('RECORDING_EXPORT_LEASE_SECONDS', 120, 15, 3600) * 1000;
  }

  private jobLifetimeMs() {
    return this.boundedEnv('RECORDING_EXPORT_TTL_SECONDS', 86_400, 300, 604_800) * 1000;
  }

  private purgeDelayMs() {
    return (
      this.boundedEnv('RECORDING_EXPORT_PURGE_DELAY_SECONDS', 2_592_000, 86_400, 7_776_000) * 1000
    );
  }

  private retryDelayMs(attemptCount: number) {
    const baseSeconds = this.boundedEnv('RECORDING_EXPORT_RETRY_BASE_SECONDS', 30, 1, 900);
    return Math.min(900, baseSeconds * 2 ** Math.max(0, attemptCount - 1)) * 1000;
  }

  private boundedEnv(name: string, fallback: number, min: number, max: number) {
    const parsed = Number(process.env[name] ?? fallback);
    const value = Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
    return Math.min(max, Math.max(min, value));
  }

  private isDuplicateKeyError(error: unknown) {
    return Boolean(
      error && typeof error === 'object' && (error as { code?: number }).code === 11000,
    );
  }

  private async findOne(filter: FilterQuery<RecordingExportJobEntity>) {
    const record = await this.jobModel.findOne({ ...filter, identityVersion: 1 }).lean().exec();
    const job = record ? this.toPlain(record) : undefined;
    return job?.identityVersion === 1 ? job : undefined;
  }

  private toPlain(record: unknown): RecordingExportJobRecord {
    if (
      record &&
      typeof record === 'object' &&
      typeof (record as { toObject?: unknown }).toObject === 'function'
    ) {
      return (record as { toObject: () => RecordingExportJobRecord }).toObject();
    }
    return record as RecordingExportJobRecord;
  }

  // The return type must be declared. Without it TypeScript infers
  // `Promise<T | { exec: () => Promise<T> }>` from the fall-through branch, so
  // every caller got back the query object in its union and had to erase it
  // with `as unknown as`, which would hide a genuinely wrong T.
  private async exec<T>(query: Promise<T> | { exec: () => Promise<T> }): Promise<T> {
    if (query && typeof (query as { exec?: unknown }).exec === 'function') {
      return (query as { exec: () => Promise<T> }).exec();
    }
    return query as Promise<T>;
  }
}

export function sanitizeRecordingExportAuditText(value?: string) {
  if (!value) return undefined;
  const sanitized = value
    .replace(/https?:\/\/[^\s]+/gi, (rawUrl) => {
      try {
        const parsed = new URL(rawUrl);
        return `${parsed.origin}${parsed.pathname}${parsed.search || parsed.hash ? '?[REDACTED]' : ''}`;
      } catch {
        return '[REDACTED_URL]';
      }
    })
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(
      /\b(token|secret|password|signature|credential|authorization)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[REDACTED]',
    )
    .replace(/\s+/g, ' ')
    .trim();
  return sanitized.slice(0, 240) || undefined;
}
