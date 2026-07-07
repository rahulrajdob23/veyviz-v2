import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  DELIVERY_ATTEMPT_STATUSES,
  DELIVERY_CHANNELS,
  DELIVERY_PROVIDERS,
  DELIVERY_SOURCE_DOMAINS,
  type DeliveryAttemptStatus,
  type DeliveryChannel,
  type DeliveryProvider,
  type DeliverySourceDomain,
} from '@veyviz/shared';

@Schema({
  collection: 'notification_delivery_attempts',
  versionKey: false,
  timestamps: true,
})
export class DeliveryAttemptEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  deliveryJobId!: string;

  @Prop({ required: true, index: true })
  attemptNumber!: number;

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

  @Prop({ required: true, enum: DELIVERY_ATTEMPT_STATUSES, index: true })
  status!: DeliveryAttemptStatus;

  @Prop({ index: true })
  retryAfter?: Date;

  @Prop({ index: true })
  providerMessageId?: string;

  @Prop()
  failureReason?: string;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, index: true })
  idempotencyKey!: string;

  @Prop({ required: true, index: true })
  attemptedAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type DeliveryAttemptDocument = HydratedDocument<DeliveryAttemptEntity>;

export const DeliveryAttemptSchema = SchemaFactory.createForClass(
  DeliveryAttemptEntity,
);

DeliveryAttemptSchema.index({
  tenantId: 1,
  deliveryJobId: 1,
  attemptNumber: 1,
});
DeliveryAttemptSchema.index({ tenantId: 1, status: 1, attemptedAt: -1 });
DeliveryAttemptSchema.index({ tenantId: 1, sourceDomain: 1, sourceId: 1 });
