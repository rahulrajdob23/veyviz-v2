import {
  Injectable,
  Logger,
  NotFoundException,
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
  source: {
    bucket: string;
    objectKey: string;
    contentType: string;
  };
  outputTarget: {
    bucket: string;
    objectKey: string;
    contentType: string;
  };
};

type LeaseMonitor = {
  stop: () => Promise<{ lost: boolean }>;
};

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

  constructor(
    private readonly jobs: RecordingExportJobsService,
    private readonly storage: StorageService,
    private readonly mediaOwner: RecordingsMediaOwnerService,
  ) {}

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
    await this.drainPromise;
  }

  async processNext() {
    if (!process.env.GCS_RECORDINGS_BUCKET?.trim() || !this.storage.isEnabled()) {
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
      await this.failClaim(job, error, false, 'invalid_object_binding');
      return;
    }

    const lease = this.startLeaseMonitor(job);
    let copied: { sizeBytes: number };
    try {
      copied = await this.storage.copyPrivateObject({
        sourceBucket: job.source.bucket,
        sourceObjectKey: job.source.objectKey,
        destinationBucket: job.outputTarget.bucket,
        destinationObjectKey: job.outputTarget.objectKey,
        contentType: job.outputTarget.contentType,
      });
    } catch (error) {
      const leaseState = await lease.stop();
      if (!leaseState.lost) {
        await this.failClaim(
          job,
          error,
          this.isTransientCopyFailure(error),
          this.failureCode(error),
        );
      }
      return;
    }

    const leaseState = await lease.stop();
    if (leaseState.lost) {
      this.logSafe('lease_lost_after_copy', job.id);
      return;
    }
    try {
      await this.jobs.complete({
        tenantId: job.tenantId,
        workerId: this.workerId,
        jobId: job.id,
        claimToken: job.claimToken,
        sizeBytes: copied.sizeBytes,
      });
    } catch (error) {
      // Completion may have committed before its response was lost. Leave the
      // leased job and idempotent output for durable lease recovery.
      this.logSafe('completion_unconfirmed', job.id, error);
    }
  }

  private startLeaseMonitor(job: RecordingExportWorkerClaim): LeaseMonitor {
    let leaseLost = false;
    let knownLeaseExpiresAt = this.dateValue(job.leaseExpiresAt);
    let renewalInFlight: Promise<void> | undefined;
    const intervalMs = this.renewIntervalMs(knownLeaseExpiresAt);
    const renew = () => {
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
      this.mediaOwner.assertReadAllowed(job.source.bucket);
    } catch {
      throw new ExportBindingError('recording export source bucket is not approved');
    }
  }

  private async failClaim(
    job: RecordingExportWorkerClaim,
    error: unknown,
    retryable: boolean,
    code: string,
  ) {
    try {
      await this.jobs.fail({
        tenantId: job.tenantId,
        workerId: this.workerId,
        jobId: job.id,
        claimToken: job.claimToken,
        retryable,
        code,
        message: error instanceof Error ? error.message : 'recording export copy failed',
      });
    } catch (failureError) {
      if (!this.isLeaseLoss(failureError)) {
        this.logSafe('failure_persistence_unconfirmed', job.id, failureError);
      }
    }
  }

  private isTransientCopyFailure(error: unknown) {
    const code = this.rawErrorCode(error).toUpperCase();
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
    ]).has(code);
  }

  private failureCode(error: unknown) {
    const raw = this.rawErrorCode(error)
      .replace(/[^A-Za-z0-9_.-]+/g, '_')
      .slice(0, 48);
    return raw ? `storage_${raw}` : 'storage_copy_failed';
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

  private isBucketName(value: string) {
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
