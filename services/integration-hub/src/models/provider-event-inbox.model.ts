import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * The webhook inbox. Every verified provider event is written HERE BEFORE any side effect
 * (pack 13 § 12: "written to the inbox before any side effect, may activate or renew").
 *
 * The unique index below is the whole mechanism. A duplicate insert failing with E11000 is what
 * makes a replayed event a no-op rather than a second charge — so a unique index that silently
 * failed to build turns "replayed event refused" into "customer charged twice", with every probe
 * green. `reportMongoIndexBuildFailures` on this service's connection factory exists for that one
 * reason.
 */
@Schema({ collection: 'provider_event_inbox', versionKey: false, timestamps: true })
export class ProviderEventInboxEntity {
  @Prop({ required: true })
  provider!: string;

  /** The provider's own event id, taken from the SIGNED envelope, never from the request body. */
  @Prop({ required: true })
  providerEventId!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ type: String, default: null })
  subscriptionId!: string | null;

  @Prop({ required: true })
  kind!: string;

  /** The provider's timestamp. Events are applied by this, never by arrival order. */
  @Prop({ required: true })
  occurredAt!: Date;

  /** `applied` | `stale` | `refused` — recorded even when nothing moved, so a forged or */
  /** out-of-order event leaves evidence rather than vanishing. */
  @Prop({ required: true })
  outcome!: string;

  @Prop({ type: String, default: null })
  reason!: string | null;
}

export const ProviderEventInboxSchema = SchemaFactory.createForClass(ProviderEventInboxEntity);

ProviderEventInboxSchema.index({ provider: 1, providerEventId: 1 }, { unique: true });
