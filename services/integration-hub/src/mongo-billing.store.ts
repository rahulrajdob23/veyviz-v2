/**
 * The mongoose half of `BillingStore`. It contains no transitions and no policy — every method
 * here does one of the two things a pure function cannot: make a write atomic, or make an insert
 * unique.
 */
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { BillingSubscriptionRecord } from '@veyviz/contracts/dist/billing-commands';
import { BILLING_PRODUCT_ON_STATUSES } from '@veyviz/contracts/dist/billing-commands';
import type { SubscriptionEntityFields } from './models/subscription.model';
import type { Model } from 'mongoose';
import type {
  BillingStore,
  CreateSubscriptionResult,
  InboxOutcome,
  InboxRecordResult,
} from './billing.service';
import { isLiveSubscriptionStatus, type SubscriptionState } from './domain/subscription-status';
import { ProviderEventInboxEntity } from './models/provider-event-inbox.model';
import { SubscriptionEntity } from './models/subscription.model';
import { SubscriptionPeriodEntity } from './models/subscription-period.model';

/** MongoDB's duplicate-key error. The unique indexes ARE the idempotency, so this is a success. */
const DUPLICATE_KEY = 11000;

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: number }).code === DUPLICATE_KEY
  );
}

/**
 * WHICH unique index refused the insert. Two can, and they mean opposite things: `subscriptionId`
 * means "this is a retry, read the winner back", while the tenant index means "this tenant already
 * has a live subscription, refuse". Treating them alike would answer a racing signup with someone
 * else's subscription.
 */
function duplicateKeyIsSubscriptionId(error: unknown): boolean {
  const pattern = (error as { keyPattern?: Record<string, unknown> })?.keyPattern;
  // No `keyPattern` at all (an older driver, or a wrapped error) is treated as the tenant case
  // deliberately: refusing a signup is recoverable, handing back another tenant's row is not.
  return Boolean(pattern && 'subscriptionId' in pattern);
}

function toRecord(document: SubscriptionEntity): BillingSubscriptionRecord {
  return {
    subscriptionId: document.subscriptionId,
    tenantId: document.tenantId,
    planId: document.planId,
    planVersion: document.planVersion,
    billingCadence: document.billingCadence,
    pinnedRateCardVersion: document.pinnedRateCardVersion,
    status: document.status,
    currentPeriodStart: document.currentPeriodStart.toISOString(),
    currentPeriodEnd: document.currentPeriodEnd.toISOString(),
    graceEndsAt: document.graceEndsAt ? document.graceEndsAt.toISOString() : null,
    dunningNoticesRaised: document.dunningNoticesRaised,
    provider: document.provider as BillingSubscriptionRecord['provider'],
    providerSubscriptionRef: document.providerSubscriptionRef,
    mandateState: document.mandateState,
    providerMandateRef: document.providerMandateRef,
    revokedMandateRef: document.revokedMandateRef,
    cancelAtPeriodEnd: document.cancelAtPeriodEnd,
    lastAppliedEventAt: document.lastAppliedEventAt
      ? document.lastAppliedEventAt.toISOString()
      : null,
    firstPaymentAt: document.firstPaymentAt ? document.firstPaymentAt.toISOString() : null,
    mandateCancelledInErrorAt: document.mandateCancelledInErrorAt
      ? document.mandateCancelledInErrorAt.toISOString()
      : null,
    version: document.version,
    isTest: document.isTest,
  };
}

/** The inverse of `toRecord`: ISO strings back to the Date columns the schema declares. */
function toDocument(record: BillingSubscriptionRecord): SubscriptionEntityFields {
  return {
    subscriptionId: record.subscriptionId,
    tenantId: record.tenantId,
    planId: record.planId,
    planVersion: record.planVersion,
    billingCadence: record.billingCadence,
    pinnedRateCardVersion: record.pinnedRateCardVersion,
    status: record.status,
    currentPeriodStart: new Date(record.currentPeriodStart),
    currentPeriodEnd: new Date(record.currentPeriodEnd),
    graceEndsAt: record.graceEndsAt ? new Date(record.graceEndsAt) : null,
    dunningNoticesRaised: record.dunningNoticesRaised,
    provider: record.provider,
    providerSubscriptionRef: record.providerSubscriptionRef,
    mandateState: record.mandateState,
    providerMandateRef: record.providerMandateRef,
    revokedMandateRef: record.revokedMandateRef,
    cancelAtPeriodEnd: record.cancelAtPeriodEnd,
    lastAppliedEventAt: record.lastAppliedEventAt ? new Date(record.lastAppliedEventAt) : null,
    firstPaymentAt: record.firstPaymentAt ? new Date(record.firstPaymentAt) : null,
    mandateCancelledInErrorAt: record.mandateCancelledInErrorAt
      ? new Date(record.mandateCancelledInErrorAt)
      : null,
    liveSubscription: isLiveSubscriptionStatus(record.status),
    version: record.version,
    isTest: record.isTest,
    sweepLeaseExpiresAt: null,
    sweepLeaseHolder: null,
  };
}

@Injectable()
export class MongoBillingStore implements BillingStore {
  constructor(
    @InjectModel(SubscriptionEntity.name)
    private readonly subscriptions: Model<SubscriptionEntity>,
    @InjectModel(SubscriptionPeriodEntity.name)
    private readonly periods: Model<SubscriptionPeriodEntity>,
    @InjectModel(ProviderEventInboxEntity.name)
    private readonly inbox: Model<ProviderEventInboxEntity>,
  ) {}

  async findSubscription(subscriptionId: string): Promise<BillingSubscriptionRecord | null> {
    const document = await this.subscriptions.findOne({ subscriptionId }).lean().exec();
    return document ? toRecord(document as unknown as SubscriptionEntity) : null;
  }

  async claimInboxEvent(row: {
    provider: string;
    providerEventId: string;
    tenantId: string;
    subscriptionId: string | null;
    kind: string;
    occurredAt: Date;
  }): Promise<InboxRecordResult> {
    // Upsert with `$setOnInsert` only: an existing row is returned untouched, so a redelivery
    // cannot overwrite the outcome of the attempt that already ran. `new: false` returns the
    // PRE-existing document, and `null` therefore means "this call inserted it".
    const existing = await this.inbox
      .findOneAndUpdate(
        { provider: row.provider, providerEventId: row.providerEventId },
        { $setOnInsert: { ...row, outcome: 'received', reason: null } },
        { upsert: true, new: false },
      )
      .lean()
      .exec();

    if (!existing) return { state: 'claimed' };
    const outcome = (existing as unknown as ProviderEventInboxEntity).outcome as InboxOutcome;
    return outcome === 'received' ? { state: 'unfinished' } : { state: 'settled', outcome };
  }

  async settleInboxEvent(
    provider: string,
    providerEventId: string,
    outcome: InboxOutcome,
    reason: string | null,
  ): Promise<void> {
    await this.inbox.updateOne({ provider, providerEventId }, { $set: { outcome, reason } }).exec();
  }

  /**
   * COMPARE AND SET. The version is in the FILTER, not merely incremented in the update, so a
   * second writer whose read is stale matches nothing and modifies nothing. `modifiedCount` alone
   * is not the test — a write that sets identical values reports 0 modified — so `matchedCount` is
   * what decides, and matching is exactly "the row is still at the version I read".
   */
  async saveSubscriptionState(
    subscriptionId: string,
    next: SubscriptionState,
    expectedVersion: number,
  ): Promise<boolean> {
    const result = await this.subscriptions
      .updateOne(
        { subscriptionId, version: expectedVersion },
        {
          $set: {
            status: next.status,
            currentPeriodStart: new Date(next.currentPeriodStart),
            currentPeriodEnd: new Date(next.currentPeriodEnd),
            graceEndsAt: next.graceEndsAt ? new Date(next.graceEndsAt) : null,
            dunningNoticesRaised: next.dunningNoticesRaised,
            mandateState: next.mandateState,
            providerMandateRef: next.providerMandateRef,
            revokedMandateRef: next.revokedMandateRef,
            cancelAtPeriodEnd: next.cancelAtPeriodEnd,
            lastAppliedEventAt: next.lastAppliedEventAt ? new Date(next.lastAppliedEventAt) : null,
            providerSubscriptionRef: next.providerSubscriptionRef,
            // Maintained on every state write, from the SAME function the lookup uses. A status
            // that moves to finished without this releasing the tenant's slot would leave the
            // customer unable to ever subscribe again.
            liveSubscription: isLiveSubscriptionStatus(next.status),
          },
          $inc: { version: 1 },
        },
      )
      .exec();
    return result.matchedCount === 1;
  }

  /**
   * The expiry write, with its precondition IN THE FILTER.
   *
   * `firstPaymentAt: null` is the whole point: an expiry that read "nothing paid" and then wrote is
   * two operations, and a payment landing between them wins the read and loses the write, leaving a
   * paid period beside a terminal `incomplete_expired` that no redelivery can repair. Here the
   * condition and the decision are one update, so the loser of that race simply matches nothing.
   */
  async expireAbandonedSubscription(
    subscriptionId: string,
    next: SubscriptionState,
    expectedVersion: number,
  ): Promise<boolean> {
    const result = await this.subscriptions
      .updateOne(
        { subscriptionId, version: expectedVersion, firstPaymentAt: null },
        {
          $set: {
            status: next.status,
            liveSubscription: isLiveSubscriptionStatus(next.status),
            lastAppliedEventAt: next.lastAppliedEventAt ? new Date(next.lastAppliedEventAt) : null,
          },
          $inc: { version: 1 },
        },
      )
      .exec();
    return result.matchedCount === 1;
  }

  /**
   * Record that a mandate was cancelled for a customer who had paid.
   *
   * VERSIONLESS, like the payment marker and for the same reason: it is a fact about something that
   * already happened at another company, not a state transition, so it must land regardless of what
   * else is writing to the row. `$min` in a pipeline so the FIRST such incident is the one kept.
   */
  async markMandateCancelledInError(subscriptionId: string, at: Date): Promise<void> {
    await this.subscriptions
      .updateOne({ subscriptionId }, [
        { $set: { mandateCancelledInErrorAt: { $min: ['$mandateCancelledInErrorAt', at] } } },
      ])
      .exec();
  }

  async createSubscription(record: BillingSubscriptionRecord): Promise<CreateSubscriptionResult> {
    try {
      await this.subscriptions.create(toDocument(record));
      return { state: 'created', subscription: record };
    } catch (error) {
      // The unique indexes are what make this correct under concurrency, not the read the service
      // does first: two simultaneous signups both read nothing and both insert, and exactly one of
      // them is refused. WHICH index refused decides what that means.
      if (!isDuplicateKeyError(error)) throw error;
      if (!duplicateKeyIsSubscriptionId(error)) {
        // The partial unique index on `{tenantId}` where `liveSubscription: true`. This tenant
        // already holds a live subscription — the read-then-insert check lost the race.
        return { state: 'tenantConflict' };
      }
      const existing = await this.findSubscription(record.subscriptionId);
      if (!existing) throw error;
      return { state: 'exists', subscription: existing };
    }
  }

  async findLiveSubscriptionForTenant(tenantId: string): Promise<BillingSubscriptionRecord | null> {
    // "Live" is anything not finished. An `incomplete` row counts, so an abandoned signup would
    // block the customer forever — the create path EXPIRES it once its authorization window has
    // elapsed rather than excluding it here, because excluding it would let a tenant accumulate
    // unpaid duplicates by retrying signup with a fresh id.
    const document = await this.subscriptions
      .findOne({
        // The SAME predicate the partial unique index is built on, so the lookup and the constraint
        // cannot disagree about which rows hold the slot.
        tenantId,
        liveSubscription: true,
      })
      .lean()
      .exec();
    return document ? toRecord(document as unknown as SubscriptionEntity) : null;
  }

  async recordPeriod(row: {
    subscriptionId: string;
    tenantId: string;
    periodStart: Date;
    periodEnd: Date;
    amountMinor: number;
    currency: string;
    isTest: boolean;
    providerEventId: string;
  }): Promise<boolean> {
    // THE MARKER FIRST, AND OUTSIDE THE COMPARE-AND-SET. It carries no version, so it cannot lose a
    // race — it is a fact about the past, not a state transition, and it must land even when the
    // state write that follows loses.
    //
    // A PIPELINE UPDATE, NOT THE `$min` UPDATE OPERATOR, and the difference is the whole
    // correctness of the expiry guard. The update operator `$min` keeps the LOWER value by BSON
    // ordering, and BSON orders Null BELOW Date — so `$min` with a Date against a stored `null`
    // does NOTHING, the marker stays null, the expiry filter still matches, and a paying customer
    // is expired anyway. That is precisely the bug this marker exists to prevent.
    //
    // Aggregation `$min` IGNORES null and missing instead of ordering them, so this one expression
    // is correct in all three states: unset -> set, null -> set, earlier Date -> kept. Requires
    // MongoDB 4.2+ for pipeline updates, which every server this chart deploys is well beyond.
    await this.subscriptions
      .updateOne({ subscriptionId: row.subscriptionId }, [
        { $set: { firstPaymentAt: { $min: ['$firstPaymentAt', row.periodStart] } } },
      ])
      .exec();

    try {
      await this.periods.create(row);
      return true;
    } catch (error) {
      // E11000 IS SUCCESS HERE, and only here: the unique index on `{subscriptionId, periodStart}`
      // refusing a second insert is exactly what "idempotent per period" means. Every other error
      // rethrows — swallowing a write failure and calling it idempotency is how a memory state
      // advances over a write that did not happen.
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  }

  async leaseDueSubscriptions(input: {
    tenantId: string;
    now: Date;
    limit: number;
    holder: string;
    leaseMs: number;
  }): Promise<BillingSubscriptionRecord[]> {
    const leased: BillingSubscriptionRecord[] = [];
    const leaseUntil = new Date(input.now.getTime() + input.leaseMs);

    for (let taken = 0; taken < input.limit; taken += 1) {
      // One `findOneAndUpdate` per subscription is what makes the claim atomic: two sweepers
      // running the same query cannot both win the same document. The query is the indexed pair
      // from pack 13 § 4 plus the lease predicate — never a scan, never a `distinct()`.
      const claimed = await this.subscriptions
        .findOneAndUpdate(
          {
            tenantId: input.tenantId,
            status: { $in: [...BILLING_PRODUCT_ON_STATUSES] },
            currentPeriodEnd: { $lte: input.now },
            $or: [{ sweepLeaseExpiresAt: null }, { sweepLeaseExpiresAt: { $lte: input.now } }],
          },
          { $set: { sweepLeaseExpiresAt: leaseUntil, sweepLeaseHolder: input.holder } },
          { new: true, sort: { currentPeriodEnd: 1 } },
        )
        .lean()
        .exec();

      if (!claimed) break;
      leased.push(toRecord(claimed as unknown as SubscriptionEntity));
    }

    return leased;
  }

  async releaseLease(subscriptionId: string, holder: string): Promise<void> {
    await this.subscriptions
      .updateOne(
        { subscriptionId, sweepLeaseHolder: holder },
        { $set: { sweepLeaseExpiresAt: null, sweepLeaseHolder: null } },
      )
      .exec();
  }
}
