/**
 * The subscription status machine (pack 13 § 2), as a pure function.
 *
 * PURE ON PURPOSE. Every transition in the pack's diagram is asserted here, and every transition
 * NOT in it is refused, without a database, a clock or a provider anywhere near the test. The
 * store below it does exactly two things the machine cannot: it makes the write atomic, and it
 * makes the event idempotent. Neither of those can hide a wrong transition, because there are no
 * transitions in the store.
 */
import {
  BILLING_DUNNING_NOTICE_HOURS,
  BILLING_GRACE_HOURS,
  BILLING_PRODUCT_ON_STATUSES,
  type BillingSubscriptionStatus,
} from '@veyviz/contracts/dist/billing-commands';
import type { RecurringPaymentEvent } from '@veyviz/shared/dist/domain/integration-providers';

/** The mutable half of the aggregate — everything a transition may touch, and nothing else. */
export type SubscriptionState = {
  status: BillingSubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  graceEndsAt: string | null;
  dunningNoticesRaised: number;
  mandateState: 'pending_customer_approval' | 'active' | 'revoked';
  /**
   * The provider's handle for this subscription — what the reconciliation sweep asks about.
   *
   * IT LIVES ON THE STATE BECAUSE ONLY A TRANSITION LEARNS IT. The signed `subscription_created`
   * event carries it; a created row starts with `null`. When this field was absent from the state
   * the transition had nowhere to put it, the row kept its `null` forever, and every sweep took the
   * "nothing to ask" branch — reconciliation was unreachable for every subscription the service
   * itself had created.
   */
  providerSubscriptionRef: string | null;
  providerMandateRef: string | null;
  revokedMandateRef: string | null;
  cancelAtPeriodEnd: boolean;
  lastAppliedEventAt: string | null;
};

/**
 * The two transitions the clock drives rather than the provider. They are inputs to the same
 * function as the provider events because they are transitions in the same diagram: modelling
 * them as a separate "sweep may write this status" path is how a clock ends up able to reach a
 * status no provider event can.
 */
export type BillingClockTransition =
  | { kind: 'grace_elapsed' }
  | { kind: 'authorization_window_elapsed' };

export type BillingTransitionInput =
  | { source: 'provider'; occurredAt: string; event: RecurringPaymentEvent }
  | { source: 'clock'; occurredAt: string; transition: BillingClockTransition }
  /**
   * The reconciliation sweep's answer from the provider. A THIRD ARM rather than a synthesised
   * provider event, and the difference is `lastAppliedEventAt`: an observation must not advance the
   * event clock. Stamping `now` on the aggregate — which is what synthesising an event did — made
   * the real webhook arrive with an EARLIER provider timestamp and be discarded as stale, so the
   * period was not merely reconciled late, its ledger row became unreachable forever.
   */
  | {
      source: 'reconciliation';
      observedAt: string;
      periodStartsAt: string;
      periodEndsAt: string;
    };

export type BillingTransitionRefusalCode =
  | 'stale_event'
  | 'transition_not_allowed'
  | 'mandate_revoked'
  | 'terminal_status';

export type BillingTransitionResult =
  | { status: 'applied'; next: SubscriptionState }
  | { status: 'refused'; code: BillingTransitionRefusalCode; reason: string };

/** Statuses from which nothing may move. `cancelled` is not here: it can be re-subscribed. */
const TERMINAL_STATUSES: readonly BillingSubscriptionStatus[] = ['incomplete_expired'];

/**
 * Statuses in which a subscription no longer occupies its tenant's single live slot.
 *
 * `cancelled` is finished for this purpose even though the product keeps serving to period end: a
 * customer who cancelled and wants to come back must be able to start a new subscription, and
 * `isProductOn` is what keeps their remaining paid days.
 */
const FINISHED_STATUSES: readonly BillingSubscriptionStatus[] = ['incomplete_expired', 'cancelled'];

/**
 * THE ONE DEFINITION of "this subscription still holds its tenant's slot". The derived
 * `liveSubscription` column, the live-subscription lookup and the uniqueness rule all read it, so
 * the column and the status cannot drift apart without this being wrong — and a test pins it
 * against the full status enum, so a status added upstream must be classified here.
 */
export function isLiveSubscriptionStatus(status: BillingSubscriptionStatus): boolean {
  return !FINISHED_STATUSES.includes(status);
}

/**
 * Whether the product is ON for this subscription right now.
 *
 * NOT A FUNCTION OF STATUS ALONE, and that was a real defect: pack 13 § 2 says a cancelled
 * subscription "runs to period end", so a customer who cancels on day 2 of a month they have paid
 * for keeps the product until that month ends. Classifying `cancelled` as off the instant the
 * status changed switched off a customer who had already paid for the remainder.
 */
export function isProductOn(
  status: BillingSubscriptionStatus,
  currentPeriodEnd: string,
  now: Date,
): boolean {
  if (status === 'cancelled') return now.getTime() < Date.parse(currentPeriodEnd);
  return (BILLING_PRODUCT_ON_STATUSES as readonly BillingSubscriptionStatus[]).includes(status);
}

function refuse(code: BillingTransitionRefusalCode, reason: string): BillingTransitionResult {
  return { status: 'refused', code, reason };
}

function hoursFrom(iso: string, hours: number): string {
  return new Date(Date.parse(iso) + hours * 3_600_000).toISOString();
}

/**
 * Which dunning notices have come due, given a grace window and how many were already raised.
 *
 * Derived from `graceEndsAt` rather than from a stored grace START, because `graceEndsAt` is the
 * field the customer's service actually stops on and a second stored timestamp is a second thing
 * that can disagree with it.
 */
export function dueDunningNotices(graceEndsAt: string, alreadyRaised: number, now: Date): number[] {
  const graceStartedMs = Date.parse(graceEndsAt) - BILLING_GRACE_HOURS * 3_600_000;
  const due: number[] = [];
  for (let index = alreadyRaised; index < BILLING_DUNNING_NOTICE_HOURS.length; index += 1) {
    if (now.getTime() >= graceStartedMs + BILLING_DUNNING_NOTICE_HOURS[index] * 3_600_000) {
      due.push(index);
    }
  }
  return due;
}

/**
 * One transition. Returns a NEW state; it never mutates its argument, so a caller cannot half-apply
 * a transition that is then refused.
 */
export function transition(
  state: SubscriptionState,
  input: BillingTransitionInput,
): BillingTransitionResult {
  // ORDERING BEFORE EVERYTHING. Pack 13 § 14: "events applied by provider timestamp with an
  // idempotency key, never arrival order". An event at or before the newest already applied is
  // stale — including one that would otherwise be a legal transition, which is the whole point:
  // a `subscription_renewed` that was in flight when the mandate was revoked must not reactivate.
  //
  // A reconciliation is exempt because it is not an event and carries no provider timestamp: it is
  // what we do precisely BECAUSE no event arrived. It also does not advance the clock below.
  //
  // STRICTLY OLDER, not "older or equal", and the difference is not cosmetic. Two DISTINCT events
  // can share a provider timestamp — a mandate approval and the first charge landing in the same
  // second is the ordinary case, and `<=` discarded the charge. Idempotence is the INBOX's job,
  // keyed on the provider's event id; this check is only about order, and equal timestamps are not
  // out of order. The residual ambiguity is real and accepted: two events at the identical instant
  // apply in arrival order, which is the provider's ambiguity rather than one we introduce, and the
  // direction that matters — a renewal against a revoked mandate — is refused by identity anyway.
  if (
    input.source !== 'reconciliation' &&
    state.lastAppliedEventAt &&
    Date.parse(input.occurredAt) < Date.parse(state.lastAppliedEventAt)
  ) {
    return refuse(
      'stale_event',
      `event at ${input.occurredAt} is older than the last applied event at ${state.lastAppliedEventAt}`,
    );
  }

  if (TERMINAL_STATUSES.includes(state.status)) {
    return refuse('terminal_status', `subscription is ${state.status} and cannot transition`);
  }

  const applied = (patch: Partial<SubscriptionState>): BillingTransitionResult => ({
    status: 'applied',
    next:
      input.source === 'reconciliation'
        ? { ...state, ...patch }
        : { ...state, ...patch, lastAppliedEventAt: input.occurredAt },
  });

  if (input.source === 'reconciliation') {
    // The provider says this subscription is live and its period has moved on. Only the same two
    // statuses a renewal can move are eligible: a stopped or cancelled subscription is NOT restored
    // by an observation, only by a recorded payment.
    if (state.mandateState === 'revoked') {
      return refuse('mandate_revoked', 'a reconciliation cannot advance a revoked mandate');
    }
    if (state.status !== 'active' && state.status !== 'trialing' && state.status !== 'past_due') {
      return refuse(
        'transition_not_allowed',
        `a reconciliation cannot advance a subscription in ${state.status}`,
      );
    }
    return applied({
      status: 'active',
      currentPeriodStart: input.periodStartsAt,
      currentPeriodEnd: input.periodEndsAt,
      graceEndsAt: null,
      dunningNoticesRaised: 0,
    });
  }

  if (input.source === 'clock') {
    switch (input.transition.kind) {
      case 'grace_elapsed':
        // Only from `past_due`, and only once the window has actually elapsed as far as the
        // caller's clock is concerned — the sweep checks that; the machine checks the status.
        if (state.status !== 'past_due') {
          return refuse(
            'transition_not_allowed',
            `grace can only elapse from past_due, not from ${state.status}`,
          );
        }
        return applied({ status: 'suspended_nonpayment', graceEndsAt: null });

      case 'authorization_window_elapsed':
        if (state.status !== 'incomplete') {
          return refuse(
            'transition_not_allowed',
            `the authorization window only expires from incomplete, not from ${state.status}`,
          );
        }
        return applied({ status: 'incomplete_expired' });
    }
  }

  switch (input.event.kind) {
    case 'subscription_created':
      // The mandate exists and is approved; money has not moved. Status is unchanged — a mandate
      // is permission to charge, never a charge. This is also the re-subscribe path after a
      // revocation, which is why it is the only input that can clear `revoked`.
      //
      // BY IDENTITY, NOT MERELY BY ORDER. Ordering alone cannot separate a delayed re-delivery of
      // the mandate that was revoked from the approval of a genuinely new one — and a delayed first
      // delivery sorts after the revocation, so ordering would clear it. The ref is what tells them
      // apart, and re-approving the exact mandate a provider revoked is refused.
      if (state.revokedMandateRef && input.event.providerMandateRef === state.revokedMandateRef) {
        return refuse(
          'mandate_revoked',
          `mandate ${input.event.providerMandateRef} was revoked and cannot be re-approved`,
        );
      }
      return applied({
        mandateState: 'active',
        providerMandateRef: input.event.providerMandateRef,
        providerSubscriptionRef: input.event.providerSubscriptionRef,
      });

    case 'subscription_renewed': {
      // The ONLY input that can reach `active`. Pack 13 § 14: "A subscription cannot go
      // suspended_nonpayment -> active except through a recorded payment."
      if (state.mandateState === 'revoked') {
        return refuse(
          'mandate_revoked',
          'a payment cannot be applied to a subscription whose mandate is revoked',
        );
      }
      if (state.status === 'cancelled') {
        return refuse(
          'transition_not_allowed',
          'a cancelled subscription is re-started by a new subscription, never by a renewal',
        );
      }
      return applied({
        status: 'active',
        currentPeriodStart: input.event.periodStartsAt,
        currentPeriodEnd: input.event.periodEndsAt,
        graceEndsAt: null,
        dunningNoticesRaised: 0,
      });
    }

    case 'renewal_failed': {
      if (state.status === 'past_due') {
        // A second failure inside the same grace window does not restart the clock. Extending it
        // on every retry would mean the three provider retries push the stop date to day 6 — the
        // customer keeps the product for twice as long as the owner decided, and nothing looks
        // wrong. The window is pinned to the FIRST failure.
        return applied({});
      }
      if (state.status !== 'active' && state.status !== 'trialing') {
        return refuse('transition_not_allowed', `a renewal cannot fail from ${state.status}`);
      }
      return applied({
        status: 'past_due',
        graceEndsAt: hoursFrom(input.occurredAt, BILLING_GRACE_HOURS),
        dunningNoticesRaised: 0,
      });
    }

    case 'subscription_cancelled':
      if (state.status === 'cancelled') return applied({});
      // Pack 13 § 2: "cancelled — set from active/past_due by customer or operator; runs to period
      // end". Those two and no others: cancelling an `incomplete` subscription that was never paid
      // for, or a `suspended_nonpayment` one that is already stopped, are not transitions the
      // diagram has, and accepting them let a status be reached from anywhere.
      if (state.status !== 'active' && state.status !== 'past_due') {
        return refuse(
          'transition_not_allowed',
          `a subscription in ${state.status} cannot be cancelled`,
        );
      }
      // The status moves now so nothing renews; the product keeps serving until
      // `currentPeriodEnd`, which is why `isProductOn` takes the period rather than the status
      // alone. A customer who has paid for the rest of the month keeps it.
      return applied({ status: 'cancelled', cancelAtPeriodEnd: true, graceEndsAt: null });

    case 'mandate_revoked':
      // Status is deliberately unchanged: revoking a mandate stops FUTURE debits, it does not take
      // away a period the customer already paid for. What it does is make every later renewal
      // refuse, which is the out-of-order drill in pack 13 § 14.
      //
      // The revoked ref is REMEMBERED, so a re-delivery of that same mandate's approval — which
      // ordering cannot distinguish from a new one — is refused above by identity.
      return applied({
        mandateState: 'revoked',
        revokedMandateRef: input.event.providerMandateRef,
      });
  }
}
