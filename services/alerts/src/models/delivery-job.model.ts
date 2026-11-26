import {LEGACY_CUTOVER_INDEX,LEGACY_CUTOVER_KEYS} from '../notification-decisions/source-owner/source-cutover-indexes';
import type { I4DeliveryReference } from '../notification-decisions/notification-recipient-authority';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { TICKET_ESCALATION_JOB_STATUS, type TicketEscalationJobV3 } from '../services/ticket-escalation-native';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  DELIVERY_CHANNELS,
  DELIVERY_JOB_STATUSES,
  DELIVERY_SOURCE_DOMAINS,
  type DeliveryChannel,
  type DeliveryJobStatus,
  type DeliverySourceDomain,
} from '@veyviz/shared/dist/domain/delivery-outbox';
import {
  ALERT_DELIVERY_PROVIDERS,
  type AlertDeliveryProvider,
} from './delivery-provider';

@Schema({
  collection: 'notification_delivery_jobs',
  versionKey: false,
  timestamps: true,
})
export class DeliveryJobEntity {
  @Prop({ type: Object })
  ticketV3?: TicketEscalationJobV3;
  @Prop({ type: Object })
  i4Reference?: I4DeliveryReference;
  @Prop({ type: Object })
  i4Execution?: {version:1;operationId:string;inputHash:string;claimToken:string;state:'executing'|'returned';outcome?:'accepted'|'rejected'|'indeterminate'|'not_invoked'};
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

  @Prop({ required: true })
  recipientResolvedAt!: Date;

  @Prop({ required: true })
  recipientLabel!: string;

  @Prop({ required: true, enum: DELIVERY_CHANNELS, index: true })
  channel!: DeliveryChannel;

  @Prop({ required: true, enum: ALERT_DELIVERY_PROVIDERS, index: true })
  provider!: AlertDeliveryProvider;

  @Prop({
    required: true,
    type: String,
    enum: [...DELIVERY_JOB_STATUSES, TICKET_ESCALATION_JOB_STATUS],
    default: 'queued',
    index: true,
  })
  status!: DeliveryJobStatus | typeof TICKET_ESCALATION_JOB_STATUS;

  @Prop({ index: true })
  providerMessageId?: string;

  @Prop({ required: true, index: true })
  idempotencyKey!: string;

  @Prop({ index: true })
  retryAfter?: Date;

  @Prop()
  failureReason?: string;

  @Prop({ index: true })
  lastAttemptAt?: Date;

  @Prop({ index: true })
  acceptedAt?: Date;

  @Prop({ index: true })
  failedAt?: Date;

  @Prop({ index: true })
  lastProviderStatus?: string;

  @Prop({
    enum: ['not_started', 'pending', 'accepted', 'rejected', 'indeterminate'],
    default: 'not_started',
    index: true,
  })
  providerAcceptanceState?: string;

  @Prop({
    enum: [
      'test_mode',
      'submitted',
      'accepted',
      'delivered',
      'read',
      'failed',
      'indeterminate',
    ],
    index: true,
  })
  deliveryState?: string;

  @Prop({ default: false })
  dryRun?: boolean;

  @Prop({ index: true })
  providerDeliveredAt?: Date;

  @Prop({ index: true })
  providerReadAt?: Date;

  @Prop({ default: false })
  providerCallbackAuthenticated?: boolean;

  @Prop({ enum: ['accepted', 'failed', 'delivered', 'read'], index: true })
  providerCallbackState?: 'accepted' | 'failed' | 'delivered' | 'read';

  @Prop()
  providerCallbackAt?: Date;

  @Prop()
  providerCallbackKeyId?: string;

  @Prop({ index: true })
  providerRequestKey?: string;

  @Prop({ index: true })
  claimToken?: string;

  @Prop({ index: true })
  claimedAt?: Date;

  @Prop({ index: true })
  claimExpiresAt?: Date;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 5 })
  maxAttempts!: number;

  @Prop({ type: Object, required: true })
  payload?: Record<string, unknown>;

  @Prop({ type: Object })
  payloadSummary?: Record<string, unknown>;

  @Prop({ required: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type DeliveryJobDocument = HydratedDocument<DeliveryJobEntity>;

export const DeliveryJobSchema =
  SchemaFactory.createForClass(DeliveryJobEntity);

DeliveryJobSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { name: 'delivery_job_tenant_idempotency_unique', unique: true },
);
DeliveryJobSchema.index(
  {
    tenantId: 1,
    status: 1,
    retryAfter: 1,
    updatedAt: 1,
  },
  { name: 'delivery_job_due_claim' },
);
DeliveryJobSchema.index(
  { status: 1, claimExpiresAt: 1 },
  { name: 'delivery_job_stale_claim' },
);
DeliveryJobSchema.index(
  { tenantId: 1, sourceDomain: 1, sourceId: 1 },
  { name: 'delivery_job_tenant_source' },
);
DeliveryJobSchema.index(
  {
    tenantId: 1,
    sourceDomain: 1,
    sourceId: 1,
    channel: 1,
    recipientHash: 1,
  },
  { name: 'delivery_job_tenant_source_recipient' },
);
DeliveryJobSchema.index(
  { expiresAt: 1 },
  { name: 'delivery_job_expires_ttl', expireAfterSeconds: 0 },
);
// Serves the worker claim findOneAndUpdate, which filters channel + provider + status + retryAfter
// and sorts {retryAfter, createdAt} with no tenantId, so delivery_job_due_claim cannot serve it.
DeliveryJobSchema.index(
  { channel: 1, provider: 1, status: 1, retryAfter: 1, createdAt: 1 },
  { name: 'delivery_job_provider_due_claim' },
);

DeliveryJobSchema.index(LEGACY_CUTOVER_KEYS,{name:LEGACY_CUTOVER_INDEX});
