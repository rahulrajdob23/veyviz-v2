import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'integration_subscriptions', versionKey: false })
export class IntegrationSubscriptionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  clientId!: string;

  @Prop({ required: true, enum: ['watchlist', 'topology', 'forensics'], index: true })
  domain!: 'watchlist' | 'topology' | 'forensics';

  @Prop({ required: true, default: true })
  enabled!: boolean;

  @Prop()
  webhookUrl?: string;

  @Prop()
  signingSecretRef?: string;

  @Prop({ type: [String], default: [] })
  subscribedEvents!: string[];

  @Prop({ required: true, default: 300 })
  replayWindowSeconds!: number;

  @Prop()
  lastAckedCursor?: string;

  @Prop({ required: true, default: 0 })
  consecutiveFailures!: number;

  @Prop()
  firstFailureAt?: Date;

  @Prop()
  nextRetryAt?: Date;

  @Prop()
  lastDeliveredAt?: Date;

  @Prop()
  lastError?: string;

  @Prop()
  deadLetteredAt?: Date;

  @Prop({ required: true, default: Date.now })
  updatedAt!: Date;

  @Prop({ required: true, default: Date.now })
  createdAt!: Date;
}

export type IntegrationSubscriptionDocument = HydratedDocument<IntegrationSubscriptionEntity>;

export const IntegrationSubscriptionSchema = SchemaFactory.createForClass(
  IntegrationSubscriptionEntity,
);

IntegrationSubscriptionSchema.index({ tenantId: 1, clientId: 1, domain: 1 }, { unique: true });
IntegrationSubscriptionSchema.index({ tenantId: 1, domain: 1, enabled: 1 });
IntegrationSubscriptionSchema.index({ nextRetryAt: 1 });
