import { BadRequestException, ConflictException, GoneException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { LPR_OUTBOX_EVENT_MODEL, type LprOutboxEventDocument } from './lpr-outbox.schemas';
import { withLprTenantWrite } from './lpr-tenant-fence';

export type AppendLprOutboxEventInput = {
  tenantId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  occurredAt?: Date;
};

export type ClaimedLprOutboxEvent = LprOutboxEventDocument & { _id?: unknown };

@Injectable()
export class LprOutboxService {
  constructor(
    @InjectModel(LPR_OUTBOX_EVENT_MODEL)
    private readonly outboxModel: Model<LprOutboxEventDocument>,
  ) {}

  async append(input: AppendLprOutboxEventInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const eventType = this.requireNonEmpty(input.eventType, 'eventType');
    const aggregateType = this.requireNonEmpty(input.aggregateType, 'aggregateType');
    const aggregateId = this.requireNonEmpty(input.aggregateId, 'aggregateId');
    const idempotencyKey = input.idempotencyKey?.trim();
    if (!input.payload || typeof input.payload !== 'object') {
      throw new BadRequestException('payload is required');
    }

    const occurredAt = input.occurredAt ?? new Date();
    const row = {
      eventId: randomUUID(),
      tenantId,
      eventType,
      aggregateType,
      aggregateId,
      schemaVersion: 1,
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 5,
      occurredAt,
      nextAttemptAt: occurredAt,
      payload: input.payload,
      metadata: input.metadata,
      idempotencyKey,
    };

    if (idempotencyKey) {
      const record = await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel
        .findOneAndUpdate(
          { tenantId, idempotencyKey },
          { $setOnInsert: row },
          {
            new: true,
            upsert: true,
            setDefaultsOnInsert: true,
            session,
          },
        )
        .exec());
      return record.toObject();
    }

    const [record] = await withLprTenantWrite(this.outboxModel.db,tenantId,session=>this.outboxModel.create([row],{session}));
    return record.toObject();
  }

  async findExistingCommand(
    input: Pick<AppendLprOutboxEventInput, 'tenantId' | 'eventType' | 'aggregateType' | 'aggregateId'> &
      { idempotencyKey: string },
  ) {
    const query = {
      tenantId: this.requireNonEmpty(input.tenantId, 'tenantId'),
      eventType: this.requireNonEmpty(input.eventType, 'eventType'),
      aggregateType: this.requireNonEmpty(input.aggregateType, 'aggregateType'),
      aggregateId: this.requireNonEmpty(input.aggregateId, 'aggregateId'),
      idempotencyKey: this.requireNonEmpty(input.idempotencyKey, 'idempotencyKey'),
    };
    const records = await this.outboxModel.find(query).limit(2).lean().exec();
    if (
      records.length > 1 ||
      (records.length === 1 && (typeof records[0].eventId !== 'string' || !records[0].eventId.trim()))
    ) {
      throw new ConflictException('Existing LPR command association is ambiguous');
    }
    return records[0] ?? null;
  }

  async claimPendingAnalyticsSummaryFact(now = new Date()) {
    const claimLeaseUntil = new Date(now.getTime() + 30_000);
    const due = {
          eventType: 'lpr.analytics-summary-fact.v1',
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
          ],
        };
    // Exclude retained purged tenants before limiting the global queue, so a
    // tombstoned head cannot hide another tenant's eligible work.
    const candidates = await this.outboxModel.aggregate([
      { $match: due }, { $sort: { nextAttemptAt: 1, occurredAt: 1, _id: 1 } },
      { $lookup: { from: 'lpr_tenant_fences', localField: 'tenantId', foreignField: 'tenantId', as: '_tenantFence' } },
      { $match: { $or: [{ _tenantFence: { $size: 0 } }, { _tenantFence: { $elemMatch: { state: 'legacy', purgedAt: { $exists: false } } } }] } },
      { $limit: 1 }, { $project: { _id: 1, tenantId: 1 } },
    ]).exec();
    const candidate=candidates[0];
    if (!candidate || typeof candidate.tenantId !== 'string' || !candidate.tenantId.trim()) return null;
    try {
      return await withLprTenantWrite(this.outboxModel.db,candidate.tenantId,session=>this.outboxModel.findOneAndUpdate(
        { ...due, _id: candidate._id, tenantId: candidate.tenantId },
        {
          $set: { status: 'processing', nextAttemptAt: claimLeaseUntil },
          $inc: { attemptCount: 1 },
        },
        { new: true, lean: true, session },
      ).exec()) as ClaimedLprOutboxEvent | null;
    } catch (error) { if (error instanceof GoneException) return null; throw error; }
  }

  async markPublished(
    event: Pick<ClaimedLprOutboxEvent, 'eventId' | 'tenantId' | 'attemptCount' | 'nextAttemptAt'>,
    now = new Date(),
  ) {
    return withLprTenantWrite(this.outboxModel.db,event.tenantId,session=>this.outboxModel.updateOne(
      {
        eventId: event.eventId,
        tenantId: event.tenantId,
        status: 'processing',
        attemptCount: event.attemptCount,
        nextAttemptAt: { $eq: event.nextAttemptAt, $gt: now },
      },
      {
        $set: { status: 'published', publishedAt: now },
        $unset: { lastError: '', nextAttemptAt: '' },
      }, {session},
    ).exec());
  }

  async markDeliveryFailed(event: ClaimedLprOutboxEvent, error: unknown, now = new Date()) {
    const message = error instanceof Error ? error.message : String(error);
    return withLprTenantWrite(this.outboxModel.db,event.tenantId,session=>this.outboxModel.updateOne(
      {
        eventId: event.eventId,
        tenantId: event.tenantId,
        status: 'processing',
        attemptCount: event.attemptCount,
        nextAttemptAt: { $eq: event.nextAttemptAt, $gt: now },
      },
      {
        $set: {
          status: 'unknown',
          lastError: message.slice(0, 500),
        },
      }, {session},
    ).exec());
  }

  tenantHash(tenantId: string) {
    return createHash('sha256').update(tenantId).digest('hex').slice(0, 16);
  }

  private requireNonEmpty(value: string | undefined, field: string) {
    const normalized = value?.trim();
    if (!normalized) {
      throw new BadRequestException(`${field} is required`);
    }
    return normalized;
  }
}
