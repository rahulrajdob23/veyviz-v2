import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import { TenancyService, TENANCY_ERROR_CODES, lifecycleCommandSpec } from './tenancy.service';
import {
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  TENANT_REACTIVATE_STEPS,
  TENANT_SUSPEND_STEPS,
  TenantOperationEngine,
} from './tenant-operation.engine';
import { isLegalLifecycleTransition } from './tenant-lifecycle';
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

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT_ID = '22222222-2222-4222-8222-222222222222';
/** Read through the real function, so the pin below compares the door's restatement to the tables. */
const LIFECYCLE_SPEC = {
  suspend: lifecycleCommandSpec('suspend'),
  reactivate: lifecycleCommandSpec('reactivate'),
};
/**
 * The engine is driven a minute into the FUTURE, not at a fixed literal, and the reason is worth a
 * line: `openLifecycleOperation` stamps `nextAttemptAt: new Date()` — real wall-clock now — so a
 * claim at a hard-coded past instant matches nothing and `runOnce` answers `idle`. Which is exactly
 * what it did, and 'idle' is the shape of a test that quietly proves nothing.
 */
function driveAt(): Date {
  return new Date(Date.now() + 60_000);
}

function seedTenant(collection: FakeCollection, overrides: FakeDocument = {}) {
  return collection.insert({
    id: TENANT_ID,
    slug: 'acme-corp',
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

/**
 * The engine, with NO PROVISIONER AT ALL.
 *
 * That is not economy — it is the assertion. "Suspension does not revoke a device certificate" is
 * otherwise unwritable as a test: you cannot assert that a call did not happen without knowing every
 * call that might. An engine with no identity seam PROVES it, because any step that reached for one
 * would fail on `requireProvisioner` and the run would not complete.
 */
function buildEngine(tenants: FakeCollection, operations: FakeCollection) {
  // THE SAME INSTANCE IS HANDED BACK, and that is load-bearing rather than tidy. The catalog's
  // published document lives in the state collection its service holds, so a second
  // `buildCatalog(tenants)` reads a fresh, empty store and `current()` answers `null` — which folds
  // into "the tenant is not allowlisted", i.e. every suspension assertion passing for the wrong
  // reason. Asserting against the engine's OWN catalog is what makes the read-back real.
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

/**
 * An engine whose catalog READ answers something other than what the aggregate says.
 *
 * It exists because the ordinary happy-path tests cannot catch a deleted read-back: `drive`
 * republishes on every lifecycle move, so the published catalog agrees with the aggregate whether
 * the step checked it or not, and an assertion on the published document passes either way. A
 * measured mutation sweep found exactly that — deleting `assertCatalogAgrees` from `suspend-access`
 * left every suspension test green.
 *
 * So the read is forced to disagree, and the step must refuse. `publish` is left alone: only the
 * READ is overridden, which is precisely the seam a stale or missing catalog would present.
 */
function engineWithCatalogReading(
  tenants: FakeCollection,
  operations: FakeCollection,
  current: () => Promise<unknown>,
) {
  const catalog = buildCatalog(tenants);
  (catalog as unknown as { current: () => Promise<unknown> }).current = current;
  return new TenantOperationEngine(
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    undefined,
    catalog,
    undefined,
  );
}

function stepStates(operations: FakeCollection): Record<string, string> {
  const results = (operations.documents[0].stepResults ?? []) as FakeDocument[];
  return Object.fromEntries(results.map((entry) => [entry.step as string, entry.state as string]));
}

/* ---------------------------------------------------------------------------------------------
 * The state machine — what is refused, and from where
 * ------------------------------------------------------------------------------------------- */

// RETITLED, because the old title claimed a property this test does not exercise. It was 'the door
// and the machine agree about where each command is legal from' and it never calls
// `openLifecycleOperation` at all — it asks the machine about itself and reads the step tables. The
// door-vs-machine property is real and is held by the drive tests further down, which is where the
// mutation-proof note that used to sit here belongs. What THIS test holds is a drift pin, and it is
// worth keeping: `lifecycleCommandSpec` restates both ends of each table because the door has to
// reason about an operation before one exists, and a restatement that nothing compares goes stale.
//
// MUTATION PROOF: change either `enterState` or either `settledState` in `lifecycleCommandSpec` and
// this goes red naming the pair that disagreed.
test('each step table starts and ends where lifecycleCommandSpec says it does', () => {
  assert.equal(TENANT_SUSPEND_STEPS[0].enterState, LIFECYCLE_SPEC.suspend.enterState);
  assert.equal(
    TENANT_SUSPEND_STEPS[TENANT_SUSPEND_STEPS.length - 1].enterState,
    LIFECYCLE_SPEC.suspend.settledState,
  );
  assert.equal(TENANT_REACTIVATE_STEPS[0].enterState, LIFECYCLE_SPEC.reactivate.enterState);
  assert.equal(
    TENANT_REACTIVATE_STEPS[TENANT_REACTIVATE_STEPS.length - 1].enterState,
    LIFECYCLE_SPEC.reactivate.settledState,
  );
  // And both entry states are ones the machine actually declares an edge to, so the door is asking
  // for something reachable rather than restating a state that has fallen out of the machine.
  assert.equal(isLegalLifecycleTransition('ACTIVE', LIFECYCLE_SPEC.suspend.enterState), true);
  assert.equal(isLegalLifecycleTransition('SUSPENDED', LIFECYCLE_SPEC.reactivate.enterState), true);
});

test('suspend is accepted for an active customer and returns a 202-shaped operation', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const service = buildService(tenants, operations);

  const accepted = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
    reason: 'subscription lapsed',
  });

  assert.equal(accepted.tenantId, TENANT_ID);
  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  const row = operations.documents[0];
  assert.equal(row.operationType, TENANCY_OPERATION_TYPES.tenantSuspend);
  // THE AUDIT RECORD. `actorId` is the human, taken from the verified assertion by the controller
  // and never from a caller-supplied field; `reason` is the operator's own words.
  assert.equal(row.actorId, 'operator-b');
  assert.equal(row.reason, 'subscription lapsed');
  // It ENQUEUES. The customer is still ACTIVE until the engine drives it.
  assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');
});

// MUTATION PROOF: delete the `isLegalLifecycleTransition` guard from `openLifecycleOperation` and
// this goes red — a customer who was never suspended gets a reactivation operation that then dies in
// the engine on an illegal transition, with a `202` already returned to the operator.
test('reactivate is refused for a customer that was never suspended, naming the state', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'ACTIVE' });
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-b' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.lifecycleTransitionNotLegal);
      assert.equal(body?.lifecycleState, 'ACTIVE');
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );
  // NOTHING WAS WRITTEN. Every refusal happens before the only insert in the method.
  assert.equal(operations.documents.length, 0);
});

test('suspend is refused for a customer that is still provisioning', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' }),
    (error: unknown) =>
      (error as { response?: { code?: string } }).response?.code ===
      TENANCY_ERROR_CODES.lifecycleTransitionNotLegal,
  );
  assert.equal(operations.documents.length, 0);
});

test('an unknown customer is a 404, never a silent success', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' }),
    (error: unknown) =>
      (error as { response?: { code?: string } }).response?.code ===
      TENANCY_ERROR_CODES.tenantNotFound,
  );
  assert.equal(operations.documents.length, 0);
});

/* ---------------------------------------------------------------------------------------------
 * Idempotency — no second effect
 * ------------------------------------------------------------------------------------------- */

// MUTATION PROOF: delete the `findLifecycleOperation` replay lookup at the top of
// `openLifecycleOperation` and this goes red — the second call mints a second operation over one
// tenant, and two engine claims then drive one aggregate's lifecycle.
test('the same key twice is the same operation and starts nothing new', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const service = buildService(tenants, operations);

  const first = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
  });
  const second = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
  });

  assert.equal(second.operationId, first.operationId);
  assert.equal(operations.documents.length, 1);
});

// THE REPLAY LOOKUP RUNS BEFORE THE LEGALITY CHECK, AND THIS IS WHY. By the time an operator's
// browser retries after a timeout, the suspension it asked for may well have COMPLETED — and
// answering that retry with "this customer cannot be suspended, they are already suspended" tells a
// caller its request failed when it succeeded.
//
// MUTATION PROOF: move the replay lookup below the legality check and this goes red with
// `tenancy_lifecycle_transition_not_legal`.
test('a retry after the suspension already landed is answered with its own operation', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const service = buildService(tenants, operations);

  const first = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
  });
  // The engine has since driven it all the way through.
  tenants.documents[0].lifecycleState = 'SUSPENDED';
  operations.documents[0].state = TENANCY_OPERATION_STATES.succeeded;

  const retry = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
  });

  assert.equal(retry.operationId, first.operationId);
  assert.equal(operations.documents.length, 1);
});

// A DIFFERENT KEY IS A DIFFERENT REQUEST, and while one is still running it must be refused rather
// than queued: two live operations over one tenant means two engine claims walking one aggregate's
// lifecycle, which is the double-drive the claim/lease prevents one level down.
//
// MUTATION PROOF: delete the `liveLifecycleOperation` guard and this goes red — a second operation
// row is created.
test('a second key while one is in flight is refused, not queued', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const service = buildService(tenants, operations);

  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  await assert.rejects(
    () => service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-2', actorId: 'operator-c' }),
    (error: unknown) =>
      (error as { response?: { code?: string } }).response?.code ===
      TENANCY_ERROR_CODES.lifecycleOperationInFlight,
  );
  assert.equal(operations.documents.length, 1);
});

// THE IN-FLIGHT GUARD IS BLIND TO `tenant.create` ON PURPOSE. A create that failed terminally is
// never claimed again, and treating it as a blocker would make the tenant it belongs to permanently
// unsuspendable over a row nothing will ever touch.
//
// MUTATION PROOF: drop the operationType filter from `liveLifecycleOperation` and this goes red.
test('a settled or failed create does not block a suspension', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  operations.insert({
    operationId: 'create-1',
    tenantId: TENANT_ID,
    idempotencyKey: 'create-key',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.failed,
    actorId: 'operator-a',
  });
  const service = buildService(tenants, operations);

  const accepted = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
  });
  assert.ok(accepted.operationId);
});

test("another tenant's in-flight suspension does not block this one", async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  operations.insert({
    operationId: 'other-1',
    tenantId: OTHER_TENANT_ID,
    idempotencyKey: 'stop-1',
    operationType: TENANCY_OPERATION_TYPES.tenantSuspend,
    state: TENANCY_OPERATION_STATES.running,
    actorId: 'operator-z',
  });
  const service = buildService(tenants, operations);

  const accepted = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
  });
  assert.equal(accepted.tenantId, TENANT_ID);
});

/* ---------------------------------------------------------------------------------------------
 * The engine, driving the two tables end to end
 * ------------------------------------------------------------------------------------------- */

// THE WHOLE POINT OF THE FEATURE, END TO END: an operator's suspend request takes a paying customer
// out of the runtime allowlist, which is the thing that actually stops their people signing in.
//
// MUTATION PROOF: delete the `assertCatalogAgrees` call from `confirm-suspension` and the
// allowlist assertion here still passes — which is why the read-back assertion below is on the
// PUBLISHED catalog rather than on the step's return value.
test('a suspension drives to SUSPENDED and drops the customer out of the sign-in allowlist', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const { engine, catalog } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'completed');
  assert.deepEqual(stepStates(operations), {
    'suspend-access': TENANCY_STEP_STATES.succeeded,
    'confirm-suspension': TENANCY_STEP_STATES.succeeded,
  });
  assert.equal(tenants.documents[0].lifecycleState, 'SUSPENDED');

  const published = await catalog.current();
  assert.equal(published?.lifecycle['acme-corp'], 'SUSPENDED');
  assert.deepEqual(published?.allowlists.keycloakAllowedTenants, []);
});

// SUSPENSION IS NOT DELETION. The customer's row, its display name, its workspace entry and its
// report catalogue entry all survive — only the sign-in allowlist changes. This is the assertion
// that would go red if a later lane "tidied up" a suspended tenant out of the projection.
//
// AND IT IS AN OPEN OWNER QUESTION, NOT A SETTLED ONE — raised as §6 of the route contract rather
// than left here. `reportCatalog` has a live consumer, so a suspended customer keeps receiving the
// scheduled reports the `business` tier bills for. Do NOT close that by deleting the third assertion
// below: `services/reports`' own coverage rule refuses any revision that does not account for every
// tenant the DEPLOYED list still names, so dropping a suspended customer from `reportCatalog` freezes
// reports for every customer on the cell. Measured, and written down in §6 with the two fixes that
// would actually work, both of which are in `services/reports`.
test('a suspended customer is still in the catalog: suspension removes access, not the customer', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const { engine, catalog } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });
  await engine.runOnce(driveAt());

  const published = await catalog.current();
  assert.equal(published?.discovery.tenants.length, 1);
  assert.equal(published?.workspaceCatalog['acme-corp']?.displayName, 'Acme Corp');
  assert.ok(published?.reportCatalog['acme-corp']);
});

// MUTATION PROOF: give either suspend step a `run` that calls `requireProvisioner(context)` and this
// goes red — the engine is constructed with no identity seam at all, so any step that reached for
// one could not complete.
test('suspension needs no identity seam, which is how "it revokes no certificate" is provable', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const { engine } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  assert.equal((await engine.runOnce(driveAt())).status, 'completed');
});

test('a reactivation drives back to ACTIVE and restores the sign-in allowlist', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'SUSPENDED' });
  const { engine, catalog } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);
  await service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-b' });

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'completed');
  assert.deepEqual(stepStates(operations), {
    'restore-access': TENANCY_STEP_STATES.succeeded,
    'confirm-activation': TENANCY_STEP_STATES.succeeded,
  });
  assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');

  const published = await catalog.current();
  assert.equal(published?.lifecycle['acme-corp'], 'ACTIVE');
  assert.deepEqual(published?.allowlists.keycloakAllowedTenants, ['acme-corp']);
});

// THE READ-BACK IS NOT DECORATION. `confirm-activation` asserts the tenant is back IN the allowlist,
// so a projection that stopped allowlisting ACTIVE tenants would fail the reactivation instead of
// reporting a restored customer who cannot sign in.
//
// MUTATION PROOF: change `confirm-activation`'s `assertCatalogAgrees(context, 'ACTIVE', true)` to
// `false` and this goes red.
test('the confirmation step asserts the allowlist, not merely the state label', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'SUSPENDED' });
  const { engine } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);
  await service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-b' });
  await engine.runOnce(driveAt());

  const results = operations.documents[0].stepResults as FakeDocument[];
  assert.equal(
    results.find((entry) => entry.step === 'confirm-activation')?.detailSafe,
    TENANCY_DETAIL_CODES.reactivationConfirmed,
  );
});

// THE FIRST STEP'S READ-BACK IS LOAD-BEARING, and this is the only test that can prove it.
//
// It was written after a mutation sweep measured the gap: deleting `assertCatalogAgrees` from
// `suspend-access` left the whole suspension suite GREEN, because `drive` republishes on every
// lifecycle move, so a later assertion on the published catalog agrees whether the step checked or
// not. Forcing the READ to disagree is what makes the check observable.
//
// The scenario is real rather than contrived: a published catalog that has not caught up with the
// aggregate is exactly what a lost or contended publish leaves behind, and reporting "the customer
// is cut off" from a document that still serves them is the whole defect.
//
// MUTATION PROOF: delete the `assertCatalogAgrees` call from `suspend-access` and this goes red —
// the step passes, `confirm-suspension` then agrees with the same stale document, and the run
// completes over a customer nothing has cut off.
test('a suspend-access whose published catalog disagrees fails rather than reporting the cut', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  // The read is stuck one state AHEAD, so it agrees with `confirm-suspension` and disagrees with
  // `suspend-access`. Only the first step's own check can see it.
  const engine = engineWithCatalogReading(tenants, operations, async () => ({
    revision: 1,
    generatedAt: new Date().toISOString(),
    lifecycle: { 'acme-corp': 'SUSPENDED' },
    allowlists: {
      keycloakAllowedTenants: [],
      mobileApiV1AllowedTenants: [],
      mobileNativeCredentialLoginAllowedTenants: [],
    },
  }));
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  const result = await engine.runOnce(driveAt());

  assert.notEqual(result.status, 'completed');
  assert.equal(stepStates(operations)['suspend-access'], TENANCY_STEP_STATES.failed);
  assert.equal(stepStates(operations)['confirm-suspension'], undefined);
  const failed = operations.documents[0];
  assert.equal(failed.failureDetailSafe, TENANCY_DETAIL_CODES.catalogReadbackDisagreed);
});

// A CELL THAT HAS NEVER PUBLISHED A CATALOG MUST NOT PASS THE READ-BACK, and the dangerous reading
// is a short one: `current()` is `null`, so the tenant is not in `keycloakAllowedTenants`, so the
// suspension "worked". That reasoning reports every suspension on a catalog-less cell successful
// while nothing anywhere has cut the customer off.
//
// MUTATION PROOF: make `assertCatalogAgrees` treat `published === null` as agreement and this goes
// red — the run completes with no published document at all.
test('a cell that has published no catalog fails the read-back instead of passing it', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const engine = engineWithCatalogReading(tenants, operations, async () => null);
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  const result = await engine.runOnce(driveAt());

  assert.notEqual(result.status, 'completed');
  assert.equal(stepStates(operations)['suspend-access'], TENANCY_STEP_STATES.failed);
});

// THE IN-FLIGHT GUARD LOOKS AT LIFECYCLE OPERATIONS ONLY, and this is the state that makes it
// matter. A create whose FINAL write threw leaves the operation RUNNING with an expired claim and
// the tenant already ACTIVE — `activate` is the last step, so the aggregate moves before the
// operation is marked succeeded. An unfiltered guard would call that "in flight" and refuse every
// suspension of that customer, permanently, over a row nothing is driving.
//
// MUTATION PROOF: drop the operationType filter from `liveLifecycleOperation` and this goes red.
// (Measured: the earlier version of this test used a FAILED create, which is terminal and therefore
// passed the mutation too — a test that could not fail on the property it named.)
test('an ACTIVE customer whose create operation is still RUNNING can still be suspended', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'ACTIVE' });
  operations.insert({
    operationId: 'create-1',
    tenantId: TENANT_ID,
    idempotencyKey: 'create-key',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.running,
    actorId: 'operator-a',
  });
  const service = buildService(tenants, operations);

  const accepted = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
  });
  assert.ok(accepted.operationId);
});

/* ---------------------------------------------------------------------------------------------
 * currentOperationId — the l3-2 closure
 * ------------------------------------------------------------------------------------------- */

// REGISTER ITEM l3-2, WHICH IS MARKED BLOCKING FOR T2-1. Without this field a customer parked on a
// deployment setting and a customer provisioning normally are the same badge on the console for
// everyone except the operator who created them, in that browser session.
//
// MUTATION PROOF: make `newestOperationIdByTenant` return an empty map and this goes red.
test('a tenant row carries its newest operation id', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  operations.insert({
    operationId: 'older',
    tenantId: TENANT_ID,
    idempotencyKey: 'k1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.succeeded,
    actorId: 'operator-a',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
  });
  operations.insert({
    operationId: 'newer',
    tenantId: TENANT_ID,
    idempotencyKey: 'k2',
    operationType: TENANCY_OPERATION_TYPES.tenantSuspend,
    state: TENANCY_OPERATION_STATES.failed,
    actorId: 'operator-b',
    createdAt: new Date('2026-08-12T00:00:00.000Z'),
  });
  const service = buildService(tenants, operations);

  const [listed] = await service.listTenants();
  const fetched = await service.getTenant(TENANT_ID);

  // NEWEST WHATEVER ITS STATE. A FAILED suspend is terminal, so a pointer that cleared on settle
  // would show the console nothing at the exact moment an operator needs to see why.
  assert.equal(listed.currentOperationId, 'newer');
  assert.equal(fetched.currentOperationId, 'newer');
});

// MUTATION PROOF: default the field to `''` or `null` instead of omitting it and this goes red.
// Absent means "there is nothing to read"; present-and-empty reads as "the read came back blank".
test('a tenant with no operation at all has no operation id, rather than an empty one', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const service = buildService(tenants, operations);

  const [listed] = await service.listTenants();

  assert.equal(
    Object.prototype.hasOwnProperty.call(listed, 'currentOperationId'),
    false,
    'absent, not present-and-undefined',
  );
});

// ONE TENANT'S OPERATION MUST NEVER LAND ON ANOTHER TENANT'S ROW. This is a cross-tenant collection
// and the fold is done in memory, so the grouping key is the only thing keeping them apart.
//
// MUTATION PROOF: key the map on something other than `document.tenantId` and this goes red.
test('the fold does not put one customer operation on another customer row', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedTenant(tenants, { id: OTHER_TENANT_ID, slug: 'other-corp' });
  operations.insert({
    operationId: 'mine',
    tenantId: TENANT_ID,
    idempotencyKey: 'k1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.succeeded,
    actorId: 'operator-a',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
  });
  operations.insert({
    operationId: 'theirs',
    tenantId: OTHER_TENANT_ID,
    idempotencyKey: 'k2',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.succeeded,
    actorId: 'operator-a',
    createdAt: new Date('2026-08-12T00:00:00.000Z'),
  });
  const service = buildService(tenants, operations);

  const listed = await service.listTenants();
  const byId = Object.fromEntries(listed.map((row) => [row.id, row.currentOperationId]));

  assert.equal(byId[TENANT_ID], 'mine');
  assert.equal(byId[OTHER_TENANT_ID], 'theirs');
});

/**
 * A GRANT REPAIR IS NOT THIS CUSTOMER'S PROGRESS, AND IT IS NEWER THAN EVERYTHING.
 *
 * `sweepRoleRepairs` opens one `tenant.repair-roles` row per ACTIVE and SUSPENDED customer at boot,
 * so after the first sweep it is the newest operation on every live tenant on the cell. Folded in,
 * it took over all three readers of this derivation at once:
 *
 *   - the console detail rendered a perfectly healthy customer as FAILED, because a grant repair had
 *     failed and the console follows `currentOperationId`;
 *   - `retryOperation` re-armed the repair instead of the customer's own stalled create, so the
 *     operator's one recovery button stopped reaching the thing it names;
 *   - `acceptVerification` looked for a `verify` step on a row whose only step is the bootstrap.
 *
 * Both halves are asserted here because they broke together: the pointer the console reads, and the
 * row the retry door actually re-arms.
 *
 * MUTATION PROOF: delete the `tenantRepairRoles` skip from `newestOperationIdByTenant` and this goes
 * red twice — `currentOperationId` becomes `repair-1`, and the retry answers with it.
 */
test('a role repair never becomes the customer own current operation, or the row a retry re-arms', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  // Parked where a real exhausted create sits: the identity step failed, so the tenant is left in
  // the state that step entered. The resume is therefore `PROVISIONING -> PROVISIONING`, which is the
  // "already in the right state" allowance `retryOperation` documents — not a contrived shape.
  seedTenant(tenants, { lifecycleState: 'PROVISIONING' });
  operations.insert({
    operationId: 'create-1',
    tenantId: TENANT_ID,
    idempotencyKey: 'k1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.failed,
    actorId: 'operator-a',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    stepResults: [
      { step: 'validate-intent', state: TENANCY_STEP_STATES.succeeded },
      { step: 'await-approval', state: TENANCY_STEP_STATES.succeeded },
      { step: 'reserve-placement', state: TENANCY_STEP_STATES.succeeded },
      { step: 'provision-identity', state: TENANCY_STEP_STATES.failed },
    ],
  });
  operations.insert({
    operationId: 'repair-1',
    tenantId: TENANT_ID,
    idempotencyKey: 'role-grant-abc',
    operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
    state: TENANCY_OPERATION_STATES.failed,
    actorId: 'tenancy-role-repair',
    createdAt: new Date('2026-08-19T00:00:00.000Z'),
    stepResults: [],
  });
  const service = buildService(tenants, operations);

  const [listed] = await service.listTenants();
  const fetched = await service.getTenant(TENANT_ID);
  assert.equal(listed.currentOperationId, 'create-1');
  assert.equal(fetched.currentOperationId, 'create-1');

  const accepted = await service.retryOperation(TENANT_ID, { actorId: 'operator-b' });
  assert.equal(accepted.operationId, 'create-1');
  assert.equal(
    operations.documents.find((row) => row.operationId === 'repair-1')?.state,
    TENANCY_OPERATION_STATES.failed,
    'the repair row is not touched by an operator retry',
  );
});

/**
 * THE ONE EXCLUSION, AND ONLY THAT ONE. A skip written as "ignore machine-opened operations", or as
 * a state filter, would quietly drop a customer's own failed suspend or delete off the console —
 * which is the l3-2 defect this derivation exists to close, reintroduced from the other side.
 *
 * MUTATION PROOF: widen the skip to any operation whose `actorId` is not an operator, or to any
 * failed row, and this goes red.
 */
test('every operation type except the role repair is still eligible to be the newest', async () => {
  const eligible = Object.values(TENANCY_OPERATION_TYPES).filter(
    (operationType) => operationType !== TENANCY_OPERATION_TYPES.tenantRepairRoles,
  );
  assert.ok(eligible.length >= 5, 'the loop must cover the real table, not an empty one');

  for (const [index, operationType] of eligible.entries()) {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants);
    operations.insert({
      operationId: `op-${index}`,
      tenantId: TENANT_ID,
      idempotencyKey: `k-${index}`,
      operationType,
      state: TENANCY_OPERATION_STATES.failed,
      actorId: 'tenancy-role-repair',
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    const service = buildService(tenants, operations);

    const [listed] = await service.listTenants();
    assert.equal(listed.currentOperationId, `op-${index}`, operationType);
  }
});

/* ---------------------------------------------------------------------------------------------
 * THE OTHER THREE READ-BACKS. `suspend-access`'s was the only one held.
 *
 * Measured, one mutation at a time against the real suite: deleting `assertCatalogAgrees` from
 * `confirm-suspension`, from `restore-access` or from `confirm-activation` each left the suite at
 * 443 pass / 0 fail, and so did dropping the ALLOWLIST half out of the shared helper so only the
 * state label was compared. Only `suspend-access`'s deletion was red.
 *
 * The reason all three were invisible is the reason `engineWithCatalogReading` exists: `drive`
 * republishes on every lifecycle move, so the published catalog agrees with the aggregate whether
 * the step looked or not. Each test below forces a disagreement ONLY the step under test can see.
 *
 * The `false` -> `true` inversion on `confirm-activation` was already red, which is exactly why the
 * gap survived a mutation sweep: the obvious mutation was caught and the realistic one — deleting
 * the call, or gutting half of the helper — was not.
 * ------------------------------------------------------------------------------------------- */

/** A published document shaped like the real one, with the two fields under test parameterised. */
function publishedAs(
  lifecycle: Record<string, string>,
  keycloakAllowedTenants: string[],
): Record<string, unknown> {
  return {
    revision: 1,
    generatedAt: new Date().toISOString(),
    lifecycle,
    allowlists: {
      keycloakAllowedTenants,
      mobileApiV1AllowedTenants: [],
      mobileNativeCredentialLoginAllowedTenants: [],
    },
  };
}

// MUTATION PROOF: delete `assertCatalogAgrees` from `confirm-suspension` and this goes red — the
// read is stuck one state BEHIND, which `suspend-access` accepts and only the confirmation can see.
test('a confirm-suspension whose published catalog is stuck at SUSPENDING fails', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const engine = engineWithCatalogReading(tenants, operations, async () =>
    publishedAs({ 'acme-corp': 'SUSPENDING' }, []),
  );
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  const result = await engine.runOnce(driveAt());

  assert.notEqual(result.status, 'completed');
  assert.equal(stepStates(operations)['suspend-access'], TENANCY_STEP_STATES.succeeded);
  assert.equal(stepStates(operations)['confirm-suspension'], TENANCY_STEP_STATES.failed);
  assert.equal(
    operations.documents[0].failureDetailSafe,
    TENANCY_DETAIL_CODES.catalogReadbackDisagreed,
  );
});

// MUTATION PROOF: delete `assertCatalogAgrees` from `restore-access` and this goes red. The document
// does not mention the tenant AT ALL, which is the case that step's own header says it exists for —
// a customer dropped out of the projection would otherwise be "reactivated" onto a document that
// never names them, and the failure would surface as a customer who cannot sign in beside an
// operation that says they can.
test('a restore-access whose published catalog has lost the tenant fails', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'SUSPENDED' });
  const engine = engineWithCatalogReading(tenants, operations, async () => publishedAs({}, []));
  const service = buildService(tenants, operations);
  await service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-b' });

  const result = await engine.runOnce(driveAt());

  assert.notEqual(result.status, 'completed');
  assert.equal(stepStates(operations)['restore-access'], TENANCY_STEP_STATES.failed);
  assert.equal(stepStates(operations)['confirm-activation'], undefined);
});

// THE ALLOWLIST HALF OF THE HELPER, ALONE, AND IT IS THE ONE THE HELPER'S OWN HEADER CALLS
// LOAD-BEARING. The published lifecycle label says ACTIVE and the allowlist does NOT carry the
// tenant — exactly what a projection that stopped filtering on `ACTIVE` would produce, and exactly
// the shape that ends with every reactivated customer locked out while the operation says SUCCEEDED.
//
// MUTATION PROOF: drop `published.allowlists?.keycloakAllowedTenants?.includes(slug) === signedIn`
// from `assertCatalogAgrees` (leaving the state label compared) and this goes red. Deleting the
// whole call from `confirm-activation` turns it red too.
test('a confirm-activation whose published allowlist omits the tenant fails on the allowlist alone', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'SUSPENDED' });
  // `restore-access` wants REACTIVATING + not allowlisted, and gets it; `confirm-activation` wants
  // ACTIVE + allowlisted, and gets the label without the allowlist. So only the second step's
  // allowlist comparison can see this document is wrong.
  let reads = 0;
  const engine = engineWithCatalogReading(tenants, operations, async () => {
    reads += 1;
    return reads === 1
      ? publishedAs({ 'acme-corp': 'REACTIVATING' }, [])
      : publishedAs({ 'acme-corp': 'ACTIVE' }, []);
  });
  const service = buildService(tenants, operations);
  await service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-b' });

  const result = await engine.runOnce(driveAt());

  assert.notEqual(result.status, 'completed');
  assert.equal(stepStates(operations)['restore-access'], TENANCY_STEP_STATES.succeeded);
  assert.equal(stepStates(operations)['confirm-activation'], TENANCY_STEP_STATES.failed);
  assert.equal(
    operations.documents[0].failureDetailSafe,
    TENANCY_DETAIL_CODES.catalogReadbackDisagreed,
  );
});

// A DOCUMENT WITH NO `allowlists` SURFACE IS A DISAGREEMENT, NOT A CRASH. Unguarded, the helper
// dereferenced `published.allowlists.keycloakAllowedTenants` and threw a TypeError — which is not an
// authored `TenancyStepError`, so it was classified as `unexpectedStepError` and failed the
// operation TERMINALLY, which is the one disposition that strands a tenant mid-suspension.
//
// MUTATION PROOF: remove either `?.` from that line and this goes red on the failure code.
test('a published document missing its allowlists surface is a retryable read-back failure', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const engine = engineWithCatalogReading(tenants, operations, async () => ({
    revision: 1,
    generatedAt: new Date().toISOString(),
    lifecycle: { 'acme-corp': 'SUSPENDING' },
  }));
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  await engine.runOnce(driveAt());

  assert.equal(stepStates(operations)['suspend-access'], TENANCY_STEP_STATES.failed);
  assert.equal(
    operations.documents[0].failureDetailSafe,
    TENANCY_DETAIL_CODES.catalogReadbackDisagreed,
  );
});

/* ---------------------------------------------------------------------------------------------
 * WHAT THE TWO STEPS ARE ENTITLED TO CLAIM.
 * ------------------------------------------------------------------------------------------- */

// THE OPERATION MUST NOT REPORT A DOOR IT DID NOT SHUT. The first step's detail token used to read
// `suspension_access_cut`; measured, `allowlists.keycloakAllowedTenants` has no runtime consumer
// anywhere in `services/` or `libs/`, and every sign-in decision reads
// `process.env.KEYCLOAK_ALLOWED_TENANTS`, which Helm renders once per DEPLOY from a static value.
// So a completed suspension republished a catalog and stopped nobody, over a token that said
// otherwise — the same "green over a dead component" shape one level up.
//
// MUTATION PROOF: rename either token back to a claim about access (`suspension_access_cut`,
// `reactivation_access_restored`) and this goes red. The lane that finally makes the allowlist
// enforceable has to come back through this test to rename them, which is where the review happens.
test('the lifecycle steps record the catalog republish they performed, not a sign-in cut', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const { engine } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });
  await engine.runOnce(driveAt());

  const details = (operations.documents[0].stepResults as FakeDocument[]).map(
    (entry) => entry.detailSafe,
  );
  assert.deepEqual(details, [
    TENANCY_DETAIL_CODES.suspensionCatalogRepublished,
    TENANCY_DETAIL_CODES.suspensionConfirmed,
  ]);
  assert.equal(TENANCY_DETAIL_CODES.suspensionCatalogRepublished, 'suspension_catalog_republished');
  assert.equal(
    TENANCY_DETAIL_CODES.reactivationCatalogRepublished,
    'reactivation_catalog_republished',
  );
});

/* ---------------------------------------------------------------------------------------------
 * A SUSPENSION THAT RAN OUT OF ATTEMPTS, AND THE OPERATOR'S WAY BACK.
 * ------------------------------------------------------------------------------------------- */

/** Drive the engine until the operation settles, or give up loudly rather than looping forever. */
async function driveToSettlement(
  engine: TenantOperationEngine,
  operations: FakeCollection,
  budget = 40,
) {
  for (let attempt = 0; attempt < budget; attempt += 1) {
    const state = operations.documents[0].state as string;
    if (state === TENANCY_OPERATION_STATES.succeeded || state === TENANCY_OPERATION_STATES.failed) {
      return;
    }
    await engine.runOnce(new Date(Date.now() + (attempt + 1) * 3_600_000));
  }
  assert.fail(
    `operation never settled within ${budget} drives; last state ${operations.documents[0].state}`,
  );
}

// THE FINDING, END TO END. A read-back that never agrees — an ordinary contended or lost publish,
// which is thrown `retryable: true` — spends the attempt budget and ends TERMINALLY. `enterState` is
// applied before the body, so the tenant is already in `SUSPENDING`; the machine's only edge out is
// `SUSPENDING -> SUSPENDED` and nothing drives it any more, because a terminal operation is never
// claimed again. Measured before the fix: `state=FAILED failureCode=tenancy_attempts_exhausted`,
// tenant `SUSPENDING`, and then BOTH commands refused with
// `tenancy_lifecycle_transition_not_legal` — neither running nor stopped, recoverable only by a
// hand-written database mutation.
//
// MUTATION PROOF: delete the `resuming` clause from `openLifecycleOperation` (leaving the plain
// `isLegalLifecycleTransition` check) and this goes red on the resume.
test('a suspension that exhausted its attempts can still be resumed by the operator', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const disagreeing = engineWithCatalogReading(tenants, operations, async () => null);
  const service = buildService(tenants, operations);
  await service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-1', actorId: 'operator-b' });

  await driveToSettlement(disagreeing, operations);

  // The strand, exactly as measured.
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);
  assert.equal(tenants.documents[0].lifecycleState, 'SUSPENDING');

  // A NEW key re-opens the same command from where the tenant actually is, and a working engine
  // finishes the job. That is the whole closure: an operator command, not a database mutation.
  const resumed = await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-2',
    actorId: 'operator-c',
    reason: 'resuming a stalled suspension',
  });
  assert.equal(resumed.state, 'PENDING');

  const { engine } = buildEngine(tenants, operations);
  assert.equal((await engine.runOnce(driveAt())).status, 'completed');
  assert.equal(tenants.documents[0].lifecycleState, 'SUSPENDED');
});

// The same strand on the other direction, and the same way out. `REACTIVATING` is worse than
// `SUSPENDING` if it cannot be resumed: the machine's edges out of it are `ACTIVE` and `SUSPENDED`
// and the door enters it only from `SUSPENDED`, so a stranded reactivation is a customer who has
// paid and cannot be turned back on.
test('a reactivation that exhausted its attempts can still be resumed by the operator', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'SUSPENDED' });
  const disagreeing = engineWithCatalogReading(tenants, operations, async () => null);
  const service = buildService(tenants, operations);
  await service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-b' });

  await driveToSettlement(disagreeing, operations);

  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);
  assert.equal(tenants.documents[0].lifecycleState, 'REACTIVATING');

  await service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-2', actorId: 'operator-c' });
  const { engine } = buildEngine(tenants, operations);
  assert.equal((await engine.runOnce(driveAt())).status, 'completed');
  assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');
});

// THE RESUME IS A RESUME, NOT A HOLE. It re-enters only the state the command already occupies, so
// it opens no cross-command path: a suspend still cannot start from `REACTIVATING` and a reactivate
// still cannot start from `SUSPENDING`, in both cases because the states differ AND the machine has
// no edge. Nothing is written on either refusal.
//
// MUTATION PROOF: widen `resuming` to `true`, or to compare against the OTHER command's state, and
// this goes red.
test('the resume does not let one lifecycle command start from the other one is stuck in', async () => {
  for (const [stuckState, run] of [
    [
      'SUSPENDING',
      (service: TenancyService) =>
        service.reactivateTenant(TENANT_ID, { idempotencyKey: 'x-1', actorId: 'operator-b' }),
    ],
    [
      'REACTIVATING',
      (service: TenancyService) =>
        service.suspendTenant(TENANT_ID, { idempotencyKey: 'x-1', actorId: 'operator-b' }),
    ],
  ] as const) {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants, { lifecycleState: stuckState });
    const service = buildService(tenants, operations);

    await assert.rejects(
      () => run(service),
      (error: unknown) => {
        assert.equal(
          (error as { response?: { code?: string } }).response?.code,
          TENANCY_ERROR_CODES.lifecycleTransitionNotLegal,
          stuckState,
        );
        return true;
      },
      `${stuckState} must not admit the other command`,
    );
    assert.deepEqual(operations.documents, [], `${stuckState} must have enqueued nothing`);
  }
});

// A resume is still refused while something is actually driving the tenant — the in-flight guard is
// one step below the legality check and is untouched by it.
test('a resume is refused while a lifecycle operation is still in flight', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'SUSPENDING' });
  operations.insert({
    operationId: 'op-live',
    tenantId: TENANT_ID,
    idempotencyKey: 'stop-1',
    operationType: TENANCY_OPERATION_TYPES.tenantSuspend,
    state: TENANCY_OPERATION_STATES.running,
    actorId: 'operator-b',
  });
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => service.suspendTenant(TENANT_ID, { idempotencyKey: 'stop-2', actorId: 'operator-c' }),
    (error: unknown) => {
      assert.equal(
        (error as { response?: { code?: string } }).response?.code,
        TENANCY_ERROR_CODES.lifecycleOperationInFlight,
      );
      return true;
    },
  );
  assert.equal(operations.documents.length, 1);
});

/* ---------------------------------------------------------------------------------------------
 * ONE IDEMPOTENCY KEY, TWO DECISIONS, MONTHS APART.
 *
 * `{tenantId, operationType, idempotencyKey}` has no time bound: the same triple names a decision
 * taken today and one taken after the customer has paid and been reactivated. Measured before the
 * fix: the second call returned the FIRST operation, `state=SUCCEEDED`, so the console followed that
 * id and told the operator the customer was stopped while the tenant was `ACTIVE` and nothing had
 * been enqueued — and the audit row attributed the new decision to the old operator and the old
 * reason.
 * ------------------------------------------------------------------------------------------- */

// MUTATION PROOF: delete the settled-state branch from the replay in `openLifecycleOperation` and
// this goes red — the second suspend is answered `SUCCEEDED` over an `ACTIVE` tenant.
test('a key reused after the customer was reactivated is a conflict, not the old operation', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const { engine } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);

  await service.suspendTenant(TENANT_ID, {
    idempotencyKey: 'stop-1',
    actorId: 'operator-b',
    reason: 'lapsed in June',
  });
  await engine.runOnce(driveAt());
  assert.equal(tenants.documents[0].lifecycleState, 'SUSPENDED');

  await service.reactivateTenant(TENANT_ID, { idempotencyKey: 'go-1', actorId: 'operator-b' });
  await engine.runOnce(driveAt());
  assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');

  // The identical request again, months later. Nothing about it distinguishes it from a retry
  // EXCEPT that the operation it names has settled and its effect is no longer in force.
  await assert.rejects(
    () =>
      service.suspendTenant(TENANT_ID, {
        idempotencyKey: 'stop-1',
        actorId: 'operator-b',
        reason: 'lapsed in June',
      }),
    (error: unknown) => {
      assert.equal(
        (error as { response?: { code?: string } }).response?.code,
        TENANCY_ERROR_CODES.idempotencyKeyConflict,
      );
      return true;
    },
  );
  assert.equal(tenants.documents[0].lifecycleState, 'ACTIVE');
  assert.equal(
    operations.documents.filter(
      (document) => document.operationType === TENANCY_OPERATION_TYPES.tenantSuspend,
    ).length,
    1,
    'no second suspend operation may exist, and the first must not be re-reported as this one',
  );
});

// The other half, and it is the audit-integrity one: a DIFFERENT operator, or a different reason,
// reusing a key is not retrying the first operator's decision. Refused before the store is asked
// anything else, so the second operator mints a new key and gets an operation of their own.
//
// MUTATION PROOF: delete the fingerprint comparison from the replay branch and this goes red.
test('a key reused by a different operator or for a different reason is a conflict', async () => {
  for (const second of [
    { idempotencyKey: 'stop-1', actorId: 'operator-c', reason: 'lapsed in June' },
    { idempotencyKey: 'stop-1', actorId: 'operator-b', reason: 'fraud' },
    { idempotencyKey: 'stop-1', actorId: 'operator-b' },
  ]) {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants);
    const service = buildService(tenants, operations);
    await service.suspendTenant(TENANT_ID, {
      idempotencyKey: 'stop-1',
      actorId: 'operator-b',
      reason: 'lapsed in June',
    });

    await assert.rejects(
      () => service.suspendTenant(TENANT_ID, second),
      (error: unknown) => {
        assert.equal(
          (error as { response?: { code?: string } }).response?.code,
          TENANCY_ERROR_CODES.idempotencyKeyConflict,
          JSON.stringify(second),
        );
        return true;
      },
      `${JSON.stringify(second)} must be a conflict`,
    );
    assert.equal(operations.documents.length, 1);
    assert.equal(operations.documents[0].actorId, 'operator-b');
    assert.equal(operations.documents[0].reason, 'lapsed in June');
  }
});

// AND THE RETRY STILL WORKS, which is the property the two rules above must not break. The same
// operator resending the same request gets the same operation back — while it is running, and after
// it has succeeded and the tenant is still where it left them.
//
// MUTATION PROOF: fingerprint the tenant's lifecycle state at open time (the obvious "time bound",
// and the reason it is NOT used) and the mid-flight half of this goes red: the state has moved to
// SUSPENDING under the retry.
test('a genuine retry is still answered with its own operation, in flight and after it settles', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const { engine } = buildEngine(tenants, operations);
  const service = buildService(tenants, operations);
  const request = { idempotencyKey: 'stop-1', actorId: 'operator-b', reason: 'lapsed' };

  const first = await service.suspendTenant(TENANT_ID, request);
  assert.equal((await service.suspendTenant(TENANT_ID, request)).operationId, first.operationId);

  // MID-FLIGHT, and the state is moved by hand rather than by a partial drive because `runOnce`
  // walks the whole table in one call — there is no seam between the two steps to retry inside.
  // This is the state a real retry arriving a second late would find: the tenant has left `ACTIVE`,
  // which is where it was when the key was accepted.
  tenants.documents[0].lifecycleState = 'SUSPENDING';
  assert.equal((await service.suspendTenant(TENANT_ID, request)).operationId, first.operationId);
  tenants.documents[0].lifecycleState = 'ACTIVE';

  await engine.runOnce(driveAt());
  assert.equal(tenants.documents[0].lifecycleState, 'SUSPENDED');
  const afterSettling = await service.suspendTenant(TENANT_ID, request);
  assert.equal(afterSettling.operationId, first.operationId);
  assert.equal(afterSettling.state, 'SUCCEEDED');
  assert.equal(operations.documents.length, 1);
});

// A key whose operation FAILED is answered with that failure, not with a conflict. It is honestly
// what became of this request, and the operator's way forward is a new key — which the resume test
// above proves works.
test('a key whose operation failed is answered with the failure, not with a conflict', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const disagreeing = engineWithCatalogReading(tenants, operations, async () => null);
  const service = buildService(tenants, operations);
  const request = { idempotencyKey: 'stop-1', actorId: 'operator-b' };
  const first = await service.suspendTenant(TENANT_ID, request);

  await driveToSettlement(disagreeing, operations);
  assert.equal(operations.documents[0].state, TENANCY_OPERATION_STATES.failed);

  const replay = await service.suspendTenant(TENANT_ID, request);
  assert.equal(replay.operationId, first.operationId);
  assert.equal(replay.state, 'FAILED');
});
