import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import type { TenantEntity } from './models/tenant.model';
import type { MeasurementPlanIntentService } from './entitlements/measurement-plan-intent.service';
import { TENANT_LIFECYCLE_ERROR_CODE } from './tenant-lifecycle';
import type { TenancyIdentityProvisioner } from './identity-provisioner';
import { TENANT_LIFECYCLE_STATES } from '@veyviz/contracts';
import {
  CAPABILITY_PACK_CATALOG,
  capabilityGrantFingerprint,
} from '@veyviz/shared/dist/domain/capability-pack-catalog';
import {
  LEASE_SAFETY_MARGIN_MS,
  LEASE_TAKEOVER_BUDGET_MS,
  ROLE_REPAIR_ACTOR_ID,
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_ERROR_CODES,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  TENANCY_CELL_ID_ENV_KEY,
  TENANT_CREATE_STEPS,
  TENANT_REPAIR_ROLES_STEPS,
  TenancyStepError,
  TenantOperationEngine,
  roleRepairIdempotencyKey,
  WITHHELD_DETAIL,
  WITHHELD_EVIDENCE,
  safeDetail,
  safeEvidenceRefs,
  safeFailureCode,
  upsertStepResult,
  type TenancyOperationStep,
  type TenancyStepContext,
} from './tenant-operation.engine';
import {
  ENTITLEMENT_READ_CAPABILITY_BYTES,
  hashEntitlementReadCapability,
} from './entitlements/entitlement-read-capability';
import { D15_MIGRATION_MODULE_SETS } from './entitlements/tenant-modules';
import {
  FakeCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeDocument,
} from './testing/fake-mongo';
import { TenantCatalogService } from './catalog/tenant-catalog.service';
import type { TenantCatalogStateEntity } from './models/tenant-catalog-state.model';
import type { TenantComponentStatusEntity } from './models/tenant-component-status.model';
import type {
  TenantProbeObservation,
  TenantVerificationPort,
  TenantVerificationProbe,
} from './verification/tenant-verification';

/**
 * A verifier that answers every probe the way the plan wants, so a run can reach `activate`.
 *
 * `served` for the positive probe and `refused` for the negative control, keyed on the probe's own
 * declared expectation — which is the ONE thing this fake must not do by hard-coding an id, because
 * an id typo in the plan would then still pass here.
 */
function agreeableVerifier(): TenantVerificationPort {
  return {
    async probe(probe: TenantVerificationProbe): Promise<TenantProbeObservation> {
      return { outcome: probe.expect, status: probe.expect === 'served' ? 200 : 404 };
    },
  };
}

const T0 = new Date('2026-08-05T10:00:00.000Z');
const TENANT_ID = '11111111-1111-4111-8111-111111111111';

// C2. A successor reclaims a live worker's row only if, between renewals, the far clock outruns the
// slack a renewal leaves on the lease. Skew, the renewal round-trip and the scheduling delay all
// spend that slack, so their sum must stay strictly under it — otherwise a 29 s skew plus a 2 s
// renewal reopens the one-second takeover window the round-3 review found. Renewing at a third of
// the lease (not a half) widens the slack to 40 s; this holds the constants to that budget.
//
// MUTATION PROOF (ii): widen `LEASE_RENEW_MS` back to `LEASE_MS / 2` and the margin drops to 30 s
// under a 35 s budget, so this goes red.
test('lease takeover budget stays strictly under the renewal safety margin', () => {
  assert.ok(
    LEASE_TAKEOVER_BUDGET_MS < LEASE_SAFETY_MARGIN_MS,
    `maxSkew + maxRenewRTT + maxSchedulingDelay (${LEASE_TAKEOVER_BUDGET_MS} ms) must be < ` +
      `LEASE_MS - LEASE_RENEW_MS (${LEASE_SAFETY_MARGIN_MS} ms)`,
  );
});

/** The cell a configured deployment says it is. Arbitrary, but a legal `cellIdSchema` value. */
const CELL_ID = 'veyviz-staging-asia-south1';

/**
 * Runs a body with `TENANCY_CELL_ID` set (or provably unset), and restores whatever was there.
 *
 * `process.env` is process-global and `node --test` runs this whole file in one process, so a test
 * that set the key and walked away would silently configure every test after it — including the one
 * whose entire point is that an unconfigured deployment refuses. The restore is in a `finally` for
 * the same reason: a failing assertion must not leak the value into the next test and turn one red
 * into a different one.
 */
async function withCellId<T>(cellId: string | undefined, body: () => Promise<T>): Promise<T> {
  const previous = process.env[TENANCY_CELL_ID_ENV_KEY];
  if (cellId === undefined) delete process.env[TENANCY_CELL_ID_ENV_KEY];
  else process.env[TENANCY_CELL_ID_ENV_KEY] = cellId;
  try {
    return await body();
  } finally {
    if (previous === undefined) delete process.env[TENANCY_CELL_ID_ENV_KEY];
    else process.env[TENANCY_CELL_ID_ENV_KEY] = previous;
  }
}

function seedTenant(collection: FakeCollection, overrides: FakeDocument = {}) {
  return collection.insert({
    id: TENANT_ID,
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState: 'DRAFT',
    planId: 'premium-shared',
    // Every tenant `normalizeCreateInput` mints carries one, so the default seed does too. The
    // absent case is a deliberate override in `tenant-invitation.step.spec.ts`, not the baseline.
    adminEmail: 'admin@acme-corp.example',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    ...overrides,
  });
}

function seedOperation(collection: FakeCollection, overrides: FakeDocument = {}) {
  return collection.insert({
    operationId: 'op-1',
    tenantId: TENANT_ID,
    idempotencyKey: 'key-1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.pending,
    nextAttemptAt: T0,
    actorId: 'operator-a',
    ...overrides,
  });
}

/**
 * Overrides only `stepsFor`. Everything the tests below actually exercise — the claim, the lease,
 * the guarded writes, the lifecycle transitions, the failure disposition — is the production code
 * path unchanged.
 */
class SteppedEngine extends TenantOperationEngine {
  private table: readonly TenancyOperationStep[] | undefined;

  static build(
    operations: FakeCollection,
    tenants: FakeCollection,
    table?: readonly TenancyOperationStep[],
    provisioner?: TenancyIdentityProvisioner,
    /** A pre-wrapped operation model, for the tests that need one of its writes to misbehave. */
    operationModel?: ReturnType<typeof fakeModel>,
    /** Likewise for the tenant model. The placement tests count the writes it actually applied. */
    tenantModel?: ReturnType<typeof fakeModel>,
    /**
     * Only the full-table tests need this: `project-catalog` refuses terminally without a
     * publisher (`requireCatalog`), so a run that has to reach step 7 has to be given one.
     */
    catalog?: TenantCatalogService,
    /**
     * The verification canary's port. Absent is the PRODUCTION default today — no chart supplies
     * `TENANCY_VERIFICATION_BASE_URL` — and absent means `verify` parks, so a test that wants a run
     * to reach `activate` has to supply one.
     */
    verifier?: TenantVerificationPort,
    plans?: MeasurementPlanIntentService,
  ): SteppedEngine {
    const engine = new SteppedEngine(
      (operationModel ?? fakeModel(operations)) as unknown as Model<TenantOperationEntity>,
      (tenantModel ?? fakeModel(tenants)) as unknown as Model<TenantEntity>,
      provisioner,
      catalog,
      verifier,
      undefined,
      plans,
    );
    engine.table = table;
    return engine;
  }

  protected stepsFor(operationType: string): readonly TenancyOperationStep[] | undefined {
    return this.table ?? super.stepsFor(operationType);
  }

  /**
   * The POLLER'S entry point, reachable from a test. `pump` is `protected` for exactly this: the
   * role-repair sweep runs from there and from nowhere else, so without a way to drive it the
   * wiring could be deleted with every suite still green.
   */
  pumpOnce(): Promise<boolean> {
    return this.pump();
  }
}

function recordingStep(
  name: string,
  options: { calls?: string[]; enterState?: TenancyOperationStep['enterState'] } = {},
): TenancyOperationStep {
  return {
    name,
    ...(options.enterState ? { enterState: options.enterState } : {}),
    async run() {
      options.calls?.push(name);
      return {};
    },
  };
}

function storedOperation(collection: FakeCollection): FakeDocument {
  return collection.documents[0];
}

/**
 * Drains the microtask queue after a mocked timer fires.
 *
 * `mock.timers.tick` runs the callback synchronously, but the heartbeat it runs is asynchronous —
 * one Mongo round trip and a `.then`. Without this, an assertion made straight after a tick reads
 * the state from before the renewal landed.
 */
async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

/**
 * A step that blocks until the test releases it, and says when it has actually started.
 *
 * A handshake, not a counted number of microtasks: every concurrency test below turns on the steal
 * or the renewal happening while the step body is genuinely in flight, and counting ticks silently
 * drifts into "it happened before the step ever started", which proves a different thing.
 */
function blockingStep(name: string): {
  step: TenancyOperationStep;
  entered: Promise<void>;
  release: () => void;
} {
  let release: () => void = () => {};
  let entered: () => void = () => {};
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  return {
    step: {
      name,
      async run() {
        entered();
        await blocked;
        return {};
      },
    },
    entered: started,
    release: () => release(),
  };
}

function stepResult(collection: FakeCollection, step: string): FakeDocument | undefined {
  return (storedOperation(collection).stepResults as FakeDocument[]).find(
    (entry) => entry.step === step,
  );
}

test('an empty operation store is idle, not an error', async () => {
  const engine = SteppedEngine.build(operationCollection(), tenantCollection());
  assert.deepEqual(await engine.runOnce(T0), { status: 'idle' });
});

test('an operation whose next attempt is in the future is not claimed', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations, { nextAttemptAt: new Date(T0.getTime() + 60_000) });

  const engine = SteppedEngine.build(operations, tenants);
  assert.deepEqual(await engine.runOnce(T0), { status: 'idle' });
  assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.pending);
});

// MUTATION PROOF (i): replace the atomic `findOneAndUpdate` in `claim()` with a `findOne(...)`
// followed by an `updateOne(...)` and this test goes red — both engines claim, `claimed.length`
// is 2 and `attemptCount` is 2. The fake's `find` yields to the microtask queue precisely so that
// a read-then-write claim interleaves the way two replicas would.
test('two pollers race one operation and exactly one wins the claim', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const a = SteppedEngine.build(operations, tenants);
  const b = SteppedEngine.build(operations, tenants);

  const [claimA, claimB] = await Promise.all([a.claim(T0), b.claim(T0)]);
  const claimed = [claimA, claimB].filter(Boolean);

  assert.equal(claimed.length, 1, 'exactly one poller may hold the claim');
  const row = storedOperation(operations);
  assert.equal(row.attemptCount, 1, 'the loser must not have burned an attempt');
  assert.equal(row.state, TENANCY_OPERATION_STATES.running);
  assert.ok([a.workerId, b.workerId].includes(row.claimOwner as string));
});

test('a claim that has outlived its lease is taken over by another worker', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const dead = SteppedEngine.build(operations, tenants);
  const alive = SteppedEngine.build(operations, tenants);

  assert.ok(await dead.claim(T0), 'the first worker claims');
  assert.equal(storedOperation(operations).claimOwner, dead.workerId);

  // Inside the lease: nobody else may touch it.
  assert.equal(await alive.claim(new Date(T0.getTime() + 59_000)), null);

  // Past it: the `$or` reclaims without any sweep task existing.
  const reclaimed = await alive.claim(new Date(T0.getTime() + 60_001));
  assert.ok(reclaimed);
  assert.equal(storedOperation(operations).claimOwner, alive.workerId);
  assert.equal(storedOperation(operations).attemptCount, 2);
});

// MUTATION PROOF: drop the `claimOwner: this.workerId` clause from `writeProgress`'s filter and
// this goes red — the stalled worker's write lands on the row another replica now owns, and both
// drive the same step.
test('a worker whose claim was stolen mid-step cannot record the step', async (t) => {
  // `Date` is mocked at T0 because the lease deadlines this test steps over are now written from
  // the writing worker's own clock (`leaseExpiresAt`), including the confirm-renew that fences the
  // step body. With a real clock the T0-relative steal below would be comparing against a deadline
  // an actual day in the future.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const slow = blockingStep('slow-step');
  const table = [slow.step];

  const stalled = SteppedEngine.build(operations, tenants, table);
  const successor = SteppedEngine.build(operations, tenants, table);

  const stalledRun = stalled.runOnce(T0);
  await slow.entered;
  assert.equal(storedOperation(operations).claimOwner, stalled.workerId);
  assert.equal(stepResult(operations, 'slow-step')?.state, TENANCY_STEP_STATES.running);

  // Its lease lapses and another replica takes the row while its step is still in flight.
  assert.ok(await successor.claim(new Date(T0.getTime() + 60_001)));
  assert.equal(storedOperation(operations).claimOwner, successor.workerId);

  slow.release();
  await assert.rejects(
    () => stalledRun,
    /tenancy_claim_lost/,
    'a stale claim holder must not be able to record anything',
  );
  assert.equal(storedOperation(operations).claimOwner, successor.workerId);
  assert.equal(stepResult(operations, 'slow-step')?.state, TENANCY_STEP_STATES.running);
});

// The fix for the counterexample that ran two external side effects for one operation: a 15 s
// lease with no renewal, around a step pack 03 line 62 sizes at "30-60 s". The claim fenced the
// later Mongo write and nothing at all fenced the Keycloak call.
//
// MUTATION PROOF (i): call `step.run(...)` directly in `drive` instead of through
// `withRenewedLease` and this goes red at the first check — the successor claims the row at
// T0+61s while the first worker is still inside the step.
test('a worker renews its lease while a long step runs, so no successor can reclaim under it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const slow = blockingStep('slow-step');
  const worker = SteppedEngine.build(operations, tenants, [slow.step]);
  const successor = SteppedEngine.build(operations, tenants, [slow.step]);

  const run = worker.runOnce(T0);
  // Mocked timers disable node:test's own per-test timeout, so nothing here may be allowed to
  // block forever: the step is released in a `finally`, and the run is given a sink so that a
  // failing assertion cannot turn into an unhandled rejection instead of a red test.
  void run.catch(() => {});
  await slow.entered;
  assert.equal(storedOperation(operations).claimOwner, worker.workerId);

  try {
    // Three half-lives: well past the point at which the un-renewed lease had already lapsed, and
    // past a whole lease beyond that.
    for (const elapsed of [30_000, 60_000, 90_000]) {
      t.mock.timers.tick(30_000);
      await flushMicrotasks();
      assert.equal(
        await successor.claim(new Date(T0.getTime() + elapsed + 1_000)),
        null,
        `the lease must still be held ${elapsed / 1_000}s into the step`,
      );
      assert.equal(storedOperation(operations).claimOwner, worker.workerId);
    }
  } finally {
    slow.release();
  }

  assert.deepEqual(await run, { status: 'completed', operationId: 'op-1' });
});

// The other half of the same guarantee. A renewal that fails means the row is gone, and the only
// safe thing left to do is stop AT ONCE — not when the abandoned call eventually returns, which
// on a wedged Keycloak is however long its socket timeout is. The step already in flight cannot
// be cancelled, which is why the IAM commands have to be converges (`identity-provisioner.ts`).
//
// The timing is the assertion, and it has to be, because the guarded writes already stop a stale
// worker from RECORDING anything: `writeProgress` is fenced on `claimOwner`, so a build with no
// heartbeat at all still ends in `tenancy_claim_lost` — just minutes later, having sat on a call
// nobody wanted. So this test asks whether the operation has been given up on WHILE the step is
// still in flight.
//
// MUTATION PROOF: make `renewClaim` swallow a `matchedCount` of 0 and this goes red on
// `still running` — the worker keeps waiting on the abandoned step.
test('a worker that cannot renew its lease gives up while the step is still in flight', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const slow = blockingStep('slow-step');
  const worker = SteppedEngine.build(operations, tenants, [slow.step]);
  const successor = SteppedEngine.build(operations, tenants, [slow.step]);

  const run = worker.runOnce(T0);
  await slow.entered;

  // A paused container, a long GC, a partitioned replica: the row is taken while the step runs.
  assert.ok(await successor.claim(new Date(T0.getTime() + 60_001)));
  assert.equal(storedOperation(operations).claimOwner, successor.workerId);

  // The handler is attached BEFORE the heartbeat can reject, or the rejection is unhandled.
  const abandoned = assert.rejects(() => run, /tenancy_claim_lost/);
  t.mock.timers.tick(30_000);
  await flushMicrotasks();

  // Real timers back, so the deadline below is a real one: mocked timers also disable node:test's
  // own per-test timeout, and a build that never gives up would otherwise hang the whole suite
  // instead of failing.
  t.mock.timers.reset();
  const settled = await Promise.race([
    run.then(
      () => 'resolved',
      () => 'rejected',
    ),
    new Promise((resolve) => setTimeout(() => resolve('still running'), 50)),
  ]);
  slow.release();

  assert.equal(settled, 'rejected', 'the worker must give up without waiting for the step');
  await abandoned;

  const row = storedOperation(operations);
  assert.equal(row.claimOwner, successor.workerId, 'the successor keeps the row');
  assert.equal(row.state, TENANCY_OPERATION_STATES.running);
  assert.equal(row.failureCode, undefined, 'an abandoned run records no failure either');
  assert.equal(stepResult(operations, 'slow-step')?.state, TENANCY_STEP_STATES.running);
});

// C1. The other half of "a renewal that fails means stop": it must mean stop for EVERY reason it
// can fail, not only for the one that says another worker owns the row.
//
// What it replaces: a Mongo timeout during renewal propagated raw, `isClaimLost` said no, and the
// step's catch treated an unreachable STORE as a failed STEP — it recorded a step result, moved
// the tenant to PROVISIONING_FAILED, released the operation back to PENDING and cleared the claim,
// all while the original RPC was still running. Every one of those is a write this worker had just
// proven it could not make safely.
//
// MUTATION PROOF (i): make `renewOrAbandon` re-raise the transport error unchanged (`throw error`
// in place of the `new Error(claimLost)`) and this goes red — the run rejects with
// `MongoNetworkTimeoutError` instead of `tenancy_claim_lost`, and the row is left FAILED, released
// and stripped of its claim.
test('a renewal that fails on the transport abandons exactly as a lost claim does', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const slow = blockingStep('slow-step');
  let inTheStep = false;
  const table = [
    {
      ...slow.step,
      failState: 'PROVISIONING_FAILED' as const,
      async run(context: TenancyStepContext) {
        inTheStep = true;
        return slow.step.run(context);
      },
    },
  ];

  const operationModel = fakeModel(operations);
  const realUpdateOne = operationModel.updateOne.bind(operationModel);
  // The heartbeat is the one write whose `$set` is the lease deadline, and `inTheStep` picks out
  // the one that runs UNDER the step body rather than the confirm-renew that fences it. Keyed on
  // the body and not on a renewal count, so this test keeps testing the heartbeat even if the
  // number of renewals before the body changes. Every other write is left working, so this is a
  // partition during renewal and not a store that has stopped answering altogether.
  operationModel.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      if (inTheStep && (update.$set as FakeDocument | undefined)?.claimExpiresAt) {
        throw new Error('MongoNetworkTimeoutError: connection timed out');
      }
      return realUpdateOne(filter, update).exec();
    },
  });

  const worker = SteppedEngine.build(operations, tenants, table, undefined, operationModel);

  const run = worker.runOnce(T0);
  const abandoned = assert.rejects(() => run, /tenancy_claim_lost/);
  await slow.entered;

  t.mock.timers.tick(30_000);
  await flushMicrotasks();
  // Real timers back before the deadline below: mocked timers also disable node:test's own
  // per-test timeout, so a build that never gives up must fail here rather than hang the suite.
  t.mock.timers.reset();
  const settled = await Promise.race([
    run.then(
      () => 'resolved',
      () => 'rejected',
    ),
    new Promise((resolve) => setTimeout(() => resolve('still running'), 50)),
  ]);
  slow.release();

  assert.equal(settled, 'rejected', 'a store it cannot reach is given up on, not waited out');
  await abandoned;

  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.running, 'no failure disposition is written');
  assert.equal(row.failureCode, undefined, 'an unreachable store is not a failed step');
  assert.equal(row.claimOwner, worker.workerId, 'nothing is released to a successor by hand');
  assert.equal(stepResult(operations, 'slow-step')?.state, TENANCY_STEP_STATES.running);
  assert.equal(
    tenants.documents[0].lifecycleState,
    'DRAFT',
    'a tenant is never moved to PROVISIONING_FAILED on a write the worker could not make',
  );
});

// C5. The claim can be arbitrarily old by the time a step body starts — a delayed Mongo response,
// a paused container, a long GC — and the first heartbeat is half a lease away. Before the
// confirm-renew, a worker whose row had already been taken made its remote call anyway and only
// found out 30 seconds later.
//
// MUTATION PROOF (v): delete the `await this.renewOrAbandon(operationId)` at the top of
// `withRenewedLease` and this goes red on `calls` — the step body runs, i.e. the RPC goes out,
// under a claim somebody else owns.
test('a body whose claim was lost before its first side effect makes no call at all', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const calls: string[] = [];
  const table = [recordingStep('remote-call', { calls })];
  const successor = SteppedEngine.build(operations, tenants, table);

  const operationModel = fakeModel(operations);
  const realUpdateOne = operationModel.updateOne.bind(operationModel);
  let stolen = false;
  operationModel.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      const result = await realUpdateOne(filter, update).exec();
      // The row is taken in the gap between the step-start write and the body — the exact window
      // the confirm-renew exists to cover, and the only one the step-start write cannot see.
      if (!stolen && (update.$set as FakeDocument | undefined)?.currentStep) {
        stolen = true;
        assert.ok(await successor.claim(new Date(T0.getTime() + 60_001)));
      }
      return result;
    },
  });

  const worker = SteppedEngine.build(operations, tenants, table, undefined, operationModel);
  await assert.rejects(() => worker.runOnce(T0), /tenancy_claim_lost/);

  assert.deepEqual(calls, [], 'a stale worker must not reach the remote system');
  assert.equal(storedOperation(operations).claimOwner, successor.workerId);
  assert.equal(stepResult(operations, 'remote-call')?.state, TENANCY_STEP_STATES.running);
});

test('the create step table is the pack 03 order, with the stubs declared not omitted', () => {
  assert.deepEqual(
    TENANT_CREATE_STEPS.map((step) => step.name),
    [
      'validate-intent',
      'await-approval',
      'reserve-placement',
      'provision-identity',
      'bootstrap-iam-roles',
      'dispatch-invitation',
      'project-catalog',
      'verify',
      'activate',
    ],
  );
});

// The position of `dispatch-invitation`, asserted as a RELATION rather than as an index, because
// an index moves whenever anything else does and this rule is not about index 5.
//
// IT IS THE WHOLE REASON THE STEP DELIVERS ANYTHING TODAY. `verify` now has a real body, but no
// chart supplies `TENANCY_VERIFICATION_BASE_URL`, so on every deployed cell it PARKS — an invitation
// dispatched after it would wait for a deploy that has not happened. Before it, the mail goes out on
// every create as the tree stands.
//
// MUTATION PROOF: move the `dispatch-invitation` entry in `TENANT_CREATE_STEPS` to sit after
// `verify` and this goes red on the second assertion.
test('the invitation is dispatched before verify, or it is never dispatched at all', () => {
  const order = TENANT_CREATE_STEPS.map((step) => step.name);
  assert.ok(
    order.indexOf('dispatch-invitation') > order.indexOf('bootstrap-iam-roles'),
    'the realm, its clients and its roles have to exist before an account can be invited into it',
  );
  assert.ok(
    order.indexOf('dispatch-invitation') < order.indexOf('verify'),
    'verify parks on a cell with no verifier, so anything after it may never run there',
  );
});

// RCA class 2, RE-AIMED FOR THE THIRD TIME, and the mechanism is the point of the comment. It was
// written against step 3, then moved to `project-catalog` when step 3 became real, and now moves
// again because `verify` became real too. Each move makes it strictly stronger: SEVEN real steps now
// have to run and record SUCCEEDED before the assertion it exists for can be reached at all.
//
// WHAT IT ASSERTS NOW, and it is a stronger property than the one it replaces. `verify` used to be
// `notImplementedStep`, which failed decisively — the right stub, but it meant a cell with no
// verifier and a cell with a BROKEN one were the same terminal failure. With the canary implemented,
// an unwired verifier resolves to `could-not-check`, which is neither: the operation PARKS, no
// attempt is spent, and the tenant is reported as waiting on an operator rather than as provisioned
// or as failed.
//
// THE CATALOG IS WIRED HERE ON PURPOSE. Without it `project-catalog` fails first, on
// `requireCatalog`, and this test would silently become a duplicate of
// `catalog/tenant-catalog.step.spec.ts:207` ('an unwired catalog publisher fails the step
// terminally') — proving "not wired" where its own header claims something else entirely.
//
// MUTATION PROOF (i): make `runTenantVerification` return `verified` for an absent port and this
// goes red — the operation completes and the tenant reaches ACTIVE having verified nothing, which is
// the single most expensive defect shape in this repository.
// MUTATION PROOF (ii): take `verificationCouldNotCheck` out of `CONFIGURATION_BLOCKED_CODES` and it
// goes red the other way — the operation fails terminally and the deploy that supplies the verifier
// moves nothing, because the claim query never selects FAILED.
test('a verifier nobody wired parks the operation: never verified, never failed', async () => {
  await withCellId(CELL_ID, async () => {
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { approvedBy: 'operator-b' });
    seedOperation(operations);

    const tenantModel = fakeModel(tenants);
    const catalog = new TenantCatalogService(
      fakeModel(
        new FakeCollection([['key']], { schemaVersion: 1 }),
      ) as unknown as Model<TenantCatalogStateEntity>,
      fakeModel(
        new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 }),
      ) as unknown as Model<TenantComponentStatusEntity>,
      tenantModel as unknown as Model<TenantEntity>,
    );
    const engine = SteppedEngine.build(
      operations,
      tenants,
      undefined,
      fakeProvisioner([]),
      undefined,
      tenantModel,
      catalog,
      // NO VERIFIER. This is production's own state today, not a contrived one.
    );
    const result = await engine.runOnce(T0);

    assert.equal(result.status, 'waiting');
    assert.equal(result.status === 'waiting' && result.step, 'verify');
    assert.equal(
      result.status === 'waiting' && result.state,
      TENANCY_OPERATION_STATES.waitingConfiguration,
    );

    const row = storedOperation(operations);
    assert.equal(row.state, TENANCY_OPERATION_STATES.waitingConfiguration);
    for (const done of [
      'validate-intent',
      'await-approval',
      'reserve-placement',
      'provision-identity',
      'bootstrap-iam-roles',
      // Pack 04's dispatch, and it is listed here rather than only in its own spec because THIS is
      // the test that proves it is in the production table and reached on the real path — before
      // `verify`, which is what makes the invitation go out on the tree as it stands.
      'dispatch-invitation',
      'project-catalog',
    ]) {
      assert.equal(stepResult(operations, done)?.state, TENANCY_STEP_STATES.succeeded, done);
    }
    // The step stays RUNNING and carries the REASON. A parked operation that does not say why is a
    // wall, not a queue.
    assert.equal(stepResult(operations, 'verify')?.state, TENANCY_STEP_STATES.running);
    assert.equal(
      stepResult(operations, 'verify')?.detailSafe,
      TENANCY_DETAIL_CODES.verificationNotConfigured,
    );
    // NEVER ACTIVE, and never even attempted: `activate` is the step after this one.
    assert.equal(stepResult(operations, 'activate'), undefined);
    assert.notEqual(tenants.documents[0].lifecycleState, 'ACTIVE');
  });
});

// THE PARK HAS TO SURVIVE ITS OWN RECHECK, and this is the test that proves it does.
//
// It exists because the obvious `failState: 'PROVISIONING_FAILED'` on `verify` — the value every
// other failable step on the table carries — makes the park UNRECOVERABLE, and nothing else in this
// suite would have caught it. `abandonAttempt` would move the tenant VERIFYING ->
// PROVISIONING_FAILED, and the recheck's `enterState` would then ask the machine for
// PROVISIONING_FAILED -> VERIFYING, which is not a declared edge: the operation dies terminally on
// its SECOND drive, naming a lifecycle error that has nothing to do with the reason it parked.
//
// MUTATION PROOF: add `failState: 'PROVISIONING_FAILED'` to the `verify` step and this goes red on
// the second drive with `tenancy_illegal_lifecycle_transition`. The first drive stays green, which
// is exactly why a single-drive test is not enough.
test('a parked verify is re-driven by the recheck rather than dying on an illegal transition', async () => {
  await withCellId(CELL_ID, async () => {
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { approvedBy: 'operator-b' });
    seedOperation(operations);

    const tenantModel = fakeModel(tenants);
    const catalog = new TenantCatalogService(
      fakeModel(
        new FakeCollection([['key']], { schemaVersion: 1 }),
      ) as unknown as Model<TenantCatalogStateEntity>,
      fakeModel(
        new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 }),
      ) as unknown as Model<TenantComponentStatusEntity>,
      tenantModel as unknown as Model<TenantEntity>,
    );
    const engine = SteppedEngine.build(
      operations,
      tenants,
      undefined,
      fakeProvisioner([]),
      undefined,
      tenantModel,
      catalog,
    );
    assert.equal((await engine.runOnce(T0)).status, 'waiting');
    const attemptsAfterFirstPark = storedOperation(operations).attemptCount;

    // The recheck, one interval later. `nextAttemptAt` is 30 s out, so this is the very next claim.
    const recheck = await engine.runOnce(new Date(T0.getTime() + 31_000));

    assert.equal(recheck.status, 'waiting');
    assert.equal(recheck.status === 'waiting' && recheck.step, 'verify');
    assert.notEqual(
      storedOperation(operations).failureCode,
      TENANT_LIFECYCLE_ERROR_CODE,
      'the recheck must re-run the probe, not die asking the machine for an undeclared edge',
    );
    assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.waitingConfiguration);
    // A park costs no attempt. `claim` increments on the way in and the park decrements it back, so
    // an operation can wait for a deploy indefinitely without exhausting a budget it never spent.
    assert.equal(storedOperation(operations).attemptCount, attemptsAfterFirstPark);
  });
});

// The other side of the same coin, and the FIRST time in this repository's history that a tenant
// reaches ACTIVE through the saga: with a verifier that answers, every step runs and `activate` — the
// step that has never once executed on this tree, because `verify` in front of it was a stub — runs.
//
// MUTATION PROOF: make the fake answer `refused` to the positive probe and this goes red; the
// operation fails at `verify` with `tenancy_verification_failed` and never reaches `activate`.
test('a verifier that answers takes the tenant all the way to ACTIVE', async () => {
  await withCellId(CELL_ID, async () => {
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { approvedBy: 'operator-b' });
    seedOperation(operations);

    const tenantModel = fakeModel(tenants);
    const catalog = new TenantCatalogService(
      fakeModel(
        new FakeCollection([['key']], { schemaVersion: 1 }),
      ) as unknown as Model<TenantCatalogStateEntity>,
      fakeModel(
        new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 }),
      ) as unknown as Model<TenantComponentStatusEntity>,
      tenantModel as unknown as Model<TenantEntity>,
    );
    const engine = SteppedEngine.build(
      operations,
      tenants,
      undefined,
      fakeProvisioner([]),
      undefined,
      tenantModel,
      catalog,
      agreeableVerifier(),
    );

    const result = await engine.runOnce(T0);

    assert.equal(result.status, 'completed');
    assert.equal(
      stepResult(operations, 'verify')?.detailSafe,
      TENANCY_DETAIL_CODES.verificationPassed,
    );
    assert.equal(stepResult(operations, 'activate')?.state, TENANCY_STEP_STATES.succeeded);
    assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');
  });
});

// MUTATION PROOF (ii): in `drive`'s catch block, record the failed step with
// `state: TENANCY_STEP_STATES.succeeded` and a `completedAt`. This test goes red on the step
// state, on the operation state and on the tenant state — three independent assertions, so the
// dishonesty cannot be hidden by fixing one of them.
test('a step exception surfaces on the step, the operation and the tenant', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  seedOperation(operations);

  const table = [
    {
      name: 'exploding-step',
      failState: 'PROVISIONING_FAILED' as const,
      async run(): Promise<never> {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.invalidIntent,
          TENANCY_DETAIL_CODES.slugNotDnsSafe,
          false,
        );
      },
    },
  ];
  const engine = SteppedEngine.build(operations, tenants, table);
  const result = await engine.runOnce(T0);

  assert.equal(result.status, 'failed');
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.failed);
  assert.equal(row.failureCode, TENANCY_OPERATION_ERROR_CODES.invalidIntent);
  assert.equal(row.failureDetailSafe, TENANCY_DETAIL_CODES.slugNotDnsSafe);
  assert.equal(row.claimOwner, undefined, 'a finished operation never stays claimed');
  assert.equal(row.claimExpiresAt, undefined);
  const step = stepResult(operations, 'exploding-step');
  assert.equal(step?.state, TENANCY_STEP_STATES.failed);
  assert.ok(step?.startedAt instanceof Date);
  assert.ok(step?.completedAt instanceof Date);
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
});

// Waiting on a human used to be recorded as a terminal `FAILED`, and the claim query never selects
// `FAILED` — so approval was a one-way door: an operator could set `approvedBy` and nothing would
// ever look at it again. It is a durable park now.
test('a tenant awaiting a human is parked, not failed, and spends nothing while it waits', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants); // no approvedBy
  seedOperation(operations);

  const result = await SteppedEngine.build(operations, tenants).runOnce(T0);

  assert.equal(result.status, 'waiting');
  assert.equal(result.status === 'waiting' && result.step, 'await-approval');

  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.waitingApproval);
  assert.equal(row.failureCode, undefined, 'a queued tenant has not failed at anything');
  assert.equal(row.failureDetailSafe, undefined);
  assert.equal(row.claimOwner, undefined, 'a parked operation holds no claim');
  assert.equal(row.attemptCount, 0, 'a recheck must not spend the retry budget');
  assert.ok((row.nextAttemptAt as Date).getTime() > T0.getTime(), 'it is due to be re-asked');
  assert.equal(
    stepResult(operations, 'await-approval')?.state,
    TENANCY_STEP_STATES.running,
    'the step is still in flight — on a person',
  );
  assert.equal(
    tenants.documents[0].lifecycleState,
    'PENDING_APPROVAL',
    'PROVISIONING_FAILED here would invite an operator to sweep a tenant that is merely queued',
  );
});

// MUTATION PROOF (iv): delete the `WAITING_APPROVAL` branch from `claim()`'s `$or` and this goes
// red — the resumed poll returns `idle`, exactly the executed counterexample: create waits,
// `approvedBy` is set, and the engine never moves again.
test('an approval that arrives while an operation waits is picked up by the next poll', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants); // no approvedBy
  seedOperation(operations);
  const engine = SteppedEngine.build(operations, tenants);

  assert.equal((await engine.runOnce(T0)).status, 'waiting');
  // Before the recheck is due there is nothing to claim: waiting is not a hot loop.
  assert.deepEqual(await engine.runOnce(new Date(T0.getTime() + 1_000)), { status: 'idle' });

  tenants.documents[0].approvedBy = 'operator-b';
  const resumed = await withCellId(CELL_ID, () => engine.runOnce(new Date(T0.getTime() + 31_000)));

  assert.equal(stepResult(operations, 'await-approval')?.state, TENANCY_STEP_STATES.succeeded);
  assert.equal(stepResult(operations, 'await-approval')?.detailSafe, TENANCY_DETAIL_CODES.approved);
  // REWRITTEN: it used to be enough that approval carried the saga into step 3 and step 3 failed.
  // Step 3 is real now, so the assertion is that approval carries the saga THROUGH placement — the
  // cell lands on the aggregate — and comes to rest at step 4, which this engine has no provisioner
  // for. An approval that unblocked nothing would still stop at `reserve-placement`.
  assert.equal(stepResult(operations, 'reserve-placement')?.state, TENANCY_STEP_STATES.succeeded);
  assert.equal(tenants.documents[0].cellId, CELL_ID);
  assert.equal(resumed.status === 'failed' && resumed.step, 'provision-identity');
});

// C4. Parking is the one disposition that costs an operation nothing: it hands the attempt back
// and re-runs the step on the next recheck, forever. Deciding it from the failure CODE alone made
// that reachable by any step, and the code is not always ours — `toStepFailure` lifts it off a 409
// body another service wrote. A downstream IAM answering `409 tenancy_approval_required` during
// `provision-identity` would have parked a tenant that is not waiting on anybody, refunded the
// attempt it had just spent, and retried the same failing call every 30 seconds without limit.
//
// MUTATION PROOF (iv): drop the `step.parksForApproval &&` clause from `drive`'s park branch and
// this goes red on every assertion — the operation parks, spends nothing, and never terminates.
test('an approval code raised by a step that does not await approval is an ordinary failure', async () => {
  for (const raise of [
    () => {
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.approvalRequired,
        TENANCY_DETAIL_CODES.operatorApprovalRequired,
        false,
      );
    },
    () => {
      // The shape that made this reachable from outside this service at all: somebody else's 409,
      // proposing its own code.
      throw Object.assign(new Error('conflict'), {
        getStatus: () => 409,
        getResponse: () => ({ code: TENANCY_OPERATION_ERROR_CODES.approvalRequired }),
      });
    },
  ]) {
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
    seedOperation(operations);

    const table = [
      {
        name: 'provision-identity',
        failState: 'PROVISIONING_FAILED' as const,
        async run(): Promise<never> {
          return raise();
        },
      },
    ];
    const result = await SteppedEngine.build(operations, tenants, table).runOnce(T0);

    assert.equal(result.status, 'failed', 'only the await-approval step may park');
    const row = storedOperation(operations);
    assert.equal(row.state, TENANCY_OPERATION_STATES.failed);
    assert.equal(row.attemptCount, 1, 'a step that failed must not be refunded its attempt');
    assert.equal(stepResult(operations, 'provision-identity')?.state, TENANCY_STEP_STATES.failed);
    assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
  }

  // And the step that IS declared to park still parks, so this is a narrowing and not a removal.
  assert.equal(
    TENANT_CREATE_STEPS.filter((step) => step.parksForApproval).map((step) => step.name).length,
    1,
  );
  assert.equal(TENANT_CREATE_STEPS.find((step) => step.parksForApproval)?.name, 'await-approval');
});

// The same trap, for the configuration park added in round 4, and it is worth its own test because
// the guard is a different one: `parksForApproval` is declared per step, but any step can be
// configuration-blocked, so what gates this park is that WE threw the error. Without that, a
// downstream service answering `409 tenancy_placement_cell_unconfigured` on any RPC would park a
// tenant on a ConfigMap key that is in fact set, refund the attempt it had just spent, and retry
// the same failing call every 30 seconds without limit.
//
// MUTATION PROOF: drop the `failure.authored &&` clause from `drive`'s configuration-park branch
// and this goes red on every assertion — the operation parks and never terminates.
test('a configuration code lifted off somebody else’s 409 is an ordinary failure, not a park', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  seedOperation(operations);

  const table = [
    {
      name: 'provision-identity',
      failState: 'PROVISIONING_FAILED' as const,
      async run(): Promise<never> {
        throw Object.assign(new Error('conflict'), {
          getStatus: () => 409,
          getResponse: () => ({
            code: TENANCY_OPERATION_ERROR_CODES.placementCellUnconfigured,
          }),
        });
      },
    },
  ];
  const result = await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.equal(result.status, 'failed', 'only a failure this service authored may park');
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.failed);
  assert.equal(row.attemptCount, 1, 'a step that failed must not be refunded its attempt');
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
});

test('a retryable failure is released back to PENDING with a backoff, not marked FAILED', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const table = [
    {
      name: 'flaky-step',
      async run(): Promise<never> {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable,
          undefined,
          true,
        );
      },
    },
  ];
  const result = await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.equal(result.status === 'failed' && result.retryable, true);
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.pending);
  assert.ok((row.nextAttemptAt as Date).getTime() > T0.getTime());
  assert.equal(row.claimOwner, undefined);
});

test('a retryable failure that has spent its attempt budget stops retrying and says so', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations, { attemptCount: 20 });

  const table = [
    {
      name: 'flaky-step',
      async run(): Promise<never> {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable,
          undefined,
          true,
        );
      },
    },
  ];
  const result = await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.equal(result.status === 'failed' && result.retryable, false);
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.failed);
  assert.equal(row.failureCode, TENANCY_OPERATION_ERROR_CODES.attemptsExhausted);
  assert.equal(row.nextAttemptAt, undefined);
});

// MUTATION PROOF (iii): add `'ACTIVE'` to `TENANT_LIFECYCLE_TRANSITIONS.DRAFT` and this goes red —
// the operation completes and a DRAFT tenant is published as ACTIVE without a single step of
// provisioning having run.
test('an illegal lifecycle transition is refused and the tenant is left alone', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants); // DRAFT
  seedOperation(operations);

  const table = [{ name: 'leaping-step', enterState: 'ACTIVE' as const, run: async () => ({}) }];
  const result = await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.equal(result.status, 'failed');
  assert.equal(result.status === 'failed' && result.failureCode, TENANT_LIFECYCLE_ERROR_CODE);
  assert.equal(result.status === 'failed' && result.retryable, false);
  assert.equal(tenants.documents[0].lifecycleState, 'DRAFT');
  assert.equal(stepResult(operations, 'leaping-step')?.state, TENANCY_STEP_STATES.failed);
});

test('an operation type this build does not know fails instead of completing with zero steps', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations, { operationType: 'tenant.teleport' });

  const result = await SteppedEngine.build(operations, tenants).runOnce(T0);

  assert.equal(
    result.status === 'failed' && result.failureCode,
    TENANCY_OPERATION_ERROR_CODES.unknownOperationType,
  );
  assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.failed);
});

test('an operation pointing at a tenant that is not there fails rather than silently idling', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedOperation(operations);

  const result = await SteppedEngine.build(operations, tenants).runOnce(T0);

  assert.equal(
    result.status === 'failed' && result.failureCode,
    TENANCY_OPERATION_ERROR_CODES.tenantMissing,
  );
});

test('a completed operation records every step and releases the claim', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedOperation(operations);

  const calls: string[] = [];
  const table = [
    recordingStep('first', { calls }),
    recordingStep('second', { calls, enterState: 'ACTIVE' as const }),
  ];
  const result = await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.deepEqual(result, { status: 'completed', operationId: 'op-1' });
  assert.deepEqual(calls, ['first', 'second']);
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.succeeded);
  assert.equal(row.claimOwner, undefined);
  assert.equal(row.currentStep, undefined);
  for (const name of ['first', 'second']) {
    const step = stepResult(operations, name);
    assert.equal(step?.state, TENANCY_STEP_STATES.succeeded);
    assert.ok(step?.startedAt instanceof Date);
    assert.ok(step?.completedAt instanceof Date);
  }
  assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');
});

// Kill and resume, part 1: the worker died BETWEEN steps.
test('a resumed operation skips the steps already recorded as succeeded', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  const done = new Date('2026-08-05T09:00:00.000Z');
  seedOperation(operations, {
    stepResults: [
      {
        step: 'first',
        startedAt: done,
        state: TENANCY_STEP_STATES.succeeded,
        completedAt: done,
        detailSafe: 'first_done',
      },
    ],
  });

  const calls: string[] = [];
  const table = [recordingStep('first', { calls }), recordingStep('second', { calls })];
  await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.deepEqual(calls, ['second'], 'a completed step must not run twice');
  const first = stepResult(operations, 'first');
  assert.equal((first?.completedAt as Date).getTime(), done.getTime(), 'its record is untouched');
  assert.equal(first?.detailSafe, 'first_done');
});

// Kill and resume, part 2: the worker died MID-step, leaving a RUNNING record behind.
test('a step left RUNNING by a dead worker is re-run, and replaces its stale record', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedOperation(operations, {
    stepResults: [
      {
        step: 'first',
        startedAt: new Date('2026-08-05T09:00:00.000Z'),
        state: TENANCY_STEP_STATES.running,
      },
    ],
    state: TENANCY_OPERATION_STATES.running,
    claimOwner: 'tenancy-dead-worker',
    claimExpiresAt: new Date('2026-08-05T09:00:15.000Z'),
  });

  const calls: string[] = [];
  const table = [recordingStep('first', { calls }), recordingStep('second', { calls })];
  await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.deepEqual(calls, ['first', 'second'], 'every step is a converge, so a half step re-runs');
  const results = storedOperation(operations).stepResults as FakeDocument[];
  assert.equal(
    results.filter((entry) => entry.step === 'first').length,
    1,
    'a re-run must overwrite its record, not append a second one',
  );
  assert.equal(stepResult(operations, 'first')?.state, TENANCY_STEP_STATES.succeeded);
});

// Kill and resume, part 3: the process died between the step body and the write that records it.
// MUTATION PROOF: move the success `writeProgress` before `step.run(...)` and this goes red — the
// step is recorded SUCCEEDED for work that never finished.
test('a Mongo failure recording a finished step leaves the step RUNNING, never SUCCEEDED', async (t) => {
  // Mocked `Date` for the same reason as the steal test above: the successor's reclaim at the end
  // is measured from T0, and every lease deadline is now written from the writing worker's clock.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedOperation(operations);

  const operationModel = fakeModel(operations);
  const realUpdateOne = operationModel.updateOne.bind(operationModel);
  // Selected by SHAPE, not by a write count: the step-start write carries `currentStep` alongside
  // the results and the lease renewals carry neither, so the only write this matches is the one
  // that would mark the finished step done. A counter here would have to be re-tuned every time
  // the engine gains or loses a write, which is how a test stops testing what it says it does.
  const marksStepDone = (update: FakeDocument) => {
    const set = update.$set as FakeDocument | undefined;
    return Boolean(set?.stepResults) && set?.currentStep === undefined;
  };
  operationModel.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      if (marksStepDone(update)) throw new Error('MongoNetworkError: connection reset');
      return realUpdateOne(filter, update).exec();
    },
  });

  const engine = new (class extends TenantOperationEngine {
    protected stepsFor() {
      return [recordingStep('first')];
    }
  })(
    operationModel as unknown as Model<TenantOperationEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
  );

  await assert.rejects(() => engine.runOnce(T0), /connection reset/);

  const row = storedOperation(operations);
  assert.equal(stepResult(operations, 'first')?.state, TENANCY_STEP_STATES.running);
  assert.equal(stepResult(operations, 'first')?.completedAt, undefined);
  assert.equal(
    row.state,
    TENANCY_OPERATION_STATES.running,
    'the row stays claimed until it lapses',
  );
  // And the lease is what unsticks it: a later worker reclaims through the same `$or`. There is
  // deliberately no `finally` that releases the claim here — the two ways to reach this line are a
  // lost claim, where releasing would strip a successor's ownership, and a Mongo the write just
  // failed against, where the release is a second write to the same broken store.
  const successor = SteppedEngine.build(operations, tenants, [recordingStep('first')]);
  assert.ok(await successor.claim(new Date(T0.getTime() + 60_001)));
});

// MUTATION PROOF (iii): drop the `matchedCount` check from `enterLifecycleState` (go back to
// firing the update and keeping the in-memory copy) and this goes red on both the operation and
// the tenant — the executed counterexample, where the operation reported SUCCEEDED while the
// tenant sat in VERIFYING.
test('a tenant another writer has moved stops the operation instead of being narrated over', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedOperation(operations);

  const tenantModel = fakeModel(tenants);
  const realUpdateOne = tenantModel.updateOne.bind(tenantModel);
  tenantModel.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      // Another writer gets there first: the compare-and-set filter no longer describes the row.
      tenants.documents[0].lifecycleState = 'PROVISIONING_FAILED';
      return realUpdateOne(filter, update).exec();
    },
  });

  const engine = new (class extends TenantOperationEngine {
    protected stepsFor() {
      return [recordingStep('activate-ish', { enterState: 'ACTIVE' as const })];
    }
  })(
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    tenantModel as unknown as Model<TenantEntity>,
  );

  const result = await engine.runOnce(T0);

  assert.equal(result.status, 'failed');
  assert.equal(
    result.status === 'failed' && result.failureCode,
    TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
  );
  assert.equal(result.status === 'failed' && result.retryable, false);
  const row = storedOperation(operations);
  assert.equal(
    row.state,
    TENANCY_OPERATION_STATES.failed,
    'never SUCCEEDED over a diverged tenant',
  );
  assert.equal(row.failureDetailSafe, TENANCY_DETAIL_CODES.lifecycleStateDiverged);
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
});

// The other side of the same re-read, and the reason it is a re-read rather than a hard failure: a
// writer that moved the tenant to where this step was going has done this step's work, and calling
// that a divergence would fail a perfectly converged operation.
test('a lifecycle transition another writer already made is a converge, not a divergence', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedOperation(operations);

  const tenantModel = fakeModel(tenants);
  const realUpdateOne = tenantModel.updateOne.bind(tenantModel);
  tenantModel.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      tenants.documents[0].lifecycleState = 'ACTIVE';
      return realUpdateOne(filter, update).exec();
    },
  });

  const engine = new (class extends TenantOperationEngine {
    protected stepsFor() {
      return [recordingStep('activate-ish', { enterState: 'ACTIVE' as const })];
    }
  })(
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    tenantModel as unknown as Model<TenantEntity>,
  );

  assert.deepEqual(await engine.runOnce(T0), { status: 'completed', operationId: 'op-1' });
  assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');
});

// MUTATION PROOF (vi): drop `failureCode` / `failureDetailSafe` from the success `$unset` and this
// goes red — the executed retry that ended SUCCEEDED while still naming `tenancy_timeout`.
test('an operation that succeeds after a failed attempt drops that attempt from the record', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  // Exactly what `failOperation`'s retryable branch leaves behind: released to PENDING, with the
  // cause of the last attempt still named on the row.
  seedOperation(operations, {
    attemptCount: 1,
    failureCode: TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable,
    failureDetailSafe: TENANCY_DETAIL_CODES.identityProvisionerNotWired,
  });

  const result = await SteppedEngine.build(operations, tenants, [recordingStep('first')]).runOnce(
    T0,
  );

  assert.deepEqual(result, { status: 'completed', operationId: 'op-1' });
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.succeeded);
  assert.equal(row.failureCode, undefined, 'a succeeded operation names no failure');
  assert.equal(row.failureDetailSafe, undefined);
});

test('detailSafe and evidenceRefs are withheld, not trimmed, when a step returns anything else', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const table = [
    {
      name: 'chatty-step',
      async run() {
        return {
          detailSafe: 'camera "Front Door" for tenant acme, secret=hunter2',
          evidenceRefs: ['gs://veyviz-media/acme/clip.mp4?sig=AbC', 'realm:acme-corp'],
        };
      },
    },
  ];
  await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  const step = stepResult(operations, 'chatty-step');
  assert.equal(step?.detailSafe, WITHHELD_DETAIL);
  assert.deepEqual(step?.evidenceRefs, [WITHHELD_EVIDENCE], 'all-or-nothing, never a filter');
  const serialized = JSON.stringify(storedOperation(operations));
  for (const forbidden of ['Front Door', 'hunter2', 'sig=AbC']) {
    assert.equal(serialized.includes(forbidden), false, `${forbidden} reached the store`);
  }
});

// MUTATION PROOF: make `toStepFailure` return `detailSafe: (error as Error).message` for an
// unknown error and this goes red on both the message and the credential.
test('an error we did not author contributes no words to the record', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const table = [
    {
      name: 'vendor-step',
      async run(): Promise<never> {
        throw new Error('Keycloak rejected {"clientSecret":"s3cr3t"} for realm acme-corp');
      },
    },
  ];
  const result = await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  assert.equal(
    result.status === 'failed' && result.failureCode,
    TENANCY_OPERATION_ERROR_CODES.unexpectedStepError,
  );
  const row = storedOperation(operations);
  assert.equal(row.failureDetailSafe, undefined);
  const serialized = JSON.stringify(row);
  for (const forbidden of ['clientSecret', 's3cr3t', 'Keycloak']) {
    assert.equal(serialized.includes(forbidden), false, `${forbidden} reached the store`);
  }
});

test('a step that returns a legal code token keeps it verbatim', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  const table = [
    {
      name: 'tidy-step',
      async run() {
        return {
          detailSafe: TENANCY_DETAIL_CODES.realmClientsRolesConverged,
          evidenceRefs: ['realm:acme-corp'],
        };
      },
    },
  ];
  await SteppedEngine.build(operations, tenants, table).runOnce(T0);

  const step = stepResult(operations, 'tidy-step');
  assert.equal(step?.detailSafe, TENANCY_DETAIL_CODES.realmClientsRolesConverged);
  assert.deepEqual(step?.evidenceRefs, ['realm:acme-corp']);
});

// The regex this replaced was called a closed vocabulary and was not one: `^[a-z][a-z0-9_]{0,63}$`
// accepts every string in the "outside" list below, `hunter2` included, and that one was proven by
// execution rather than argued about.
//
// MUTATION PROOF (v): restore the pattern test in `safeDetail` (`SAFE_DETAIL_PATTERN.test(...)`)
// and this goes red on `hunter2` — as does the persistence test that follows it.
test('safeDetail, safeEvidenceRefs and safeFailureCode are enumerations, not grammars', () => {
  assert.equal(
    safeDetail(TENANCY_DETAIL_CODES.realmClientsRolesConverged),
    'realm_clients_roles_converged',
  );
  assert.equal(safeDetail(undefined), undefined);
  for (const outside of [
    'hunter2',
    's3cr3t',
    'realm_converged', // plausible, well-formed, and not a code this service emits
    'front_door',
    'Realm Converged',
    'realm-converged',
    42,
    { toString: () => 'realm_clients_roles_converged' },
    'a'.repeat(65),
  ]) {
    assert.equal(safeDetail(outside), WITHHELD_DETAIL, `${String(outside)} is not on the list`);
  }

  assert.deepEqual(safeEvidenceRefs(['realm:acme', 'role:prod.admin']), [
    'realm:acme',
    'role:prod.admin',
  ]);
  assert.deepEqual(safeEvidenceRefs(['slug:acme-corp', 'client:acme-corp.web']), [
    'slug:acme-corp',
    'client:acme-corp.web',
  ]);
  assert.equal(safeEvidenceRefs([]), undefined);
  assert.equal(safeEvidenceRefs(undefined), undefined);
  assert.deepEqual(
    safeEvidenceRefs(['ok:one']),
    [WITHHELD_EVIDENCE],
    'an undeclared prefix is not evidence',
  );
  assert.deepEqual(safeEvidenceRefs(['hunter2']), [WITHHELD_EVIDENCE], 'nor is a bare token');
  assert.deepEqual(safeEvidenceRefs(['realm:acme', 'NOT ok']), [WITHHELD_EVIDENCE]);
  assert.deepEqual(safeEvidenceRefs('realm:acme'), [WITHHELD_EVIDENCE]);

  assert.equal(
    safeFailureCode(TENANCY_OPERATION_ERROR_CODES.approvalRequired),
    TENANCY_OPERATION_ERROR_CODES.approvalRequired,
  );
  assert.equal(safeFailureCode(TENANT_LIFECYCLE_ERROR_CODE), TENANT_LIFECYCLE_ERROR_CODE);
  for (const outside of ['hunter2', 'tenancy_made_up_code', 409, undefined]) {
    assert.equal(safeFailureCode(outside), TENANCY_OPERATION_ERROR_CODES.unexpectedStepError);
  }
});

// The property, stated over the whole record rather than over one function: a credential-shaped
// token a step hands the engine — as a detail, as evidence, or as the `code` on a 409 body from
// another service — cannot appear anywhere in what gets persisted.
test('a credential-shaped token a step supplies cannot persist anywhere on the record', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants);
  seedOperation(operations);

  await SteppedEngine.build(operations, tenants, [
    {
      name: 'leaky-step',
      async run() {
        return { detailSafe: 'hunter2', evidenceRefs: ['hunter2', 'realm:acme-corp'] };
      },
    },
  ]).runOnce(T0);

  const failing = operationCollection();
  const failingTenants = tenantCollection();
  seedTenant(failingTenants);
  seedOperation(failing);
  const result = await SteppedEngine.build(failing, failingTenants, [
    {
      name: 'leaky-conflict-step',
      async run(): Promise<never> {
        // A 409 from another service, whose body proposes its own code. Proposed, not accepted.
        throw Object.assign(new Error('conflict'), {
          getStatus: () => 409,
          getResponse: () => ({ code: 'hunter2' }),
        });
      },
    },
  ]).runOnce(T0);

  assert.equal(
    result.status === 'failed' && result.failureCode,
    TENANCY_OPERATION_ERROR_CODES.unexpectedStepError,
  );
  for (const collection of [operations, failing]) {
    assert.equal(
      JSON.stringify(storedOperation(collection)).includes('hunter2'),
      false,
      'hunter2 reached the store',
    );
  }
});

test('upsertStepResult replaces by step name and drops absent optional fields', () => {
  const start = new Date(T0);
  const first = upsertStepResult([], { step: 'a', startedAt: start, state: 'RUNNING' });
  assert.equal(first.length, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(first[0], 'completedAt'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(first[0], 'detailSafe'), false);

  const second = upsertStepResult(first, {
    step: 'a',
    startedAt: start,
    state: 'SUCCEEDED',
    completedAt: new Date(T0.getTime() + 10),
  });
  assert.equal(second.length, 1, 'the same step never appears twice');
  assert.equal(second[0].state, 'SUCCEEDED');

  const third = upsertStepResult(second, { step: 'b', startedAt: start, state: 'RUNNING' });
  assert.deepEqual(
    third.map((entry) => entry.step),
    ['a', 'b'],
    'order is the step order, not insertion churn',
  );
});

// The identity steps are real engine code against the L2 seam. They are exercised DIRECTLY here
// for what only a direct call can assert — the exact order of the three converges, and the exact
// evidence each contributes.
//
// They used to be exercised directly for a second reason as well: "the production table cannot
// reach them until `reserve-placement` is implemented". That reason is retired — the production
// table reaches them now, and two tests above prove it end to end
// ("an unimplemented step fails the operation decisively", which drives all five real steps to
// SUCCEEDED before it can reach the stub it is about, and "an approval that arrives while an
// operation waits", which comes to rest at `provision-identity`). The direct calls stay because
// they assert something those cannot.
function fakeProvisioner(calls: string[]): TenancyIdentityProvisioner {
  return {
    async ensureRealm(request) {
      calls.push(`ensureRealm:${request.slug}`);
      // `smtpConfigured: true` because the whole production table is driven through this double in
      // the tests above, and `dispatch-invitation` refuses on anything else. The refusal has its
      // own tests in `tenant-invitation.step.spec.ts` where it is the subject rather than scenery.
      return { evidenceRefs: [`realm:${request.slug}`], smtpConfigured: true };
    },
    async ensureClients(request) {
      calls.push(`ensureClients:${request.slug}`);
      return { evidenceRefs: [`client:${request.slug}.web`] };
    },
    async ensureRealmRoles(request) {
      calls.push(`ensureRealmRoles:${request.slug}`);
      return { evidenceRefs: [`role:${request.slug}.admin`] };
    },
    async bootstrapTenantRoles(request) {
      calls.push(`bootstrapTenantRoles:${request.planId}`);
      return { evidenceRefs: ['role:prod.admin', 'role:prod.viewer'] };
    },
    async inviteAdministrator(request, invitation) {
      calls.push(`inviteAdministrator:${request.slug}:${invitation.role}`);
      return { alreadyAccepted: false };
    },
    async readInvitation(request) {
      calls.push(`readInvitation:${request.slug}`);
      return { status: 'pending', degraded: false };
    },
  };
}

function stepNamed(name: string): TenancyOperationStep {
  const step = TENANT_CREATE_STEPS.find((entry) => entry.name === name);
  assert.ok(step, `${name} is not in the create step table`);
  return step;
}

function tenantFixture(overrides: Partial<TenantEntity> = {}): TenantEntity {
  return {
    ...(seedTenant(tenantCollection()) as unknown as TenantEntity),
    ...overrides,
  };
}

/**
 * A tenant model that records every `$set` it ACTUALLY applied.
 *
 * `modifiedCount === 1` is the only honest definition of "a write happened": a compare-and-set whose
 * filter matched nothing mutates no document, and counting call sites instead would report the
 * idempotent re-run as a second write when Mongo performed none.
 *
 * `?? {}` because not every tenant write is a `$set`: `abandonAttempt`'s fence is an `$inc`, and
 * pushing its absent `$set` would put `undefined` in the array for `cellWrites` to index into.
 */
function countingTenantModel(tenants: FakeCollection): {
  model: ReturnType<typeof fakeModel>;
  writes: FakeDocument[];
} {
  const model = fakeModel(tenants);
  const realUpdateOne = model.updateOne.bind(model);
  const writes: FakeDocument[] = [];
  model.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      const result = await realUpdateOne(filter, update).exec();
      if (result.modifiedCount === 1) writes.push((update.$set ?? {}) as FakeDocument);
      return result;
    },
  });
  return { model, writes };
}

const cellWrites = (writes: FakeDocument[]) => writes.filter((set) => 'cellId' in set);

/** The placement step alone, driven over a tenant already sitting where step 3 puts it. */
async function drivePlacement(
  tenants: FakeCollection,
  operations: FakeCollection = operationCollection(),
): Promise<{ result: Awaited<ReturnType<SteppedEngine['runOnce']>>; writes: FakeDocument[] }> {
  seedOperation(operations);
  const { model, writes } = countingTenantModel(tenants);
  const engine = SteppedEngine.build(
    operations,
    tenants,
    [stepNamed('reserve-placement')],
    undefined,
    undefined,
    model,
  );
  return { result: await engine.runOnce(T0), writes };
}

// The whole point of the change: before it, no tenant could ever get past step 3.
test('reserve-placement records the configured cell on the aggregate', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();

  const { result, writes } = await withCellId(CELL_ID, () => drivePlacement(tenants, operations));

  assert.equal(result.status, 'completed');
  // The PERSISTED document, not the step's return value: a step that reported a cell it never
  // stored is precisely the failure this assertion exists to catch.
  assert.equal(tenants.documents[0].cellId, CELL_ID);
  assert.equal(cellWrites(writes).length, 1, 'exactly one cell write');
  assert.equal(stepResult(operations, 'reserve-placement')?.state, TENANCY_STEP_STATES.succeeded);
  assert.equal(
    stepResult(operations, 'reserve-placement')?.detailSafe,
    TENANCY_DETAIL_CODES.placementReserved,
    'the detail must survive the closed vocabulary rather than be withheld',
  );
});

// A tenant recorded in a cell nobody chose is worse than a tenant that failed to provision: nobody
// can see a default, and everybody can see a refusal. So there is no default.
//
// ROUND-4 FINDING 3: it PARKS rather than failing. It used to be terminal `FAILED`, and the claim
// query never selects `FAILED` — so an operator who set the key and retried got the same failed
// operation back for the same idempotency key, and a slug conflict for a new one. Since nothing in
// `deploy/` supplies `TENANCY_CELL_ID` today, that was the first thing every create would hit.
//
// MUTATION PROOF: give `configuredCellId` a `?? 'shared'` fallback instead of throwing and this
// goes red on all of it at once — the operation completes, and the aggregate carries a cell id that
// no deployment ever named.
test('an unconfigured deployment parks placement, spends nothing, and stores nothing', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();

  const { result, writes } = await withCellId(undefined, () => drivePlacement(tenants, operations));

  assert.equal(result.status, 'waiting');
  assert.equal(
    result.status === 'waiting' && result.state,
    TENANCY_OPERATION_STATES.waitingConfiguration,
    'parked on a deploy, which is not the same park as waiting on a human',
  );
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.waitingConfiguration);
  assert.equal(row.attemptCount, 0, 'a missing ConfigMap key must not spend the attempt budget');
  assert.equal(row.failureCode, undefined, 'parked is not failed');
  assert.equal(row.failureDetailSafe, undefined);
  // The reason lives on the step result, so the timeline says WHICH of the three placement blocks
  // this is instead of leaving an operator to guess from a bare state.
  assert.equal(
    stepResult(operations, 'reserve-placement')?.detailSafe,
    TENANCY_DETAIL_CODES.placementCellNotConfigured,
  );
  assert.equal(
    stepResult(operations, 'reserve-placement')?.state,
    TENANCY_STEP_STATES.running,
    'the step genuinely is still running — on a deploy',
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(tenants.documents[0], 'cellId'),
    false,
    'a refused placement writes nothing at all',
  );
  assert.deepEqual(cellWrites(writes), []);
  // ROUND-5 FINDING 2 (MEDIUM, RCA class 2), and this assertion used to pin the defect: it required
  // the tenant to stay `PROVISIONING`, which is what the operator inventory renders as work in
  // progress. A tenant wedged on an unset ConfigMap key therefore looked, indefinitely and on the
  // primary tenant surface, exactly like one provisioning normally — only the operation record was
  // honest, and the operation record is not the screen an operator reads first.
  //
  // MUTATION PROOF: delete the `abandonAttempt` call from `drive`'s configuration-park branch and
  // this goes red — the tenant sits in PROVISIONING with nothing ever moving it.
  assert.equal(
    tenants.documents[0].lifecycleState,
    'PROVISIONING_FAILED',
    'a tenant blocked on a deploy needs attention, and only PROVISIONING_FAILED gets it',
  );
});

// ROUND-4 FINDING 3, the half that is the actual point: the deploy lands and the operation finishes
// on its own. Before this, recovery from the single most likely first-run failure took a
// hand-written database mutation — same idempotency key returned the same dead operation, a new one
// hit slug uniqueness.
//
// MUTATION PROOF: delete the `waitingConfiguration` branch from `claim()`'s `$or` and this goes red
// at the resume — `runOnce` answers `idle` and the parked row is never selected again by anything.
test('a placement parked on configuration resumes itself when the deploy lands', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);
  const engine = SteppedEngine.build(operations, tenants, [stepNamed('reserve-placement')]);

  const parked = await withCellId(undefined, () => engine.runOnce(T0));
  assert.equal(parked.status, 'waiting');
  assert.equal(storedOperation(operations).attemptCount, 0);

  // No operator action, no new idempotency key, no re-request: only the key appearing.
  const resumed = await withCellId(CELL_ID, () => engine.runOnce(new Date(T0.getTime() + 30_000)));

  assert.equal(resumed.status, 'completed');
  assert.equal(tenants.documents[0].cellId, CELL_ID);
  assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.succeeded);
  assert.equal(stepResult(operations, 'reserve-placement')?.state, TENANCY_STEP_STATES.succeeded);
});

// ROUND-4 FINDING 2 (RCA class 2). Absent and malformed used to share one code and one detail, so a
// deployment that HAD set the key to a 201-character string told its operator the key was missing —
// and sent them to search a chart for a value that was already in it. Blank counts as absent: a
// rendered-empty ConfigMap key is the same operator problem as one that was never emitted.
//
// MUTATION PROOF: collapse `configuredCellId`'s two throws back into one
// `placementCellUnconfigured` and this goes red on the 201-character row — the code and the detail
// both come back as the absent ones.
test('a cell id that is absent and a cell id that is malformed are told apart', async () => {
  const cases = [
    {
      value: undefined,
      detail: TENANCY_DETAIL_CODES.placementCellNotConfigured,
      why: 'never emitted',
    },
    {
      value: '   ',
      detail: TENANCY_DETAIL_CODES.placementCellNotConfigured,
      why: 'templated and rendered empty',
    },
    {
      value: 'x'.repeat(201),
      detail: TENANCY_DETAIL_CODES.placementCellNotValid,
      why: 'set, and not a cell id',
    },
  ];

  for (const { value, detail, why } of cases) {
    const tenants = tenantCollection();
    seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
    const operations = operationCollection();

    const { result, writes } = await withCellId(value, () => drivePlacement(tenants, operations));

    // Both are terminal for the attempt and both park on the same deploy — the disposition is
    // shared, which is exactly why the DIAGNOSIS must not be.
    assert.equal(result.status, 'waiting', why);
    assert.equal(
      storedOperation(operations).state,
      TENANCY_OPERATION_STATES.waitingConfiguration,
      why,
    );
    assert.equal(stepResult(operations, 'reserve-placement')?.detailSafe, detail, why);
    assert.equal(Object.prototype.hasOwnProperty.call(tenants.documents[0], 'cellId'), false, why);
    assert.deepEqual(cellWrites(writes), [], why);
  }
});

// The step's own throw is what the record must carry, so it is asserted at the source too: the
// engine's park path writes `detailSafe` and the code never reaches `failureCode`, which means the
// distinct CODES above would otherwise only be pinned by the constants object.
test('the placement step raises a distinct failure code for absent and for malformed', async () => {
  const context = {
    tenant: tenantFixture({ lifecycleState: 'PROVISIONING' }),
    operation: {} as TenantOperationEntity,
  };
  const raised = async (value: string | undefined): Promise<TenancyStepError> => {
    return withCellId(value, async () => {
      try {
        await stepNamed('reserve-placement').run(context);
      } catch (error) {
        assert.ok(error instanceof TenancyStepError);
        return error;
      }
      throw new assert.AssertionError({ message: `${String(value)} must not be accepted` });
    });
  };

  const absent = await raised(undefined);
  const malformed = await raised('x'.repeat(201));

  assert.equal(absent.code, TENANCY_OPERATION_ERROR_CODES.placementCellUnconfigured);
  assert.equal(absent.detailSafe, TENANCY_DETAIL_CODES.placementCellNotConfigured);
  assert.equal(malformed.code, TENANCY_OPERATION_ERROR_CODES.placementCellInvalid);
  assert.equal(malformed.detailSafe, TENANCY_DETAIL_CODES.placementCellNotValid);
  assert.equal(absent.retryable, false, 'a deploy fixes it, a retry does not');
  assert.equal(malformed.retryable, false);
});

// The saga is claim/lease driven, so a step can be re-run after a worker is killed mid-step. The
// `$exists: false` compare-and-set is what makes that free: the second run matches nothing, writes
// nothing, re-reads, and finds the cell it was about to write.
//
// MUTATION PROOF: drop `cellId: { $exists: false }` from `reserveCell`'s filter and this goes red —
// the re-run rewrites the same value and `cellWrites` is 1 instead of 0.
test('re-running placement on a tenant already in that cell writes nothing and still succeeds', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING', cellId: CELL_ID });
  const operations = operationCollection();

  const { result, writes } = await withCellId(CELL_ID, () => drivePlacement(tenants, operations));

  assert.equal(result.status, 'completed', 'a converge is not a failure');
  assert.equal(tenants.documents[0].cellId, CELL_ID);
  assert.deepEqual(cellWrites(writes), [], 'the second run must not write the cell again');
  assert.equal(stepResult(operations, 'reserve-placement')?.state, TENANCY_STEP_STATES.succeeded);
});

// DECISION, pinned: a tenant is never silently moved between cells. Its realm, databases, media and
// network policy all live where it was first placed; rewriting the pointer moves none of them and
// would leave the record naming a cell the data is not in, with `project-catalog` and `verify` then
// aimed at the wrong one.
//
// ROUND-4 FINDING 3, and finding 1's split of the code: it PARKS on the deploy rather than failing
// terminally, because the one thing that resolves it is the configured value changing back — and it
// carries `placementCellDiverged`, not `tenantStateDiverged`. Sharing the lifecycle-race code would
// have meant either parking a genuine two-writer conflict forever or leaving this one wedged.
//
// MUTATION PROOF: relax `reserveCell` to `$set` the cell unconditionally and this goes red — the
// operation completes and the tenant is silently relocated.
test('a tenant already placed in a different cell is refused, never relocated', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING', cellId: 'some-other-cell' });
  const operations = operationCollection();

  const { result, writes } = await withCellId(CELL_ID, () => drivePlacement(tenants, operations));

  assert.equal(result.status, 'waiting');
  assert.equal(
    result.status === 'waiting' && result.state,
    TENANCY_OPERATION_STATES.waitingConfiguration,
  );
  assert.equal(
    stepResult(operations, 'reserve-placement')?.detailSafe,
    TENANCY_DETAIL_CODES.placementCellDiverged,
  );
  assert.equal(storedOperation(operations).attemptCount, 0, 'a deploy fault spends no attempt');
  assert.equal(tenants.documents[0].cellId, 'some-other-cell', 'the original placement stands');
  assert.deepEqual(cellWrites(writes), []);
});

/** A second legal cell id, so a test can change the deployment's configuration under an operation. */
const OTHER_CELL_ID = 'veyviz-staging-asia-south2';

// ROUND-6 FINDING (HIGH), and the counterexample is sol's, not this lane's — the sixth interleaving
// in six rounds to disprove a bound this lane had written down as safe.
//
// The test ABOVE only reaches a divergence while the placement step still runs. `reserveCell` is the
// only place the aggregate's cell is ever compared against this deployment's, and a placement
// recorded SUCCEEDED is SKIPPED on resume — so on the one path where the configuration can have
// changed underneath an operation, the comparison never happened at all:
//
//   W0, configured for cell A, reserves A and records the step SUCCEEDED. It pauses; its lease
//   lapses. The deployment is changed to cell B. W1 claims the operation, skips the recorded
//   placement, and runs every remaining step — realm, clients, roles, catalog, verify — against B
//   while the aggregate names A. Nothing refuses it and the operation can reach SUCCEEDED.
//
// That is strictly worse than the residue `reserveCell`'s header declares, because that one PARKS
// visibly and this one reports a tenant provisioned into a cell its data is not in.
//
// MUTATION PROOF: delete `if (placementSkipped) assertConfiguredCell(tenant);` from `drive` and this
// goes red at the first assertion — `provision-identity` runs, in cell B, over a tenant in cell A.
test('a placement recorded in one cell is re-proved before a successor runs the next step', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING', cellId: CELL_ID });
  const operations = operationCollection();
  const placedAt = new Date('2026-08-05T09:00:00.000Z');
  seedOperation(operations, {
    stepResults: [
      {
        step: 'reserve-placement',
        startedAt: placedAt,
        state: TENANCY_STEP_STATES.succeeded,
        completedAt: placedAt,
        detailSafe: TENANCY_DETAIL_CODES.placementReserved,
      },
    ],
    // W0's lease has lapsed: the row is RUNNING under a worker that is not coming back, which is
    // exactly the state `claim()` reclaims. Nothing here is a shortcut — this is the row W0 left.
    state: TENANCY_OPERATION_STATES.running,
    claimOwner: 'tenancy-stalled-worker',
    claimExpiresAt: new Date('2026-08-05T09:00:15.000Z'),
  });

  const ran: string[] = [];
  const table: TenancyOperationStep[] = [
    stepNamed('reserve-placement'),
    // The real step 4's shape, so the lifecycle move and the fail state are the production ones.
    {
      name: 'provision-identity',
      enterState: 'PROVISIONING',
      failState: 'PROVISIONING_FAILED',
      async run() {
        ran.push('provision-identity');
        return {};
      },
    },
  ];
  const { model, writes } = countingTenantModel(tenants);

  // The deploy moved this pod to another cell while the operation was mid-flight.
  const result = await withCellId(OTHER_CELL_ID, () =>
    SteppedEngine.build(operations, tenants, table, undefined, undefined, model).runOnce(T0),
  );

  assert.deepEqual(ran, [], 'no step may run in a cell the tenant does not live in');
  assert.equal(result.status, 'waiting');
  assert.equal(
    result.status === 'waiting' && result.state,
    TENANCY_OPERATION_STATES.waitingConfiguration,
    'putting the configured cell back is what resolves it, so it parks on the deploy',
  );
  // The record names the step that was BLOCKED and why — the operator question is which step could
  // not run, not which earlier step is being re-judged.
  assert.equal(
    stepResult(operations, 'provision-identity')?.detailSafe,
    TENANCY_DETAIL_CODES.placementCellDiverged,
  );
  assert.equal(
    (stepResult(operations, 'reserve-placement')?.completedAt as Date).getTime(),
    placedAt.getTime(),
    'the placement that did happen is not rewritten, contradicted or re-run',
  );
  assert.equal(tenants.documents[0].cellId, CELL_ID, 'the original placement stands');
  assert.deepEqual(cellWrites(writes), [], 'and the tenant is never relocated to close the gap');
  assert.equal(storedOperation(operations).attemptCount, 0, 'a deploy fault spends no attempt');
  assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.waitingConfiguration);
  assert.equal(
    tenants.documents[0].lifecycleState,
    'PROVISIONING_FAILED',
    'a tenant blocked on a deploy needs attention, and only PROVISIONING_FAILED gets it',
  );

  // AND IT IS RECOVERABLE BY THE DEPLOY ALONE, which is the whole reason this parks instead of
  // failing. The guard sits BEFORE the lifecycle move, so a parked recheck re-refuses without
  // dragging the tenant back to PROVISIONING — and the moment the configured cell is put back,
  // `PROVISIONING_FAILED -> PROVISIONING` is a declared edge and the operation drives on. Asserted
  // rather than reasoned about: round 4 of this lane found the previous park was a wall, not a queue.
  const recovered = await withCellId(CELL_ID, () =>
    SteppedEngine.build(operations, tenants, table, undefined, undefined, model).runOnce(
      new Date(T0.getTime() + 30_000),
    ),
  );

  assert.deepEqual(ran, ['provision-identity'], 'the deploy alone unblocks it, with no mutation');
  assert.equal(recovered.status, 'completed');
  assert.equal(tenants.documents[0].cellId, CELL_ID, 'and it was never relocated to get there');
});

// The same skip, with the configuration UNCHANGED: the guard must not turn every ordinary resume
// into a park. This is the control for the test above — without it, `assertConfiguredCell` could be
// refusing everything and the test above would still be green.
test('a resumed placement in the cell this deployment is configured for drives straight on', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING', cellId: CELL_ID });
  const operations = operationCollection();
  seedOperation(operations, {
    stepResults: [
      {
        step: 'reserve-placement',
        startedAt: T0,
        state: TENANCY_STEP_STATES.succeeded,
        completedAt: T0,
        detailSafe: TENANCY_DETAIL_CODES.placementReserved,
      },
    ],
  });

  const ran: string[] = [];
  const table = [
    stepNamed('reserve-placement'),
    recordingStep('provision-identity', { calls: ran, enterState: 'PROVISIONING' }),
  ];
  const result = await withCellId(CELL_ID, () =>
    SteppedEngine.build(operations, tenants, table).runOnce(T0),
  );

  assert.deepEqual(ran, ['provision-identity'], 'the resume is not blocked by its own guard');
  assert.equal(result.status, 'completed');
  assert.equal(tenants.documents[0].cellId, CELL_ID);
});

/**
 * The placement step as a handshake: it blocks until the test releases it, then names a cell.
 *
 * Same shape and same reason as `blockingStep` above — the two tests below turn on the aggregate
 * write being attempted while the worker's claim is genuinely gone, and counting microtasks would
 * silently drift into proving something else.
 *
 * `cellId` is optional so a test can hold a worker INSIDE the step, with the tenant moved into
 * `PROVISIONING` by `enterState`, without that worker also reserving a cell — which is what lets the
 * epoch-fence test below observe a stale write landing at the one moment the lifecycle clause cannot
 * refuse it. `reserveCellId: undefined` is falsy, so the engine performs no aggregate write.
 */
function blockingPlacementStep(cellId?: string): {
  step: TenancyOperationStep;
  entered: Promise<void>;
  release: () => void;
} {
  let release: () => void = () => {};
  let entered: () => void = () => {};
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  return {
    step: {
      name: 'reserve-placement',
      enterState: 'PROVISIONING',
      failState: 'PROVISIONING_FAILED',
      async run() {
        entered();
        await blocked;
        return { detailSafe: TENANCY_DETAIL_CODES.placementReserved, reserveCellId: cellId };
      },
    },
    entered: started,
    release: () => release(),
  };
}

// ROUND-4 FINDING 1 (HIGH, RCA class 2). The aggregate write used to sit OUTSIDE every fence: the
// heartbeat had already stopped when `reserveCell` ran, so a worker that stalled past its lease
// could still stamp a cell onto a tenant whose operation a successor had already recorded as
// failed. The record then said "nothing was reserved" while the row named a cell — an operation
// timeline and an aggregate disagreeing about what happened, which is worse than either failure.
//
// ROUND-5 FINDING 3 at its root. Every concurrency test in this file compares a filter built from
// what a worker READ against what the store now HOLDS, so a fake that hands out the stored object
// makes that comparison compare a value with itself and every fence look like it holds. This is the
// one runnable check that the fake still behaves like a wire.
//
// MUTATION PROOF: return `collection.findSync(filter)[0]` from `fakeModel`'s `findOne` instead of a
// snapshot and this goes red — `read.lifecycleState` is 'PROVISIONING_FAILED', a value written
// after the read happened.
test('fake-mongo hands out a snapshot, so a later write cannot change what an earlier read holds', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const model = fakeModel(tenants);

  const read = (await model.findOne({ id: TENANT_ID }).lean().exec()) as FakeDocument;
  await model
    .updateOne({ id: TENANT_ID }, { $set: { lifecycleState: 'PROVISIONING_FAILED' } })
    .exec();

  assert.equal(read.lifecycleState, 'PROVISIONING', 'the reader holds bytes, not the row');
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED', 'the row did move');
});

// ROUND-5 FINDING 3 (LOW). `copy`'s refusal branch was a guarantee written down with nothing
// checking it — the same shape as the aliasing defect the note above it exists about. A fake that
// quietly fell back to sharing the reference for exactly the values it could not clone would put
// the aliasing back in the one place nobody would look.
//
// MUTATION PROOF: return `value` from `copy`'s catch instead of throwing and this goes red.
test('fake-mongo refuses a value it cannot deep-copy rather than sharing the reference', () => {
  const tenants = tenantCollection();

  assert.throws(
    () => seedTenant(tenants, { createdBy: () => 'operator-a' }),
    /not structured-cloneable/,
    'a function cannot cross the store boundary without aliasing, so it does not cross it',
  );
  assert.deepEqual(tenants.documents, [], 'and the refusal is before the write, so nothing stored');
});

// ROUND-6 FINDING 2 (MEDIUM). The test above only reaches TOP-LEVEL fields, and the copy under it
// was shallow: a spread plus a hand-listed `stepResults` clone. Every other nested value — the
// `evidenceRefs` array inside a step result, and anything a `$set` stored — still aliased in both
// directions, while `fake-mongo`'s own header asserted that no outside reference survives. A
// guarantee written in a comment and checked nowhere is exactly how that claim came to be false
// while still reading as true, so this is the check, at depth and in both directions.
//
// MUTATION PROOF, both measured, not reasoned: restoring `snapshot`'s previous shallow body (spread
// plus a `stepResults` map) reddens THIS TEST AND NOTHING ELSE — 230 pass, 1 fail, the reader's
// `evidenceRefs` grows an entry the store gained after the read. Making `copy` return its argument
// outright reddens this and the top-level test above, 229 pass, 2 fail.
test('fake-mongo copies deeply, so no nested reference survives the boundary in either direction', async () => {
  const operations = operationCollection();
  seedOperation(operations, {
    stepResults: [
      { step: 'validate-intent', state: TENANCY_STEP_STATES.succeeded, evidenceRefs: ['slug:a'] },
    ],
  });
  const model = fakeModel(operations);

  // OUT. What a reader holds cannot be changed by a later write, at any depth.
  const read = (await model.findOne({ operationId: 'op-1' }).lean().exec()) as FakeDocument;
  const storedRefs = (operations.documents[0].stepResults as FakeDocument[])[0]
    .evidenceRefs as string[];
  storedRefs.push('realm:a');
  assert.deepEqual(
    (read.stepResults as FakeDocument[])[0].evidenceRefs,
    ['slug:a'],
    'the reader holds bytes all the way down, not a view onto the row',
  );

  // IN. What a writer keeps holding cannot change the store, at any depth. A `$set` is a write, not
  // a handover of the caller's object.
  const held = [
    { step: 'reserve-placement', state: TENANCY_STEP_STATES.running, evidenceRefs: ['slug:a'] },
  ];
  await model.updateOne({ operationId: 'op-1' }, { $set: { stepResults: held } }).exec();
  held[0].evidenceRefs.push('realm:a');
  assert.deepEqual(
    (operations.documents[0].stepResults as FakeDocument[])[0].evidenceRefs,
    ['slug:a'],
    'the store holds bytes too',
  );
});

// ROUND-5 FINDING 3, and this comment is the correction. This test used to claim the
// `renewOrAbandon` before `reserveCell` as its mutation proof, and deleting that call did redden it
// — but for the wrong reason. `fake-mongo` handed out the STORED tenant document, so the
// successor's move to PROVISIONING_FAILED mutated the very object this engine was holding, the
// stale compare-and-set filter was rebuilt from the successor's own new value, and it matched
// itself. Under real Mongo the stale worker holds a snapshot and the lifecycle clause refuses the
// write on its own. The fake now snapshots on read, so this scenario is covered TWICE.
//
// RE-MEASURED FOR ROUND 6, because a third fence now exists and the previous version of this note
// was a two-fence measurement: deleting `renewOrAbandon` leaves this green, dropping
// `lifecycleState` from `reserveCell`'s filter leaves it green, and — measured, not assumed —
// removing BOTH AT ONCE STILL leaves it green, because `provisioningEpoch` refuses the write on its
// own (231 tests: this one passes, only the two isolating tests below go red).
//
// So what this test pins is the END STATE — a record that says nothing was reserved over a row that
// names no cell — and NOT any one mechanism. That is deliberate and it is why each mechanism has its
// own isolating test: the renewal ('a worker that has lost its claim writes nothing...'), the
// lifecycle clause ('a placement write cannot land on a tenant another writer has moved out from
// under it'), and the epoch ('a placement write in flight cannot land after the park AND the
// recheck that recovers it'). Read those for what each fence actually buys; read this one for the
// invariant they exist to hold.
//
// MUTATION PROOF: remove all three fences at once and this goes red — `cellId` is
// `veyviz-staging-asia-south1` on a tenant the record says failed.
test('a stalled worker cannot place a cell onto a tenant its successor has already failed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  seedOperation(operations);

  const slow = blockingPlacementStep(CELL_ID);
  const stalled = SteppedEngine.build(operations, tenants, [slow.step]);
  const successor = SteppedEngine.build(operations, tenants, [
    {
      name: 'reserve-placement',
      enterState: 'PROVISIONING',
      failState: 'PROVISIONING_FAILED',
      async run() {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.invalidIntent,
          TENANCY_DETAIL_CODES.slugNotDnsSafe,
          false,
        );
      },
    },
  ]);

  const stalledRun = stalled.runOnce(T0);
  await slow.entered;
  assert.equal(storedOperation(operations).claimOwner, stalled.workerId);

  // Its lease lapses; the successor takes the row and records a terminal failure on it.
  const takeover = await successor.runOnce(new Date(T0.getTime() + 60_001));
  assert.equal(takeover.status, 'failed');
  assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.failed);
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');

  slow.release();
  await assert.rejects(
    () => stalledRun,
    /tenancy_claim_lost/,
    'a stale claim holder must abandon rather than write',
  );

  assert.equal(
    Object.prototype.hasOwnProperty.call(tenants.documents[0], 'cellId'),
    false,
    'the operation record says nothing was reserved, so the aggregate must not name a cell',
  );
});

// The confirm-renew, ISOLATED — the test the one above was mistakenly credited with.
//
// Every other fence in this family is a compare-and-set on something a successor MOVED, so none of
// them can speak while the successor is still mid-step and the tenant is untouched. That is the
// window this test puts the stale worker in: the row is owned by somebody else, the aggregate still
// matches the stale filter exactly, and the only thing standing between a worker that no longer
// owns anything and a write onto the tenant is the renewal it is required to prove first.
//
// It is not about whether the write would be HARMFUL — with one configured cell per deployment it
// usually would not be. It is the invariant: a worker whose claim is gone performs no side effect.
//
// MUTATION PROOF: delete the `renewOrAbandon` call that precedes `reserveCell` in `drive` and this
// goes red — the stale worker stamps `veyviz-staging-asia-south1` onto a tenant its successor is
// still driving.
test('a worker that has lost its claim writes nothing, even where nothing else would refuse it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  seedOperation(operations);

  const stale = blockingPlacementStep(CELL_ID);
  const stalled = SteppedEngine.build(operations, tenants, [stale.step]);
  const live = blockingPlacementStep(CELL_ID);
  const successor = SteppedEngine.build(operations, tenants, [live.step]);

  const stalledRun = stalled.runOnce(T0);
  await stale.entered;

  // The lease lapses and the successor takes the row — but it is still INSIDE its step, so it has
  // moved neither the tenant nor the operation's step results.
  const successorRun = successor.runOnce(new Date(T0.getTime() + 60_001));
  await live.entered;
  assert.equal(storedOperation(operations).claimOwner, successor.workerId);
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING', 'nothing has moved the tenant');

  stale.release();
  await assert.rejects(
    () => stalledRun,
    /tenancy_claim_lost/,
    'a worker that cannot prove its claim writes nothing',
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(tenants.documents[0], 'cellId'),
    false,
    'the stale worker had a cell to write and no fence but the renewal to stop it',
  );

  // And the successor, which does own the row, finishes normally.
  live.release();
  assert.equal((await successorRun).status, 'completed');
  assert.equal(tenants.documents[0].cellId, CELL_ID);
});

// The other half of the same finding, and the one a confirm-renew cannot reach: the claim is fine,
// but another writer moved the tenant between the engine reading it and the placement write going
// out. `enterLifecycleState` has always compared-and-set on the state it read; this write did not,
// so it landed on a tenant nobody was driving any more.
//
// MUTATION PROOF: drop `lifecycleState: tenant.lifecycleState` from `reserveCell`'s filter and this
// goes red — the cell is written onto a tenant already sitting in PROVISIONING_FAILED.
test('a placement write cannot land on a tenant another writer has moved out from under it', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);
  const { model, writes } = countingTenantModel(tenants);

  const engine = SteppedEngine.build(
    operations,
    tenants,
    [
      {
        name: 'reserve-placement',
        enterState: 'PROVISIONING',
        failState: 'PROVISIONING_FAILED',
        async run() {
          // Somebody else moves the tenant while the step is deciding on a cell.
          //
          // REPLACED rather than mutated, and it no longer has to be. `fake-mongo`'s `findOne` used
          // to hand back the live stored object, so the engine's `tenant` and `tenants.documents[0]`
          // were the SAME reference and mutating it in place would have moved the engine's own copy
          // too — the compare-and-set would then have matched itself. Reads are deep-copied now, so
          // either form would work; the replacement is kept because it is the more literal picture
          // of what a second writer's update looks like to a worker holding an earlier read.
          tenants.documents[0] = {
            ...tenants.documents[0],
            lifecycleState: 'PROVISIONING_FAILED',
          };
          return { detailSafe: TENANCY_DETAIL_CODES.placementReserved, reserveCellId: CELL_ID };
        },
      },
    ],
    undefined,
    undefined,
    model,
  );

  const result = await engine.runOnce(T0);

  assert.equal(result.status, 'failed');
  assert.equal(
    result.status === 'failed' && result.failureCode,
    TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
    'a tenant moved by another writer is a lifecycle divergence, not a cell conflict',
  );
  assert.equal(
    storedOperation(operations).failureDetailSafe,
    TENANCY_DETAIL_CODES.lifecycleStateDiverged,
  );
  assert.equal(Object.prototype.hasOwnProperty.call(tenants.documents[0], 'cellId'), false);
  assert.deepEqual(cellWrites(writes), []);
});

// ROUND-5 FINDING 1 (HIGH). The third writer in this family, and the one the other two miss.
//
// The confirm-renew stops a worker whose claim is ALREADY gone from issuing the aggregate write.
// The lifecycle clause in `reserveCell`'s filter stops a write that was issued in good faith and
// then delayed — but only if a successor MOVED the tenant, and the configuration park was the one
// disposition that did not: it parked the OPERATION and left the tenant sitting in `PROVISIONING`,
// exactly where the stale filter expects it. So a placement write issued while the claim was
// provably held could still land after a successor had parked, and the timeline then said "blocked
// on configuration, nothing reserved" over a row naming a cell.
//
// The interleave is the point and is not a lease expiry: the update is ISSUED, everything the
// successor does happens between the call and the store seeing it, and only then does it land.
// That is the irreducible two-collection residue `reserveCell`'s header names, and it is reachable
// with the claim held, which is why no lease change can close it.
//
// ROUND 6 SUPERSEDES THE ATTRIBUTION ABOVE, and the test is kept as the shorter of two cases rather
// than rewritten. Moving the tenant on the park closed the interval up to the FIRST recheck only;
// the recheck itself moves it back to `PROVISIONING` and the same stale write matches again. That
// longer interleave, and the monotonic fence that actually holds across it, are the next test.
//
// MUTATION PROOF: delete the `abandonAttempt` call from `drive`'s configuration-park branch and
// this goes red — the tenant carries `veyviz-staging-asia-south1` under an operation parked on a
// cell id it says was never configured.
test('a placement write already in flight cannot land after a successor parks on configuration', async (t) => {
  // The lease deadline is written off `new Date()` and read against the `now` a run is given, so
  // without a mocked clock the stalled worker's claim expires in real 2026-08-11 time and the
  // successor below never selects the row at all.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);

  // The successor drives the same real step with no cell configured, so it parks rather than fails.
  const successor = SteppedEngine.build(operations, tenants, [stepNamed('reserve-placement')]);
  const { model, writes } = countingTenantModel(tenants);
  const issued = model.updateOne.bind(model);
  let interleaved = false;
  model.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      if (!interleaved && 'cellId' in ((update.$set as FakeDocument) ?? {})) {
        interleaved = true;
        const parked = await withCellId(undefined, () =>
          successor.runOnce(new Date(T0.getTime() + 60_001)),
        );
        assert.equal(parked.status, 'waiting', 'the successor must park, not fail');
        assert.equal(
          storedOperation(operations).state,
          TENANCY_OPERATION_STATES.waitingConfiguration,
        );
      }
      return issued(filter, update).exec();
    },
  });

  const stalled = SteppedEngine.build(
    operations,
    tenants,
    [stepNamed('reserve-placement')],
    undefined,
    undefined,
    model,
  );

  await assert.rejects(
    () => withCellId(CELL_ID, () => stalled.runOnce(T0)),
    /tenancy_claim_lost/,
    'a worker whose row a successor has taken abandons rather than records',
  );

  assert.equal(
    Object.prototype.hasOwnProperty.call(tenants.documents[0], 'cellId'),
    false,
    'the parked operation says nothing was reserved, so the aggregate must not name a cell',
  );
  assert.deepEqual(cellWrites(writes), []);
  // And the park survives the loser's landing: the row is still parked and reclaimable, not
  // rewritten by the abandoning worker into a failure the successor never recorded.
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.waitingConfiguration);
  assert.equal(row.claimOwner, undefined, 'the parked row is free for the next poll');
  assert.equal(row.failureCode, undefined, 'parked is not failed');
  assert.equal(
    stepResult(operations, 'reserve-placement')?.detailSafe,
    TENANCY_DETAIL_CODES.placementCellNotConfigured,
  );
});

// ROUND-6 FINDING 1 (HIGH). The one the lifecycle clause structurally cannot reach, and the reason
// `provisioningEpoch` exists at all.
//
// Round 5 moved the tenant to `PROVISIONING_FAILED` on the configuration park, which closed the
// interval between the park and the recheck. It did not close the WINDOW, because the recovery this
// park exists for moves the tenant straight BACK to `PROVISIONING` — the exact value the stale
// filter names. A lifecycle state that legitimately returns to a previous value cannot fence
// anything (ABA), and the same shape applies to an ordinary retryable failure and its retry.
//
// So this test holds one issued placement write across BOTH: the park, and the recheck that
// recovers from it. It lands at the one moment every other fence in this family is blind — the
// claim is gone but nothing has told this worker yet, the tenant is back in `PROVISIONING`, and no
// cell is on the row. `provisioningEpoch` is the only clause in the filter that disagrees with the
// stored document, which is what makes this test isolate that mechanism and no other.
//
// MUTATION PROOF: drop the `provisioningEpoch` clause from `reserveCell`'s filter and this goes red
// ON ITS OWN — 229 pass, 1 fail — because every remaining clause matches, and
// `veyviz-staging-asia-south1` lands on a tenant whose attempt two successors have already given up
// on.
test('a placement write in flight cannot land after the park AND the recheck that recovers it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);

  // Successor 1 parks on the unset key. Successor 2 is the recheck the park exists for, held INSIDE
  // its step — and it names no cell, so the only cell write this test can ever see is the stale one.
  const parker = SteppedEngine.build(operations, tenants, [stepNamed('reserve-placement')]);
  const recheck = blockingPlacementStep();
  const rechecker = SteppedEngine.build(operations, tenants, [recheck.step]);

  const { model, writes } = countingTenantModel(tenants);
  const issued = model.updateOne.bind(model);
  let interleaved = false;
  let rechecking: Promise<unknown> | undefined;
  model.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      if (!interleaved && 'cellId' in ((update.$set as FakeDocument) ?? {})) {
        interleaved = true;
        const parked = await withCellId(undefined, () =>
          parker.runOnce(new Date(T0.getTime() + 60_001)),
        );
        assert.equal(parked.status, 'waiting', 'the successor must park, not fail');
        assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
        assert.equal(tenants.documents[0].provisioningEpoch, 1, 'giving up advances the fence');

        // The recovery. `PROVISIONING_FAILED -> PROVISIONING` is a declared edge precisely so a
        // parked attempt can be re-driven, and that is what puts the row back into the state the
        // stale filter is looking for.
        rechecking = rechecker.runOnce(new Date(T0.getTime() + 90_002));
        await recheck.entered;
        assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING', 'the ABA is real');
      }
      return issued(filter, update).exec();
    },
  });

  const stalled = SteppedEngine.build(
    operations,
    tenants,
    [stepNamed('reserve-placement')],
    undefined,
    undefined,
    model,
  );

  await assert.rejects(
    () => withCellId(CELL_ID, () => stalled.runOnce(T0)),
    /tenancy_claim_lost/,
    'a worker whose row a successor has taken abandons rather than records',
  );

  assert.equal(
    Object.prototype.hasOwnProperty.call(tenants.documents[0], 'cellId'),
    false,
    'two successors have given up on this attempt, so its write must not land',
  );
  assert.deepEqual(cellWrites(writes), []);
  // The isolation, asserted rather than argued: at the moment the stale write landed, every other
  // clause in the filter still described the row. Only the epoch had moved.
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING');
  assert.equal(tenants.documents[0].provisioningEpoch, 1);
  assert.equal(
    storedOperation(operations).claimOwner,
    rechecker.workerId,
    'the abandoning worker must not have written the row back to itself',
  );

  recheck.release();
  await rechecking;
});

// The fence must not be advanceable by a worker that has lost its claim, or it becomes a way to
// fail somebody else's live operation: `abandonAttempt` writes to the TENANT, and a stale worker
// bumping the epoch under a successor would make that successor's own placement CAS miss.
//
// The same argument the `reserveCell` confirm-renew rests on, applied to the other aggregate write.
//
// MUTATION PROOF: delete the `renewOrAbandon` call at the head of `abandonAttempt` and this goes
// red — the stale worker advances the epoch to 2 and drags the live tenant to PROVISIONING_FAILED.
test('a worker that has lost its claim cannot advance the fence or move the tenant', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);

  // The stalled worker's step FAILS, so it takes the ordinary failure path — the one that ends in
  // `abandonAttempt` with a `failState` to write.
  const stale = blockingStep('reserve-placement');
  const failing: TenancyOperationStep = {
    name: 'reserve-placement',
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    async run(context) {
      await stale.step.run(context);
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.invalidIntent,
        TENANCY_DETAIL_CODES.slugNotDnsSafe,
        false,
      );
    },
  };
  const stalled = SteppedEngine.build(operations, tenants, [failing]);
  const live = blockingPlacementStep(CELL_ID);
  const successor = SteppedEngine.build(operations, tenants, [live.step]);

  const stalledRun = stalled.runOnce(T0);
  await stale.entered;

  // The lease lapses and the successor takes the row, but is still inside its own step.
  const successorRun = successor.runOnce(new Date(T0.getTime() + 60_001));
  await live.entered;
  assert.equal(storedOperation(operations).claimOwner, successor.workerId);

  stale.release();
  await assert.rejects(() => stalledRun, /tenancy_claim_lost/);
  assert.equal(tenants.documents[0].provisioningEpoch, 0, 'a stale worker advances nothing');
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING');

  // And the successor, whose claim is real, completes over an untouched fence.
  live.release();
  assert.equal((await successorRun).status, 'completed');
  assert.equal(tenants.documents[0].cellId, CELL_ID);
});

// ROUND-5 FINDING 1 (HIGH). Proving the claim does not fence a write ISSUED at that instant.
//
// `abandonAttempt` proves ownership one line before the `$inc`, and round 4 read that proof as a
// fence for it. It is not one: the proof and the write are two round trips, and everything this step
// has been fighting for four rounds lives in the gap between them. Unconditional, a `$inc` issued
// while the claim was provably held could commit after a successor had taken the row over and
// stacked a SECOND advance on top of the successor's own — moving the fence out from under a live
// worker whose placement compare-and-set was already built from the generation it read. The fence
// became a way to fail somebody else's legitimate operation, which is the precise harm the
// confirm-renew above it exists to prevent.
//
// The interleaving is sol's: hold the stalled worker's `$inc` until after the successor's first
// tenant write on the give-up path, then let it land.
//
// MUTATION PROOF: drop the `provisioningEpoch` clause from `abandonAttempt`'s `$inc` filter and this
// goes red on the HARM — the recheck, mid-placement against generation 1, comes back `failed`
// (`tenancy_tenant_state_diverged`) with no cell on the row, because the zombie moved the fence to 2
// under it. The epoch assertion below it is the mechanism and reddens for the same reason.
test('a stale epoch advance cannot stack on the successor that replaced it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);

  // Successor 1 parks on the unset key — the give-up path, and the write that advances 0 -> 1.
  // Successor 2 is the recheck that park exists for, held INSIDE its step, so its placement CAS is
  // built from generation 1 and not yet issued when the stale advance lands.
  const parker = SteppedEngine.build(operations, tenants, [stepNamed('reserve-placement')]);
  const recheck = blockingPlacementStep(CELL_ID);
  const rechecker = SteppedEngine.build(operations, tenants, [recheck.step]);

  const { model } = countingTenantModel(tenants);
  const issued = model.updateOne.bind(model);
  let interleaved = false;
  let rechecking: Promise<Awaited<ReturnType<SteppedEngine['runOnce']>>> | undefined;
  model.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      if (!interleaved && 'provisioningEpoch' in ((update.$inc as FakeDocument) ?? {})) {
        interleaved = true;
        const parked = await withCellId(undefined, () =>
          parker.runOnce(new Date(T0.getTime() + 60_001)),
        );
        assert.equal(parked.status, 'waiting', 'the successor must park, not fail');
        assert.equal(tenants.documents[0].provisioningEpoch, 1, 'the successor advances the fence');

        rechecking = rechecker.runOnce(new Date(T0.getTime() + 90_002));
        await recheck.entered;
        assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING', 'the ABA is real');
      }
      return issued(filter, update).exec();
    },
  });

  // The stalled worker's step FAILS, so it takes the ordinary failure path — the one that ends in
  // `abandonAttempt` with a `failState` to write.
  const failing: TenancyOperationStep = {
    name: 'reserve-placement',
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    async run() {
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.invalidIntent,
        TENANCY_DETAIL_CODES.slugNotDnsSafe,
        false,
      );
    },
  };
  const stalled = SteppedEngine.build(operations, tenants, [failing], undefined, undefined, model);

  await assert.rejects(
    () => stalled.runOnce(T0),
    /tenancy_claim_lost/,
    'a worker whose row a successor has taken abandons rather than records',
  );

  // THE HARM, asserted first because it is the thing that reaches a customer: the successor's
  // placement was decided from generation 1 and must still land.
  recheck.release();
  assert.ok(rechecking, 'the interleave must have run');
  const resumed = await rechecking;
  assert.equal(resumed.status, 'completed', 'a zombie must not fail a live operation');
  assert.equal(tenants.documents[0].cellId, CELL_ID);

  // And the mechanism that bought it.
  assert.equal(tenants.documents[0].provisioningEpoch, 1, 'exactly one advance per generation');
  assert.equal(
    tenants.documents[0].lifecycleState,
    'PROVISIONING',
    'and the refused worker, whose claim is gone, moves nothing: the confirm-renew in the miss ' +
      'branch is what separates it from a live worker a zombie refused',
  );
});

// ROUND-6 FINDING 1b (HIGH, RCA class 2). The miss branch read every refused advance as "this worker
// is the stale one" and returned. Two of the three causes are not that, and both left a tenant
// stranded and INVISIBLE: a zombie's delayed `$inc` landing under a worker that still owns the
// claim, and a row predating `provisioningEpoch`, whose CAS misses on every attempt for the life of
// the row (the test below). Skipping the lifecycle move recorded the operation terminal while the
// tenant kept reading `PROVISIONING` — what the operator inventory renders as work in progress. A
// tenant nobody is driving, shown as being driven, with nothing on any screen to say so.
//
// The claim is the discriminator, so the miss branch asks for it. Chosen over keeping the operation
// reclaimable because it is one line against giving `failOperation` a second source of truth for a
// verdict the step already made.
//
// MUTATION PROOF: put `return;` back in place of the confirm-renew in `abandonAttempt`'s miss branch
// and this goes red on the first assertion below — the tenant stays `PROVISIONING` under a FAILED
// operation.
test('a live worker whose fence a zombie moved still records the failure on the tenant', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);

  // The successor: claims the row, reads generation 0, and fails non-retryably once released.
  const live = blockingStep('reserve-placement');
  const successorStep: TenancyOperationStep = {
    name: 'reserve-placement',
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    async run(context) {
      await live.step.run(context);
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.invalidIntent,
        TENANCY_DETAIL_CODES.slugNotDnsSafe,
        false,
      );
    },
  };
  const successor = SteppedEngine.build(operations, tenants, [successorStep]);

  // The zombie's `$inc` is held until the successor is inside its step, having read generation 0.
  const { model } = countingTenantModel(tenants);
  const issued = model.updateOne.bind(model);
  let interleaved = false;
  let successorRun: Promise<Awaited<ReturnType<SteppedEngine['runOnce']>>> | undefined;
  model.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      if (!interleaved && 'provisioningEpoch' in ((update.$inc as FakeDocument) ?? {})) {
        interleaved = true;
        successorRun = successor.runOnce(new Date(T0.getTime() + 60_001));
        await live.entered;
        assert.equal(storedOperation(operations).claimOwner, successor.workerId);
      }
      return issued(filter, update).exec();
    },
  });

  // NO `failState` on the zombie's step, so its give-up writes the fence and nothing else. That
  // isolation is the point: the only lifecycle move this test can observe is the successor's.
  const zombieStep: TenancyOperationStep = {
    name: 'reserve-placement',
    enterState: 'PROVISIONING',
    async run() {
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.invalidIntent,
        TENANCY_DETAIL_CODES.slugNotDnsSafe,
        false,
      );
    },
  };
  const zombie = SteppedEngine.build(
    operations,
    tenants,
    [zombieStep],
    undefined,
    undefined,
    model,
  );

  await assert.rejects(() => zombie.runOnce(T0), /tenancy_claim_lost/);
  assert.equal(tenants.documents[0].provisioningEpoch, 1, 'the zombie advance did land');
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING', 'and it moved nothing else');

  live.release();
  assert.ok(successorRun, 'the interleave must have run');
  const failed = await successorRun;

  // THE PRODUCT CONSEQUENCE, asserted first: the tenant's terminal state reaches the screen the
  // operator actually looks at, instead of reading as work in progress forever.
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.status === 'failed' && failed.retryable, false);
  assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.failed);
  // And the refused advance still did not stack: one advance for one generation.
  assert.equal(tenants.documents[0].provisioningEpoch, 1);
});

// ROUND-6 FINDING 1 (HIGH). This test CONSTRUCTS the residue; it does not close it.
//
// Five rounds of this lane declared a bound by reasoning about what the fence prevents, and every
// one was disproved by an interleaving nobody had drawn. "One lost operation, never a wrong cell on
// a tenant" was the fifth, and it is false. Here is the interleaving, written down so the next round
// argues with a test instead of with a sentence.
//
// Both workers read the SAME generation, so the epoch refuses neither — nobody has given the attempt
// up, and giving up is the only thing that moves it. W0 reads it while this deployment is configured
// as cell A; W1 replaces W0 and reads it while the deployment is configured as cell B. W0's delayed
// write commits A, because epoch, `lifecycleState` and `cellId: {$exists:false}` all still describe
// the row. A stays.
//
// THE CEILING, which is why this is a declared residue and not a stop-ship: A persists, but the
// operation PARKS on `placement_cell_diverged` and the tenant lands in `PROVISIONING_FAILED`. No
// tenant is ever reported provisioned into a cell nothing else will build in. If a later round
// genuinely closes this, the `CELL_A` assertion below is what goes red, and that is intended.
//
// MUTATION PROOF: delete the two interleave lines that start the successor inside the interceptor
// and this goes red — with no competing configuration in flight there is nothing to diverge from,
// W1 never runs, and `parked.status` is undefined rather than `waiting`.
test('a cell this deployment did not choose can persist, and parks rather than passing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0.getTime() });
  // Two configurations of the same control plane, one before a deploy and one after it.
  const CELL_A = CELL_ID;
  const CELL_B = 'veyviz-staging-asia-south2';
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);

  // W1 holds configuration B INSIDE its step, so its write is decided but not yet issued when W0's
  // lands. `blockingPlacementStep` supplies the cell directly, which is what makes the two workers
  // disagree about configuration rather than about generation.
  const configB = blockingPlacementStep(CELL_B);
  const successor = SteppedEngine.build(operations, tenants, [configB.step]);

  const { model } = countingTenantModel(tenants);
  const issued = model.updateOne.bind(model);
  let interleaved = false;
  let successorRun: Promise<Awaited<ReturnType<SteppedEngine['runOnce']>>> | undefined;
  model.updateOne = (filter: FakeDocument, update: FakeDocument) => ({
    exec: async () => {
      if (!interleaved && 'cellId' in ((update.$set as FakeDocument) ?? {})) {
        interleaved = true;
        successorRun = successor.runOnce(new Date(T0.getTime() + 60_001));
        await configB.entered;
        assert.equal(storedOperation(operations).claimOwner, successor.workerId);
        assert.equal(
          tenants.documents[0].provisioningEpoch,
          0,
          'both workers hold generation 0: nobody has given the attempt up, so the epoch cannot ' +
            'refuse either of them',
        );
      }
      return issued(filter, update).exec();
    },
  });

  const stalled = SteppedEngine.build(
    operations,
    tenants,
    [stepNamed('reserve-placement')],
    undefined,
    undefined,
    model,
  );

  await assert.rejects(
    () => withCellId(CELL_A, () => stalled.runOnce(T0)),
    /tenancy_claim_lost/,
    'W0 discovers the takeover only after its aggregate write has already committed',
  );
  assert.equal(tenants.documents[0].cellId, CELL_A, 'the stale write landed');

  configB.release();
  assert.ok(successorRun, 'the interleave must have run');
  const parked = await successorRun;

  assert.equal(parked.status, 'waiting', 'B refuses to move the tenant between cells, and parks');
  assert.equal(
    stepResult(operations, 'reserve-placement')?.detailSafe,
    TENANCY_DETAIL_CODES.placementCellDiverged,
  );
  // THE RESIDUE, on the row: the cell this deployment did not choose is what the aggregate names.
  assert.equal(tenants.documents[0].cellId, CELL_A);
  assert.equal(
    tenants.documents[0].lifecycleState,
    'PROVISIONING_FAILED',
    'visibly, not silently — the park is on the operator surface, not only in the timeline',
  );
});

// ROUND-5 FINDING 2. Measured, not argued — the `?? 0` in both fences is fail-CLOSED only if this
// holds, and round 4 asserted it from a mongoose behaviour that does not exist. Measured against the
// installed versions: mongoose 8.19.1's query cast KEEPS a filter key whose value is `undefined`,
// and the driver resolves `ignoreUndefined: false`, so it reaches the server as BSON null — and
// `{field: null}` MATCHES a document that does not have the field. Without `?? 0` a row predating
// the field would have sailed through the fence while every normal row was refused.
//
// MongoDB: equality on a non-null value requires the field to EXIST. The fake agrees, and the two
// agreeing is what every other fence test in this file rests on.
//
// MUTATION PROOF: make `matchesFilter` treat a missing field as equal to its condition and the first
// assertion goes red; drop the `?? 0` from `reserveCell`'s filter and the drive places the cell.
test('the fence fails closed on a row that predates provisioningEpoch', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  delete tenants.documents[0].provisioningEpoch;

  assert.deepEqual(
    tenants.findSync({ provisioningEpoch: 0 }),
    [],
    'a missing field does not equal 0 — here, and on the wire',
  );

  const { result, writes } = await withCellId(CELL_ID, () => drivePlacement(tenants));

  assert.equal(result.status, 'failed');
  assert.equal(
    result.status === 'failed' && result.failureCode,
    TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
  );
  assert.deepEqual(cellWrites(writes), [], 'it refuses rather than placing');
  assert.equal(
    Object.prototype.hasOwnProperty.call(tenants.documents[0], 'provisioningEpoch'),
    false,
    'and the fenced `$inc` no longer creates the field either: the row wedges, deliberately',
  );
  // ROUND-6 FINDING 1b, arrived at deterministically. This row's epoch CAS misses on EVERY attempt
  // for the life of the row, so the miss branch decides whether the wedge is visible or silent. It
  // must be visible: a wedged tenant left reading `PROVISIONING` is rendered as work in progress on
  // the operator inventory, forever, with no operation left to drive it.
  assert.equal(
    tenants.documents[0].lifecycleState,
    'PROVISIONING_FAILED',
    'the wedge is on the operator surface, not only in the log line',
  );
});

// The park must stay a park. The configuration park moves the TENANT to the step's failure state —
// for HONESTY on the operator inventory, not as a fence; `provisioningEpoch` is the fence and the
// lifecycle move is ABA-vulnerable by construction (see `reserveCell`'s header). The whole value of
// `waitingConfiguration` is that the deploy alone is enough — no operator, no new idempotency key,
// no database mutation. `PROVISIONING_FAILED -> PROVISIONING` is a declared edge precisely so a
// parked attempt can be re-driven, so moving the tenant costs the recovery nothing.
//
// MUTATION PROOF: remove `PROVISIONING` from `PROVISIONING_FAILED`'s row in
// `TENANT_LIFECYCLE_TRANSITIONS` and this goes red at the resume — the step's `enterState` is
// refused and the operation fails on an illegal transition instead of completing.
test('the fence does not cost the deploy-alone recovery: a parked tenant is re-driven from its failure state', async () => {
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const operations = operationCollection();
  seedOperation(operations);
  const engine = SteppedEngine.build(operations, tenants, [stepNamed('reserve-placement')]);

  const parked = await withCellId(undefined, () => engine.runOnce(T0));
  assert.equal(parked.status, 'waiting');
  assert.equal(
    tenants.documents[0].lifecycleState,
    'PROVISIONING_FAILED',
    'the operator inventory must not render a configuration-blocked tenant as work in progress',
  );

  const resumed = await withCellId(CELL_ID, () => engine.runOnce(new Date(T0.getTime() + 30_000)));

  assert.equal(resumed.status, 'completed');
  assert.equal(tenants.documents[0].cellId, CELL_ID);
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING');
  assert.equal(storedOperation(operations).state, TENANCY_OPERATION_STATES.succeeded);
});

test('provision-identity converges realm, clients and roles in that order', async () => {
  const calls: string[] = [];
  const outcome = await stepNamed('provision-identity').run({
    tenant: tenantFixture(),
    operation: {} as TenantOperationEntity,
    provisioner: fakeProvisioner(calls),
  });

  assert.deepEqual(calls, [
    'ensureRealm:acme-corp',
    'ensureClients:acme-corp',
    'ensureRealmRoles:acme-corp',
  ]);
  assert.deepEqual(outcome.evidenceRefs, [
    'realm:acme-corp',
    'client:acme-corp.web',
    'role:acme-corp.admin',
  ]);
});

// The name is the assertion. A worker that loses its lease mid-step cannot cancel the call it
// already made, so for the window between a failed heartbeat and that call returning, this
// worker's `ensureRealm` and its successor's are both live against the same realm. That is safe
// if and ONLY if these commands are converges — see the header of `identity-provisioner.ts`. If
// the IAM lane ever makes one of them allocate, append or count, this test's title is the thing
// that says why the engine's safety argument stops holding.
test("the engine's safety depends on these IAM commands being converge-only: a re-run is a no-op", async () => {
  const calls: string[] = [];
  const context = {
    tenant: tenantFixture(),
    operation: {} as TenantOperationEntity,
    provisioner: fakeProvisioner(calls),
  };

  const first = await stepNamed('provision-identity').run(context);
  const second = await stepNamed('provision-identity').run(context);

  assert.deepEqual(second, first, 'the same evidence, however many times the step runs');
  assert.deepEqual(calls.slice(3), calls.slice(0, 3), 'asking for exactly the same things');
});

test('bootstrap-iam-roles calls the IAM bootstrap command with the plan', async () => {
  const calls: string[] = [];
  const outcome = await stepNamed('bootstrap-iam-roles').run({
    tenant: tenantFixture(),
    operation: {} as TenantOperationEntity,
    provisioner: fakeProvisioner(calls),
    // The step now REFUSES without one, terminally, because a request sent without it would reach a
    // resolver that refuses every read and the failure would surface five layers away.
    entitlementReadCapability: 'fixture-capability',
  });

  assert.deepEqual(calls, ['bootstrapTenantRoles:premium-shared']);
  assert.deepEqual(outcome.evidenceRefs, ['role:prod.admin', 'role:prod.viewer']);
});

/**
 * THE ONE DURABLE WRITE THE WHOLE CAPABILITY MECHANISM RESTS ON, ASSERTED AGAINST THE STORED ROW.
 *
 * The round-3 review mutated `entitlementReadCapabilityHash` to `null` on this write — leaving the
 * mint and the hand-off to IAM intact — and every tenancy test stayed green. The mechanism was
 * silently dead: IAM would present a plaintext no row could be found by, `tenancy.entitlements
 * .resolve` would refuse every read as uncaused, and the whole customer path would come to rest as
 * `WAITING_CONFIGURATION` on a defect that is nothing of the kind.
 *
 * It was untested because nothing crossed the seam. The engine spec proved the plaintext reaches
 * IAM; the resolver spec hashed a fixture constant and looked it up again. Both halves passed with
 * the field between them never written. So this reads the value the store ACTUALLY holds while the
 * step body is in flight and compares it to the plaintext IAM was ACTUALLY handed — two values the
 * test computed neither of.
 *
 * MUTATION PROOF: write `entitlementReadCapabilityHash: null` unconditionally in `drive` and this
 * goes red.
 */
test('the row is stamped with the hash of the very capability IAM is handed', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  seedOperation(operations);

  let handedToIam: string | undefined;
  let storedWhileRunning: unknown = 'the step body never ran';
  const provisioner = {
    async bootstrapTenantRoles(request: { entitlementReadCapability?: string }) {
      handedToIam = request.entitlementReadCapability;
      // Read INSIDE the step, because that is the only window in which the resolver would find it:
      // the capability is authorized against a row that is RUNNING at this step.
      storedWhileRunning = storedOperation(operations).entitlementReadCapabilityHash;
      return { evidenceRefs: ['role:prod.admin'] };
    },
  } as unknown as TenancyIdentityProvisioner;

  const result = await SteppedEngine.build(
    operations,
    tenants,
    [stepNamed('bootstrap-iam-roles')],
    provisioner,
  ).runOnce(T0);
  assert.equal(result.status, 'completed');

  assert.ok(handedToIam, 'IAM was handed no capability at all');
  // The entropy floor, from the constant rather than from a literal: a mint that shortened to
  // something guessable would satisfy the equality below and defend nothing.
  assert.match(handedToIam, new RegExp(`^[0-9a-f]{${ENTITLEMENT_READ_CAPABILITY_BYTES * 2}}$`));
  assert.equal(
    storedWhileRunning,
    hashEntitlementReadCapability(handedToIam),
    'the stored hash does not match the capability IAM was given, so no read it makes is authorized',
  );
  // And the plaintext itself is never durable — a database read of this collection must not yield
  // anything that can be presented back as authorization.
  assert.notEqual(storedWhileRunning, handedToIam);
});

/**
 * The other end of the IAM adapter's strict converge validation: an unrecognised IAM reply must
 * come to rest as a FAILED step on the record, with the reason intact.
 *
 * Both halves matter and only one of them is the adapter's. The adapter proves it throws; this
 * proves the engine writes FAILED rather than SUCCEEDED, and — the part that is easy to miss — that
 * the new detail codes are actually in `TENANCY_DETAIL_CODES`. They are a CLOSED vocabulary: a
 * detail the list does not know is replaced with `detail_withheld_unsafe`, so a code added in the
 * adapter and forgotten here would leave every malformed-reply failure recorded as "withheld" and
 * the operator with no reason at all.
 */
test('an unrecognised IAM reply is recorded FAILED with its reason, never SUCCEEDED', async () => {
  for (const detail of [
    TENANCY_DETAIL_CODES.iamConvergeMalformed,
    TENANCY_DETAIL_CODES.iamConvergeRealmMismatch,
    TENANCY_DETAIL_CODES.iamTokenUnavailable,
  ]) {
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
    seedOperation(operations);

    const provisioner = {
      async ensureRealm(): Promise<never> {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed,
          detail,
          true,
        );
      },
      async ensureClients() {
        throw new Error('must not be reached: the realm never converged');
      },
      async ensureRealmRoles() {
        throw new Error('must not be reached: the realm never converged');
      },
      async bootstrapTenantRoles() {
        throw new Error('must not be reached');
      },
    } as unknown as TenancyIdentityProvisioner;

    const result = await SteppedEngine.build(
      operations,
      tenants,
      [stepNamed('provision-identity')],
      provisioner,
    ).runOnce(T0);

    assert.equal(result.status, 'failed', `${detail} must not be read as a completed step`);
    assert.equal(stepResult(operations, 'provision-identity')?.state, TENANCY_STEP_STATES.failed);
    const row = storedOperation(operations);
    assert.equal(row.failureCode, TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed);
    assert.equal(row.failureDetailSafe, detail, `${detail} must survive the closed vocabulary`);
    assert.notEqual(row.failureDetailSafe, WITHHELD_DETAIL);
    // Retryable, so the operation goes back to PENDING rather than terminal FAILED.
    assert.equal(row.state, TENANCY_OPERATION_STATES.pending);
  }
});

/**
 * THE UNRECOVERABLE OPERATION, REPRODUCED AT THE ENGINE — round-1 blocker 3.
 *
 * Every cell today has no entitlement snapshot reader wired into IAM. IAM answers that, correctly,
 * as a refusal naming the missing configuration; the adapter used to turn it into a RETRYABLE
 * `identityConvergeFailed`, so the operation burnt all eight attempts and came to rest as
 * `tenancy_attempts_exhausted` in state FAILED. The claim query never selects FAILED, so the deploy
 * that supplied the key moved nothing — the operation was unrecoverable by the very fix that
 * addressed its cause, and there is no requeue command anywhere in this repository.
 *
 * MUTATION PROOF: remove `identityEntitlementUnconfigured` from `CONFIGURATION_BLOCKED_CODES` and
 * this goes red — the operation is recorded FAILED with an attempt spent instead of parked.
 */
test('an entitlement authority nobody configured parks the operation instead of failing it', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  seedOperation(operations);

  const provisioner = {
    async bootstrapTenantRoles(): Promise<never> {
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.identityEntitlementUnconfigured,
        TENANCY_DETAIL_CODES.iamEntitlementReaderNotConfigured,
        false,
      );
    },
  } as unknown as TenancyIdentityProvisioner;

  const result = await SteppedEngine.build(
    operations,
    tenants,
    [stepNamed('bootstrap-iam-roles')],
    provisioner,
  ).runOnce(T0);

  assert.equal(result.status, 'waiting');
  assert.equal(
    result.status === 'waiting' && result.state,
    TENANCY_OPERATION_STATES.waitingConfiguration,
  );
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.waitingConfiguration);
  assert.notEqual(
    row.state,
    TENANCY_OPERATION_STATES.failed,
    'parked is recoverable, FAILED is not',
  );
  assert.equal(row.attemptCount, 0, 'a missing ConfigMap key must not spend the attempt budget');
  assert.equal(row.failureCode, undefined, 'parked is not failed');
  // The reason survives the CLOSED detail vocabulary — a code added in the adapter and forgotten in
  // `TENANCY_DETAIL_CODES` would leave the operator with `detail_withheld_unsafe` and no cause.
  assert.equal(
    stepResult(operations, 'bootstrap-iam-roles')?.detailSafe,
    TENANCY_DETAIL_CODES.iamEntitlementReaderNotConfigured,
  );
  assert.notEqual(stepResult(operations, 'bootstrap-iam-roles')?.detailSafe, WITHHELD_DETAIL);
  // And the deploy alone recovers it: the parked row is due again, so the next drive re-runs the
  // step with no database mutation and no new operation.
  assert.ok(row.nextAttemptAt, 'a parked operation must be due again');
});

test('an unwired identity provisioner fails the step decisively instead of skipping it', async () => {
  for (const name of ['provision-identity', 'bootstrap-iam-roles']) {
    await assert.rejects(
      () =>
        stepNamed(name).run({
          tenant: tenantFixture(),
          operation: {} as TenantOperationEntity,
        }),
      (error: unknown) => {
        assert.ok(error instanceof TenancyStepError);
        assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.identityProvisionerUnavailable);
        assert.equal(error.retryable, false);
        return true;
      },
      `${name} must not pass with no provisioner`,
    );
  }
});

test('validate-intent refuses a stored aggregate the store should never have accepted', async () => {
  const cases: Array<[Partial<TenantEntity>, string]> = [
    [{ slug: 'Acme Corp' }, 'slug_not_dns_safe'],
    [{ displayName: '   ' }, 'display_name_empty'],
    [{ planId: 'Premium Shared' }, 'plan_id_not_a_token'],
  ];
  for (const [overrides, detail] of cases) {
    await assert.rejects(
      () =>
        stepNamed('validate-intent').run({
          tenant: tenantFixture(overrides),
          operation: {} as TenantOperationEntity,
        }),
      (error: unknown) => {
        assert.ok(error instanceof TenancyStepError);
        assert.equal(error.code, TENANCY_OPERATION_ERROR_CODES.invalidIntent);
        assert.equal(error.detailSafe, detail);
        return true;
      },
    );
  }

  const ok = await stepNamed('validate-intent').run({
    tenant: tenantFixture(),
    operation: {} as TenantOperationEntity,
  });
  assert.equal(ok.detailSafe, 'intent_valid');
});

/**
 * THE ROLE-GRANT REPAIR SWEEP.
 *
 * `bootstrap-iam-roles` runs once in a tenant's life, at create, so a correction to the capability
 * packs reaches nobody who is already provisioned. Measured on `mangoplantation`: an ACTIVE customer
 * whose administrator held 35 permission keys, could not open the dashboard or the alert counters,
 * and could not save anything in Access Control. The sweep is what carries a grant change to the
 * customers who already exist, and every test below pins one of the four properties that make it
 * safe to run unattended on every boot: it opens work only for tenants this service owns, it opens
 * each piece of work at most once, it moves no customer's lifecycle state, and it is actually wired
 * to something the deployed pod calls.
 */

const REPAIR_TENANT_A = '22222222-2222-4222-8222-222222222222';
const REPAIR_TENANT_B = '33333333-3333-4333-8333-333333333333';

function repairRows(operations: FakeCollection): FakeDocument[] {
  return operations.documents.filter(
    (row) => row.operationType === TENANCY_OPERATION_TYPES.tenantRepairRoles,
  );
}

/**
 * A catalog holding one tenant in every lifecycle state there is, so the state filter is proven
 * against the whole vocabulary rather than against the two states a hand-picked fixture remembered.
 */
function tenantsInEveryLifecycleState(): FakeCollection {
  const tenants = tenantCollection();
  TENANT_LIFECYCLE_STATES.forEach((lifecycleState, index) => {
    seedTenant(tenants, {
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      slug: `tenant-${lifecycleState.toLowerCase()}`,
      lifecycleState,
    });
  });
  return tenants;
}

// MUTATION PROOF: delete the `$or` state filter from `sweepRoleRepairs` and this goes red — a
// customer in the deletion chain, and a half-built one that has no realm yet, both get a repair.
test('the sweep opens a repair only for a live customer, never for one being deleted', async () => {
  const operations = operationCollection();
  const engine = SteppedEngine.build(operations, tenantsInEveryLifecycleState());

  const { opened } = await engine.sweepRoleRepairs(T0);

  assert.deepEqual(
    repairRows(operations)
      .map((row) => String(row.tenantId))
      .sort(),
    [...opened].sort(),
  );
  assert.deepEqual(
    opened.map((id) => TENANT_LIFECYCLE_STATES[Number(id.slice(-12))]).sort(),
    ['ACTIVE', 'SUSPENDED'],
    'exactly the two states whose realm exists and whose customer still uses the product',
  );
});

/**
 * THE FENCE THAT KEEPS THE SWEEP OFF EVERY REALM THAT IS NOT A TENANCY CUSTOMER, and it is
 * structural rather than a name check: the only source of tenant ids is this service's own catalog
 * collection. `veyviz-operators` has no row in it and never will — staff are not a customer — and
 * neither does a legacy env-bootstrapped realm such as `kgf-studio`, whose `prod.admin` carries all
 * 171 catalog keys and would be cut to the derived set if anything ever swept it.
 *
 * MUTATION PROOF: make the sweep read anything other than `tenantModel` — a hardcoded realm list, a
 * union with an env value — and the assertion that NOTHING is opened over an empty catalog goes red.
 */
test('a realm the tenancy catalog does not hold is never swept', async () => {
  const operations = operationCollection();
  const engine = SteppedEngine.build(operations, tenantCollection());

  const { opened, alreadyOpen } = await engine.sweepRoleRepairs(T0);

  assert.deepEqual(opened, []);
  assert.deepEqual(alreadyOpen, []);
  assert.deepEqual(operations.documents, []);
});

// MUTATION PROOF: drop `idempotencyKey` from the inserted row, or give each insert a fresh key, and
// this goes red — the second sweep opens a second repair for the same customer and the same grant.
test('sweeping again for an unchanged grant opens nothing', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { id: REPAIR_TENANT_A, slug: 'active-one', lifecycleState: 'ACTIVE' });
  seedTenant(tenants, { id: REPAIR_TENANT_B, slug: 'active-two', lifecycleState: 'ACTIVE' });
  const engine = SteppedEngine.build(operations, tenants);

  const first = await engine.sweepRoleRepairs(T0);
  const second = await engine.sweepRoleRepairs(new Date(T0.getTime() + 3_600_000));

  assert.deepEqual([...first.opened].sort(), [REPAIR_TENANT_A, REPAIR_TENANT_B].sort());
  assert.deepEqual(second.opened, []);
  assert.deepEqual([...second.alreadyOpen].sort(), [REPAIR_TENANT_A, REPAIR_TENANT_B].sort());
  assert.equal(repairRows(operations).length, 2, 'one repair per customer, not one per sweep');

  const row = repairRows(operations)[0];
  assert.equal(row.idempotencyKey, roleRepairIdempotencyKey());
  assert.equal(row.actorId, ROLE_REPAIR_ACTOR_ID);
  assert.equal(row.state, TENANCY_OPERATION_STATES.pending);
});

/**
 * THE CLAIM THE WHOLE DESIGN RESTS ON: correcting a permission array reaches every existing
 * customer, with nobody remembering to bump a version constant.
 *
 * Put to the function directly with a perturbed catalog rather than by editing the real one, which
 * is why `capabilityGrantFingerprint` takes a parameter at all.
 *
 * MUTATION PROOF: return a constant from `capabilityGrantFingerprint`, or hand-write the key as
 * `role-grant-v1`, and the first assertion goes red — the sweep would then never reopen and a grant
 * correction would reach nobody.
 */
test('the repair key moves when a human grant moves, and not when a machine pack does', () => {
  const human = CAPABILITY_PACK_CATALOG.find((entry) => entry.id === 'alerts');
  const machine = CAPABILITY_PACK_CATALOG.find((entry) => entry.authSurface === 'machine');
  assert.ok(human && machine, 'the fixture needs one human pack and one machine pack');

  const baseline = capabilityGrantFingerprint();
  const humanChanged = capabilityGrantFingerprint(
    CAPABILITY_PACK_CATALOG.map((entry) =>
      entry === human
        ? { ...entry, permissions: [...entry.permissions, 'alerts.new.read'] }
        : entry,
    ),
  );
  const machineChanged = capabilityGrantFingerprint(
    CAPABILITY_PACK_CATALOG.map((entry) =>
      entry === machine
        ? { ...entry, permissions: [...entry.permissions, 'device.new.write'] }
        : entry,
    ),
  );

  assert.notEqual(humanChanged, baseline, 'a corrected human grant must reopen the repair');
  assert.equal(machineChanged, baseline, 'a machine pack moves no human role, so it sweeps nobody');
  assert.equal(roleRepairIdempotencyKey(), `role-grant-${baseline}`);
  // Reordering a pack's own array is not a change: the derivation sorts, so the grant is identical.
  assert.equal(
    capabilityGrantFingerprint(
      CAPABILITY_PACK_CATALOG.map((entry) =>
        entry === human ? { ...entry, permissions: [...entry.permissions].reverse() } : entry,
      ),
    ),
    baseline,
  );
});

/**
 * THE WIRING. A sweep no deployed code path calls repairs nobody, and would sit here green forever.
 *
 * MUTATION PROOF: delete the `sweepRoleRepairsOnce` call from `pump` and this goes red.
 */
test('the poller own entry point runs the sweep, and runs it once', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { id: REPAIR_TENANT_A, slug: 'active-one', lifecycleState: 'ACTIVE' });
  // A table of its own, so the repair this opens is driven by a harmless recording step rather than
  // by the real IAM call — the wiring is what is under test here, not the step body.
  const engine = SteppedEngine.build(operations, tenants, [recordingStep('bootstrap-iam-roles')]);

  await engine.pumpOnce();
  assert.equal(repairRows(operations).length, 1);

  // Twice, because the flag is what stops a sweep running on every one of the poller's ticks. The
  // count stays 1 either way — the unique index sees to that — so a second tenant is seeded first,
  // and the fact that it gets NO repair is what proves the sweep did not run a second time.
  seedTenant(tenants, { id: REPAIR_TENANT_B, slug: 'active-two', lifecycleState: 'ACTIVE' });
  await engine.pumpOnce();
  assert.deepEqual(
    repairRows(operations).map((row) => row.tenantId),
    [REPAIR_TENANT_A],
  );
});

/**
 * A REPAIR MOVES NO CUSTOMER LIFECYCLE STATE, IN EITHER DIRECTION.
 *
 * This is why `TENANT_REPAIR_ROLES_STEPS` declares neither `enterState` nor `failState`. A repair
 * that moved a live customer to `PROVISIONING`, or a failed one that left them in
 * `PROVISIONING_FAILED`, would be a far worse defect than the stale grant it exists to fix — the
 * gateway reads that state and refuses a suspended or half-built tenant at the front door.
 *
 * Driven through the REAL step table (no override), so the production declaration is what is proven.
 *
 * MUTATION PROOF: add `enterState: 'PROVISIONING'` to the step in `TENANT_REPAIR_ROLES_STEPS` and
 * the first case goes red; add `failState: 'PROVISIONING_FAILED'` and the second does.
 */
test('a repair leaves an ACTIVE customer ACTIVE, whether it succeeds or fails', async () => {
  const cases: Array<[string, Partial<TenancyIdentityProvisioner>]> = [
    [
      'completed',
      {
        async bootstrapTenantRoles() {
          return { evidenceRefs: ['role:prod.admin', 'role:prod.viewer'] };
        },
      },
    ],
    [
      'failed',
      {
        async bootstrapTenantRoles(): Promise<never> {
          throw new TenancyStepError(
            TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed,
            TENANCY_DETAIL_CODES.iamConvergeMalformed,
            false,
          );
        },
      },
    ],
  ];
  for (const [outcome, provisioner] of cases) {
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { id: REPAIR_TENANT_A, slug: 'active-one', lifecycleState: 'ACTIVE' });
    const engine = SteppedEngine.build(
      operations,
      tenants,
      undefined,
      provisioner as TenancyIdentityProvisioner,
    );

    await engine.sweepRoleRepairs(T0);
    const result = await engine.runOnce(T0);

    assert.equal(result.status, outcome);
    assert.equal(
      tenants.documents[0].lifecycleState,
      'ACTIVE',
      `a ${outcome} repair must leave the customer exactly where it found them`,
    );
  }
});

/**
 * The repair and the create derive from ONE function, so they cannot grant differently.
 *
 * MUTATION PROOF: give `TENANT_REPAIR_ROLES_STEPS` its own inline `run` body, or rename its step,
 * and this goes red. The step NAME is load-bearing twice over: `drive` mints the entitlement-read
 * capability only for a step called `bootstrap-iam-roles`, and the resolver authorizes IAM read-back
 * by matching that same name on the running row.
 */
test('the repair table is the create table own bootstrap step, by name and by body', () => {
  assert.equal(TENANT_REPAIR_ROLES_STEPS.length, 1);
  const repair = TENANT_REPAIR_ROLES_STEPS[0];
  const create = TENANT_CREATE_STEPS.find((step) => step.name === 'bootstrap-iam-roles');

  assert.ok(create, 'the create table must still carry the step the repair reuses');
  assert.equal(repair.name, create.name);
  assert.equal(repair.run, create.run, 'one function, so a repair cannot derive a different grant');
  assert.equal(repair.enterState, undefined);
  assert.equal(repair.failState, undefined);
});

/**
 * A REPAIR THAT SPENT ITS ATTEMPTS WAS PERMANENTLY DEAD, AND NOTHING SAID SO.
 *
 * Every exit was closed at once: `claim`'s `$or` never selects a `FAILED` row; the idempotency key
 * is a digest of the compiled-in grant, so no sweep can insert past the unique index while the packs
 * are unchanged; and `newestOperationIdByTenant` excludes this operation type precisely so the
 * operator's Retry button stays on the customer's own lifecycle, which means no human can reach it
 * either. A single IAM outage during one boot's sweep therefore left that customer's grant stale for
 * the life of the deployment, while the log line said `already open`.
 *
 * The recovery is the sweep's own, because the operation is the sweep's own: nobody asked for it and
 * no console shows it. A restart re-sweeps, and a re-swept row that is dead is revived rather than
 * counted as healthy.
 *
 * MUTATION PROOF: delete the `rearmFailedRepair` call from the duplicate-key branch and the first
 * assertion goes red; weaken its compare-and-set from `state: FAILED` to any state and the second
 * case goes red — a PENDING repair another replica is about to claim would have its attempt budget
 * reset under it.
 */
test('a repair that exhausted its attempts is revived by the next sweep; a live one is not touched', async () => {
  for (const [state, expected] of [
    [TENANCY_OPERATION_STATES.failed, TENANCY_OPERATION_STATES.pending],
    [TENANCY_OPERATION_STATES.running, TENANCY_OPERATION_STATES.running],
    [TENANCY_OPERATION_STATES.succeeded, TENANCY_OPERATION_STATES.succeeded],
  ] as const) {
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { id: REPAIR_TENANT_A, slug: 'active-one', lifecycleState: 'ACTIVE' });
    const engine = SteppedEngine.build(operations, tenants);

    await engine.sweepRoleRepairs(T0);
    const row = repairRows(operations)[0];
    Object.assign(row, {
      state,
      attemptCount: 8,
      failureCode: TENANCY_OPERATION_ERROR_CODES.attemptsExhausted,
      failureDetailSafe: TENANCY_DETAIL_CODES.iamUnreachable,
      claimOwner: 'a-dead-worker',
    });

    const second = await engine.sweepRoleRepairs(new Date(T0.getTime() + 3_600_000));

    const after = repairRows(operations)[0];
    assert.equal(after.state, expected, state);
    assert.equal(repairRows(operations).length, 1, 'revived in place, never a second row');
    if (state === TENANCY_OPERATION_STATES.failed) {
      assert.deepEqual(
        second.opened,
        [REPAIR_TENANT_A],
        'a revived repair is work that is now due',
      );
      assert.equal(after.attemptCount, 0, 'a fresh budget, or the revival buys nothing');
      assert.equal(after.failureCode, undefined, 'a queued repair must not read as broken');
      assert.equal(after.failureDetailSafe, undefined);
      assert.equal(after.claimOwner, undefined, 'a stale owner would confuse both claim branches');
      assert.ok(after.nextAttemptAt, 'due immediately, or nothing ever claims it');
    } else {
      assert.deepEqual(second.opened, [], state);
      assert.deepEqual(second.alreadyOpen, [REPAIR_TENANT_A], state);
      assert.equal(after.attemptCount, 8, `a ${state} repair keeps its budget`);
    }
  }
});

/**
 * A SWEEP THAT THREW MUST BE RE-TRIED, so the flag is set only by one that completed.
 *
 * The whole design rests on a boot-time sweep, and a tenancy database that is briefly unreadable at
 * the exact moment the first tick fires is ordinary rather than exotic. Setting the flag before the
 * await would spend the process's one sweep on a call that did nothing, and every customer's grant
 * would stay stale until somebody happened to restart the pod again.
 *
 * MUTATION PROOF: move `this.roleRepairSwept = true` above the `await` in `sweepRoleRepairsOnce` and
 * this goes red. That mutation survived the previous round — the wiring test only ever drove a sweep
 * that worked.
 */
test('a sweep that failed is retried on the next tick, and does not count as the one sweep', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { id: REPAIR_TENANT_A, slug: 'active-one', lifecycleState: 'ACTIVE' });
  const tenantModel = fakeModel(tenants);
  const realFind = tenantModel.find.bind(tenantModel);
  let failNextFind = true;
  tenantModel.find = (filter: FakeDocument = {}) => {
    if (!failNextFind) return realFind(filter);
    failNextFind = false;
    return {
      lean: () => ({
        exec: async () => {
          throw new Error('MongoNetworkError');
        },
      }),
    } as unknown as ReturnType<typeof realFind>;
  };
  const engine = SteppedEngine.build(
    operations,
    tenants,
    [recordingStep('bootstrap-iam-roles')],
    undefined,
    undefined,
    tenantModel,
  );

  await engine.pumpOnce();
  assert.deepEqual(repairRows(operations), [], 'the first sweep threw, so it opened nothing');

  await engine.pumpOnce();
  assert.equal(
    repairRows(operations).length,
    1,
    'the second tick ran the sweep the first one lost',
  );
});

/**
 * WHO MAY FIND SOMEBODY ELSE'S ROLES ALREADY IN THE REALM — the create/repair split, at the wire.
 *
 * IAM answers `foreign` for a role it did not author and declines to overwrite it. For a REPAIR that
 * is the fence: a legacy or hand-edited `prod.admin` is nobody's to converge, and the operation
 * completing with zero writes is correct. For a CREATE it is a collision — the realm was minted two
 * steps earlier in the same saga, so a role already in it belongs to a previous occupant of the slug
 * (a reused slug after an incomplete purge, or a legacy realm later enrolled in the catalog), and
 * completing would report a new customer ACTIVE while their administrator inherits a stranger's
 * grant. IAM cannot make this call: it does not know which operation asked.
 *
 * MUTATION PROOF: hardcode the argument to `true` and the create case goes red; hardcode it to
 * `false` and the repair case does. Passing the operation row's own type is what makes the shared
 * step body answer differently in its two tables.
 */
test('a create refuses a foreign role and a repair accepts it, from one shared step body', async () => {
  for (const [operationType, expected] of [
    [TENANCY_OPERATION_TYPES.tenantCreate, false],
    [TENANCY_OPERATION_TYPES.tenantRepairRoles, true],
  ] as const) {
    const seen: boolean[] = [];
    const provisioner = {
      async bootstrapTenantRoles(_request: unknown, acceptForeignRoles: boolean) {
        seen.push(acceptForeignRoles);
        return {};
      },
    } as unknown as TenancyIdentityProvisioner;
    const operations = operationCollection();
    const tenants = tenantCollection();
    seedTenant(tenants, { id: REPAIR_TENANT_A, slug: 'active-one', lifecycleState: 'ACTIVE' });
    const engine = SteppedEngine.build(operations, tenants, TENANT_REPAIR_ROLES_STEPS, provisioner);
    operations.insert({
      operationId: `op-${operationType}`,
      tenantId: REPAIR_TENANT_A,
      idempotencyKey: `k-${operationType}`,
      operationType,
      state: TENANCY_OPERATION_STATES.pending,
      nextAttemptAt: T0,
      actorId: 'operator-a',
    });

    await engine.runOnce(T0);

    assert.deepEqual(seen, [expected], operationType);
  }
});

/**
 * THE ORDINARY INTERRUPTED CREATE, WHICH IS THE ONE SHAPE THE OTHER TWO COMPOSE SITES BOTH MISS.
 *
 * `mintOrAdoptDraft` composes at the mint; `composeAdoptedDraft` composes on the slug-duplicate
 * adopt branch, and that branch is reached only when `findCreateOperation` found NOTHING — its own
 * fixture is "a DRAFT with no operation row behind it". The operation row is written immediately
 * after the mint, so a create interrupted anywhere after that has both rows, and re-issuing it
 * returns at `createTenant`'s replay fast path without touching either site. What actually resumes
 * such a create is the engine, and until this it read the row exactly as it found it.
 *
 * The seeded row is that shape: a `business` tenant with no `moduleSet`, and a pending
 * `tenant.create` operation with no step results. The consequence being pinned is the SECOND
 * assertion, not the first: `bootstrap-iam-roles` derives roles from the tenant the step body is
 * handed, so composing the stored row while handing the step a stale one would fix nothing.
 *
 * MUTATION PROOF: delete the `composeUncomposedCreate` call from `drive` and both assertions go red
 * with `undefined`.
 */
test('a create resumed from its operation row is composed before any step runs', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { planId: 'business' });
  seedOperation(operations);
  const seen: Array<string[] | undefined> = [];
  const engine = SteppedEngine.build(operations, tenants, [
    {
      name: 'reads-the-tenant',
      async run(context: TenancyStepContext) {
        seen.push(context.tenant.moduleSet);
        return {};
      },
    },
  ]);

  await engine.runOnce(T0);

  assert.deepEqual(tenants.documents[0].moduleSet, [...D15_MIGRATION_MODULE_SETS.business]);
  assert.equal(tenants.documents[0].moduleRevision, 1);
  assert.equal(tenants.documents[0].moduleSetOrigin, 'plan_default');
  assert.deepEqual(seen, [[...D15_MIGRATION_MODULE_SETS.business]]);
});

/**
 * ONLY A CREATE COMPOSES. Composing from any other operation is the race
 * `ROLE_REPAIR_LIFECYCLE_STATES` exists to avoid — the same customer would get different Keycloak
 * roles depending on which operation happened to run first — and tenants past create belong to the
 * boot sweep, which composes them under `d15_tier_migration` with the catalogue revision recorded.
 *
 * MUTATION PROOF: drop the `operationType === tenantCreate` guard in `drive` and this goes red.
 */
test('an operation that is not a create leaves an uncomposed tenant alone', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, { planId: 'business', lifecycleState: 'ACTIVE' });
  seedOperation(operations, { operationType: TENANCY_OPERATION_TYPES.tenantSuspend });
  const engine = SteppedEngine.build(operations, tenants, [recordingStep('noop')]);

  await engine.runOnce(T0);

  assert.equal(tenants.documents[0].moduleSet, undefined);
  assert.equal(tenants.documents[0].moduleSetOrigin, undefined);
});

/**
 * A COMPOSED ROW IS LEFT EXACTLY AS FOUND, so an operator's own composition is never overwritten by
 * the plan's inherited default and restamped as one.
 *
 * MUTATION PROOF: drop the `tenant.moduleSet !== undefined` short-circuit AND the
 * `moduleSet: { $exists: false }` filter predicate and this goes red; either alone is caught by the
 * two interleave tests below.
 *
 * CORRECTED. This header used to name "the interleave control in `tenant-modules.spec.ts`", and
 * THERE IS NO SUCH CONTROL — that file contains no interleave test and never did. The claim was
 * measured false by a reviewer that mutated both halves of the compare-and-set independently: with
 * the filter predicate dropped, and with the `modifiedCount` check replaced by `void composed;`,
 * the whole tenancy suite stayed GREEN at 579/579. A comment asserting a control that does not
 * exist is worse than no comment, because it is the reason nobody wrote one. The two tests below
 * are that control, written against THIS method rather than against `composeAdoptedDraft`'s.
 */
test('a create whose tenant is already composed does not restamp it', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, {
    planId: 'business',
    moduleSet: ['lnpr'],
    moduleRevision: 4,
    moduleSetOrigin: 'operator_composed',
  });
  seedOperation(operations);
  const engine = SteppedEngine.build(operations, tenants, [recordingStep('noop')]);

  await engine.runOnce(T0);

  assert.deepEqual(tenants.documents[0].moduleSet, ['lnpr']);
  assert.equal(tenants.documents[0].moduleRevision, 4);
  assert.equal(tenants.documents[0].moduleSetOrigin, 'operator_composed');
});

/**
 * THE ENGINE'S OWN COMPARE-AND-SET, PINNED IN BOTH HALVES — and until these two tests it was pinned
 * in NEITHER, on a method whose header claims the property in three separate paragraphs.
 *
 * The test above cannot reach it. Its tenant is read from the collection by `drive`, so a composed
 * row yields a composed `tenant` and the `moduleSet !== undefined` short-circuit returns before the
 * update is ever issued — exactly the shadowing that made `composeAdoptedDraft`'s own pre-check
 * unreachable and got that pre-check deleted. Here the two readings are made to DISAGREE, which is
 * what happens when the boot migration or another replica composes the row between `drive`'s
 * `findOne` and this update: the handed tenant is uncomposed, the stored row is already composed.
 *
 * `composeUncomposedCreate` is driven directly, for the reason `composeAdoptedDraft`'s interleave
 * gives: one of the two claims is about the RETURNED entity, and widening a return nobody needs
 * purely so a test could observe it would be the worse trade.
 *
 * WHY THIS MATTERS TODAY, and it is LOW today and not tomorrow: `OPERATOR_COMPOSED_ORIGIN` is
 * written by nothing in `services/tenancy` on this branch, so no third-party composer exists and
 * the code is unreachable. `mtp/console-plan-features` adds `POST platform/tenants/:id/modules` —
 * an operator write path — and on the day that lands these two lines are the only thing standing
 * between an operator's hand composition and a create drive stamping `plan_default` over it.
 */
type UncomposedCreateComposer = {
  composeUncomposedCreate(tenant: TenantEntity): Promise<TenantEntity>;
};

/**
 * MUTATION PROOF (M6): drop `moduleSet: { $exists: false }` from the update filter and this goes
 * red — the update then matches the composed row and overwrites an operator's composition with the
 * plan's inherited default. Verified GREEN before the test existed.
 */
test('a create that loses the compose race writes nothing over the winner', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  // What the stored row says by the time the update runs — the racing composer's own work.
  seedTenant(tenants, {
    planId: 'business',
    moduleSet: ['lnpr'],
    moduleRevision: 4,
    moduleSetOrigin: 'operator_composed',
  });
  // What `drive`'s `findOne` read a moment earlier.
  const stale = { ...tenants.documents[0] } as unknown as TenantEntity;
  delete (stale as Partial<TenantEntity>).moduleSet;
  delete (stale as Partial<TenantEntity>).moduleRevision;
  delete (stale as Partial<TenantEntity>).moduleSetOrigin;
  const engine = SteppedEngine.build(operations, tenants, [recordingStep('noop')]);

  await (engine as unknown as UncomposedCreateComposer).composeUncomposedCreate(stale);

  assert.deepEqual(tenants.documents[0].moduleSet, ['lnpr']);
  assert.equal(tenants.documents[0].moduleRevision, 4);
  assert.equal(tenants.documents[0].moduleSetOrigin, 'operator_composed');
});

/**
 * MUTATION PROOF (M7): replace `if (composed.modifiedCount === 0) return tenant;` with
 * `void composed;` and this goes red — the method then hands the create's steps a `plan_default`
 * composition it did not write, and `bootstrap-iam-roles` derives the customer's roles from it.
 * Verified GREEN before the test existed.
 *
 * DISCRIMINATION: M6 reddens this test AND the one above; M7 reddens THIS ONE ALONE, because the
 * filter predicate still refuses the write, so the stored row is untouched either way. Two controls,
 * not one wearing two names.
 */
test('a create that loses the compose race returns the row it read, not the one it wanted', async () => {
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, {
    planId: 'business',
    moduleSet: ['lnpr'],
    moduleRevision: 4,
    moduleSetOrigin: 'operator_composed',
  });
  const stale = { ...tenants.documents[0] } as unknown as TenantEntity;
  delete (stale as Partial<TenantEntity>).moduleSet;
  delete (stale as Partial<TenantEntity>).moduleRevision;
  delete (stale as Partial<TenantEntity>).moduleSetOrigin;
  const engine = SteppedEngine.build(operations, tenants, [recordingStep('noop')]);

  const returned = await (engine as unknown as UncomposedCreateComposer).composeUncomposedCreate(
    stale,
  );

  assert.equal(returned.moduleSet, undefined);
  assert.equal(returned.moduleSetOrigin, undefined);
});

/**
 * NOBODY DERIVES A CUSTOMER'S PERMISSIONS FROM A COMPOSITION THE MIGRATION STILL OWES THEM.
 *
 * THE RACE, and every link of it was measured rather than reasoned. Nest runs provider
 * `onModuleInit` hooks with `await Promise.all(...)`, so `TenancyService`'s D15 migration and this
 * engine's poller start in the same tick; `startAdaptivePoller` schedules its first tick 0–249 ms
 * out; that tick sweeps a `tenant.repair-roles` for every ACTIVE/SUSPENDED tenant with no row for
 * the current grant fingerprint, due immediately, and drives it. A repair that wins that race reads
 * `tenant.moduleSet ?? []` at `entitlement-resolution.service.ts`, derives `prod.admin` from 9
 * capabilities instead of 12, and IAM's `plannedOutcome` answers `converged` on an equal-revision
 * permission-set difference — so the role is rewritten SHORTER, the repair goes SUCCEEDED under a
 * unique `{tenantId, operationType, idempotencyKey}`, and `newestOperationIdByTenant` excludes
 * repair operations so no operator Retry can reach it. Permanent, until the pack catalogue changes.
 *
 * MUTATION PROOF: delete the guard in `runBootstrapIamRoles` and this goes red — IAM is asked, with
 * the empty set.
 */
test('a repair whose customer has no composition yet asks IAM nothing and re-arms', async () => {
  const calls: string[] = [];
  const provisioner = {
    async bootstrapTenantRoles(request: { planId: string }) {
      calls.push(`bootstrapTenantRoles:${request.planId}`);
      return {};
    },
  } as unknown as TenancyIdentityProvisioner;
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, {
    id: REPAIR_TENANT_A,
    slug: 'uncomposed-one',
    lifecycleState: 'ACTIVE',
    planId: 'business',
  });
  operations.insert({
    operationId: 'repair-uncomposed',
    tenantId: REPAIR_TENANT_A,
    idempotencyKey: 'repair-key',
    operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
    state: TENANCY_OPERATION_STATES.pending,
    nextAttemptAt: T0,
    actorId: ROLE_REPAIR_ACTOR_ID,
  });
  const engine = SteppedEngine.build(operations, tenants, TENANT_REPAIR_ROLES_STEPS, provisioner);

  const result = await engine.runOnce(T0);

  assert.deepEqual(calls, [], 'the short role was never derived, let alone written');
  // RETRYABLE, NOT TERMINAL, and that is the half a wrong fix gets wrong: a terminal park would
  // leave the customer in a failed state no operator Retry can reach instead of converging one
  // backoff later.
  assert.equal(result.status === 'failed' && result.retryable, true);
  const row = storedOperation(operations);
  assert.equal(row.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(row.failureCode, TENANCY_OPERATION_ERROR_CODES.moduleSetNotComposedYet);
  assert.ok((row.nextAttemptAt as Date).getTime() > T0.getTime(), 'it is due to be re-asked');
});

/**
 * AND THE RE-ARMED REPAIR MUST STILL CONVERGE, which is the half that could have been broken by
 * fixing the half above.
 *
 * This is also the interaction with the self-heal the `composeUncomposedCreate` and
 * `composeAdoptedDraft` headers now describe: the sweep that opens a repair for a customer who
 * reached ACTIVE since the last one is the SAME sweep that can derive from an empty set. The park
 * must therefore delay the repair, never consume it.
 *
 * MUTATION PROOF: make the guard terminal (`retryable: false`) and this goes red — `claim`'s `$or`
 * never selects a FAILED row again, so the second drive finds nothing and IAM is never asked.
 */
test('the re-armed repair converges once the migration has written the composition', async () => {
  const calls: string[] = [];
  const provisioner = {
    async bootstrapTenantRoles(request: { planId: string }) {
      calls.push(`bootstrapTenantRoles:${request.planId}`);
      return {};
    },
  } as unknown as TenancyIdentityProvisioner;
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, {
    id: REPAIR_TENANT_A,
    slug: 'uncomposed-one',
    lifecycleState: 'ACTIVE',
    planId: 'business',
  });
  operations.insert({
    operationId: 'repair-uncomposed',
    tenantId: REPAIR_TENANT_A,
    idempotencyKey: 'repair-key',
    operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
    state: TENANCY_OPERATION_STATES.pending,
    nextAttemptAt: T0,
    actorId: ROLE_REPAIR_ACTOR_ID,
  });
  const engine = SteppedEngine.build(operations, tenants, TENANT_REPAIR_ROLES_STEPS, provisioner);

  await engine.runOnce(T0);
  // What `migrateTierFeaturesToModuleSets` writes, moments later in the same pod.
  tenants.documents[0].moduleSet = [...D15_MIGRATION_MODULE_SETS.business];
  tenants.documents[0].moduleRevision = 1;
  tenants.documents[0].moduleSetOrigin = 'd15_tier_migration';

  const second = await engine.runOnce(new Date(T0.getTime() + 60_000));

  assert.deepEqual(calls, ['bootstrapTenantRoles:business']);
  assert.equal(second.status, 'completed');
});

/**
 * A PLAN THE MIGRATION TABLE DOES NOT NAME IS DERIVED AS IT STANDS, and this is the half that stops
 * the guard above from being a permanent refusal.
 *
 * A negotiated plan has no default composition and never will get one from the migration, so an
 * absent `moduleSet` on such a row is the FINAL answer rather than a pending one. The resolver's
 * `?? []` is correct there — base tools plus tier attributes, a working product — and refusing
 * would strand the customer at `tenancy_attempts_exhausted` for a write nothing will ever make.
 *
 * MUTATION PROOF: drop the `migratedModuleSetFor(...) !== undefined` half of the guard and this goes
 * red.
 *
 * IT DOES NOT REDDEN ALONE, and the first draft of this line claimed it did. MEASURED: that mutation
 * reddens NINE tests — this one plus eight pre-existing ones, because the standard `seedTenant`
 * fixture is `premium-shared` with no `moduleSet`, so a guard that asks only "is it composed?" parks
 * most of this file. The eight fail incidentally, at whatever they were asserting; this is the only
 * one that fails for the reason that matters and names it. Corrected rather than quietly dropped,
 * because "reddens alone" is a claim about discrimination and an unmeasured one is worth nothing.
 */
test('a plan the migration table does not name is bootstrapped, not parked forever', async () => {
  const calls: string[] = [];
  const provisioner = {
    async bootstrapTenantRoles(request: { planId: string }) {
      calls.push(`bootstrapTenantRoles:${request.planId}`);
      return {};
    },
  } as unknown as TenancyIdentityProvisioner;
  const operations = operationCollection();
  const tenants = tenantCollection();
  seedTenant(tenants, {
    id: REPAIR_TENANT_A,
    slug: 'negotiated-one',
    lifecycleState: 'ACTIVE',
    planId: 'negotiated-thing',
  });
  operations.insert({
    operationId: 'repair-negotiated',
    tenantId: REPAIR_TENANT_A,
    idempotencyKey: 'repair-key',
    operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
    state: TENANCY_OPERATION_STATES.pending,
    nextAttemptAt: T0,
    actorId: ROLE_REPAIR_ACTOR_ID,
  });
  const engine = SteppedEngine.build(operations, tenants, TENANT_REPAIR_ROLES_STEPS, provisioner);

  const result = await engine.runOnce(T0);

  assert.deepEqual(calls, ['bootstrapTenantRoles:negotiated-thing']);
  assert.equal(result.status, 'completed');
});


test('deployed pump keeps ACTIVE withdrawal pending until exact writer ACK and retries after lease expiry',async(t)=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:T0.getTime()});
  const old=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';
  try{
    const operations=operationCollection(),tenants=tenantCollection();
    seedTenant(tenants,{lifecycleState:'ACTIVE'});seedOperation(operations,{operationType:TENANCY_OPERATION_TYPES.tenantSuspend});
    operations.insert({operationId:'completed-role-repair',tenantId:TENANT_ID,idempotencyKey:roleRepairIdempotencyKey(),operationType:TENANCY_OPERATION_TYPES.tenantRepairRoles,state:TENANCY_OPERATION_STATES.succeeded,actorId:ROLE_REPAIR_ACTOR_ID});
    const desired={authorityEventId:'event-disabled',payloadHash:'a'.repeat(64)},ack={data:{payloadHash:'a'.repeat(64)}};
    let ready=false,calls=0;
    const plans={ensure:async()=>{calls++;if(!ready)throw new Error('ACK pending');return {state:'acknowledged',install:{...desired,fence:{state:'disabled'}},ack};}} as unknown as MeasurementPlanIntentService;
    const raw=fakeModel(tenants),wrapped={...raw,updateOne:(filter:FakeDocument,update:FakeDocument)=>{
      if(filter['measurementPlanControl.desired']){
        assert.deepEqual(filter['measurementPlanControl.desired'],{...desired,fence:{state:'disabled'}});assert.deepEqual(filter['measurementPlanControl.completedAck'],ack);
        const safe={...filter};delete safe['measurementPlanControl.desired'];delete safe['measurementPlanControl.completedAck'];return raw.updateOne(safe,update);
      }
      return raw.updateOne(filter,update);
    }};
    const engine=SteppedEngine.build(operations,tenants,[recordingStep('suspend-access',{enterState:'SUSPENDING'})],undefined,undefined,wrapped,undefined,undefined,plans);
    await engine.pumpOnce();assert.equal((tenants.documents[0] as any).lifecycleState,'ACTIVE');assert.equal(storedOperation(operations).state,TENANCY_OPERATION_STATES.waitingConfiguration);assert.equal(storedOperation(operations).attemptCount,0);assert.equal(calls,1);
    ready=true;t.mock.timers.tick(61_000);
    const restarted=SteppedEngine.build(operations,tenants,[recordingStep('suspend-access',{enterState:'SUSPENDING'})],undefined,undefined,wrapped,undefined,undefined,plans);
    await restarted.pumpOnce();assert.equal((tenants.documents[0] as any).lifecycleState,'SUSPENDING');assert.equal(storedOperation(operations).state,TENANCY_OPERATION_STATES.succeeded);assert.equal(calls,2);
  }finally{if(old===undefined)delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;else process.env.MEASUREMENT_PLAN_FENCE_REQUIRED=old;}
});

test('lifecycle CAS refuses a changed plan even after an exact disabled ACK',async(t)=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:T0.getTime()});
 const old=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';
 try{
  const operations=operationCollection(),tenants=tenantCollection();seedTenant(tenants,{lifecycleState:'ACTIVE'});seedOperation(operations,{operationType:TENANCY_OPERATION_TYPES.tenantSuspend});
  const desired={authorityEventId:'event-disabled',payloadHash:'b'.repeat(64),fence:{state:'disabled'}},ack={data:{payloadHash:'b'.repeat(64)}};
  const plans={ensure:async()=>({state:'acknowledged',install:desired,ack})} as unknown as MeasurementPlanIntentService;
  const raw=fakeModel(tenants),wrapped={...raw,updateOne:(filter:FakeDocument,update:FakeDocument)=>{
   if(filter['measurementPlanControl.desired']){assert.deepEqual(filter['measurementPlanControl.desired'],desired);assert.deepEqual(filter['measurementPlanControl.completedAck'],ack);(tenants.documents[0] as any).entitlementRevision++;return {exec:async()=>({matchedCount:0,modifiedCount:0})};}
   return raw.updateOne(filter,update);
  }};
  const engine=SteppedEngine.build(operations,tenants,[recordingStep('suspend-access',{enterState:'SUSPENDING'})],undefined,undefined,wrapped,undefined,undefined,plans);
  const result=await engine.runOnce(T0);assert.equal(result.status,'waiting');assert.equal((tenants.documents[0] as any).lifecycleState,'ACTIVE');assert.equal(storedOperation(operations).state,TENANCY_OPERATION_STATES.waitingConfiguration);
 }finally{if(old===undefined)delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;else process.env.MEASUREMENT_PLAN_FENCE_REQUIRED=old;}
});

test('AI withdrawal operation commits hold before disabled ACK and keeps lifecycle ACTIVE',async()=>{
 const old=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';
 try{
  const operations=operationCollection(),tenants=tenantCollection();seedTenant(tenants,{lifecycleState:'ACTIVE'});seedOperation(operations,{operationType:TENANCY_OPERATION_TYPES.tenantMeasurementPlanWithdraw});
  const events:string[]=[];const plans={setHold:async()=>{events.push('hold');},ensure:async()=>{events.push('disabled-ack');return {state:'acknowledged',install:{fence:{state:'disabled'}},ack:{}};}} as unknown as MeasurementPlanIntentService;
  const engine=SteppedEngine.build(operations,tenants,[recordingStep('withdraw-measurement-plan')],undefined,undefined,undefined,undefined,undefined,plans);
  const result=await engine.runOnce(T0);assert.equal(result.status,'completed');assert.deepEqual(events,['hold','disabled-ack']);assert.equal((tenants.documents[0] as any).lifecycleState,'ACTIVE');
 }finally{if(old===undefined)delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;else process.env.MEASUREMENT_PLAN_FENCE_REQUIRED=old;}
});
