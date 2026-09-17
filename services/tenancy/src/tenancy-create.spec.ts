import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  planCatalogueSchema,
  type PlanCatalogue,
  type TenancyTenantCreateInput,
} from '@veyviz/contracts';
import type { Model } from 'mongoose';
import type { TenantCreateRequestEntity } from './models/tenant-create-request.model';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import { TENANT_ID_PATTERN, type TenantEntity } from './models/tenant.model';
import { EMPTY_PLAN_CATALOGUE } from './entitlements/plan-catalogue';
import { D15_MIGRATION_MODULE_SETS } from './entitlements/tenant-modules';
import { TENANCY_ERROR_CODES, TenancyService, normalizeCreateInput } from './tenancy.service';
import { TENANCY_OPERATION_STATES, TENANCY_OPERATION_TYPES } from './tenant-operation.engine';
import {
  createRequestCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeCollection,
} from './testing/fake-mongo';

/**
 * A catalogue entry an operator could actually supply, at the one field these tests care about.
 * Parsed by the contract's own schema so a fixture cannot assert against a shape the product would
 * refuse to load.
 */
function plan(planId: string, catalogueRevision: number) {
  return planCatalogueSchema.parse([
    {
      planId,
      catalogueRevision,
      displayName: 'Fixture plan',
      entitlements: {
        capabilities: ['dashboard'],
        cameraHours: { kind: 'capped', hours: 100, window: { unit: 'month', count: 1 } },
      },
      commercialTerms: {
        billingCadence: 'monthly',
        amountMinor: 100000,
        currency: 'INR',
        gstInvoicing: {
          treatment: 'exclusive',
          rateBasisPoints: 1800,
          invoicePolicyRef: 'fixture-invoice-policy',
        },
      },
      renewalFailurePolicy: {
        resolution: 'captured_for_later_billing_lifecycle_lane',
        gracePeriodHours: 0,
        degradationWindowHours: 0,
        degradedEntitlements: {
          capabilities: [],
          cameraHours: { kind: 'capped', hours: 0, window: { unit: 'month', count: 1 } },
        },
      },
    },
  ]);
}

/**
 * The default catalogue every create test runs against, and the reason there IS one now.
 *
 * `build()` used to default to no catalogue, which was only possible while an unconfigured cell
 * still accepted creates. It no longer does — that exemption stamped `planRevision: 0` on a tenant
 * no later deployment could ever match, consuming its slug for good — so a cell that can create a
 * tenant is a cell with a catalogue, and the fixture says so instead of testing a state the product
 * refuses. The one test that cares about the empty case supplies it explicitly.
 */
const DEFAULT_CATALOGUE = [
  ...plan('premium-shared', 1),
  // `basic-shared` is here because several tests vary the plan to prove a DIFFERENT property — that
  // a changed field makes a request a different one. Leaving it out of the catalogue would make
  // those tests pass on the catalogue refusal instead of the conflict they exist to assert, which
  // is a green test over the wrong reason.
  ...plan('basic-shared', 1),
] as PlanCatalogue;

function build(catalogue: PlanCatalogue = DEFAULT_CATALOGUE): {
  service: TenancyService;
  tenants: FakeCollection;
  operations: FakeCollection;
  createRequests: FakeCollection;
} {
  const tenants = tenantCollection();
  const operations = operationCollection();
  const createRequests = createRequestCollection();
  return {
    service: new TenancyService(
      fakeModel(tenants) as unknown as Model<TenantEntity>,
      fakeModel(operations) as unknown as Model<TenantOperationEntity>,
      fakeModel(createRequests) as unknown as Model<TenantCreateRequestEntity>,
      catalogue,
    ),
    tenants,
    operations,
    createRequests,
  };
}

function conflictCode(error: unknown): string | undefined {
  return (error as { response?: { code?: string } }).response?.code;
}

function input(overrides: Partial<TenancyTenantCreateInput> = {}): TenancyTenantCreateInput {
  return {
    tenantId: 'platform',
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    planId: 'premium-shared',
    adminEmail: 'admin@acme-corp.example',
    idempotencyKey: 'key-1',
    actorId: 'operator-a',
    ...overrides,
  };
}

// THE TYPO THAT USED TO BRICK A CUSTOMER PERMANENTLY, refused where a human can still see it.
//
// Before this, `planId` was accepted as any non-empty token. The mistake was discovered five steps
// later inside `iam.tenant.bootstrap-roles`, as a resolver refusal IAM reports as terminal — and a
// FAILED operation is one the claim query never selects again, so correcting the plan afterwards
// moved nothing. The slug and the idempotency key had already been consumed, so the corrected
// request could not even be re-issued under the same name.
//
// MUTATION PROOF: delete the `requireCataloguedPlan` call and this goes red with a 202.
test('a plan this deployment does not sell is refused at the door, not five steps later', async () => {
  const { service, tenants, operations, createRequests } = build(plan('premium-shared', 1));

  await assert.rejects(
    () => service.createTenant(input({ planId: 'premium-shred' })),
    (error: unknown) => {
      assert.equal(conflictCode(error), TENANCY_ERROR_CODES.planNotInCatalogue);
      return true;
    },
  );

  // NOTHING was written. The refusal has to land before `claimIdempotencyKey`, or the caller's key
  // is durably poisoned by a request that produced no tenant and the corrected retry fingerprints
  // differently.
  assert.deepEqual(tenants.documents, []);
  assert.deepEqual(operations.documents, []);
  assert.deepEqual(createRequests.documents, []);
});

// WHICH VERSION OF THE PLAN THE CUSTOMER WAS SOLD, recorded on the aggregate at the door. Without
// this stamp `planId` alone selects the catalogue entry forever, so editing that entry in place
// re-entitles every existing tenant on the plan with nothing recording that it happened.
//
// MUTATION PROOF: drop `planRevision` from the minted document and this goes red at 0.
test('the create stamps the catalogue revision the customer was actually sold', async () => {
  const { service, tenants } = build(plan('premium-shared', 7));

  await service.createTenant(input());

  assert.equal(tenants.documents[0].planRevision, 7);
});

// THE COMPOSITION, AT THE DOOR (D15). The boot sweep only ever sees rows that ALREADY have no
// module set, so without this the modules only ever reached tenants that predated D15 — and every
// customer created afterwards resolved base tools plus tier attributes alone.
//
// `bootstrap-iam-roles` runs inside this same create, so a `business` customer without a
// composition had `prod.admin` and `prod.viewer` derived from 9 capabilities instead of 12 — no
// Analytics, no Number-plate, no Watchlist. The next pod restart wrote the modules onto the row,
// stamped `d15_tier_migration` — a false statement about a customer created after D15.
//
// CORRECTED, AND IN THE CUSTOMER'S FAVOUR. This used to say "it is not a delay, it is permanent
// divergence ... no repair ever opened and Keycloak kept the short roles", reasoning from
// `roleRepairIdempotencyKey()` digesting an unchanged pack catalogue. The digest does not decide
// it: the unique key is `{tenantId, operationType, idempotencyKey}`, and a tenant that reached
// ACTIVE after the last sweep has NO ROW for that key — so the next pod start opens one, and it
// converges the role back to full with nobody pressing anything. It IS a delay: one restart, which
// can be days away, with nothing telling the customer why their screens are missing.
//
// MUTATION PROOF: delete the `defaultModuleSet` spread from `mintOrAdoptDraft` and this goes red
// with `moduleSet` undefined.
test('a customer created after D15 is composed at the door, from the plan default', async () => {
  const { service, tenants } = build(plan('business', 1));

  await service.createTenant(input({ planId: 'business' }));

  const [row] = tenants.documents;
  assert.deepEqual(row.moduleSet, [...D15_MIGRATION_MODULE_SETS.business]);
  assert.equal(row.moduleRevision, 1);
  // `plan_default`, not `d15_tier_migration` and not `operator_composed`. This customer inherited
  // nothing and nobody chose this set on a screen that does not exist yet; the platform applied the
  // plan's default because they are uncomposed, and an operator needs to read that as a default
  // waiting to be replaced rather than as a sale.
  assert.equal(row.moduleSetOrigin, 'plan_default');
});

// A NEGOTIATED PLAN IS LEFT UNCOMPOSED, exactly as the boot sweep leaves it. Absent means "nobody
// has composed this customer"; `[]` would record a decision to sell them nothing, on a plan whose
// terms live outside this repository entirely.
test('a plan the composition table has never heard of is created uncomposed, not composed empty', async () => {
  const { service, tenants } = build(plan('bespoke-annual', 1));

  await service.createTenant(input({ planId: 'bespoke-annual' }));

  const [row] = tenants.documents;
  assert.equal(row.moduleSet, undefined);
  assert.equal(row.moduleSetOrigin, undefined);
});

/**
 * A DRAFT the create ADOPTS instead of minting, which is the side door the create-time composition
 * left open and the reason this pair exists.
 *
 * The mint is `tenantModel.create`, and it was the only write carrying the composition. Adoption
 * takes a completely different path — a duplicate-key on the slug, then `findOne`, then `return
 * held` — so a DRAFT minted before this release and resumed after it reached `bootstrap-iam-roles`
 * with no `moduleSet` at all. IAM then derived the tenant's roles from the short capability list,
 * the tenant went ACTIVE, and the next pod's boot sweep composed the row and stamped it
 * `d15_tier_migration`, opening no repair — because `roleRepairIdempotencyKey()` digests the pack
 * catalogue, which nothing here touches. The row ends up looking composed while Keycloak keeps the
 * short roles, which is worse than an uncomposed row: an uncomposed row is visibly uncomposed.
 *
 * The seeded row is exactly what an interrupted create leaves: a DRAFT holding the slug, carrying
 * the create's own idempotency key and the same five identity-bearing fields the fingerprint is
 * taken over, with no operation row behind it.
 *
 * MUTATION PROOF: delete the `composeAdoptedDraft` call from `mintOrAdoptDraft` and this goes red
 * with `moduleSet` undefined.
 */
function interruptedDraft(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState: 'DRAFT',
    planId: 'business',
    adminEmail: 'admin@acme-corp.example',
    planRevision: 1,
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    createIdempotencyKey: 'key-1',
    ...overrides,
  };
}

test('a DRAFT left by an interrupted create is composed when the retry adopts it', async () => {
  const { service, tenants } = build(plan('business', 1));
  // No `moduleSet` — this row predates D15's create-time composition, which is the whole case.
  tenants.insert(interruptedDraft());

  await service.createTenant(input({ planId: 'business' }));

  assert.equal(tenants.documents.length, 1, 'the create adopted the DRAFT rather than minting one');
  const [row] = tenants.documents;
  assert.deepEqual(row.moduleSet, [...D15_MIGRATION_MODULE_SETS.business]);
  assert.equal(row.moduleRevision, 1);
  // `plan_default`, exactly as the mint stamps: this customer inherited nothing, and nobody has
  // composed them on a screen. `d15_tier_migration` here would be a false statement about a row the
  // create itself is finishing.
  assert.equal(row.moduleSetOrigin, 'plan_default');
});

// A COMPOSED DRAFT IS ADOPTED WITHOUT BEING RESTAMPED. This is the ordinary sequential case — the
// composition was already on the row when the adopt read it — and it is NOT a control on the
// compare-and-set, which is what the annotation here used to claim.
//
// CORRECTED: the claim was "drop the filter predicate OR drop the `held.moduleSet !== undefined`
// short-circuit and this goes red". Measured, both survived alone; only dropping BOTH reddened it,
// because the pre-check returned before the update was ever issued, so this fixture could not reach
// the compare-and-set at all. The pre-check is now deleted (see `composeAdoptedDraft`) and the
// interleave below is what pins the predicate and the `modifiedCount` check, each on its own.
//
// MUTATION PROOF: make the update unconditional — drop `moduleSet: { $exists: false }` — and this
// goes red, now that nothing short-circuits ahead of it.
test('adopting a DRAFT that is already composed leaves the composition alone', async () => {
  const { service, tenants } = build(plan('business', 1));
  tenants.insert(
    interruptedDraft({
      moduleSet: ['lnpr'],
      moduleRevision: 4,
      moduleSetOrigin: 'operator_composed',
    }),
  );

  await service.createTenant(input({ planId: 'business' }));

  const [row] = tenants.documents;
  assert.deepEqual(row.moduleSet, ['lnpr']);
  assert.equal(row.moduleRevision, 4);
  assert.equal(row.moduleSetOrigin, 'operator_composed');
});

/**
 * THE GENUINE INTERLEAVE — a composition that lands BETWEEN the adopt's `findOne` and its update —
 * and the only fixture that can reach the `modifiedCount` check.
 *
 * The test above cannot: its `held` is read from the collection, so a composed row yields a composed
 * `held` and the two readings agree. Here they disagree exactly as they do when a second pod or the
 * boot sweep writes in that window: `held` is uncomposed, the stored row is already composed.
 *
 * `composeAdoptedDraft` is driven directly, and that is deliberate rather than lazy. The claim being
 * pinned is about the RETURNED entity — "it claims only what it wrote" — and `mintOrAdoptDraft`'s
 * caller reads nothing off that entity but `id`, so the claim is unobservable from `createTenant`.
 * Widening a return nobody needs, purely so a test could see it, would be the worse trade.
 *
 * MUTATION PROOF: replace `if (composed.modifiedCount === 0) return held;` with `void composed;` and
 * this goes red — the method then hands back a `plan_default` composition it did not write, over a
 * row an operator had composed by hand.
 */
type AdoptedDraftComposer = {
  composeAdoptedDraft(
    held: TenantEntity,
    defaultModuleSet: readonly string[] | undefined,
  ): Promise<TenantEntity>;
};

test('an adopt that loses the compose race returns the row it read, not the one it wanted', async () => {
  const { service, tenants } = build(plan('business', 1));
  // What the stored row says by the time the update runs.
  tenants.insert(
    interruptedDraft({
      moduleSet: ['lnpr'],
      moduleRevision: 4,
      moduleSetOrigin: 'operator_composed',
    }),
  );
  // What the adopt's `findOne` read a moment earlier.
  const held = interruptedDraft() as unknown as TenantEntity;

  const returned = await (service as unknown as AdoptedDraftComposer).composeAdoptedDraft(held, [
    ...D15_MIGRATION_MODULE_SETS.business,
  ]);

  assert.equal(returned.moduleSet, undefined);
  assert.equal(returned.moduleSetOrigin, undefined);
  // And the loser wrote nothing, which is the predicate's half of the same interleave.
  const [row] = tenants.documents;
  assert.deepEqual(row.moduleSet, ['lnpr']);
  assert.equal(row.moduleSetOrigin, 'operator_composed');
});

// AN UNCONFIGURED CELL IS A REFUSAL TOO, and this test is the inverse of the one it replaces.
//
// The old behaviour — accept, stamp `planRevision: 0` — was defended as "unchanged, and the saga
// parks at the entitlement read instead". Parking sounds recoverable and here it is not:
// `catalogueRevision` is a positive integer, so a tenant stamped 0 can never match an entry no
// matter what is deployed afterwards. It parks for ever, and its slug and idempotency key are spent,
// so it cannot even be re-created under its own name. Accepting was the more destructive answer.
//
// Refused before the first write, so NOTHING is consumed and the identical request succeeds once a
// catalogue is deployed. That is asserted here, not just the refusal, because "recoverable" is the
// whole claim.
test('a cell with no plan catalogue refuses the create outright, consuming nothing', async () => {
  const { service, tenants, operations, createRequests } = build(EMPTY_PLAN_CATALOGUE);

  await assert.rejects(
    () => service.createTenant(input()),
    (error: unknown) =>
      (error as { response?: { code?: string } }).response?.code ===
      'tenancy_plan_catalogue_not_configured',
  );

  assert.equal(tenants.documents.length, 0);
  assert.equal(operations.documents.length, 0);
  assert.equal(createRequests.documents.length, 0);
});

test('the same request succeeds unchanged once a catalogue is deployed', async () => {
  const unconfigured = build(EMPTY_PLAN_CATALOGUE);
  await assert.rejects(() => unconfigured.service.createTenant(input()));

  // Same slug, same idempotency key, same actor — nothing about the request had to change.
  const { service, tenants } = build();
  const accepted = await service.createTenant(input());

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(tenants.documents[0].planRevision, 1);
});

// THE OTHER DIRECTION, AND IT IS WHY THE BOUND SITS BELOW THE REPLAY LOOKUP RATHER THAN AT THE TOP.
//
// The catalogue is deployment configuration, so it moves under operations that are already running.
// With the check first, a caller retrying a create this service had ALREADY ACCEPTED was answered
// with a 400 naming a plan question — over an operation sitting at step 1, provisioning. The honest
// answer to "did you take my create" is the operation, and it does not depend on what the catalogue
// says now.
//
// The refusal tests above are the other half of the same placement and re-prove it: the bound still
// runs before `claimIdempotencyKey`, so a genuinely new create with a bad plan still writes nothing.
//
// MUTATION PROOF: move `requireCataloguedPlan` back above `findCreateOperation` and this goes red
// with `tenancy_plan_not_in_catalogue`.
test('a replayed create is answered with its operation after its plan leaves the catalogue', async () => {
  const { service, tenants, operations, createRequests } = build();
  const accepted = await service.createTenant(input());

  // The deploy that dropped the entry: same store, same rows, a catalogue that no longer sells it.
  const afterDeploy = new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(createRequests) as unknown as Model<TenantCreateRequestEntity>,
    plan('basic-shared', 1),
  );

  assert.deepEqual(await afterDeploy.createTenant(input()), accepted);
  assert.equal(tenants.documents.length, 1, 'never a second tenant');
  assert.equal(operations.documents.length, 1, 'never a second operation');
});

test('create accepts immediately: it returns the 202 body and runs no step', async () => {
  const { service, tenants, operations } = build();

  const accepted = await service.createTenant(input());

  assert.deepEqual(Object.keys(accepted).sort(), ['operationId', 'state', 'tenantId']);
  assert.match(accepted.tenantId, TENANT_ID_PATTERN);
  assert.match(accepted.operationId, TENANT_ID_PATTERN);
  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);

  // The aggregate exists and is DRAFT — nothing has been provisioned.
  assert.equal(tenants.documents.length, 1);
  assert.equal(tenants.documents[0].lifecycleState, 'DRAFT');
  assert.equal(tenants.documents[0].slug, 'acme-corp');
  assert.equal(tenants.documents[0].createdBy, 'operator-a');
  // The saga runs in another process on a later poll, so the aggregate is the ONLY place the
  // dispatch step can find the human this tenant is for. A create that accepted an address and did
  // not store it would be a tenant nobody is ever invited to.
  //
  // MUTATION PROOF: delete `adminEmail: intent.adminEmail` from `mintOrAdoptDraft` and this goes
  // red — the create still succeeds and `dispatch-invitation` fails with `admin_email_absent`.
  assert.equal(tenants.documents[0].adminEmail, 'admin@acme-corp.example');

  const operation = operations.documents[0];
  assert.equal(operation.operationType, TENANCY_OPERATION_TYPES.tenantCreate);
  assert.equal(operation.state, TENANCY_OPERATION_STATES.pending);
  assert.deepEqual(operation.stepResults, [], 'accepting is not executing');
  assert.equal(operation.attemptCount, 0);
  assert.equal(operation.claimOwner, undefined);
  // Due now, or the engine's `nextAttemptAt: { $lte: now }` claim would never match it.
  assert.ok(operation.nextAttemptAt instanceof Date);
});

// MUTATION PROOF: delete the `findCreateOperation` fast path at the top of `createTenant` and this
// goes red — the second call mints a second tenant, a second realm name and a second operation.
test('a duplicate create with the same idempotency key returns the SAME operation', async () => {
  const { service, tenants, operations } = build();

  const first = await service.createTenant(input());
  const second = await service.createTenant(input());

  assert.deepEqual(second, first);
  assert.equal(tenants.documents.length, 1, 'never a second tenant');
  assert.equal(operations.documents.length, 1, 'never a second operation');
});

// The executed counterexample: the read scope and the unique-index scope disagreed, so one key
// reused for a DIFFERENT slug minted a second tenant AND reported the first one's id back — the
// caller was told its create had been accepted, and what had been accepted was somebody else's.
//
// MUTATION PROOF (ii): delete the fingerprint comparison in `acceptedIfSameRequest` (return
// `acceptedFrom(operation)` unconditionally) and this goes red: two tenants, and the second call
// answers with the first tenant's id.
test('one idempotency key reused for a different request is a conflict, not a second tenant', async () => {
  const { service, tenants, operations } = build();

  const first = await service.createTenant(input());

  for (const different of [
    { slug: 'globex-corp' },
    { displayName: 'Acme Corporation' },
    { planId: 'basic-shared' },
    { dataRegion: 'europe-west1' },
    { isolationTier: 'dedicated-cell' },
  ]) {
    await assert.rejects(
      () => service.createTenant(input(different)),
      (error: unknown) => {
        const body = (error as { response?: { code?: string } }).response;
        assert.equal(body?.code, TENANCY_ERROR_CODES.idempotencyKeyConflict);
        assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
        return true;
      },
      JSON.stringify(different),
    );
  }

  assert.equal(tenants.documents.length, 1, 'never a second tenant');
  assert.equal(operations.documents.length, 1);
  assert.deepEqual(await service.createTenant(input()), first, 'the real retry still resolves');
});

// The fingerprint covers what gets BUILT, and nothing else. A second operator retrying the same
// create, or the same operator typing a different reason, is the same request.
test('a retry by a different actor, or with a different reason, is still the same request', async () => {
  const { service, operations } = build();

  const first = await service.createTenant(input({ reason: 'onboarding' }));
  const retried = await service.createTenant(input({ actorId: 'operator-b', reason: 'again' }));

  assert.deepEqual(retried, first);
  assert.equal(operations.documents.length, 1);
});

test('a different idempotency key for the same slug is a conflict, not a second tenant', async () => {
  const { service, tenants, operations } = build();

  await service.createTenant(input({ idempotencyKey: 'key-1' }));
  await assert.rejects(
    () => service.createTenant(input({ idempotencyKey: 'key-2' })),
    (error: unknown) => {
      const body = (error as { response?: { code?: string } }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.slugTaken);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );
  assert.equal(tenants.documents.length, 1);
  assert.equal(operations.documents.length, 1);
});

test('two concurrent creates that both miss the read still produce one operation', async () => {
  const { service, tenants, operations } = build();

  const [a, b] = await Promise.all([service.createTenant(input()), service.createTenant(input())]);

  assert.deepEqual(a, b, 'the loser of the unique-index race re-reads the winner');
  assert.equal(tenants.documents.length, 1);
  assert.equal(operations.documents.length, 1);
});

// C2. The executed double-execute, which is not an orphan: two creates for DIFFERENT slugs sharing
// ONE idempotency key. Both miss the operation read, both pass slug uniqueness (the slugs differ),
// and both pass the tenant-scoped operation index (the tenant ids differ) — so both mint a tenant
// and both go on to provision a real Keycloak realm. One caller promise, two tenants, and neither
// caller is told anything is wrong.
//
// The fix is that the KEY is claimed first, on `tenant_create_requests`, where it may be globally
// unique because that row holds no tenant data.
//
// MUTATION PROOF (ii): drop the global uniqueness — build the harness with
// `new FakeCollection([], { schemaVersion: 1 })` in `createRequestCollection`, or delete the
// `claimIdempotencyKey` call from `createTenant` — and this goes red: two tenants, two operations,
// and both callers accepted.
test('two different slugs racing on one idempotency key mint one tenant, never two', async () => {
  const { service, tenants, operations, createRequests } = build();

  const settled = await Promise.allSettled([
    service.createTenant(input({ slug: 'acme-corp' })),
    service.createTenant(input({ slug: 'globex-corp' })),
  ]);

  const refused = settled.filter((outcome) => outcome.status === 'rejected');
  assert.equal(
    settled.filter((outcome) => outcome.status === 'fulfilled').length,
    1,
    'exactly one create may be accepted under one key',
  );
  assert.equal(refused.length, 1);
  assert.equal(
    conflictCode((refused[0] as PromiseRejectedResult).reason),
    TENANCY_ERROR_CODES.idempotencyKeyConflict,
    'the loser is refused against the winner, not left to guess',
  );

  assert.equal(tenants.documents.length, 1, 'never a second tenant, and never a second realm name');
  assert.equal(operations.documents.length, 1, 'never a second operation to drive it');
  assert.equal(createRequests.documents.length, 1, 'the key is claimed exactly once, globally');
});

// C3. The crash gap the fingerprint could not see, because the row that CARRIES the fingerprint is
// the operation and the crash happens before it exists. The tenant insert landed, the process
// died, and the retry quotes the same key with a changed display name (or plan, region or tier).
// Adoption keyed on the idempotency key alone hands back the DRAFT built from the OLD values and
// then records the NEW fingerprint on the operation: the engine provisions one thing while the
// timeline claims another, and no later check can tell.
//
// MUTATION PROOF (iii): delete the `createRequestFingerprint(held) === fingerprint` comparison in
// `mintOrAdoptDraft` and this goes red — the stale DRAFT is adopted, an operation attaches to it,
// and the caller is told its changed request was accepted.
test('an orphaned DRAFT is adopted only by a request that still describes it', async () => {
  for (const changed of [
    { displayName: 'Acme Corporation' },
    { planId: 'basic-shared' },
    { dataRegion: 'europe-west1' },
    { isolationTier: 'dedicated-cell' },
    // The administrator's address is in the fingerprint for the same reason the four above are:
    // it changes what gets built. A key reused with a second address would otherwise be answered
    // with the first operation, and the caller would be told its create was accepted while a
    // different human was mailed a credential-equivalent link.
    //
    // MUTATION PROOF: remove `intent.adminEmail ?? null` from `createRequestFingerprint` and this
    // case alone goes red — the stale draft is adopted and the second address is silently dropped.
    { adminEmail: 'someone-else@acme-corp.example' },
  ]) {
    const { service, tenants, operations } = build();
    tenants.insert({
      id: '55555555-5555-4555-8555-555555555555',
      slug: 'acme-corp',
      displayName: 'Acme Corp',
      lifecycleState: 'DRAFT',
      planId: 'premium-shared',
      // Matches the default `input()` exactly, so the ONLY difference between the stored draft and
      // the retried request is whatever `changed` names. Without it every case in the loop would
      // pass on the missing address instead of on the field it is about.
      adminEmail: 'admin@acme-corp.example',
      dataRegion: 'asia-south1',
      isolationTier: 'shared-cell',
      supportAccessPolicy: 'approval-required',
      retentionPolicy: 'standard-30d',
      createdBy: 'operator-a',
      createIdempotencyKey: 'key-1',
    });

    await assert.rejects(
      () => service.createTenant(input(changed)),
      (error: unknown) => {
        assert.equal(conflictCode(error), TENANCY_ERROR_CODES.idempotencyKeyConflict);
        return true;
      },
      JSON.stringify(changed),
    );
    assert.equal(tenants.documents.length, 1, 'the stale draft is left exactly as it was');
    assert.equal(tenants.documents[0].displayName, 'Acme Corp');
    assert.equal(
      operations.documents.length,
      0,
      'nothing may be driven under an intent the aggregate does not match',
    );
  }
});

// The crash this covers: the tenant insert landed, the process died, the operation insert never
// ran. Without adoption the slug is held forever by a DRAFT row and every retry of the same
// create fails `slug_taken` until a human deletes it by hand.
test('an interrupted create is resumed by adopting its orphaned DRAFT tenant', async () => {
  const { service, tenants, operations } = build();
  tenants.insert({
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState: 'DRAFT',
    planId: 'premium-shared',
    // The orphan is only adoptable by a request that still DESCRIBES it, and the administrator's
    // address is now part of that description — see `createRequestFingerprint`. A DRAFT minted
    // before this field existed is therefore no longer adoptable by a create that names one, which
    // is the correct answer (they are different requests) and is asserted below.
    adminEmail: 'admin@acme-corp.example',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    createIdempotencyKey: 'key-1',
  });

  const accepted = await service.createTenant(input());

  assert.equal(accepted.tenantId, '22222222-2222-4222-8222-222222222222');
  assert.equal(tenants.documents.length, 1, 'the orphan is adopted, not duplicated');
  assert.equal(operations.documents.length, 1);
});

/**
 * ROUND-1 HIGH 2: the DRAFT that predates the administrator field, and the ONLY way out of it.
 *
 * Putting the address in the fingerprint is right — the alternative answers a key reused with a
 * second address by inviting the first human — but it changes the digest of every create that was
 * already stored. A DRAFT minted before the field existed has NO working retry: the same key is
 * refused at `claimIdempotencyKey` against the pre-change digest, and a new key cannot adopt the
 * DRAFT because `createIdempotencyKey` no longer matches, so it loses to slug uniqueness instead.
 *
 * NO MIGRATION IS BUILT, AND THE REASON IS A MEASUREMENT RATHER THAN A JUDGEMENT — see the note in
 * `createRequestFingerprint`. On 2026-08-12 the only environment running this service held zero
 * rows in all three collections, and the only writer route was refused before it reached tenancy.
 * A backfill for a row that cannot exist is dead code that the next reader has to treat as
 * load-bearing.
 *
 * So what this pins is the two properties that make the absence of a migration honest: both
 * refusals are LOUD (a 409 carrying a code an operator can act on, never a silent adoption of a
 * DRAFT built for a different request), and the recovery is a plain delete of two bookkeeping rows
 * rather than a repair. The recovery is EXECUTED here, so "delete these two rows" is proved rather
 * than asserted.
 *
 * MUTATION PROOF: make `claimIdempotencyKey` tolerate a stored fingerprint it cannot reproduce
 * (return instead of throwing when `claimed.requestFingerprint !== fingerprint`) and this goes red
 * at the first rejection — the pre-change DRAFT is adopted and the new administrator is silently
 * dropped, which is the outcome the fingerprint exists to prevent.
 */
test('a DRAFT minted before the administrator field existed is refused loudly, never adopted', async () => {
  const { service, tenants, operations, createRequests } = build();

  tenants.insert({
    id: '66666666-6666-4666-8666-666666666666',
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState: 'DRAFT',
    planId: 'premium-shared',
    // ABSENT, and that is the whole point of the fixture: this row was written by code that had no
    // such field. Every other DRAFT fixture in this file carries one.
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    createIdempotencyKey: 'key-1',
  });
  createRequests.insert({
    idempotencyKey: 'key-1',
    // The pre-change digest, reproduced rather than approximated: the same hash over the same five
    // identity fields, without the sixth. Any old value would exercise the same branch, but only
    // this one makes the test about the deploy boundary it is named for.
    requestFingerprint: createHash('sha256')
      .update(
        JSON.stringify(['acme-corp', 'Acme Corp', 'premium-shared', 'asia-south1', 'shared-cell']),
      )
      .digest('hex'),
  });

  // The same key, which is the only retry that used to work: refused at the claim, before the
  // aggregate is touched at all.
  await assert.rejects(
    () => service.createTenant(input()),
    (error: unknown) => {
      assert.equal(conflictCode(error), TENANCY_ERROR_CODES.idempotencyKeyConflict);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );
  // A fresh key: refused at the slug, because a DRAFT some other request minted is never adopted.
  await assert.rejects(
    () => service.createTenant(input({ idempotencyKey: 'key-2' })),
    (error: unknown) => {
      assert.equal(conflictCode(error), TENANCY_ERROR_CODES.slugTaken);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );

  assert.equal(tenants.documents.length, 1, 'the stale DRAFT is left exactly as it was');
  assert.equal(tenants.documents[0].adminEmail, undefined, 'and is never quietly stamped');
  assert.equal(operations.documents.length, 0, 'nothing may be driven under it');

  // THE RECOVERY, EXECUTED. Both rows are DRAFT-only bookkeeping — no realm, no catalog entry, no
  // users — so deleting them is a cleanup rather than a repair, and the create then runs whole.
  tenants.documents.length = 0;
  createRequests.documents.length = 0;

  const accepted = await service.createTenant(input());
  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(tenants.documents.length, 1);
  assert.equal(tenants.documents[0].adminEmail, 'admin@acme-corp.example');
  assert.equal(operations.documents.length, 1);
});

// The race the old adoption rule lost. "This DRAFT has no create operation yet" is equally true of
// a DRAFT that another create minted microseconds ago and has not finished writing its operation
// for, so a create with a DIFFERENT key could adopt a live create's tenant and drive it too.
//
// MUTATION PROOF: go back to adopting on the absence of a create operation (drop the
// `createIdempotencyKey` comparison in `mintOrAdoptDraft`) and this goes red — the second create
// adopts the first one's DRAFT and a second operation lands on one tenant.
test('a DRAFT minted by a different create is never adopted, even before its operation exists', async () => {
  const { service, tenants, operations } = build();
  tenants.insert({
    id: '44444444-4444-4444-8444-444444444444',
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState: 'DRAFT',
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    createIdempotencyKey: 'key-1',
  });

  await assert.rejects(
    () => service.createTenant(input({ idempotencyKey: 'key-2' })),
    (error: unknown) =>
      (error as { response?: { code?: string } }).response?.code === TENANCY_ERROR_CODES.slugTaken,
  );
  assert.equal(operations.documents.length, 0, 'no second operation may attach to that tenant');
});

test('a tenant past DRAFT is never adopted, however the slug matches', async () => {
  const { service, tenants } = build();
  tenants.insert({
    id: '33333333-3333-4333-8333-333333333333',
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState: 'ACTIVE',
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
  });

  await assert.rejects(
    () => service.createTenant(input()),
    (error: unknown) =>
      (error as { response?: { code?: string } }).response?.code === TENANCY_ERROR_CODES.slugTaken,
  );
});

test('a Mongo failure on create surfaces instead of reading as a duplicate', async () => {
  const tenants = tenantCollection();
  const model = fakeModel(tenants);
  model.create = async () => {
    throw new Error('MongoServerError: not primary');
  };
  const service = new TenancyService(
    model as unknown as Model<TenantEntity>,
    fakeModel(operationCollection()) as unknown as Model<TenantOperationEntity>,
    fakeModel(createRequestCollection()) as unknown as Model<TenantCreateRequestEntity>,
    // Supplied so the create reaches the Mongo failure this test is about. Without a catalogue it
    // is now refused at the door and the test would pass on the wrong refusal.
    DEFAULT_CATALOGUE,
  );

  await assert.rejects(() => service.createTenant(input()), /not primary/);
});

test('normalizeCreateInput refuses an intent that would become a realm nobody can rename', () => {
  const bad: Array<[Partial<TenancyTenantCreateInput>, RegExp]> = [
    [{ slug: 'Acme Corp' }, /DNS label/],
    [{ slug: '-acme' }, /DNS label/],
    [{ slug: 'acme_corp' }, /DNS label/],
    [{ slug: '' }, /DNS label/],
    [{ slug: 'a'.repeat(64) }, /DNS label/],
    // Round-3 verdict MEDIUM 3. `platform` is a legal DNS label and a legal slug, and is reserved
    // by everything downstream — so without this it is ACCEPTED here and dies unrecoverably several
    // steps later with the unique slug permanently taken. Checked on the NORMALISED value, which is
    // why the padded and upper-case spellings are in the table beside the bare one.
    [{ slug: 'platform' }, /reserved for the platform scope/],
    [{ slug: 'PLATFORM' }, /reserved for the platform scope/],
    [{ slug: '  platform  ' }, /reserved for the platform scope/],
    [{ displayName: '  ' }, /displayName/],
    [{ displayName: 'a'.repeat(201) }, /displayName must be at most 200 characters/],
    [{ planId: '' }, /planId/],
    // The first administrator. REQUIRED — a tenant nobody can sign in to is not a delivered
    // tenant, and IAM cannot invent an address (`delivery/contract-requests/l2-5.md` request 1).
    //
    // The grammar is deliberately no wider than IAM's own, which refuses anything that does not
    // match `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` with `invitation_invalid_email`. A strict producer
    // inside a lax consumer is what stops an address being accepted here, the slug being
    // permanently claimed, and the dispatch dying several steps later on the mailer's refusal.
    //
    // MUTATION PROOF: delete the `adminEmail` block from `normalizeCreateInput` and every case
    // below goes red — the address reaches the aggregate and the saga.
    [{ adminEmail: '   ' }, /adminEmail is required/],
    [{ adminEmail: 'not-an-address' }, /adminEmail must be an email address/],
    [{ adminEmail: 'no domain@example' }, /adminEmail must be an email address/],
    [{ adminEmail: 'two@@example.com' }, /adminEmail must be an email address/],
    // RFC 5321: 64 octets of local part, 254 for the whole address. Both are checked, and the
    // length check runs FIRST so an over-long address is refused as itself rather than as a
    // pattern miss.
    [
      // 64 + 1 + 200 + 4 = 269 characters, with a local part that is itself legal — so this case
      // can only be refused by the LENGTH bound, not by the pattern.
      { adminEmail: `${'a'.repeat(64)}@${'b'.repeat(200)}.com` },
      /adminEmail must be at most 254 characters/,
    ],
    [{ adminEmail: `${'a'.repeat(65)}@example.com` }, /adminEmail must be an email address/],
    // The two contact fields. OPTIONAL, so only a SUPPLIED value can be refused — the accepted
    // cases are their own test below, because "absent is fine" and "rubbish is refused" are
    // different claims and a table of refusals can only make the second one.
    //
    // MUTATION PROOF: delete the `contactPhone` block from `normalizeCreateInput` and the four
    // phone cases go red; delete the `businessAddress` bound and the address case goes red.
    [{ contactPhone: 'call the office' }, /contactPhone must be a phone number/],
    [{ contactPhone: '12345' }, /contactPhone must be a phone number/],
    // Punctuation only. It satisfies "characters a phone number is written with" and is not a phone
    // number, which is why the grammar counts digits rather than merely allowing them.
    [{ contactPhone: '------' }, /contactPhone must be a phone number/],
    // 33 characters of legal phone. Refused by the LENGTH bound, which is checked first so an
    // over-long number is refused as itself rather than as a grammar miss.
    [{ contactPhone: `+${'1'.repeat(32)}` }, /contactPhone must be at most 32 characters/],
    [{ businessAddress: 'a'.repeat(501) }, /businessAddress must be at most 500 characters/],
    [{ idempotencyKey: '   ' }, /idempotencyKey/],
    [{ actorId: '' }, /actorId/],
  ];
  for (const [overrides, message] of bad) {
    assert.throws(
      () => normalizeCreateInput(input(overrides)),
      (error: unknown) => {
        const body = (error as { response?: { code?: string; message?: string } }).response;
        assert.equal(body?.code, TENANCY_ERROR_CODES.invalidRequest);
        assert.match(body?.message ?? '', message);
        return true;
      },
      JSON.stringify(overrides),
    );
  }
});

// Round-3 verdict MEDIUM 1. The display-name bound lived ONLY on the schema, which is one write too
// late: `createTenant` claims the idempotency key globally on its FIRST write, and mongoose rejects
// the over-long name on the SECOND. The caller then owns a claimed key with no tenant, no operation
// and no cleanup writer — and the corrected retry fingerprints differently, so `claimIdempotencyKey`
// answers 409 forever. The key is durably poisoned and a new one has to be invented; that is a
// materially worse outcome than "a mongoose error instead of a 400", which is how the round-2
// ceiling described it.
//
// The ORDERING is the property under test, and `createRequests.documents.length === 0` is what
// proves it: the refusal happened before any write, not merely somewhere.
//
// DECLARED HARNESS CEILING: `fake-mongo` does not apply `maxlength`, so under the mutation below
// the create SUCCEEDS outright here where a real driver would reject at the schema and strand the
// claim. The mutation still reddens this test, and the real schema's own half of the bound is
// proved against the COMPILED schema in `models/tenant.model.spec.ts`. What no test in this repo
// proves is the stranded claim against a live MongoDB.
//
// MUTATION PROOF: delete the `displayName.length > TENANT_DISPLAY_NAME_MAX_LENGTH` check in
// `normalizeCreateInput` and this goes red at the first assertion with
// 'Missing expected rejection' — the over-long create is accepted and the key is consumed.
test('an over-long display name is refused before the idempotency key is claimed', async () => {
  const { service, tenants, operations, createRequests } = build();

  await assert.rejects(
    () => service.createTenant(input({ displayName: 'a'.repeat(201) })),
    (error: unknown) => {
      const body = (error as { response?: { code?: string; message?: string } }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.invalidRequest);
      assert.match(body?.message ?? '', /displayName must be at most 200 characters/);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 400);
      return true;
    },
  );

  assert.equal(createRequests.documents.length, 0, 'a refused request must not consume the key');
  assert.equal(tenants.documents.length, 0);
  assert.equal(operations.documents.length, 0);

  // THE POINT OF THE ORDERING: the caller fixes the name and the SAME key still works. Under the
  // old shape this call is a 409 against an orphan claim nobody can clear.
  const accepted = await service.createTenant(input({ displayName: 'a'.repeat(200) }));
  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(createRequests.documents.length, 1);
  assert.equal(tenants.documents.length, 1);
});

// Round-3 verdict MEDIUM 3, at the service rather than at the validator: nothing may be persisted.
// A reserved slug that got past the door leaves a DRAFT aggregate and an operation behind, and the
// slug is a unique index — so the failure is not just terminal, it is unrepeatable.
//
// MUTATION PROOF: delete the `slug === PLATFORM_TENANT_ID` check in `normalizeCreateInput` and this
// goes red at 'Missing expected rejection', with a DRAFT tenant named `platform` in the store.
test('a create naming the reserved platform slug persists nothing at all', async () => {
  const { service, tenants, operations, createRequests } = build();

  for (const reserved of ['platform', 'PLATFORM', '  platform  ']) {
    await assert.rejects(
      () => service.createTenant(input({ slug: reserved })),
      (error: unknown) => {
        assert.equal(conflictCode(error), TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
      reserved,
    );
  }

  assert.equal(tenants.documents.length, 0, 'never a DRAFT aggregate under the reserved realm');
  assert.equal(operations.documents.length, 0);
  assert.equal(createRequests.documents.length, 0, 'and never a consumed key either');
});

// The administrator's address is lower-cased for the same reason the slug is, and the reason is
// not cosmetic: IAM keys an invitation on the normalised address, so two creates spelling one
// human differently would otherwise be two invitations — and the second would read as a resend of
// the first, retiring a link somebody may already be holding.
//
// MUTATION PROOF: drop `.toLowerCase()` from the `adminEmail` line in `normalizeCreateInput` and
// this goes red.
test('normalizeCreateInput lowercases the administrator address and trims it', () => {
  const intent = normalizeCreateInput(input({ adminEmail: '  Admin@Acme-Corp.EXAMPLE  ' }));
  assert.equal(intent.adminEmail, 'admin@acme-corp.example');
});

test('normalizeCreateInput lowercases the slug and defaults region and tier', () => {
  const intent = normalizeCreateInput(input({ slug: 'ACME-CORP', reason: '  onboarding  ' }));
  assert.equal(intent.slug, 'acme-corp');
  assert.equal(intent.dataRegion, 'asia-south1');
  assert.equal(intent.isolationTier, 'shared-cell');
  assert.equal(intent.reason, 'onboarding');

  const explicit = normalizeCreateInput(
    input({ dataRegion: 'europe-west1', isolationTier: 'dedicated-cell' }),
  );
  assert.equal(explicit.dataRegion, 'europe-west1');
  assert.equal(explicit.isolationTier, 'dedicated-cell');

  assert.equal(
    Object.prototype.hasOwnProperty.call(normalizeCreateInput(input()), 'reason'),
    false,
    'an absent reason is absent, not present-and-empty',
  );
});

/* -------------------------------------------------------------------------------------------- *
 * The two contact fields (owner: "show the customer detail … including the phone number and
 * address"). Tenancy had never stored either, so the whole risk of this lane is that it breaks the
 * customers who have neither — every customer that exists today.
 * -------------------------------------------------------------------------------------------- */

// A real phone number written the way an operator actually types it. The grammar is deliberately
// permissive: nothing dials the number, so the only thing worth refusing is a value that is not a
// number at all, and refusing a legal spelling costs an operator a create.
//
// MUTATION PROOF: tighten `TENANT_CONTACT_PHONE_PATTERN` to E.164 (`/^\+[1-9][0-9]{7,14}$/`) and
// every case here except the first goes red.
test('the contact phone accepts the spellings people actually write', () => {
  for (const contactPhone of [
    '+919876543210',
    '+91 98765 43210',
    '044-2345 6789',
    '(044) 2345 6789',
    '+1 555.123.4567',
    '020 7946 0958',
  ]) {
    assert.equal(
      normalizeCreateInput(input({ contactPhone })).contactPhone,
      contactPhone,
      contactPhone,
    );
  }
});

// THE COMPATIBILITY CLAIM, AND IT IS THE ONE THAT MATTERS MOST. Every customer on every cell was
// created without these fields; a create that omits them has to keep working exactly as before.
//
// MUTATION PROOF: make either field required in `normalizeCreateInput` (`if (!contactPhone)
// invalid(...)`) and this goes red at 'Missing expected rejection' — inverted, the create throws.
test('a create with neither contact field is accepted and stores neither', async () => {
  const { service, tenants } = build();

  const accepted = await service.createTenant(input());

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  const stored = tenants.documents[0];
  assert.equal(
    Object.prototype.hasOwnProperty.call(stored, 'contactPhone'),
    false,
    'an unsupplied phone is absent, not an empty string',
  );
  assert.equal(Object.prototype.hasOwnProperty.call(stored, 'businessAddress'), false);
});

// A BLANK BOX IS ABSENT, NOT EMPTY. The create dialog sends what the operator left in the field, and
// `''` stored is a phone number the detail screen would render as a blank line — indistinguishable
// on screen from a number that failed to load.
//
// ASSERTED ON THE INTENT AS WELL AS ON THE DOCUMENT, and the first half is the one that can see a
// defect. `mintOrAdoptDraft` carries its OWN conditional spread, so an intent holding
// `contactPhone: ''` is dropped one layer later and the stored document looks correct while the
// normaliser is wrong. `reason` has had exactly that double guard since the create landed, which is
// why its own assertion is on the intent too. Found by a mutation, not by review: with the document
// assertion alone, making the normaliser's return unconditional left this test GREEN.
//
// MUTATION PROOF: change the two conditional spreads in `normalizeCreateInput`'s return to
// unconditional (`contactPhone,` / `businessAddress,`) and this goes red at the intent assertions.
// Delete the two conditional spreads in `mintOrAdoptDraft` and it goes red at the document ones.
test('a blank contact box is stored as absent rather than as an empty string', async () => {
  const intent = normalizeCreateInput(input({ contactPhone: '   ', businessAddress: '' }));
  assert.equal(Object.prototype.hasOwnProperty.call(intent, 'contactPhone'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(intent, 'businessAddress'), false);

  const { service, tenants } = build();

  await service.createTenant(input({ contactPhone: '   ', businessAddress: '' }));

  const stored = tenants.documents[0];
  assert.equal(Object.prototype.hasOwnProperty.call(stored, 'contactPhone'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(stored, 'businessAddress'), false);
});

// Trimmed and OTHERWISE UNTOUCHED. The line breaks in an address are how the customer's own post is
// addressed; re-flowing them would be this service editing a customer's address.
//
// MUTATION PROOF: add `.replace(/\s+/g, ' ')` to the `businessAddress` line in
// `normalizeCreateInput` and this goes red.
test('the create stores both contact fields on the aggregate, address newlines intact', async () => {
  const { service, tenants } = build();
  const businessAddress = '4th Floor, Prestige Tower\n12 MG Road\nBengaluru 560001';

  await service.createTenant(input({ contactPhone: '  +91 98765 43210  ', businessAddress }));

  assert.equal(tenants.documents[0].contactPhone, '+91 98765 43210');
  assert.equal(tenants.documents[0].businessAddress, businessAddress);
});

// PERSONAL DATA IS NEVER ECHOED BACK. This exception body is rendered wherever the create was called
// from — an operator's browser, a log a support engineer pastes — and the same rule already governs
// the adminEmail pattern refusal.
//
// MUTATION PROOF: change either message to interpolate the value (`contactPhone '${contactPhone}'
// must be…`) and this goes red.
test('a refused contact value is never quoted back in the refusal', () => {
  const secrets: Array<[Partial<TenancyTenantCreateInput>, string]> = [
    [{ contactPhone: 'ring 07700900123 after six' }, '07700900123'],
    [{ businessAddress: 'x'.repeat(400) + 'FLAT-9-BAKER-STREET' + 'y'.repeat(120) }, 'BAKER'],
  ];
  for (const [overrides, secret] of secrets) {
    assert.throws(
      () => normalizeCreateInput(input(overrides)),
      (error: unknown) => {
        const message = (error as { response?: { message?: string } }).response?.message ?? '';
        assert.equal(message.includes(secret), false, message);
        return true;
      },
      secret,
    );
  }
});

// NOT IN THE CREATE FINGERPRINT, and this is the test that says so rather than a comment.
//
// A phone number changes nothing the saga does — no step reads it, nothing is sent to it — so an
// operator who resends a create after correcting a typo'd number is RETRYING, and answering them
// with a 409 would poison their idempotency key over a field the product never uses. Contrast the
// case directly below, which is the same shape with `adminEmail` and IS a conflict.
//
// MUTATION PROOF: add `intent.contactPhone ?? null` to the `createRequestFingerprint` array and
// this goes red with `tenancy_idempotency_key_conflict`.
test('a retry that corrects the phone number is the same request, not a conflict', async () => {
  const { service, tenants, operations } = build();

  const first = await service.createTenant(input({ contactPhone: '+91 98765 43210' }));
  const second = await service.createTenant(input({ contactPhone: '+91 98765 43211' }));

  assert.equal(second.operationId, first.operationId);
  assert.equal(tenants.documents.length, 1);
  assert.equal(operations.documents.length, 1);
});

test('a retry that renames the administrator is still a conflict', async () => {
  const { service } = build();

  await service.createTenant(input({ adminEmail: 'first@acme-corp.example' }));

  await assert.rejects(
    () => service.createTenant(input({ adminEmail: 'second@acme-corp.example' })),
    (error: unknown) => {
      assert.equal(conflictCode(error), TENANCY_ERROR_CODES.idempotencyKeyConflict);
      return true;
    },
  );
});
