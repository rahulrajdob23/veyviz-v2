import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { BillingSubscriptionStatus } from '@veyviz/contracts/dist/billing-commands';

/**
 * The subscription aggregate. This repository had none — `l0-1.md` ask 6 recorded its absence as a
 * HARD PREREQUISITE on the first caller of `computeSubscriptionCharge`, with the instruction
 * "do not build the terms out of the plan you are already holding; if the persisted subscription
 * does not exist, the caller waits". This is that row.
 *
 * `pinnedRateCardVersion` is the field that makes it worth persisting: a caller holding a plan can
 * fabricate the other three billing terms out of the plan it already has, and cannot fabricate
 * this one without saying so in its own source.
 */
@Schema({ collection: 'subscriptions', versionKey: false, timestamps: true })
export class SubscriptionEntity {
  @Prop({ required: true })
  subscriptionId!: string;

  // NO `index: true` HERE, deliberately. It built a THIRD plain {tenantId} index that no query
  // needs: the tenant-scoped reads are served by {tenantId, status} and the live-slot lookup by the
  // partial unique index below, both of which lead with tenantId. Found by the test that reads the
  // declared indexes back — which is also why that test exists.
  @Prop({ required: true })
  tenantId!: string;

  @Prop({ required: true })
  planId!: string;

  @Prop({ required: true })
  planVersion!: number;

  @Prop({ required: true, enum: ['monthly', 'yearly'] })
  billingCadence!: 'monthly' | 'yearly';

  @Prop({ required: true })
  pinnedRateCardVersion!: number;

  @Prop({ required: true })
  status!: BillingSubscriptionStatus;

  @Prop({ required: true })
  currentPeriodStart!: Date;

  @Prop({ required: true })
  currentPeriodEnd!: Date;

  @Prop({ type: Date, default: null })
  graceEndsAt!: Date | null;

  @Prop({ default: 0 })
  dunningNoticesRaised!: number;

  @Prop({ required: true })
  provider!: string;

  @Prop({ type: String, default: null })
  providerSubscriptionRef!: string | null;

  @Prop({ required: true, default: 'pending_customer_approval' })
  mandateState!: 'pending_customer_approval' | 'active' | 'revoked';

  /** Which mandate is approved. Ordering alone cannot tell a re-delivery from a new approval. */
  @Prop({ type: String, default: null })
  providerMandateRef!: string | null;

  /** Which mandate a revocation named. Re-approving that exact ref is refused. */
  @Prop({ type: String, default: null })
  revokedMandateRef!: string | null;

  @Prop({ default: false })
  cancelAtPeriodEnd!: boolean;

  @Prop({ type: Date, default: null })
  lastAppliedEventAt!: Date | null;

  /**
   * Whether this subscription still occupies its tenant's single live slot.
   *
   * A DERIVED COLUMN, and it exists only because Mongo needs an equality predicate to index on.
   * The rule is "one live subscription per tenant", and the statuses that end a subscription are
   * `incomplete_expired` and `cancelled` — but `partialFilterExpression` accepts equality,
   * `$exists`, `$type` and the range operators, and `$in`/`$or` only on newer server versions.
   * Deriving one boolean from the status keeps the index expressible on every version this
   * repository could be deployed against.
   *
   * It is written by exactly one function, `isLiveSubscriptionStatus`, which the state write and
   * the live lookup both call — so the column and the status cannot drift apart without that one
   * function being wrong, and a test pins it against the status enum.
   */
  @Prop({ required: true, default: true })
  liveSubscription!: boolean;

  /**
   * When money first landed. The expiry write filters on this being null, which is what makes
   * "do not expire a subscription that was paid for" one operation instead of two.
   */
  @Prop({ type: Date, default: null })
  firstPaymentAt!: Date | null;

  /**
   * Set when a mandate was cancelled at the provider for a customer who turned out to have paid.
   * Queryable, because it is the only handle an operator has on a window that cannot be closed.
   */
  @Prop({ type: Date, default: null })
  mandateCancelledInErrorAt!: Date | null;

  /**
   * Optimistic-concurrency counter. Every state write filters on the version it read and increments
   * it, so two events that read the same row cannot both write: the loser matches nothing.
   */
  @Prop({ required: true, default: 1 })
  version!: number;

  /** Sandbox/staging row. Never counted as revenue, never given a live invoice series. */
  @Prop({ required: true, default: false })
  isTest!: boolean;

  /**
   * Sweep lease, copied from the IAM outbox pattern the tenancy operation engine already uses.
   * Two schedulers must never charge the same period twice; the lease is what stops the second
   * one from even looking at the row. Expiry rather than a boolean, so a sweeper that dies holding
   * a lease releases it by the clock instead of wedging the subscription forever.
   */
  @Prop({ type: Date, default: null })
  sweepLeaseExpiresAt!: Date | null;

  @Prop({ type: String, default: null })
  sweepLeaseHolder!: string | null;
}

/** The insertable shape: the entity's own columns, with none of mongoose's document machinery. */
export type SubscriptionEntityFields = {
  [K in keyof SubscriptionEntity]: SubscriptionEntity[K];
};

export const SubscriptionSchema = SchemaFactory.createForClass(SubscriptionEntity);

/** A subscription id is global and unique; the tenant is carried for scoping, not for identity. */
SubscriptionSchema.index({ subscriptionId: 1 }, { unique: true });

/**
 * THE SWEEP INDEX, and it is the point of pack 13 § 4's implementation constraint: the query is
 * `{status: {$in: [...]}, currentPeriodEnd: {$lte: now}}` and it must be served by an index.
 * The reports scheduler ran `distinct()` across a whole collection every minute and burned 180
 * minutes of CPU doing nothing anyone asked for. That defect is recorded and is not re-created
 * here.
 */
SubscriptionSchema.index({ status: 1, currentPeriodEnd: 1 });

/** The tenant-scoped read path. */
SubscriptionSchema.index({ tenantId: 1, status: 1 });

/**
 * ONE LIVE SUBSCRIPTION PER TENANT, enforced by the database rather than by a read.
 *
 * The service checks first, but a check is not a guarantee: two concurrent signups with DIFFERENT
 * subscription ids both read "no live subscription" and both insert, and the tenant ends up with
 * two billable subscriptions. The unique index on `subscriptionId` does not catch that — the ids
 * differ, which is exactly why the read passed.
 *
 * Partial, so a tenant may hold any number of FINISHED subscriptions: a customer who cancels and
 * comes back must be able to.
 */
SubscriptionSchema.index(
  { tenantId: 1 },
  { unique: true, partialFilterExpression: { liveSubscription: true } },
);
