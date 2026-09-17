/**
 * The intake and the sweep, driven end to end through the REAL sandbox adapter: every event in
 * this file is HMAC-signed and verified by the same code a Razorpay event would go through. No
 * test here hands the service a pre-trusted event object, because that is precisely the shortcut
 * that would leave signature verification, the replay window and the idempotency key untested.
 *
 * The store is the in-memory half of the `BillingStore` port. It reproduces the two things Mongo
 * gives us and nothing else: unique-key refusal on `{provider, providerEventId}` and on
 * `{subscriptionId, periodStart}`, and an atomic single-document lease.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { BillingSubscriptionRecord } from '@veyviz/contracts/dist/billing-commands';
import {
  BILLING_AUTHORIZATION_WINDOW_HOURS,
  BILLING_GRACE_HOURS,
} from '@veyviz/contracts/dist/billing-commands';
import type { RecurringPaymentEvent } from '@veyviz/shared/dist/domain/integration-providers';
import { SandboxPaymentProvider } from './adapters/sandbox-payment-provider';
import {
  BillingService,
  type BillingStore,
  type InboxOutcome,
  type InboxRecordResult,
} from './billing.service';
import { BillingClock } from './domain/billing-clock';
import { isLiveSubscriptionStatus, type SubscriptionState } from './domain/subscription-status';

const T0 = '2026-09-01T00:00:00.000Z';

class InMemoryStore implements BillingStore {
  readonly subscriptions = new Map<string, BillingSubscriptionRecord>();
  readonly inbox = new Map<string, { outcome: InboxOutcome; reason: string | null }>();
  readonly periods = new Map<string, unknown>();
  readonly leases = new Map<string, { holder: string; expiresAt: number }>();
  lastLeaseRequest: { holder: string; leaseMs: number } | null = null;
  saveCalls = 0;

  seed(record: Partial<BillingSubscriptionRecord> & { subscriptionId: string; tenantId: string }) {
    const full: BillingSubscriptionRecord = {
      planId: 'starter',
      planVersion: 1,
      billingCadence: 'monthly',
      pinnedRateCardVersion: 1,
      status: 'active',
      currentPeriodStart: '2026-08-01T00:00:00.000Z',
      currentPeriodEnd: T0,
      graceEndsAt: null,
      dunningNoticesRaised: 0,
      provider: 'sandbox',
      providerSubscriptionRef: 'sandbox_sub_s1',
      mandateState: 'active',
      providerMandateRef: 'm1',
      revokedMandateRef: null,
      cancelAtPeriodEnd: false,
      lastAppliedEventAt: null,
      firstPaymentAt: null,
      mandateCancelledInErrorAt: null,
      version: 1,
      isTest: true,
      ...record,
    };
    this.subscriptions.set(full.subscriptionId, full);
    return full;
  }

  async findSubscription(subscriptionId: string) {
    return this.subscriptions.get(subscriptionId) ?? null;
  }

  async claimInboxEvent(row: {
    provider: string;
    providerEventId: string;
  }): Promise<InboxRecordResult> {
    const key = `${row.provider}::${row.providerEventId}`;
    const existing = this.inbox.get(key);
    if (!existing) {
      this.inbox.set(key, { outcome: 'received', reason: null });
      return { state: 'claimed' };
    }
    return existing.outcome === 'received'
      ? { state: 'unfinished' }
      : { state: 'settled', outcome: existing.outcome };
  }

  async settleInboxEvent(
    provider: string,
    providerEventId: string,
    outcome: InboxOutcome,
    reason: string | null,
  ) {
    this.inbox.set(`${provider}::${providerEventId}`, { outcome, reason });
  }

  async saveSubscriptionState(
    subscriptionId: string,
    next: SubscriptionState,
    expectedVersion: number,
  ) {
    this.saveCalls += 1;
    const current = this.subscriptions.get(subscriptionId);
    // FALSE, NOT A THROW. The real store decides on `matchedCount === 0`, and a filter that matches
    // nothing because the row is gone is indistinguishable there from one that matches nothing
    // because the version moved. No deletion path makes this material today; it is corrected
    // because the mirror diverging from MongoDB is this lane's proven defect class, not because
    // anything currently depends on it.
    if (!current) return false;
    // The compare-and-set the real store does with `{subscriptionId, version}` in the FILTER.
    if (current.version !== expectedVersion) return false;
    this.subscriptions.set(subscriptionId, { ...current, ...next, version: current.version + 1 });
    return true;
  }

  /**
   * Mirrors BOTH unique indexes the real collection carries, because a race test against a store
   * that only has one of them proves nothing about the race the other one exists to lose.
   */
  async createSubscription(record: BillingSubscriptionRecord) {
    const existing = this.subscriptions.get(record.subscriptionId);
    if (existing) return { state: 'exists' as const, subscription: existing };
    // The partial unique index on `{tenantId}` where `liveSubscription: true`.
    for (const other of this.subscriptions.values()) {
      if (other.tenantId === record.tenantId && isLiveSubscriptionStatus(other.status)) {
        return { state: 'tenantConflict' as const };
      }
    }
    this.subscriptions.set(record.subscriptionId, record);
    return { state: 'created' as const, subscription: record };
  }

  async findLiveSubscriptionForTenant(tenantId: string) {
    // A real await, so two callers can genuinely interleave between the read and the insert. That
    // interleaving is the whole point of the race tests: a synchronous fake can never lose.
    await Promise.resolve();
    for (const record of this.subscriptions.values()) {
      if (record.tenantId !== tenantId) continue;
      if (!isLiveSubscriptionStatus(record.status)) continue;
      return record;
    }
    return null;
  }

  async recordPeriod(row: { subscriptionId: string; periodStart: Date }) {
    // THE MARKER FIRST, exactly as the real store does it, so "a period exists" implies "the marker
    // is set" and never the reverse. It carries no version: it is a fact about the past, not a
    // state transition, so it cannot lose a race.
    //
    // "EARLIEST NON-NULL", which is what the store's aggregation `$min` computes — NOT "assign when
    // falsy", which is what this mirror used to do. The distinction is the entire round-6 defect:
    // the real store asked for the `$min` UPDATE OPERATOR, whose BSON ordering puts Null below Date
    // so it did nothing at all against a null marker, while this mirror happily assigned. The
    // mirror reproduced the intent and MongoDB reproduced the semantics, and they disagreed.
    const current = this.subscriptions.get(row.subscriptionId);
    if (current) {
      const candidate = row.periodStart.toISOString();
      const existing = current.firstPaymentAt;
      const earliest = existing && existing < candidate ? existing : candidate;
      this.subscriptions.set(row.subscriptionId, { ...current, firstPaymentAt: earliest });
    }
    const key = `${row.subscriptionId}::${row.periodStart.toISOString()}`;
    if (this.periods.has(key)) return false;
    this.periods.set(key, row);
    return true;
  }

  /** The precondition is IN THE FILTER, which is the whole point of the round-5 fix. */
  async expireAbandonedSubscription(
    subscriptionId: string,
    next: SubscriptionState,
    expectedVersion: number,
  ) {
    const current = this.subscriptions.get(subscriptionId);
    if (!current) return false;
    if (current.version !== expectedVersion) return false;
    // LOOSE, to match MongoDB: a query of `{firstPaymentAt: null}` matches a MISSING field as well
    // as an explicitly null one, so a strict !== here would refuse an expiry the real store allows.
    if (current.firstPaymentAt != null) return false;
    this.subscriptions.set(subscriptionId, {
      ...current,
      status: next.status,
      lastAppliedEventAt: next.lastAppliedEventAt,
      version: current.version + 1,
    });
    return true;
  }

  async leaseDueSubscriptions(input: {
    tenantId: string;
    now: Date;
    limit: number;
    holder: string;
    leaseMs: number;
  }) {
    this.lastLeaseRequest = { holder: input.holder, leaseMs: input.leaseMs };
    const due: BillingSubscriptionRecord[] = [];
    // OLDEST FIRST, as the real query's `sort: { currentPeriodEnd: 1 }` does. Iterating in insertion
    // order is not merely a different order once a limit applies — it is a different SET.
    const candidates = [...this.subscriptions.values()].sort(
      (a, b) => Date.parse(a.currentPeriodEnd) - Date.parse(b.currentPeriodEnd),
    );
    for (const record of candidates) {
      if (due.length >= input.limit) break;
      if (record.tenantId !== input.tenantId) continue;
      if (!['active', 'trialing', 'past_due'].includes(record.status)) continue;
      if (Date.parse(record.currentPeriodEnd) > input.now.getTime()) continue;
      const lease = this.leases.get(record.subscriptionId);
      if (lease && lease.expiresAt > input.now.getTime()) continue;
      this.leases.set(record.subscriptionId, {
        holder: input.holder,
        expiresAt: input.now.getTime() + input.leaseMs,
      });
      due.push(record);
    }
    return due;
  }

  async markMandateCancelledInError(subscriptionId: string, at: Date) {
    const current = this.subscriptions.get(subscriptionId);
    if (!current) return;
    // Earliest-non-null, matching the store's pipeline `$min`: the FIRST incident is the one kept.
    const candidate = at.toISOString();
    const existing = current.mandateCancelledInErrorAt;
    this.subscriptions.set(subscriptionId, {
      ...current,
      mandateCancelledInErrorAt: existing && existing < candidate ? existing : candidate,
    });
  }

  async releaseLease(subscriptionId: string, holder: string) {
    if (this.leases.get(subscriptionId)?.holder === holder) this.leases.delete(subscriptionId);
  }
}

function harness(options: { environment?: string; nowIso?: string } = {}) {
  const store = new InMemoryStore();
  const sandbox = new SandboxPaymentProvider('staging-only-signing-key');
  const clock = new BillingClock(options.environment ?? 'staging', () =>
    Date.parse(options.nowIso ?? T0),
  );
  const service = new BillingService(store, sandbox, clock, 'sandbox', 'sweeper-a');
  return { store, sandbox, clock, service };
}

/** What the provider answers the sweep with when it is willing and able to answer. */
function liveSnapshot(currentPeriodEndsAt: string, amountMinor: number | null = 0) {
  return {
    providerSubscriptionRef: 'sandbox_sub_s1',
    mandateState: 'active' as const,
    status: 'active',
    live: true,
    currentPeriodEndsAt,
    lastPaymentAmountMinor: amountMinor,
    currency: 'INR' as const,
  };
}

function deliver(
  service: BillingService,
  sandbox: SandboxPaymentProvider,
  event: RecurringPaymentEvent,
  occurredAt: Date,
  providerEventId: string,
  tenantId = 't1',
) {
  const signed = sandbox.emit(event, occurredAt, providerEventId);
  return service.applyProviderEvent({
    tenantId,
    provider: 'sandbox',
    rawBody: signed.rawBody,
    headers: signed.headers,
  });
}

function renewal(periodStartsAt: string, periodEndsAt: string): RecurringPaymentEvent {
  return {
    kind: 'subscription_renewed',
    tenantId: 't1',
    subscriptionId: 's1',
    providerSubscriptionRef: 'sandbox_sub_s1',
    providerPaymentRef: 'pay_1',
    amountMinor: 0,
    currency: 'INR',
    periodStartsAt,
    periodEndsAt,
  };
}

// ---------------------------------------------------------------------------------------------
// The intake. Pack 13 § 12: only a signature-verified webhook may activate or renew.
// ---------------------------------------------------------------------------------------------

test('a signed renewal activates the subscription and records the period it paid for', async () => {
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'incomplete' });

  const result = await deliver(
    service,
    sandbox,
    renewal(T0, '2026-10-01T00:00:00.000Z'),
    new Date(T0),
    'evt_1',
  );

  assert.equal(result.outcome, 'applied');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
  assert.equal(store.periods.size, 1, 'the money event is recorded, not merely acted on');
});

test('an unsigned or forged event activates nothing and writes nothing', async () => {
  const { store, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'incomplete' });

  const result = await service.applyProviderEvent({
    tenantId: 't1',
    provider: 'sandbox',
    rawBody: Buffer.from(JSON.stringify(renewal(T0, '2026-10-01T00:00:00.000Z')), 'utf8'),
    headers: {},
  });

  assert.equal(result.outcome, 'refused');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
  assert.equal(store.periods.size, 0);
  // Nothing is keyed on an attacker-chosen id, so the inbox cannot be poisoned for events that
  // have not arrived yet.
  assert.equal(store.inbox.size, 0);
});

test('the same signed event delivered twice pays once and reports success both times', async () => {
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'incomplete' });
  const event = renewal(T0, '2026-10-01T00:00:00.000Z');

  const first = await deliver(service, sandbox, event, new Date(T0), 'evt_1');
  const second = await deliver(service, sandbox, event, new Date(T0), 'evt_1');

  assert.equal(first.outcome, 'applied');
  // A retrying provider told "failed" retries forever; told "duplicate" it stops. Both are
  // successes to the caller and neither is a second charge.
  assert.equal(second.outcome, 'duplicate');
  assert.equal(store.periods.size, 1);
});

test('an event claimed by a crashed attempt is re-processed, not silently dropped', async () => {
  // The classic inbox defect: writing the row before the side effect means a crash between them
  // turns the next delivery into a "duplicate" no-op and the payment is lost with the inbox
  // insisting it was seen.
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'incomplete' });
  store.inbox.set('sandbox::evt_1', { outcome: 'received', reason: null });

  const result = await deliver(
    service,
    sandbox,
    renewal(T0, '2026-10-01T00:00:00.000Z'),
    new Date(T0),
    'evt_1',
  );

  assert.equal(result.outcome, 'applied');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
});

test('an event whose signed tenant differs from the request tenant is refused', async () => {
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'incomplete' });

  const result = await deliver(
    service,
    sandbox,
    renewal(T0, '2026-10-01T00:00:00.000Z'),
    new Date(T0),
    'evt_1',
    'other-tenant',
  );

  assert.equal(result.outcome, 'refused');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
});

test('an event naming another tenant subscription is refused even when correctly signed', async () => {
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 'tenant-b', status: 'incomplete' });

  const result = await deliver(
    service,
    sandbox,
    renewal(T0, '2026-10-01T00:00:00.000Z'),
    new Date(T0),
    'evt_1',
    't1',
  );

  assert.equal(result.outcome, 'refused');
  assert.match(result.reason ?? '', /different tenant/);
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
});

test('a read for one tenant never answers with another tenant subscription', async () => {
  const { store, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 'tenant-b' });
  assert.equal(await service.readSubscription('t1', 's1'), null);
  assert.notEqual(await service.readSubscription('tenant-b', 's1'), null);
});

test('a renewal arriving after a mandate revocation does not reactivate a stopped tenant', async () => {
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active' });

  await deliver(
    service,
    sandbox,
    {
      kind: 'mandate_revoked',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm1',
      revokedAt: '2026-09-02T00:00:00.000Z',
    },
    new Date('2026-09-02T00:00:00.000Z'),
    'evt_revoke',
  );

  const late = await deliver(
    service,
    sandbox,
    renewal('2026-09-03T00:00:00.000Z', '2026-10-03T00:00:00.000Z'),
    new Date('2026-09-03T00:00:00.000Z'),
    'evt_late',
  );

  assert.equal(late.outcome, 'refused');
  assert.equal(store.periods.size, 0, 'a refused event must not record a payment');
});

// ---------------------------------------------------------------------------------------------
// The dunning drill on the test clock (pack 13 § 14). This is the whole reason the clock exists.
// ---------------------------------------------------------------------------------------------

test('the 3-day ladder: nothing degrades during grace, service stops on day 3', async () => {
  const store = new InMemoryStore();
  const sandbox = new SandboxPaymentProvider('staging-only-signing-key');
  const clock = new BillingClock('staging', () => Date.parse(T0));
  const service = new BillingService(store, sandbox, clock, 'sandbox', 'sweeper-a');
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  // The provider ANSWERS, and answers that this subscription is not live. Without a snapshot the
  // sandbox throws, which is the UNREACHABLE path — and an unreachable provider must not advance
  // the ladder, so this test would have been driving a path its name does not describe.
  sandbox.setSubscriptionSnapshot({
    providerSubscriptionRef: 'sandbox_sub_s1',
    mandateState: 'active',
    status: 'halted',
    live: false,
    currentPeriodEndsAt: T0,
    lastPaymentAmountMinor: 0,
    currency: 'INR',
  });

  const failed = await deliver(
    service,
    sandbox,
    {
      kind: 'renewal_failed',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      attemptedAt: T0,
      reason: 'card declined',
    },
    new Date(T0),
    'evt_fail',
  );
  assert.equal(failed.outcome, 'applied');
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due');

  // Day 0 — the first notice is due, and NOTHING has degraded.
  const day0 = await service.sweep({ tenantId: 't1' });
  assert.deepEqual(
    day0.noticesDue.map((n) => n.noticeIndex),
    [0],
  );
  assert.equal(day0.stopped, 0);
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due');

  clock.advance(24);
  const day1 = await service.sweep({ tenantId: 't1' });
  assert.deepEqual(
    day1.noticesDue.map((n) => n.noticeIndex),
    [1],
  );
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due');

  clock.advance(24);
  const day2 = await service.sweep({ tenantId: 't1' });
  assert.deepEqual(
    day2.noticesDue.map((n) => n.noticeIndex),
    [2],
  );
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due', 'day 2 is still grace');

  clock.advance(24);
  const day3 = await service.sweep({ tenantId: 't1' });
  assert.equal(day3.stopped, 1);
  assert.equal(store.subscriptions.get('s1')?.status, 'suspended_nonpayment');
  assert.deepEqual(day3.noticesDue, [], 'the three notices are not re-sent at the stop');

  // Paying restores everything, and it is the payment that does it — not the clock.
  clock.advance(1);
  const restored = await deliver(
    service,
    sandbox,
    renewal('2026-09-04T01:00:00.000Z', '2026-10-04T01:00:00.000Z'),
    clock.now(),
    'evt_pay',
  );
  assert.equal(restored.outcome, 'applied');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
  assert.equal(store.subscriptions.get('s1')?.graceEndsAt, null);
});

test('the grace window is 3 days, measured from the failure', async () => {
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active' });
  await deliver(
    service,
    sandbox,
    {
      kind: 'renewal_failed',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      attemptedAt: T0,
      reason: 'card declined',
    },
    new Date(T0),
    'evt_fail',
  );
  assert.equal(
    store.subscriptions.get('s1')?.graceEndsAt,
    new Date(Date.parse(T0) + BILLING_GRACE_HOURS * 3_600_000).toISOString(),
  );
});

// ---------------------------------------------------------------------------------------------
// The reconciliation drill (pack 13 § 4 and § 14). A missing webhook is a question, never a
// verdict.
// ---------------------------------------------------------------------------------------------

test('a period that ended with no webhook is reconciled from the provider answer', async () => {
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', 59_000));

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.examined, 1);
  assert.equal(swept.unreconciled, 0);
  assert.equal(store.subscriptions.get('s1')?.currentPeriodEnd, '2026-10-01T00:00:00.000Z');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');

  // THE LEDGER ROW, and its absence is what the previous version of this test could not see: it
  // asserted the period end and the status and never looked at `periods`, so a reconciliation that
  // advanced a customer with no record of what paid for it read green.
  assert.equal(store.periods.size, 1, 'a reconciled period must be recorded, not merely applied');
  const period = [...store.periods.values()][0] as { amountMinor: number; currency: string };
  assert.equal(period.amountMinor, 59_000, 'the amount must be the provider figure, not a zero');
  assert.equal(period.currency, 'INR');

  // And the event clock must be untouched, so the real webhook can still arrive and be applied.
  assert.equal(store.subscriptions.get('s1')?.lastAppliedEventAt, null);
});

test('a reconciled period is not double-recorded when the real webhook lands afterwards', async () => {
  const { store, sandbox, service, clock } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', 59_000));

  await service.sweep({ tenantId: 't1' });
  // Signed at the clock's own now: the replay window is 300s, and a webhook signed 24h earlier is
  // refused at the signature before it ever reaches the ledger question this test is asking.
  const late = await deliver(
    service,
    sandbox,
    renewal(T0, '2026-10-01T00:00:00.000Z'),
    clock.now(),
    'evt_late',
  );

  // The webhook is APPLIED, not discarded as stale — which is what the old `lastAppliedEventAt`
  // stamp caused — and it writes no second period row.
  assert.equal(late.outcome, 'applied');
  assert.equal(store.periods.size, 1);
});

test('a provider that will not say what it collected does not move the tenant', async () => {
  // Advancing a period while inventing `amountMinor: 0` satisfies "no activation without a recorded
  // payment" with a number nobody collected.
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', null));

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 1);
  assert.equal(store.periods.size, 0);
  assert.equal(store.subscriptions.get('s1')?.currentPeriodEnd, T0);
});

test('a provider that says the subscription is halted does not renew it', async () => {
  // The previous version read only the period end, so a halted or cancelled subscription whose
  // period end happened to sit in the future was read as "renewed" and switched the product back
  // on for a customer who is not paying.
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot({
    ...liveSnapshot('2026-10-01T00:00:00.000Z', 59_000),
    live: false,
    status: 'halted',
  });

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 1);
  assert.equal(store.periods.size, 0);
  assert.equal(store.subscriptions.get('s1')?.currentPeriodEnd, T0);
});

test('a provider that says the mandate is revoked does not renew it', async () => {
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot({
    ...liveSnapshot('2026-10-01T00:00:00.000Z', 59_000),
    mandateState: 'revoked',
  });

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 1);
  assert.equal(store.periods.size, 0);
});

test('an unreachable provider moves the tenant in NEITHER direction and raises the alarm count', async () => {
  // Pack 13 § 4: "If the provider is unreachable, the subscription stays where it is, the failure
  // is recorded and alarmed, and the tenant is not touched." Both directions are asserted, because
  // asserting only "not stopped" would pass with a sweep that silently renewed everyone.
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.forgetSubscriptionSnapshot('sandbox_sub_s1');

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 1);
  assert.equal(swept.stopped, 0);
  const after = store.subscriptions.get('s1');
  assert.equal(after?.status, 'active');
  assert.equal(after?.currentPeriodEnd, T0, 'the period must not have advanced');
});

test('a provider that says the period has NOT advanced does not renew the subscription', async () => {
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot(liveSnapshot(T0, 59_000));

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 1);
  assert.equal(store.subscriptions.get('s1')?.currentPeriodEnd, T0);
  assert.equal(store.periods.size, 0);
});

test('the sweep only looks at this tenant, and only at subscriptions whose period has ended', async () => {
  const { store, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', currentPeriodEnd: T0 });
  store.seed({ subscriptionId: 's2', tenantId: 'other', currentPeriodEnd: T0 });
  store.seed({
    subscriptionId: 's3',
    tenantId: 't1',
    currentPeriodEnd: '2026-12-01T00:00:00.000Z',
  });
  store.seed({ subscriptionId: 's4', tenantId: 't1', status: 'cancelled', currentPeriodEnd: T0 });

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.examined, 1, 'only s1 is due for this tenant');
});

test('the sweep takes a lease that actually lasts, under its own identity', async () => {
  // FOUND BY THE MUTATION SWEEP, and it is the exact shape this repository keeps finding. The
  // test below proves the STORE honours a lease it was handed; it says nothing about the service
  // asking for one, so setting the lease duration to zero — which makes the lease expire the
  // instant it is taken and lets two sweepers charge the same period twice — left the suite green.
  const { store, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', currentPeriodEnd: T0 });

  await service.sweep({ tenantId: 't1' });

  assert.equal(store.lastLeaseRequest?.holder, 'sweeper-a');
  assert.ok(
    (store.lastLeaseRequest?.leaseMs ?? 0) > 0,
    'a lease that expires immediately is not a lease',
  );
});

test('a second sweeper cannot pick up a subscription the first one holds', async () => {
  const store = new InMemoryStore();
  const sandbox = new SandboxPaymentProvider('staging-only-signing-key');
  const clock = new BillingClock('staging', () => Date.parse('2026-09-02T00:00:00.000Z'));
  store.seed({ subscriptionId: 's1', tenantId: 't1', currentPeriodEnd: T0 });

  // Leased by someone else and not yet expired.
  store.leases.set('s1', {
    holder: 'sweeper-b',
    expiresAt: Date.parse('2026-09-02T00:01:00.000Z'),
  });

  const swept = await new BillingService(store, sandbox, clock, 'sandbox', 'sweeper-a').sweep({
    tenantId: 't1',
  });
  assert.equal(swept.examined, 0);
});

test('the sweep records when it last ran, so a stopped billing clock is visible', async () => {
  const { service } = harness();
  assert.equal(service.lastSuccessfulSweepAt, null);
  await service.sweep({ tenantId: 't1' });
  assert.equal((service.lastSuccessfulSweepAt as Date | null)?.toISOString(), T0);
});

// ---------------------------------------------------------------------------------------------
// ROUND 2, finding 1: THE TEST THAT WOULD HAVE CAUGHT IT. Nothing here seeds a row.
// ---------------------------------------------------------------------------------------------

test('an empty database is driven all the way to a recorded paid period', async () => {
  // EVERY OTHER TEST IN THIS FILE SEEDS. That is exactly why nothing noticed that no subscription
  // could ever be created: the suite only ever exercised a database that already had a customer in
  // it. This one starts genuinely empty and ends with money on the ledger.
  const { store, sandbox, service } = harness();
  assert.equal(store.subscriptions.size, 0, 'the database starts empty');

  // 1. Sign up.
  const created = await service.createSubscription({
    tenantId: 't1',
    subscriptionId: 's1',
    planId: 'starter',
    planVersion: 1,
    billingCadence: 'monthly',
    pinnedRateCardVersion: 1,
    currentPeriodStart: T0,
    currentPeriodEnd: '2026-10-01T00:00:00.000Z',
  });
  assert.equal(created.status, 'created');
  if (created.status !== 'created') return;
  // NOT ACTIVATED BY CREATION. Only a signature-verified payment may do that (pack 13 § 12), so a
  // brand-new subscription owes its first payment and no product is on.
  assert.equal(created.subscription.status, 'incomplete');
  assert.equal(created.subscription.isTest, true, 'a sandbox cell creates test rows');

  // 2. The customer approves the mandate. Still no money.
  const approved = await deliver(
    service,
    sandbox,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm1',
    },
    new Date(T0),
    'evt_mandate',
  );
  assert.equal(approved.outcome, 'applied');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
  assert.equal(store.periods.size, 0, 'a mandate is permission to charge, never a charge');

  // 3. The provider settles. THIS is what activates.
  const paid = await deliver(
    service,
    sandbox,
    renewal(T0, '2026-10-01T00:00:00.000Z'),
    new Date(T0),
    'evt_pay',
  );
  assert.equal(paid.outcome, 'applied');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
  assert.equal(store.periods.size, 1, 'the paid period is on the ledger');
});

test('a retried signup lands on the subscription it already created', async () => {
  const { store, service } = harness();
  const request = {
    tenantId: 't1',
    subscriptionId: 's1',
    planId: 'starter',
    planVersion: 1,
    billingCadence: 'monthly' as const,
    pinnedRateCardVersion: 1,
    currentPeriodStart: T0,
    currentPeriodEnd: '2026-10-01T00:00:00.000Z',
  };
  assert.equal((await service.createSubscription(request)).status, 'created');
  assert.equal((await service.createSubscription(request)).status, 'exists');
  assert.equal(store.subscriptions.size, 1, 'a retry must not create a second billable row');
});

test('a tenant cannot hold two live subscriptions', async () => {
  const { store, service } = harness();
  const base = {
    tenantId: 't1',
    planId: 'starter',
    planVersion: 1,
    billingCadence: 'monthly' as const,
    pinnedRateCardVersion: 1,
    currentPeriodStart: T0,
    currentPeriodEnd: '2026-10-01T00:00:00.000Z',
  };
  assert.equal(
    (await service.createSubscription({ ...base, subscriptionId: 's1' })).status,
    'created',
  );
  const second = await service.createSubscription({ ...base, subscriptionId: 's2' });
  assert.equal(second.status, 'refused');
  assert.equal(store.subscriptions.size, 1);
});

test('a subscription id belonging to another tenant is refused, never returned', async () => {
  const { store, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 'tenant-b' });
  const result = await service.createSubscription({
    tenantId: 't1',
    subscriptionId: 's1',
    planId: 'starter',
    planVersion: 1,
    billingCadence: 'monthly',
    pinnedRateCardVersion: 1,
    currentPeriodStart: T0,
    currentPeriodEnd: '2026-10-01T00:00:00.000Z',
  });
  assert.equal(result.status, 'refused');
  // `exists` would have handed one tenant another tenant's subscription record.
  assert.notEqual(result.status, 'exists');
});

test('a first period that does not move forward is refused', async () => {
  const { service } = harness();
  const result = await service.createSubscription({
    tenantId: 't1',
    subscriptionId: 's1',
    planId: 'starter',
    planVersion: 1,
    billingCadence: 'monthly',
    pinnedRateCardVersion: 1,
    currentPeriodStart: T0,
    currentPeriodEnd: T0,
  });
  assert.equal(result.status, 'refused');
});

// ---------------------------------------------------------------------------------------------
// ROUND 2, finding 3: two events must not overwrite each other.
// ---------------------------------------------------------------------------------------------

test('a write against a stale read is refused as a retryable conflict, not applied', async () => {
  // Inbox uniqueness and period uniqueness protect DIFFERENT things — one event applied once, one
  // period paid once — and neither serializes writes to the aggregate. Two distinct events can read
  // identical state, both pass the staleness check against what they read, and the second overwrite
  // silently discards the first.
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active' });

  // Someone else moves the row between our read and our write. The fake store models the real
  // store's `{subscriptionId, version}` filter, so a stale expected version matches nothing.
  const originalFind = store.findSubscription.bind(store);
  store.findSubscription = async (id: string) => {
    const record = await originalFind(id);
    if (record) store.subscriptions.set(id, { ...record, version: record.version + 1 });
    return record;
  };

  const result = await deliver(
    service,
    sandbox,
    renewal(T0, '2026-10-01T00:00:00.000Z'),
    new Date(T0),
    'evt_1',
  );

  assert.equal(result.outcome, 'conflict');
  // `conflict` is distinguished from `refused` because the caller SHOULD retry — and the inbox row
  // is left unfinished so the retry re-processes rather than being answered `duplicate` over a
  // change that never happened.
  assert.equal(store.inbox.get('sandbox::evt_1')?.outcome, 'received');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
});

// ---------------------------------------------------------------------------------------------
// ROUND 2, finding 6: the inbox key must not contain unsigned caller input.
// ---------------------------------------------------------------------------------------------

test('the same signed envelope cannot be replayed under a different provider label', async () => {
  // The HMAC covers timestamp, event id and body — not the `provider` field of the RPC payload,
  // which used to key the inbox. One genuine envelope could therefore claim a separate inbox row
  // per label and apply once per label.
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'incomplete' });
  const signed = sandbox.emit(renewal(T0, '2026-10-01T00:00:00.000Z'), new Date(T0), 'evt_1');

  const first = await service.applyProviderEvent({
    tenantId: 't1',
    provider: 'sandbox',
    rawBody: signed.rawBody,
    headers: signed.headers,
  });
  const relabelled = await service.applyProviderEvent({
    tenantId: 't1',
    provider: 'razorpay',
    rawBody: signed.rawBody,
    headers: signed.headers,
  });

  assert.equal(first.outcome, 'applied');
  assert.equal(relabelled.outcome, 'refused');
  assert.equal(store.periods.size, 1, 'one envelope, one payment, whatever it is labelled');
  assert.equal(store.inbox.size, 1, 'and one inbox row, not one per label');
});

test('a delayed first mandate delivery cannot clear a revocation', async () => {
  // The signed envelope timestamp — not local arrival time — is what orders `subscription_created`,
  // and the mandate ref is what separates a re-delivery from a new approval. Both are needed: the
  // delayed delivery below is signed EARLIER but arrives LATER.
  const { store, sandbox, service } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active' });

  await deliver(
    service,
    sandbox,
    {
      kind: 'mandate_revoked',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm1',
      revokedAt: T0,
    },
    new Date(T0),
    'evt_revoke',
  );
  assert.equal(store.subscriptions.get('s1')?.mandateState, 'revoked');

  const delayed = await deliver(
    service,
    sandbox,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm1',
    },
    // Signed a minute BEFORE the revocation, delivered after it, still inside the replay window.
    new Date(Date.parse(T0) - 60_000),
    'evt_mandate_late',
  );

  assert.notEqual(delayed.outcome, 'applied');
  assert.equal(store.subscriptions.get('s1')?.mandateState, 'revoked');
});

test('a delayed mandate approval is ordered by the SIGNED time, not by when it arrived', async () => {
  // FOUND BY THE MUTATION SWEEP, and it is the ninth instance of this shape in the lane's history:
  // the existing delayed-mandate test asserted the OUTCOME, and the outcome was produced by the
  // mandate-ref identity check rather than by the timestamp — so replacing the signed timestamp
  // with local arrival time left the suite green. This case uses a DIFFERENT mandate ref, which
  // identity cannot refuse, so only the ordering can.
  //
  // The two timestamps must sit inside the 300s replay window, which is what bounds how far apart
  // "signed" and "arrived" can be in reality.
  const at = (offsetSeconds: number) => new Date(Date.parse(T0) + offsetSeconds * 1000);
  const { store, sandbox, service } = harness({ nowIso: at(250).toISOString() });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active' });

  await deliver(
    service,
    sandbox,
    {
      kind: 'mandate_revoked',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm1',
      revokedAt: at(240).toISOString(),
    },
    at(240),
    'evt_revoke',
  );
  assert.equal(store.subscriptions.get('s1')?.mandateState, 'revoked');

  // Signed BEFORE the revocation, delivered after it, and naming a mandate the revocation never
  // mentioned. Applying it would be applying an out-of-order event.
  const earlier = await deliver(
    service,
    sandbox,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm2',
    },
    at(100),
    'evt_created_m2',
  );

  assert.equal(earlier.outcome, 'stale');
  assert.equal(store.subscriptions.get('s1')?.mandateState, 'revoked');
});

test('a reconciliation that cannot be written raises the alarm rather than passing quietly', async () => {
  // FOUND BY THE MUTATION SWEEP after round 2 restructured this path. `unreconciled` is incremented
  // in three places now — the provider guard, the write failure, and the catch — and only two of
  // them had a test. A reconciliation whose write is lost to a concurrent update must be counted:
  // it is a subscription the sweep looked at and could not settle, which is exactly what the alarm
  // is for.
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', 59_000));

  // Another writer moved the row: the compare-and-set finds nothing to match.
  store.saveSubscriptionState = async () => false;

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 1, 'a lost write is not a quiet success');
  assert.equal(store.subscriptions.get('s1')?.currentPeriodEnd, T0, 'and nothing moved');
});

// =============================================================================================
// ROUND 3. The two races are driven CONCURRENTLY: the sequential versions could not see either.
// =============================================================================================

/**
 * THE WHOLE SENTENCE, not a fragment of it. Asserting `/operator attention/` stayed green whatever
 * the rest of the reason said — and the rest of it used to state definitively that a payment had
 * been recorded, which is not knowable on this path: the marker is written on every refusal after a
 * cancellation, including a refused transition where no payment exists at all.
 */
/**
 * The transition's own terminal-status refusal, written out INDEPENDENTLY rather than built from the
 * status. A `/incomplete_expired/` fragment matched `WRONG terminal reason for incomplete_expired`
 * just as happily — which is how a fifth fragment assertion shipped inside the commit that fixed the
 * other four.
 */
const TERMINAL_REFUSAL_REASON = 'subscription is incomplete_expired and cannot transition';

const CANCELLED_IN_ERROR_REASON =
  'subscription s1 needs operator attention: its mandate was cancelled at the payment ' +
  'provider and the expiry was then refused. Check whether a payment was recorded before ' +
  'deciding whether to restore it or expire it.';

const SIGNUP = {
  planId: 'starter',
  planVersion: 1,
  billingCadence: 'monthly' as const,
  pinnedRateCardVersion: 1,
  currentPeriodStart: T0,
  currentPeriodEnd: '2026-10-01T00:00:00.000Z',
};

test('two tenants racing on the SAME subscription id never receive each other rows', async () => {
  // THE TENANT RACE. On a duplicate id the store reads the WINNER's row back, and the service used
  // to return it without rechecking the tenant — so the loser was handed another tenant's
  // subscription. Tenant isolation is the boundary this product is built on; a race is not an
  // exemption from it. The sequential version of this test passed against the pre-insert check and
  // never touched the read-back path at all.
  const { store, service } = harness();

  const [a, b] = await Promise.all([
    service.createSubscription({ ...SIGNUP, tenantId: 'tenant-a', subscriptionId: 'shared-id' }),
    service.createSubscription({ ...SIGNUP, tenantId: 'tenant-b', subscriptionId: 'shared-id' }),
  ]);

  const winner = store.subscriptions.get('shared-id');
  assert.ok(winner, 'exactly one insert must have landed');
  assert.equal(store.subscriptions.size, 1);

  for (const [answer, tenantId] of [
    [a, 'tenant-a'],
    [b, 'tenant-b'],
  ] as const) {
    if (answer.status === 'refused') continue;
    assert.equal(
      answer.subscription.tenantId,
      tenantId,
      'a tenant was handed a subscription belonging to another tenant',
    );
  }
  // And the loser must have been refused rather than served.
  assert.equal([a, b].filter((r) => r.status === 'refused').length, 1);
});

test('two concurrent signups for one tenant with DIFFERENT ids leave exactly one subscription', async () => {
  // The one-live-subscription rule was read-then-insert, and Mongo had uniqueness only on
  // `subscriptionId` — so two concurrent signups with distinct ids both read "none" and both
  // inserted. The partial unique index on the tenant's live slot is what actually decides it; the
  // fake store mirrors that index, or this test would prove nothing.
  const { store, service } = harness();

  const [a, b] = await Promise.all([
    service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' }),
    service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's2' }),
  ]);

  assert.equal(store.subscriptions.size, 1, 'a tenant must never end up with two billable rows');
  assert.equal([a, b].filter((r) => r.status === 'created').length, 1);
  assert.equal([a, b].filter((r) => r.status === 'refused').length, 1);
});

// ---------------------------------------------------------------------------------------------
// The provider-side creation path. Without it, create was an internal insert and nothing more.
// ---------------------------------------------------------------------------------------------

test('creating a subscription creates it AT THE PROVIDER and returns somewhere to pay', async () => {
  const { store, service } = harness();
  const created = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's1',
  });

  assert.equal(created.status, 'created');
  if (created.status !== 'created') return;
  // THE URL, ASSERTED. The test carried this name for a round without ever looking at it, and the
  // only implemented adapter returned none — so "returns somewhere to pay" was a claim nothing
  // checked. A signup that answers with nowhere to go is not a signup.
  assert.equal(created.authorizationUrl, 'veyviz-sandbox://mandate/s1');
  // A row with no provider subscription is a row nobody can pay against: no mandate exists
  // anywhere, and the only way a payment could arrive would be for a test to inject a signed event
  // no provider was ever asked to send.
  assert.equal(created.subscription.providerSubscriptionRef, 'sandbox_sub_s1');
  assert.equal(store.subscriptions.get('s1')?.providerSubscriptionRef, 'sandbox_sub_s1');
  assert.equal(created.subscription.status, 'incomplete', 'creating is still not activating');
});

test('a retry whose provider call never landed still gets its mandate', async () => {
  const { store, service } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });

  // Simulate the first attempt having died before the provider ref was saved.
  const row = store.subscriptions.get('s1');
  assert.ok(row);
  store.subscriptions.set('s1', { ...row, providerSubscriptionRef: null });

  const retry = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's1',
  });
  assert.equal(retry.status, 'exists');
  if (retry.status !== 'exists') return;
  assert.equal(store.subscriptions.get('s1')?.providerSubscriptionRef, 'sandbox_sub_s1');
});

test('a provider that cannot create the subscription is a refusal, not a half-built customer', async () => {
  const { sandbox, service } = harness();
  sandbox.createSubscription = async () => {
    throw new Error('provider unreachable');
  };
  const created = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's1',
  });
  assert.equal(created.status, 'refused');
});

// ---------------------------------------------------------------------------------------------
// A created subscription must be reconcilable.
// ---------------------------------------------------------------------------------------------

test('a subscription created by this service can actually be reconciled', async () => {
  // The signed `subscription_created` event carries the provider's handle, and the state had
  // nowhere to put it — so every row this service created kept `providerSubscriptionRef: null`,
  // and every sweep took the "nothing to ask" branch. Reconciliation was unreachable for exactly
  // the subscriptions the service made.
  const { store, sandbox, service, clock } = harness();
  // CREATED BY THE SERVICE, not seeded. Seeding was the reason this test could not see the defect
  // it is named for: the row it examined had never been through the create path at all.
  const created = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's1',
  });
  assert.equal(created.status, 'created');

  // Its first period has ended; the renewal is due.
  const row = store.subscriptions.get('s1');
  assert.ok(row);
  store.subscriptions.set('s1', { ...row, status: 'active', currentPeriodEnd: T0 });

  await deliver(
    service,
    sandbox,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm1',
    },
    clock.now(),
    'evt_mandate',
  );

  assert.equal(
    store.subscriptions.get('s1')?.providerSubscriptionRef,
    'sandbox_sub_s1',
    'the signed event carries the handle; the transition must save it',
  );

  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', 59_000));
  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 0, 'and the sweep must then be able to ask about it');
  assert.equal(store.periods.size, 1);
});

// ---------------------------------------------------------------------------------------------
// Reconciliation must rescue the case it was built for.
// ---------------------------------------------------------------------------------------------

test('a customer whose retry succeeded is rescued from grace, not suspended', async () => {
  // THE EXACT SCENARIO RECONCILIATION EXISTS FOR, and it was unreachable: the payment fails, the
  // provider's own retry succeeds, the success webhook is lost, and the sweep short-circuited into
  // the dunning ladder without ever asking the provider. We suspended a customer who had paid.
  const { store, sandbox, service, clock } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });

  await deliver(
    service,
    sandbox,
    {
      kind: 'renewal_failed',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      attemptedAt: T0,
      reason: 'card declined',
    },
    new Date(T0),
    'evt_fail',
  );
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due');

  // The provider retried on its own and took the money. We never heard.
  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', 59_000));

  clock.advance(72);
  const swept = await service.sweep({ tenantId: 't1' });

  assert.equal(swept.stopped, 0, 'a customer who has paid must not be suspended');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
  assert.equal(store.subscriptions.get('s1')?.graceEndsAt, null);
  assert.equal(store.periods.size, 1, 'and the payment we missed is now on the ledger');
});

/** Puts a subscription into grace with a recorded, signed `renewal_failed`. */
async function intoGrace(
  service: BillingService,
  sandbox: SandboxPaymentProvider,
  store: InMemoryStore,
) {
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  await deliver(
    service,
    sandbox,
    {
      kind: 'renewal_failed',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      attemptedAt: T0,
      reason: 'card declined',
    },
    new Date(T0),
    'evt_fail',
  );
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due');
}

test('a customer the provider AGREES has not paid runs the full ladder to suspension', async () => {
  // RETITLED AND CORRECTED. This test used to set no snapshot at all, so the sandbox provider threw
  // and it exercised the UNREACHABLE path while its name claimed the disagreement path — which is
  // exactly how "an outage may suspend a payer" survived a review. The provider now answers, and
  // answers that the subscription is not live.
  const { store, sandbox, service, clock } = harness();
  await intoGrace(service, sandbox, store);
  sandbox.setSubscriptionSnapshot({
    ...liveSnapshot(T0, 0),
    live: false,
    status: 'halted',
  });

  clock.advance(72);
  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.stopped, 1);
  assert.equal(store.subscriptions.get('s1')?.status, 'suspended_nonpayment');
});

test('an UNREACHABLE provider never advances dunning and never suspends anyone', async () => {
  // Pack 13 § 4, in as many words: "If the provider is unreachable, the subscription stays where it
  // is, the failure is recorded and alarmed, and the tenant is not touched." Cannot ask is not the
  // same as has not paid — the customer whose retry succeeded and whose webhook was lost is exactly
  // the one an outage would otherwise suspend.
  const { store, sandbox, service, clock } = harness();
  await intoGrace(service, sandbox, store);
  sandbox.forgetSubscriptionSnapshot('sandbox_sub_s1');

  clock.advance(72);
  const swept = await service.sweep({ tenantId: 't1' });

  assert.equal(swept.stopped, 0, 'an outage must not suspend a customer');
  assert.equal(swept.unreconciled, 1, 'but it must raise the alarm');
  assert.deepEqual(swept.noticesDue, [], 'and it must not advance the ladder either');
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due');
  assert.equal(store.subscriptions.get('s1')?.dunningNoticesRaised, 0);
});

test('the ladder resumes from the original failure once the provider answers again', async () => {
  // The outage delays the notices; it does not lose them, because `graceEndsAt` is pinned to the
  // failure rather than to the sweep. Asserted so "leave the tenant untouched" cannot quietly
  // become "a customer who stops paying during an outage is never stopped".
  const { store, sandbox, service, clock } = harness();
  await intoGrace(service, sandbox, store);
  sandbox.forgetSubscriptionSnapshot('sandbox_sub_s1');

  clock.advance(72);
  await service.sweep({ tenantId: 't1' });
  assert.equal(store.subscriptions.get('s1')?.status, 'past_due');

  sandbox.setSubscriptionSnapshot({ ...liveSnapshot(T0, 0), live: false, status: 'halted' });
  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.stopped, 1);
  assert.equal(store.subscriptions.get('s1')?.status, 'suspended_nonpayment');
});

// ---------------------------------------------------------------------------------------------
// Order independence on the money.
// ---------------------------------------------------------------------------------------------

test('a cancellation and a renewal sharing a timestamp record the same payment either way', async () => {
  // TWO DIFFERENT MONEY OUTCOMES FROM THE SAME PAIR OF EVENTS was the finding: renewal-first
  // recorded the payment; cancellation-first refused the renewal before any ledger write and the
  // payment vanished. The ledger row is now written for a signed renewal whatever the transition
  // then decides — a signed renewal is evidence money moved, and that is not a question the state
  // machine gets a vote on.
  const shared = '2026-09-15T00:00:00.000Z';

  async function run(order: 'renewal-first' | 'cancellation-first') {
    const { store, sandbox, service } = harness({ nowIso: shared });
    store.seed({
      subscriptionId: 's1',
      tenantId: 't1',
      status: 'active',
      currentPeriodEnd: shared,
    });
    const renewalEvent = renewal(shared, '2026-10-15T00:00:00.000Z');
    const cancelEvent = {
      kind: 'subscription_cancelled' as const,
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      effectiveAt: shared,
    };
    const first = order === 'renewal-first' ? renewalEvent : cancelEvent;
    const second = order === 'renewal-first' ? cancelEvent : renewalEvent;
    await deliver(service, sandbox, first, new Date(shared), 'evt_first');
    await deliver(service, sandbox, second, new Date(shared), 'evt_second');
    return store;
  }

  const a = await run('renewal-first');
  const b = await run('cancellation-first');

  assert.equal(a.periods.size, 1);
  assert.equal(
    b.periods.size,
    1,
    'the payment must be on the ledger whichever order the two events arrived in',
  );
  const amountA = [...a.periods.values()].map((p) => (p as { amountMinor: number }).amountMinor);
  const amountB = [...b.periods.values()].map((p) => (p as { amountMinor: number }).amountMinor);
  assert.deepEqual(amountA, amountB);
});

// ---------------------------------------------------------------------------------------------
// An abandoned signup must not block the customer forever.
// ---------------------------------------------------------------------------------------------

test('an abandoned signup expires and the customer can start again', async () => {
  // `authorization_window_elapsed` existed in the machine with NO CALLER, and the sweep leases only
  // product-on statuses, which `incomplete` is not. So a customer who closed the tab at the payment
  // page had every later signup refused against a row that would never go away.
  const { store, service, clock } = harness();
  const first = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's1',
  });
  assert.equal(first.status, 'created');

  // Inside the window: still blocked, which is correct — this is the customer's own open signup.
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS - 1);
  const tooSoon = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });
  assert.equal(tooSoon.status, 'refused');

  clock.advance(2);
  const later = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's3',
  });
  assert.equal(later.status, 'created', 'an abandoned signup must not block the customer forever');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete_expired');
});

test('a PAID subscription is never expired as an abandoned signup', async () => {
  // The expiry keys on `incomplete`, which is the only status that means "never paid". An active
  // customer whose period started long ago must not be swept aside to make room for a new signup.
  const { store, service, clock } = harness();
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodStart: T0 });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS * 10);

  const blocked = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });
  assert.equal(blocked.status, 'refused');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
});

test('a read-back that returns another tenant row is refused, deterministically', async () => {
  // THE CONCURRENT TEST ABOVE DOES NOT PIN THIS, and the mutation sweep is what showed it: which of
  // the two tenant checks fires there depends on microtask ordering, and when the loser's pre-read
  // already sees the winner's row the PRE-READ check refuses and the read-back path is never
  // exercised at all. Deleting the read-back recheck therefore left the suite green. This drives
  // that path directly, with no timing in it.
  const { store, service } = harness();
  const foreign = store.seed({ subscriptionId: 'shared-id', tenantId: 'tenant-a' });
  // The store answers "already exists" with a row this caller does not own — which is exactly what
  // a duplicate-key read-back does when two tenants raced on one caller-supplied id.
  store.findSubscription = async () => null;
  store.createSubscription = async () => ({ state: 'exists' as const, subscription: foreign });

  const answer = await service.createSubscription({
    ...SIGNUP,
    tenantId: 'tenant-b',
    subscriptionId: 'shared-id',
  });

  // The refusal is the assertion. Stated positively as well, because "refused" alone would also be
  // satisfied by a service that refused for some unrelated reason: the foreign row must never be
  // handed back under any status.
  assert.equal(answer.status, 'refused');
  assert.ok(
    !JSON.stringify(answer).includes('tenant-a'),
    'no part of the answer may carry the other tenant row',
  );
});

test('a store failure mid-sweep raises the alarm and touches nothing', async () => {
  // The sweep's catch is now a DIFFERENT path from the unreachable-provider branch: since
  // `tryReconcile` stopped throwing, only a store failure reaches it. It had no test, and the
  // mutation sweep found that too.
  const { store, sandbox, service } = harness({ nowIso: '2026-09-02T00:00:00.000Z' });
  store.seed({ subscriptionId: 's1', tenantId: 't1', status: 'active', currentPeriodEnd: T0 });
  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', 59_000));
  store.recordPeriod = async () => {
    throw new Error('disk full');
  };

  const swept = await service.sweep({ tenantId: 't1' });
  assert.equal(swept.unreconciled, 1);
  assert.equal(swept.stopped, 0);
  assert.equal(store.subscriptions.get('s1')?.currentPeriodEnd, T0);
});

// =============================================================================================
// ROUND 4.
// =============================================================================================

test('a signup that was paid for is never expired, even while it still says incomplete', async () => {
  // THE STATE THE OLD TEST COULD NOT SEE. It seeded `active`, so it never met the case that
  // actually occurs: the renewal ledger row is written BEFORE the compare-and-set, so a lost CAS
  // leaves a PAID PERIOD sitting beside `status: incomplete`. Expiring on status alone throws away
  // a customer who paid and releases their slot.
  const { store, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  // Money landed; the state write that would have moved the status was lost.
  await store.recordPeriod({ subscriptionId: 's1', periodStart: new Date(T0) });

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused', 'a paid subscription must not be expired to make room');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
  assert.equal(store.subscriptions.size, 1);
});

test('expiring a signup cancels it at the provider before releasing the slot', async () => {
  // The mandate lives at the provider. Releasing the slot while it is still active lets the
  // customer start a second signup and end up with TWO live mandates — and the provider charges on
  // both.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });

  const cancelled: string[] = [];
  const realCancel = sandbox.cancelSubscription.bind(sandbox);
  sandbox.cancelSubscription = async (input) => {
    cancelled.push(input.providerSubscriptionRef);
    return realCancel(input);
  };

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'created');
  assert.deepEqual(cancelled, ['sandbox_sub_s1'], 'the old mandate must be cancelled first');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete_expired');
});

test('a provider that cannot cancel refuses the expiry rather than freeing the slot', async () => {
  // The safe failure is refusing the new signup — annoying and recoverable — rather than two live
  // mandates for one customer, which is a double charge and is not.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  sandbox.cancelSubscription = async () => {
    throw new Error('provider unreachable');
  };

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete', 'the slot is not released');
  assert.equal(store.subscriptions.size, 1);
});

test('a customer who closed the payment tab can be sent back to it', async () => {
  // The retry used to answer `exists` with `authorizationUrl: null`, so a customer with a row, a
  // mandate and no URL had an unfinishable signup. The provider call is idempotent on the same key,
  // so re-asking returns the same subscription rather than a second one.
  const { service } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });

  const resumed = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's1',
  });
  assert.equal(resumed.status, 'exists');
  if (resumed.status !== 'exists') return;
  assert.equal(resumed.authorizationUrl, 'veyviz-sandbox://mandate/s1');
});

test('a subscription past the mandate stage is not sent back to the payment page', async () => {
  // The other direction: an active customer asking again must not be handed an approval URL, which
  // would invite them to authorise a second mandate.
  const { store, service } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  const row = store.subscriptions.get('s1');
  assert.ok(row);
  store.subscriptions.set('s1', { ...row, status: 'active', mandateState: 'active' });

  const again = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's1',
  });
  assert.equal(again.status, 'exists');
  if (again.status !== 'exists') return;
  assert.equal(again.authorizationUrl, null);
});

test('a signed mandate event fills in a provider handle the row does not have yet', async () => {
  // COVERAGE THIS LANE LOST AND THE SWEEP CAUGHT. Round 3 pinned this by seeding a row with a null
  // handle; round 4 changed that test to create through the service, which sets the handle from the
  // provider call — so the event path stopped being exercised and deleting it went green. Both
  // paths write that field and both need their own test. This is the real state a row is in when
  // the provider call landed but its response was lost.
  const { store, sandbox, service, clock } = harness();
  store.seed({
    subscriptionId: 's1',
    tenantId: 't1',
    status: 'incomplete',
    providerSubscriptionRef: null,
  });

  await deliver(
    service,
    sandbox,
    {
      kind: 'subscription_created',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerMandateRef: 'm1',
    },
    clock.now(),
    'evt_mandate',
  );

  assert.equal(
    store.subscriptions.get('s1')?.providerSubscriptionRef,
    'sandbox_sub_s1',
    'the signed event carries the handle; the transition must save it',
  );
});

// =============================================================================================
// ROUND 5.
// =============================================================================================

test('a payment landing mid-expiry wins, and the slot is not released', async () => {
  // THE EXACT INTERLEAVING: the webhook's period insert, then the expiry, then the webhook's own
  // compare-and-set. The round-4 branch checked payment evidence and then wrote the expiry as two
  // operations, so a payment arriving between them won the read and lost the write — leaving a paid
  // period beside a terminal `incomplete_expired`, the tenant slot released, and no redelivery able
  // to repair it because that status is terminal.
  const { store, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);

  // 1. The webhook records the payment. Nothing else has happened yet.
  await store.recordPeriod({ subscriptionId: 's1', periodStart: new Date(T0) });

  // 2. The expiry runs against a row it read BEFORE that payment: same version, stale knowledge.
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  // 3. The webhook's own state write would land here, and whether it wins or loses no longer
  //    decides anything: the expiry already had to lose.
  assert.equal(second.status, 'refused', 'a paid subscription must not be expired');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
  assert.notEqual(store.subscriptions.get('s1')?.status, 'incomplete_expired');
  assert.equal(store.subscriptions.size, 1, 'and the tenant slot is not released');
});

test('the payment marker is set before the period row, never after', async () => {
  // The invariant the expiry filter rests on. If a period could exist while the marker was still
  // null, the filter would match and expiry would win anyway — the fold would be decorative.
  const { store, service } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  assert.equal(store.subscriptions.get('s1')?.firstPaymentAt, null);

  await store.recordPeriod({ subscriptionId: 's1', periodStart: new Date(T0) });
  assert.equal(store.subscriptions.get('s1')?.firstPaymentAt, T0);
});

test('an ambiguous cancellation recovers once the provider confirms it is not live', async () => {
  // THE STRANDING CASE. The common cancel failure is ambiguous — it landed and the response was
  // lost — and without reconciliation every later signup attempt calls cancel again, fails again,
  // and is refused again, forever. Asking the provider what it thinks converts that into recovery.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  sandbox.cancelSubscription = async () => {
    throw new Error('gateway timeout');
  };
  // The cancel had in fact landed.
  sandbox.setSubscriptionSnapshot({
    ...liveSnapshot(T0, 0),
    live: false,
    status: 'cancelled',
    mandateState: 'revoked',
  });

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'created', 'the customer must not be stranded');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete_expired');
});

test('a provider that still says the mandate is live keeps the slot held', async () => {
  // The other direction, and it must stay refused: releasing here is the double charge.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  sandbox.cancelSubscription = async () => {
    throw new Error('gateway timeout');
  };
  sandbox.setSubscriptionSnapshot(liveSnapshot('2026-10-01T00:00:00.000Z', 0));

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
});

test('a provider that cannot be asked at all keeps the slot held', async () => {
  // Genuinely down: the cancel throws and so does the reconciliation. This is the residual, and it
  // is refused on purpose — see `l7-2.md` for what an operator has to do.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  sandbox.cancelSubscription = async () => {
    throw new Error('gateway timeout');
  };
  sandbox.forgetSubscriptionSnapshot('sandbox_sub_s1');

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
});

// =============================================================================================
// ROUND 6.
// =============================================================================================

test('a known-paid subscription is never cancelled at the provider', async () => {
  // THE GUARD RAN AFTER THE CANCEL. The atomic filter can only refuse the LOCAL write, so ordering
  // the provider call first meant a paying customer's mandate was cancelled and then their
  // subscription correctly kept: locally live, no longer billed at the provider, and nothing
  // anywhere saying so. The old test recorded the payment but never asserted the cancel was
  // suppressed, and the sandbox cancel has no observable side effect — so nothing could catch it.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });

  const cancelled: string[] = [];
  sandbox.cancelSubscription = async (input) => {
    cancelled.push(input.providerSubscriptionRef);
    return {
      subscriptionId: input.subscriptionId,
      providerSubscriptionRef: input.providerSubscriptionRef,
      status: 'cancelled' as const,
    };
  };

  await store.recordPeriod({ subscriptionId: 's1', periodStart: new Date(T0) });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);

  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  assert.deepEqual(cancelled, [], 'a paid customer must not have their mandate cancelled');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
});

test('a cancellation the provider reports as PENDING does not release the slot', async () => {
  // The contract offers `cancelled` and `cancellation_pending` and they mean different things:
  // pending means the mandate is still live, so releasing the tenant's slot on it lets the customer
  // authorise a second mandate and be charged on both. Discarding the distinction was a double
  // charge with a successful-looking return value.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  sandbox.cancelSubscription = async (input) => ({
    subscriptionId: input.subscriptionId,
    providerSubscriptionRef: input.providerSubscriptionRef,
    status: 'cancellation_pending' as const,
  });

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused', 'a pending cancellation is not a cancellation');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
  assert.equal(store.subscriptions.size, 1);
});

test('a cancellation the provider reports as CANCELLED does release the slot', async () => {
  // The other direction, so the fix above cannot be satisfied by refusing everything.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  sandbox.cancelSubscription = async (input) => ({
    subscriptionId: input.subscriptionId,
    providerSubscriptionRef: input.providerSubscriptionRef,
    status: 'cancelled' as const,
  });

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'created');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete_expired');
});

test('the payment marker keeps the EARLIEST payment, not the latest', async () => {
  // Mirrors the store's aggregation `$min`. A redelivery of a later period must not move the mark
  // forward — the mark is "when did money first land", and the expiry guard reads it as "has any".
  const { store, service } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });

  const later = new Date('2026-12-01T00:00:00.000Z');
  const earlier = new Date(T0);
  await store.recordPeriod({ subscriptionId: 's1', periodStart: later });
  assert.equal(store.subscriptions.get('s1')?.firstPaymentAt, later.toISOString());

  await store.recordPeriod({ subscriptionId: 's1', periodStart: earlier });
  assert.equal(store.subscriptions.get('s1')?.firstPaymentAt, earlier.toISOString());

  await store.recordPeriod({ subscriptionId: 's1', periodStart: later });
  assert.equal(
    store.subscriptions.get('s1')?.firstPaymentAt,
    earlier.toISOString(),
    'a later redelivery must not move the mark forward',
  );
});

// =============================================================================================
// ROUND 7. The cancellation window is DETECTED, not prevented — see the note in the service.
// =============================================================================================

test('a payment landing DURING the cancellation is recorded, and the slot is not released', async () => {
  // THE WINDOW THAT CANNOT BE CLOSED. The guard reads the marker, then the provider call happens at
  // another company; a payment landing in between still gets the mandate cancelled, and no database
  // filter reaches across that boundary. Two rounds narrowed this without closing it. So the goal
  // changed: notice afterwards and say so durably, and take the recoverable outcome.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);

  // The payment lands while we are talking to the provider — the exact interleaving, driven rather
  // than raced, because a concurrent test cannot pin which side won.
  sandbox.cancelSubscription = async (input) => {
    await store.recordPeriod({ subscriptionId: 's1', periodStart: new Date(T0) });
    return {
      subscriptionId: input.subscriptionId,
      providerSubscriptionRef: input.providerSubscriptionRef,
      status: 'cancelled' as const,
    };
  };

  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  // The recoverable direction: the slot stays held rather than a paying customer being expired.
  assert.equal(second.status, 'refused');
  if (second.status === 'refused') {
    assert.equal(second.reason, CANCELLED_IN_ERROR_REASON);
  }
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
  assert.equal(store.subscriptions.size, 1);
  // AND IT IS RECORDED. Silence here is a customer who quietly stops being billed.
  assert.ok(
    store.subscriptions.get('s1')?.mandateCancelledInErrorAt,
    'a mandate cancelled for a paying customer must leave a durable trace',
  );
});

test('a subscription already marked cancelled-in-error is never cancelled again', async () => {
  // Once the incident is recorded the row is an operator's problem, not the expiry path's. Retrying
  // would cancel a mandate that a support process may already have re-established.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  const row = store.subscriptions.get('s1');
  assert.ok(row);
  store.subscriptions.set('s1', { ...row, mandateCancelledInErrorAt: T0 });

  const cancelled: string[] = [];
  sandbox.cancelSubscription = async (input) => {
    cancelled.push(input.providerSubscriptionRef);
    return {
      subscriptionId: input.subscriptionId,
      providerSubscriptionRef: input.providerSubscriptionRef,
      status: 'cancelled' as const,
    };
  };

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  assert.deepEqual(cancelled, []);
});

test('the ordinary expiry is unaffected and still records nothing', async () => {
  // The other direction: detection must not fire when nothing went wrong, or the marker becomes
  // noise an operator learns to ignore.
  const { store, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);

  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'created');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete_expired');
  assert.equal(store.subscriptions.get('s1')?.mandateCancelledInErrorAt, null);
});

test('a live subscription past the window never reaches the provider at all', async () => {
  // The status guard is DEFENCE IN DEPTH over the transition, and the difference between them is a
  // side effect at another company: the transition refuses `authorization_window_elapsed` from
  // `active`, but it only runs AFTER the cancellation. Remove the status guard and an active
  // customer's mandate is cancelled before anything refuses — the expiry then correctly fails, and
  // the customer is left live here and unbilled there.
  const { store, sandbox, service, clock } = harness();
  store.seed({
    subscriptionId: 's1',
    tenantId: 't1',
    status: 'active',
    currentPeriodStart: T0,
  });

  const cancelled: string[] = [];
  sandbox.cancelSubscription = async (input) => {
    cancelled.push(input.providerSubscriptionRef);
    return {
      subscriptionId: input.subscriptionId,
      providerSubscriptionRef: input.providerSubscriptionRef,
      status: 'cancelled' as const,
    };
  };

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS * 10);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  assert.deepEqual(cancelled, [], 'an active subscription must never be cancelled by the expiry');
  assert.equal(store.subscriptions.get('s1')?.status, 'active');
});

test('the expiry write is the GUARDED one, even when both earlier guards saw nothing', async () => {
  // ROUND 7 MADE THIS HARD TO REACH AND THE SWEEP NOTICED. The payment guard and the post-cancel
  // re-read now catch almost every case, so the atomic filter became a third line of defence that
  // no service test exercised — swapping the guarded write for the ordinary one went green.
  //
  // This drives the remaining window deterministically: both reads see no payment, and the row has
  // one by the time the write runs. Only a write whose own filter tests the marker can refuse it.
  const { store, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);

  const stored = store.subscriptions.get('s1');
  assert.ok(stored);
  // The row really has a payment...
  store.subscriptions.set('s1', { ...stored, firstPaymentAt: T0 });
  // ...but every READ the expiry path makes says otherwise.
  const unpaid = { ...stored, firstPaymentAt: null };
  store.findSubscription = async (id: string) => (id === 's1' ? unpaid : null);
  store.findLiveSubscriptionForTenant = async () => unpaid;

  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused', 'the guarded write must refuse on the stored marker');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
  // AND THE DETECTION. The state was constructed and the assertion stopped here, so a refusal that
  // recorded nothing looked identical to one that did: the mandate cancelled, the customer paid,
  // and only a generic "your old signup is still open" reason to show for it.
  assert.ok(
    store.subscriptions.get('s1')?.mandateCancelledInErrorAt,
    'a refusal after a cancellation must record the incident, not just decline',
  );
  if (second.status === 'refused') {
    assert.equal(second.reason, CANCELLED_IN_ERROR_REASON);
  }
});

test('a payment landing INSIDE the guarded write is still detected and recorded', async () => {
  // THE NARROWEST WINDOW, driven deterministically. The post-cancel re-read cannot see this one:
  // the payment lands after that read and while the guarded write is executing. The write's own
  // filter refuses — which is the detection signal, and treating it as merely "held" is what lost
  // the case.
  const { store, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);

  const realExpire = store.expireAbandonedSubscription.bind(store);
  store.expireAbandonedSubscription = async (id, next, version) => {
    // The customer pays while we are performing the expiry.
    await store.recordPeriod({ subscriptionId: id, periodStart: new Date(T0) });
    return realExpire(id, next, version);
  };

  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  if (second.status === 'refused') {
    assert.equal(second.reason, CANCELLED_IN_ERROR_REASON);
  }
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete', 'the slot stays held');
  assert.ok(
    store.subscriptions.get('s1')?.mandateCancelledInErrorAt,
    'the incident must be recorded wherever the expiry refuses after a cancellation',
  );
});

test('a refusal with NO cancellation attempted records nothing', async () => {
  // The other direction, so the marker stays meaningful. A subscription inside its window is
  // refused without the provider ever being touched, and that is not an incident.
  const { store, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS - 1);

  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  if (second.status === 'refused') {
    assert.doesNotMatch(second.reason, /operator attention/);
  }
  assert.equal(store.subscriptions.get('s1')?.mandateCancelledInErrorAt, null);
});

test('a failed expiry with NO provider subscription records nothing', async () => {
  // REACHES THE FINAL RETURN with `cancelledAtProvider` false, which the window test above does not:
  // that one is refused at the window check and never gets near it. Without this, marking every
  // refusal as an incident went green — and a marker that fires on ordinary refusals is a queue an
  // operator learns to ignore.
  const { store, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  const row = store.subscriptions.get('s1');
  assert.ok(row);
  // No provider subscription, so nothing is cancelled...
  store.subscriptions.set('s1', { ...row, providerSubscriptionRef: null });
  // ...and the guarded write refuses anyway, e.g. because another writer moved the version.
  store.expireAbandonedSubscription = async () => false;

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.equal(second.status, 'refused');
  if (second.status === 'refused') {
    assert.doesNotMatch(second.reason, /operator attention/);
  }
  assert.equal(
    store.subscriptions.get('s1')?.mandateCancelledInErrorAt,
    null,
    'no mandate was cancelled, so there is no incident to record',
  );
});

test('a cancellation followed by a REFUSED transition is still recorded', async () => {
  // The third exit, and the mutation sweep showed it untested. It is not dead code: the transition
  // also refuses a stale clock input, and a provider event carrying a future timestamp leaves
  // `lastAppliedEventAt` ahead of the billing clock — so an `incomplete` subscription can reach the
  // transition and be refused there, after its mandate has already been cancelled.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  const row = store.subscriptions.get('s1');
  assert.ok(row);
  store.subscriptions.set('s1', { ...row, lastAppliedEventAt: '2099-01-01T00:00:00.000Z' });

  const cancelled: string[] = [];
  sandbox.cancelSubscription = async (input) => {
    cancelled.push(input.providerSubscriptionRef);
    return {
      subscriptionId: input.subscriptionId,
      providerSubscriptionRef: input.providerSubscriptionRef,
      status: 'cancelled' as const,
    };
  };

  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });

  assert.deepEqual(cancelled, ['sandbox_sub_s1'], 'the mandate was cancelled');
  assert.equal(second.status, 'refused');
  if (second.status === 'refused') {
    assert.equal(second.reason, CANCELLED_IN_ERROR_REASON);
  }
  assert.ok(
    store.subscriptions.get('s1')?.mandateCancelledInErrorAt,
    'a cancellation followed by any refusal must be recorded',
  );
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete');
});

test('a payment arriving AFTER the expiry completed is recorded as evidence, not lost', async () => {
  // THE RESIDUAL WAS WRONG AND THIS IS THE PROOF. The table claimed this window leaves nothing
  // recorded. It does not: `recordPeriod` runs BEFORE the transition is consulted, so the period
  // row and the `firstPaymentAt` marker both land, and the transition's terminal-status refusal is
  // then settled into the inbox with its reason. What is genuinely absent is automatic repair and
  // any correlation with the cancellation incident — not detection and not evidence.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);

  // The signup is abandoned and expires cleanly.
  const second = await service.createSubscription({
    ...SIGNUP,
    tenantId: 't1',
    subscriptionId: 's2',
  });
  assert.equal(second.status, 'created');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete_expired');

  // Then the customer's payment lands, late.
  const late = await deliver(
    service,
    sandbox,
    {
      kind: 'subscription_renewed',
      tenantId: 't1',
      subscriptionId: 's1',
      providerSubscriptionRef: 'sandbox_sub_s1',
      providerPaymentRef: 'pay_late',
      amountMinor: 59_000,
      currency: 'INR',
      periodStartsAt: clock.now().toISOString(),
      periodEndsAt: '2026-12-01T00:00:00.000Z',
    },
    clock.now(),
    'evt_late_payment',
  );

  // The subscription does NOT come back — `incomplete_expired` is terminal.
  assert.equal(late.outcome, 'refused');
  assert.equal(store.subscriptions.get('s1')?.status, 'incomplete_expired');

  // But the money is on the ledger, the marker is set, and the refusal is settled in the inbox with
  // its reason. An operator has all three to work from.
  assert.equal(store.periods.size, 1, 'the payment is recorded as evidence');
  assert.ok(store.subscriptions.get('s1')?.firstPaymentAt, 'and the marker is set');
  const inboxRow = store.inbox.get('sandbox::evt_late_payment');
  assert.equal(inboxRow?.outcome, 'refused');
  // THE WHOLE REASON, and its equality with what the caller was told. Two separate claims: the
  // inbox records the real refusal, and the caller is not told something different from what was
  // written down.
  assert.equal(inboxRow?.reason, TERMINAL_REFUSAL_REASON);
  assert.equal(late.reason, TERMINAL_REFUSAL_REASON);

  // AND WHAT IS ABSENT, asserted so the residual cannot drift back to claiming repair exists.
  assert.equal(
    store.subscriptions.get('s1')?.mandateCancelledInErrorAt,
    null,
    'nothing correlates a late payment with the cancellation incident — that is the real gap',
  );
});

test('a redelivery of the late payment is idempotent and adds no second period', async () => {
  // The provider retries what it was not acknowledged for. The evidence must not multiply.
  const { store, sandbox, service, clock } = harness();
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's1' });
  clock.advance(BILLING_AUTHORIZATION_WINDOW_HOURS + 1);
  await service.createSubscription({ ...SIGNUP, tenantId: 't1', subscriptionId: 's2' });

  const event = {
    kind: 'subscription_renewed' as const,
    tenantId: 't1',
    subscriptionId: 's1',
    providerSubscriptionRef: 'sandbox_sub_s1',
    providerPaymentRef: 'pay_late',
    amountMinor: 59_000,
    currency: 'INR' as const,
    periodStartsAt: clock.now().toISOString(),
    periodEndsAt: '2026-12-01T00:00:00.000Z',
  };

  const first = await deliver(service, sandbox, event, clock.now(), 'evt_late_payment');
  const again = await deliver(service, sandbox, event, clock.now(), 'evt_late_payment');

  assert.equal(first.outcome, 'refused');
  // A retrying provider is told duplicate, not failure, or it retries forever.
  assert.equal(again.outcome, 'duplicate');
  assert.equal(store.periods.size, 1, 'one payment, one ledger row, however many deliveries');
});
