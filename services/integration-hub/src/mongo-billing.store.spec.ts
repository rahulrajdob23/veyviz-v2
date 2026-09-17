/**
 * Direct specs against `MongoBillingStore` — the three mechanisms standing between a customer and
 * a double charge, none of which had a single assertion against them before.
 *
 * THE CEILING, STATED RATHER THAN IMPLIED, because a reader is entitled to know exactly what this
 * does and does not prove. These specs drive the store with `Model` doubles that CAPTURE the query
 * and update documents it builds. They prove we ask MongoDB for the right thing: `$setOnInsert` and
 * not `$set` on the inbox claim, the version inside the CAS *filter* and not merely incremented,
 * the lease predicate, and E11000 treated as success on exactly the two collections whose
 * uniqueness is the idempotency. **They do not prove MongoDB honours any of it** — that a unique
 * index actually refuses the second insert, or that `updateOne` is atomic against a concurrent
 * writer. Proving that needs a live server.
 *
 * The smallest thing that would close the gap: `mongodb-memory-server` as a devDependency and one
 * integration spec that inserts twice and expects E11000 from the real engine. It is NOT in this
 * repository's lockfile and it downloads a MongoDB binary on install, so adding it is a dependency
 * and network decision rather than a test decision — requested in `l7-2.md` and named here so the
 * gap is not mistaken for coverage.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { BillingSubscriptionRecord } from '@veyviz/contracts/dist/billing-commands';
import type { Model } from 'mongoose';
import { MongoBillingStore } from './mongo-billing.store';
import type { SubscriptionState } from './domain/subscription-status';
import {
  ProviderEventInboxSchema,
  type ProviderEventInboxEntity,
} from './models/provider-event-inbox.model';
import { SubscriptionSchema, type SubscriptionEntity } from './models/subscription.model';
import {
  SubscriptionPeriodSchema,
  type SubscriptionPeriodEntity,
} from './models/subscription-period.model';

type Call = { args: unknown[] };

/** Records every call and returns whatever the test queued. `exec()`/`lean()` chain as mongoose. */
function modelDouble(replies: Record<string, unknown[]> = {}) {
  const calls: Record<string, Call[]> = {};
  const queued = { ...replies };
  const record = (name: string, args: unknown[]) => {
    (calls[name] ??= []).push({ args });
    const list = queued[name];
    return list && list.length > 0 ? list.shift() : null;
  };
  const chain = (value: unknown) => ({
    lean: () => chain(value),
    exec: async () => value,
  });
  const model = {
    calls,
    findOne: (...args: unknown[]) => chain(record('findOne', args)),
    findOneAndUpdate: (...args: unknown[]) => chain(record('findOneAndUpdate', args)),
    updateOne: (...args: unknown[]) => chain(record('updateOne', args)),
    create: async (...args: unknown[]) => {
      const reply = record('create', args);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return model as unknown as Model<never> & { calls: Record<string, Call[]> };
}

/**
 * WHICH index refused matters and the fixtures say so: `subscriptionId` means "a retry, read the
 * winner back", the tenant index means "refuse this signup". A fixture without a `keyPattern` is
 * kept deliberately, because the fail-closed default for an unrecognisable duplicate is the tenant
 * case — refusing a signup is recoverable, handing back another tenant's row is not.
 */
function duplicateKeyError(keyPattern?: Record<string, number>) {
  return Object.assign(new Error('E11000 duplicate key error collection'), {
    code: 11000,
    ...(keyPattern ? { keyPattern } : {}),
  });
}

function storeWith(subscriptions = modelDouble(), periods = modelDouble(), inbox = modelDouble()) {
  return {
    store: new MongoBillingStore(
      subscriptions as unknown as Model<SubscriptionEntity>,
      periods as unknown as Model<SubscriptionPeriodEntity>,
      inbox as unknown as Model<ProviderEventInboxEntity>,
    ),
    subscriptions,
    periods,
    inbox,
  };
}

const NEXT: SubscriptionState = {
  status: 'incomplete_expired',
  currentPeriodStart: '2026-09-01T00:00:00.000Z',
  currentPeriodEnd: '2026-10-01T00:00:00.000Z',
  graceEndsAt: null,
  dunningNoticesRaised: 0,
  mandateState: 'active',
  providerSubscriptionRef: 'ref1',
  providerMandateRef: 'm1',
  revokedMandateRef: null,
  cancelAtPeriodEnd: false,
  lastAppliedEventAt: '2026-09-01T00:00:00.000Z',
};

const RECORD: BillingSubscriptionRecord = {
  subscriptionId: 's1',
  tenantId: 't1',
  planId: 'starter',
  planVersion: 1,
  billingCadence: 'monthly',
  pinnedRateCardVersion: 1,
  status: 'incomplete',
  currentPeriodStart: '2026-09-01T00:00:00.000Z',
  currentPeriodEnd: '2026-10-01T00:00:00.000Z',
  graceEndsAt: null,
  dunningNoticesRaised: 0,
  provider: 'sandbox',
  providerSubscriptionRef: null,
  mandateState: 'pending_customer_approval',
  providerMandateRef: null,
  revokedMandateRef: null,
  cancelAtPeriodEnd: false,
  lastAppliedEventAt: null,
  firstPaymentAt: null,
  mandateCancelledInErrorAt: null,
  version: 1,
  isTest: true,
};

// ---------------------------------------------------------------------------------------------
// The inbox claim: `$setOnInsert` only.
// ---------------------------------------------------------------------------------------------

test('claiming an inbox event never overwrites an existing row', () => {
  const { store, inbox } = storeWith();
  void store.claimInboxEvent({
    provider: 'sandbox',
    providerEventId: 'evt_1',
    tenantId: 't1',
    subscriptionId: 's1',
    kind: 'subscription_renewed',
    occurredAt: new Date('2026-09-01T00:00:00.000Z'),
  });

  const [filter, update, options] = inbox.calls.findOneAndUpdate[0].args as [
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  assert.deepEqual(filter, { provider: 'sandbox', providerEventId: 'evt_1' });
  // `$setOnInsert` and NOT `$set`: a redelivery must not overwrite the outcome of the attempt that
  // already ran, or a settled `applied` would be reset to `received` and re-processed.
  assert.ok('$setOnInsert' in update, 'the claim must use $setOnInsert');
  assert.ok(!('$set' in update), 'a claim that $sets would let a redelivery reset the outcome');
  assert.equal(options.upsert, true);
  // `new: false` returns the PRE-existing document, which is the only way `null` can mean
  // "this call inserted it". With `new: true` every claim would look like a duplicate.
  assert.equal(options.new, false);
});

test('an absent inbox row is claimed and an existing one is reported by its outcome', async () => {
  const fresh = storeWith(modelDouble(), modelDouble(), modelDouble({ findOneAndUpdate: [null] }));
  assert.deepEqual(await fresh.store.claimInboxEvent(claimRow()), { state: 'claimed' });

  const settled = storeWith(
    modelDouble(),
    modelDouble(),
    modelDouble({ findOneAndUpdate: [{ outcome: 'applied' }] }),
  );
  assert.deepEqual(await settled.store.claimInboxEvent(claimRow()), {
    state: 'settled',
    outcome: 'applied',
  });

  // `received` means a previous attempt claimed it and never finished. Reporting that as settled
  // would silently drop a payment.
  const unfinished = storeWith(
    modelDouble(),
    modelDouble(),
    modelDouble({ findOneAndUpdate: [{ outcome: 'received' }] }),
  );
  assert.deepEqual(await unfinished.store.claimInboxEvent(claimRow()), { state: 'unfinished' });
});

function claimRow() {
  return {
    provider: 'sandbox',
    providerEventId: 'evt_1',
    tenantId: 't1',
    subscriptionId: 's1',
    kind: 'subscription_renewed',
    occurredAt: new Date('2026-09-01T00:00:00.000Z'),
  };
}

// ---------------------------------------------------------------------------------------------
// The compare-and-set.
// ---------------------------------------------------------------------------------------------

test('a state write puts the version in the FILTER and increments it', async () => {
  const { store, subscriptions } = storeWith(modelDouble({ updateOne: [{ matchedCount: 1 }] }));
  assert.equal(await store.saveSubscriptionState('s1', NEXT, 7), true);

  const [filter, update] = subscriptions.calls.updateOne[0].args as [
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  // WITHOUT THE VERSION IN THE FILTER there is no compare-and-set at all — the increment alone
  // would let a stale writer overwrite and then bump the counter behind it.
  assert.deepEqual(filter, { subscriptionId: 's1', version: 7 });
  assert.deepEqual(update.$inc, { version: 1 });
});

test('a state write against a stale version reports failure rather than pretending', async () => {
  const { store } = storeWith(modelDouble({ updateOne: [{ matchedCount: 0 }] }));
  assert.equal(await store.saveSubscriptionState('s1', NEXT, 7), false);
});

test('a write that changes nothing still counts as won, because matching is the test', async () => {
  // `modifiedCount` is 0 when the new values equal the old ones — a legitimate re-application of the
  // same transition. Deciding on `modifiedCount` would report those as conflicts forever.
  const { store } = storeWith(modelDouble({ updateOne: [{ matchedCount: 1, modifiedCount: 0 }] }));
  assert.equal(await store.saveSubscriptionState('s1', NEXT, 7), true);
});

// ---------------------------------------------------------------------------------------------
// Creation, and E11000 as success — on exactly the collections where uniqueness IS the idempotency.
// ---------------------------------------------------------------------------------------------

test('a duplicate create is answered with the existing row, not an error', async () => {
  const { store, subscriptions } = storeWith(
    modelDouble({
      create: [duplicateKeyError({ subscriptionId: 1 })],
      findOne: [{ ...RECORD, ...asDocument() }],
    }),
  );
  const result = await store.createSubscription(RECORD);
  assert.equal(result.state, 'exists');
  assert.equal(result.subscription.subscriptionId, 's1');
  assert.equal(subscriptions.calls.findOne.length, 1, 'the loser re-reads rather than guessing');
});

test('any error that is NOT a duplicate key still throws', async () => {
  // Swallowing a write failure and calling it idempotency is how memory advances over a write that
  // did not happen.
  const { store } = storeWith(modelDouble({ create: [new Error('connection reset by peer')] }));
  await assert.rejects(() => store.createSubscription(RECORD), /connection reset/);
});

test('a duplicate period is a no-op success and any other error throws', async () => {
  const row = {
    subscriptionId: 's1',
    tenantId: 't1',
    periodStart: new Date('2026-09-01T00:00:00.000Z'),
    periodEnd: new Date('2026-10-01T00:00:00.000Z'),
    amountMinor: 59_000,
    currency: 'INR',
    isTest: true,
    providerEventId: 'evt_1',
  };
  const duplicate = storeWith(modelDouble(), modelDouble({ create: [duplicateKeyError()] }));
  assert.equal(await duplicate.store.recordPeriod(row), false);

  const fresh = storeWith(modelDouble(), modelDouble({ create: [{}] }));
  assert.equal(await fresh.store.recordPeriod(row), true);

  const broken = storeWith(modelDouble(), modelDouble({ create: [new Error('disk full')] }));
  await assert.rejects(() => broken.store.recordPeriod(row), /disk full/);
});

// ---------------------------------------------------------------------------------------------
// The lease and the sweep query.
// ---------------------------------------------------------------------------------------------

test('the sweep query is the indexed pair plus the lease predicate, never a scan', async () => {
  const now = new Date('2026-09-02T00:00:00.000Z');
  const { store, subscriptions } = storeWith(modelDouble({ findOneAndUpdate: [null] }));
  await store.leaseDueSubscriptions({
    tenantId: 't1',
    now,
    limit: 5,
    holder: 'sweeper-a',
    leaseMs: 60_000,
  });

  const [filter, update, options] = subscriptions.calls.findOneAndUpdate[0].args as [
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  assert.equal(filter.tenantId, 't1');
  // The compound index is `{status, currentPeriodEnd}`; both halves must be in the query or it
  // degrades into the full-collection scan pack 13 § 4 forbids.
  assert.deepEqual(filter.status, { $in: ['trialing', 'active', 'past_due'] });
  assert.deepEqual(filter.currentPeriodEnd, { $lte: now });
  // The lease predicate is what stops a second sweeper taking a row the first one holds. Without
  // it two sweepers charge the same period twice.
  assert.deepEqual(filter.$or, [
    { sweepLeaseExpiresAt: null },
    { sweepLeaseExpiresAt: { $lte: now } },
  ]);
  assert.deepEqual(
    (update.$set as Record<string, unknown>).sweepLeaseExpiresAt,
    new Date(now.getTime() + 60_000),
  );
  assert.equal((update.$set as Record<string, unknown>).sweepLeaseHolder, 'sweeper-a');
  // Oldest first, so a backlog drains in the order customers actually fell due.
  assert.deepEqual(options.sort, { currentPeriodEnd: 1 });
  assert.equal(options.new, true);
});

test('leasing stops at the limit and stops early when nothing is left', async () => {
  const document = { ...asDocument() };
  const { store, subscriptions } = storeWith(
    modelDouble({ findOneAndUpdate: [document, document, null, document] }),
  );
  const leased = await store.leaseDueSubscriptions({
    tenantId: 't1',
    now: new Date('2026-09-02T00:00:00.000Z'),
    limit: 10,
    holder: 'sweeper-a',
    leaseMs: 60_000,
  });
  assert.equal(leased.length, 2, 'a null answer means nothing is due; the loop must stop');
  assert.equal(subscriptions.calls.findOneAndUpdate.length, 3);
});

test('releasing a lease only touches a lease this sweeper holds', async () => {
  const { store, subscriptions } = storeWith(modelDouble({ updateOne: [{ matchedCount: 1 }] }));
  await store.releaseLease('s1', 'sweeper-a');
  const [filter] = subscriptions.calls.updateOne[0].args as [Record<string, unknown>];
  // Without the holder in the filter, a sweeper whose lease already expired would release the lease
  // its successor now holds, and both would work the same subscription.
  assert.deepEqual(filter, { subscriptionId: 's1', sweepLeaseHolder: 'sweeper-a' });
});

test('the live-subscription lookup keys on the same predicate as the uniqueness index', async () => {
  const { store, subscriptions } = storeWith(modelDouble({ findOne: [null] }));
  await store.findLiveSubscriptionForTenant('t1');
  const [filter] = subscriptions.calls.findOne[0].args as [Record<string, unknown>];
  // THE SAME PREDICATE THE PARTIAL UNIQUE INDEX IS BUILT ON. A lookup that restated the statuses
  // instead could disagree with the constraint, and then one of them would be wrong about which
  // rows hold the tenant's single live slot.
  assert.deepEqual(filter, { tenantId: 't1', liveSubscription: true });
});

test('a duplicate on the TENANT index refuses the signup, never reads a row back', async () => {
  // The two unique indexes mean opposite things. Reading back on the tenant index would hand the
  // racing signup the row that already occupied the slot — another tenant's, if the ids collided.
  const { store, subscriptions } = storeWith(
    modelDouble({ create: [duplicateKeyError({ tenantId: 1 })] }),
  );
  assert.deepEqual(await store.createSubscription(RECORD), { state: 'tenantConflict' });
  assert.equal(subscriptions.calls.findOne, undefined, 'nothing may be read back on this path');
});

test('an unrecognisable duplicate fails closed to the tenant case', async () => {
  // An older driver, or a wrapped error, carries no `keyPattern`. Refusing a signup is recoverable;
  // handing back a row we cannot prove belongs to this tenant is not.
  const { store } = storeWith(modelDouble({ create: [duplicateKeyError()] }));
  assert.deepEqual(await store.createSubscription(RECORD), { state: 'tenantConflict' });
});

test('the derived live column is written from the status on create and on every state write', async () => {
  // The column and the status must not be able to drift: the partial unique index is built on the
  // column, so a finished subscription whose column still said live would hold its tenant's slot
  // forever, and a live one whose column said otherwise would let a second subscription in.
  const created = storeWith(modelDouble({ create: [{}] }));
  await created.store.createSubscription({ ...RECORD, status: 'incomplete' });
  const [document] = created.subscriptions.calls.create[0].args as [Record<string, unknown>];
  assert.equal(document.liveSubscription, true);

  const finished = storeWith(modelDouble({ create: [{}] }));
  await finished.store.createSubscription({ ...RECORD, status: 'cancelled' });
  const [cancelledDocument] = finished.subscriptions.calls.create[0].args as [
    Record<string, unknown>,
  ];
  assert.equal(cancelledDocument.liveSubscription, false);

  const written = storeWith(modelDouble({ updateOne: [{ matchedCount: 1 }] }));
  await written.store.saveSubscriptionState('s1', { ...NEXT, status: 'cancelled' }, 1);
  const [, update] = written.subscriptions.calls.updateOne[0].args as [
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  assert.equal((update.$set as Record<string, unknown>).liveSubscription, false);
  // And the provider handle, without which the sweep can never ask about this subscription.
  assert.equal((update.$set as Record<string, unknown>).providerSubscriptionRef, 'ref1');
});

/** A lean() document as mongoose returns it: Dates, not ISO strings. */
function asDocument() {
  return {
    ...RECORD,
    currentPeriodStart: new Date(RECORD.currentPeriodStart),
    currentPeriodEnd: new Date(RECORD.currentPeriodEnd),
    graceEndsAt: null,
    lastAppliedEventAt: null,
  };
}

// ---------------------------------------------------------------------------------------------
// The declared indexes. Nothing inspected them, so deleting one left the whole suite green.
// ---------------------------------------------------------------------------------------------

test('the schema declares every index the money correctness rests on', () => {
  // WITHOUT THIS, DELETING AN INDEX IS INVISIBLE. The concurrent race tests drive an in-memory
  // store that MIRRORS these constraints, so they pass whether or not the real collection has
  // them — the mirror is what makes the service logic testable, and it is also what makes the
  // declaration unguarded. This reads the declaration itself.
  const declared = SubscriptionSchema.indexes() as [
    Record<string, number>,
    Record<string, unknown>,
  ][];
  const find = (fields: Record<string, number>) =>
    declared.find(([keys]) => JSON.stringify(keys) === JSON.stringify(fields));

  assert.ok(find({ subscriptionId: 1 })?.[1].unique, 'subscription identity must be unique');
  assert.ok(find({ status: 1, currentPeriodEnd: 1 }), 'the sweep query must be served by an index');

  // ONE LIVE SUBSCRIPTION PER TENANT — the database half of the fix for the concurrent-signup race.
  const tenantKeyed = declared.filter(
    ([keys]) => JSON.stringify(keys) === JSON.stringify({ tenantId: 1 }),
  );
  assert.equal(
    tenantKeyed.length,
    1,
    'exactly one {tenantId} index — a duplicate is built for nothing',
  );
  const tenantSlot = tenantKeyed[0];
  assert.ok(tenantSlot, 'the tenant live-slot index must be declared');
  assert.equal(tenantSlot?.[1].unique, true, 'it is the uniqueness that stops the race');
  // PARTIAL, and on an equality predicate. A plain unique index here would refuse a customer's
  // SECOND subscription forever after they cancelled their first; an `$in` predicate is only
  // accepted by newer servers, which is why the column is a derived boolean.
  assert.deepEqual(
    tenantSlot?.[1].partialFilterExpression,
    { liveSubscription: true },
    'a plain unique index would block every returning customer',
  );
});

test('the period and inbox uniqueness that make retries idempotent are declared', () => {
  const periods = SubscriptionPeriodSchema.indexes() as [
    Record<string, number>,
    Record<string, unknown>,
  ][];
  const period = periods.find(
    ([keys]) => JSON.stringify(keys) === JSON.stringify({ subscriptionId: 1, periodStart: 1 }),
  );
  assert.equal(period?.[1].unique, true, 'a retried sweep must charge once');

  const inbox = ProviderEventInboxSchema.indexes() as [
    Record<string, number>,
    Record<string, unknown>,
  ][];
  const event = inbox.find(
    ([keys]) => JSON.stringify(keys) === JSON.stringify({ provider: 1, providerEventId: 1 }),
  );
  assert.equal(event?.[1].unique, true, 'a replayed webhook must charge once');
});

/**
 * Applies the ONE update expression this store depends on for its semantics, to a document, so a
 * test can assert the RESULT rather than the request.
 *
 * ASSERTING THE REQUESTED OPERATOR IS WHAT LET THE LAST DEFECT THROUGH. The store asked for
 * `$min: { firstPaymentAt: <Date> }` and the test asserted exactly that — while MongoDB's UPDATE
 * operator `$min` keeps the lower value by BSON ordering, and BSON orders Null below Date, so
 * against a stored `null` it did nothing at all. The marker stayed null, the expiry filter kept
 * matching, and a paying customer could still be expired.
 *
 * DECLARED CEILING: this encodes MongoDB's documented AGGREGATION `$min` behaviour — which ignores
 * null and missing rather than ordering them — and it is not MongoDB. It is small enough to read in
 * one sitting, and it is the closest thing to the real semantics available without a server.
 */
function applyFirstPaymentPipeline(
  document: { firstPaymentAt?: Date | null },
  pipeline: { $set: { firstPaymentAt: { $min: [string, Date] } } }[],
): Date | null {
  const [, candidate] = pipeline[0].$set.firstPaymentAt.$min;
  const current = document.firstPaymentAt;
  // Aggregation `$min` ignores null and missing operands; it does not order them below dates.
  const values = [current, candidate].filter((value): value is Date => value instanceof Date);
  if (values.length === 0) return null;
  return values.reduce((lowest, value) => (value < lowest ? value : lowest));
}

test('the payment marker actually LANDS, in every state the document can be in', async () => {
  // THE RESULT, NOT THE REQUEST. Four states, and the one that mattered is `null` — the state every
  // subscription this service creates starts in.
  const { store, subscriptions } = storeWith(
    modelDouble({ updateOne: [{ matchedCount: 1 }] }),
    modelDouble({ create: [{}] }),
  );
  const paidAt = new Date('2026-09-15T00:00:00.000Z');
  await store.recordPeriod({
    subscriptionId: 's1',
    tenantId: 't1',
    periodStart: paidAt,
    periodEnd: new Date('2026-10-15T00:00:00.000Z'),
    amountMinor: 59_000,
    currency: 'INR',
    isTest: true,
    providerEventId: 'evt_1',
  });

  const [, pipeline] = subscriptions.calls.updateOne[0].args as [
    Record<string, unknown>,
    { $set: { firstPaymentAt: { $min: [string, Date] } } }[],
  ];

  // A brand-new subscription: `firstPaymentAt` is null. THE DEFECT LIVED HERE.
  assert.deepEqual(
    applyFirstPaymentPipeline({ firstPaymentAt: null }, pipeline),
    paidAt,
    'a null marker must be replaced by the payment, or the expiry guard never engages',
  );
  // Field absent altogether.
  assert.deepEqual(applyFirstPaymentPipeline({}, pipeline), paidAt);
  // An earlier payment already recorded: a redelivery must not move the mark later.
  const earlier = new Date('2026-08-01T00:00:00.000Z');
  assert.deepEqual(applyFirstPaymentPipeline({ firstPaymentAt: earlier }, pipeline), earlier);
  // A later payment already recorded: the earlier one wins.
  const later = new Date('2026-12-01T00:00:00.000Z');
  assert.deepEqual(applyFirstPaymentPipeline({ firstPaymentAt: later }, pipeline), paidAt);
});

test('recording a period marks the aggregate FIRST, and never moves the mark later', async () => {
  // The invariant the expiry filter rests on: a period can only exist once the marker is set, so a
  // filter of `firstPaymentAt: null` cannot match after any money has landed. `$min` because a
  // redelivery of an older event must not push the first payment forward.
  const { store, subscriptions, periods } = storeWith(
    modelDouble({ updateOne: [{ matchedCount: 1 }] }),
    modelDouble({ create: [{}] }),
  );
  const periodStart = new Date('2026-09-01T00:00:00.000Z');
  await store.recordPeriod({
    subscriptionId: 's1',
    tenantId: 't1',
    periodStart,
    periodEnd: new Date('2026-10-01T00:00:00.000Z'),
    amountMinor: 59_000,
    currency: 'INR',
    isTest: true,
    providerEventId: 'evt_1',
  });

  const [filter, update] = subscriptions.calls.updateOne[0].args as [
    Record<string, unknown>,
    unknown,
  ];
  // NO VERSION IN THIS FILTER, deliberately: the marker is a fact about the past rather than a
  // state transition, so it must land even when the state write that follows loses its race.
  assert.deepEqual(filter, { subscriptionId: 's1' });
  // A PIPELINE, not an update operator. The operator form is the one whose null handling is wrong.
  assert.ok(Array.isArray(update), 'the marker must be a pipeline update, not $min');
  assert.deepEqual(update, [
    { $set: { firstPaymentAt: { $min: ['$firstPaymentAt', periodStart] } } },
  ]);
  assert.equal(periods.calls.create.length, 1, 'and the period row follows the mark');
});

test('the expiry write carries its precondition in its own filter', async () => {
  // CHECK AND DECISION AS ONE OPERATION. A separate "has anything been paid?" read followed by this
  // write is two, and a payment landing between them wins the read and loses the write — leaving a
  // paid period beside a terminal status that no redelivery can repair.
  const { store, subscriptions } = storeWith(modelDouble({ updateOne: [{ matchedCount: 1 }] }));
  assert.equal(await store.expireAbandonedSubscription('s1', NEXT, 7), true);

  const [filter, update] = subscriptions.calls.updateOne[0].args as [
    Record<string, unknown>,
    Record<string, unknown>,
  ];
  assert.deepEqual(filter, { subscriptionId: 's1', version: 7, firstPaymentAt: null });
  assert.deepEqual(update.$inc, { version: 1 });
  // And it releases the tenant slot through the same derived column every other write uses.
  assert.equal((update.$set as Record<string, unknown>).liveSubscription, false);
});

test('an expiry whose precondition no longer holds reports failure rather than pretending', async () => {
  const { store } = storeWith(modelDouble({ updateOne: [{ matchedCount: 0 }] }));
  assert.equal(await store.expireAbandonedSubscription('s1', NEXT, 7), false);
});

test('the wrong-cancellation marker is versionless and keeps the FIRST incident', () => {
  // Versionless for the same reason the payment marker is: it records something that already
  // happened at another company, so it must land regardless of what else is writing to the row. And
  // a pipeline `$min` rather than the update operator — the operator's BSON ordering puts Null
  // below Date and would silently do nothing, which is the round-6 defect in a second place.
  const { store, subscriptions } = storeWith(modelDouble({ updateOne: [{ matchedCount: 1 }] }));
  const at = new Date('2026-09-20T00:00:00.000Z');
  void store.markMandateCancelledInError('s1', at);

  const [filter, update] = subscriptions.calls.updateOne[0].args as [
    Record<string, unknown>,
    unknown,
  ];
  assert.deepEqual(filter, { subscriptionId: 's1' });
  assert.ok(Array.isArray(update), 'must be a pipeline update, not the $min operator');
  assert.deepEqual(update, [
    { $set: { mandateCancelledInErrorAt: { $min: ['$mandateCancelledInErrorAt', at] } } },
  ]);
});
