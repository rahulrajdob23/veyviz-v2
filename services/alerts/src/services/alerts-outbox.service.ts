import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { AlertsOutboxEventEntity } from '../models/alerts-outbox-event.model';

export type AppendAlertsOutboxEventInput = {
  tenantId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  occurredAt?: Date;
};

@Injectable()
export class AlertsOutboxService {
  constructor(
    @InjectModel(AlertsOutboxEventEntity.name)
    private readonly outboxModel: Model<AlertsOutboxEventEntity>,
  ) {}

  async append(input: AppendAlertsOutboxEventInput) {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const eventType = this.requireNonEmpty(input.eventType, 'eventType');
    const aggregateType = this.requireNonEmpty(
      input.aggregateType,
      'aggregateType',
    );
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

  private requireNonEmpty(value: string | undefined, field: string) {
    const normalized = value?.trim();
    if (!normalized) {
      throw new BadRequestException(`${field} is required`);
    }
    return normalized;
  }
}
