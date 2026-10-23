import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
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
  toCustomerDeliveryState,
  DELIVERY_JOB_STATUSES,
  DELIVERY_RESEND_STATUSES,
  DELIVERY_RETRY_MUTATION_STATUSES,
  type DeliveryChannel,
  type DeliveryJobStatus,
  type DeliveryMessagePayload,
  type DeliveryProvider,
  type DeliveryProviderAdapter,
  type DeliverySourceDomain,
} from '@veyviz/shared/dist/domain/delivery-outbox';
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
// Server-only, so it is not on the `@veyviz/shared` barrel: that barrel is bundled into the
// browser and re-exporting a module that reaches Node `crypto` drags the polyfill in with it.
import { hashDeliveryRecipient } from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import { DeliveryAttemptEntity } from '../models/delivery-attempt.model';
import { DeliveryJobEntity } from '../models/delivery-job.model';
import {
  ReportDeliveryEventEntity,
  type PendingReportDeliveryEvent,
  type ReportDeliveryEventType,
  type ReportDeliveryOutcome,
} from '../models/report-delivery-event.model';

export type EnqueueDeliveryJobInput = {
  tenantId: string;
  sourceDomain: DeliverySourceDomain;
  sourceId: string;
  recipient: string;
  recipientLabel?: string;
  channel: DeliveryChannel;
  provider: DeliveryProvider;
  idempotencyKey: string;
  correlationId?: string;
  requester?: string;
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

export type AuthenticatedProviderDeliveryCallbackInput = {
  tenantId: string;
  providerMessageId: string;
  state: 'delivered' | 'read';
  occurredAt: Date;
  callbackKeyId: string;
};

export type ResendDeliveryJobInput = {
  tenantId: string;
  deliveryJobId: string;
};

type DeliveryJobRecord = DeliveryJobEntity & { _id?: unknown };
type ReportDeliveryEventRecord = ReportDeliveryEventEntity & { _id?: unknown };

export type ClaimedReportDeliveryFact = {
  claimId: string;
  claimToken: string;
  tenantId: string;
  eventId: string;
  eventType: ReportDeliveryEventType;
  deliveryJobId: string;
  requesterHash?: string;
  occurredAt: Date;
};

type DurableAdapter = DeliveryProviderAdapter<Record<string, unknown>> & {
  send: (payload: Record<string, unknown>, context?: ReportDeliveryDispatchContext) =>
    ReturnType<DeliveryProviderAdapter['send']>;
  supportsProviderIdempotency?: boolean;
  sendWithIdempotencyKey?: (
    payload: Record<string, unknown>,
    providerRequestKey: string,
  ) => Promise<{ providerMessageId?: string }>;
};

export type ReportDeliveryDispatchContext = {
  tenantId: string; sourceDomain: DeliverySourceDomain; sourceId: string; recipientHash: string;
};

type RegisteredAdapter = {
  adapter: DurableAdapter;
  supportsProviderIdempotency: boolean;
};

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
    @InjectModel(ReportDeliveryEventEntity.name)
    private readonly eventModel: Model<ReportDeliveryEventEntity>,
  ) {}

  onModuleInit() {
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

  async claimLifecycleFacts(limit = 25, now = new Date()): Promise<ClaimedReportDeliveryFact[]> {
    const boundedLimit = Math.max(1, Math.min(Math.floor(limit), 100));
    const leaseMs = this.positiveEnv('REPORT_DELIVERY_EVENT_CLAIM_LEASE_MS', 60_000);
    await this.exec(
      this.eventModel.updateMany(
        {
          status: 'claimed',
          claimExpiresAt: { $lte: now },
        },
        {
          $set: {
            status: 'pending',
            nextAttemptAt: now,
            lastError: 'mobile notification claim lease expired',
          },
          $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
        },
      ),
    );

    const claimed: ClaimedReportDeliveryFact[] = [];
    for (let index = 0; index < boundedLimit; index += 1) {
      const claimToken = randomUUID();
      const row = await this.exec<ReportDeliveryEventRecord | null>(
        this.eventModel.findOneAndUpdate(
          {
            $or: [{ status: 'pending' }, { status: { $exists: false } }],
            $and: [
              {
                $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
              },
            ],
          },
          {
            $set: {
              status: 'claimed',
              claimToken,
              claimedAt: now,
              claimExpiresAt: new Date(now.getTime() + leaseMs),
            },
            $inc: { attemptCount: 1 },
          },
          { new: true, sort: { nextAttemptAt: 1, occurredAt: 1 }, lean: true },
        ),
      );
      if (!row) break;
      const record = row;
      claimed.push({
        claimId: String(record._id),
        claimToken,
        tenantId: record.tenantId,
        eventId: record.eventId,
        eventType: record.eventType,
        deliveryJobId: record.deliveryJobId,
        requesterHash: record.requesterHash,
        occurredAt: record.occurredAt,
      });
    }
    return claimed;
  }

  async acknowledgeLifecycleFact(input: { tenantId: string; claimId: string; claimToken: string }) {
    return this.exec(
      this.eventModel.updateOne(
        {
          _id: this.requireNonEmpty(input.claimId, 'claimId'),
          tenantId: this.requireNonEmpty(input.tenantId, 'tenantId'),
          status: 'claimed',
          claimToken: this.requireNonEmpty(input.claimToken, 'claimToken'),
        },
        {
          $set: { status: 'published', publishedAt: new Date() },
          $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '', lastError: '' },
        },
      ),
    );
  }

  async failLifecycleFact(input: {
    tenantId: string;
    claimId: string;
    claimToken: string;
    reason: string;
    now?: Date;
  }) {
    const now = input.now ?? new Date();
    const row = await this.exec<ReportDeliveryEventRecord | null>(
      this.eventModel.findOne({
        _id: this.requireNonEmpty(input.claimId, 'claimId'),
        tenantId: this.requireNonEmpty(input.tenantId, 'tenantId'),
        status: 'claimed',
        claimToken: this.requireNonEmpty(input.claimToken, 'claimToken'),
      }),
    );
    if (!row) return { failed: false };
    const record = row;
    const terminal = Number(record.attemptCount ?? 1) >= Number(record.maxAttempts ?? 8);
    const result = await this.exec<{ modifiedCount?: number }>(
      this.eventModel.updateOne(
        {
          _id: record._id,
          tenantId: record.tenantId,
          status: 'claimed',
          claimToken: input.claimToken,
        },
        {
          $set: terminal
            ? { status: 'failed', lastError: sanitizeDeliveryProofText(input.reason) }
            : {
                status: 'pending',
                nextAttemptAt: new Date(now.getTime() + 5_000),
                lastError: sanitizeDeliveryProofText(input.reason),
              },
          $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
        },
      ) as never,
    );
    return {
      failed: Number((result as { modifiedCount?: number }).modifiedCount ?? 0) === 1,
      terminal,
    };
  }

  async resendForTenant(
    input: ResendDeliveryJobInput,
    adapter: DeliveryProviderAdapter,
    now = new Date(),
  ) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const deliveryJobId = this.requireNonEmpty(input.deliveryJobId, 'deliveryJobId');
    this.registerAdapter(adapter);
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

  async recordAuthenticatedProviderCallback(input: AuthenticatedProviderDeliveryCallbackInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const providerMessageId = this.requireNonEmpty(input.providerMessageId, 'providerMessageId');
    const callbackKeyId = this.requireNonEmpty(input.callbackKeyId, 'callbackKeyId');
    if (!(input.occurredAt instanceof Date) || !Number.isFinite(input.occurredAt.getTime())) {
      throw new BadRequestException('occurredAt must be a valid timestamp');
    }
    const set: Record<string, unknown> = {
      deliveryState: input.state,
      providerCallbackState: input.state,
      providerCallbackAuthenticated: true,
      providerCallbackKeyId: callbackKeyId,
      lastProviderStatus: input.state,
      updatedAt: input.occurredAt,
    };
    set.pendingLifecycleEvent = this.lifecycleEvent(input.state, 0, input.occurredAt, {
      providerAcceptanceState: 'accepted',
      semantics:
        input.state === 'read'
          ? 'Recipient read confirmed by an authenticated provider callback'
          : 'Recipient delivery confirmed by an authenticated provider callback',
    });
    if (input.state === 'delivered') set.providerDeliveredAt = input.occurredAt;
    if (input.state === 'read') {
      set.providerReadAt = input.occurredAt;
      set.providerDeliveredAt = input.occurredAt;
    }
    const freshnessFilter =
      input.state === 'read'
        ? {
            $and: [
              {
                $or: [
                  { providerReadAt: { $exists: false } },
                  { providerReadAt: { $lt: input.occurredAt } },
                ],
              },
              {
                $or: [
                  { providerDeliveredAt: { $exists: false } },
                  { providerDeliveredAt: { $lte: input.occurredAt } },
                ],
              },
            ],
          }
        : {
            $or: [
              { providerDeliveredAt: { $exists: false } },
              { providerDeliveredAt: { $lt: input.occurredAt } },
            ],
          };
    const updated = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          tenantId,
          providerMessageId,
          dryRun: { $ne: true },
          status: 'sent',
          ...(input.state === 'delivered' ? { providerCallbackState: { $ne: 'read' } } : {}),
          ...freshnessFilter,
        },
        { $set: set },
        { new: true },
      ),
    );
    if (!updated) {
      const currentCallback = await this.exec(
        this.jobModel.findOne({
          tenantId,
          providerMessageId,
          dryRun: { $ne: true },
          status: 'sent',
          providerCallbackAuthenticated: true,
        }),
      );
      if (currentCallback) {
        return this.toDeliveryProof(this.toPlain(currentCallback));
      }
      throw new NotFoundException('delivery job not found for tenant and provider message');
    }
    return this.toDeliveryProof(this.toPlain(updated));
  }

  async processDueJobs(now = new Date()) {
    if (this.draining) return { processed: 0 };
    this.draining = true;
    let processed = 0;
    try {
      await this.flushPendingLifecycleEvents();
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
      this.jobModel.countDocuments({ providerAcceptanceState: 'indeterminate' }),
    );
    return {
      statusCounts: Object.fromEntries(counts) as Record<DeliveryJobStatus, number>,
      due,
      indeterminate,
    };
  }

  private requestDrain() {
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
      recipientResolvedAt: now,
      recipientLabel:
        sanitizeDeliveryProofText(input.recipientLabel).slice(0, 120) ||
        (input.channel === 'whatsapp' ? 'WhatsApp recipient' : 'Email recipient'),
      correlationId: this.safeCorrelationId(input.correlationId ?? sourceId),
      ...(input.requester ? this.safeRequester(input.requester) : {}),
      channel: input.channel,
      provider: input.provider,
      idempotencyKey,
      providerRequestKey: this.providerRequestKey(idempotencyKey),
      providerAcceptanceState: 'not_started',
      dryRun: false,
      payload: input.payload && typeof input.payload === 'object' ? input.payload : {},
      payloadSummary: summarizeDeliveryPayload(input.payload),
      status: 'queued' as DeliveryJobStatus,
      attemptCount: 0,
      maxAttempts: Math.max(1, input.maxAttempts ?? 5),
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
    const claimToken = `${this.workerId}:${randomUUID()}`;
    const claimed = await this.exec(
      this.jobModel.findOneAndUpdate(
        {
          channel: registration.adapter.channel,
          provider: registration.adapter.provider,
          status: { $in: ['queued', 'retry_scheduled'] },
          retryAfter: { $lte: now },
          payload: { $exists: true },
          pendingLifecycleEvent: { $exists: false },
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
      const result =
        registration.supportsProviderIdempotency && registration.adapter.sendWithIdempotencyKey
          ? await registration.adapter.sendWithIdempotencyKey(job.payload ?? {}, providerRequestKey)
          : await registration.adapter.send(job.payload ?? {}, {
              tenantId: job.tenantId, sourceDomain: job.sourceDomain,
              sourceId: job.sourceId, recipientHash: job.recipientHash,
            });
      const ownerResult = result as typeof result & {
        submission?: 'provider_accepted' | 'simulated';
      };
      if (ownerResult.submission === 'simulated') {
        await this.recordSimulatedDelivery(job, attemptNumber, claimToken, now);
        return;
      }
      providerMessageId = result.providerMessageId;
    } catch (error) {
      await this.recordProviderFailure(job, attemptNumber, claimToken, error, now);
      return;
    }

    const acceptedEvent = this.lifecycleEvent('accepted', attemptNumber, now, {
      providerAcceptanceState: 'accepted',
      semantics:
        'Provider accepted the message for processing; recipient delivery is not confirmed',
    });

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
              deliveryState: 'accepted',
              dryRun: false,
              updatedAt: now,
            },
            $unset: { retryAfter: '', failureReason: '' },
          },
        ),
      );
      const persisted = (await this.exec(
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
              deliveryState: 'accepted',
              payloadSummary: summarizeDeliveryPayload(job.payload),
              pendingLifecycleEvent: acceptedEvent,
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
      )) as { modifiedCount?: number };
      if (Number(persisted.modifiedCount ?? 0) === 1) {
        await this.tryFlushLifecycleEvent(String(job._id));
      }
    } catch (error) {
      this.logger.error(
        `Provider accepted delivery but acceptance persistence failed; job remains leased for indeterminate recovery: ${deliveryFailureReason(error)}`,
      );
    }
  }

  private async recordSimulatedDelivery(
    job: DeliveryJobRecord,
    attemptNumber: number,
    claimToken: string,
    now: Date,
  ) {
    await this.exec(
      this.attemptModel.updateOne(
        { deliveryJobId: String(job._id), attemptNumber, claimToken },
        { $set: { status: 'sent', providerAcceptanceState: 'not_started', updatedAt: now } },
      ),
    );
    await this.exec(
      this.jobModel.updateOne(
        { _id: job._id, tenantId: job.tenantId, claimToken, status: 'sending' },
        {
          $set: {
            status: 'sent',
            deliveryState: 'test_mode',
            dryRun: true,
            providerAcceptanceState: 'not_started',
            lastAttemptAt: now,
            payloadSummary: summarizeDeliveryPayload(job.payload),
            updatedAt: now,
          },
          $unset: {
            providerMessageId: '',
            acceptedAt: '',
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
  }
  private async recordProviderFailure(
    job: DeliveryJobRecord,
    attemptNumber: number,
    claimToken: string,
    error: unknown,
    now: Date,
  ) {
    const failureReason = deliveryFailureReason(error);
    const lastProviderStatus = classifyDeliveryProviderStatus(error);
    const retryable = isRetryableDeliveryError(error);
    const maxAttempts = Number(job.maxAttempts ?? 5);
    const status: DeliveryJobStatus =
      retryable && attemptNumber < maxAttempts ? 'retry_scheduled' : 'retry_dead';
    const retryAfter =
      status === 'retry_scheduled' ? deliveryRetryAfter(attemptNumber, now) : undefined;
    const terminal = status === 'retry_dead';
    const outcome: ReportDeliveryOutcome = terminal ? 'failed' : 'retrying';
    const lifecycleEvent = this.lifecycleEvent(outcome, attemptNumber, now, {
      providerAcceptanceState: 'rejected',
      semantics: terminal
        ? 'Provider submission failed and no further automatic retry is scheduled'
        : 'Provider submission was rejected or failed; a bounded retry is scheduled',
      retryAfter,
      failureReason,
    });

    await this.exec(
      this.attemptModel.updateOne(
        { deliveryJobId: String(job._id), attemptNumber, claimToken },
        {
          $set: {
            status: 'failed',
            retryAfter,
            failureReason,
            lastProviderStatus,
            providerAcceptanceState: 'rejected',
            updatedAt: now,
          },
        },
      ),
    );
    const persisted = (await this.exec(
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
            providerAcceptanceState: 'rejected',
            ...(terminal
              ? {
                  failedAt: now,
                  payloadSummary: summarizeDeliveryPayload(job.payload),
                }
              : {}),
            pendingLifecycleEvent: lifecycleEvent,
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
    )) as { modifiedCount?: number };
    if (Number(persisted.modifiedCount ?? 0) === 1) {
      await this.tryFlushLifecycleEvent(String(job._id));
    }
  }

  private async releaseClaimBeforeSend(job: DeliveryJobRecord, now: Date) {
    await this.exec(
      this.jobModel.updateOne(
        { _id: job._id, claimToken: job.claimToken, status: 'sending' },
        {
          $set: {
            status: 'retry_scheduled',
            retryAfter: deliveryRetryAfter(Number(job.attemptCount ?? 1), now),
            providerAcceptanceState: 'not_started',
            updatedAt: now,
          },
          $inc: { attemptCount: -1 },
          $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
        },
      ),
    );
  }

  private async recoverStaleClaims(registration: RegisteredAdapter, now: Date) {
    for (let recovered = 0; recovered < this.workerBatchSize; recovered += 1) {
      const terminal = !registration.supportsProviderIdempotency;
      const staleLifecycleEvent = this.lifecycleEvent(terminal ? 'failed' : 'retrying', 0, now, {
        providerAcceptanceState: terminal ? 'indeterminate' : 'rejected',
        semantics: terminal
          ? 'Provider acceptance is indeterminate; no automatic retry is allowed'
          : 'Worker lease expired; a provider-idempotent retry is scheduled',
        ...(terminal ? { failureReason: INDETERMINATE_FAILURE } : { retryAfter: now }),
      });
      const stale = await this.exec(
        this.jobModel.findOneAndUpdate(
          {
            channel: registration.adapter.channel,
            provider: registration.adapter.provider,
            status: 'sending',
            claimExpiresAt: { $lte: now },
            pendingLifecycleEvent: { $exists: false },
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
                  pendingLifecycleEvent: staleLifecycleEvent,
                  updatedAt: now,
                }
              : {
                  status: 'retry_scheduled',
                  retryAfter: now,
                  providerAcceptanceState: 'not_started',
                  failureReason: 'Worker lease expired; retrying with provider idempotency key',
                  pendingLifecycleEvent: staleLifecycleEvent,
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
      await this.tryFlushLifecycleEvent(String(record._id));
    }
  }

  private lifecycleEvent(
    outcome: ReportDeliveryOutcome,
    attemptNumber: number,
    occurredAt: Date,
    details: Omit<
      PendingReportDeliveryEvent,
      'eventId' | 'eventType' | 'outcome' | 'occurredAt' | 'attemptNumber'
    >,
  ): PendingReportDeliveryEvent {
    const eventType =
      outcome === 'accepted'
        ? 'reports.delivery.accepted.v1'
        : outcome === 'retrying'
          ? 'reports.delivery.retrying.v1'
          : outcome === 'delivered'
            ? 'reports.delivery.delivered.v1'
            : outcome === 'read'
              ? 'reports.delivery.read.v1'
              : 'reports.delivery.failed.v1';
    return {
      eventId: randomUUID(),
      eventType,
      outcome,
      occurredAt,
      attemptNumber,
      ...details,
      ...(details.failureReason
        ? { failureReason: sanitizeDeliveryProofText(details.failureReason) }
        : {}),
    };
  }

  private async flushPendingLifecycleEvents() {
    const pending = await this.exec(
      this.jobModel.find({ pendingLifecycleEvent: { $exists: true } }),
    );
    if (!Array.isArray(pending)) return;
    for (const record of pending.slice(0, this.workerBatchSize)) {
      await this.flushLifecycleEvent(String(this.toPlain(record)._id));
    }
  }

  private async tryFlushLifecycleEvent(deliveryJobId: string) {
    try {
      await this.flushLifecycleEvent(deliveryJobId);
    } catch (error) {
      this.logger.warn(
        `Delivery lifecycle event remains durably pending for retry: ${deliveryFailureReason(error)}`,
      );
    }
  }

  private async flushLifecycleEvent(deliveryJobId: string) {
    const record = await this.exec(
      this.jobModel.findOne({
        _id: deliveryJobId,
        pendingLifecycleEvent: { $exists: true },
      }),
    );
    if (!record) return;
    const job = this.toPlain(record);
    const pending = job.pendingLifecycleEvent;
    if (!pending) return;
    const idempotencyKey = `sha256:${createHash('sha256')
      .update(`${job.tenantId}:${pending.eventId}`)
      .digest('hex')}`;
    const row = {
      eventId: pending.eventId,
      eventType: pending.eventType,
      outcome: pending.outcome,
      tenantId: job.tenantId,
      deliveryJobId: String(job._id),
      sourceDomain: job.sourceDomain,
      sourceId: job.sourceId,
      correlationId: this.safeCorrelationId(job.correlationId ?? job.sourceId),
      requesterHash: job.requesterHash,
      requesterMasked: job.requesterMasked,
      recipientMasked: job.recipientMasked,
      channel: job.channel,
      provider: job.provider,
      attemptNumber:
        pending.attemptNumber > 0
          ? pending.attemptNumber
          : Math.max(1, Number(job.attemptCount ?? 1)),
      providerAcceptanceState: pending.providerAcceptanceState,
      semantics: pending.semantics,
      retryAfter: pending.retryAfter,
      failureReason: pending.failureReason
        ? sanitizeDeliveryProofText(pending.failureReason)
        : undefined,
      idempotencyKey,
      occurredAt: pending.occurredAt,
      expiresAt: deliveryExpiresAt(pending.occurredAt),
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 8,
      nextAttemptAt: pending.occurredAt,
    };

    try {
      await this.eventModel.create(row);
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) throw error;
    }
    await this.exec(
      this.jobModel.updateOne(
        {
          _id: job._id,
          tenantId: job.tenantId,
          'pendingLifecycleEvent.eventId': pending.eventId,
        },
        { $unset: { pendingLifecycleEvent: '' } },
      ),
    );
  }

  private safeCorrelationId(value: string) {
    const safe = sanitizeDeliveryProofText(value).trim().slice(0, 180);
    return safe || 'reports-delivery';
  }

  private safeRequester(value: string) {
    const normalized = value.trim();
    const requesterHash = hashDeliveryRecipient(normalized);
    const requesterSafe = sanitizeDeliveryProofText(normalized).slice(0, 160);
    const requesterMasked = normalized.includes('@')
      ? maskDeliveryRecipient(normalized)
      : requesterSafe
        ? `${requesterSafe.slice(0, 1)}***${requesterSafe.slice(-1)}`
        : undefined;
    return {
      requesterHash,
      ...(requesterMasked ? { requesterMasked } : {}),
    };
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
      deliveryId: String(record._id ?? ''),
      tenantId: record.tenantId,
      sourceDomain: record.sourceDomain,
      sourceId: record.sourceId,
      recipientHash: record.recipientHash,
      recipientMasked: record.recipientMasked,
      recipient: {
        recipientId: record.recipientHash,
        channel: record.channel,
        label:
          record.recipientLabel ||
          (record.channel === 'whatsapp' ? 'WhatsApp recipient' : 'Email recipient'),
        maskedDestination: record.recipientMasked,
        resolvedAt: (record.recipientResolvedAt ?? record.createdAt)?.toISOString?.(),
      },
      channel: record.channel,
      correlationId: record.correlationId,
      requesterHash: record.requesterHash,
      requesterMasked: record.requesterMasked,
      provider: record.provider,
      status: record.status,
      providerMessageId: record.providerMessageId,
      providerAcceptanceState: record.providerAcceptanceState,
      contractVersion: 'delivery.v2',
      state: toCustomerDeliveryState(record),
      dryRun: Boolean(record.dryRun),
      submittedAt: record.acceptedAt,
      deliveredAt: record.providerDeliveredAt,
      readAt: record.providerReadAt,
      callbackEvidence: record.providerCallbackAuthenticated
        ? {
            state: record.providerCallbackState,
            eventId: `provider-callback:${record.providerMessageId}:${record.providerCallbackState}`,
            tenantId: record.tenantId,
            deliveryId: String(record._id ?? ''),
            occurredAt: (record.providerReadAt ?? record.providerDeliveredAt)?.toISOString?.(),
            dryRun: false,
            providerMessageId: record.providerMessageId,
            authenticatedCallback: true,
            callbackKeyId: record.providerCallbackKeyId,
          }
        : undefined,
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
      deliverySemantics:
        record.status === 'sent'
          ? 'Provider accepted the message for processing; recipient delivery is not confirmed'
          : record.status === 'retry_scheduled'
            ? 'Provider submission failed; a bounded retry is scheduled'
            : record.status === 'retry_dead' || record.status === 'failed'
              ? 'Provider submission failed and no further automatic retry is scheduled'
              : 'Queued for provider submission; recipient delivery is not confirmed',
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
