import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  DELIVERY_CHANNELS,
  DELIVERY_JOB_STATUSES,
  DELIVERY_PROVIDERS,
  DELIVERY_SOURCE_DOMAINS,
  type DeliveryChannel,
  type DeliveryJobStatus,
  type DeliveryProvider,
  type DeliverySourceDomain,
} from '@veyviz/shared';

@Schema({
  collection: 'notification_delivery_jobs',
  versionKey: false,
  timestamps: true,
})
export class DeliveryJobEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, enum: DELIVERY_SOURCE_DOMAINS, index: true })
  sourceDomain!: DeliverySourceDomain;

  @Prop({ required: true, index: true })
  sourceId!: string;

  @Prop({ required: true, index: true })
  recipientHash!: string;

  @Prop({ required: true })
  recipientMasked!: string;

  @Prop({ required: true, enum: DELIVERY_CHANNELS, index: true })
  channel!: DeliveryChannel;

  @Prop({ required: true, enum: DELIVERY_PROVIDERS, index: true })
  provider!: DeliveryProvider;

  @Prop({
    required: true,
    enum: DELIVERY_JOB_STATUSES,
    default: 'queued',
    index: true,
  })
  status!: DeliveryJobStatus;

  @Prop({ index: true })
  providerMessageId?: string;

  @Prop({ required: true, index: true })
  idempotencyKey!: string;

  @Prop({ index: true })
  retryAfter?: Date;

  @Prop()
  failureReason?: string;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 5 })
  maxAttempts!: number;

  @Prop({ type: Object, required: true })
  payload!: Record<string, unknown>;

  createdAt?: Date;
  updatedAt?: Date;
}

export type DeliveryJobDocument = HydratedDocument<DeliveryJobEntity>;

export const DeliveryJobSchema =
  SchemaFactory.createForClass(DeliveryJobEntity);

DeliveryJobSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true });
DeliveryJobSchema.index({
  tenantId: 1,
  status: 1,
  retryAfter: 1,
  updatedAt: 1,
});
DeliveryJobSchema.index({ tenantId: 1, sourceDomain: 1, sourceId: 1 });
DeliveryJobSchema.index({
  tenantId: 1,
  sourceDomain: 1,
  sourceId: 1,
  channel: 1,
  recipientHash: 1,
});
