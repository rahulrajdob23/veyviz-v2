import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { LPR_OUTBOX_EVENT_MODEL, type LprOutboxEventDocument } from './lpr-outbox.schemas';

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
      const record = await this.outboxModel
        .findOneAndUpdate(
          { tenantId, idempotencyKey },
          { $setOnInsert: row },
          {
            new: true,
            upsert: true,
            setDefaultsOnInsert: true,
          },
        )
        .exec();
      return record.toObject();
    }

    const [record] = await this.outboxModel.create([row]);
    return record.toObject();
  }

  async claimPendingAnalyticsSummaryFact(now = new Date()) {
    const claimLeaseUntil = new Date(now.getTime() + 30_000);
    return this.outboxModel
      .findOneAndUpdate(
        {
          eventType: 'lpr.analytics-summary-fact.v1',
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            { status: 'processing', nextAttemptAt: { $lte: now } },
          ],
        },
        {
          $set: { status: 'processing', nextAttemptAt: claimLeaseUntil },
          $inc: { attemptCount: 1 },
        },
        { new: true, sort: { nextAttemptAt: 1, occurredAt: 1 }, lean: true },
      )
      .exec() as Promise<ClaimedLprOutboxEvent | null>;
  }

  async markPublished(
    event: Pick<ClaimedLprOutboxEvent, 'eventId' | 'tenantId'>,
    now = new Date(),
  ) {
    return this.outboxModel.updateOne(
      { eventId: event.eventId, tenantId: event.tenantId, status: 'processing' },
      {
        $set: { status: 'published', publishedAt: now },
        $unset: { lastError: '', nextAttemptAt: '' },
      },
    );
  }

  async markDeliveryFailed(event: ClaimedLprOutboxEvent, error: unknown, now = new Date()) {
    const terminal = event.attemptCount >= event.maxAttempts;
    const delayMs = Math.min(Math.max(event.attemptCount, 1) * 15_000, 5 * 60_000);
    const message = error instanceof Error ? error.message : String(error);
    return this.outboxModel.updateOne(
      { eventId: event.eventId, tenantId: event.tenantId, status: 'processing' },
      {
        $set: {
          status: terminal ? 'dead' : 'pending',
          lastError: message.slice(0, 500),
          nextAttemptAt: new Date(now.getTime() + delayMs),
        },
      },
    );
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
