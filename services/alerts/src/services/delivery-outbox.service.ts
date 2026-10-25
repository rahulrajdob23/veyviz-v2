import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  buildDeliveryAttemptRecord,
  classifyDeliveryProviderStatus,
  deliveryExpiresAt,
  deliveryFailureReason,
  deliveryRetryAfter,
  DeliveryProviderError,
  isRetryableDeliveryError,
  maskDeliveryRecipient,
  sanitizeDeliveryProofText,
  summarizeDeliveryPayload,
  toCustomerDeliveryState,
  type CustomerDeliveryState,
  DELIVERY_JOB_STATUSES,
  DELIVERY_RESEND_STATUSES,
  DELIVERY_RETRY_MUTATION_STATUSES,
  type DeliveryChannel,
  type DeliveryJobStatus,
  type DeliveryMessagePayload,
  type DeliveryProvider,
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
import type { MetaDeliveryStatus } from './meta-delivery-callback';
import { DeliveryJobEntity } from '../models/delivery-job.model';
import {
  type AlertDeliveryProvider,
  type AlertDeliveryProviderAdapter,
} from '../models/delivery-provider';

export type EnqueueDeliveryJobInput = {
  tenantId: string;
  sourceDomain: DeliverySourceDomain;
  sourceId: string;
  recipient: string;
  recipientLabel?: string;
  channel: DeliveryChannel;
  provider: AlertDeliveryProvider;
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
  sourceIds?: string[];
  deliveryJobId?: string;
  status?: DeliveryJobStatus;
  channel?: DeliveryChannel;
  provider?: AlertDeliveryProvider;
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

type DurableAdapter = AlertDeliveryProviderAdapter<Record<string, unknown>> & {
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
  ) {}

  onModuleInit() {
    // Retry/recovery cadence only: enqueueAndSend and registerAdapter drain directly, so
    // backing this timer off when the outbox is empty does not delay any send.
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
      this.logger.error(
        `Delivery worker drain failed: ${deliveryFailureReason(error)}`,
      );
      return false;
    }
  }

  registerAdapter<TPayload extends Record<string, unknown>>(
    adapter: AlertDeliveryProviderAdapter<TPayload>,
    options: {
      supportsProviderIdempotency?: boolean;
    } = {},
  ) {
    const durable = adapter as DurableAdapter;
    const supportsProviderIdempotency = Boolean(
      (options.supportsProviderIdempotency ?? durable.supportsProviderIdempotency) &&
      typeof durable.sendWithIdempotencyKey === 'function',
    );
    this.adapters.set(this.adapterKey(adapter.channel, adapter.provider), {
      adapter: durable,
      supportsProviderIdempotency,
    });
    this.requestDrain();
  }

  async enqueueAndSend(
    input: EnqueueDeliveryJobInput,
    adapter: AlertDeliveryProviderAdapter,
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
          providerCallbackAt: '',
          providerCallbackState: '',
          providerCallbackAuthenticated: '',
          providerCallbackKeyId: '',
          providerDeliveredAt: '',
          providerReadAt: '',
          deliveryState: '',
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
    if (input.sourceIds !== undefined) {
      if (!Array.isArray(input.sourceIds) || input.sourceIds.length > 500 ||
          input.sourceId !== undefined || input.sourceDomain !== 'alerts' ||
          input.sourceIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(id))) {
        throw new BadRequestException('Invalid delivery source IDs');
      }
      if (input.sourceIds.length === 0) return [];
    }
    const query: Record<string, unknown> = { tenantId };
    if (input.deliveryJobId?.trim()) query._id = input.deliveryJobId.trim();
    if (input.sourceDomain) query.sourceDomain = input.sourceDomain;
    if (input.sourceId?.trim()) query.sourceId = input.sourceId.trim();
    if (input.sourceIds) query.sourceId = { $in: [...new Set(input.sourceIds)] };
    if (input.status) query.status = input.status;
    if (input.channel) query.channel = input.channel;
    if (input.provider) query.provider = input.provider;
    const records = await this.exec(this.jobModel.find(query));
    return Array.isArray(records)
      ? records.map((record) => this.toDeliveryProof(this.toPlain(record)))
      : [];
  }

  async summarizeForSources(input: {
    tenantId: string;
    sourceDomain: DeliverySourceDomain;
    sourceIds: string[];
  }) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const sourceIds = [
      ...new Set(
        input.sourceIds.map((sourceId) => sourceId.trim()).filter(Boolean),
      ),
    ];
    const byChannel = {
      email: this.emptyDeliveryStateCounts(),
      whatsapp: this.emptyDeliveryStateCounts(),
    };
    const counts = this.emptyDeliveryStateCounts();
    let deliveryJobs = 0;
    for (let start = 0; start < sourceIds.length; start += 500) {
      const query = this.jobModel
        .find({
          tenantId,
          sourceDomain: input.sourceDomain,
          sourceId: { $in: sourceIds.slice(start, start + 500) },
        })
        .select({
          channel: 1,
          status: 1,
          deliveryState: 1,
          dryRun: 1,
          providerMessageId: 1,
          providerAcceptanceState: 1,
          providerDeliveredAt: 1,
          providerReadAt: 1,
          providerCallbackAuthenticated: 1,
          providerCallbackState: 1,
        })
        .lean();
      const records = await query.exec();
      for (const raw of records) {
        const record = this.toPlain(raw);
        const state = toCustomerDeliveryState(record);
        counts[state]++;
        deliveryJobs++;
        if (record.channel === 'email' || record.channel === 'whatsapp') {
          byChannel[record.channel][state]++;
        }
      }
    }
    return { deliveryJobs, counts, byChannel };
  }

  async resendForTenant(
    input: ResendDeliveryJobInput,
    adapter: AlertDeliveryProviderAdapter,
    now = new Date(),
  ) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const deliveryJobId = this.requireNonEmpty(
      input.deliveryJobId,
      'deliveryJobId',
    );
    this.registerAdapter(adapter);
    const record = await this.exec(
      this.jobModel.findOne({
        _id: deliveryJobId,
        tenantId,
        status: { $in: [...DELIVERY_RESEND_STATUSES] },
        providerAcceptanceState: { $ne: 'indeterminate' },
        payload: { $exists: true },
      }),
    );
    if (!record) {
      throw new NotFoundException(
        'delivery job not found for tenant or retry payload expired',
      );
    }
    const snapshot = this.toPlain(record) as unknown as Record<string, unknown>;
    const callbackFields = [
      'providerCallbackAt',
      'providerCallbackState',
      'providerCallbackAuthenticated',
      'providerCallbackKeyId',
    ] as const;
    const retryFilter: Record<string, unknown> = {
      _id: deliveryJobId,
      tenantId,
      status: snapshot.status,
      providerAcceptanceState: { $ne: 'indeterminate' },
      updatedAt: snapshot.updatedAt,
      payload: { $exists: true },
    };
    for (const field of callbackFields) {
      retryFilter[field] =
        snapshot[field] === undefined ? { $exists: false } : snapshot[field];
    }
    const updated = (await this.exec(
      this.jobModel.updateOne(retryFilter, {
        $set: {
          status: 'queued',
          retryAfter: now,
          providerAcceptanceState: 'not_started',
          updatedAt: now,
        },
        $unset: {
          failureReason: '',
          providerMessageId: '',
          providerCallbackAt: '',
          providerCallbackState: '',
          providerCallbackAuthenticated: '',
          providerCallbackKeyId: '',
          providerDeliveredAt: '',
          providerReadAt: '',
          deliveryState: '',
          failedAt: '',
          claimToken: '',
          claimedAt: '',
          claimExpiresAt: '',
        },
      }),
    )) as { matchedCount?: number } | null;
    if (updated?.matchedCount !== 1) {
      throw new ConflictException(
        'delivery state changed; refresh before retrying',
      );
    }
    this.requestDrain();
    const result = { ...snapshot };
    for (const field of [
      'failureReason',
      'providerMessageId',
      'providerCallbackAt',
      'providerCallbackState',
      'providerCallbackAuthenticated',
      'providerCallbackKeyId',
      'providerDeliveredAt',
      'providerReadAt',
      'deliveryState',
      'failedAt',
      'claimToken',
      'claimedAt',
      'claimExpiresAt',
    ]) {
      delete result[field];
    }
    return {
      ...result,
      status: 'queued' as DeliveryJobStatus,
      retryAfter: now,
      providerAcceptanceState: 'not_started',
      updatedAt: now,
    };
  }

  async recordAuthenticatedProviderCallback(
    input: AuthenticatedProviderDeliveryCallbackInput,
  ) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const providerMessageId = this.requireNonEmpty(
      input.providerMessageId,
      'providerMessageId',
    );
    const callbackKeyId = this.requireNonEmpty(
      input.callbackKeyId,
      'callbackKeyId',
    );
    if (
      !(input.occurredAt instanceof Date) ||
      !Number.isFinite(input.occurredAt.getTime())
    ) {
      throw new BadRequestException('occurredAt must be a valid timestamp');
    }
    const set: Record<string, unknown> = {
      deliveryState: input.state,
      providerCallbackState: input.state,
      providerCallbackAt: input.occurredAt,
      providerCallbackAuthenticated: true,
      providerCallbackKeyId: callbackKeyId,
      lastProviderStatus: input.state,
      updatedAt: input.occurredAt,
    };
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
          ...(input.state === 'delivered'
            ? { providerCallbackState: { $ne: 'read' } }
            : {}),
          $and: [
            freshnessFilter,
            {
              $or: [
                { providerCallbackAt: { $exists: false } },
                { providerCallbackAt: { $lte: input.occurredAt } },
              ],
            },
          ],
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
      throw new NotFoundException(
        'delivery job not found for tenant and provider message',
      );
    }
    return this.toDeliveryProof(this.toPlain(updated));
  }

  async recordMetaProviderCallbacks(inputs: MetaDeliveryStatus[]) {
    if (inputs.length < 2) {
      for (const input of inputs) await this.recordMetaProviderCallback(input);
      return;
    }
    let session: ClientSession | undefined;
    try {
      session = await this.jobModel.db.startSession();
      await session.withTransaction(async () => {
        for (const input of inputs)
          await this.recordMetaProviderCallback(input, session);
      });
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException(
        'Meta delivery callback transaction is unavailable; retry callback',
      );
    } finally {
      await session?.endSession();
    }
  }

  async recordMetaProviderCallback(input: MetaDeliveryStatus, session?: ClientSession) {
    const rank = { accepted: 0, failed: 1, delivered: 2, read: 3 };
    const lookup = {
      provider: 'meta',
      channel: 'whatsapp',
      providerMessageId: input.providerMessageId,
      recipientHash: hashDeliveryRecipient(input.recipientId),
      dryRun: { $ne: true },
    };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const query = this.jobModel.find(lookup);
      if (session) query.session(session);
      const rows = await this.exec(query);
      // A callback can race the sender's acceptance write. A 503 makes Meta retry;
      // acknowledging an unmatched status would silently lose recipient delivery proof.
      // ponytail: relies on Meta's retry retention; add a durable callback inbox for longer outages.
      if (!Array.isArray(rows) || rows.length !== 1)
        throw new ServiceUnavailableException(
          'Meta delivery association is not ready',
        );
      const job = this.toPlain(rows[0]);
      const previousState = job.providerCallbackState;
      const previousAt =
        job.providerCallbackAt ?? job.providerReadAt ?? job.providerDeliveredAt;
      if (
        previousAt &&
        (input.occurredAt < previousAt ||
          (input.occurredAt.getTime() === previousAt.getTime() &&
            rank[input.state] <= rank[previousState ?? 'accepted']))
      )
        return { applied: false };
      if (previousState && rank[input.state] < rank[previousState])
        return { applied: false };
      if (!['sent', 'failed'].includes(job.status))
        throw new ServiceUnavailableException(
          'Meta delivery acceptance is not ready',
        );
      const set: Record<string, unknown> = {
        providerCallbackAuthenticated: true,
        providerCallbackKeyId: 'meta-app-secret',
        providerCallbackAt: input.occurredAt,
        providerCallbackState: input.state,
        deliveryState: input.state,
        lastProviderStatus: input.state,
        updatedAt: new Date(),
        status: input.state === 'failed' ? 'failed' : 'sent',
      };
      if (input.state === 'failed') {
        set.failedAt = input.occurredAt;
        set.failureReason =
          input.errorCode === undefined
            ? 'Meta reported delivery failure'
            : `Meta delivery failed (code ${input.errorCode})`;
      }
      if (input.state === 'delivered')
        set.providerDeliveredAt = job.providerDeliveredAt ?? input.occurredAt;
      if (input.state === 'read') {
        set.providerDeliveredAt = job.providerDeliveredAt ?? input.occurredAt;
        set.providerReadAt = input.occurredAt;
      }
      const updated = await this.exec(
        this.jobModel.findOneAndUpdate(
          {
            ...lookup,
            _id: job._id,
            tenantId: job.tenantId,
            status: job.status,
            providerCallbackAt: job.providerCallbackAt ?? { $exists: false },
            providerCallbackState: previousState ?? { $exists: false },
          },
          {
            $set: set,
            ...(input.state === 'delivered' || input.state === 'read'
              ? { $unset: { payload: '', failureReason: '', failedAt: '' } }
              : {}),
          },
          { new: true, ...(session ? { session } : {}) },
        ),
      );
      if (updated) return { applied: true };
    }
    throw new ServiceUnavailableException(
      'Meta delivery status changed concurrently; retry callback',
    );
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
          [
            status,
            await this.exec(this.jobModel.countDocuments({ status })),
          ] as const,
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
      statusCounts: Object.fromEntries(counts) as Record<
        DeliveryJobStatus,
        number
      >,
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
        this.logger.error(
          `Delivery worker drain failed: ${deliveryFailureReason(error)}`,
        );
      });
    }).unref?.();
  }

  private async enqueue(
    input: EnqueueDeliveryJobInput,
    now: Date,
  ): Promise<{ inserted: boolean; record: DeliveryJobRecord }> {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const sourceId = this.requireNonEmpty(input.sourceId, 'sourceId');
    const suppliedRecipient = this.requireNonEmpty(input.recipient, 'recipient');
    const recipient =
      input.channel === 'whatsapp'
        ? suppliedRecipient.replace(/^whatsapp:/i, '').replace(/^\+/, '')
        : suppliedRecipient;
    if (input.channel === 'whatsapp' && !/^[1-9]\d{6,14}$/.test(recipient)) {
      throw new BadRequestException('WhatsApp recipient invalid');
    }
    this.requireNonEmpty(input.idempotencyKey, 'idempotencyKey');
    const recipientHash = hashDeliveryRecipient(recipient);
    // Match retained legacy hashes without rewriting their provider, key or payload.
    const recipientHashes =
      input.channel === 'whatsapp'
        ? [recipient, `+${recipient}`, `whatsapp:+${recipient}`, `whatsapp:${recipient}`]
            .map(hashDeliveryRecipient)
        : [recipientHash];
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
        recipientHash:
          input.channel === 'whatsapp' ? { $in: recipientHashes } : recipientHash,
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
        (input.channel === 'whatsapp'
          ? 'WhatsApp recipient'
          : 'Email recipient'),
      channel: input.channel,
      provider: input.provider,
      idempotencyKey,
      providerRequestKey: this.providerRequestKey(idempotencyKey),
      providerAcceptanceState: 'not_started',
      dryRun: false,
      payload:
        input.payload && typeof input.payload === 'object' ? input.payload : {},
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
      const duplicate = await this.exec(
        this.jobModel.findOne({ tenantId, idempotencyKey }),
      );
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

  private async sendClaimedJob(
    job: DeliveryJobRecord,
    registration: RegisteredAdapter,
    now: Date,
  ) {
    const tenantId = this.requireNonEmpty(job.tenantId, 'tenantId');
    const jobId = String(job._id);
    const claimToken = this.requireNonEmpty(job.claimToken, 'claimToken');
    const attemptNumber = Number(job.attemptCount ?? 1);
    const providerRequestKey =
      job.providerRequestKey ?? this.providerRequestKey(job.idempotencyKey);
    const attempt = {
      ...buildDeliveryAttemptRecord({
        // Meta is registered only for the alerts service; the shared serializer copies this string unchanged.
        job: { ...job, provider: job.provider as DeliveryProvider },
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
        registration.supportsProviderIdempotency &&
        registration.adapter.sendWithIdempotencyKey
          ? await registration.adapter.sendWithIdempotencyKey(
              job.payload ?? {},
              providerRequestKey,
            )
          : await registration.adapter.send(job.payload ?? {});
      const ownerResult = result as typeof result & {
        submission?: 'provider_accepted' | 'simulated';
      };
      if (ownerResult.submission === 'simulated') {
        await this.recordSimulatedDelivery(job, attemptNumber, claimToken, now);
        return;
      }
      providerMessageId = result.providerMessageId;
    } catch (error) {
      await this.recordProviderFailure(
        job,
        attemptNumber,
        claimToken,
        error,
        now,
        registration.supportsProviderIdempotency,
      );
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
              deliveryState: 'accepted',
              dryRun: false,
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
              deliveryState: 'accepted',
              payloadSummary: summarizeDeliveryPayload(job.payload),
              updatedAt: now,
            },
            $unset: {
              failureReason: '',
              retryAfter: '',
              ...(job.provider === 'meta' ? {} : { payload: '' }),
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

  private async recordSimulatedDelivery(
    job: DeliveryJobRecord,
    attemptNumber: number,
    claimToken: string,
    now: Date,
  ) {
    await this.exec(
      this.attemptModel.updateOne(
        { deliveryJobId: String(job._id), attemptNumber, claimToken },
        {
          $set: {
            status: 'sent',
            providerAcceptanceState: 'not_started',
            updatedAt: now,
          },
        },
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
    supportsProviderIdempotency: boolean,
  ) {
    const failureReason = deliveryFailureReason(error);
    const lastProviderStatus = classifyDeliveryProviderStatus(error);
    const indeterminate = error instanceof DeliveryProviderError && error.acceptanceIndeterminate;
    const acceptance = indeterminate ? 'indeterminate' : 'rejected';
    const retryable = isRetryableDeliveryError(error) && (!indeterminate || supportsProviderIdempotency);
    const maxAttempts = Number(job.maxAttempts ?? 5);
    const status: DeliveryJobStatus =
      retryable && attemptNumber < maxAttempts
        ? 'retry_scheduled'
        : 'retry_dead';
    const retryAfter =
      status === 'retry_scheduled'
        ? deliveryRetryAfter(attemptNumber, now)
        : undefined;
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
            providerAcceptanceState: acceptance,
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
            providerAcceptanceState: acceptance,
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
      const stale = await this.exec(
        this.jobModel.findOneAndUpdate(
          {
            channel: registration.adapter.channel,
            provider: registration.adapter.provider,
            status: 'sending',
            claimExpiresAt: { $lte: now },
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
                  failureReason:
                    'Worker lease expired; retrying with provider idempotency key',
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

  private adapterKey(
    channel: DeliveryChannel,
    provider: AlertDeliveryProvider,
  ) {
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
    return `veyviz-${createHash('sha256')
      .update(idempotencyKey)
      .digest('hex')}`;
  }

  private requireNonEmpty(value: string | undefined, field: string) {
    const normalized = value?.trim();
    if (!normalized) throw new BadRequestException(`${field} is required`);
    return normalized;
  }

  private positiveEnv(name: string, fallback: number) {
    const parsed = Number(process.env[name] ?? fallback);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.floor(parsed)
      : fallback;
  }

  private isDuplicateKeyError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        (error as { code?: number }).code === 11000,
    );
  }

  private emptyDeliveryStateCounts(): Record<CustomerDeliveryState, number> {
    return {
      test_only: 0,
      queued: 0,
      sending: 0,
      submitted: 0,
      delivered: 0,
      read: 0,
      retrying: 0,
      failed: 0,
      unknown: 0,
    };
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
          (record.channel === 'whatsapp'
            ? 'WhatsApp recipient'
            : 'Email recipient'),
        maskedDestination: record.recipientMasked,
        resolvedAt: (
          record.recipientResolvedAt ?? record.createdAt
        )?.toISOString?.(),
      },
      channel: record.channel,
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
            occurredAt: (
              record.providerCallbackAt ??
              record.providerReadAt ??
              record.providerDeliveredAt
            )?.toISOString?.(),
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
    };
  }

  private async exec<T>(query: Promise<T> | { exec: () => Promise<T> }) {
    if (query && typeof (query as { exec?: unknown }).exec === 'function') {
      return (query as { exec: () => Promise<T> }).exec();
    }
    return query;
  }
}
