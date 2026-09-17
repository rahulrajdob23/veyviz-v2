import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import type { TenantCatalogStateEntity } from '../models/tenant-catalog-state.model';
import type { TenantComponentStatusEntity } from '../models/tenant-component-status.model';
import type { TenantOperationEntity } from '../models/tenant-operation.model';
import type { TenantEntity } from '../models/tenant.model';
import {
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_ERROR_CODES,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  TENANT_CREATE_STEPS,
  TenantOperationEngine,
  WITHHELD_EVIDENCE,
  type TenancyOperationStep,
} from '../tenant-operation.engine';
import {
  FakeCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeDocument,
} from '../testing/fake-mongo';
import { COMPONENT_STATUS_STATES, TenantCatalogService } from './tenant-catalog.service';

const T0 = new Date('2026-08-11T10:00:00.000Z');
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const SIBLING_ID = '22222222-2222-4222-8222-222222222222';

const PROJECT_CATALOG_STEP = TENANT_CREATE_STEPS.find(
  (step) => step.name === 'project-catalog',
) as TenancyOperationStep;

/**
 * The real engine over the real `project-catalog` step, and nothing else.
 *
 * Only `stepsFor` is overridden — the claim, the lease, the guarded writes, the lifecycle
 * transitions and the failure disposition are all the production path. A one-step table rather
 * than the full eight because the seven other steps have their own tests and two of them are still
 * stubs that would fail before this one ran.
 */
class CatalogStepEngine extends TenantOperationEngine {
  protected stepsFor(): readonly TenancyOperationStep[] {
    return [PROJECT_CATALOG_STEP];
  }
}

function seedTenant(collection: FakeCollection, overrides: FakeDocument = {}) {
  return collection.insert({
    id: TENANT_ID,
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    // Seeded already IN the step's enterState, so the lifecycle transition is a no-op and these
    // tests turn on the step body rather than on the state machine.
    lifecycleState: 'PROVISIONING',
    planId: 'premium-shared',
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

function harness(
  options: {
    required?: readonly string[];
    wireCatalog?: boolean;
    /**
     * Drive the REGISTERED step table for the operation's own type — no `stepsFor` override at all,
     * so the steps are whatever `STEP_TABLES` really hands a caller. Used by the republish tests
     * below, where the point is precisely that the mechanism is reachable.
     */
    registeredSteps?: boolean;
  } = {},
) {
  const tenants = tenantCollection();
  const operations = operationCollection();
  const state = new FakeCollection([['key']], { schemaVersion: 1 });
  const status = new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 });
  const tenantModel = fakeModel(tenants);

  const catalog = new TenantCatalogService(
    fakeModel(state) as unknown as Model<TenantCatalogStateEntity>,
    fakeModel(status) as unknown as Model<TenantComponentStatusEntity>,
    tenantModel as unknown as Model<TenantEntity>,
    options.required,
  );
  const engineArgs = [
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    tenantModel as unknown as Model<TenantEntity>,
    undefined,
    options.wireCatalog === false ? undefined : catalog,
  ] as const;
  const build = () =>
    options.registeredSteps
      ? new TenantOperationEngine(...engineArgs)
      : new CatalogStepEngine(...engineArgs);
  // `newEngine` is a RESTART: a second instance over the same collections and the same catalog
  // service, holding none of the first one's process-local state. It is the only way to test a
  // mechanism whose whole residual is that it lives in a field.
  const engine = build();
  return { engine, newEngine: build, catalog, tenants, operations, state, status };
}

function stepResult(operations: FakeCollection) {
  const results = operations.documents[0].stepResults as FakeDocument[];
  return results.find((entry) => entry.step === 'project-catalog') as FakeDocument;
}

// T14. The default (empty) required set. The catalog IS published — built, schema-validated,
// stored and stamped — and nothing confirmed it, which is a different fact from convergence and is
// recorded as one.
//
// MUTATION PROOF: return `catalogPublishedObserved` on the empty-required branch and this goes red
// at Expected: 'catalog_published_unobserved' / Received: 'catalog_published_observed'.
test('project-catalog publishes, stamps the desired revision, and reports it UNOBSERVED', async () => {
  const { engine, tenants, operations, state } = harness();
  seedTenant(tenants);
  seedOperation(operations);

  assert.deepEqual(await engine.runOnce(T0), {
    status: 'completed',
    operationId: 'op-1',
  });

  const result = stepResult(operations);
  assert.equal(result.state, TENANCY_STEP_STATES.succeeded);
  assert.equal(result.detailSafe, TENANCY_DETAIL_CODES.catalogPublishedUnobserved);
  assert.equal(state.documents.length, 1);
  assert.equal(state.documents[0].revision, 1);
  assert.equal(tenants.documents[0].desiredConfigurationRevision, 1);
  // NOT advanced. min() over an empty required set is not convergence, and rendering a vacuous
  // truth as converged is the empty-result-as-success this service's rules forbid.
  assert.equal(tenants.documents[0].observedConfigurationRevision, 0);
});

// Round-4 verdict MEDIUM 2. The operator console renders `observed < desired` as "configuration
// behind", so every tenant this saga creates shows a lag no operator action can clear — the one
// defect in this lane a person actually sees.
//
// The fix is a rendering change, made under this lane's same-commit ruling and carried by contract
// request l1-14. What this lane owes is that the wire says something UNAMBIGUOUS for that rendering
// to read, and this is it — CORRECTED IN ROUND 5, because round 4 stated it too strongly:
//
//   observedConfigurationRevision === 0  <=>  no acknowledgement has ever been folded into this
//                                             tenant's aggregate.
//
// NOT "nothing has ever acknowledged this tenant" — that is false, and the test below this one is
// the executable counterexample. This test pins the boundary that makes the corrected form true:
// the lowest value the writer can ever stamp is 1, so 0 can only mean the writer never ran. If a
// later round ever stamps 0 through it, the console's three states silently collapse into two.
//
// The other side of the biconditional is already proved by T9 below, which stamps exactly 1 on the
// acknowledged path, and by the report handler's own `observedRevision < 1` refusal — so only the
// UNOBSERVED side needs a test of its own, and duplicating T9 here would buy nothing.
//
// MUTATION PROOF: stamp `revision` instead of leaving it alone on the empty-required branch -> red
// at 'a revision nobody observed must not be recorded as observed' Expected: 0 / Received: 1.
test('an unobserved tenant keeps observedConfigurationRevision at 0, and 0 is the marker', async () => {
  const { engine, tenants, operations } = harness();
  seedTenant(tenants);
  seedOperation(operations);
  await engine.runOnce(T0);

  const tenant = tenants.documents[0];
  assert.equal(
    tenant.observedConfigurationRevision,
    0,
    'a revision nobody observed must not be recorded as observed',
  );
  assert.ok(
    (tenant.desiredConfigurationRevision as number) > 0,
    'the tenant does have a configuration target — it is the observation that is absent',
  );
});

// ROUND-5 verdict MEDIUM 1, AND IT IS THE COUNTEREXAMPLE THAT DISPROVED ROUND 4'S HEADLINE.
//
// Round 4 claimed `observed === 0` <=> "nothing has ever acknowledged this tenant" and handed L3 a
// rule built on it. Reproduced before anything was changed, and it FAILED:
//
//   ✖ REPRO round-5 MEDIUM 1
//     AssertionError: observed 0 must mean nothing has ever acknowledged this tenant
//     1 !== 0   (actual 1 stored acknowledgement, expected 0)
//
// The four guarantees round 4 cited prove only that a STAMP is >= 1. They say nothing about an
// acknowledgement that is never stamped, and there are two reachable ways to get one: the report
// lands after the retry budget is spent (below), or a component becomes required after the tenant
// is already ACTIVE, which nothing republishes for (see the `activate` step's note). In both, an
// APPLIED row sits in the store while the aggregate reads 0 forever.
//
// So a label of "not monitored" on that tenant would be a NEW wrong answer, not a fix of the old
// one: it would tell an operator nothing is watching a tenant that a component is watching and has
// answered for. The sound reading of the field is narrower and is what l1-14 now asks for:
//
//   observedConfigurationRevision === 0  <=>  NO ACKNOWLEDGEMENT HAS EVER BEEN FOLDED INTO THIS
//                                             TENANT'S AGGREGATE.
//
// which is true because the field defaults to 0 and its ONLY writer stamps `Math.min(...applied)`
// with every applied revision >= 1. It is a statement about the TENANT AGGREGATE, not about the
// world, and the label has to say so. Not "about the record": a stored APPLIED row is a record
// too, and this very test is the proof that one can sit in the store while the aggregate reads 0.
//
// WHAT FAILS AND FOR WHOM if this regresses: an operator reads "nothing is checking this tenant"
// on a tenant whose reports component acknowledged revision 1 and whose provisioning then died —
// and stops looking. The false-lag defect at least pointed at something.
//
// MUTATION PROOF: make `recordComponentStatus` also stamp the aggregate (which would make round
// 4's biconditional true) and this goes red at
//   'a stored acknowledgement can coexist with observed 0 — that is the whole finding'
//   Expected: 0 / Received: 1.
test('an acknowledgement stored after the budget is spent never reaches the aggregate', async () => {
  const { engine, catalog, tenants, operations, status } = harness({ required: ['reports'] });
  seedTenant(tenants);
  seedOperation(operations);

  // Spend the whole retry budget with nothing acknowledged: the operation fails terminally.
  await engine.runOnce(T0);
  for (let attempt = 1; attempt < 8; attempt += 1) {
    await engine.runOnce(new Date(T0.getTime() + attempt * 120_000));
  }
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);

  // The component answers AFTER the budget is spent. Nothing will ever read it: the step that
  // folds acknowledgements into the aggregate only runs while the operation is live.
  const outcome = await catalog.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 1,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T0,
  });

  assert.equal(outcome, 'stored', 'the acknowledgement is accepted and persisted');
  assert.equal(status.documents.length, 1);
  assert.equal(
    tenants.documents[0].observedConfigurationRevision,
    0,
    'a stored acknowledgement can coexist with observed 0 — that is the whole finding',
  );
});

// T15. THE EVIDENCE-GRAMMAR TRAP. `safeEvidenceRefs` is all-or-nothing: one unrecognised ref
// replaces the ENTIRE array with `evidence_withheld_unsafe`. So without the `catalog:` alternative
// in TENANCY_EVIDENCE_REF_PATTERN, this step's only proof of what it published is erased — quietly,
// on a green test run.
//
// MUTATION PROOF: remove the `|catalog:[a-z0-9][a-z0-9._-]{0,96}` alternative and this goes red at
//   'the catalog evidence must survive the grammar'
//   Expected: ['realm:acme-corp','catalog:revision-1',...] / Received: ['evidence_withheld_unsafe']
test('catalog evidence refs survive safeEvidenceRefs and reach the persisted step result', async () => {
  const { engine, tenants, operations } = harness();
  seedTenant(tenants);
  seedOperation(operations);
  await engine.runOnce(T0);

  const evidenceRefs = stepResult(operations).evidenceRefs as string[];
  assert.equal(
    evidenceRefs.includes(WITHHELD_EVIDENCE),
    false,
    'the catalog evidence must survive the grammar',
  );
  assert.deepEqual(evidenceRefs, [
    'realm:acme-corp',
    'catalog:revision-1',
    // Both defaults are declared on the timeline rather than left for an operator to discover.
    'catalog:entitlements-unavailable',
    'catalog:report-identity-absent',
  ]);
});

// T16. A global counter stamped across the collection would be an unscoped write, and an unscoped
// change to what the operator console shows: another tenant's configuration did not change because
// a stranger was created.
//
// MUTATION PROOF: drop the `{ id: tenantId }` filter from `stampConfigurationRevision`, leaving
// `updateOne({ [field]: { $lt: revision } })`, and this goes red at
//   "a sibling tenant must not be stamped by a stranger's create"
//   Expected: 0 / Received: 1
// Corrected in round 3 and re-measured: the SIBLING assertion is the one that fires, because it is
// written first and the unfiltered write lands on the stranger seeded first (see the paragraph
// below, which is why the seeding order is what it is). The subject assertion below it never runs.
//
// THE SIBLING IS SEEDED FIRST, AND THAT IS LOAD-BEARING. `fake-mongo`'s `updateOneSync` writes
// `findSync(filter)[0]` — the FIRST match — so with the subject seeded first an unfiltered
// `updateOne({})` lands on the subject anyway and this test passes for entirely the wrong reason.
// Measured, not reasoned about: with the original ordering the mutation above was NOT caught.
// Seeding the stranger first makes the unfiltered write land on the stranger, which is the whole
// behaviour being asserted.
test('the desired revision is stamped on THIS tenant and on no other', async () => {
  const { engine, tenants, operations } = harness();
  seedTenant(tenants, { id: SIBLING_ID, slug: 'zenith-ltd', displayName: 'Zenith Ltd' });
  seedTenant(tenants);
  seedOperation(operations);
  await engine.runOnce(T0);

  const sibling = tenants.documents.find((row) => row.id === SIBLING_ID) as FakeDocument;
  assert.equal(
    sibling.desiredConfigurationRevision,
    0,
    "a sibling tenant must not be stamped by a stranger's create",
  );
  const subject = tenants.documents.find((row) => row.id === TENANT_ID) as FakeDocument;
  assert.equal(
    subject.desiredConfigurationRevision,
    1,
    'the tenant this operation is provisioning must be the one stamped',
  );
});

// THE STALLED-WORKER FENCE, round 2 finding F3. `withRenewedLease` races the body against the
// heartbeat and does NOT cancel the loser, so an abandoned step body keeps executing to its last
// line — including this write. The interleaving: W0 publishes revision N and stalls inside the
// step; its lease expires; W1 takes over, another create has changed the content, W1 publishes N+1
// and stamps N+1; W0's continuation then reaches the stamp holding N. An unconditional `$set`
// means the LAST write wins, so the tenant is left with a `desiredConfigurationRevision`
// permanently BELOW the catalog revision its own create published, with nothing detecting it.
//
// Driven at the seam the engine hands the step, because the interleaving needs the two writes in
// an order no single `runOnce` produces. `stampConfigurationRevision` is the production method;
// only its `tenantId` binding is supplied here, exactly as `drive` supplies it.
//
// MUTATION PROOF: drop `[field]: { $lt: revision }` from the filter in
// `stampConfigurationRevision`, leaving `{ id: tenantId }`, and this goes red at
//   'a stalled worker must not walk the desired revision backwards'
//   Expected: 2 / Received: 1
test('a delayed stamp cannot lower a revision a successor already wrote', async () => {
  const { engine, tenants } = harness();
  seedTenant(tenants);
  const stamp = (revision: number) =>
    (
      engine as unknown as {
        stampConfigurationRevision: (
          id: string,
          field: 'desiredConfigurationRevision',
          revision: number,
        ) => Promise<void>;
      }
    ).stampConfigurationRevision(TENANT_ID, 'desiredConfigurationRevision', revision);

  await stamp(1); // W0's publish, before it stalled.
  await stamp(2); // W1 takes over and publishes the newer catalog.
  await stamp(1); // W0's abandoned body finally reaches its write.

  assert.equal(
    tenants.documents[0].desiredConfigurationRevision,
    2,
    'a stalled worker must not walk the desired revision backwards',
  );
});

// T17. An unwired publisher must FAIL the step, terminally, and never skip it. A step that could
// not publish and reported success is a tenant recorded as configured over a catalog that does not
// mention it.
//
// MUTATION PROOF: make `requireCatalog` retryable and this goes red at
//   Expected: 'FAILED' / Received: 'PENDING'
// Make it return an empty outcome instead of throwing and the step records SUCCEEDED -> red.
test('an unwired catalog publisher fails the step terminally and lands the tenant PROVISIONING_FAILED', async () => {
  const { engine, tenants, operations } = harness({ wireCatalog: false });
  seedTenant(tenants);
  seedOperation(operations);

  const outcome = await engine.runOnce(T0);
  assert.deepEqual(outcome, {
    status: 'failed',
    operationId: 'op-1',
    step: 'project-catalog',
    failureCode: TENANCY_OPERATION_ERROR_CODES.catalogPublisherUnavailable,
    retryable: false,
  });
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);
  assert.equal(
    operations.documents[0].failureDetailSafe,
    TENANCY_DETAIL_CODES.catalogPublisherNotWired,
  );
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
});

// T9. THE ANTI-DECOY PROOF. `CATALOG_REQUIRED_COMPONENTS` is empty in production, and an empty
// list that changed nothing would be a decoy: the step would read the same whether the mechanism
// worked or not. Constructed with `['reports']`, the SAME step body must behave differently.
//
// MUTATION PROOF: delete the `acksFor` read and always return `unobserved`, and both halves go red
// — the un-acknowledged run reports success, and the acknowledged run reports the wrong code and
// never advances observedConfigurationRevision.
test('with a required component, project-catalog WAITS until it is acknowledged, then converges', async () => {
  const waiting = harness({ required: ['reports'] });
  seedTenant(waiting.tenants);
  seedOperation(waiting.operations);

  const first = await waiting.engine.runOnce(T0);
  assert.equal(first.status, 'failed');
  assert.ok(first.status === 'failed');
  assert.equal(first.failureCode, TENANCY_OPERATION_ERROR_CODES.catalogAcksIncomplete);
  assert.equal(first.retryable, true, 'a component that has not answered yet is worth waiting for');
  assert.equal(
    waiting.operations.documents[0].failureDetailSafe,
    TENANCY_DETAIL_CODES.catalogAcksIncomplete,
  );
  // The publish itself DID happen and the desired revision IS stamped: the step is waiting on an
  // acknowledgement, not on the publish.
  //
  // AND THIS LINE IS ALSO THE GUARD ON THE FAILURE-PATH REPUBLISH. `abandonAttempt` publishes the
  // state it writes only when the failure is terminal; making it unconditional turns this red at
  // 2 !== 1, because a retryable failure would move the tenant to `PROVISIONING_FAILED`, publish
  // that, and leave the component acknowledging a revision the catalog has already left behind.
  assert.equal(waiting.state.documents[0].revision, 1);
  assert.equal(waiting.tenants.documents[0].desiredConfigurationRevision, 1);
  assert.equal(waiting.tenants.documents[0].observedConfigurationRevision, 0);

  await waiting.catalog.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 1,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T0,
  });

  // Same engine, same step, same required list — only the acknowledgement changed.
  const second = await waiting.engine.runOnce(new Date(T0.getTime() + 120_000));
  assert.deepEqual(second, { status: 'completed', operationId: 'op-1' });
  assert.equal(
    stepResult(waiting.operations).detailSafe,
    TENANCY_DETAIL_CODES.catalogPublishedObserved,
  );
  assert.equal(waiting.tenants.documents[0].observedConfigurationRevision, 1);
  // The republish on the second drive was content-idempotent, so the revision the component
  // acknowledged is still the current one. Without that, the acknowledgement would be chasing a
  // revision that moved on every retry and this step could never exit.
  assert.equal(waiting.state.documents[0].revision, 1);
});

// F10. `Math.min` over the applied revisions, and the previous suite could not tell it from
// `Math.max`: the only test that reached the line used ONE required component, where min and max
// are the same number. With two, a component that has run ahead must not make the tenant read as
// converged while another is still behind — `observedConfigurationRevision` is what the operator
// console compares against `desired`, so max would render a lagging tenant as caught up.
//
// MUTATION PROOF: change `Math.min` to `Math.max` at the observed-revision line in
// `tenant-operation.engine.ts` and this goes red at
//   'the tenant has converged only as far as its FURTHEST BEHIND required component'
//   Expected: 1 / Received: 2
test('convergence is the MINIMUM across the required set, not the furthest-ahead component', async () => {
  const { engine, catalog, tenants, operations } = harness({ required: ['reports', 'analytics'] });
  seedTenant(tenants);
  seedOperation(operations);
  await engine.runOnce(T0);

  // Both acknowledge the published revision 1, so the step is owed nothing more — but `reports`
  // has already applied a later one.
  await catalog.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 2,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T0,
  });
  await catalog.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'analytics',
    observedRevision: 1,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T0,
  });

  assert.deepEqual(await engine.runOnce(new Date(T0.getTime() + 120_000)), {
    status: 'completed',
    operationId: 'op-1',
  });
  assert.equal(
    tenants.documents[0].observedConfigurationRevision,
    1,
    'the tenant has converged only as far as its FURTHEST BEHIND required component',
  );
});

// A required component that ANSWERED and refused is terminal, for the same reason
// `upstreamRejected` is: it will refuse identically on every retry.
//
// MUTATION PROOF: make the failed branch retryable and this goes red at
//   Expected: false / Received: true
test('a required component reporting FAILED fails the step terminally, not retryably', async () => {
  const { engine, catalog, tenants, operations } = harness({ required: ['reports'] });
  seedTenant(tenants);
  seedOperation(operations);
  await engine.runOnce(T0);

  await catalog.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 1,
    state: COMPONENT_STATUS_STATES.failed,
    reportedAt: T0,
  });

  const outcome = await engine.runOnce(new Date(T0.getTime() + 120_000));
  assert.equal(outcome.status, 'failed');
  assert.ok(outcome.status === 'failed');
  assert.equal(outcome.failureCode, TENANCY_OPERATION_ERROR_CODES.catalogComponentFailed);
  assert.equal(outcome.retryable, false);
  assert.equal(
    operations.documents[0].failureDetailSafe,
    TENANCY_DETAIL_CODES.catalogComponentReportedFailure,
  );
});

// T18. A component that never acknowledges fails the operation LOUDLY, after the engine's own
// backoff has done the waiting. There is no in-step timer and no silent-pass branch, and the
// REASON survives onto the terminal record even though the code becomes `attemptsExhausted`.
//
// MUTATION PROOF: make `catalogAcksIncomplete` non-retryable and this goes red — the operation
// fails on attempt 1, `attemptCount` is 1 rather than 8, and the whole wait is lost.
test('a required component that never acknowledges exhausts the budget, keeping its reason', async () => {
  const { engine, tenants, operations } = harness({ required: ['reports'] });
  seedTenant(tenants);
  seedOperation(operations);

  let last = await engine.runOnce(T0);
  for (let attempt = 1; attempt < 8; attempt += 1) {
    last = await engine.runOnce(new Date(T0.getTime() + attempt * 120_000));
  }

  assert.equal(last.status, 'failed');
  assert.ok(last.status === 'failed');
  assert.equal(last.retryable, false, 'the budget is spent');
  assert.equal(operations.documents[0].attemptCount, 8);
  assert.equal(
    operations.documents[0].failureCode,
    TENANCY_OPERATION_ERROR_CODES.attemptsExhausted,
  );
  assert.equal(
    operations.documents[0].failureDetailSafe,
    TENANCY_DETAIL_CODES.catalogAcksIncomplete,
    'the reason must survive onto the terminal record',
  );
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
});

// The step is a converge: driving it twice must not mint a second revision or a second stamp.
test('re-driving project-catalog republishes idempotently and re-stamps the same revision', async () => {
  const { engine, tenants, operations, state } = harness();
  seedTenant(tenants);
  seedOperation(operations);
  await engine.runOnce(T0);

  // Force a re-run of an already-succeeded step by clearing the recorded result, which is what a
  // worker that died between the step and its progress write leaves behind.
  operations.documents[0].stepResults = [];
  operations.documents[0].state = TENANCY_OPERATION_STATES.pending;
  operations.documents[0].nextAttemptAt = T0;

  await engine.runOnce(new Date(T0.getTime() + 120_000));
  assert.equal(state.documents.length, 1);
  assert.equal(state.documents[0].revision, 1, 'a converge does not mint a revision');
  assert.equal(tenants.documents[0].desiredConfigurationRevision, 1);
});

/* ---------------------------------------------------------------------------------------------
 * THE CATALOG IS REPUBLISHED ON EVERY LIFECYCLE MOVE, NOT ONLY BY `project-catalog`.
 *
 * `project-catalog` used to be the only thing in the whole service that ever called `publish`, and
 * that was invisible while nothing read the catalog. `services/reports` reads it now, so a
 * lifecycle state that never reaches the catalog is a lifecycle state that never happens.
 *
 * THESE TESTS DRIVE THE REGISTERED `tenant.create` TABLE AND OVERRIDE NOTHING, AND THAT IS THE
 * POINT OF THEM. They used to declare a `decommission` step of their own with `enterState:
 * 'DELETED'` and subclass the engine to serve it — which proved the republish fires for a step no
 * caller can reach, on a state nothing on this build produces. `STEP_TABLES` holds exactly one
 * operation type, so the reachable lifecycle moves are `tenant.create`'s own, and those are what is
 * exercised here: the transition into a step's `enterState` on the way in, and the transition to a
 * step's `failState` on the way out.
 * --------------------------------------------------------------------------------------------- */

function publishedContent(state: FakeCollection) {
  return state.documents[0].content as {
    reportCatalog: Record<string, unknown>;
    lifecycle: Record<string, string>;
    discovery: { tenants: { realm: string }[] };
    allowlists: { keycloakAllowedTenants: string[] };
  };
}

// A real create, from `DRAFT`, on the real table: `validate-intent` enters `VALIDATING` and
// `await-approval` enters `PENDING_APPROVAL` and parks on the operator. Two reachable transitions,
// no fabricated step, and the published catalog has to have followed both.
//
// MUTATION PROOF: delete the `await this.republishCatalog()` call from `drive`'s `step.enterState`
// block and this goes red — the published catalog stays at revision 1 saying `DRAFT` while the
// aggregate says `PENDING_APPROVAL`.
test('the registered tenant.create table republishes the catalog on the lifecycle moves it makes', async () => {
  const { engine, catalog, tenants, operations, state } = harness({ registeredSteps: true });
  seedTenant(tenants, { lifecycleState: 'DRAFT' });
  seedOperation(operations, { operationType: TENANCY_OPERATION_TYPES.tenantCreate });

  // The catalog as the cell published it before this operation ran.
  assert.deepEqual(await catalog.publish(T0), { ok: true, revision: 1 });
  assert.equal(publishedContent(state).lifecycle['acme-corp'], 'DRAFT');

  const outcome = await engine.runOnce(T0);
  assert.equal(
    outcome.status,
    'waiting',
    'the create parks on the operator, which is the real path',
  );

  assert.equal(tenants.documents[0].lifecycleState, 'PENDING_APPROVAL');
  assert.equal(
    publishedContent(state).lifecycle['acme-corp'],
    'PENDING_APPROVAL',
    'a lifecycle state a consumer cannot see is a lifecycle state that never happened',
  );
  assert.ok(
    (state.documents[0].revision as number) > 1,
    'the moves minted a revision rather than waiting for an unrelated create',
  );
});

// THE FAILURE TRANSITION IS A LIFECYCLE MOVE TOO, AND IT IS THE ONE THAT ACTUALLY HAPPENS TODAY.
// `abandonAttempt` moves the tenant to the step's `failState` and used to publish nothing, on the
// argument that `PROVISIONING_FAILED` moves nothing a consumer SERVES. It moves `lifecycle`, which
// is the surface pack 06 WI-1 has the gateway enforce on — and unlike the deletion chain, every
// failure of `tenant.create` reaches it.
//
// MUTATION PROOF: delete the `republishCatalog` call from `abandonAttempt` and this goes red — the
// published catalog still says `VALIDATING` over an aggregate that says `PROVISIONING_FAILED`.
test('a failed create republishes the failure state it just wrote', async () => {
  const { engine, catalog, tenants, operations, state } = harness({ registeredSteps: true });
  // A plan id that is not a token: `validate-intent` refuses it terminally, which is the ordinary
  // reachable failure of the only registered operation type. The slug and display name stay valid,
  // so the projection itself is still coherent and the refusal under test is the one intended.
  seedTenant(tenants, { lifecycleState: 'DRAFT', planId: 'Premium Shared' });
  seedOperation(operations);
  await catalog.publish(T0);

  const outcome = await engine.runOnce(T0);
  assert.equal(outcome.status, 'failed');

  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
  assert.equal(publishedContent(state).lifecycle['acme-corp'], 'PROVISIONING_FAILED');
});

// The republish on the failure path SWALLOWS its own error, unlike `drive`'s. This is the path that
// records a failure, so a publish error escaping it would replace the operation's real failure with
// a catalog one and lose the reason the operation failed at all.
//
// MUTATION PROOF: remove the try/catch around `abandonAttempt`'s republish and this goes red —
// `runOnce` rejects with MongoNetworkError instead of returning the invalid-intent failure.
test('a publish that fails while recording a failure does not replace the failure it was recording', async () => {
  const { engine, catalog, tenants, operations } = harness({ registeredSteps: true });
  seedTenant(tenants, { lifecycleState: 'DRAFT', planId: 'Premium Shared' });
  seedOperation(operations);
  await catalog.publish(T0);

  // The first republish is `drive`'s, on the way into `VALIDATING`; the second is the one
  // `abandonAttempt` makes after writing `PROVISIONING_FAILED`, and it is the one broken here.
  const publish = catalog.publish.bind(catalog);
  let call = 0;
  catalog.publish = async (now: Date) => {
    call += 1;
    if (call === 2) throw new Error('MongoNetworkError');
    return publish(now);
  };

  const outcome = await engine.runOnce(T0);

  assert.equal(outcome.status, 'failed');
  assert.ok(outcome.status === 'failed');
  assert.equal(outcome.failureCode, TENANCY_OPERATION_ERROR_CODES.invalidIntent);
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
});

// ROUND-5 VERDICT MEDIUM 5: SWALLOWED IS NOT THE SAME AS FORGOTTEN, AND IT USED TO BE.
//
// The test above proves the failure survives the publish error. What it did not prove — because it
// was not true — is that the CATALOG ever catches up. A terminally failed operation is never
// selected by `claim`, and `drive`'s `enterState` republish is the only other publisher, so the
// published catalog went on describing a dead half-built tenant as `VALIDATING` until some
// unrelated tenant happened to be created. On a cell that creates one customer, that is never.
//
// The next poller tick finishes it. `publish` is content-idempotent, so a retry that turns out to be
// unnecessary reads the aggregate and writes nothing.
//
// MUTATION PROOF: delete the `retryPendingCatalogPublish` call from `runOnce`, or stop setting the
// flag in `abandonAttempt`'s catch, and the last assertion goes red — the catalog is still
// `VALIDATING` over an aggregate that has said `PROVISIONING_FAILED` since the previous tick.
test('a swallowed publish failure is finished on the next tick, not left to an unrelated create', async () => {
  const { engine, catalog, tenants, operations, state } = harness({ registeredSteps: true });
  seedTenant(tenants, { lifecycleState: 'DRAFT', planId: 'Premium Shared' });
  seedOperation(operations);
  await catalog.publish(T0);

  const publish = catalog.publish.bind(catalog);
  let call = 0;
  catalog.publish = async (now: Date) => {
    call += 1;
    if (call === 2) throw new Error('MongoNetworkError');
    return publish(now);
  };

  assert.equal((await engine.runOnce(T0)).status, 'failed');
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
  assert.equal(
    publishedContent(state).lifecycle['acme-corp'],
    'VALIDATING',
    'the swallowed error is the state under test — without it there is nothing to converge',
  );

  // The next tick. There is nothing left to claim, so this is the publish arriving on its own.
  assert.deepEqual(await engine.runOnce(T0), { status: 'idle' });

  assert.equal(publishedContent(state).lifecycle['acme-corp'], 'PROVISIONING_FAILED');
});

// AND THE RESIDUAL IS WIDER THAN "THE NEXT TICK", WHICH IS WHY IT IS TESTED RATHER THAN ASSERTED.
//
// `l1-18.md` used to call this window 250 ms to 5 s — one poller tick. It is not. A retryable
// failure RETAINS the pending flag (`retryPendingCatalogPublish`'s final branch warns and returns
// without clearing it), so the flag survives tick after tick and the exposure runs from the first
// failed publish until one eventually succeeds. A tenancy database that is unreachable for ten
// minutes is a ten-minute window, not a five-second one, and the test above could not see that
// because it made exactly one publish fail and then guaranteed the retry.
//
// The cost is what this asserts: the intent lives in a field, so a pod that dies anywhere in that
// run forgets it. A fresh instance has no flag, the operation is terminally failed and is never
// claimed again, and `drive`'s `enterState` republish is the only other publisher — so the catalog
// keeps describing a dead half-built tenant as `VALIDATING` with a perfectly healthy database.
//
// MUTATION PROOF: carry the flag on the constructor's arguments (or clear it and republish from the
// engine's own boot) and the last assertion goes red — the restarted instance catches the catalog
// up. Clear the flag on a retryable failure instead of retaining it and the middle assertion goes
// red at the first tick, because the retry stops happening at all.
test('a restart after repeated catalog republish failures loses the pending intent', async () => {
  const { engine, newEngine, catalog, tenants, operations, state } = harness({
    registeredSteps: true,
  });
  seedTenant(tenants, { lifecycleState: 'DRAFT', planId: 'Premium Shared' });
  seedOperation(operations);
  await catalog.publish(T0);

  // The first publish is `drive`'s, on the way into `VALIDATING`. Everything after it fails
  // retryably — a tenancy database that is down stays down.
  const publish = catalog.publish.bind(catalog);
  let call = 0;
  catalog.publish = async (now: Date) => {
    call += 1;
    if (call === 1) return publish(now);
    throw new Error('MongoNetworkError');
  };

  assert.equal((await engine.runOnce(T0)).status, 'failed');
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);

  // Tick after tick after tick. Every one retries, every one fails, and every one keeps the flag.
  const before = call;
  for (let tick = 0; tick < 5; tick += 1) {
    assert.deepEqual(await engine.runOnce(T0), { status: 'idle' });
  }
  assert.equal(call, before + 5, 'the retry is still running, so this is one long window');
  assert.equal(publishedContent(state).lifecycle['acme-corp'], 'VALIDATING');

  // The pod dies somewhere in that run and comes back — with the database healthy again, so the
  // publish that has been failing would now succeed if anything still asked for it.
  catalog.publish = publish;
  const restarted = newEngine();
  assert.deepEqual(await restarted.runOnce(T0), { status: 'idle' });
  assert.deepEqual(await restarted.runOnce(T0), { status: 'idle' });

  assert.equal(
    publishedContent(state).lifecycle['acme-corp'],
    'VALIDATING',
    'the intent lived only in the dead process, so the catalog stays stale for ever',
  );
});

// AND IT GIVES UP ON THE ONE FAILURE NO RETRY CAN FIX. `catalog_projection_invalid` is one
// incoherent aggregate; it already fails every tenant create terminally at `project-catalog` and
// logs the offending fields there, so retrying it on every poller tick would add log volume and
// nothing else.
//
// MUTATION PROOF: retry unconditionally (drop the `!error.retryable` branch) and this goes red on
// the call count — the pending flag survives and each tick publishes again for ever.
test('a publish that no retry can fix is given up rather than retried on every tick', async () => {
  const { engine, catalog, tenants, operations } = harness({ registeredSteps: true });
  seedTenant(tenants, { lifecycleState: 'DRAFT', planId: 'Premium Shared' });
  seedOperation(operations);
  await catalog.publish(T0);

  const publish = catalog.publish.bind(catalog);
  let call = 0;
  catalog.publish = async (now: Date) => {
    call += 1;
    if (call === 1) return publish(now);
    if (call === 2) throw new Error('MongoNetworkError');
    return { ok: false, reason: 'invalid', issues: ['lifecycle: incoherent'] } as const;
  };

  assert.equal((await engine.runOnce(T0)).status, 'failed');
  await engine.runOnce(T0);
  const afterGivingUp = call;
  await engine.runOnce(T0);
  await engine.runOnce(T0);

  assert.equal(
    call,
    afterGivingUp,
    'an incoherent aggregate must not be republished on every tick',
  );
});

// The republish is OUTSIDE the compare-and-set on purpose. `drive` re-reads the tenant on every
// attempt, so a re-driven step finds the state already correct and performs no transition — a
// republish that lived inside `enterLifecycleState` would run exactly once and, if that once
// failed, never again.
//
// `await-approval` is the step that shows it, because it declares NO `failState`: the transition
// into `PENDING_APPROVAL` commits, the republish fails, and `abandonAttempt` has no lifecycle write
// of its own to catch the catalog up with. Only the next drive of the same step can.
//
// MUTATION PROOF: move the republish inside `enterLifecycleState`'s matched branch and this goes
// red — the second drive makes no transition, so it publishes nothing and the catalog never learns
// the tenant is waiting on an operator.
test('a republish missed on one attempt is made good by the next drive of the same step', async () => {
  const { engine, catalog, tenants, operations, state } = harness({ registeredSteps: true });
  seedTenant(tenants, { lifecycleState: 'DRAFT' });
  seedOperation(operations);
  await catalog.publish(T0);

  // The transition lands and the republish does not, which is the crash-between-two-writes case.
  const publish = catalog.publish.bind(catalog);
  let call = 0;
  catalog.publish = async (now: Date) => {
    call += 1;
    if (call === 2) throw new Error('MongoNetworkError');
    return publish(now);
  };

  const first = await engine.runOnce(T0);
  assert.equal(first.status, 'failed');
  assert.equal(tenants.documents[0].lifecycleState, 'PENDING_APPROVAL', 'the transition committed');
  assert.equal(
    publishedContent(state).lifecycle['acme-corp'],
    'VALIDATING',
    'and the catalog has not caught up yet',
  );

  operations.documents[0].state = TENANCY_OPERATION_STATES.pending;
  operations.documents[0].nextAttemptAt = T0;
  assert.equal(
    (await engine.runOnce(new Date(T0.getTime() + 120_000))).status,
    'waiting',
    'the re-drive reaches the park it was always going to reach',
  );

  assert.equal(publishedContent(state).lifecycle['acme-corp'], 'PENDING_APPROVAL');
});
