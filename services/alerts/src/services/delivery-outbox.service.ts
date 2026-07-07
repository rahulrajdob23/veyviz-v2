import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import {
  deliveryFailureReason,
  deliveryRetryAfter,
  buildDeliveryAttemptRecord,
  hashDeliveryRecipient,
  isRetryableDeliveryError,
  maskDeliveryRecipient,
  DELIVERY_RESEND_STATUSES,
  DELIVERY_RETRY_MUTATION_STATUSES,
  type DeliveryChannel,
  type DeliveryJobStatus,
  type DeliveryMessagePayload,
  type DeliveryProvider,
  type DeliveryProviderAdapter,
  type DeliverySourceDomain,
} from '@veyviz/shared';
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

type DeliveryJobRecord = DeliveryJobEntity & {
  _id?: unknown;
};

@Injectable()
export class DeliveryOutboxService {
  constructor(
    @InjectModel(DeliveryJobEntity.name)
    private readonly jobModel: Model<DeliveryJobEntity>,
    @InjectModel(DeliveryAttemptEntity.name)
    private readonly attemptModel: Model<DeliveryAttemptEntity>,
  ) {}

  async enqueueAndSend(
    input: EnqueueDeliveryJobInput,
    adapter: DeliveryProviderAdapter,
    now = new Date(),
  ): Promise<DeliveryJobRecord> {
    const { inserted, record } = await this.enqueue(input, now);
    if (!inserted) {
      return record;
    }
    return this.sendJob(record, adapter, now);
  }

  async retryForTenant(input: RetryDeliveryJobsInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const retryAfter = input.retryAfter ?? new Date();
    const query: Record<string, unknown> = {
      tenantId,
      status: { $in: [...DELIVERY_RETRY_MUTATION_STATUSES] },
    };
    if (input.sourceDomain) query.sourceDomain = input.sourceDomain;
    if (input.sourceId?.trim()) query.sourceId = input.sourceId.trim();
    if (input.deliveryJobId?.trim()) query._id = input.deliveryJobId.trim();

    return this.exec(
      this.jobModel.updateMany(query, {
        $set: {
          status: 'queued',
          retryAfter,
          updatedAt: retryAfter,
        },
        $unset: {
          failureReason: '',
          providerMessageId: '',
        },
      }),
    );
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
    return this.exec(this.jobModel.find(query));
  }

  async resendForTenant(
    input: ResendDeliveryJobInput,
    adapter: DeliveryProviderAdapter,
    now = new Date(),
  ) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const deliveryJobId = this.requireNonEmpty(
      input.deliveryJobId,
      'deliveryJobId',
    );
    const record = await this.exec(
      this.jobModel.findOne({
        _id: deliveryJobId,
        tenantId,
        status: { $in: [...DELIVERY_RESEND_STATUSES] },
      }),
    );
    if (!record) {
      throw new NotFoundException('delivery job not found for tenant');
    }
    return this.sendJob(this.toPlain(record), adapter, now);
  }

  private async enqueue(
    input: EnqueueDeliveryJobInput,
    now: Date,
  ): Promise<{ inserted: boolean; record: DeliveryJobRecord }> {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const sourceId = this.requireNonEmpty(input.sourceId, 'sourceId');
    const recipient = this.requireNonEmpty(input.recipient, 'recipient');
    const idempotencyKey = this.requireNonEmpty(
      input.idempotencyKey,
      'idempotencyKey',
    );
    const row = {
      tenantId,
      sourceDomain: input.sourceDomain,
      sourceId,
      recipientHash: hashDeliveryRecipient(recipient),
      recipientMasked: maskDeliveryRecipient(recipient),
      channel: input.channel,
      provider: input.provider,
      idempotencyKey,
      payload:
        input.payload && typeof input.payload === 'object' ? input.payload : {},
      status: 'queued' as DeliveryJobStatus,
      attemptCount: 0,
      maxAttempts: Math.max(1, input.maxAttempts ?? 5),
      retryAfter: now,
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = await this.jobModel.create(row);
      return { inserted: true, record: this.toPlain(created) };
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) {
        throw error;
      }
      const existing = await this.exec(
        this.jobModel.findOne({ tenantId, idempotencyKey }),
      );
      if (!existing) {
        throw error;
      }
      return { inserted: false, record: this.toPlain(existing) };
    }
  }

  private async sendJob(
    job: DeliveryJobRecord,
    adapter: DeliveryProviderAdapter,
    now: Date,
  ): Promise<DeliveryJobRecord> {
    const tenantId = this.requireNonEmpty(job.tenantId, 'tenantId');
    const jobId = String(job._id);
    const attemptNumber = Number(job.attemptCount ?? 0) + 1;

    await this.exec(
      this.jobModel.updateOne(
        {
          _id: job._id,
          tenantId,
          status: { $in: ['queued', 'retry_scheduled', 'failed'] },
        },
        {
          $set: { status: 'sending', updatedAt: now },
          $inc: { attemptCount: 1 },
        },
      ),
    );

    try {
      const result = await adapter.send(job.payload ?? {});
      const providerMessageId = result.providerMessageId;
      await this.attemptModel.create({
        ...buildDeliveryAttemptRecord({
          job,
          attemptNumber,
          status: 'sent',
          providerMessageId,
          now,
        }),
        deliveryJobId: jobId,
        attemptNumber,
        retryAfter: undefined,
        failureReason: undefined,
      });
      await this.exec(
        this.jobModel.updateOne(
          { _id: job._id, tenantId },
          {
            $set: {
              providerMessageId,
              status: 'sent',
              updatedAt: now,
            },
            $unset: {
              failureReason: '',
              retryAfter: '',
            },
          },
        ),
      );
      return {
        ...job,
        attemptCount: attemptNumber,
        providerMessageId,
        status: 'sent' as DeliveryJobStatus,
      };
    } catch (error) {
      const failureReason = deliveryFailureReason(error);
      const retryable = isRetryableDeliveryError(error);
      const maxAttempts = Number(job.maxAttempts ?? 5);
      const status: DeliveryJobStatus = !retryable
        ? 'failed'
        : attemptNumber >= maxAttempts
          ? 'retry_dead'
          : 'retry_scheduled';
      const retryAfter =
        status === 'retry_scheduled'
          ? deliveryRetryAfter(attemptNumber, now)
          : undefined;

      await this.attemptModel.create({
        ...buildDeliveryAttemptRecord({
          job,
          attemptNumber,
          status: 'failed',
          retryAfter,
          failureReason,
          now,
        }),
        deliveryJobId: jobId,
        attemptNumber,
      });
      await this.exec(
        this.jobModel.updateOne(
          { _id: job._id, tenantId },
          {
            $set: {
              status,
              failureReason,
              retryAfter,
              updatedAt: now,
            },
            $unset: {
              providerMessageId: '',
            },
          },
        ),
      );
      return {
        ...job,
        attemptCount: attemptNumber,
        failureReason,
        retryAfter,
        status,
      };
    }
  }

  private requireNonEmpty(value: string | undefined, field: string) {
    const normalized = value?.trim();
    if (!normalized) {
      throw new BadRequestException(`${field} is required`);
    }
    return normalized;
  }

  private isDuplicateKeyError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        (error as { code?: number }).code === 11000,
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

  private async exec<T>(query: Promise<T> | { exec: () => Promise<T> }) {
    if (query && typeof (query as { exec?: unknown }).exec === 'function') {
      return (query as { exec: () => Promise<T> }).exec();
    }
    return query;
  }
}
