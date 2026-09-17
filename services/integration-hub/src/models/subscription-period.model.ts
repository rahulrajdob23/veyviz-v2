import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * One row per billing period per subscription, and the unique index on `{subscriptionId,
 * periodStart}` is pack 13 § 4's idempotency requirement made real: "a retried sweep, a duplicated
 * webhook and a manual operator retry all converge on one outcome and one invoice."
 *
 * It is the invoice precursor. Invoicing itself (GST numbering, immutability, credit notes) is
 * DEFERRED — see the `notImplemented` list in `l7-2.md` — but the row a future invoice number will
 * be allocated against has to exist now, because the thing that makes numbering sound is that it
 * is allocated in the same transaction as the money event, and there is no money event to attach
 * to without this.
 *
 * `isTest` carries pack 13 § 10's requirement that sandbox settlements write REAL ledger rows with
 * `isTest: true` and `amountMinor: 0`, so the activation rule ("no activation without a recorded
 * payment") is unchanged and untouched.
 */
@Schema({ collection: 'subscription_periods', versionKey: false, timestamps: true })
export class SubscriptionPeriodEntity {
  @Prop({ required: true })
  subscriptionId!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  periodStart!: Date;

  @Prop({ required: true })
  periodEnd!: Date;

  @Prop({ required: true })
  amountMinor!: number;

  @Prop({ required: true })
  currency!: string;

  @Prop({ required: true })
  isTest!: boolean;

  @Prop({ required: true })
  providerEventId!: string;
}

export const SubscriptionPeriodSchema = SchemaFactory.createForClass(SubscriptionPeriodEntity);

SubscriptionPeriodSchema.index({ subscriptionId: 1, periodStart: 1 }, { unique: true });
