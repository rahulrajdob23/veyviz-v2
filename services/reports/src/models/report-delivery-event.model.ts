import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  DELIVERY_CHANNELS,
  DELIVERY_PROVIDERS,
  DELIVERY_SOURCE_DOMAINS,
  type DeliveryChannel,
  type DeliveryProvider,
  type DeliverySourceDomain,
} from '@veyviz/shared/dist/domain/delivery-outbox';

export const REPORT_DELIVERY_EVENT_TYPES = [
  'reports.delivery.accepted.v1',
  'reports.delivery.retrying.v1',
  'reports.delivery.failed.v1',
  'reports.delivery.delivered.v1',
  'reports.delivery.read.v1',
] as const;

export type ReportDeliveryEventType = (typeof REPORT_DELIVERY_EVENT_TYPES)[number];
export type ReportDeliveryOutcome = 'accepted' | 'retrying' | 'failed' | 'delivered' | 'read';
export type ReportDeliveryEventStatus = 'pending' | 'claimed' | 'published' | 'failed';

export type PendingReportDeliveryEvent = {
  eventId: string;
  eventType: ReportDeliveryEventType;
  outcome: ReportDeliveryOutcome;
  occurredAt: Date;
  attemptNumber: number;
  providerAcceptanceState: 'accepted' | 'rejected' | 'indeterminate';
  semantics: string;
  retryAfter?: Date;
  failureReason?: string;
};

@Schema({
  collection: 'report_delivery_event_outbox',
  versionKey: false,
  timestamps: true,
})
export class ReportDeliveryEventEntity {
  @Prop({ required: true, index: true })
  eventId!: string;

  @Prop({ required: true, enum: REPORT_DELIVERY_EVENT_TYPES, index: true })
  eventType!: ReportDeliveryEventType;

  @Prop({
    required: true,
    enum: ['accepted', 'retrying', 'failed', 'delivered', 'read'],
    index: true,
  })
  outcome!: ReportDeliveryOutcome;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  deliveryJobId!: string;

  @Prop({ required: true, enum: DELIVERY_SOURCE_DOMAINS, index: true })
  sourceDomain!: DeliverySourceDomain;

  @Prop({ required: true, index: true })
  sourceId!: string;

  @Prop({ required: true, index: true })
  correlationId!: string;

  @Prop({ index: true })
  requesterHash?: string;

  @Prop()
  requesterMasked?: string;

  @Prop({ required: true })
  recipientMasked!: string;

  @Prop({ required: true, enum: DELIVERY_CHANNELS, index: true })
  channel!: DeliveryChannel;

  @Prop({ required: true, enum: DELIVERY_PROVIDERS, index: true })
  provider!: DeliveryProvider;

  @Prop({ required: true })
  attemptNumber!: number;

  @Prop({ required: true, enum: ['accepted', 'rejected', 'indeterminate'] })
  providerAcceptanceState!: 'accepted' | 'rejected' | 'indeterminate';

  @Prop({ required: true })
  semantics!: string;

  @Prop({ index: true })
  retryAfter?: Date;

  @Prop()
  failureReason?: string;

  @Prop({ required: true, unique: true, index: true })
  idempotencyKey!: string;

  @Prop({ required: true, index: true })
  occurredAt!: Date;

  @Prop({ required: true })
  expiresAt!: Date;

  @Prop({
    required: true,
    enum: ['pending', 'claimed', 'published', 'failed'],
    default: 'pending',
    index: true,
  })
  status!: ReportDeliveryEventStatus;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 8 })
  maxAttempts!: number;

  @Prop({ required: true, index: true })
  nextAttemptAt!: Date;

  @Prop({ index: true, select: false })
  claimToken?: string;

  @Prop()
  claimedAt?: Date;

  @Prop({ index: true })
  claimExpiresAt?: Date;

  @Prop()
  publishedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type ReportDeliveryEventDocument = HydratedDocument<ReportDeliveryEventEntity>;

export const ReportDeliveryEventSchema = SchemaFactory.createForClass(ReportDeliveryEventEntity);

ReportDeliveryEventSchema.index(
  { tenantId: 1, eventId: 1 },
  { name: 'report_delivery_event_tenant_event_unique', unique: true },
);
ReportDeliveryEventSchema.index(
  { tenantId: 1, sourceId: 1, occurredAt: -1 },
  { name: 'report_delivery_event_tenant_source_time' },
);
ReportDeliveryEventSchema.index(
  { status: 1, nextAttemptAt: 1, occurredAt: 1 },
  { name: 'report_delivery_event_due_claim' },
);
ReportDeliveryEventSchema.index(
  { status: 1, claimExpiresAt: 1 },
  { name: 'report_delivery_event_stale_claim' },
);
ReportDeliveryEventSchema.index(
  { expiresAt: 1 },
  { name: 'report_delivery_event_expires_ttl', expireAfterSeconds: 0 },
);
