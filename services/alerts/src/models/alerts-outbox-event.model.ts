import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AlertsOutboxEventStatus =
  | 'pending'
  | 'processing'
  | 'published'
  | 'dead';

@Schema({ collection: 'alerts_outbox_events', versionKey: false })
export class AlertsOutboxEventEntity {
  @Prop({ required: true, unique: true, index: true })
  eventId!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  eventType!: string;

  @Prop({ required: true, index: true })
  aggregateType!: string;

  @Prop({ required: true, index: true })
  aggregateId!: string;

  @Prop({ required: true, default: 1 })
  schemaVersion!: number;

  @Prop({ required: true, default: 'pending', index: true })
  status!: AlertsOutboxEventStatus;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 5 })
  maxAttempts!: number;

  @Prop({ required: true, index: true })
  occurredAt!: Date;

  @Prop({ required: true, index: true })
  nextAttemptAt!: Date;

  @Prop()
  publishedAt?: Date;

  @Prop()
  lastError?: string;

  @Prop({ type: Object, required: true })
  payload!: Record<string, unknown>;

  @Prop({ type: Object })
  metadata?: Record<string, unknown>;

  @Prop({ index: true })
  idempotencyKey?: string;
}

export type AlertsOutboxEventDocument =
  HydratedDocument<AlertsOutboxEventEntity>;

export const AlertsOutboxEventSchema = SchemaFactory.createForClass(
  AlertsOutboxEventEntity,
);

AlertsOutboxEventSchema.index({
  tenantId: 1,
  status: 1,
  nextAttemptAt: 1,
  occurredAt: 1,
});
AlertsOutboxEventSchema.index({
  tenantId: 1,
  aggregateType: 1,
  aggregateId: 1,
  occurredAt: -1,
});
AlertsOutboxEventSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, sparse: true },
);
