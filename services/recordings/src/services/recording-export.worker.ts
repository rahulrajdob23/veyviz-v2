import {
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { RecordingExportJobsService } from './recording-export-jobs.service';
import { RecordingsMediaOwnerService } from './media-owner.service';
import { StorageService } from './storage.service';
import { RecordingIntervalExporter, RecordingIntervalExportError } from './recording-interval-export';
import { assertRecordingObjectScope, type StoredRecordingObject } from '../storage/object-storage';
import type { RecordingExportSelectedInterval } from '@veyviz/contracts/dist/recording-export-interval';

type RecordingExportWorkerClaim = {
  id: string;
  tenantId: string;
  recordingId: string;
  cameraId: string;
  status: 'running';
  attemptCount: number;
  maxAttempts: number;
  claimToken: string;
  leaseExpiresAt?: Date;
  selectedInterval?: RecordingExportSelectedInterval;
  source: {
    bucket?: string;
    objectKey: string;
    contentType: string;
    reference?: StoredRecordingObject;
    capture?: { from: number; to: number };
    sizeBytes?: number;
  };
  outputTarget: {
    bucket?: string;
    objectKey: string;
    contentType: string;
    reference?: StoredRecordingObject;
  };
};

type LeaseMonitor = {
  stop: () => Promise<{ lost: boolean }>;
};
type NativeWriteState = 'not_started' | 'confirmed' | 'unknown';

class ExportBindingError extends Error {
  readonly code = 'invalid_object_binding';
}

@Injectable()
export class RecordingExportWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecordingExportWorker.name);
  private readonly workerId =
    process.env.RECORDING_EXPORT_WORKER_ID?.trim() ||
    `recordings-export-${hostname()}-${process.pid}-${randomUUID()}`;
  private readonly enabled = !/^(false|0|off)$/i.test(
    process.env.RECORDING_EXPORT_WORKER_ENABLED?.trim() ?? 'true',
  );
  private readonly pollIntervalMs = this.boundedEnv(
    'RECORDING_EXPORT_WORKER_POLL_INTERVAL_MS',
    2_000,
    100,
    60_000,
  );
  private readonly batchSize = this.boundedEnv('RECORDING_EXPORT_WORKER_BATCH_SIZE', 10, 1, 100);
  private poller?: AdaptivePoller;
  private drainPromise?: Promise<number>;
  private stopping = true;
  private readonly intervalExporter: RecordingIntervalExporter;
  private readonly activeBoundWriters = new Set<AbortController>();

  constructor(
    private readonly jobs: RecordingExportJobsService,
    private readonly storage: StorageService,
    private readonly mediaOwner: RecordingsMediaOwnerService,
    @Optional() intervalExporter?: RecordingIntervalExporter,
  ) { this.intervalExporter = intervalExporter ?? new RecordingIntervalExporter(storage); }

  onModuleInit() {
    if (!this.enabled) return;
    this.stopping = false;
    this.poller = startAdaptivePoller(
      {
        activeIntervalMs: this.pollIntervalMs,
        maxIdleIntervalMs: Math.max(this.pollIntervalMs, 15_000),
      },
      async () => (await this.requestDrain()) > 0,
    );
    void this.requestDrain();
  }

  async onModuleDestroy() {
    this.stopping = true;
    this.poller?.stop();
    this.poller = undefined;
    for (const controller of this.activeBoundWriters) controller.abort();
    await this.drainPromise;
  }

  async processNext() {
    const storage = this.storage as StorageService & { isExportEnabled?: () => boolean };
    if (!(storage.isExportEnabled?.() ?? (Boolean(process.env.GCS_RECORDINGS_BUCKET?.trim()) && storage.isEnabled()))) {
      return false;
    }
    const tenantId = await this.jobs.nextWorkerTenant();
    if (!tenantId) return false;

    let claimed: { job: RecordingExportWorkerClaim | null };
    try {
      claimed = (await this.jobs.claim({
        tenantId,
        workerId: this.workerId,
      })) as { job: RecordingExportWorkerClaim | null };
    } catch (error) {
      this.logSafe('claim_failed', undefined, error);
      return true;
    }
    if (!claimed.job) return true;
    await this.processClaim(claimed.job);
    return true;
  }

  /** Resolves the number of jobs the pass handled; a drain already in flight is joined, not stacked. */
  private requestDrain(): Promise<number> {
    if (this.stopping) return Promise.resolve(0);
    if (this.drainPromise) return this.drainPromise;
    const draining = this.drain().catch((error) => {
      this.logSafe('drain_failed', undefined, error);
      return 0;
    });
    const tracked = draining.finally(() => {
      if (this.drainPromise === tracked) this.drainPromise = undefined;
    });
    this.drainPromise = tracked;
    return tracked;
  }

  private async drain(): Promise<number> {
    let processed = 0;
    for (; processed < this.batchSize && !this.stopping; processed += 1) {
      if (!(await this.processNext())) break;
    }
    return processed;
  }

  private async processClaim(job: RecordingExportWorkerClaim) {
    try {
      this.assertClaimBindings(job);
    } catch (error) {
      if (this.dateValue(job.leaseExpiresAt) <= Date.now()) await this.writerDrained(job, 'not_started');
      else await this.failClaim(job, error, false, 'invalid_object_binding', 'not_started');
      return;
    }

    const controller = new AbortController();
    const bound = Boolean(job.source.reference || job.outputTarget.reference || job.selectedInterval);
    if (bound) this.activeBoundWriters.add(controller);
    const lease = this.startLeaseMonitor(job, () => controller.abort());
    const nativeWrite: { state: NativeWriteState } = { state: 'not_started' };
    const onNativeWriteStart = () => { nativeWrite.state = 'unknown'; };
    const onNativeWriteConfirmed = () => { nativeWrite.state = 'confirmed'; };
    let copied: { sizeBytes: number; checksumSha256?: string; actualFrameBounds?: { from: number; to: number }; durationMs?: number };
    try {
      if (bound) {
        if (!job.source.reference || !job.outputTarget.reference || !job.source.sizeBytes) throw new RecordingIntervalExportError('export_source_binding_unsupported');
        const input = { source: { reference: job.source.reference, sizeBytes: job.source.sizeBytes, contentType: job.source.contentType },
          output: { reference: job.outputTarget.reference, contentType: job.outputTarget.contentType }, signal: controller.signal,
          onNativeWriteStart, onNativeWriteConfirmed };
        if (job.selectedInterval) {
          if (!job.source.capture) throw new RecordingIntervalExportError('export_capture_clock_unverified');
          copied = await this.intervalExporter.export({ ...input, source: { ...input.source, capture: job.source.capture }, selectedInterval: job.selectedInterval });
        } else copied = await this.intervalExporter.copy(input);
        if (nativeWrite.state !== 'confirmed') {
          // A helper returning bytes without a terminal provider witness cannot
          // clear a writer fence, even if its local Promise fulfilled.
          nativeWrite.state = 'unknown';
          throw new RecordingIntervalExportError('export_native_receipt_unverified');
        }
      } else {
        onNativeWriteStart();
        copied = await this.storage.copyPrivateObject({
          sourceBucket: job.source.bucket!, sourceObjectKey: job.source.objectKey,
          destinationBucket: job.outputTarget.bucket!, destinationObjectKey: job.outputTarget.objectKey,
          contentType: job.outputTarget.contentType,
        });
        if (!Number.isSafeInteger(copied.sizeBytes) || copied.sizeBytes <= 0) throw new RecordingIntervalExportError('export_native_receipt_unverified');
        // This legacy method returns only after successful provider copy plus
        // source-binding/size/CRC metadata verification. Rejection proves none of this.
        onNativeWriteConfirmed();
      }
    } catch (error) {
      const leaseState = await lease.stop();
      if (nativeWrite.state === 'unknown') {
        // A timeout/abort/rejection after PUT/copy invocation does not prove
        // that the provider cannot commit later. No retry or drained claim.
        await this.failClaim(job, error, false, 'native_write_unknown', 'unknown');
      } else if (leaseState.lost) await this.writerDrained(job, nativeWrite.state);
      else {
        await this.failClaim(
          job,
          error,
          nativeWrite.state === 'not_started' && this.isTransientCopyFailure(error),
          this.failureCode(error),
          nativeWrite.state,
        );
      }
      return;
    } finally {
      this.activeBoundWriters.delete(controller);
    }

    const leaseState = await lease.stop();
    if (leaseState.lost) {
      this.logSafe('lease_lost_after_copy', job.id);
      await this.writerDrained(job, nativeWrite.state);
      return;
    }
    const completion = {
      tenantId: job.tenantId,
      workerId: this.workerId,
      jobId: job.id,
      claimToken: job.claimToken,
      sizeBytes: copied.sizeBytes,
      nativeWriteState: 'confirmed' as const,
      ...(copied.checksumSha256 ? { checksumSha256: copied.checksumSha256 } : {}),
      ...(copied.actualFrameBounds ? { actualFrameBounds: copied.actualFrameBounds, durationMs: copied.durationMs } : {}),
    };
    try {
      await this.jobs.complete(completion).catch((error: unknown) => {
        if (error instanceof HttpException) throw error;
        // The native write has settled. Replay only the completion behind the original claim fence.
        return this.jobs.complete(completion);
      });
    } catch (error) {
      // Native success is already verified, independent of this RPC's result.
      // Preserve that witness even if completion's response/commit was lost;
      // do not invite another native writer by leaving only lease expiry.
      this.logSafe('completion_unconfirmed', job.id, error);
      await this.writerDrained(job, 'confirmed');
    }
  }

  private startLeaseMonitor(job: RecordingExportWorkerClaim, onLost: () => void): LeaseMonitor {
    let leaseLost = false;
    let knownLeaseExpiresAt = this.dateValue(job.leaseExpiresAt);
    let renewalInFlight: Promise<void> | undefined;
    const intervalMs = this.renewIntervalMs(knownLeaseExpiresAt);
    const renew = () => {
      if (!leaseLost && Date.now() >= knownLeaseExpiresAt) {
        leaseLost = true; onLost(); clearInterval(timer);
        this.logSafe('lease_expired', job.id);
      }
      if (leaseLost || renewalInFlight) return;
      const renewal = this.jobs
        .renew({
          tenantId: job.tenantId,
          workerId: this.workerId,
          jobId: job.id,
          claimToken: job.claimToken,
        })
        .then((result) => {
          knownLeaseExpiresAt = this.dateValue(result.leaseExpiresAt);
        })
        .catch((error) => {
          if (this.isLeaseLoss(error) || Date.now() >= knownLeaseExpiresAt) {
            leaseLost = true;
            onLost();
            clearInterval(timer);
            this.logSafe('lease_lost', job.id);
            return;
          }
          this.logSafe('lease_renewal_deferred', job.id, error);
        })
        .finally(() => {
          if (renewalInFlight === renewal) renewalInFlight = undefined;
        });
      renewalInFlight = renewal;
    };
    const timer = setInterval(renew, intervalMs);
    timer.unref?.();
    return {
      stop: async () => {
        clearInterval(timer);
        await renewalInFlight;
        return { lost: leaseLost || Date.now() >= knownLeaseExpiresAt };
      },
    };
  }

  private assertClaimBindings(job: RecordingExportWorkerClaim) {
    const tenantId = this.requireSegment(job.tenantId);
    const jobId = this.requireSegment(job.id);
    const approvedOutputBucket = process.env.GCS_RECORDINGS_BUCKET?.trim();
    const expectedOutputPrefix = `tenants/${tenantId}/recordings/exports/${jobId}/`;
    if (job.source.reference || job.outputTarget.reference || job.selectedInterval) {
      const source = job.source.reference, output = job.outputTarget.reference;
      try {
        if (!source || !output || source.tenantId !== tenantId || source.cameraId !== job.cameraId ||
          output.tenantId !== tenantId || output.cameraId !== job.cameraId || source.objectKey !== job.source.objectKey || output.objectKey !== job.outputTarget.objectKey ||
          (source.owner ?? 'recordings') !== 'recordings' || (output.owner ?? 'recordings') !== 'recordings' || source.purpose !== undefined ||
          output.purpose !== 'recording-export' || output.exportJobId !== jobId ||
          !output.objectKey.startsWith(expectedOutputPrefix) || !this.isCleanObjectKey(source.objectKey) || !this.isCleanObjectKey(output.objectKey) ||
          output.objectKey === source.objectKey || output.version || job.source.contentType !== 'video/mp4' || job.outputTarget.contentType !== 'video/mp4' ||
          this.dateValue(job.leaseExpiresAt) <= Date.now()) throw new Error();
        assertRecordingObjectScope(source); assertRecordingObjectScope(output);
        if (source.bucketName) this.mediaOwner.assertReadAllowed(source.bucketName);
        // The writer resolves bound output locations from trusted configuration;
        // legacy output keeps the pre-existing configured GCS bucket fence.
        if (!output.bindingId && (output.bucketName !== approvedOutputBucket || output.bucketName !== job.outputTarget.bucket)) throw new Error();
        return;
      } catch { throw new ExportBindingError('recording export stored object binding is invalid'); }
    }
    const sourceIsTenantScoped =
      job.source.objectKey.startsWith(`tenants/${tenantId}/recordings/`) ||
      job.source.objectKey.startsWith(`${tenantId}/recordings/`);
    if (
      !approvedOutputBucket ||
      !this.isBucketName(job.source.bucket) ||
      !this.isBucketName(job.outputTarget.bucket) ||
      !this.isCleanObjectKey(job.source.objectKey) ||
      !this.isCleanObjectKey(job.outputTarget.objectKey) ||
      !sourceIsTenantScoped ||
      job.outputTarget.bucket !== approvedOutputBucket ||
      !job.outputTarget.objectKey.startsWith(expectedOutputPrefix) ||
      (job.source.bucket === job.outputTarget.bucket &&
        job.source.objectKey === job.outputTarget.objectKey) ||
      job.source.contentType !== 'video/mp4' ||
      job.outputTarget.contentType !== 'video/mp4' ||
      this.dateValue(job.leaseExpiresAt) <= Date.now()
    ) {
      throw new ExportBindingError('recording export object binding is invalid');
    }
    try {
      this.mediaOwner.assertReadAllowed(job.source.bucket!);
    } catch {
      throw new ExportBindingError('recording export source bucket is not approved');
    }
  }

  private async writerDrained(job: RecordingExportWorkerClaim, nativeWriteState: NativeWriteState) {
    if (nativeWriteState === 'unknown') {
      await this.failClaim(job, new RecordingIntervalExportError('native_write_unknown'), false, 'native_write_unknown', 'unknown');
      return;
    }
    // A locally settled Promise is insufficient: only no native invocation or
    // a provider-confirmed successful terminal result can release this fence.
    await this.failClaim(job, new RecordingIntervalExportError('writer_drained'), false, 'writer_drained', nativeWriteState);
  }

  private async failClaim(
    job: RecordingExportWorkerClaim,
    error: unknown,
    retryable: boolean,
    code: string,
    nativeWriteState: NativeWriteState,
  ) {
    try {
      await this.jobs.fail({
        tenantId: job.tenantId,
        workerId: this.workerId,
        jobId: job.id,
        claimToken: job.claimToken,
        retryable,
        code,
        nativeWriteState,
        message: 'Recording export operation did not complete',
      });
    } catch (failureError) {
      if (!this.isLeaseLoss(failureError)) {
        this.logSafe('failure_persistence_unconfirmed', job.id, failureError);
      }
    }
  }

  private isTransientCopyFailure(error: unknown) {
    const code = this.rawErrorCode(error).replace(/^export_io_/, '').toUpperCase();
    return new Set([
      '408',
      '429',
      '500',
      '502',
      '503',
      '504',
      'ECONNRESET',
      'ETIMEDOUT',
      'EAI_AGAIN',
      'ENOTFOUND',
      'EXPORT_ABORTED',
    ]).has(code);
  }

  private failureCode(error: unknown) {
    const raw = this.rawErrorCode(error)
      .replace(/[^A-Za-z0-9_.-]+/g, '_')
      .slice(0, 48);
    return raw ? (error instanceof RecordingIntervalExportError ? raw : `storage_${raw}`) : 'storage_copy_failed';
  }

  private isLeaseLoss(error: unknown) {
    return (
      error instanceof NotFoundException ||
      (error &&
        typeof error === 'object' &&
        typeof (error as { getStatus?: unknown }).getStatus === 'function' &&
        (error as { getStatus: () => number }).getStatus() === 404)
    );
  }

  private rawErrorCode(error: unknown) {
    if (!error || typeof error !== 'object') return '';
    return String((error as { code?: unknown }).code ?? '');
  }

  private requireSegment(value: string) {
    const normalized = value?.trim();
    if (!normalized || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized)) {
      throw new ExportBindingError('recording export segment is invalid');
    }
    return normalized;
  }

  private isBucketName(value: string | undefined) {
    return Boolean(
      value && value.length <= 222 && !value.includes('://') && !/[/?#\\]/.test(value),
    );
  }

  private isCleanObjectKey(value: string) {
    if (!value || value.includes('://') || value.includes('\\') || value.startsWith('/')) {
      return false;
    }
    const segments = value.split('/');
    return segments.every((segment) => segment && segment !== '.' && segment !== '..');
  }

  private dateValue(value: Date | string | undefined) {
    const timestamp = value instanceof Date ? value.getTime() : new Date(value ?? 0).getTime();
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  private renewIntervalMs(leaseExpiresAt: number) {
    const configured = this.boundedEnv(
      'RECORDING_EXPORT_WORKER_RENEW_INTERVAL_MS',
      30_000,
      10,
      600_000,
    );
    const halfRemaining = Math.max(10, Math.floor((leaseExpiresAt - Date.now()) / 2));
    return Math.min(configured, halfRemaining);
  }

  private boundedEnv(name: string, fallback: number, min: number, max: number) {
    const parsed = Number(process.env[name] ?? fallback);
    const value = Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
    return Math.min(max, Math.max(min, value));
  }

  private logSafe(event: string, jobId?: string, error?: unknown) {
    const code = this.rawErrorCode(error)
      .replace(/[^A-Za-z0-9_.-]+/g, '_')
      .slice(0, 48);
    this.logger.warn(
      [
        `recording_export_worker event=${event}`,
        jobId ? `job=${jobId.replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 128)}` : '',
        code ? `code=${code}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
}
