/**
 * The billing service: the webhook intake and the reconciliation sweep — pack 13 § 4's two
 * independent drivers of the billing clock.
 *
 * THE STORE IS A PORT, and that is not an abstraction for its own sake: it has two
 * implementations (mongoose, and the in-memory fake the specs drive), and without it the intake's
 * idempotency and the sweep's leasing are only testable against a live MongoDB, which means in
 * practice they are not tested at all. Everything the port does is one of two things Mongo can do
 * that a pure function cannot — make a write atomic, and make an insert unique. No transition
 * lives below this line; they all live in `subscription-status.ts`.
 */
import { BILLING_AUTHORIZATION_WINDOW_HOURS } from '@veyviz/contracts/dist/billing-commands';
import type {
  BillingPaymentProviderMode,
  BillingProviderEventApplyResponse,
  BillingReconciliationSweepResponse,
  BillingSubscriptionCreateRequest,
  BillingSubscriptionCreateResponse,
  BillingSubscriptionRecord,
} from '@veyviz/contracts/dist/billing-commands';
import type {
  RecurringPaymentCancellationInput,
  RecurringPaymentCancellationResult,
  RecurringPaymentEvent,
  RecurringPaymentSubscriptionInput,
  RecurringPaymentSubscriptionSnapshot,
} from '@veyviz/shared/dist/domain/integration-providers';
import type { BillingClock } from './domain/billing-clock';
import {
  dueDunningNotices,
  transition,
  type SubscriptionState,
} from './domain/subscription-status';

export type InboxOutcome = 'received' | 'applied' | 'stale' | 'refused';

export type InboxRecordResult =
  /** No row existed; this caller owns the event. */
  | { state: 'claimed' }
  /** A previous attempt claimed it and never finished. Re-process — see the note at the call site. */
  | { state: 'unfinished' }
  /** Already processed to a terminal outcome. */
  | { state: 'settled'; outcome: InboxOutcome };

export interface BillingStore {
  findSubscription(subscriptionId: string): Promise<BillingSubscriptionRecord | null>;
  claimInboxEvent(row: {
    provider: string;
    providerEventId: string;
    tenantId: string;
    subscriptionId: string | null;
    kind: string;
    occurredAt: Date;
  }): Promise<InboxRecordResult>;
  settleInboxEvent(
    provider: string,
    providerEventId: string,
    outcome: InboxOutcome,
    reason: string | null,
  ): Promise<void>;
  /**
   * COMPARE AND SET. Returns false when another writer moved the aggregate since `expectedVersion`
   * was read, and the caller must then re-read rather than overwrite.
   *
   * Inbox uniqueness and period uniqueness do NOT serialize this: they protect "one event applied
   * once" and "one period paid once", which are different questions. Two distinct events — an older
   * renewal and a newer failure — can read identical state, both pass the staleness check against
   * the state they read, and the second write silently discards the first.
   */
  saveSubscriptionState(
    subscriptionId: string,
    next: SubscriptionState,
    expectedVersion: number,
  ): Promise<boolean>;
  /**
   * Insert, guarded by TWO unique indexes that mean opposite things. `exists` is the same
   * `subscriptionId` — a retry, not an error. `tenantConflict` is the partial unique index on the
   * tenant's live slot, which the service's read-then-insert check lost a race to.
   */
  createSubscription(record: BillingSubscriptionRecord): Promise<CreateSubscriptionResult>;
  /** Any subscription for this tenant that is not finished. Used to refuse a second one. */
  findLiveSubscriptionForTenant(tenantId: string): Promise<BillingSubscriptionRecord | null>;
  /**
   * The expiry write, with its precondition IN THE FILTER: it must refuse when any payment has been
   * recorded. A separate "has anything been paid?" read followed by this write is two operations,
   * and a payment landing between them wins the read and loses the write.
   */
  expireAbandonedSubscription(
    subscriptionId: string,
    next: SubscriptionState,
    expectedVersion: number,
  ): Promise<boolean>;
  /**
   * Record that a mandate was cancelled at the provider and the expiry was then refused — the one
   * outcome of that path which can be detected but not prevented. Versionless, like the payment
   * marker: a fact about the past, not a state transition.
   *
   * IT DOES NOT MEAN THE CUSTOMER PAID. It is written on every refusal after a cancellation,
   * including one caused by a moved version with no payment anywhere near it. That is deliberate —
   * a false positive costs an operator one check, a false negative costs a customer who silently
   * stops being billed — but it makes this a flag for INVESTIGATION, never a proof of payment.
   */
  markMandateCancelledInError(subscriptionId: string, at: Date): Promise<void>;
  /** Idempotent on `{subscriptionId, periodStart}`. Returns false when the period already existed. */
  recordPeriod(row: {
    subscriptionId: string;
    tenantId: string;
    periodStart: Date;
    periodEnd: Date;
    amountMinor: number;
    currency: string;
    isTest: boolean;
    providerEventId: string;
  }): Promise<boolean>;
  /**
   * `{status: {$in: [...]}, currentPeriodEnd: {$lte: now}}` served by the compound index, leased
   * so two sweepers cannot pick up the same subscription.
   */
  leaseDueSubscriptions(input: {
    tenantId: string;
    now: Date;
    limit: number;
    holder: string;
    leaseMs: number;
  }): Promise<BillingSubscriptionRecord[]>;
  releaseLease(subscriptionId: string, holder: string): Promise<void>;
}

/** What the sweep needs from a provider. Only reconcilable adapters can drive driver 2. */
export interface BillingProviderPort {
  /**
   * Create the subscription AT THE PROVIDER and get back the mandate the customer must approve.
   *
   * WITHOUT THIS THE CREATE COMMAND WAS AN INTERNAL INSERT AND NOTHING MORE. It wrote a row, and
   * no mandate existed anywhere for anyone to pay against — so the only way a payment could ever
   * arrive was for a test to hand-inject a signed event that no provider had been asked to send.
   */
  createSubscription(input: RecurringPaymentSubscriptionInput): Promise<{
    providerSubscriptionRef: string;
    providerMandateRef: string;
    authorizationUrl?: string;
  }>;
  /**
   * Cancel at the provider. Called before an abandoned signup releases its tenant's slot, because
   * the mandate lives there and a released slot plus a live mandate is a double charge.
   */
  cancelSubscription(
    input: RecurringPaymentCancellationInput,
  ): Promise<RecurringPaymentCancellationResult>;
  getSubscription(input: {
    providerSubscriptionRef: string;
  }): Promise<RecurringPaymentSubscriptionSnapshot>;
  verifySignedWebhook(
    rawBody: Uint8Array,
    headers: Record<string, string>,
    now: Date,
  ):
    | {
        ok: true;
        event: RecurringPaymentEvent;
        providerEventId: string;
        /**
         * The provider's SIGNED timestamp. Load-bearing for `subscription_created`, which carries
         * no timestamp of its own: stamping local arrival time instead let a delayed first delivery
         * — still inside the replay window — sort after a revocation and clear it.
         */
        signedAtIso: string;
      }
    | { ok: false; reason: string };
}

export type CreateSubscriptionResult =
  | { state: 'created'; subscription: BillingSubscriptionRecord }
  | { state: 'exists'; subscription: BillingSubscriptionRecord }
  | { state: 'tenantConflict' };

export const BILLING_SWEEP_DEFAULT_LIMIT = 200;
export const BILLING_SWEEP_LEASE_MS = 60_000;

function stateOf(record: BillingSubscriptionRecord): SubscriptionState {
  return {
    status: record.status,
    currentPeriodStart: record.currentPeriodStart,
    currentPeriodEnd: record.currentPeriodEnd,
    graceEndsAt: record.graceEndsAt,
    dunningNoticesRaised: record.dunningNoticesRaised,
    mandateState: record.mandateState,
    providerSubscriptionRef: record.providerSubscriptionRef,
    providerMandateRef: record.providerMandateRef,
    revokedMandateRef: record.revokedMandateRef,
    cancelAtPeriodEnd: record.cancelAtPeriodEnd,
    lastAppliedEventAt: record.lastAppliedEventAt,
  };
}

export class BillingService {
  /**
   * When the sweep last completed. Pack 13 § 4: "its health probe reports 'last successful sweep
   * at T' — a billing clock that stops is invisible otherwise, which is exactly how a 5 KB nightly
   * backup went unnoticed for twelve days here."
   *
   * PER-POD AND IN MEMORY, stated rather than implied: a restarted pod reports null until its
   * first sweep, so the deep check reads `warn`, not `fail`, on a null. Making it durable means a
   * row nothing else needs; the honest weaker signal is worth more than a stronger false one.
   */
  private lastSweepAt: Date | null = null;

  get lastSuccessfulSweepAt(): Date | null {
    return this.lastSweepAt;
  }

  constructor(
    private readonly store: BillingStore,
    private readonly provider: BillingProviderPort,
    private readonly clock: BillingClock,
    /**
     * WHICH adapter this process is running, taken from configuration and NOT from the request.
     * The inbox is keyed on `{provider, providerEventId}`, and the provider half used to arrive in
     * the RPC payload — which the HMAC does not cover. One genuine signed envelope could therefore
     * be replayed under arbitrary provider labels, each one claiming a separate inbox row and each
     * one applying.
     */
    private readonly providerId: BillingPaymentProviderMode = 'sandbox',
    private readonly sweeperId = `billing-${process.pid}`,
  ) {}

  /**
   * The creation path. Without it this service can bill a customer who is already in its database
   * and there is no way for one to get there — which is the difference between "billing is built"
   * and "billing cannot onboard anyone".
   *
   * A new subscription starts `incomplete`: it exists, it is owed a first payment, and no product
   * is on. Only a signature-verified payment moves it (pack 13 § 12), so creation is deliberately
   * NOT an activation.
   */
  async createSubscription(
    request: BillingSubscriptionCreateRequest,
  ): Promise<BillingSubscriptionCreateResponse> {
    if (Date.parse(request.currentPeriodEnd) <= Date.parse(request.currentPeriodStart)) {
      return { status: 'refused', reason: 'the first period must end after it starts' };
    }

    const existing = await this.store.findSubscription(request.subscriptionId);
    if (existing) {
      // Idempotent on the id the CALLER owns. A retried signup lands on the subscription it already
      // created; it does not create a second one the customer would then be billed for twice.
      const owned = this.requireTenant(existing, request.tenantId);
      if (!owned) {
        return { status: 'refused', reason: 'that subscription id belongs to another tenant' };
      }
      // A retry whose provider call never landed must still get its mandate, or the customer is
      // left with a row and nowhere to pay.
      return this.withProviderSubscription(owned, 'exists');
    }

    const live = await this.store.findLiveSubscriptionForTenant(request.tenantId);
    if (live) {
      const outcome = await this.expireAbandonedSignup(live);
      if (outcome === 'cancelled-in-error') {
        // NAMED SEPARATELY because it is not the ordinary "your old signup is still open"
        // refusal: this customer's mandate was cancelled at the provider and the expiry then
        // refused. The durable marker is what an operator queries; this is what the caller sees.
        //
        // EVIDENCE-NEUTRAL, DELIBERATELY. It used to state that a payment had already been
        // recorded, and that is not knowable here: the marker is written on EVERY refusal after a
        // cancellation, including one caused by a moved version rather than a payment, and
        // including a refused transition where no payment exists at all. A sentence a human acts on
        // must not assert a fact the code has not established — telling an operator to re-establish
        // a mandate for a customer who never paid is the wrong repair, confidently worded.
        return {
          status: 'refused',
          reason:
            `subscription ${live.subscriptionId} needs operator attention: its mandate was ` +
            'cancelled at the payment provider and the expiry was then refused. Check whether a ' +
            'payment was recorded before deciding whether to restore it or expire it.',
        };
      }
      if (outcome === 'held') {
        return {
          status: 'refused',
          reason: `tenant already holds subscription ${live.subscriptionId} in ${live.status}`,
        };
      }
    }

    const record: BillingSubscriptionRecord = {
      subscriptionId: request.subscriptionId,
      tenantId: request.tenantId,
      planId: request.planId,
      planVersion: request.planVersion,
      billingCadence: request.billingCadence,
      pinnedRateCardVersion: request.pinnedRateCardVersion,
      status: 'incomplete',
      currentPeriodStart: request.currentPeriodStart,
      currentPeriodEnd: request.currentPeriodEnd,
      graceEndsAt: null,
      dunningNoticesRaised: 0,
      provider: this.providerId,
      providerSubscriptionRef: null,
      mandateState: 'pending_customer_approval',
      providerMandateRef: null,
      revokedMandateRef: null,
      cancelAtPeriodEnd: false,
      lastAppliedEventAt: null,
      firstPaymentAt: null,
      mandateCancelledInErrorAt: null,
      version: 1,
      // A sandbox cell settles INR 0 as paid, so every row it creates is a test row. Derived from
      // the adapter rather than supplied by the caller: a caller-supplied flag is a caller-supplied
      // exemption from revenue reporting.
      isTest: this.providerId === 'sandbox',
    };

    // THE INDEXES ARE THE GUARD; the reads above only make the common retry cheap. Two concurrent
    // signups both read nothing and both insert, and exactly one is refused.
    const created = await this.store.createSubscription(record);
    if (created.state === 'tenantConflict') {
      return {
        status: 'refused',
        reason: 'tenant already holds a live subscription',
      };
    }
    // RECHECKED AFTER THE READ-BACK, not merely before it. On a duplicate `subscriptionId` the
    // store re-reads the WINNER's row, and two tenants racing on the same caller-supplied id would
    // otherwise hand one of them the other's subscription. Tenant isolation is the boundary this
    // product is built on; a race is not an exemption from it.
    const owned = this.requireTenant(created.subscription, request.tenantId);
    if (!owned) {
      return { status: 'refused', reason: 'that subscription id belongs to another tenant' };
    }
    return this.withProviderSubscription(owned, created.state === 'created' ? 'created' : 'exists');
  }

  /** One place, so no read-back anywhere can forget it. */
  private requireTenant(
    record: BillingSubscriptionRecord,
    tenantId: string,
  ): BillingSubscriptionRecord | null {
    return record.tenantId === tenantId ? record : null;
  }

  /**
   * Ask the provider to create the subscription, and remember its handle.
   *
   * Idempotent on `subscriptionId`, which is also the provider idempotency key, so a retry after a
   * lost response converges on the same provider subscription rather than a second one. The row is
   * inserted BEFORE this runs: a provider call that succeeds while its response is lost then has a
   * row to attach to, which is recoverable, rather than a mandate nothing in our database knows
   * about, which is not.
   */
  private async withProviderSubscription(
    record: BillingSubscriptionRecord,
    state: 'created' | 'exists',
  ): Promise<BillingSubscriptionCreateResponse> {
    if (record.providerSubscriptionRef) {
      // The provider subscription already exists. RE-ASK ANYWAY when the mandate is still waiting
      // for the customer, because otherwise a customer who closed the payment tab has a row, a
      // mandate and nowhere to go — the retry would answer `exists` with `authorizationUrl: null`
      // and the signup would be unfinishable. The provider call is idempotent on the same key, so
      // this returns the same subscription rather than a second one.
      if (record.status !== 'incomplete' || record.mandateState !== 'pending_customer_approval') {
        return { status: state, subscription: record, authorizationUrl: null };
      }
      try {
        const resumed = await this.provider.createSubscription(
          this.providerSubscriptionInput(record),
        );
        return {
          status: state,
          subscription: record,
          authorizationUrl: resumed.authorizationUrl ?? null,
        };
      } catch {
        // The row is intact and the customer can retry; answering with no URL is honest.
        return { status: state, subscription: record, authorizationUrl: null };
      }
    }

    let provider: Awaited<ReturnType<BillingProviderPort['createSubscription']>>;
    try {
      provider = await this.provider.createSubscription(this.providerSubscriptionInput(record));
    } catch (error) {
      // The row exists and the customer has no mandate. Retrying the same create converges, so this
      // is a refusal the caller can act on rather than a half-built subscription reported as ready.
      return {
        status: 'refused',
        reason: `the payment provider could not create the subscription: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      };
    }

    const next = stateOf(record);
    next.providerSubscriptionRef = provider.providerSubscriptionRef;
    next.providerMandateRef = provider.providerMandateRef;
    const saved = await this.store.saveSubscriptionState(
      record.subscriptionId,
      next,
      record.version,
    );
    if (!saved) {
      return { status: 'refused', reason: 'the subscription was modified concurrently; retry' };
    }

    return {
      status: state,
      subscription: { ...record, ...next, version: record.version + 1 },
      authorizationUrl: provider.authorizationUrl ?? null,
    };
  }

  /** One shape, so the create and the resume cannot ask the provider two different questions. */
  private providerSubscriptionInput(
    record: BillingSubscriptionRecord,
  ): RecurringPaymentSubscriptionInput {
    return {
      tenantId: record.tenantId,
      subscriptionId: record.subscriptionId,
      planId: record.planId,
      cadence: record.billingCadence,
      // The mandate CEILING, not a charge. The bill is computed per camera per month, so the
      // amount is not known here; the mandate authorises up to this much per debit.
      amountMinor: 0,
      currency: 'INR',
      description: `Veyviz ${record.planId} (${record.billingCadence})`,
      customerReference: record.tenantId,
      mandate: { maxAmountMinor: 0, currency: 'INR', expiresAt: record.currentPeriodEnd },
      returnUrl: '',
      // Idempotent at the provider, so a retry converges on one subscription rather than a second.
      idempotencyKey: record.subscriptionId,
    };
  }

  /**
   * An `incomplete` subscription past its authorization window releases the tenant's slot.
   *
   * WITHOUT THIS A CUSTOMER WHO ABANDONS A SIGNUP IS BLOCKED FOREVER: `incomplete` counts as live,
   * every fresh id is refused against it, and nothing else in the service ever moves it —
   * `authorization_window_elapsed` existed in the machine with no caller, and the sweep leases only
   * product-on statuses, which `incomplete` is not. Done here, at the point the customer is
   * actually blocked, rather than as a second sweep lane nothing would exercise.
   */
  private async expireAbandonedSignup(
    live: BillingSubscriptionRecord,
  ): Promise<'expired' | 'held' | 'cancelled-in-error'> {
    if (live.status !== 'incomplete') return 'held';
    const now = this.clock.now();
    const expiresAt =
      Date.parse(live.currentPeriodStart) + BILLING_AUTHORIZATION_WINDOW_HOURS * 3_600_000;
    if (now.getTime() < expiresAt) return 'held';

    // NO SEPARATE "HAS ANYTHING BEEN PAID?" READ. It used to live here, and it was two operations:
    // a payment landing between the read and the write won the read and lost the write, leaving a
    // paid period beside a terminal `incomplete_expired` that no redelivery could repair, with the
    // tenant's slot released. The condition now lives in the expiry write's own filter.

    // THE PAYMENT GUARD RUNS BEFORE THE PROVIDER IS TOUCHED. Cancelling is an irreversible external
    // side effect, and the atomic filter below can only refuse the LOCAL write — so ordering the
    // cancel first meant a known-paid customer could have their mandate cancelled at the provider
    // and then correctly keep their local subscription: a paying customer, still live here, no
    // longer being billed there, and nothing anywhere saying so.
    //
    // This read is NOT the race guard — the filter on the expiry write still is, and still has to
    // be, because a payment can land after this line. This is about not doing something
    // irreversible on evidence we already hold.
    if (live.firstPaymentAt || live.mandateCancelledInErrorAt) return 'held';

    // CANCEL AT THE PROVIDER BEFORE RELEASING THE SLOT, or refuse to release it.
    //
    // The mandate lives at the provider, not here. Releasing the slot while that mandate is still
    // active lets the customer start a second signup and end up with TWO live mandates for one
    // customer — and the provider charges on both. Refusing to expire is the safe failure: the
    // customer is blocked from a second signup, which is annoying, rather than charged twice.
    let cancelledAtProvider = false;
    if (live.providerSubscriptionRef) {
      if (!(await this.cancelAtProvider(live))) return 'held';
      cancelledAtProvider = true;
    }

    // THE WINDOW THAT CANNOT BE CLOSED, AND THIS IS WHAT IS DONE ABOUT IT INSTEAD.
    //
    // A payment can land between the guard above and the cancellation — the cancellation is a side
    // effect at another company, and no database filter reaches it. Two rounds narrowed that window
    // without closing it, because narrowing cannot close it. So the goal is no longer prevention:
    // once a cancellation has been attempted, EVERY refusal below is treated as the detection
    // signal and recorded durably. A row that reads "we cancelled a mandate for a customer who had
    // paid" is something an operator can act on; the same situation with no record is a customer
    // who silently stops being billed. And the outcome is the recoverable one — the subscription
    // is NOT expired and the slot stays held.
    //
    // THERE IS NO SEPARATE RE-READ HERE, and there used to be. It checked the marker immediately
    // after cancelling, which the guarded write below already does — on the same marker and on
    // strictly more, since its filter also catches a moved version. The mutation sweep found it:
    // deleting the re-read changed no outcome, because every case it caught the write catches too.
    // A redundant round-trip on every expiry is worth deleting, not keeping for reassurance.

    const expired = transition(stateOf(live), {
      source: 'clock',
      occurredAt: now.toISOString(),
      transition: { kind: 'authorization_window_elapsed' },
    });
    if (expired.status !== 'applied') {
      return cancelledAtProvider ? this.recordCancelledInError(live.subscriptionId, now) : 'held';
    }
    // The precondition and the decision are ONE operation. A payment that landed since we read this
    // row has already set `firstPaymentAt`, so this matches nothing and the customer keeps their
    // subscription. It is the expiry that this closes — not the cancellation above, which no filter
    // can reach.
    const wrote = await this.store.expireAbandonedSubscription(
      live.subscriptionId,
      expired.next,
      live.version,
    );
    if (wrote) return 'expired';

    // THE GUARDED WRITE REFUSING AFTER A CANCELLATION IS ITSELF THE DETECTION SIGNAL, and treating
    // it as anything less is how the previous version lost this case: a payment landing after the
    // re-read above but before this write made the filter refuse, and execution fell through to a
    // generic "your old signup is still open" refusal with nothing recorded anywhere. The mandate
    // was cancelled, the customer had paid, and nobody could find out.
    //
    // DELIBERATELY CONSERVATIVE. The filter can also refuse because the version moved rather than
    // because a payment landed, so this can mark a subscription an operator then finds nothing
    // wrong with. A false positive costs one operator check; a false negative costs a paying
    // customer who silently stops being billed.
    return cancelledAtProvider ? this.recordCancelledInError(live.subscriptionId, now) : 'held';
  }

  /**
   * Record that a mandate was cancelled and the expiry then refused, and leave the subscription live
   * and un-expired — the recoverable direction.
   *
   * NOT A PROOF OF PAYMENT: the guarded write also refuses on a moved version, so this fires with no
   * money involved. An operator checks `firstPaymentAt` and the period rows before deciding whether
   * to restore the mandate or expire the row.
   */
  private async recordCancelledInError(
    subscriptionId: string,
    now: Date,
  ): Promise<'cancelled-in-error'> {
    await this.store.markMandateCancelledInError(subscriptionId, now);
    return 'cancelled-in-error';
  }

  /**
   * Cancel at the provider, and ASK IT rather than giving up when the cancel call fails.
   *
   * A failed cancel is not the same as an uncancelled subscription. The common failure is an
   * AMBIGUOUS one — the cancel landed and the response was lost — and without this the customer is
   * refused forever: every later signup attempt calls cancel again, gets the same failure, and is
   * told the slot is held. Asking the provider what it thinks converts that into recovery using a
   * method already on the port.
   *
   * A provider that is genuinely down, or that answers and still says the subscription is live,
   * still refuses. That is the correct default and it is the residual: see `l7-2.md`.
   */
  private async cancelAtProvider(live: BillingSubscriptionRecord): Promise<boolean> {
    const providerSubscriptionRef = live.providerSubscriptionRef;
    if (!providerSubscriptionRef) return true;
    try {
      const result = await this.provider.cancelSubscription({
        subscriptionId: live.subscriptionId,
        providerSubscriptionRef,
        effective: 'immediate',
        reason: 'authorization window elapsed without payment',
        // Idempotent, so retrying the same expiry converges rather than cancelling twice.
        idempotencyKey: `expire:${live.subscriptionId}`,
      });
      // `cancellation_pending` IS NOT CANCELLED. The contract offers both answers and they mean
      // different things: pending means the mandate is still live at the provider, so releasing the
      // tenant's slot on it lets the customer authorise a second mandate and be charged on both.
      // Discarding this distinction was a double charge with a successful-looking return value.
      return result.status === 'cancelled';
    } catch {
      // Reconcile against what the provider says, not against what our call returned.
      try {
        const snapshot = await this.provider.getSubscription({ providerSubscriptionRef });
        return !snapshot.live && snapshot.mandateState !== 'active';
      } catch {
        return false;
      }
    }
  }

  /**
   * TENANT-SCOPED, and the scope is applied HERE rather than left to the caller. A subscription id
   * is globally unique, so a read that keyed on it alone would answer any tenant's row to any
   * caller holding the shared internal token. Returning `null` on a tenant mismatch — rather than
   * a distinguishable "wrong tenant" — is deliberate: the two answers together confirm that a
   * guessed id exists.
   */
  async readSubscription(
    tenantId: string,
    subscriptionId: string,
  ): Promise<BillingSubscriptionRecord | null> {
    const record = await this.store.findSubscription(subscriptionId);
    if (!record || record.tenantId !== tenantId) return null;
    return record;
  }

  /**
   * The ONLY path that may activate or renew (pack 13 § 12: never trust a redirect). A customer
   * landing on a success URL reaches nothing in this class.
   */
  async applyProviderEvent(input: {
    tenantId: string;
    provider: string;
    rawBody: Uint8Array;
    headers: Record<string, string>;
  }): Promise<BillingProviderEventApplyResponse> {
    const now = this.clock.now();
    // The caller may SAY which provider sent this, but it does not get to decide. The adapter that
    // verifies the signature is the one this process is configured for, so an envelope labelled
    // otherwise cannot have been verified by it and is refused rather than quietly relabelled.
    if (input.provider !== this.providerId) {
      return {
        outcome: 'refused',
        reason: `this cell settles through '${this.providerId}', not '${input.provider}'`,
      };
    }

    const verified = this.provider.verifySignedWebhook(input.rawBody, input.headers, now);
    if (!verified.ok) {
      // NOTHING IS WRITTEN, DELIBERATELY, and this is the one place the pack's "write to the inbox
      // before any side effect" rule is not followed to the letter. A forged event carries no
      // trustworthy id, so the only key available to record it under is one the attacker chose —
      // and writing it would let anyone poison the idempotency table for events that have not
      // arrived yet. The refusal is RETURNED to the caller; it never becomes a state change.
      return { outcome: 'refused', reason: verified.reason };
    }

    const event = verified.event;
    const occurredAt = eventOccurredAt(event, verified.signedAtIso);

    // TENANT SCOPE, CHECKED AGAINST THE SIGNED BODY. The caller states a tenant and the provider
    // signed one. If they disagree, the request is refused rather than trusted in either
    // direction: an event routed to the wrong tenant's subscription is a cross-tenant write.
    if (event.tenantId !== input.tenantId) {
      return {
        outcome: 'refused',
        reason: 'the signed event names a different tenant than the request',
      };
    }

    const claim = await this.store.claimInboxEvent({
      provider: this.providerId,
      providerEventId: verified.providerEventId,
      tenantId: event.tenantId,
      subscriptionId: event.subscriptionId,
      kind: event.kind,
      occurredAt,
    });
    if (claim.state === 'settled') {
      // A retrying provider must be told success, not failure, or it retries forever.
      return { outcome: 'duplicate', reason: `already ${claim.outcome}` };
    }
    // `unfinished` falls through on purpose: a previous attempt claimed the event and died before
    // settling it. Treating that as a duplicate would silently drop a payment — the inbox row
    // would say the event was seen while nothing had moved. Re-processing is safe because every
    // side effect below is itself idempotent.

    const record = await this.store.findSubscription(event.subscriptionId);
    if (!record) {
      await this.settle(
        this.providerId,
        verified.providerEventId,
        'refused',
        'unknown subscription',
      );
      return { outcome: 'refused', reason: 'unknown subscription' };
    }
    if (record.tenantId !== event.tenantId) {
      await this.settle(this.providerId, verified.providerEventId, 'refused', 'tenant mismatch');
      return { outcome: 'refused', reason: 'the subscription belongs to a different tenant' };
    }

    // THE LEDGER ROW IS WRITTEN BEFORE THE TRANSITION IS CONSULTED, and it is written even when the
    // transition then refuses. A signature-verified `subscription_renewed` is EVIDENCE THAT MONEY
    // MOVED; whether our state machine likes it is a separate question with a separate answer.
    //
    // THIS IS WHAT MAKES THE MONEY OUTCOME INDEPENDENT OF ARRIVAL ORDER. Two events sharing a
    // provider timestamp — a cancellation and a renewal — used to produce two different MONEY
    // outcomes: renewal-first recorded the payment, cancellation-first refused the renewal before
    // any ledger write and the payment vanished with no trace. Both orders now record it. What
    // still depends on arrival order is the resulting STATUS, and that is a refund question with a
    // record behind it rather than a payment nobody can find.
    //
    // Also the safer crash order: a recorded payment with an un-advanced subscription is repaired
    // by the next delivery of the same event, whereas an advanced subscription with no record of
    // what paid for it is repaired by nothing. Idempotent on `{subscriptionId, periodStart}`.
    if (event.kind === 'subscription_renewed') {
      await this.store.recordPeriod({
        subscriptionId: event.subscriptionId,
        tenantId: event.tenantId,
        periodStart: new Date(event.periodStartsAt),
        periodEnd: new Date(event.periodEndsAt),
        amountMinor: event.amountMinor,
        currency: event.currency,
        isTest: record.isTest,
        providerEventId: verified.providerEventId,
      });
    }

    const result = transition(stateOf(record), {
      source: 'provider',
      occurredAt: occurredAt.toISOString(),
      event,
    });

    if (result.status === 'refused') {
      const outcome: InboxOutcome = result.code === 'stale_event' ? 'stale' : 'refused';
      await this.settle(this.providerId, verified.providerEventId, outcome, result.reason);
      return { outcome: outcome === 'stale' ? 'stale' : 'refused', reason: result.reason };
    }

    const saved = await this.store.saveSubscriptionState(
      event.subscriptionId,
      result.next,
      record.version,
    );
    if (!saved) {
      // Another writer moved the aggregate between our read and our write. Nothing was applied.
      // The inbox row is left at `received`, so a redelivery re-processes against fresh state
      // rather than being answered `duplicate` over a change that never happened.
      return {
        outcome: 'conflict',
        reason: 'the subscription was modified concurrently; retry',
      };
    }
    await this.settle(this.providerId, verified.providerEventId, 'applied', null);
    return { outcome: 'applied', status: result.next.status };
  }

  /**
   * Driver 2 — the safety net. Pack 13 § 4: "a missing webhook is not evidence of anything." It
   * must never silently keep a lapsed tenant active, and it must never suspend a paying customer
   * because our own listener dropped a message.
   */
  async sweep(input: {
    tenantId: string;
    limit?: number;
  }): Promise<BillingReconciliationSweepResponse> {
    const now = this.clock.now();
    const limit = Math.max(1, Math.min(input.limit ?? BILLING_SWEEP_DEFAULT_LIMIT, 1000));
    const due = await this.store.leaseDueSubscriptions({
      tenantId: input.tenantId,
      now,
      limit,
      holder: this.sweeperId,
      leaseMs: BILLING_SWEEP_LEASE_MS,
    });

    const response: BillingReconciliationSweepResponse = {
      examined: due.length,
      stopped: 0,
      noticesDue: [],
      unreconciled: 0,
    };

    for (const record of due) {
      try {
        // ASK THE PROVIDER FIRST, INCLUDING FOR A CUSTOMER ALREADY IN GRACE.
        //
        // This is the exact case reconciliation exists for, and it used to be unreachable: a
        // payment fails, the provider's own retry succeeds, the success webhook is lost, and the
        // loop short-circuited straight into the dunning ladder without ever asking — so a customer
        // who HAD paid was suspended when grace expired. The pure transition allowed reconciliation
        // from `past_due` all along; only the order of these two branches made it unreachable.
        const reconciliation = await this.tryReconcile(record, now);
        if (reconciliation === 'reconciled') continue;

        // CANNOT ASK IS NOT THE SAME AS HAS NOT PAID, and this is pack 13 § 4 in as many words:
        // "If the provider is unreachable, the subscription stays where it is, the failure is
        // recorded and alarmed, and the tenant is not touched."
        //
        // An earlier version of this let the ladder run through an outage, on the reasoning that a
        // customer's security system going dark unannounced is worse than a wrong suspension. That
        // reasoning is wrong, and the pack already settled it: advancing dunning on an outage means
        // suspending a customer who paid — their retry succeeded, the webhook was lost, and the
        // provider happened to be unreachable when the sweep ran. The notices are delayed by the
        // outage; nothing is lost, and the ladder resumes from the same `graceEndsAt` the moment we
        // can ask again, because the window is pinned to the original failure and not to the sweep.
        if (reconciliation === 'unreachable') {
          response.unreconciled += 1;
          continue;
        }

        if (record.status === 'past_due' && record.graceEndsAt) {
          // The provider ANSWERED and does not support advancing this subscription. The recorded
          // `renewal_failed` therefore stands and the ladder the owner decided on runs.
          const notices = dueDunningNotices(record.graceEndsAt, record.dunningNoticesRaised, now);
          const state = stateOf(record);

          let version = record.version;
          if (notices.length > 0) {
            for (const noticeIndex of notices) {
              response.noticesDue.push({
                subscriptionId: record.subscriptionId,
                tenantId: record.tenantId,
                noticeIndex,
              });
            }
            state.dunningNoticesRaised = record.dunningNoticesRaised + notices.length;
            if (!(await this.store.saveSubscriptionState(record.subscriptionId, state, version))) {
              response.unreconciled += 1;
              continue;
            }
            version += 1;
          }

          if (now.getTime() >= Date.parse(record.graceEndsAt)) {
            const stopped = transition(state, {
              source: 'clock',
              occurredAt: now.toISOString(),
              transition: { kind: 'grace_elapsed' },
            });
            if (
              stopped.status === 'applied' &&
              (await this.store.saveSubscriptionState(record.subscriptionId, stopped.next, version))
            ) {
              response.stopped += 1;
            }
          }
          continue;
        }

        // Not in grace, and the provider ANSWERED but did not advance it: due, examined, unsettled.
        // The unreachable case already `continue`d above, which is why no test is needed here for
        // it and why TypeScript narrows this branch to the answered case.
        response.unreconciled += 1;
      } catch {
        // THE PROVIDER IS UNREACHABLE, OR THE WRITE FAILED. The tenant is not touched in either
        // direction and the count the alarm reads goes up. An outage on our side or theirs is not
        // the customer's fault, and suspending a payer because a lookup threw is the defect this
        // whole driver exists to avoid.
        response.unreconciled += 1;
      } finally {
        await this.store.releaseLease(record.subscriptionId, this.sweeperId).catch(() => undefined);
      }
    }

    this.lastSweepAt = now;
    return response;
  }

  /**
   * Ask the provider whether this subscription is in fact paid up, and act only on its answer.
   *
   * `reconciled` — the subscription was advanced. `unreachable` — we could not ask, which is the
   * alarm. `no` — the provider answered and does not support advancing it, or our write was lost.
   *
   * IT DOES NOT THROW. An earlier version let the provider error escape to the sweep's catch, which
   * swallowed the whole record — so a provider outage silently stopped the dunning ladder for every
   * customer in grace, and nobody was ever notified or stopped.
   */
  private async tryReconcile(
    record: BillingSubscriptionRecord,
    now: Date,
  ): Promise<'reconciled' | 'unreachable' | 'no'> {
    // Nothing to ask. A subscription whose provider handle was never recorded cannot be
    // reconciled, which is why `subscription_created` now saves that ref.
    if (!record.providerSubscriptionRef) return 'no';

    let snapshot: RecurringPaymentSubscriptionSnapshot;
    try {
      snapshot = await this.provider.getSubscription({
        providerSubscriptionRef: record.providerSubscriptionRef,
      });
    } catch {
      return 'unreachable';
    }

    // FOUR THINGS MUST ALL HOLD before an observation may advance a paying customer, and the first
    // version of this checked only the last one. Any single failure leaves the tenant exactly where
    // it is — the same treatment as an unreachable provider, because an answer we cannot act on and
    // no answer are the same thing here.
    const providerPeriodEnd = snapshot.currentPeriodEndsAt
      ? Date.parse(snapshot.currentPeriodEndsAt)
      : NaN;
    const advanced =
      Number.isFinite(providerPeriodEnd) && providerPeriodEnd > Date.parse(record.currentPeriodEnd);
    // The provider's own verdict, which the previous version ignored entirely: a halted or
    // cancelled subscription whose period end happens to sit in the future would have been read as
    // "renewed" and switched the product back on for a customer who is not paying.
    const providerSaysLive = snapshot.live && snapshot.mandateState === 'active';
    // And it must say what it collected. Advancing a period while inventing `amountMinor: 0`
    // satisfies "no activation without a recorded payment" with a number nobody collected.
    const amountMinor = snapshot.lastPaymentAmountMinor;
    const currency = snapshot.currency;

    if (!advanced || !providerSaysLive || amountMinor === null || currency === null) return 'no';

    const periodStartsAt = record.currentPeriodEnd;
    const periodEndsAt = new Date(providerPeriodEnd).toISOString();

    // THE LEDGER ROW FIRST, and it is not optional. An earlier version advanced the subscription
    // without one, so the period the customer paid for existed nowhere — and because it also
    // stamped `now` on `lastAppliedEventAt`, the real webhook arriving later carried an EARLIER
    // provider timestamp and was discarded as stale. The row was not merely missing, it was
    // unrecoverable. Idempotent on `{subscriptionId, periodStart}`.
    await this.store.recordPeriod({
      subscriptionId: record.subscriptionId,
      tenantId: record.tenantId,
      periodStart: new Date(periodStartsAt),
      periodEnd: new Date(periodEndsAt),
      amountMinor,
      currency,
      isTest: record.isTest,
      providerEventId: reconciledEventId(snapshot.providerSubscriptionRef, periodStartsAt),
    });

    const reconciled = transition(stateOf(record), {
      source: 'reconciliation',
      observedAt: now.toISOString(),
      periodStartsAt,
      periodEndsAt,
    });
    if (reconciled.status !== 'applied') return 'no';
    const saved = await this.store.saveSubscriptionState(
      record.subscriptionId,
      reconciled.next,
      record.version,
    );
    return saved ? 'reconciled' : 'no';
  }

  private async settle(
    provider: string,
    providerEventId: string,
    outcome: InboxOutcome,
    reason: string | null,
  ) {
    await this.store.settleInboxEvent(provider, providerEventId, outcome, reason);
  }
}

/**
 * The provider timestamp an event is ordered by. Each variant carries its own, which is why this
 * is a switch rather than a field read — and why the fallback is the CLOCK rather than epoch zero:
 * an event with no timestamp of its own ordering before every other event would let a
 * `subscription_created` replayed at any time clear a revoked mandate.
 */
/** Stable, so a re-run of the sweep produces the same ledger key and writes nothing twice. */
function reconciledEventId(providerSubscriptionRef: string, periodStartsAt: string): string {
  return 'reconciled:' + providerSubscriptionRef + ':' + periodStartsAt;
}

function eventOccurredAt(event: RecurringPaymentEvent, signedAtIso: string): Date {
  switch (event.kind) {
    case 'subscription_renewed':
      return new Date(event.periodStartsAt);
    case 'renewal_failed':
      return new Date(event.attemptedAt);
    case 'subscription_cancelled':
      return new Date(event.effectiveAt);
    case 'mandate_revoked':
      return new Date(event.revokedAt);
    case 'subscription_created':
      // THE SIGNED ENVELOPE TIMESTAMP, not local arrival time. This variant carries no timestamp of
      // its own, and stamping `Date.now()` on it meant a delayed first delivery — still well inside
      // the replay window — sorted AFTER a revocation that genuinely happened later, and cleared it.
      // The envelope timestamp is covered by the HMAC, so it is the provider's word, not ours.
      return new Date(signedAtIso);
  }
}
