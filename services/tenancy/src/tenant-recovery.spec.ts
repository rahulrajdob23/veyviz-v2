import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import {
  DeleteCommandInput,
  TENANCY_ERROR_CODES,
  TenancyService,
  lifecycleCommandSpec,
} from './tenancy.service';
import {
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_ERROR_CODES,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  TENANT_CREATE_STEPS,
  TENANT_DELETE_STEPS,
  TenantOperationEngine,
  resumeEnterStateFor,
} from './tenant-operation.engine';
import { TENANT_LIFECYCLE_TRANSITIONS, isLegalLifecycleTransition } from './tenant-lifecycle';
import { TenantCatalogService } from './catalog/tenant-catalog.service';
import type { TenantCatalogStateEntity } from './models/tenant-catalog-state.model';
import type { TenantComponentStatusEntity } from './models/tenant-component-status.model';
import type { TenantEntity } from './models/tenant.model';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import {
  FakeCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeDocument,
} from './testing/fake-mongo';

/**
 * The two recovery commands, and the wiring of the step that made recovery necessary.
 *
 * WHAT WAS MEASURED ON THE LIVE CELL, because every test here exists for one of these three facts:
 *
 *   1. `verify` was wired to nothing — no chart supplied `TENANCY_VERIFICATION_BASE_URL` — so
 *      `runTenantVerification` answered `could-not-check`, the step parked, and EVERY customer stopped
 *      one step short of `ACTIVE` for ever. Nobody has ever gone live.
 *   2. Three tenants sat at `PROVISIONING_FAILED` with `tenancy_attempts_exhausted`. `claim`'s `$or`
 *      never selects a `FAILED` row, so nothing would ever look at them again, and there was no
 *      command in the repository that could.
 *   3. Nothing drove any edge of the declared deletion chain, so those three could not be removed
 *      either. They accumulate.
 *
 * The engine is built with NO PROVISIONER, exactly as `tenant-suspension.spec.ts` builds it, and for
 * the same reason: it is the assertion. "Requesting a deletion purges no data and calls no owner
 * service" is otherwise unwritable — you cannot assert a call did not happen without enumerating
 * every call that might. An engine with no identity seam PROVES it, because a step that reached for
 * one would fail on `requireProvisioner` and the run would not complete.
 */

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const SLUG = 'acme-corp';

/** Read through the real function, so the pins below compare the door's restatement to the table. */
const DELETE_SPEC = lifecycleCommandSpec('delete');

/**
 * THE STEPS A DEAD CUSTOMER HAS ACTUALLY COMPLETED, and this constant exists because getting it wrong
 * writes a test that proves the opposite of what it claims.
 *
 * The three tenants measured on the cell died at `bootstrap-iam-roles` — the step a half-open
 * NetworkPolicy was failing — so everything before it succeeded. That matters to every retry test:
 * the resume state is the first UNfinished step's, so a fixture that stops earlier resumes at
 * `await-approval` (`PENDING_APPROVAL`), and `PROVISIONING_FAILED -> PENDING_APPROVAL` is not an edge.
 * The retry would then be refused on LEGALITY, and a test meaning to exercise anything else would be
 * passing on the wrong refusal. That is not hypothetical: the first version of this file did it.
 */
const DEAD_AT_IAM_BOOTSTRAP = [
  'validate-intent',
  'await-approval',
  'reserve-placement',
  'provision-identity',
] as const;

/**
 * WHAT A CUSTOMER PARKED AT `verify` HAS ALREADY COMPLETED, and every step of it is a thing a
 * deletion destroys. `provision-identity` is the load-bearing member: past it a realm, its clients and
 * its roles exist in Keycloak, and on `veyviz-staging` the tenant `manga` additionally had an
 * administrator who accepted the invitation and set a password.
 */
const THROUGH_VERIFY_ATTEMPT = TENANT_CREATE_STEPS.slice(
  0,
  TENANT_CREATE_STEPS.findIndex((step) => step.name === 'verify'),
).map((step) => step.name);

/**
 * THE ROW EVERY CUSTOMER ON THE CELL ACTUALLY HAS: a create parked on a verification nobody answered.
 *
 * `state: WAITING_CONFIGURATION`, `currentStep: verify`, the `verify` step itself still RUNNING with
 * the reason on its `detailSafe` and NO `failureCode` — which is `park`'s own shape, not an invented
 * one: it unsets `failureCode` and carries the blocker on the step result, so the record does not claim
 * a failure that has not happened.
 */
function seedParkedAtVerify(collection: FakeCollection, overrides: FakeDocument = {}) {
  const startedAt = new Date(Date.now() - 600_000);
  return collection.insert({
    operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    tenantId: TENANT_ID,
    idempotencyKey: 'create-1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.waitingConfiguration,
    currentStep: 'verify',
    attemptCount: 3,
    actorId: 'operator-a',
    desiredRevision: 0,
    stepResults: [
      ...THROUGH_VERIFY_ATTEMPT.map((step) => ({
        step,
        startedAt,
        completedAt: startedAt,
        state: TENANCY_STEP_STATES.succeeded,
      })),
      {
        step: 'verify',
        startedAt,
        state: TENANCY_STEP_STATES.running,
        detailSafe: TENANCY_DETAIL_CODES.verificationNotConfigured,
      },
    ],
    ...overrides,
  });
}

/**
 * A minute into the FUTURE, not a fixed literal — the same trap `tenant-suspension.spec.ts` records.
 * Every door in this service stamps `nextAttemptAt: new Date()`, so a claim at a hard-coded past
 * instant matches nothing and `runOnce` answers `idle`, which is the shape of a test proving nothing.
 */
function driveAt(): Date {
  return new Date(Date.now() + 60_000);
}

function seedTenant(collection: FakeCollection, overrides: FakeDocument = {}) {
  return collection.insert({
    id: TENANT_ID,
    slug: SLUG,
    displayName: 'Acme Corp',
    lifecycleState: 'ACTIVE',
    planId: 'premium-shared',
    adminEmail: 'admin@acme-corp.example',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    provisioningEpoch: 0,
    desiredConfigurationRevision: 0,
    observedConfigurationRevision: 0,
    ...overrides,
  });
}

/**
 * A terminally FAILED create, which is what a dead customer's row actually looks like.
 *
 * `stepResults` carries the steps that DID succeed, because that is what makes "a retry does not
 * repeat work already done" measurable: the assertions below read which steps the engine re-ran, and
 * a fixture with no history could not tell a resume from a restart.
 */
function seedFailedOperation(
  collection: FakeCollection,
  succeeded: readonly string[],
  overrides: FakeDocument = {},
) {
  const startedAt = new Date(Date.now() - 600_000);
  return collection.insert({
    operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    tenantId: TENANT_ID,
    idempotencyKey: 'create-1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.failed,
    failureCode: TENANCY_OPERATION_ERROR_CODES.attemptsExhausted,
    failureDetailSafe: TENANCY_DETAIL_CODES.iamRolesBootstrapped,
    attemptCount: 8,
    actorId: 'operator-a',
    desiredRevision: 0,
    stepResults: succeeded.map((step) => ({
      step,
      startedAt,
      completedAt: startedAt,
      state: TENANCY_STEP_STATES.succeeded,
    })),
    ...overrides,
  });
}

function buildService(tenants: FakeCollection, operations: FakeCollection) {
  return new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(new FakeCollection([['idempotencyKey']], {})) as unknown as ConstructorParameters<
      typeof TenancyService
    >[2],
  );
}

function buildCatalog(tenants: FakeCollection) {
  return new TenantCatalogService(
    fakeModel(
      new FakeCollection([['key']], { schemaVersion: 1 }),
    ) as unknown as Model<TenantCatalogStateEntity>,
    fakeModel(
      new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 }),
    ) as unknown as Model<TenantComponentStatusEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
  );
}

/** No provisioner and no verifier — see this file's header for why the absence is the assertion. */
function buildEngine(tenants: FakeCollection, operations: FakeCollection) {
  const catalog = buildCatalog(tenants);
  const engine = new TenantOperationEngine(
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    undefined,
    catalog,
    undefined,
  );
  return { engine, catalog };
}

function stepStates(operations: FakeCollection): Record<string, string> {
  const results = (operations.documents[0].stepResults ?? []) as FakeDocument[];
  return Object.fromEntries(results.map((entry) => [entry.step as string, entry.state as string]));
}

const deleteInput = (overrides: Partial<DeleteCommandInput> = {}): DeleteCommandInput => ({
  idempotencyKey: 'remove-1',
  actorId: 'operator-b',
  ...overrides,
});

/* ---------------------------------------------------------------------------------------------
 * The resume derivation — the check that stops retry being a trap
 * ------------------------------------------------------------------------------------------- */

/**
 * MUTATION PROOF: change `resumeEnterStateFor` to return the FIRST step's `enterState` unconditionally
 * (drop the `.find` over succeeded steps) and this goes red on the third assertion — a create that got
 * as far as `bootstrap-iam-roles` would report `VALIDATING`, and the retry door would then refuse a
 * legitimate retry because `PROVISIONING_FAILED -> VALIDATING` is not an edge.
 */
test('the resume state is the first step that has NOT succeeded, not the first step', () => {
  const names = TENANT_CREATE_STEPS.map((step) => step.name);
  assert.deepEqual(names.slice(0, 3), ['validate-intent', 'await-approval', 'reserve-placement']);

  // Nothing has run: the resume is the table's own first step.
  assert.equal(
    resumeEnterStateFor(TENANCY_OPERATION_TYPES.tenantCreate, []),
    TENANT_CREATE_STEPS[0].enterState,
  );

  // The real dead-customer shape: everything through `bootstrap-iam-roles` succeeded.
  const through = ['validate-intent', 'await-approval', 'reserve-placement', 'provision-identity'];
  const resumed = resumeEnterStateFor(
    TENANCY_OPERATION_TYPES.tenantCreate,
    through.map((step) => ({
      step,
      startedAt: new Date(),
      state: TENANCY_STEP_STATES.succeeded,
    })),
  );
  assert.equal(resumed, 'PROVISIONING');
  assert.equal(resumed, TENANT_CREATE_STEPS[4].enterState);

  // A step recorded RUNNING is a worker that died inside it, and IS re-run — `drive`'s own rule.
  assert.equal(
    resumeEnterStateFor(TENANCY_OPERATION_TYPES.tenantCreate, [
      { step: 'validate-intent', startedAt: new Date(), state: TENANCY_STEP_STATES.running },
    ]),
    TENANT_CREATE_STEPS[0].enterState,
  );

  // Every step succeeded: there is nothing to resume, and that must not read as a permissive answer.
  assert.equal(
    resumeEnterStateFor(
      TENANCY_OPERATION_TYPES.tenantCreate,
      TENANT_CREATE_STEPS.map((step) => ({
        step: step.name,
        startedAt: new Date(),
        state: TENANCY_STEP_STATES.succeeded,
      })),
    ),
    undefined,
  );

  // An operation type this build does not know resumes nowhere, rather than defaulting somewhere.
  assert.equal(resumeEnterStateFor('tenant.migrate', []), undefined);
});

/* ---------------------------------------------------------------------------------------------
 * RETRY
 * ------------------------------------------------------------------------------------------- */

/**
 * THE ACCEPTANCE CASE. This is `auragroves`, `mairan` and `nayintamon`: `PROVISIONING_FAILED`,
 * `tenancy_attempts_exhausted`, and before this command nothing in the repository could move them.
 *
 * MUTATION PROOF: change the re-arm's `state` from `PENDING` to leave it `FAILED` and this goes red —
 * the row would report re-armed while `claim`'s `$or` still never selects it.
 */
test('a dead customer whose provisioning exhausted its attempts can be retried', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  seedFailedOperation(operations, DEAD_AT_IAM_BOOTSTRAP);
  const service = buildService(tenants, operations);

  const accepted = await service.retryOperation(TENANT_ID, { actorId: 'operator-b' });

  assert.equal(accepted.tenantId, TENANT_ID);
  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  const row = operations.documents[0];
  assert.equal(row.state, TENANCY_OPERATION_STATES.pending);
  // A FRESH BUDGET, not a decrement. An operator pressing the button after eight failures is buying a
  // real retry; a decrement would give them one attempt and they would press it eight times.
  assert.equal(row.attemptCount, 0);
  // Due immediately, or `claim` never selects it and the button reports success over nothing.
  assert.ok((row.nextAttemptAt as Date).getTime() <= Date.now());
  // THE AUDIT: who retried, when, and how often — BESIDE the operator who created it, never on top.
  assert.equal(row.retriedBy, 'operator-b');
  assert.equal(row.retryCount, 1);
  assert.ok(row.retriedAt instanceof Date);
  assert.equal(row.actorId, 'operator-a');
  // The last failure is gone: an operation being retried that still carried it reads as broken.
  assert.equal(row.failureCode, undefined);
  assert.equal(row.failureDetailSafe, undefined);
  // WORK ALREADY DONE IS PRESERVED. `drive` skips a SUCCEEDED step, so this is what makes a retry a
  // resume rather than a re-provision.
  assert.deepEqual(
    ((row.stepResults ?? []) as FakeDocument[]).map((entry) => entry.step),
    ['validate-intent', 'await-approval', 'reserve-placement', 'provision-identity'],
  );
});

/**
 * MUTATION PROOF: delete the `resumeEnterStateFor` legality check from `retryOperation` and this goes
 * red. Without it the retry succeeds, and then the ENGINE kills the operation a second time:
 * `drive` applies `activate`'s `enterState: ACTIVE`, `assertLegalLifecycleTransition` throws — the
 * machine has no `PROVISIONING_FAILED -> ACTIVE` edge — the throw is not an authored
 * `TenancyStepError`, so it lands in `failOperation` as a TERMINAL
 * `tenancy_illegal_lifecycle_transition`. The operator's one recovery is spent and the record names
 * the machine instead of the cause.
 */
test('a retry whose resume the machine refuses is rejected at the door, not by the engine', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  // Every step through `verify` succeeded, so the resume is `activate` -> `ACTIVE`. The tenant is in
  // `PROVISIONING_FAILED`, from which the machine declares only `PROVISIONING` and
  // `DELETION_REQUESTED`. This is a constructed shape rather than a common one, which is the point:
  // it is the shape the check exists for.
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  seedFailedOperation(
    operations,
    TENANT_CREATE_STEPS.slice(0, TENANT_CREATE_STEPS.length - 1).map((step) => step.name),
  );
  const service = buildService(tenants, operations);
  assert.equal(isLegalLifecycleTransition('PROVISIONING_FAILED', 'ACTIVE'), false);

  await assert.rejects(
    () => service.retryOperation(TENANT_ID, { actorId: 'operator-b' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.lifecycleTransitionNotLegal);
      assert.equal(body?.lifecycleState, 'PROVISIONING_FAILED');
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );
  // NOTHING WAS WRITTEN. The row is exactly as dead as it was, which is the honest outcome — the
  // alternative is a row that looks re-armed and dies again on the next poll.
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);
  assert.equal(operations.documents[0].retryCount, undefined);
});

/**
 * ALREADY IN THE RESUMED STATE IS LEGAL, and this is the COMMON case rather than an edge one: a step
 * that fails leaves the tenant in the state that step already entered, and no machine has an edge
 * from a state to itself.
 *
 * MUTATION PROOF: drop the `tenant.lifecycleState !== enterState` half of the guard, leaving only
 * `isLegalLifecycleTransition`, and this goes red — a `verify` that exhausted its budget leaves the
 * tenant at `VERIFYING`, the resume wants `VERIFYING`, and the machine has no self-edge, so retry
 * would refuse nearly every operation it exists to fix.
 */
test('a customer stranded mid-step is retried into the state that step already entered', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedFailedOperation(
    operations,
    TENANT_CREATE_STEPS.slice(0, TENANT_CREATE_STEPS.length - 2).map((step) => step.name),
  );
  const service = buildService(tenants, operations);
  // The premise, stated rather than assumed: there is no self-edge, so this retry is legal ONLY
  // because the tenant is already where the resumed step is going.
  assert.equal(isLegalLifecycleTransition('VERIFYING', 'VERIFYING'), false);
  assert.equal(
    resumeEnterStateFor(TENANCY_OPERATION_TYPES.tenantCreate, [
      ...TENANT_CREATE_STEPS.slice(0, TENANT_CREATE_STEPS.length - 2).map((step) => ({
        step: step.name,
        startedAt: new Date(),
        state: TENANCY_STEP_STATES.succeeded,
      })),
    ]),
    'VERIFYING',
  );

  const accepted = await service.retryOperation(TENANT_ID, { actorId: 'operator-b' });

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.pending);
});

/**
 * MUTATION PROOF: widen the state check to accept a parked or running operation — for instance
 * `operation.state === TENANCY_OPERATION_STATES.succeeded ? refuse : proceed` — and both halves of
 * this go red. Re-arming a parked operation spends the attempt the park exists to refund; re-arming a
 * RUNNING one is the double-drive the claim/lease prevents.
 */
test('a retry is legal only from FAILED, and every refusal names the state it found', async () => {
  for (const state of [
    TENANCY_OPERATION_STATES.pending,
    TENANCY_OPERATION_STATES.running,
    TENANCY_OPERATION_STATES.waitingApproval,
    TENANCY_OPERATION_STATES.waitingConfiguration,
    TENANCY_OPERATION_STATES.succeeded,
  ]) {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
    seedFailedOperation(operations, DEAD_AT_IAM_BOOTSTRAP, { state });
    const service = buildService(tenants, operations);

    await assert.rejects(
      () => service.retryOperation(TENANT_ID, { actorId: 'operator-b' }),
      (error: unknown) => {
        const body = (error as { response?: Record<string, unknown> }).response;
        assert.equal(body?.code, TENANCY_ERROR_CODES.operationNotRetryable);
        // THE STATE IS ON THE BODY, which is what makes the refusal readable rather than a dead end:
        // a second press of the button finds `PENDING` and the console can say "already queued".
        assert.equal(body?.state, state);
        assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
        return true;
      },
    );
    assert.equal(operations.documents[0].retryCount, undefined);
  }
});

/**
 * A SECOND PRESS OF THE BUTTON, SEQUENTIALLY — which is the ordinary case and NOT the compare-and-set.
 *
 * MUTATION PROOF, AND IT IS THE CORRECTED ONE. This comment first claimed: "remove
 * `state: TENANCY_OPERATION_STATES.failed` from the re-arm's compare-and-set filter and this goes red
 * on `retryCount`." THAT WAS FALSE, and it was measured false rather than argued: the mutation was
 * applied and the whole suite stayed GREEN at 485/485.
 *
 * The reason is the ordering. `retryOperation` refuses on the READ (`operation.state !== FAILED`)
 * before it ever reaches the write, so a sequential second press never gets as far as the filter this
 * test claimed to be pinning. What this test actually proves is the read check — which is worth
 * proving, and is what M4 reddens — so it keeps its assertions and loses its false claim.
 *
 * The compare-and-set has its own test below, because the only way to reach it is to make both callers
 * pass the read.
 *
 * MUTATION PROOF (real): change the read check to `=== succeeded` and this goes red.
 */
test('a second retry finds the operation already queued and is refused, not applied twice', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  seedFailedOperation(operations, DEAD_AT_IAM_BOOTSTRAP);
  const service = buildService(tenants, operations);

  await service.retryOperation(TENANT_ID, { actorId: 'operator-b' });
  await assert.rejects(
    () => service.retryOperation(TENANT_ID, { actorId: 'operator-c' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.operationNotRetryable);
      assert.equal(body?.state, TENANCY_OPERATION_STATES.pending);
      return true;
    },
  );
  assert.equal(operations.documents[0].retryCount, 1);
  assert.equal(operations.documents[0].retriedBy, 'operator-b');
});

/**
 * TWO OPERATORS PRESSING RETRY AT THE SAME INSTANT, which is the ONLY way to reach the compare-and-set
 * — and this test exists because a mutation proved the sequential one above could not.
 *
 * Run CONCURRENTLY rather than in sequence, and that is load-bearing rather than stylistic. The fake
 * store's `findOne` yields to the microtask queue before answering (`testing/fake-mongo.ts`), exactly
 * as a real round trip does, so both calls read the row while it is still `FAILED` and both pass the
 * read check. The write is then the only thing left to separate them: `updateOneSync` mutates
 * synchronously, so the first `$set` lands and the second's `state: FAILED` filter matches nothing.
 *
 * WHAT THE CAS-MISS PATH DOES, and it is deliberately NOT a 500. The loser re-reads, finds the row
 * `PENDING` — its request has in effect already happened — and is answered with the operation. So both
 * operators are told the truth and exactly one re-arm occurred. `retryCount` is what discriminates:
 * without the filter, both writes land, the budget is reset twice and the count reads 2.
 *
 * MUTATION PROOF: remove `state: TENANCY_OPERATION_STATES.failed` from the re-arm's compare-and-set
 * filter and this goes red on `retryCount` — measured, not claimed, after the same mutation was found
 * to leave the sequential test above green.
 */
test('two operators retrying at once produce exactly one re-arm, not two', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  seedFailedOperation(operations, DEAD_AT_IAM_BOOTSTRAP);
  const service = buildService(tenants, operations);

  const settled = await Promise.allSettled([
    service.retryOperation(TENANT_ID, { actorId: 'operator-b' }),
    service.retryOperation(TENANT_ID, { actorId: 'operator-c' }),
  ]);

  // Both callers are answered honestly — neither gets a 500 over a row that is genuinely queued.
  assert.deepEqual(
    settled.map((entry) => entry.status),
    ['fulfilled', 'fulfilled'],
  );
  for (const entry of settled) {
    assert.equal(
      (entry as PromiseFulfilledResult<{ state: string }>).value.state,
      TENANCY_OPERATION_STATES.pending,
    );
  }
  // ONE re-arm. This is the assertion the filter exists for and the one the sequential test could not
  // reach: two writes would read 2 here, and would also have reset the attempt budget twice.
  assert.equal(operations.documents[0].retryCount, 1);
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.pending);
});

test('a tenant with no operation at all is a 404 with its own code, never a silent success', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.retryOperation(TENANT_ID, { actorId: 'operator-b' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      // NOT `tenantNotFound`. The tenant is on the operator's screen; telling them it does not exist
      // sends them looking for a data problem that is not there.
      assert.equal(body?.code, TENANCY_ERROR_CODES.operationForTenantNotFound);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 404);
      return true;
    },
  );
});

/**
 * MUTATION PROOF: make `retryOperation` read `undefined` from `resumeEnterStateFor` as permission to
 * proceed — `const enterState = resumeEnterStateFor(...) ?? tenant.lifecycleState` — and this goes
 * red. An operation whose every step succeeded would be re-armed, `drive` would run nothing, and the
 * console would show a retry that changed nothing and reported success.
 */
test('an operation with every step already succeeded has nothing to resume and says so', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'ACTIVE' });
  seedFailedOperation(
    operations,
    TENANT_CREATE_STEPS.map((step) => step.name),
  );
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.retryOperation(TENANT_ID, { actorId: 'operator-b' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.operationHasNothingToResume);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );
  assert.equal(operations.documents[0].retryCount, undefined);
});

/**
 * THE RETRY IS ONLY WORTH ANYTHING IF THE ENGINE THEN PICKS IT UP, and nothing above proves that:
 * every assertion so far reads the row this service wrote. This one drives the real engine.
 *
 * MUTATION PROOF: change the re-arm's `nextAttemptAt` from `now` to a far-future date and this goes
 * red with `idle` — the row would be `PENDING` and never claimed, which is precisely the shape of a
 * button that reports success over nothing.
 */
test('a retried operation is actually claimed by the engine and re-drives its failed step', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  // A stranded DELETION request: one step, and it is the shape that needs no provisioner. The tenant
  // is already in `DELETION_REQUESTED`, so the resume is legal and the step re-runs its read-back.
  seedTenant(tenants, { lifecycleState: 'DELETION_REQUESTED' });
  seedFailedOperation(operations, [], {
    operationType: TENANCY_OPERATION_TYPES.tenantDelete,
    idempotencyKey: 'remove-1',
    stepResults: [
      {
        step: 'request-deletion',
        startedAt: new Date(Date.now() - 600_000),
        state: TENANCY_STEP_STATES.failed,
      },
    ],
  });
  const service = buildService(tenants, operations);
  const { engine } = buildEngine(tenants, operations);

  await service.retryOperation(TENANT_ID, { actorId: 'operator-b' });
  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'completed');
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.succeeded);
  assert.deepEqual(stepStates(operations), {
    'request-deletion': TENANCY_STEP_STATES.succeeded,
  });
  // The retry audit SURVIVES the drive. A successful re-drive unsets the failure fields; it must not
  // unset the record of who asked for it.
  assert.equal(operations.documents[0].retriedBy, 'operator-b');
  assert.equal(operations.documents[0].retryCount, 1);
});

/* ---------------------------------------------------------------------------------------------
 * DELETE — the two acts, and the confirmation that separates them
 * ------------------------------------------------------------------------------------------- */

/**
 * MUTATION PROOF: change either value in `lifecycleCommandSpec('delete')` and this goes red naming the
 * pair that disagreed. The table is one step, so its first `enterState` IS its last — checked rather
 * than exempted, because that is exactly the kind of coincidence a later second step would break.
 */
test('the delete step table starts and ends where lifecycleCommandSpec says it does', () => {
  assert.equal(TENANT_DELETE_STEPS[0].enterState, DELETE_SPEC.enterState);
  assert.equal(
    TENANT_DELETE_STEPS[TENANT_DELETE_STEPS.length - 1].enterState,
    DELETE_SPEC.settledState,
  );
  assert.equal(DELETE_SPEC.operationType, TENANCY_OPERATION_TYPES.tenantDelete);
  // And the entry state is one the machine declares an edge to from every state a deletion may start
  // in, so the door is asking for something reachable rather than restating a dead state.
  for (const from of ['ACTIVE', 'SUSPENDED', 'PROVISIONING_FAILED', 'VERIFYING'] as const) {
    assert.equal(isLegalLifecycleTransition(from, DELETE_SPEC.enterState), true, from);
  }
});

/**
 * THIS TABLE DELETES NOTHING, AND THAT IS THE ASSERTION RATHER THAN A DISCLAIMER.
 *
 * MUTATION PROOF: add a second step to `TENANT_DELETE_STEPS` with `enterState: 'FROZEN'` — the
 * machine's own next edge, so it is a plausible-looking addition — and this goes red. It is the guard
 * against a later lane extending this table into the purge chain whose fourteen commands still have no
 * handler in any service, which would report a purge that did not happen.
 */
test('requesting a deletion drives exactly one edge and never reaches the purge chain', () => {
  assert.equal(TENANT_DELETE_STEPS.length, 1);
  assert.deepEqual(
    TENANT_DELETE_STEPS.map((step) => step.enterState),
    ['DELETION_REQUESTED'],
  );
  // Not one of the purge-chain states past the request is entered by anything in this table.
  const beyond = ['FROZEN', 'RETENTION_HOLD', 'PURGE_APPROVED', 'PURGING', 'DELETED'];
  for (const step of TENANT_DELETE_STEPS) {
    assert.equal(beyond.includes(step.enterState ?? ''), false, step.name);
  }
  // And the chain past the request is still driven by nothing, which is why the table stops here: the
  // machine declares the edges and no step table in this service names any of those states.
  assert.deepEqual(TENANT_LIFECYCLE_TRANSITIONS.DELETION_REQUESTED, ['FROZEN']);
});

test('deleting a customer that never finished provisioning needs no confirmation', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  const service = buildService(tenants, operations);

  const accepted = await service.deleteTenant(TENANT_ID, deleteInput());

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  const row = operations.documents[0];
  assert.equal(row.operationType, TENANCY_OPERATION_TYPES.tenantDelete);
  // THE RECORD OF THE DELETION: who asked, and why, out of the verified assertion.
  assert.equal(row.actorId, 'operator-b');
  // It ENQUEUES. The tenant has not moved until the engine drives it.
  assert.equal(tenants.documents[0].lifecycleState, 'PROVISIONING_FAILED');
});

/**
 * THE DANGEROUS ACT, REFUSED WITHOUT THE TOKEN.
 *
 * MUTATION PROOF: empty `DANGEROUS_DELETION_STATES` — or invert the guard to
 * `if (confirmed && DANGEROUS_DELETION_STATES.has(...))` — and both halves of this go red: a live
 * customer whose cameras are recording would be marked for deletion by a request carrying no
 * confirmation at all.
 */
test('deleting a live or suspended customer is refused without the slug echoed back', async () => {
  for (const lifecycleState of ['ACTIVE', 'SUSPENDED'] as const) {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants, { lifecycleState });
    const service = buildService(tenants, operations);

    await assert.rejects(
      () => service.deleteTenant(TENANT_ID, deleteInput()),
      (error: unknown) => {
        const body = (error as { response?: Record<string, unknown> }).response;
        assert.equal(body?.code, TENANCY_ERROR_CODES.deletionConfirmationRequired);
        assert.equal(body?.lifecycleState, lifecycleState);
        // 400, not 409: the caller can fix this by adding a field, which is the whole difference
        // between this refusal and a state refusal.
        assert.equal((error as { getStatus?: () => number }).getStatus?.(), 400);
        return true;
      },
    );
    // NOTHING WAS WRITTEN, so no idempotency key was consumed by a request that produced nothing.
    assert.equal(operations.documents.length, 0);
  }
});

test('deleting a live customer succeeds once the slug is echoed back', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'ACTIVE' });
  const service = buildService(tenants, operations);

  const accepted = await service.deleteTenant(
    TENANT_ID,
    deleteInput({ confirmSlug: SLUG, reason: 'customer closed their account' }),
  );

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(operations.documents[0].reason, 'customer closed their account');
});

/**
 * MUTATION PROOF: move the mismatch check inside the `DANGEROUS_DELETION_STATES` branch — so a wrong
 * confirmation is only refused where one was required — and the `PROVISIONING_FAILED` half of this
 * goes red. The likeliest way to produce a wrong slug is two customers open at once, and silently
 * accepting it would delete the tenant the operator did not name.
 */
test('a confirmation that names another customer is refused from every state', async () => {
  for (const lifecycleState of ['ACTIVE', 'PROVISIONING_FAILED'] as const) {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants, { lifecycleState });
    const service = buildService(tenants, operations);

    await assert.rejects(
      () => service.deleteTenant(TENANT_ID, deleteInput({ confirmSlug: 'some-other-customer' })),
      (error: unknown) => {
        const body = (error as { response?: Record<string, unknown> }).response;
        assert.equal(body?.code, TENANCY_ERROR_CODES.deletionConfirmationMismatch);
        // THE RIGHT SLUG IS NOT ECHOED BACK. A confirmation the server supplies is not one.
        assert.equal(String(body?.message ?? '').includes(SLUG), false);
        return true;
      },
    );
    assert.equal(operations.documents.length, 0);
  }
});

test('a deletion is refused from a state the machine has no edge from, naming the state', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  // Mid-provision. The machine declares no `PROVISIONING -> DELETION_REQUESTED` edge, and it should
  // not: a create is still driving this tenant.
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.deleteTenant(TENANT_ID, deleteInput({ confirmSlug: SLUG })),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.lifecycleTransitionNotLegal);
      assert.equal(body?.lifecycleState, 'PROVISIONING');
      return true;
    },
  );
  assert.equal(operations.documents.length, 0);
});

/**
 * MUTATION PROOF: remove `tenantDelete` from the `lifecycleTypes` set in `liveLifecycleOperation` and
 * this goes red. A delete in flight would not block a reactivation, and the two would walk one
 * aggregate's lifecycle in opposite directions with no lease between them.
 */
test('a deletion in flight blocks a second lifecycle command over the same customer', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'SUSPENDED' });
  const service = buildService(tenants, operations);

  await service.deleteTenant(TENANT_ID, deleteInput({ confirmSlug: SLUG }));

  await assert.rejects(
    () => service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-c' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.lifecycleOperationInFlight);
      return true;
    },
  );
  assert.equal(operations.documents.length, 1);
});

/**
 * THE WHOLE ACT, END TO END, THROUGH THE REAL ENGINE — and the assertion that matters is the
 * allowlist, because that is the field `api-gateway/src/auth/tenant-state.ts` reads to decide whether
 * a customer's people may be served.
 *
 * MUTATION PROOF: change `assertCatalogAgrees(context, 'DELETION_REQUESTED', false)` to `true` in
 * `TENANT_DELETE_STEPS` and this goes red — the step would demand the customer still be in the
 * allowlist, which is the opposite of what a deletion request means.
 */
test('driving a deletion moves the customer out of the served allowlist', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'ACTIVE' });
  const service = buildService(tenants, operations);
  const { engine, catalog } = buildEngine(tenants, operations);

  await service.deleteTenant(TENANT_ID, deleteInput({ confirmSlug: SLUG }));
  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'completed');
  assert.equal(tenants.documents[0].lifecycleState, 'DELETION_REQUESTED');
  assert.deepEqual(stepStates(operations), {
    'request-deletion': TENANCY_STEP_STATES.succeeded,
  });
  const published = await catalog.current();
  assert.equal(published?.lifecycle?.[SLUG], 'DELETION_REQUESTED');
  assert.equal(published?.allowlists?.keycloakAllowedTenants?.includes(SLUG), false);
  // THE DETAIL SAYS `requested`, NOT `deleted`. Nothing in this repository purged a byte.
  const results = (operations.documents[0].stepResults ?? []) as FakeDocument[];
  assert.equal(results[0].detailSafe, TENANCY_DETAIL_CODES.deletionRequested);
  assert.equal(TENANCY_DETAIL_CODES.deletionRequested.includes('deleted'), false);
  // THE TOMBSTONE SURVIVES, which is what `TENANT_PURGE_SURVIVORS` listing `tenancy` means: the row
  // that records the customer existed and was removed is still there, holding its slug against reuse.
  assert.equal(tenants.documents.length, 1);
  assert.equal(tenants.documents[0].slug, SLUG);
});

/**
 * THE CASE WIRING VERIFICATION MANUFACTURES, and the reason the machine gained one edge in this lane.
 *
 * `verify` carries no `failState`, so a tenant whose verification fails until its attempt budget is
 * spent stays at `VERIFYING` with a terminal `FAILED` operation — it never reaches
 * `PROVISIONING_FAILED`. Before this lane the machine had no `VERIFYING -> DELETION_REQUESTED` edge,
 * so switching the verifier on would have created a class of dead customer that could be retried and
 * never removed.
 *
 * IT USED TO SEED A TENANT AT `VERIFYING` WITH NO OPERATION ROW AT ALL and assert the deletion was
 * accepted with no confirmation. Both halves were wrong about the cell. There is no such tenant: a
 * tenant reaches `VERIFYING` by being driven there, so it always has a create row, and at that point
 * `provision-identity` has succeeded — a realm, its clients and its roles exist in Keycloak, an
 * invitation was dispatched, and for `manga` a human accepted it and set a password. "Never servable,
 * so nothing is lost" described a shape the store cannot hold.
 *
 * MUTATION PROOF: remove `'DELETION_REQUESTED'` from `TENANT_LIFECYCLE_TRANSITIONS.VERIFYING` and this
 * goes red with `tenancy_lifecycle_transition_not_legal`.
 */
test('a customer stuck at verification can be removed, once the slug is echoed back', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  // The create is settled — it spent its budget at `verify` — so nothing is driving this tenant.
  seedFailedOperation(operations, THROUGH_VERIFY_ATTEMPT);
  const service = buildService(tenants, operations);

  const accepted = await service.deleteTenant(TENANT_ID, deleteInput({ confirmSlug: SLUG }));

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(operations.documents[1].operationType, TENANCY_OPERATION_TYPES.tenantDelete);
});

/* ---------------------------------------------------------------------------------------------
 * THE CONFIRMATION IS KEYED ON WHAT THE CUSTOMER HAS, NOT ON WHERE THE MACHINE GOT TO
 * ------------------------------------------------------------------------------------------- */

/**
 * THE SAFETY DEFECT THIS CLOSES, AND IT WAS ONE UNCONFIRMED CLICK ON EVERY ROW AN OPERATOR CAN SEE.
 *
 * The typed confirmation used to be required only from `ACTIVE` and `SUSPENDED`. Measured on
 * `veyviz-staging`: NO customer has ever reached either — `verify` parked for all of them, so every
 * row on the worklist is `VERIFYING` or `PROVISIONING_FAILED`. The dangerous act was gated on states
 * nothing could reach, and Remove on a real row took no token at all, with `DELETION_REQUESTED ->
 * FROZEN` the only edge out and nothing driving it.
 *
 * MUTATION PROOF: drop the `hasProvisionedIdentity` half of `requireDeletionConfirmation` — leaving
 * the original `DANGEROUS_DELETION_STATES` test alone — and this goes red: the deletion is accepted
 * with no confirmation for a customer whose administrator has already set a password.
 */
test('a customer with an identity realm is never deleted on an unconfirmed click', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedFailedOperation(operations, THROUGH_VERIFY_ATTEMPT);
  const service = buildService(tenants, operations);
  // The premise, asserted rather than assumed: the OLD rule would not have refused this.
  assert.equal(['ACTIVE', 'SUSPENDED'].includes('VERIFYING'), false);

  await assert.rejects(
    () => service.deleteTenant(TENANT_ID, deleteInput()),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.deletionConfirmationRequired);
      assert.equal(body?.lifecycleState, 'VERIFYING');
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 400);
      return true;
    },
  );
  // Only the create row. Nothing was written, so no idempotency key was consumed.
  assert.equal(operations.documents.length, 1);
});

/**
 * THE DISCRIMINATING CONTROL, and without it the test above is satisfied by "always require a token",
 * which is a different rule that happens to pass. A customer whose provisioning died BEFORE the realm
 * existed has nothing to lose, and removing them must stay a one-click act.
 *
 * MUTATION PROOF: make `hasProvisionedIdentity` return `true` unconditionally and this goes red while
 * the test above stays green — which is what proves the two are reading the step record rather than
 * agreeing on a constant.
 */
test('a customer whose provisioning died before the realm existed still needs no confirmation', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  // Died at `reserve-placement`: no realm, no clients, no roles, no invitation, nobody's password.
  seedFailedOperation(operations, ['validate-intent', 'await-approval']);
  const service = buildService(tenants, operations);

  const accepted = await service.deleteTenant(TENANT_ID, deleteInput());

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(operations.documents[1].operationType, TENANCY_OPERATION_TYPES.tenantDelete);
});

/**
 * THE SECOND ORDERING DEFECT THE NEW EDGE CREATED, and it is the one no test could see because the
 * removal test above seeded no operation row at all.
 *
 * A create parked at `verify` is `WAITING_CONFIGURATION`, which `claim`'s `$or` selects. A delete
 * accepted beside it means two claimable operations over one aggregate: if the delete settles first,
 * the create's next 30-second re-drive applies `verify`'s `enterState: VERIFYING` from
 * `DELETION_REQUESTED`, `assertLegalLifecycleTransition` throws, and the throw is not an authored
 * `TenancyStepError` — so the create dies terminally as `tenancy_illegal_lifecycle_transition`, a
 * second death naming the machine instead of the cause.
 *
 * MUTATION PROOF: remove `tenantCreate` from `liveLifecycleOperation`'s conditional member and this
 * goes red — the delete is accepted alongside the live create.
 *
 * THE OTHER HALF OF THE ASYMMETRY IS PINNED ELSEWHERE, deliberately: `tenant-suspension.spec.ts`'s
 * "an ACTIVE customer whose create operation is still RUNNING can still be suspended" goes red if the
 * member is made unconditional. It was measured red when this fix was first written that way — a
 * create whose final write threw leaves a RUNNING row over an already-ACTIVE tenant, and counting it
 * would refuse every suspension of that customer for ever.
 */
test('a deletion is refused while the create that parked at verification is still live', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedParkedAtVerify(operations);
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.deleteTenant(TENANT_ID, deleteInput({ confirmSlug: SLUG })),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.lifecycleOperationInFlight);
      assert.equal(
        String(body?.message ?? '').includes(TENANCY_OPERATION_TYPES.tenantCreate),
        true,
      );
      return true;
    },
  );
  assert.equal(operations.documents.length, 1);
});

/* ---------------------------------------------------------------------------------------------
 * THE RETRY'S OWN REASON — accepted at three layers and, until this lane, dropped
 * ------------------------------------------------------------------------------------------- */

/**
 * `PlatformTenantRetrySchema` accepted it, `TenancyTenantRetryRequest` declared it, the controller
 * bounded it against `MAX_REASON_LENGTH` — and then called `retryOperation(id, { actorId })`, whose
 * input type had no such field and whose `$set` wrote none. The controller comment two lines above the
 * drop asserted that it "reaches the record". "Why did you retry this customer" was unanswerable.
 *
 * MUTATION PROOF: delete `retryReason` from `retryOperation`'s `$set` and this goes red on the first
 * assertion. Delete the `$unset` half and it goes red on the last one instead.
 */
test('the retry reason reaches the record, beside the reason the operation was opened with', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  seedFailedOperation(operations, DEAD_AT_IAM_BOOTSTRAP, { reason: 'signed up at the trade show' });
  const service = buildService(tenants, operations);

  await service.retryOperation(TENANT_ID, {
    actorId: 'operator-b',
    reason: 'the network policy that was dropping their roles is fixed',
  });

  const row = operations.documents[0];
  assert.equal(row.retryReason, 'the network policy that was dropping their roles is fixed');
  // THE OPENING REASON AND THE OPENING OPERATOR SURVIVE. A retry that overwrote either would delete
  // the only record of who authorised this customer, to store a less important one.
  assert.equal(row.reason, 'signed up at the trade show');
  assert.equal(row.actorId, 'operator-a');
  assert.equal(row.retriedBy, 'operator-b');

  // A SECOND RETRY WITH NO REASON DOES NOT INHERIT THE FIRST ONE'S. `retriedBy` and `retriedAt` are
  // rewritten unconditionally, so a stale reason left behind would attribute one operator's words to
  // another operator's decision.
  operations.documents[0].state = TENANCY_OPERATION_STATES.failed;
  await service.retryOperation(TENANT_ID, { actorId: 'operator-c' });
  assert.equal(operations.documents[0].retryReason, undefined);
  assert.equal(operations.documents[0].retriedBy, 'operator-c');
});

/* ---------------------------------------------------------------------------------------------
 * ACCEPTING A VERIFICATION NOBODY COULD COMPLETE — the door out of the park
 * ------------------------------------------------------------------------------------------- */

/**
 * THE MEASURED SHAPE, AND THE WHOLE POINT OF THIS COMMAND. On `veyviz-staging` every customer ever
 * created sat at `WAITING_CONFIGURATION` / `verify` — re-driven every 30 s, costing no attempt,
 * waiting on something that never came. Retry refuses a parked operation by design and delete only
 * removes them. "It parks visibly" is not the same claim as "an operator can do something about it".
 *
 * MUTATION PROOF: change the `$set` state from `PENDING` back to `WAITING_CONFIGURATION` and this goes
 * red — the row would report accepted while `claim` still leaves it parked.
 */
test('a customer parked on a verification nobody could run is accepted by a named operator', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedParkedAtVerify(operations);
  const service = buildService(tenants, operations);

  const accepted = await service.acceptVerification(TENANT_ID, {
    actorId: 'operator-b',
    reason: 'keycloak is unreachable from this cell and the realm was checked by hand',
  });

  assert.equal(accepted.tenantId, TENANT_ID);
  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  const row = operations.documents[0];
  assert.equal(row.state, TENANCY_OPERATION_STATES.pending);
  // Due immediately, or the claim query never selects it and the button reports success over nothing.
  assert.ok((row.nextAttemptAt as Date).getTime() <= Date.now());
  // NOT A FRESH BUDGET. The operator is not buying attempts for work that failed — the step they
  // accepted will not run again, and the steps after it have spent nothing.
  assert.equal(row.attemptCount, 3);
  // THE AUDIT: who, when, and in their own words.
  assert.equal(row.verificationAcceptedBy, 'operator-b');
  assert.equal(
    row.verificationAcceptedReason,
    'keycloak is unreachable from this cell and the realm was checked by hand',
  );
  assert.ok(row.verificationAcceptedAt instanceof Date);

  // THE TIMELINE NEVER SAYS THE CHECK PASSED. This is the capital offence this repository keeps
  // finding — a failure rendered as a success — and it would arrive here through the recovery door.
  const verify = ((row.stepResults ?? []) as FakeDocument[]).find(
    (entry) => entry.step === 'verify',
  );
  assert.equal(verify?.state, TENANCY_STEP_STATES.succeeded);
  assert.equal(verify?.detailSafe, TENANCY_DETAIL_CODES.verificationAcceptedByOperator);
  assert.notEqual(verify?.detailSafe, TENANCY_DETAIL_CODES.verificationPassed);
  // No `realm:` evidence ref, which the passing path does add: an evidence ref points at the thing
  // that answered, and nothing answered.
  assert.equal(verify?.evidenceRefs, undefined);
});

/**
 * THE CLAIM THAT MAKES THE COMMAND WORTH HAVING: the customer MOVES. Asserted through the real engine
 * rather than by reading the row, because "the row says SUCCEEDED" and "the engine resumes past it"
 * are different facts and only the second one is a customer going live.
 *
 * The engine is built with NO PROVISIONER, which is what turns `activate` into an observable landmark:
 * it is the step that reads the invitation, so reaching it fails on `requireProvisioner` and the step
 * record proves WHICH step resumed. A run that had resumed at `verify` instead would leave `verify`
 * anything but SUCCEEDED and would never touch `activate`.
 *
 * MUTATION PROOF: leave the `verify` step result RUNNING in `acceptVerification` — set only the
 * operation state — and this goes red: the engine re-runs `verify`, finds no verifier, and parks again.
 */
test('the accepted operation resumes at activate, not at the verification it skipped', async () => {
  const previous = process.env.TENANCY_CELL_ID;
  // `reserve-placement` is already recorded SUCCEEDED, so `drive` re-checks the cell before every
  // remaining step. Without this the run parks on the unconfigured cell id and the landmark below
  // would be reached for the wrong reason.
  process.env.TENANCY_CELL_ID = 'test-cell';
  try {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants, { lifecycleState: 'VERIFYING', cellId: 'test-cell' });
    seedParkedAtVerify(operations);
    const service = buildService(tenants, operations);
    const { engine } = buildEngine(tenants, operations);

    await service.acceptVerification(TENANT_ID, {
      actorId: 'operator-b',
      reason: 'checked by hand',
    });
    const result = await engine.runOnce(driveAt());

    // THE ENGINE'S OWN REPORT OF WHICH STEP IT REACHED, rather than an inference from the row: it
    // died on `activate`, on the provisioner this engine deliberately has none of. Had the acceptance
    // not settled `verify`, the run would have stopped at `verify` and reported `waiting` instead.
    assert.equal(result.status, 'failed');
    assert.equal(result.status === 'failed' && result.step, 'activate');
    const states = stepStates(operations);
    assert.equal(states.verify, TENANCY_STEP_STATES.succeeded, 'the acceptance must not be re-run');
    assert.ok(states.activate, 'the engine must have reached activate');
    // AND THE ACCEPTANCE IS STILL ON THE RECORD after the engine rewrote the row. A re-drive that
    // dropped it would leave a customer past a check with nobody's name against the decision.
    assert.equal(operations.documents[0].verificationAcceptedBy, 'operator-b');
  } finally {
    if (previous === undefined) delete process.env.TENANCY_CELL_ID;
    else process.env.TENANCY_CELL_ID = previous;
  }
});

/**
 * A VERIFICATION THAT ANSWERED WRONGLY MUST NEVER BE ACCEPTABLE, and this is what makes the two-fact
 * predicate (`WAITING_CONFIGURATION` at `verify`) sufficient rather than merely convenient.
 *
 * `verify` throws exactly two codes: `verificationFailed` and `verificationCouldNotCheck`, and only
 * the second is in `CONFIGURATION_BLOCKED_CODES`. So a parked `verify` can only have
 * could-not-checked. That is proved here THROUGH THE ENGINE against a verifier that refuses the
 * tenant's own realm, rather than restated as an argument.
 *
 * MUTATION PROOF: add `verificationFailed` to `CONFIGURATION_BLOCKED_CODES` and this goes red — a
 * probe that answered wrongly would park, and an operator could then accept a realm that was checked
 * and REFUSED, which is a far worse act than accepting one nobody could reach.
 *
 * A WRONG MUTATION WAS RUN FIRST AND IT STAYED GREEN, and that is recorded rather than quietly
 * replaced. Forcing the `verificationFailed` branch's retryable flag to `false` left the suite green,
 * and it should have: `retryable` decides retry-or-terminal, and PARKING is decided by set membership
 * alone. So the flag is not what protects this property and a green run against it proved nothing
 * about the test. The mutation above is the one that targets the property.
 */
test('a verification that answered wrongly never parks, so it can never be accepted', async () => {
  const previous = process.env.TENANCY_CELL_ID;
  process.env.TENANCY_CELL_ID = 'test-cell';
  try {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants, { lifecycleState: 'PROVISIONING', cellId: 'test-cell' });
    operations.insert({
      operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      tenantId: TENANT_ID,
      idempotencyKey: 'create-1',
      operationType: TENANCY_OPERATION_TYPES.tenantCreate,
      state: TENANCY_OPERATION_STATES.pending,
      attemptCount: 0,
      actorId: 'operator-a',
      desiredRevision: 0,
      nextAttemptAt: new Date(Date.now() - 60_000),
      stepResults: THROUGH_VERIFY_ATTEMPT.map((step) => ({
        step,
        startedAt: new Date(Date.now() - 600_000),
        completedAt: new Date(Date.now() - 600_000),
        state: TENANCY_STEP_STATES.succeeded,
      })),
    });
    const catalog = buildCatalog(tenants);
    const engine = new TenantOperationEngine(
      fakeModel(operations) as unknown as Model<TenantOperationEntity>,
      fakeModel(tenants) as unknown as Model<TenantEntity>,
      undefined,
      catalog,
      // The tenant's own realm is REFUSED. A definite disagreement, not an unanswered probe.
      {
        async probe() {
          return { outcome: 'refused' as const, status: 404 };
        },
      },
    );

    const result = await engine.runOnce(driveAt());

    assert.notEqual(result.status, 'waiting');
    assert.notEqual(operations.documents[0].state, TENANCY_OPERATION_STATES.waitingConfiguration);
    // So the accept door refuses it, on the state rather than on a detail token.
    const service = buildService(tenants, operations);
    await assert.rejects(
      () => service.acceptVerification(TENANT_ID, { actorId: 'operator-b', reason: 'no' }),
      (error: unknown) =>
        (error as { response?: Record<string, unknown> }).response?.code ===
        TENANCY_ERROR_CODES.verificationNotAcceptable,
    );
  } finally {
    if (previous === undefined) delete process.env.TENANCY_CELL_ID;
    else process.env.TENANCY_CELL_ID = previous;
  }
});

/**
 * MUTATION PROOF: drop the `state !== WAITING_CONFIGURATION` half of the guard and this goes red — a
 * FAILED create would be "accepted", flipping nothing and re-arming an operation the retry door is
 * the right one for.
 *
 * IT DOES NOT COVER THE STEP HALF, and the sweep proved that rather than my reading it: dropping
 * `currentStep !== VERIFY_STEP` left this test — and the whole suite — GREEN, because a FAILED
 * operation is refused on its STATE alone. The test below is the missing half.
 */
test('an acceptance is refused for an operation that is not parked on its verification', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING_FAILED' });
  seedFailedOperation(operations, DEAD_AT_IAM_BOOTSTRAP);
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.acceptVerification(TENANT_ID, { actorId: 'operator-b', reason: 'go on then' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.verificationNotAcceptable);
      // BOTH FACTS ON THE BODY, or a console cannot tell "press retry instead" from "wait".
      assert.equal(body?.state, TENANCY_OPERATION_STATES.failed);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);
  assert.equal(operations.documents[0].verificationAcceptedBy, undefined);
});

/**
 * THE ONLY REQUIRED CALLER STRING ON THIS SERVICE, and it is required because this is the one write
 * that records a customer as good on a person's word rather than on a machine check.
 *
 * MUTATION PROOF: drop `|| !reason` from the door's guard and this goes red — a blank acceptance is
 * written and the audit row answers nothing.
 */
test('an acceptance with no reason is refused and writes nothing', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'VERIFYING' });
  seedParkedAtVerify(operations);
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.acceptVerification(TENANT_ID, { actorId: 'operator-b', reason: '   ' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.invalidRequest);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 400);
      return true;
    },
  );
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.waitingConfiguration);
  assert.equal(operations.documents[0].verificationAcceptedBy, undefined);
});

/**
 * THE OTHER HALF OF THE GUARD, AND THE SWEEP FOUND IT MISSING IN MY OWN WORK. Dropping
 * `currentStep !== VERIFY_STEP` from `acceptVerification` left every test above GREEN, because the
 * only refusal case they seeded was a FAILED operation — refused on its state, with the step check
 * never consulted. A control that can only redden together with another control is one control
 * wearing two names, and here it was worse: one of them was not being exercised at all.
 *
 * A create parked at `reserve-placement` is a real shape rather than a contrived one — that step
 * parks on `placement_cell_not_configured`, which is in `CONFIGURATION_BLOCKED_CODES` for the same
 * reason `verify`'s could-not-check is. Accepting it would re-arm a park nobody may override, and
 * would stamp "a verification was accepted" onto an operation that never reached a verification.
 *
 * MUTATION PROOF: drop `currentStep !== VERIFY_STEP` and this goes red on the code assertion.
 */
test('an acceptance is refused for a park at a step that is not the verification', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  seedParkedAtVerify(operations, {
    // Same parked shape, a different step: this deployment has no cell id, so `reserve-placement`
    // parked. The verify step has not run and there is no result row for it.
    currentStep: 'reserve-placement',
    stepResults: [
      {
        step: 'validate-intent',
        startedAt: new Date(Date.now() - 600_000),
        completedAt: new Date(Date.now() - 600_000),
        state: TENANCY_STEP_STATES.succeeded,
      },
      {
        step: 'reserve-placement',
        startedAt: new Date(Date.now() - 600_000),
        state: TENANCY_STEP_STATES.running,
        detailSafe: TENANCY_DETAIL_CODES.placementCellNotConfigured,
      },
    ],
  });
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.acceptVerification(TENANT_ID, { actorId: 'operator-b', reason: 'go on then' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.verificationNotAcceptable);
      // The STEP is on the body, which is what tells an operator this one clears with a deploy
      // rather than with their signature.
      assert.equal(body?.currentStep, 'reserve-placement');
      return true;
    },
  );
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.waitingConfiguration);
  assert.equal(operations.documents[0].verificationAcceptedBy, undefined);
  // AND THE PARKED STEP WAS NOT FLIPPED. The mutation this test exists for would have re-armed the
  // row while leaving `reserve-placement` RUNNING, so the engine would re-run it and park again — a
  // button that reports success and changes nothing.
  assert.equal(stepStates(operations)['reserve-placement'], TENANCY_STEP_STATES.running);
});
