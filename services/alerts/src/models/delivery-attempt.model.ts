import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  DELIVERY_ATTEMPT_STATUSES,
  DELIVERY_CHANNELS,
  DELIVERY_SOURCE_DOMAINS,
  type DeliveryAttemptStatus,
  type DeliveryChannel,
  type DeliverySourceDomain,
} from '@veyviz/shared/dist/domain/delivery-outbox';
import {
  ALERT_DELIVERY_PROVIDERS,
  type AlertDeliveryProvider,
} from './delivery-provider';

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

  @Prop({ required: true, enum: ALERT_DELIVERY_PROVIDERS, index: true })
  provider!: AlertDeliveryProvider;

  @Prop({ required: true, enum: DELIVERY_ATTEMPT_STATUSES, index: true })
  status!: DeliveryAttemptStatus;

  @Prop({ index: true })
  retryAfter?: Date;

  @Prop({ index: true })
  providerMessageId?: string;

  @Prop()
  failureReason?: string;

  @Prop({ index: true })
  lastProviderStatus?: string;

  @Prop({
    enum: ['pending', 'accepted', 'rejected', 'indeterminate'],
    default: 'pending',
    index: true,
  })
  providerAcceptanceState?: string;

  @Prop({ index: true })
  providerRequestKey?: string;

  @Prop({ index: true })
  claimToken?: string;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, index: true })
  idempotencyKey!: string;

  @Prop({ required: true, index: true })
  attemptedAt!: Date;

  @Prop({ required: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type DeliveryAttemptDocument = HydratedDocument<DeliveryAttemptEntity>;

export const DeliveryAttemptSchema = SchemaFactory.createForClass(
  DeliveryAttemptEntity,
);

DeliveryAttemptSchema.index(
  {
    tenantId: 1,
    deliveryJobId: 1,
    attemptNumber: 1,
  },
  { name: 'delivery_attempt_job_number', unique: true },
);
DeliveryAttemptSchema.index(
  { tenantId: 1, status: 1, attemptedAt: -1 },
  { name: 'delivery_attempt_tenant_status_time' },
);
DeliveryAttemptSchema.index(
  { tenantId: 1, sourceDomain: 1, sourceId: 1 },
  { name: 'delivery_attempt_tenant_source' },
);
DeliveryAttemptSchema.index(
  { expiresAt: 1 },
  { name: 'delivery_attempt_expires_ttl', expireAfterSeconds: 0 },
);
