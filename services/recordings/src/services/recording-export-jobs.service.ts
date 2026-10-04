import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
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

export type CompleteRecordingExportInput = {
  tenantId: string;
  workerId: string;
  jobId: string;
  claimToken: string;
  sizeBytes: number;
  checksumSha256?: string;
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
  bucket: string;
  objectKey: string;
  contentType: string;
};

const OUTPUT_CONTENT_TYPE = 'video/mp4' as const;

@Injectable()
export class RecordingExportJobsService {
  constructor(
    @InjectModel(RecordingExportJobEntity.name)
    private readonly jobModel: Model<RecordingExportJobEntity>,
    private readonly recordings: RecordingsService,
    private readonly storage: StorageService,
  ) {}

  async request(input: RequestRecordingExportInput, now = new Date()) {
    const tenantId = this.requireObjectSegment(input.tenantId, 'tenantId');
    const principalId = this.requireBoundValue(input.principalId, 'principalId', 512);
    const recordingId = this.requireBoundValue(input.recordingId, 'recordingId', 512);
    const idempotencyKey = this.requireBoundValue(input.idempotencyKey, 'idempotencyKey', 512);
    const source = (await this.recordings.getMediaMetadata(
      recordingId,
      tenantId,
      input.allowedCameraIds,
    )) as RecordingMediaMetadata;
    if (!source.cameraId) {
      throw new BadRequestException('recording camera binding is required for export');
    }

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
    );
    const identityFilter = {
      tenantId,
      principalBindingHash,
      idempotencyKeyHash,
    };
    const existing = await this.findOne(identityFilter);
    if (existing) {
      this.assertIdempotentMatch(existing, requestFingerprint);
      return this.toPrincipalView(existing);
    }

    const id = randomUUID();
    const outputBucket = this.requireOutputBucket();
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
      sourceBucket: source.bucket,
      sourceObjectKey: source.objectKey,
      outputBucket,
      outputObjectKey,
      status: 'queued',
      attemptCount: 0,
      maxAttempts: this.maxAttempts(),
      availableAt: now,
      auditTrail: [this.auditEvent('requested', 'principal', now, principalBindingHash)],
      expiresAt,
      purgeAt: new Date(expiresAt.getTime() + this.purgeDelayMs()),
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = await this.jobModel.create(row);
      return this.toPrincipalView(this.toPlain(created));
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) throw error;
      const duplicate = await this.findOne(identityFilter);
      if (!duplicate) throw new ConflictException('idempotencyKey is already bound to an unverified historical recording export');
      this.assertIdempotentMatch(duplicate, requestFingerprint);
      return this.toPrincipalView(duplicate);
    }
  }

  async read(input: ReadRecordingExportInput, now = new Date()) {
    const tenantId = this.requireObjectSegment(input.tenantId, 'tenantId');
    const principalId = this.requireBoundValue(input.principalId, 'principalId', 512);
    const jobId = this.requireBoundValue(input.jobId, 'jobId', 128);
    const principalBindingHash = this.hashBinding('principal', tenantId, principalId);
    const filter = { tenantId, id: jobId, principalBindingHash };
    let job = await this.findOne(filter);
    if (!job) throw new NotFoundException('recording export job not found');
    this.ensureCameraAllowed(job.cameraId, input.allowedCameraIds);

    if (job.status !== 'expired' && job.expiresAt.getTime() <= now.getTime()) {
      job = (await this.expireRecord(job, now)) ?? (await this.findOne(filter)) ?? job;
    }
    return this.toPrincipalView(job);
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
    if (!job) throw notFound();
    if (job.expiresAt.getTime() <= now.getTime()) {
      await this.expireRecord(job, now);
      throw notFound();
    }
    if (
      job.status !== 'completed' ||
      !allowedCameraIds.has(job.cameraId) ||
      !job.output ||
      !this.isApprovedOutput(job, job.output) ||
      job.output.contentType !== OUTPUT_CONTENT_TYPE ||
      !Number.isSafeInteger(job.output.sizeBytes) ||
      job.output.sizeBytes <= 0
    ) {
      throw notFound();
    }

    try {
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
        $or: [
          {
            $and: [{ status: { $ne: 'expired' } }, { expiresAt: { $lte: now } }],
          },
          {
            $and: [
              { identityVersion: 1 },
              { expiresAt: { $gt: now } },
              { $expr: { $lt: ['$attemptCount', '$maxAttempts'] } },
              {
                $or: [
                  { status: 'queued', availableAt: { $lte: now } },
                  { status: 'running', leaseExpiresAt: { $lte: now } },
                ],
              },
            ],
          },
          {
            $and: [
              { identityVersion: 1 },
              { status: 'running' },
              { leaseExpiresAt: { $lte: now } },
              { expiresAt: { $gt: now } },
              { $expr: { $gte: ['$attemptCount', '$maxAttempts'] } },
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
    await this.failExhaustedLeases(tenantId, now);

    const claimToken = randomBytes(32).toString('base64url');
    const leaseTokenHash = this.hashBinding('lease', tenantId, claimToken);
    const leaseExpiresAt = new Date(now.getTime() + this.leaseDurationMs());
    const claimed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId,
          identityVersion: 1,
          expiresAt: { $gt: now },
          $expr: { $lt: ['$attemptCount', '$maxAttempts'] },
          $or: [
            { status: 'queued', availableAt: { $lte: now } },
            { status: 'running', leaseExpiresAt: { $lte: now } },
          ],
        },
        {
          $set: {
            status: 'running',
            leaseTokenHash,
            leaseOwnerHash: workerHash,
            leaseExpiresAt,
            updatedAt: now,
          },
          $inc: { attemptCount: 1 },
          $unset: { failureCode: '', failureMessage: '', failedAt: '' },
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
        },
        outputTarget: {
          bucket: job.outputBucket,
          objectKey: job.outputObjectKey,
          contentType: OUTPUT_CONTENT_TYPE,
        },
      },
    };
  }

  async complete(input: CompleteRecordingExportInput, now = new Date()) {
    const binding = this.requireWorkerMutationBinding(input);
    const sizeBytes = this.requirePositiveInteger(input.sizeBytes, 'sizeBytes');
    const checksumSha256 = this.optionalChecksum(input.checksumSha256);
    const job = await this.findActiveClaim(binding, now);
    this.assertWorkerObjectBindings(job);
    if (!(await this.storage.hasObject(job.outputBucket, job.outputObjectKey))) {
      throw new BadRequestException('recording export output object is not available');
    }

    const output: RecordingExportOutput = {
      bucket: job.outputBucket,
      objectKey: job.outputObjectKey,
      contentType: OUTPUT_CONTENT_TYPE,
      sizeBytes,
      checksumSha256,
      createdAt: now,
    };
    const completed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId: binding.tenantId,
          identityVersion: 1,
          id: binding.jobId,
          status: 'running',
          leaseTokenHash: binding.leaseTokenHash,
          leaseOwnerHash: binding.workerHash,
          leaseExpiresAt: { $gt: now },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: 'completed',
            output,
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
    if (!completed) throw new NotFoundException('active recording export claim not found');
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
          leaseTokenHash: binding.leaseTokenHash,
          leaseOwnerHash: binding.workerHash,
          leaseExpiresAt: { $gt: now },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status,
            availableAt,
            failureCode,
            failureMessage,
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
      })
      .sort({ expiresAt: 1, createdAt: 1 })
      .limit(limit)
      .lean()
      .exec();
    let expired = 0;
    for (const row of jobs) {
      if (await this.expireRecord(this.toPlain(row), now, workerHash)) expired += 1;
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
          $expr: { $gte: ['$attemptCount', '$maxAttempts'] },
        },
        {
          $set: {
            status: 'failed',
            failureCode: 'lease_attempts_exhausted',
            failureMessage: 'Worker lease expired and retry attempts were exhausted',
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
              'lease_attempts_exhausted',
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
    if (this.isApprovedOutputTarget(job)) {
      await this.storage.deleteObject(job.outputBucket, job.outputObjectKey);
    }
    const expired = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId: job.tenantId,
          id: job.id,
          status: { $ne: 'expired' },
          expiresAt: { $lte: now },
        },
        {
          $set: { status: 'expired', expiredAt: now, updatedAt: now },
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

  private assertWorkerObjectBindings(job: RecordingExportJobRecord) {
    if (!this.isTenantScopedRecordingKey(job.tenantId, job.sourceObjectKey)) {
      throw new ServiceUnavailableException('recording export source binding is invalid');
    }
    const expectedPrefix = this.outputPrefix(job.tenantId);
    if (
      job.outputBucket !== this.requireOutputBucket() ||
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
    return (
      job.outputBucket === this.requireOutputBucket() &&
      job.outputObjectKey.startsWith(this.outputPrefix(job.tenantId))
    );
  }

  private toPrincipalView(job: RecordingExportJobRecord) {
    const output =
      job.status === 'completed' && job.output && this.isApprovedOutput(job, job.output)
        ? {
            contentType: job.output.contentType,
            sizeBytes: job.output.sizeBytes,
            checksumSha256: job.output.checksumSha256,
            createdAt: job.output.createdAt,
          }
        : undefined;
    return {
      id: job.id,
      tenantId: job.tenantId,
      recordingId: job.recordingId,
      cameraId: job.cameraId,
      status: job.status,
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
