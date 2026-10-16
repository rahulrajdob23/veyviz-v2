import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import type { Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import {
  buildDeliveryAttemptRecord,
  classifyDeliveryProviderStatus,
  deliveryExpiresAt,
  deliveryFailureReason,
  deliveryRetryAfter,
  isRetryableDeliveryError,
  maskDeliveryRecipient,
  sanitizeDeliveryProofText,
  summarizeDeliveryPayload,
  DELIVERY_JOB_STATUSES,
  DELIVERY_RESEND_STATUSES,
  DELIVERY_RETRY_MUTATION_STATUSES,
  DeliveryProviderError,
  type DeliveryChannel,
  type DeliveryJobStatus,
  type DeliveryMessagePayload,
  type DeliveryProvider,
  type DeliveryProviderAdapter,
  type DeliverySourceDomain,
} from '@veyviz/shared/dist/domain/delivery-outbox';
// Server-only, so it is not on the `@veyviz/shared` barrel: that barrel is bundled into the
// browser and re-exporting a module that reaches Node `crypto` drags the polyfill in with it.
import { hashDeliveryRecipient } from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import { DeliveryAttemptEntity } from '../models/delivery-attempt.model';
import { DeliveryJobEntity } from '../models/delivery-job.model';

export type EnqueueDeliveryJobInput = {
  tenantId: string;
  sourceDomain: DeliverySourceDomain;
  sourceId: string;
  recipient: string;
  channel: DeliveryChannel;
  provider: DeliveryProvider;
  idempotencyKey: string;
  payload: Record<string, unknown> | DeliveryMessagePayload;
  maxAttempts?: number;
};

export type RetryDeliveryJobsInput = {
  tenantId: string;
  sourceDomain?: DeliverySourceDomain;
  sourceId?: string;
  deliveryJobId?: string;
  retryAfter?: Date;
};

export type ListDeliveryJobsInput = {
  tenantId: string;
  sourceDomain?: DeliverySourceDomain;
  sourceId?: string;
  deliveryJobId?: string;
  status?: DeliveryJobStatus;
  channel?: DeliveryChannel;
  provider?: DeliveryProvider;
};

export type ResendDeliveryJobInput = {
  tenantId: string;
  deliveryJobId: string;
};

export type DeliveryJobRecord = DeliveryJobEntity & { _id?: unknown };

export type DurableAdapter = DeliveryProviderAdapter<Record<string, unknown>> & {
  sendWithJob?: (payload: Record<string, unknown>, job: DeliveryJobRecord) => Promise<{ providerMessageId?: string }>;
  supportsProviderIdempotency?: boolean;
  sendWithIdempotencyKey?: (
    payload: Record<string, unknown>,
    providerRequestKey: string,
  ) => Promise<{ providerMessageId?: string }>;
};

type RegisteredAdapter = {
  adapter: DurableAdapter;
  supportsProviderIdempotency: boolean;
};

export type MobilePushTrialPolicy = {
  tenantId: string;
  registrationId: string;
  eventId: string;
  notificationId: string;
  cameraId: string;
  principalId: string;
  sessionIdHash: string;
  expiresAt: string;
};

const TRIAL_POLICY_KEYS = ['tenantId', 'registrationId', 'eventId', 'notificationId', 'cameraId', 'principalId', 'sessionIdHash', 'expiresAt'] as const;
export const DELIVERY_OUTBOX_LIFECYCLE = Symbol('DELIVERY_OUTBOX_LIFECYCLE');
export type DeliveryOutboxLifecycle = { automaticDrain?: boolean; trialPolicy?: MobilePushTrialPolicy };

export function sameMobilePushTrialPolicy(expected: MobilePushTrialPolicy, actual: MobilePushTrialPolicy | undefined) {
  return Boolean(actual && TRIAL_POLICY_KEYS.every(key => expected[key] === actual[key]));
}

// No policy grants authority: registry expiry/revocation and current IAM still apply.
export function readMobilePushTrialPolicy(now = new Date()): MobilePushTrialPolicy | undefined {
  try {
    const raw = resolveSecretEnvValue({
      fileKeys: ['MOBILE_PUSH_TRIAL_POLICY_FILE'],
      valueKeys: [],
      readFile: (path) => readFileSync(path, 'utf8'),
      rejectSentinel: true,
    });
    if (!raw || raw.length > 4096) return undefined;
    const value = JSON.parse(raw) as MobilePushTrialPolicy;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    for (const key of TRIAL_POLICY_KEYS) {
      if (typeof value[key] !== 'string' || !value[key].trim() || value[key] !== value[key].trim() || value[key].length > 256) return undefined;
    }
    if (!/^sha256:[a-f0-9]{64}$/.test(value.sessionIdHash)) return undefined;
    const expires = Date.parse(value.expiresAt);
    if (!Number.isFinite(expires) || expires <= now.getTime()) return undefined;
    return value;
  } catch {
    return undefined;
  }
}

export function matchesMobilePushTrialJob(job: Pick<DeliveryJobRecord, 'channel' | 'provider' | 'tenantId' | 'sourceDomain' | 'sourceId' | 'recipientHash' | 'payload'>, now = new Date()) {
  const policy = readMobilePushTrialPolicy(now);
  const payload = job.payload;
  return Boolean(policy && payload && job.channel === 'push' && job.provider === 'expo' &&
    job.tenantId === policy.tenantId && job.sourceDomain === 'alerts' && job.sourceId === policy.eventId &&
    job.recipientHash === hashDeliveryRecipient(policy.registrationId) &&
    payload.tenantId === policy.tenantId && payload.eventId === policy.eventId &&
    payload.registrationId === policy.registrationId && payload.notificationId === policy.notificationId &&
    payload.cameraId === policy.cameraId);
}

export type MobilePushFreshEventPolicy = Omit<MobilePushTrialPolicy, 'notificationId'>;
export type MobilePushDispatchScope =
  | { kind: 'ordinary' }
  | { kind: 'restricted-trial'; policy: MobilePushFreshEventPolicy }
  | { kind: 'legacy'; policy: MobilePushTrialPolicy };

// A configured trial is never an ordinary-send fallback, even when its file is invalid.
export function readMobilePushDispatchScope(now = new Date()): MobilePushDispatchScope | undefined {
  const mode = process.env.MOBILE_PUSH_DISPATCH_SCOPE?.trim().toLowerCase();
  const legacyFile = Boolean(process.env.MOBILE_PUSH_TRIAL_POLICY_FILE?.trim());
  const freshFile = Boolean(process.env.MOBILE_PUSH_FRESH_EVENT_POLICY_FILE?.trim());
  if (mode === 'ordinary') return legacyFile || freshFile ? undefined : { kind: 'ordinary' };
  if (!mode) {
    if (freshFile) return undefined;
    const policy = readMobilePushTrialPolicy(now);
    return policy ? { kind: 'legacy', policy } : undefined;
  }
  if (mode !== 'restricted-trial' || legacyFile || !freshFile) return undefined;
  try {
    const raw = resolveSecretEnvValue({ fileKeys: ['MOBILE_PUSH_FRESH_EVENT_POLICY_FILE'], valueKeys: [],
      readFile: path => readFileSync(path, 'utf8'), rejectSentinel: true });
    if (!raw || raw.length > 4096) return undefined;
    const policy = JSON.parse(raw) as MobilePushFreshEventPolicy;
    const keys = TRIAL_POLICY_KEYS.filter(key => key !== 'notificationId');
    if (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
      Object.keys(policy).length !== keys.length || keys.some(key =>
        typeof policy[key] !== 'string' || !policy[key].trim() || policy[key] !== policy[key].trim() || policy[key].length > 256) ||
      !/^sha256:[a-f0-9]{64}$/.test(policy.sessionIdHash) ||
      !Number.isFinite(Date.parse(policy.expiresAt)) || Date.parse(policy.expiresAt) <= now.getTime()) return undefined;
    return { kind: 'restricted-trial', policy };
  } catch { return undefined; }
}

type MobilePushJobIdentity = Pick<DeliveryJobRecord, 'channel' | 'provider' | 'tenantId' | 'sourceDomain' | 'sourceId' | 'recipientHash' | 'payload'>;
export function matchesMobilePushDispatchJob(job: MobilePushJobIdentity, now = new Date()) {
  const scope = readMobilePushDispatchScope(now);
  if (!scope) return false;
  if (scope.kind === 'legacy') return !job.payload?.dispatchScope && matchesMobilePushTrialJob(job, now);
  const payload = job.payload;
  if (!payload || job.channel !== 'push' || job.provider !== 'expo' || job.sourceDomain !== 'alerts' ||
    payload.dispatchScope !== scope.kind || !['tenantId', 'eventId', 'cameraId', 'registrationId', 'notificationId', 'principalId', 'sessionIdHash'].every(key =>
      typeof payload[key] === 'string' && Boolean((payload[key] as string).trim())) ||
    !/^sha256:[a-f0-9]{64}$/.test(String(payload.sessionIdHash)) ||
    job.tenantId !== payload.tenantId || job.sourceId !== payload.eventId ||
    job.recipientHash !== hashDeliveryRecipient(String(payload.registrationId))) return false;
  if (scope.kind === 'ordinary') return true;
  return (['tenantId', 'eventId', 'cameraId', 'registrationId', 'principalId', 'sessionIdHash'] as const).every(key =>
    payload[key] === scope.policy[key]);
}

const INDETERMINATE_FAILURE =
  'Provider acceptance is indeterminate after worker lease expiry; automatic retry blocked to prevent duplicate delivery';

@Injectable()
export class DeliveryOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryOutboxService.name);
  private readonly adapters = new Map<string, RegisteredAdapter>();
  private readonly workerId = randomUUID();
  private readonly workerIntervalMs = this.positiveEnv(
    'NOTIFICATION_DELIVERY_WORKER_INTERVAL_MS',
    5_000,
  );
  private readonly workerLeaseMs = this.positiveEnv(
    'NOTIFICATION_DELIVERY_WORKER_LEASE_MS',
    30_000,
  );
  private readonly workerBatchSize = this.positiveEnv(
    'NOTIFICATION_DELIVERY_WORKER_BATCH_SIZE',
    10,
  );
  private poller?: AdaptivePoller;
  private drainRequested = false;
  private draining = false;

  constructor(
    @InjectModel(DeliveryJobEntity.name)
    private readonly jobModel: Model<DeliveryJobEntity>,
    @InjectModel(DeliveryAttemptEntity.name)
    private readonly attemptModel: Model<DeliveryAttemptEntity>,
    @Optional() @Inject(DELIVERY_OUTBOX_LIFECYCLE)
    private readonly lifecycle: DeliveryOutboxLifecycle = {},
  ) {}

  onModuleInit() {
    if (this.lifecycle.automaticDrain === false) return;
    // Retry/recovery cadence only: enqueueAndSend, registerAdapter and retryForTenant drain
    // directly, so backing this timer off when the outbox is empty delays no send.
    this.poller = startAdaptivePoller(
      {
        activeIntervalMs: this.workerIntervalMs,
        maxIdleIntervalMs: Math.max(this.workerIntervalMs, 30_000),
      },
      () => this.drainOnce(),
    );
    this.requestDrain();
  }

  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
  }

  /** Resolves true when the pass claimed at least one job, which holds the active cadence. */
  private async drainOnce(): Promise<boolean> {
    try {
      const { processed } = await this.processDueJobs();
      return processed > 0;
    } catch (error) {
      this.logger.error(`Delivery worker drain failed: ${deliveryFailureReason(error)}`);
      return false;
    }
  }

  registerAdapter<TPayload extends Record<string, unknown>>(
    adapter: DeliveryProviderAdapter<TPayload>,
    options: {
      supportsProviderIdempotency?: boolean;
    } = {},
  ) {
    const durable = adapter as DurableAdapter;
    const supportsProviderIdempotency = Boolean(
      options.supportsProviderIdempotency ??
        (durable.supportsProviderIdempotency && durable.sendWithIdempotencyKey),
    );
    this.adapters.set(this.adapterKey(adapter.channel, adapter.provider), {
      adapter: durable,
      supportsProviderIdempotency,
    });
    this.requestDrain();
  }

  async enqueueAndSend(
    input: EnqueueDeliveryJobInput,
    adapter: DeliveryProviderAdapter,
    now = new Date(),
  ): Promise<DeliveryJobRecord> {
    if (this.isMobilePush(input) && (!this.matchesTrialInput(input, now) || !(adapter as DurableAdapter).sendWithJob)) {
      throw new BadRequestException('Mobile push trial policy does not authorize this job');
    }
    this.registerAdapter(adapter);
    const { record } = await this.enqueue(input, now);
    this.requestDrain();
    return record;
  }

  async retryForTenant(input: RetryDeliveryJobsInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const retryAfter = input.retryAfter ?? new Date();
    const query: Record<string, unknown> = {
      tenantId,
      $nor: [{ channel: 'push', provider: 'expo' }],
      status: { $in: [...DELIVERY_RETRY_MUTATION_STATUSES] },
      providerAcceptanceState: { $ne: 'indeterminate' },
      payload: { $exists: true },
    };
    if (input.sourceDomain) query.sourceDomain = input.sourceDomain;
    if (input.sourceId?.trim()) query.sourceId = input.sourceId.trim();
    if (input.deliveryJobId?.trim()) query._id = input.deliveryJobId.trim();

    const result = await this.exec(
      this.jobModel.updateMany(query, {
        $set: {
          status: 'queued',
          retryAfter,
          providerAcceptanceState: 'not_started',
          updatedAt: retryAfter,
        },
        $unset: {
          failureReason: '',
          providerMessageId: '',
          failedAt: '',
          claimToken: '',
          claimedAt: '',
          claimExpiresAt: '',
        },
      }),
    );
    this.requestDrain();
    return result;
  }

  async listForTenant(input: ListDeliveryJobsInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const query: Record<string, unknown> = { tenantId };
    if (input.deliveryJobId?.trim()) query._id = input.deliveryJobId.trim();
    if (input.sourceDomain) query.sourceDomain = input.sourceDomain;
    if (input.sourceId?.trim()) query.sourceId = input.sourceId.trim();
    if (input.status) query.status = input.status;
    if (input.channel) query.channel = input.channel;
    if (input.provider) query.provider = input.provider;
    const records = await this.exec(this.jobModel.find(query));
    return Array.isArray(records)
      ? records.map((record) => this.toDeliveryProof(this.toPlain(record)))
      : [];
  }

  async resendForTenant(
    input: ResendDeliveryJobInput,
    adapter: DeliveryProviderAdapter,
    now = new Date(),
  ) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const deliveryJobId = this.requireNonEmpty(input.deliveryJobId, 'deliveryJobId');
    const record = await this.exec(
      this.jobModel.findOne({
        _id: deliveryJobId,
        tenantId,
        status: { $in: [...DELIVERY_RESEND_STATUSES] },
        payload: { $exists: true },
      }),
    );
    if (!record) {
      throw new NotFoundException('delivery job not found for tenant or retry payload expired');
    }
    if (this.isMobilePush(this.toPlain(record))) {
      throw new BadRequestException('Mobile push trial jobs cannot be resent');
    }
    this.registerAdapter(adapter);
    await this.exec(
      this.jobModel.updateOne(
        { _id: deliveryJobId, tenantId },
        {
          $set: {
            status: 'queued',
            retryAfter: now,
            providerAcceptanceState: 'not_started',
            updatedAt: now,
          },
          $unset: {
            failureReason: '',
            providerMessageId: '',
            failedAt: '',
            claimToken: '',
            claimedAt: '',
            claimExpiresAt: '',
          },
        },
      ),
    );
    this.requestDrain();
    return { ...this.toPlain(record), status: 'queued' as DeliveryJobStatus };
  }

  async processDueJobs(now = new Date()) {
    if (this.draining) return { processed: 0 };
    this.draining = true;
    let processed = 0;
    try {
      for (const registration of this.adapters.values()) {
        await this.recoverStaleClaims(registration, now);
        while (processed < this.workerBatchSize) {
          const job = await this.claimDueJob(registration, now);
          if (!job) break;
          await this.sendClaimedJob(job, registration, now);
          processed += 1;
        }
        if (processed >= this.workerBatchSize) break;
      }
      return { processed };
    } finally {
      this.draining = false;
      if (this.drainRequested) {
        this.drainRequested = false;
        this.requestDrain();
      }
    }
  }

  async readRuntimeMetrics(now = new Date()) {
    const counts = await Promise.all(
      DELIVERY_JOB_STATUSES.map(
        async (status) =>
          [status, await this.exec(this.jobModel.countDocuments({ status }))] as const,
      ),
    );
    const due = await this.exec(
      this.jobModel.countDocuments({
        status: { $in: ['queued', 'retry_scheduled'] },
        retryAfter: { $lte: now },
      }),
    );
    const indeterminate = await this.exec(
      this.jobModel.countDocuments({
        providerAcceptanceState: 'indeterminate',
      }),
    );
    return {
      statusCounts: Object.fromEntries(counts) as Record<DeliveryJobStatus, number>,
      due,
      indeterminate,
    };
  }

  private requestDrain() {
    if (this.lifecycle.automaticDrain === false) return;
    if (this.drainRequested) return;
    this.drainRequested = true;
    setImmediate(() => {
      this.drainRequested = false;
      void this.processDueJobs().catch((error) => {
        this.logger.error(`Delivery worker drain failed: ${deliveryFailureReason(error)}`);
      });
    }).unref?.();
  }

  private async enqueue(
    input: EnqueueDeliveryJobInput,
    now: Date,
  ): Promise<{ inserted: boolean; record: DeliveryJobRecord }> {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const sourceId = this.requireNonEmpty(input.sourceId, 'sourceId');
    const recipient = this.requireNonEmpty(input.recipient, 'recipient');
    this.requireNonEmpty(input.idempotencyKey, 'idempotencyKey');
    const recipientHash = hashDeliveryRecipient(recipient);
    const idempotencyKey = this.storageIdempotencyKey({
      tenantId,
      sourceDomain: input.sourceDomain,
      sourceId,
      channel: input.channel,
      recipientHash,
    });
    const existing = await this.exec(
      this.jobModel.findOne({
        tenantId,
        sourceDomain: input.sourceDomain,
        sourceId,
        channel: input.channel,
        recipientHash,
      }),
    );
    if (existing) {
      return { inserted: false, record: this.toPlain(existing) };
    }
    const row = {
      tenantId,
      sourceDomain: input.sourceDomain,
      sourceId,
      recipientHash,
      recipientMasked: maskDeliveryRecipient(recipient),
      channel: input.channel,
      provider: input.provider,
      idempotencyKey,
      providerRequestKey: this.providerRequestKey(idempotencyKey),
      providerAcceptanceState: 'not_started',
      payload: input.payload && typeof input.payload === 'object' ? input.payload : {},
      payloadSummary: summarizeDeliveryPayload(input.payload),
      status: 'queued' as DeliveryJobStatus,
      attemptCount: 0,
      maxAttempts: this.isMobilePush(input) ? 1 : Math.max(1, input.maxAttempts ?? 5),
      retryAfter: now,
      expiresAt: deliveryExpiresAt(now),
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = await this.jobModel.create(row);
      return { inserted: true, record: this.toPlain(created) };
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) throw error;
      const duplicate = await this.exec(this.jobModel.findOne({ tenantId, idempotencyKey }));
      if (!duplicate) throw error;
      return { inserted: false, record: this.toPlain(duplicate) };
    }
  }

  private async claimDueJob(
    registration: RegisteredAdapter,
    now: Date,
  ): Promise<DeliveryJobRecord | undefined> {
    const trial = this.trialJobFilter(registration, now);
    if (trial === undefined) return undefined;
    const claimToken = `${this.workerId}:${randomUUID()}`;
    const claimed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          channel: registration.adapter.channel,
          provider: registration.adapter.provider,
          status: { $in: ['queued', 'retry_scheduled'] },
          retryAfter: { $lte: now },
          payload: { $exists: true },
          ...trial,
          ...(this.isMobilePush(registration.adapter) ? { attemptCount: 0, providerAcceptanceState: 'not_started', expiresAt: { $gt: now } } : {}),
        },
        {
          $set: {
            status: 'sending',
            claimToken,
            claimedAt: now,
            claimExpiresAt: new Date(now.getTime() + this.workerLeaseMs),
            providerAcceptanceState: 'pending',
            updatedAt: now,
          },
          $inc: { attemptCount: 1 },
        },
        { sort: { retryAfter: 1, createdAt: 1 }, new: true },
      ),
    );
    return claimed ? this.toPlain(claimed) : undefined;
  }

  private async sendClaimedJob(job: DeliveryJobRecord, registration: RegisteredAdapter, now: Date) {
    if (this.isMobilePush(job) && (!matchesMobilePushDispatchJob(job) || job.attemptCount !== 1 || job.providerAcceptanceState !== 'pending')) return;
    const tenantId = this.requireNonEmpty(job.tenantId, 'tenantId');
    const jobId = String(job._id);
    const claimToken = this.requireNonEmpty(job.claimToken, 'claimToken');
    const attemptNumber = Number(job.attemptCount ?? 1);
    const providerRequestKey =
      job.providerRequestKey ?? this.providerRequestKey(job.idempotencyKey);
    const attempt = {
      ...buildDeliveryAttemptRecord({
        job,
        attemptNumber,
        status: 'sending',
        expiresAt: deliveryExpiresAt(now),
        now,
      }),
      deliveryJobId: jobId,
      attemptNumber,
      providerAcceptanceState: 'pending',
      providerRequestKey,
      claimToken,
    };

    try {
      await this.attemptModel.create(attempt);
    } catch (error) {
      await this.releaseClaimBeforeSend(job, now);
      throw error;
    }

    let providerMessageId: string | undefined;
    try {
      const result = this.isMobilePush(job)
        ? await registration.adapter.sendWithJob!(job.payload ?? {}, job)
        : registration.supportsProviderIdempotency && registration.adapter.sendWithIdempotencyKey
          ? await registration.adapter.sendWithIdempotencyKey(job.payload ?? {}, providerRequestKey)
          : await registration.adapter.send(job.payload ?? {});
      providerMessageId = result.providerMessageId;
    } catch (error) {
      await this.recordProviderFailure(job, attemptNumber, claimToken, error, now);
      return;
    }

    try {
      await this.exec(
        this.attemptModel.updateOne(
          { deliveryJobId: jobId, attemptNumber, claimToken },
          {
            $set: {
              status: 'sent',
              providerMessageId,
              lastProviderStatus: 'accepted',
              providerAcceptanceState: 'accepted',
              updatedAt: now,
            },
            $unset: { retryAfter: '', failureReason: '' },
          },
        ),
      );
      await this.exec(
        this.jobModel.updateOne(
          { _id: job._id, tenantId, claimToken, status: 'sending' },
          {
            $set: {
              providerMessageId,
              status: 'sent',
              acceptedAt: now,
              lastAttemptAt: now,
              lastProviderStatus: 'accepted',
              providerAcceptanceState: 'accepted',
              payloadSummary: summarizeDeliveryPayload(job.payload),
              updatedAt: now,
            },
            $unset: {
              failureReason: '',
              retryAfter: '',
              payload: '',
              claimToken: '',
              claimedAt: '',
              claimExpiresAt: '',
            },
          },
        ),
      );
    } catch (error) {
      this.logger.error(
        `Provider accepted delivery but acceptance persistence failed; job remains leased for indeterminate recovery: ${deliveryFailureReason(error)}`,
      );
    }
  }

  private async recordProviderFailure(
    job: DeliveryJobRecord,
    attemptNumber: number,
    claimToken: string,
    error: unknown,
    now: Date,
  ) {
    const failureReason = deliveryFailureReason(error);
    const indeterminate = this.isMobilePush(job) && error instanceof DeliveryProviderError && error.acceptanceIndeterminate;
    const lastProviderStatus = indeterminate ? 'indeterminate' : classifyDeliveryProviderStatus(error);
    const providerAcceptanceState = indeterminate ? 'indeterminate' : 'rejected';
    const retryable = !this.isMobilePush(job) && isRetryableDeliveryError(error);
    const maxAttempts = Number(job.maxAttempts ?? 5);
    const status: DeliveryJobStatus =
      retryable && attemptNumber < maxAttempts ? 'retry_scheduled' : 'retry_dead';
    const retryAfter =
      status === 'retry_scheduled' ? deliveryRetryAfter(attemptNumber, now) : undefined;
    const terminal = status === 'retry_dead';

    await this.exec(
      this.attemptModel.updateOne(
        { deliveryJobId: String(job._id), attemptNumber, claimToken },
        {
          $set: {
            status: 'failed',
            retryAfter,
            failureReason,
            lastProviderStatus,
            providerAcceptanceState,
            updatedAt: now,
          },
        },
      ),
    );
    await this.exec(
      this.jobModel.updateOne(
        {
          _id: job._id,
          tenantId: job.tenantId,
          claimToken,
          status: 'sending',
        },
        {
          $set: {
            status,
            failureReason,
            retryAfter,
            lastAttemptAt: now,
            lastProviderStatus,
            providerAcceptanceState,
            ...(terminal
              ? {
                  failedAt: now,
                  payloadSummary: summarizeDeliveryPayload(job.payload),
                }
              : {}),
            updatedAt: now,
          },
          $unset: {
            providerMessageId: '',
            claimToken: '',
            claimedAt: '',
            claimExpiresAt: '',
            ...(terminal ? { payload: '' } : {}),
          },
        },
      ),
    );
  }

  private async releaseClaimBeforeSend(job: DeliveryJobRecord, now: Date) {
    const trial = this.isMobilePush(job);
    await this.exec(
      this.jobModel.updateOne(
        { _id: job._id, claimToken: job.claimToken, status: 'sending' },
        {
          $set: {
            status: trial ? 'retry_dead' : 'retry_scheduled',
            ...(trial ? { failedAt: now, failureReason: 'Trial attempt reservation failed; automatic retry blocked' } : { retryAfter: deliveryRetryAfter(Number(job.attemptCount ?? 1), now) }),
            providerAcceptanceState: 'not_started',
            updatedAt: now,
          },
          ...(trial ? {} : { $inc: { attemptCount: -1 } }),
          $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
        },
      ),
    );
  }

  private async recoverStaleClaims(registration: RegisteredAdapter, now: Date) {
    const trial = this.trialJobFilter(registration, now);
    if (trial === undefined) return;
    for (let recovered = 0; recovered < this.workerBatchSize; recovered += 1) {
      const terminal = this.isMobilePush(registration.adapter) || !registration.supportsProviderIdempotency;
      const stale = await this.exec(
        this.jobModel.findOneAndUpdate(
          {
            channel: registration.adapter.channel,
            provider: registration.adapter.provider,
            status: 'sending',
            claimExpiresAt: { $lte: now },
            ...trial,
          },
          {
            $set: terminal
              ? {
                  status: 'retry_dead',
                  failedAt: now,
                  lastAttemptAt: now,
                  lastProviderStatus: 'indeterminate',
                  providerAcceptanceState: 'indeterminate',
                  failureReason: INDETERMINATE_FAILURE,
                  updatedAt: now,
                }
              : {
                  status: 'retry_scheduled',
                  retryAfter: now,
                  providerAcceptanceState: 'not_started',
                  failureReason: 'Worker lease expired; retrying with provider idempotency key',
                  updatedAt: now,
                },
            $unset: {
              claimToken: '',
              claimedAt: '',
              claimExpiresAt: '',
              ...(terminal ? { payload: '' } : {}),
            },
          },
          { sort: { claimExpiresAt: 1 }, new: false },
        ),
      );
      if (!stale) break;
      const record = this.toPlain(stale);
      await this.exec(
        this.attemptModel.updateOne(
          {
            deliveryJobId: String(record._id),
            attemptNumber: record.attemptCount,
            claimToken: record.claimToken,
            status: 'sending',
          },
          {
            $set: {
              status: 'failed',
              failureReason: terminal
                ? INDETERMINATE_FAILURE
                : 'Worker lease expired; safe provider-idempotent retry queued',
              lastProviderStatus: terminal ? 'indeterminate' : 'timeout',
              providerAcceptanceState: terminal ? 'indeterminate' : 'rejected',
              updatedAt: now,
            },
          },
        ),
      );
    }
  }

  private isMobilePush(value: { channel: DeliveryChannel; provider: DeliveryProvider }) {
    return value.channel === 'push' && value.provider === 'expo';
  }

  private matchesTrialInput(input: EnqueueDeliveryJobInput, now: Date) {
    const scope = this.lifecycle.trialPolicy;
    if (scope && !sameMobilePushTrialPolicy(scope, readMobilePushTrialPolicy(now))) return false;
    return this.mobilePushActive() && matchesMobilePushDispatchJob({
      ...input,
      recipientHash: hashDeliveryRecipient(input.recipient),
    }, now);
  }

  private trialJobFilter(registration: RegisteredAdapter, now: Date): Record<string, unknown> | undefined {
    if (!this.isMobilePush(registration.adapter)) return this.lifecycle.trialPolicy ? undefined : {};
    if (!this.mobilePushActive()) return undefined;
    const dispatch = readMobilePushDispatchScope(now);
    if (!dispatch || !registration.adapter.sendWithJob) return undefined;
    const scope = this.lifecycle.trialPolicy;
    if (scope && (dispatch.kind !== 'legacy' || !sameMobilePushTrialPolicy(scope, dispatch.policy))) return undefined;
    if (dispatch.kind === 'ordinary') return { sourceDomain: 'alerts', 'payload.dispatchScope': 'ordinary' };
    const policy = dispatch.policy;
    return {
      tenantId: policy.tenantId,
      sourceDomain: 'alerts',
      sourceId: policy.eventId,
      recipientHash: hashDeliveryRecipient(policy.registrationId),
      'payload.tenantId': policy.tenantId,
      'payload.eventId': policy.eventId,
      'payload.registrationId': policy.registrationId,
      'payload.cameraId': policy.cameraId,
      ...(dispatch.kind === 'legacy' ? { 'payload.notificationId': dispatch.policy.notificationId,
        'payload.dispatchScope': { $exists: false } } : { 'payload.dispatchScope': 'restricted-trial',
        'payload.principalId': policy.principalId, 'payload.sessionIdHash': policy.sessionIdHash }),
    };
  }

  private mobilePushActive() {
    return process.env.MOBILE_PUSH_ENABLED?.trim().toLowerCase() === 'true' &&
      process.env.MOBILE_PUSH_PROVIDER_MODE?.trim().toLowerCase() === 'expo';
  }

  private adapterKey(channel: DeliveryChannel, provider: DeliveryProvider) {
    return `${channel}:${provider}`;
  }

  private storageIdempotencyKey(input: {
    tenantId: string;
    sourceDomain: DeliverySourceDomain;
    sourceId: string;
    channel: DeliveryChannel;
    recipientHash: string;
  }) {
    return `sha256:${createHash('sha256')
      .update(
        [
          input.tenantId,
          input.sourceDomain,
          input.sourceId,
          input.channel,
          input.recipientHash,
        ].join(':'),
      )
      .digest('hex')}`;
  }

  private providerRequestKey(idempotencyKey: string) {
    return `veyviz-${createHash('sha256').update(idempotencyKey).digest('hex')}`;
  }

  private requireNonEmpty(value: string | undefined, field: string) {
    const normalized = value?.trim();
    if (!normalized) throw new BadRequestException(`${field} is required`);
    return normalized;
  }

  private positiveEnv(name: string, fallback: number) {
    const parsed = Number(process.env[name] ?? fallback);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
  }

  private isDuplicateKeyError(error: unknown) {
    return Boolean(
      error && typeof error === 'object' && (error as { code?: number }).code === 11000,
    );
  }

  private toPlain(record: unknown): DeliveryJobRecord {
    if (
      record &&
      typeof record === 'object' &&
      typeof (record as { toObject?: unknown }).toObject === 'function'
    ) {
      return (record as { toObject: () => DeliveryJobRecord }).toObject();
    }
    return record as DeliveryJobRecord;
  }

  private toDeliveryProof(record: DeliveryJobRecord) {
    return {
      id: String(record._id ?? ''),
      tenantId: record.tenantId,
      sourceDomain: record.sourceDomain,
      sourceId: record.sourceId,
      recipientHash: record.recipientHash,
      recipientMasked: record.recipientMasked,
      channel: record.channel,
      provider: record.provider,
      status: record.status,
      providerMessageId: record.providerMessageId,
      providerAcceptanceState: record.providerAcceptanceState,
      attemptCount: record.attemptCount,
      maxAttempts: record.maxAttempts,
      retryAfter: record.retryAfter,
      failureReason: record.failureReason
        ? sanitizeDeliveryProofText(record.failureReason)
        : undefined,
      lastAttemptAt: record.lastAttemptAt,
      acceptedAt: record.acceptedAt,
      failedAt: record.failedAt,
      lastProviderStatus: record.lastProviderStatus,
      payloadSummary: record.payloadSummary,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      expiresAt: record.expiresAt,
    };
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
