/**
 * Billing internal-RPC contract (pack 13, lane L7).
 *
 * OWNED BY `services/integration-hub`, and the command names deliberately do NOT match that
 * service's name. They name the BOUNDED CONTEXT, which is billing: `integration-hub.subscription.get`
 * would say "third-party integration" about a subscription read. The hub is the process; billing is
 * one of the two contexts inside it (the other is provider adapters and notification delivery).
 * Nothing enforces a service-name prefix — only `tenancy` pins its own set that way
 * (`tools/contracts/tenancy-contract-set.test.mjs:324`) — so this is a naming choice, stated here
 * rather than left to be inferred from the handler's location.
 *
 * ADDITIVE ONLY. Nothing merged changes shape: this file introduces the `billing.*` command
 * surface and the subscription aggregate's wire types, which did not exist anywhere before.
 * `libs/contracts/src/billing-entitlements.ts` stays the authority for the ARITHMETIC and the
 * plan catalogue; this file is the authority for the SUBSCRIPTION — the persisted row whose
 * absence `l0-1.md` ask 6 named as a hard prerequisite on the first caller of
 * `computeSubscriptionCharge`.
 *
 * Types only. No zod schema is declared here for the request payloads because the service parses
 * them at its own door with the schemas in `services/billing/src/domain`; duplicating them here
 * would create two shapes for one contract and the gate that keeps them equal does not exist.
 */

/**
 * Stripe's subscription statuses, name for name, per pack 13 § 2 — with the one deliberate
 * rename the pack itself specifies (`suspended_nonpayment` where Stripe says `unpaid`, because
 * the product word for this state is "stopped for non-payment" and it has to be distinguishable
 * from an operator/abuse suspension in the lifecycle enum).
 *
 * `sponsored` IS ABSENT AND ITS ABSENCE IS THE POINT (pack 13 § 7): a comped tenant holds a
 * GRANT beside an `active` subscription on a zero-price basis. Modelling a comp as a status
 * would put it into revenue reporting, and then every revenue number the business runs on is
 * wrong. `trialing` is a status because a trial is a real subscription that converts or stops;
 * a sponsorship is not.
 */
export const BILLING_SUBSCRIPTION_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'suspended_nonpayment',
  'cancelled',
] as const;

export type BillingSubscriptionStatus = (typeof BILLING_SUBSCRIPTION_STATUSES)[number];

/**
 * The statuses in which the product is ON. Derived from the list above rather than restated, so a
 * status added to the enum has to be classified here or it is a compile error at the one call
 * site that switches on it — a new status silently defaulting to "product off" would stop a
 * paying customer, and silently defaulting to "product on" would serve a stopped one.
 *
 * `past_due` IS PRODUCT-ON. The three days are grace, not degradation (pack 13 § 8): the customer
 * keeps everything, unchanged, while the retries and notices run.
 */
export const BILLING_PRODUCT_ON_STATUSES = [
  'trialing',
  'active',
  'past_due',
] as const satisfies readonly BillingSubscriptionStatus[];

/**
 * Grace is 3 days (owner decision D11). Expressed in hours rather than days because the dunning
 * ladder below is in hours and the two must not be able to disagree about what "day 3" is.
 */
export const BILLING_GRACE_HOURS = 72;

/**
 * Dunning retries and notices at +0h, +24h, +48h from the first `renewal_failed` (pack 13 § 8).
 * Three entries, and the last one is 24h before the stop — the day-2 message is the one that has
 * to say plainly that service stops tomorrow.
 */
export const BILLING_DUNNING_NOTICE_HOURS = [0, 24, 48] as const;

/**
 * How long an `incomplete` subscription may sit unpaid before it expires (pack 13 § 2: "24h no
 * payment -> incomplete_expired").
 *
 * IT IS LOAD-BEARING FOR SIGNUP, not merely tidy. A tenant may hold only one live subscription and
 * `incomplete` counts as live, so without an expiry a customer who abandons a signup — closed the
 * tab at the payment page — is blocked from ever starting another one, with every fresh id refused
 * against a row that would never go away.
 */
export const BILLING_AUTHORIZATION_WINDOW_HOURS = 24;

/** The provider a subscription is billed through. `sandbox` is staging-only — pack 13 § 10. */
export const BILLING_PAYMENT_PROVIDER_MODES = ['razorpay', 'phonepe', 'sandbox'] as const;

export type BillingPaymentProviderMode = (typeof BILLING_PAYMENT_PROVIDER_MODES)[number];

/**
 * The subscription aggregate as it crosses the internal boundary.
 *
 * `pinnedRateCardVersion` is REQUIRED and is the field that makes this row worth persisting: it
 * is the half of `computeSubscriptionCharge`'s comparison that the plan cannot supply. A caller
 * holding only a plan can fabricate the other three terms; it cannot fabricate this one without
 * saying so in its own source.
 */
export type BillingSubscriptionRecord = {
  subscriptionId: string;
  tenantId: string;
  planId: string;
  planVersion: number;
  billingCadence: 'monthly' | 'yearly';
  pinnedRateCardVersion: number;
  status: BillingSubscriptionStatus;
  /** ISO-8601. The period the customer has paid for, or is being asked to pay for. */
  currentPeriodStart: string;
  currentPeriodEnd: string;
  /**
   * ISO-8601, set when the subscription enters `past_due`, null otherwise. The instant service
   * stops. Stored rather than recomputed so that a change to `BILLING_GRACE_HOURS` cannot move
   * the stop date of a customer who is already inside their grace window.
   */
  graceEndsAt: string | null;
  /** How many of the three dunning notices have been raised for the CURRENT grace window. */
  dunningNoticesRaised: number;
  provider: BillingPaymentProviderMode;
  providerSubscriptionRef: string | null;
  /**
   * A revoked mandate cannot be un-revoked by a later-arriving renewal. Pack 13 § 14's
   * out-of-order drill is exactly this field.
   */
  mandateState: 'pending_customer_approval' | 'active' | 'revoked';
  /**
   * WHICH mandate, not merely whether there is one. Ordering alone cannot separate a re-delivery of
   * the mandate that was revoked from the approval of a genuinely new one, and treating the first as
   * the second silently reactivates a revoked payer.
   */
  providerMandateRef: string | null;
  /** The mandate ref a revocation named. A `subscription_created` naming it again is refused. */
  revokedMandateRef: string | null;
  cancelAtPeriodEnd: boolean;
  /**
   * ISO-8601 provider timestamp of the newest event applied. Events are applied by provider
   * timestamp, never by arrival order (pack 13 § 14), so anything at or before this is stale.
   *
   * ONLY PROVIDER EVENTS ADVANCE IT. A reconciliation is an observation, not an event: advancing
   * this from the sweep would stamp `now` on the aggregate and make the real webhook — which
   * carries an EARLIER provider timestamp — arrive as stale and be discarded, losing the ledger row
   * permanently rather than merely late.
   */
  lastAppliedEventAt: string | null;
  /**
   * Optimistic-concurrency counter. Inbox uniqueness and period uniqueness protect DIFFERENT
   * things — one event applied once, one period paid once — and neither serializes writes to this
   * aggregate. Two distinct events can read the same state, both pass the staleness check, and the
   * second overwrite silently discards the first.
   */
  version: number;
  /**
   * When money first landed against this subscription, or null if it never has.
   *
   * DENORMALISED ONTO THE AGGREGATE ON PURPOSE, and it is the only field here that is. The periods
   * live in another collection, and MongoDB cannot make one collection's update conditional on
   * another's contents — so a "has anything been paid?" READ followed by an expiry WRITE is two
   * operations with a window between them, and a payment landing in that window leaves a paid
   * period beside a terminal subscription that no redelivery can repair. Carrying the answer on
   * the document itself lets the expiry write TEST it, in the same atomic update that performs it.
   *
   * Written by the store whenever a period is recorded, before the period row itself, so the
   * invariant is "a recorded period implies this is set" and never the other way round.
   */
  firstPaymentAt: string | null;
  /**
   * Set when we cancelled this customer's mandate at the provider and then discovered they had
   * paid — the one outcome of the expiry path that cannot be prevented, only detected.
   *
   * WHY IT IS A STORED FIELD AND NOT A LOG LINE. The cancellation is a side effect at another
   * company; no database filter reaches it, so no amount of narrowing the read-then-cancel window
   * closes it. What CAN be done is notice afterwards and say so durably: a row that reads "we
   * cancelled a mandate for a customer who had paid" is something an operator can act on, and
   * silence is not. The subscription is deliberately left live and un-expired when this is set —
   * a blocked signup is recoverable, a paying customer quietly unbilled is a support incident.
   */
  mandateCancelledInErrorAt: string | null;
  /** Staging/sandbox row. Never mixed into revenue, never given a live invoice series. */
  isTest: boolean;
};

/**
 * Request payload for `billing.subscription.create`.
 *
 * Idempotent on `subscriptionId`, which the caller supplies: a Veyviz-owned id, never a provider
 * reference. A retried signup must land on the one subscription it already created rather than a
 * second one the customer would then be billed for twice.
 */
export type BillingSubscriptionCreateRequest = {
  tenantId: string;
  subscriptionId: string;
  planId: string;
  planVersion: number;
  billingCadence: 'monthly' | 'yearly';
  pinnedRateCardVersion: number;
  /** ISO-8601. The first period, which is `incomplete` until a payment is recorded against it. */
  currentPeriodStart: string;
  currentPeriodEnd: string;
};

export type BillingSubscriptionCreateResponse =
  | {
      status: 'created';
      subscription: BillingSubscriptionRecord;
      /**
       * Where to send the customer to approve the mandate — the second customer interaction pack
       * 13 § 11 describes, minutes to hours after checkout. `null` when the provider needs no
       * interactive approval.
       *
       * WITHOUT THIS FIELD THE COMMAND WAS AN INTERNAL INSERT AND NOTHING MORE: it created a row
       * nobody could pay against, because no mandate existed anywhere and the customer was never
       * sent to make one.
       */
      authorizationUrl: string | null;
    }
  /** The same `subscriptionId` already exists for this tenant. A retry, not an error. */
  | {
      status: 'exists';
      subscription: BillingSubscriptionRecord;
      authorizationUrl: string | null;
    }
  | { status: 'refused'; reason: string };

/** Request payload for `billing.subscription.get`. Tenant-scoped: there is no cross-tenant read. */
export type BillingSubscriptionGetRequest = {
  tenantId: string;
  subscriptionId: string;
};

/**
 * Three outcomes, mandatory, per pack 13 § 6. `unresolved` is NOT an error and NOT "no plan": the
 * caller serves last-known-good, says the check is unavailable, retries and alarms. Returning
 * `notFound` where the store was unreachable is the RCA class-2 defect this union exists to make
 * unrepresentable.
 */
export type BillingSubscriptionGetResponse =
  | { status: 'resolved'; subscription: BillingSubscriptionRecord }
  | { status: 'notFound' }
  | { status: 'unresolved'; reason: string };

/**
 * Request payload for `billing.provider-event.apply` — the ONLY path that may activate or renew a
 * subscription (pack 13 § 12: never trust a redirect).
 *
 * The raw body crosses as base64 because signature verification happens on the exact bytes the
 * provider signed, BEFORE parsing. A JSON round-trip through the RPC envelope would re-serialise
 * key order and whitespace and every signature would fail — or, worse, someone would "fix" it by
 * verifying the re-serialised form, which verifies nothing.
 */
export type BillingProviderEventApplyRequest = {
  tenantId: string;
  provider: BillingPaymentProviderMode;
  rawBodyBase64: string;
  headers: Record<string, string>;
};

export type BillingProviderEventApplyResponse = {
  /**
   * `applied` — the state moved. `duplicate` — this exact provider event was already recorded;
   * a no-op and a SUCCESS, because a retrying provider must not be told it failed. `stale` — the
   * event is older than one already applied. `conflict` — another writer moved the aggregate
   * between our read and our write; nothing was applied and the caller SHOULD retry, which is why
   * it is distinguished from `refused`. `refused` — signature, replay window, or a transition the
   * machine does not allow; retrying will not help.
   */
  outcome: 'applied' | 'duplicate' | 'stale' | 'conflict' | 'refused';
  reason?: string;
  status?: BillingSubscriptionStatus;
};

/** Request payload for `billing.reconciliation.sweep` (pack 13 § 4, driver 2). */
export type BillingReconciliationSweepRequest = {
  tenantId: string;
  /** Bounded so one sweep cannot become the full-collection scan this design exists to avoid. */
  limit?: number;
};

export type BillingReconciliationSweepResponse = {
  examined: number;
  /** Subscriptions moved to `suspended_nonpayment` because their grace window elapsed. */
  stopped: number;
  /** Dunning notices that became due in this sweep and must now be delivered. */
  noticesDue: { subscriptionId: string; tenantId: string; noticeIndex: number }[];
  /**
   * Subscriptions the sweep deliberately did NOT move because the provider could not be asked.
   * A missing webhook is a question, never a verdict — an unreachable provider leaves the tenant
   * exactly where it is and raises this count for the alarm to read.
   */
  unreconciled: number;
};

/** Request payload for `billing.clock.advance`. Refused outside a sandbox environment. */
export type BillingClockAdvanceRequest = {
  tenantId: string;
  hours: number;
  reason: string;
};

export type BillingClockAdvanceResponse =
  | { status: 'advanced'; nowIso: string; offsetHours: number }
  | { status: 'refused'; reason: string };

/**
 * Every command this service owns. Mirrors `TENANCY_OWNER_COMMANDS`' shape so the generated
 * catalog and this list can be compared by eye.
 */
export const BILLING_OWNER_COMMANDS = [
  'billing.subscription.create',
  'billing.subscription.get',
  'billing.provider-event.apply',
  'billing.reconciliation.sweep',
  'billing.clock.advance',
] as const;

export type BillingOwnerCommand = (typeof BILLING_OWNER_COMMANDS)[number];
