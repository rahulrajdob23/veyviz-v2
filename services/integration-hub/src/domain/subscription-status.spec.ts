import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILLING_DUNNING_NOTICE_HOURS,
  BILLING_GRACE_HOURS,
  BILLING_SUBSCRIPTION_STATUSES,
  type BillingSubscriptionStatus,
} from '@veyviz/contracts/dist/billing-commands';
import type { RecurringPaymentEvent } from '@veyviz/shared/dist/domain/integration-providers';
import {
  dueDunningNotices,
  isProductOn,
  isLiveSubscriptionStatus,
  transition,
  type SubscriptionState,
} from './subscription-status';

const T0 = '2026-09-01T00:00:00.000Z';
const T1 = '2026-09-02T00:00:00.000Z';
const T2 = '2026-09-03T00:00:00.000Z';

function stateAt(status: BillingSubscriptionStatus, patch: Partial<SubscriptionState> = {}) {
  return {
    status,
    currentPeriodStart: '2026-08-01T00:00:00.000Z',
    currentPeriodEnd: '2026-09-01T00:00:00.000Z',
    graceEndsAt: null,
    dunningNoticesRaised: 0,
    mandateState: 'active',
    providerSubscriptionRef: 'ref1',
    providerMandateRef: 'm1',
    revokedMandateRef: null,
    cancelAtPeriodEnd: false,
    lastAppliedEventAt: null,
    ...patch,
  } satisfies SubscriptionState;
}

function renewed(periodStartsAt: string, periodEndsAt: string): RecurringPaymentEvent {
  return {
    kind: 'subscription_renewed',
    tenantId: 't1',
    subscriptionId: 's1',
    providerSubscriptionRef: 'ref1',
    providerPaymentRef: 'pay1',
    amountMinor: 0,
    currency: 'INR',
    periodStartsAt,
    periodEndsAt,
  };
}

const FAILED: RecurringPaymentEvent = {
  kind: 'renewal_failed',
  tenantId: 't1',
  subscriptionId: 's1',
  providerSubscriptionRef: 'ref1',
  attemptedAt: T0,
  reason: 'card declined',
};

const CANCELLED: RecurringPaymentEvent = {
  kind: 'subscription_cancelled',
  tenantId: 't1',
  subscriptionId: 's1',
  providerSubscriptionRef: 'ref1',
  effectiveAt: T1,
};

const REVOKED: RecurringPaymentEvent = {
  kind: 'mandate_revoked',
  tenantId: 't1',
  subscriptionId: 's1',
  providerSubscriptionRef: 'ref1',
  providerMandateRef: 'm1',
  revokedAt: T0,
};

function apply(state: SubscriptionState, event: RecurringPaymentEvent, occurredAt: string) {
  return transition(state, { source: 'provider', occurredAt, event });
}

// ---------------------------------------------------------------------------------------------
// The status set itself. Pack 13 § 2: "Statuses below are Stripe's, kept name-for-name
// deliberately", and `sponsored` is a GRANT, never a status, because a comp modelled as a
// subscription puts itself into every revenue number the business runs on.
// ---------------------------------------------------------------------------------------------

test('the status set is exactly the seven pack 13 names and does not contain sponsored', () => {
  assert.deepEqual(
    [...BILLING_SUBSCRIPTION_STATUSES],
    [
      'incomplete',
      'incomplete_expired',
      'trialing',
      'active',
      'past_due',
      'suspended_nonpayment',
      'cancelled',
    ],
  );
  assert.ok(!(BILLING_SUBSCRIPTION_STATUSES as readonly string[]).includes('sponsored'));
});

test('the product is ON during grace and OFF once service stops', () => {
  // Pack 13 § 8: "grace (past_due) ... customer keeps EVERYTHING, unchanged. Stops: nothing."
  const future = '2099-01-01T00:00:00.000Z';
  const now = new Date(T0);
  assert.equal(isProductOn('past_due', future, now), true, 'grace is grace, not degradation');
  assert.equal(isProductOn('active', future, now), true);
  assert.equal(isProductOn('trialing', future, now), true);
  assert.equal(isProductOn('suspended_nonpayment', future, now), false);
  assert.equal(isProductOn('incomplete', future, now), false);
  assert.equal(isProductOn('incomplete_expired', future, now), false);
});

// ---------------------------------------------------------------------------------------------
// Every transition in the pack 13 § 2 diagram, and every transition NOT in it (pack 13 § 14).
// ---------------------------------------------------------------------------------------------

test('a first confirmed payment moves incomplete to active with the paid period', () => {
  const result = apply(stateAt('incomplete'), renewed(T0, T2), T0);
  assert.equal(result.status, 'applied');
  if (result.status !== 'applied') return;
  assert.equal(result.next.status, 'active');
  assert.equal(result.next.currentPeriodStart, T0);
  assert.equal(result.next.currentPeriodEnd, T2);
});

test('a renewal failure from active opens a 3-day grace window dated from the failure', () => {
  const result = apply(stateAt('active'), FAILED, T0);
  assert.equal(result.status, 'applied');
  if (result.status !== 'applied') return;
  assert.equal(result.next.status, 'past_due');
  assert.equal(
    result.next.graceEndsAt,
    new Date(Date.parse(T0) + BILLING_GRACE_HOURS * 3_600_000).toISOString(),
  );
});

test('a second failure inside the same window does NOT extend the stop date', () => {
  // Without this, the three provider retries at 0/24/48h push the stop to day 6: the customer
  // keeps the product for twice as long as the owner decided and nothing anywhere looks wrong.
  const firstFailure = apply(stateAt('active'), FAILED, T0);
  assert.equal(firstFailure.status, 'applied');
  if (firstFailure.status !== 'applied') return;
  const graceEndsAt = firstFailure.next.graceEndsAt;

  const secondFailure = apply(firstFailure.next, { ...FAILED, attemptedAt: T1 }, T1);
  assert.equal(secondFailure.status, 'applied');
  if (secondFailure.status !== 'applied') return;
  assert.equal(secondFailure.next.graceEndsAt, graceEndsAt);
  assert.equal(secondFailure.next.status, 'past_due');
});

test('grace elapsing stops the service, and can only elapse from past_due', () => {
  const stopped = transition(stateAt('past_due', { graceEndsAt: T2 }), {
    source: 'clock',
    occurredAt: T2,
    transition: { kind: 'grace_elapsed' },
  });
  assert.equal(stopped.status, 'applied');
  if (stopped.status !== 'applied') return;
  assert.equal(stopped.next.status, 'suspended_nonpayment');
  assert.equal(stopped.next.graceEndsAt, null);

  for (const from of BILLING_SUBSCRIPTION_STATUSES.filter((s) => s !== 'past_due')) {
    const result = transition(stateAt(from), {
      source: 'clock',
      occurredAt: T2,
      transition: { kind: 'grace_elapsed' },
    });
    assert.equal(result.status, 'refused', `grace must not elapse from ${from}`);
  }
});

test('a stopped subscription returns to active only through a recorded payment', () => {
  // Pack 13 § 14, stated literally: "A subscription cannot go suspended_nonpayment -> active
  // except through a recorded payment." Every OTHER input is enumerated and must not reach active.
  const stopped = stateAt('suspended_nonpayment');

  const paid = apply(stopped, renewed(T1, T2), T1);
  assert.equal(paid.status, 'applied');
  if (paid.status === 'applied') assert.equal(paid.next.status, 'active');

  const others: RecurringPaymentEvent[] = [
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'ref1',
      providerMandateRef: 'm1',
    },
    FAILED,
    REVOKED,
    {
      kind: 'subscription_cancelled',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'ref1',
      effectiveAt: T1,
    },
  ];
  for (const event of others) {
    const result = apply(stopped, event, T1);
    if (result.status === 'applied') {
      assert.notEqual(
        result.next.status,
        'active',
        `${event.kind} must not reactivate a stopped subscription`,
      );
    }
  }
});

test('a renewal arriving after a mandate revocation does not reactivate', () => {
  // Pack 13 § 14's out-of-order drill. Both halves are checked, because they fail for DIFFERENT
  // reasons and a single assertion would pass with either mechanism deleted.
  const revoked = apply(stateAt('past_due', { graceEndsAt: T2 }), REVOKED, T1);
  assert.equal(revoked.status, 'applied');
  if (revoked.status !== 'applied') return;
  assert.equal(revoked.next.mandateState, 'revoked');
  assert.equal(
    revoked.next.status,
    'past_due',
    'revoking a mandate does not take away a paid period',
  );

  // Half one: a NEWER renewal is refused because the mandate is revoked.
  const newer = apply(revoked.next, renewed(T2, T2), T2);
  assert.equal(newer.status, 'refused');
  if (newer.status === 'refused') assert.equal(newer.code, 'mandate_revoked');

  // Half two: an OLDER renewal that was in flight is refused because it is stale.
  const older = apply(revoked.next, renewed(T0, T1), T0);
  assert.equal(older.status, 'refused');
  if (older.status === 'refused') assert.equal(older.code, 'stale_event');
});

test('a new mandate clears a revocation, so a customer can re-subscribe', () => {
  const revoked = apply(stateAt('past_due', { graceEndsAt: T2 }), REVOKED, T0);
  assert.equal(revoked.status, 'applied');
  if (revoked.status !== 'applied') return;

  const created = apply(
    revoked.next,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'ref1',
      providerMandateRef: 'm2',
    },
    T1,
  );
  assert.equal(created.status, 'applied');
  if (created.status !== 'applied') return;
  assert.equal(created.next.mandateState, 'active');
});

test('incomplete_expired is terminal, in every direction', () => {
  for (const event of [renewed(T1, T2), FAILED, REVOKED]) {
    const result = apply(stateAt('incomplete_expired'), event, T1);
    assert.equal(result.status, 'refused', `${event.kind} must not move an expired subscription`);
    if (result.status === 'refused') assert.equal(result.code, 'terminal_status');
  }
});

test('an event OLDER than the newest applied one is stale; an equal one is not', () => {
  // The boundary is `<`, not `<=`, and the empty-database walkthrough is what found it: a mandate
  // approval and the first charge routinely carry the SAME provider second, and `<=` discarded the
  // charge — a customer who had paid stayed `incomplete`. Idempotence belongs to the inbox, keyed
  // on the provider's event id; this check only orders.
  const state = stateAt('active', { lastAppliedEventAt: T1 });

  const older = apply(state, renewed(T0, T2), T0);
  assert.equal(older.status, 'refused');
  if (older.status === 'refused') assert.equal(older.code, 'stale_event');

  const equal = apply(state, renewed(T1, T2), T1);
  assert.equal(equal.status, 'applied', 'a distinct event sharing a timestamp is not stale');
});

test('a transition never mutates the state it was given', () => {
  const state = stateAt('active');
  const before = JSON.stringify(state);
  apply(state, FAILED, T0);
  assert.equal(JSON.stringify(state), before);
});

// ---------------------------------------------------------------------------------------------
// The dunning ladder (pack 13 § 8): retries and notices at +0h, +24h, +48h, then stop at day 3.
// ---------------------------------------------------------------------------------------------

test('the three dunning notices come due at 0h, 24h and 48h and never twice', () => {
  const graceEndsAt = new Date(Date.parse(T0) + BILLING_GRACE_HOURS * 3_600_000).toISOString();
  assert.deepEqual(BILLING_DUNNING_NOTICE_HOURS.length, 3);

  let raised = 0;
  const seen: number[] = [];
  for (const hours of [0, 24, 48]) {
    const now = new Date(Date.parse(T0) + hours * 3_600_000);
    const due = dueDunningNotices(graceEndsAt, raised, now);
    assert.equal(due.length, 1, `exactly one new notice is due at +${hours}h`);
    seen.push(...due);
    raised += due.length;
  }
  assert.deepEqual(seen, [0, 1, 2]);

  // Sweeping again later must not re-raise any of them.
  assert.deepEqual(
    dueDunningNotices(graceEndsAt, raised, new Date(Date.parse(T0) + 71 * 3_600_000)),
    [],
  );
});

test('no notice is due before the grace window opens', () => {
  const graceEndsAt = new Date(Date.parse(T0) + BILLING_GRACE_HOURS * 3_600_000).toISOString();
  assert.deepEqual(
    dueDunningNotices(graceEndsAt, 0, new Date(Date.parse(T0) - 1000)),
    [],
    'a notice must not fire before the failure that opened the window',
  );
});

// ---------------------------------------------------------------------------------------------
// ROUND 2, finding 4: a revoked mandate must not be reactivated by a delayed FIRST delivery.
// ---------------------------------------------------------------------------------------------

test('re-approving the exact mandate a provider revoked is refused, by identity not by order', () => {
  // ORDER ALONE CANNOT DECIDE THIS. `subscription_created` carries no timestamp in its body, so a
  // delayed first delivery — still inside the replay window — legitimately sorts AFTER the
  // revocation. If the only defence were the staleness check, that delivery would clear the
  // revocation and the payer would be silently reactivated. The ref is what tells a re-delivery of
  // the revoked mandate apart from the approval of a new one.
  const revoked = apply(stateAt('active'), REVOKED, T0);
  assert.equal(revoked.status, 'applied');
  if (revoked.status !== 'applied') return;
  assert.equal(revoked.next.revokedMandateRef, 'm1');

  const redelivered = apply(
    revoked.next,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'ref1',
      providerMandateRef: 'm1',
    },
    T2,
  );
  assert.equal(redelivered.status, 'refused');
  if (redelivered.status === 'refused') assert.equal(redelivered.code, 'mandate_revoked');

  // A genuinely NEW mandate still works, or a customer could never re-subscribe.
  const fresh = apply(
    revoked.next,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'ref1',
      providerMandateRef: 'm2',
    },
    T2,
  );
  assert.equal(fresh.status, 'applied');
  if (fresh.status !== 'applied') return;
  assert.equal(fresh.next.mandateState, 'active');
  assert.equal(fresh.next.providerMandateRef, 'm2');
});

// ---------------------------------------------------------------------------------------------
// ROUND 2, finding 7: cancellation, and what a cancelled customer keeps.
// ---------------------------------------------------------------------------------------------

test('cancellation is accepted only from active and past_due', () => {
  // Pack 13 section 2: "cancelled - set from active/past_due by customer or operator". The earlier
  // version accepted it from every non-terminal status, which let a status be reached from
  // anywhere and made the "every forbidden transition is refused" claim false as written.
  for (const from of ['active', 'past_due'] as const) {
    const result = apply(stateAt(from), CANCELLED, T1);
    assert.equal(result.status, 'applied', from + ' must be cancellable');
    if (result.status === 'applied') assert.equal(result.next.status, 'cancelled');
  }
  for (const from of ['incomplete', 'trialing', 'suspended_nonpayment'] as const) {
    const result = apply(stateAt(from), CANCELLED, T1);
    assert.equal(result.status, 'refused', from + ' must not be cancellable');
  }
});

test('a customer who cancels keeps the product until the period they paid for ends', () => {
  // The status flips immediately so nothing renews, but pack 13 section 2 says a cancellation
  // "runs to period end". Reading product-on off the status alone switched off a customer who had
  // already paid for the remainder of their month.
  const periodEnd = '2026-09-30T00:00:00.000Z';
  assert.equal(
    isProductOn('cancelled', periodEnd, new Date('2026-09-15T00:00:00.000Z')),
    true,
    'a paid-for period must keep serving after cancellation',
  );
  assert.equal(
    isProductOn('cancelled', periodEnd, new Date('2026-10-01T00:00:00.000Z')),
    false,
    'once the paid period ends, the product is off',
  );
  // The boundary itself: the period END is exclusive, so the instant it arrives the product is off.
  assert.equal(isProductOn('cancelled', periodEnd, new Date(periodEnd)), false);
});

// ---------------------------------------------------------------------------------------------
// ROUND 2, finding 2: a reconciliation is an OBSERVATION, not an event.
// ---------------------------------------------------------------------------------------------

test('a reconciliation advances the period WITHOUT advancing the event clock', () => {
  // THE WHOLE POINT. Advancing `lastAppliedEventAt` from the sweep stamped `now` on the aggregate,
  // and the real webhook — which carries an EARLIER provider timestamp — then arrived as stale and
  // was discarded. The ledger row was not late, it was unreachable.
  const state = stateAt('active', { lastAppliedEventAt: T0 });
  const result = transition(state, {
    source: 'reconciliation',
    observedAt: '2026-09-20T00:00:00.000Z',
    periodStartsAt: T1,
    periodEndsAt: T2,
  });
  assert.equal(result.status, 'applied');
  if (result.status !== 'applied') return;
  assert.equal(result.next.status, 'active');
  assert.equal(result.next.currentPeriodEnd, T2);
  assert.equal(
    result.next.lastAppliedEventAt,
    T0,
    'an observation must leave the event clock exactly where it was',
  );

  // And the real webhook, arriving afterwards with its own earlier timestamp, still applies.
  const late = apply(result.next, renewed(T1, T2), T1);
  assert.equal(late.status, 'applied');
});

test('a reconciliation cannot restore a stopped, cancelled or revoked subscription', () => {
  // Only a recorded payment does that. An observation that could reach `active` from
  // `suspended_nonpayment` would be a way to switch the product on without anyone paying.
  for (const from of ['suspended_nonpayment', 'cancelled', 'incomplete'] as const) {
    const result = transition(stateAt(from), {
      source: 'reconciliation',
      observedAt: T2,
      periodStartsAt: T1,
      periodEndsAt: T2,
    });
    assert.equal(result.status, 'refused', from + ' must not be advanced by an observation');
  }
  const revoked = transition(stateAt('active', { mandateState: 'revoked' }), {
    source: 'reconciliation',
    observedAt: T2,
    periodStartsAt: T1,
    periodEndsAt: T2,
  });
  assert.equal(revoked.status, 'refused');
  if (revoked.status === 'refused') assert.equal(revoked.code, 'mandate_revoked');
});

test('every status is classified as holding the tenant slot or not, with none left out', () => {
  // The derived `liveSubscription` column is written from this function and the partial unique
  // index is built on that column, so a status nobody classified would silently default to holding
  // the tenant's single live slot forever — the customer could never subscribe again.
  const holds = BILLING_SUBSCRIPTION_STATUSES.filter((s) => isLiveSubscriptionStatus(s));
  const finished = BILLING_SUBSCRIPTION_STATUSES.filter((s) => !isLiveSubscriptionStatus(s));

  assert.deepEqual([...finished].sort(), ['cancelled', 'incomplete_expired']);
  assert.deepEqual(
    [...holds].sort(),
    ['active', 'incomplete', 'past_due', 'suspended_nonpayment', 'trialing'],
    'a status added upstream must be classified here, not defaulted',
  );
  assert.equal(
    holds.length + finished.length,
    BILLING_SUBSCRIPTION_STATUSES.length,
    'the two lists must partition the enum exactly',
  );
});
