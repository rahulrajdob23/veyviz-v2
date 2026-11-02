import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import { planCatalogueSchema, type PlanCatalogue } from '@veyviz/contracts';
import type { TenantCreateRequestEntity } from '../models/tenant-create-request.model';
import type { TenantOperationEntity } from '../models/tenant-operation.model';
import type { TenantEntity } from '../models/tenant.model';
import {
  FakeCollection,
  createRequestCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
} from '../testing/fake-mongo';
import { TenantCatalogService } from '../catalog/tenant-catalog.service';
import { TenantScopedCommandController } from '../tenant-scoped-command.controller';
import type { MeasurementAIPlanRpc } from './measurement-ai-plan.rpc';
import { TENANCY_ERROR_CODES, TenancyService } from '../tenancy.service';
import {
  BOOTSTRAP_IAM_ROLES_STEP,
  TENANCY_OPERATION_STATES,
  TenantOperationEngine,
} from '../tenant-operation.engine';
import { hashEntitlementReadCapability } from './entitlement-read-capability';
import { EntitlementResolutionService } from './entitlement-resolution.service';
import { EMPTY_PLAN_CATALOGUE, PLAN_CATALOGUE, resolvePlanCatalogue } from './plan-catalogue';

const REALM = 'acme-corp';
const PLAN_ID = 'business-monthly';

/**
 * The plaintext capability the saga would have handed IAM. A fixed literal rather than a random
 * value so a failure is reproducible; its ONLY property under test is that the resolver refuses
 * every read that does not present exactly it.
 */
const CAPABILITY = 'fixture-capability-0123456789abcdef0123456789abcdef';

const WINDOW = { unit: 'month', count: 1 } as const;

/**
 * A catalogue entry an operator could actually supply. The capabilities are CAPABILITY PACK IDS
 * (`libs/shared/src/domain/capability-pack-catalog.ts`), because that is what
 * `TenantRoleBootstrapService.deriveRoleSpecs` reads them as — see `l2-2.md`, "What IAM does with
 * the answer". Nothing here is a plan this product ships; it is a fixture, and the whole point of
 * this lane is that the real one is the owner's data and lives nowhere in this repository.
 */
function catalogueEntry(planId = PLAN_ID, capabilities = ['dashboard', 'alerts']) {
  return {
    planId,
    catalogueRevision: 1,
    displayName: 'Fixture plan',
    entitlements: {
      capabilities,
      cameraHours: { kind: 'capped', hours: 100, window: WINDOW },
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
        cameraHours: { kind: 'capped', hours: 0, window: WINDOW },
      },
    },
  };
}

function catalogue(...entries: ReturnType<typeof catalogueEntry>[]): PlanCatalogue {
  return planCatalogueSchema.parse(entries);
}

const TENANT_AGGREGATE_ID = '11111111-1111-4111-8111-111111111111';

function seedTenant(
  collection: FakeCollection,
  overrides: Record<string, unknown> = {},
): FakeCollection {
  collection.insert({
    id: TENANT_AGGREGATE_ID,
    slug: REALM,
    displayName: 'Acme Corp',
    lifecycleState: 'PROVISIONING',
    planId: PLAN_ID,
    // Matches `catalogueEntry`'s `catalogueRevision`. A fixture that left this at the schema default
    // would make every resolved test refuse on the catalogue-version fence, so the DEFAULT tenant
    // here is one whose stamp agrees with the deployment's catalogue and the disagreement is an
    // explicit override in the one test that wants it.
    planRevision: 1,
    entitlementRevision: 4,
    dataRegion: 'asia-south1',
    isolationTier: 'shared',
    ...overrides,
  });
  return collection;
}

/**
 * The saga row that AUTHORIZES an entitlement read: this control plane is at `bootstrap-iam-roles`
 * for this tenant right now, which is the only reason anybody legitimately asks.
 */
function seedCause(
  collection: FakeCollection,
  overrides: Record<string, unknown> = {},
): FakeCollection {
  collection.insert({
    operationId: '22222222-2222-4222-8222-222222222222',
    tenantId: TENANT_AGGREGATE_ID,
    idempotencyKey: 'key-1',
    operationType: 'tenant.create',
    state: TENANCY_OPERATION_STATES.running,
    currentStep: BOOTSTRAP_IAM_ROLES_STEP,
    actorId: 'operator-1',
    // The HASH, exactly as the engine stores it. The fixture derives it from the plaintext through
    // the shipped function rather than hard-coding a digest, so a change to the hash on either side
    // of the seam reddens here instead of silently refusing every read in production.
    entitlementReadCapabilityHash: hashEntitlementReadCapability(CAPABILITY),
    ...overrides,
  });
  return collection;
}

function serviceWith(
  plans: PlanCatalogue,
  overrides: Record<string, unknown> = {},
  operations: FakeCollection = seedCause(operationCollection()),
) {
  const tenants = seedTenant(tenantCollection(), overrides);
  return new EntitlementResolutionService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    plans,
  );
}

/**
 * The same service with NOTHING in the tenant collection: the capability still names a live cause,
 * so the read is authorized, and the aggregate it selects is simply not there. Shared by the two
 * tests that must prove this case and the slug mismatch answer IDENTICALLY.
 */
function serviceWithNoTenant(plans: PlanCatalogue) {
  return new EntitlementResolutionService(
    fakeModel(tenantCollection()) as unknown as Model<TenantEntity>,
    fakeModel(seedCause(operationCollection())) as unknown as Model<TenantOperationEntity>,
    plans,
  );
}

function pointer(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    tenantId: REALM,
    planId: PLAN_ID,
    entitlementRevision: 4,
    entitlementReadCapability: CAPABILITY,
    ...overrides,
  } as {
    tenantId: string;
    planId: string;
    entitlementRevision: number;
    entitlementReadCapability?: string;
  };
}

function failure(resolution: Awaited<ReturnType<EntitlementResolutionService['resolve']>>) {
  assert.equal(resolution.status, 'unresolved');
  const failures = (
    resolution as { failures: { source: string; reason: string; retryable: boolean }[] }
  ).failures;
  assert.equal(failures.length, 1);
  return failures[0];
}

/**
 * `capabilitySources` off a resolved snapshot, ASSERTED PRESENT rather than cast present.
 *
 * The field is OPTIONAL on the contract schema, because that schema is parsed by an IAM pod which
 * during a rolling upgrade may predate the field entirely. It is NOT optional in fact: the resolver
 * emits it on every resolved snapshot, and this helper is where that is pinned — a `!` or a cast
 * here would have made a resolver that silently stopped emitting provenance read as a passing suite.
 */
function capabilitySourcesOf(snapshot: {
  capabilitySources?: readonly { capability: string; origins: unknown[] }[];
}) {
  assert.ok(
    snapshot.capabilitySources,
    'a resolved snapshot must carry capabilitySources; the console has nothing to explain without it',
  );
  return snapshot.capabilitySources;
}

// ---------------------------------------------------------------------------------------------
// The catalogue itself: configuration, empty by default, and loud when it is wrong.
// ---------------------------------------------------------------------------------------------

// MUTATION PROOF: make `resolvePlanCatalogue` return a hard-coded plan when the env is unset and
// this goes red — an invented plan would be handed to a real customer, which is the one thing
// `tenant-role-bootstrap.service.ts` forbids twice in its own header.
test('an unconfigured deployment has NO plans, never a default one', () => {
  assert.deepEqual(resolvePlanCatalogue({}), EMPTY_PLAN_CATALOGUE);
  assert.deepEqual(resolvePlanCatalogue({ [PLAN_CATALOGUE]: '   ' }), EMPTY_PLAN_CATALOGUE);
});

// MUTATION PROOF: swallow the JSON.parse error and return `[]` and this goes red. That is the
// failure mode the throw exists to prevent: a typo in an operator's value would be reported
// downstream as "this plan does not exist" on every customer, forever, with nothing naming the
// value that failed to parse.
test('a malformed catalogue refuses to start the process rather than reading as no plans', () => {
  assert.throws(
    () => resolvePlanCatalogue({ [PLAN_CATALOGUE]: '{not json' }),
    /TENANCY_PLAN_CATALOGUE is not valid JSON/,
  );
  assert.throws(
    () => resolvePlanCatalogue({ [PLAN_CATALOGUE]: '[{"planId":"x"}]' }),
    /TENANCY_PLAN_CATALOGUE is not a valid plan catalogue/,
  );
});

test('a well-formed catalogue is parsed through the contract schema, not trusted', () => {
  const parsed = resolvePlanCatalogue({
    [PLAN_CATALOGUE]: JSON.stringify([catalogueEntry()]),
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].planId, PLAN_ID);
  assert.deepEqual(parsed[0].entitlements.capabilities, ['dashboard', 'alerts']);
});

// The refusal message must not reprint the operator's catalogue: it reaches a pod log, and a plan
// entry carries prices and commercial terms.
test('the refusal names the failing field and never echoes the catalogue contents', () => {
  const secretPrice = 4242424;
  assert.throws(
    () =>
      resolvePlanCatalogue({
        [PLAN_CATALOGUE]: JSON.stringify([
          { ...catalogueEntry(), commercialTerms: { amountMinor: secretPrice } },
        ]),
      }),
    (error: unknown) => {
      const message = String((error as Error).message);
      assert.match(message, /commercialTerms/);
      assert.doesNotMatch(message, new RegExp(String(secretPrice)));
      return true;
    },
  );
});

// ---------------------------------------------------------------------------------------------
// The read. Every pointer field is re-derived from the aggregate.
// ---------------------------------------------------------------------------------------------

// MUTATION PROOF: delete the `!tenant` branch and this throws on `tenant.planId` instead — a 500
// the saga reads as an outage and re-drives eight times over a realm that does not exist.
test('an unknown realm is refused, and NOT as something a retry could fix', async () => {
  const service = serviceWithNoTenant(catalogue(catalogueEntry()));

  const first = failure(await service.resolve(pointer()));
  assert.equal(first.source, 'resolver_input');
  assert.equal(first.retryable, false);
  // THE REASON STRING, and it is asserted here for the same purpose it is asserted on the pivot
  // below: the two cases must be INDISTINGUISHABLE. Pinning `source` and `retryable` alone left a
  // future split of `!tenant` and the slug mismatch into two reasons green on both tests while
  // handing a caller with one valid capability an oracle for which realms exist.
  assert.match(first.reason, /no tenant is registered under this realm/);
});

// THE SAME REFUSAL, WITH ANOTHER TENANT IN THE STORE, and it is a separate test because the one
// above cannot see the difference: an empty collection refuses whatever the lookup filter says.
// This is the tenant-isolation half — a read that dropped `{ slug: tenantId }` would answer for the
// first row it found, which is another customer's entitlement.
//
// MUTATION PROOF, CORRECTED IN ROUND 4: `if (!tenant || tenant.slug !== tenantId)` -> `if (!tenant)`
// and this goes red with a RESOLVED snapshot for the other customer. The line this note used to
// name — `.findOne({ slug: tenantId })` -> `.findOne({})` — describes ROUND-2 code that no longer
// ships: the resolver now looks the aggregate up by `id: causedTenantId`, which the capability
// selects, and compares the slug afterwards. The old mutation cannot be applied to this file.
test('a realm that exists in the store under a different slug is still refused', async () => {
  const service = serviceWith(catalogue(catalogueEntry()), { slug: 'someone-else' });

  const mismatch = await service.resolve(pointer());
  const refused = failure(mismatch);
  assert.equal(refused.source, 'resolver_input');
  assert.equal(refused.retryable, false);

  // THE WHOLE ANSWER, COMPARED FIELD FOR FIELD, and this is the assertion that actually holds the
  // property. `source` and `retryable` above — and a substring match on `reason` up there — leave a
  // future split of `!tenant` and the slug mismatch into two DISTINGUISHABLE messages green on both
  // tests, while handing a caller holding one valid capability an oracle for which realms exist.
  // Comparing the entire resolution is the only form that reddens on any difference at all,
  // including one nobody thought to name. Nothing in an `unresolved` reply varies between runs —
  // no timestamp, no id — so there is nothing to normalise and no assertion dropped to get here.
  assert.deepStrictEqual(
    mismatch,
    await serviceWithNoTenant(catalogue(catalogueEntry())).resolve(pointer()),
    'the slug mismatch is distinguishable from an unregistered realm, which is an existence oracle',
  );
});

// THE OVER-GRANT FENCE, and the reason this service does not simply look the requested plan up.
// There is one shared token for the whole internal mesh, so any holder can ask any question. If the
// requested planId selected the catalogue entry, a caller could ask for an expensive plan on a
// cheap customer and IAM would accept the reply — the tenant/plan echo it validates would match,
// because it would be echoing back what the caller asked.
//
// MUTATION PROOF: drop the `tenant.planId !== planId` check and this goes red with a RESOLVED
// snapshot carrying the expensive plan's capabilities.
//
// THE SOURCE IS ASSERTED, and it moved from `plan_catalogue` to `resolver_input` in round 2. IAM now
// reads an all-`plan_catalogue` failure set as "this DEPLOYMENT cannot serve the plan" and PARKS the
// operation on configuration; a caller naming a plan the tenant is not on is a caller defect that
// must stay terminal, so it must not wear that source. Nothing had consulted the catalogue when this
// refusal is produced, which is what makes the old source wrong rather than merely inconvenient.
test('a plan the tenant is not on is refused, whatever the caller asked for', async () => {
  const service = serviceWith(
    catalogue(catalogueEntry(), catalogueEntry('enterprise-annual', ['dashboard', 'forensics'])),
  );

  const refused = failure(await service.resolve(pointer({ planId: 'enterprise-annual' })));
  assert.equal(refused.source, 'resolver_input');
  assert.equal(refused.retryable, false);
});

// THE FENCE-JUMP GUARD. `upsertRole` applies a monotonic compare-and-set on `entitlementRevision`,
// so a role stamped with a revision the tenant has never reached permanently refuses every later,
// correct grant. Echoing the requested revision would let any mesh-token holder do exactly that.
//
// RETRYABLE, unlike the two above: the engine re-reads `tenant.entitlementRevision` live on every
// attempt, so a re-drive asks the current question and converges.
//
// MUTATION PROOF: echo `entitlementRevision` from the pointer instead of comparing it, and this
// goes red with a resolved snapshot stamped 9 for a tenant sitting at 4.
test('a revision the tenant has not reached is refused, and refused RETRYABLY', async () => {
  const service = serviceWith(catalogue(catalogueEntry()));

  const stale = failure(await service.resolve(pointer({ entitlementRevision: 9 })));
  assert.equal(stale.source, 'resolver_input');
  assert.equal(stale.retryable, true);
});

// The state of every cell today, and the deliverable this lane is honest about: the reader exists,
// it is wired, and it refuses because nobody has defined a plan.
//
// NOT retryable, on `l2-2.md`'s explicit instruction: "A reader that reports a permanent 'no such
// plan' as retryable turns a typo into eight attempts and `tenancy_attempts_exhausted`."
test('a tenant on a plan nobody has defined is refused, not granted a substitute', async () => {
  const service = serviceWith(EMPTY_PLAN_CATALOGUE);

  const refused = failure(await service.resolve(pointer()));
  assert.equal(refused.source, 'plan_catalogue');
  assert.equal(refused.retryable, false);
  assert.match(refused.reason ?? '', /no plan catalogue entry is defined/);
});

// THE SAME REFUSAL WITH A NON-EMPTY CATALOGUE, and again a separate test because the one above
// cannot see the difference: with no entries at all, "refuse" and "borrow the first entry" are the
// same answer. A borrowed entry is another plan's capability list written into this customer's
// administrator role.
//
// MUTATION PROOF: `findPlan(...) ?? this.catalogue[0]` and this goes red. It was added BECAUSE that
// mutation ran GREEN against the test above.
test('a plan absent from a populated catalogue is refused, never borrowed from a neighbour', async () => {
  const service = serviceWith(catalogue(catalogueEntry('some-other-plan', ['forensics'])));

  const refused = failure(await service.resolve(pointer()));
  assert.equal(refused.source, 'plan_catalogue');
  assert.equal(refused.retryable, false);
});

test('a defined plan resolves to base tools plus the tier attributes the operator declared', async () => {
  const service = serviceWith(catalogue(catalogueEntry()));

  const resolution = await service.resolve(pointer());
  assert.equal(resolution.status, 'resolved');
  const snapshot = (resolution as Extract<typeof resolution, { status: 'resolved' }>).snapshot;

  // The three fields IAM compares EXACTLY against what it asked for. A reply that fails any of
  // them is refused there; a reply that echoes the request rather than the record defends nothing.
  assert.equal(snapshot.tenantId, REALM);
  assert.equal(snapshot.planId, PLAN_ID);
  assert.equal(snapshot.entitlementRevision, 4);

  // D15: the plan's list is TIER ATTRIBUTES and the base tools arrive from the resolver, so the
  // resolved set is the union. Written out rather than computed from `BASE_TOOL_CAPABILITIES` so
  // that a base tool silently disappearing reddens here instead of moving both sides together.
  assert.deepEqual(snapshot.entitlements.capabilities, [
    'admin-iam',
    'alerts',
    'dashboard',
    'live-video',
    'platform-core',
    'recordings',
    'site-topology',
  ]);
  // This tenant fixture carries no `moduleSet`, which is every tenant that predates D15 and every
  // tenant the boot migration has not reached. It resolves to no modules rather than refusing.
  assert.deepEqual(snapshot.moduleSet, []);
  assert.equal(snapshot.moduleRevision, 0);
  assert.deepEqual(snapshot.appliedGrantIds, []);
  assert.deepEqual(snapshot.appliedHoldIds, []);
  assert.equal(snapshot.subscriptionId, null);
});

// D15: the composition is read from the AGGREGATE, never from the pointer. IAM sends no module set
// and must not be able to: one shared mesh token means a caller that could name its own modules
// could compose itself a customer's screens, and IAM's echo check would agree because it asked what
// it was told. Same rule, same reason, as `planId` and `entitlementRevision` above.
//
// MUTATION PROOF: take `moduleSet` from the pointer instead of the tenant row and this goes red —
// the pointer carries none, so the two module capabilities vanish from the resolved set.
test('the module set comes from the tenant row, and the console can see where each screen came from', async () => {
  const service = serviceWith(catalogue(catalogueEntry()), {
    moduleSet: ['analytics', 'lnpr'],
    moduleRevision: 3,
  });

  const resolution = await service.resolve(pointer());
  assert.equal(resolution.status, 'resolved');
  const snapshot = (resolution as Extract<typeof resolution, { status: 'resolved' }>).snapshot;

  assert.deepEqual(snapshot.moduleSet, ['analytics', 'lnpr']);
  assert.equal(snapshot.moduleRevision, 3);
  const resolvedCapabilities: string[] = snapshot.entitlements.capabilities;
  assert.ok(resolvedCapabilities.includes('analytics'));
  assert.ok(resolvedCapabilities.includes('lnpr'));

  // ASSERTED RATHER THAN ASSUMED, and it is a claim rather than a type dance: a snapshot this
  // service RESOLVED always carries its provenance. The field is optional ON THE WIRE (an old pod
  // mid-rollout sends none), so without the assertion inside `capabilitySourcesOf` these tests do
  // not even COMPILE — measured, TS18048 at exactly here and at the sibling site below.
  const originsOf = (capability: string) =>
    capabilitySourcesOf(snapshot).find((source) => source.capability === capability)?.origins;
  assert.deepEqual(originsOf('lnpr'), [{ kind: 'module' }]);
  assert.deepEqual(originsOf('site-topology'), [{ kind: 'base_tool' }]);
  // ORIGINS ACCUMULATE, and this fixture's tier list overlaps the base tools deliberately so that
  // the accumulation is pinned somewhere. `dashboard` is a base tool AND this fixture plan names it
  // as a tier attribute; both are true, and a console that dropped the second would show a customer
  // losing their home page if the plan changed under them, which they would not.
  assert.deepEqual(originsOf('dashboard'), [
    { kind: 'base_tool' },
    { kind: 'tier_attribute', planId: PLAN_ID },
  ]);
});

/**
 * THE WHOLE CHAIN, ON A CUSTOMER THIS TEST CREATES ITSELF — the proof the round-1 HIGH asked for.
 *
 * Everything above seeds a tenant row by hand, so all of it stayed green while the CREATE path
 * wrote no composition at all: a customer made after D15 resolved base tools plus tier attributes,
 * `deriveRoleSpecs` built prod.admin without Analytics, Number-plate or Watchlist, and no repair
 * ever opened because `roleRepairIdempotencyKey()` digests the pack catalogue rather than the
 * composition. This drives `TenancyService.createTenant` and then asks the resolver, over the same
 * collections, so there is no hand-written row between the two halves.
 *
 * The tier attributes are the ones actually seeded on `business`
 * (`deploy/config/environments/veyviz-staging.json`), so the twelve capabilities asserted below are
 * the real per-tier set rather than a fixture's.
 *
 * MUTATION PROOF: delete the `defaultModuleSet` spread from `mintOrAdoptDraft` and this goes red,
 * three capabilities short.
 */
test('a customer created after D15 resolves the full per-tier set, end to end', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  const plans = catalogue(catalogueEntry('business', ['reports', 'integrations']));

  await new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(createRequestCollection()) as unknown as Model<TenantCreateRequestEntity>,
    plans,
  ).createTenant({
    tenantId: 'platform',
    slug: REALM,
    displayName: 'Acme Corp',
    planId: 'business',
    adminEmail: 'admin@acme-corp.example',
    idempotencyKey: 'create-key',
    actorId: 'operator-a',
  });

  const created = tenants.documents[0] as Record<string, unknown>;
  // The saga row that authorizes the read — the same one the create's own `bootstrap-iam-roles`
  // step mints. A distinct idempotency key so it does not collide with the create's own operation.
  seedCause(operations, { tenantId: created.id, idempotencyKey: 'cause-key' });

  const resolution = await new EntitlementResolutionService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    plans,
  ).resolve(
    pointer({
      planId: 'business',
      entitlementRevision: created.entitlementRevision as number,
    }),
  );

  assert.equal(resolution.status, 'resolved');
  const snapshot = (resolution as Extract<typeof resolution, { status: 'resolved' }>).snapshot;
  assert.deepEqual(snapshot.moduleSet, ['analytics', 'lnpr', 'watchlist']);
  // Byte-for-byte the feature set a pre-D15 `business` customer had, which is the equality the
  // migration is built around — a customer created the day after D15 must reach exactly the same
  // twelve screens as one created the day before.
  assert.deepEqual(snapshot.entitlements.capabilities, [
    'admin-iam',
    'alerts',
    'analytics',
    'dashboard',
    'integrations',
    'live-video',
    'lnpr',
    'platform-core',
    'recordings',
    'reports',
    'site-topology',
    'watchlist',
  ]);
  // ASSERTED RATHER THAN ASSUMED, and it is a claim rather than a type dance: a snapshot this
  // service RESOLVED always carries its provenance. The field is optional ON THE WIRE (an old pod
  // mid-rollout sends none), so without the assertion inside `capabilitySourcesOf` these tests do
  // not even COMPILE — measured, TS18048 at exactly here and at the sibling site below.
  const originsOf = (capability: string) =>
    capabilitySourcesOf(snapshot).find((source) => source.capability === capability)?.origins;
  assert.deepEqual(originsOf('lnpr'), [{ kind: 'module' }]);
  assert.deepEqual(originsOf('reports'), [{ kind: 'tier_attribute', planId: 'business' }]);
});

/**
 * A MODULE ID THIS DEPLOYMENT CANNOT SELL IS REFUSED BY NAME, HERE, rather than blowing up IAM.
 *
 * `libs/contracts` cannot check an id against the capability-pack catalogue — no dependency on
 * `@veyviz/shared` — so `resolveEntitlementSnapshot` grants whatever string it is handed. It then
 * reached `deriveRoleSpecs`, which throws `capabilityUnknown` on a capability with no pack, so ONE
 * bad id failed the tenant's ENTIRE role bootstrap under a code naming no module.
 *
 * Refused, NOT subtracted: dropping the id and answering `resolved` is a customer losing screens
 * with nobody to tell. Non-retryable, because a composition does not become sellable by asking
 * again and a permanent refusal reported as retryable spends the saga's eight attempts.
 *
 * `operations-ledger` is the honest example: D15 names it as a module and no such capability pack
 * exists, so it is exactly the id an operator would type first.
 */
test('a module id with no capability pack behind it is refused, naming it', async () => {
  const service = serviceWith(catalogue(catalogueEntry()), {
    moduleSet: ['analytics', 'operations-ledger'],
    moduleRevision: 2,
  });

  const refusal = failure(await service.resolve(pointer()));
  assert.equal(refusal.source, 'resolver_input');
  assert.equal(refusal.retryable, false);
  assert.match(refusal.reason, /operations-ledger/);
  // The sellable one is NOT named: a refusal that listed the whole composition would send the
  // operator hunting through ids that are fine.
  assert.equal(refusal.reason.includes('analytics'), false);
});

// ---------------------------------------------------------------------------------------------
// The AUTHORIZATION half. The mesh token proves a pod, never a tenant — see
// `EntitlementResolutionService.assertReadIsCaused` for what these prove and what they do not.
// ---------------------------------------------------------------------------------------------

// THE CROSS-TENANT READ, REPRODUCED. This is the exact call the round-1 review named: a holder of
// the one shared `INTERNAL_SERVICE_TOKEN` names another customer's realm, with that customer's real
// plan and real revision — the token check passes, the scope check passes, every field matches the
// aggregate — and before this fix it was answered with that customer's capability list.
//
// MUTATION PROOF: delete the `assertReadIsCaused` call from `resolve` and this goes red with a
// RESOLVED snapshot for a tenant nothing on this control plane was provisioning.
test('a mesh-token holder reading a tenant nothing is provisioning is REFUSED, not answered', async () => {
  const idle = serviceWith(catalogue(catalogueEntry()), {}, operationCollection());

  await assert.rejects(
    () => idle.resolve(pointer()),
    (error: unknown) => {
      const body = (error as { getResponse?: () => unknown }).getResponse?.() as {
        code?: string;
        message?: string;
      };
      assert.equal(body?.code, TENANCY_ERROR_CODES.entitlementReadNotCaused);
      // No plan, no revision and no capability may appear in a refusal handed to a caller that was
      // not entitled to ask. The realm is present because the caller supplied it.
      assert.doesNotMatch(String(body?.message), new RegExp(PLAN_ID));
      return true;
    },
  );
});

// AND IT IS REFUSED BEFORE THE PLAN AND REVISION CHECKS, which is what closes the enumeration
// oracle: an unauthorized caller must not be able to tell a wrong plan from a wrong revision from a
// right pair, because that difference is how you discover what a customer is paying for.
//
// MUTATION PROOF: move `assertReadIsCaused` below the plan check and this goes red — the three
// probes stop being indistinguishable.
test('an unauthorized read is refused identically whatever plan or revision it names', async () => {
  const idle = serviceWith(catalogue(catalogueEntry()), {}, operationCollection());
  const messages = new Set<string>();

  for (const probe of [
    pointer(),
    pointer({ planId: 'enterprise-annual' }),
    pointer({ entitlementRevision: 99 }),
  ]) {
    await assert.rejects(
      () => idle.resolve(probe),
      (error: unknown) => {
        messages.add(String((error as Error).message));
        return true;
      },
    );
  }
  assert.equal(messages.size, 1, 'the refusal differs by plan or revision, which is an oracle');
});

// The other side of the same rule: a live operation on a DIFFERENT step is not a licence either.
// The saga asks for an entitlement in exactly one step, so a read arriving while the tenant sits in
// `await-approval` or `verify` was caused by something else.
test('an operation parked on another step does not authorize an entitlement read', async () => {
  const elsewhere = serviceWith(
    catalogue(catalogueEntry()),
    {},
    seedCause(operationCollection(), { currentStep: 'await-approval' }),
  );

  await assert.rejects(() => elsewhere.resolve(pointer()), /no entitlement read is authorized/);
});

// A claim that lapsed is not a cause. `RUNNING` plus the step name is what the engine writes and
// holds while the step body runs; a PENDING row is an attempt that has not started or has been
// released for retry, and nothing is calling IAM during it.
test('an operation that is not RUNNING does not authorize an entitlement read', async () => {
  const pending = serviceWith(
    catalogue(catalogueEntry()),
    {},
    seedCause(operationCollection(), { state: TENANCY_OPERATION_STATES.pending }),
  );

  await assert.rejects(() => pending.resolve(pointer()), /no entitlement read is authorized/);
});

// TENANT ISOLATION ON THE CAUSE ITSELF. One tenant being provisioned must not authorize a read of
// ANOTHER tenant — otherwise a single live operation anywhere in the cell reopens the whole hole.
//
// MUTATION PROOF: drop `tenantId` from the operation lookup filter and this goes red.
test('a live operation on another tenant does not authorize this tenant s read', async () => {
  const someoneElse = serviceWith(
    catalogue(catalogueEntry()),
    {},
    seedCause(operationCollection(), {
      tenantId: '33333333-3333-4333-8333-333333333333',
      operationId: '44444444-4444-4444-8444-444444444444',
    }),
  );

  // THE PIVOT, REFUSED. The capability is valid — it is the one this operation was minted with —
  // but it belongs to a DIFFERENT tenant, so it selects that tenant's aggregate and the realm the
  // caller named does not match it. Round 2 could not express this case at all: it authorized on
  // the caller's own realm string, so a capability had no tenant of its own to disagree with.
  //
  // Answered with the ordinary permanent "no such realm" rather than an authorization error, and
  // that is asserted here rather than left to the implementation: a distinct answer would let one
  // valid capability enumerate which realms exist.
  const resolution = await someoneElse.resolve(pointer());
  assert.equal(resolution.status, 'unresolved');
  const only = failure(resolution);
  assert.equal(only.retryable, false);
  assert.match(only.reason, /no tenant is registered under this realm/);
});

test('a read presenting no capability at all is refused before any tenant is looked up', async () => {
  const service = serviceWith(catalogue(catalogueEntry()));

  await assert.rejects(
    () => service.resolve(pointer({ entitlementReadCapability: undefined })),
    /no entitlement read is authorized/,
  );
});

// THE ROUND-2 BYPASS, REPRODUCED AS A TEST. A caller that watched `tenancy.operation.list` until
// this tenant reached `bootstrap-iam-roles` has everything round 2 required: the right realm, the
// right plan, the right revision, and a live RUNNING row at the right step. It is refused now
// because it cannot produce the secret, and this test fails if the capability check is removed.
test('a caller that guessed the exact live window is still refused without the secret', async () => {
  const service = serviceWith(catalogue(catalogueEntry()));

  await assert.rejects(
    () => service.resolve(pointer({ entitlementReadCapability: 'not-the-minted-capability' })),
    /no entitlement read is authorized/,
  );
});

/**
 * THE RE-ARM, REPRODUCED THROUGH THE REAL `claim()` RATHER THAN ARGUED ABOUT.
 *
 * "A fresh capability per attempt retires the previous one" was true from the first `writeProgress`
 * onward, and the round-3 review found that RUNNING arrives before that write. Nothing else on the
 * row clears the hash — not `park`, not `failOperation`, not the success write — so an operation
 * parked at `bootstrap-iam-roles`, which is precisely where an unconfigured entitlement authority
 * leaves it, was re-claimed into `state: RUNNING` with `currentStep` unchanged and the DEAD
 * attempt's hash still standing. That is the resolver's exact filter. A parked operation rechecks
 * every 30 s, so the window did not merely exist, it recurred for as long as the operation was
 * blocked.
 *
 * The two asserts on the claimed row are load-bearing: without them this test would pass on a claim
 * that moved the step or the state, which is a different property and not the one at issue.
 *
 * MUTATION PROOF: delete `$unset: { entitlementReadCapabilityHash: 1 }` from `claim()` and this goes
 * red — the previous attempt's plaintext resolves a snapshot again.
 */
test('re-claiming a parked operation retires the previous attempt s capability', async () => {
  const operations = seedCause(operationCollection(), {
    // Exactly how `park` leaves a row blocked on `identityEntitlementUnconfigured`: still at this
    // step, due again shortly, carrying the hash the dead attempt minted.
    state: TENANCY_OPERATION_STATES.waitingConfiguration,
    nextAttemptAt: new Date('2026-08-05T10:00:00.000Z'),
  });
  const tenants = seedTenant(tenantCollection());
  const operationModel = fakeModel(operations) as unknown as Model<TenantOperationEntity>;
  const tenantModel = fakeModel(tenants) as unknown as Model<TenantEntity>;

  const claimed = await new TenantOperationEngine(operationModel, tenantModel).claim(
    new Date('2026-08-05T10:00:01.000Z'),
  );
  assert.ok(claimed, 'the parked operation must be re-claimable, or this test proves nothing');
  assert.equal(claimed.state, TENANCY_OPERATION_STATES.running);
  assert.equal(claimed.currentStep, BOOTSTRAP_IAM_ROLES_STEP);

  const service = new EntitlementResolutionService(
    tenantModel,
    operationModel,
    catalogue(catalogueEntry()),
  );
  await assert.rejects(() => service.resolve(pointer()), /no entitlement read is authorized/);
});

// ---------------------------------------------------------------------------------------------
// The CATALOGUE VERSION fence (round-1 blockers 2 and 7, which are one defect seen twice).
// ---------------------------------------------------------------------------------------------

// THE SILENT UPGRADE, REPRODUCED. The tenant was sold catalogue revision 1. An operator edits the
// entry in place — richer capabilities, revision 2 — and nothing about the TENANT changes, so its
// `entitlementRevision` does not move and IAM's role fence (which refuses only a strictly GREATER
// stored revision) accepts the equal-revision write. Before this fence the tenant was upgraded with
// no record anywhere that it had happened.
//
// MUTATION PROOF: delete the `plan.catalogueRevision !== tenant.planRevision` check and this goes
// red with a RESOLVED snapshot carrying `forensics`, which nobody sold this customer.
test('a catalogue entry edited under a tenant does not silently upgrade it', async () => {
  const upgraded = {
    ...catalogueEntry(PLAN_ID, ['dashboard', 'alerts', 'forensics']),
    catalogueRevision: 2,
  };
  const service = serviceWith(catalogue(upgraded));

  const refused = failure(await service.resolve(pointer()));
  assert.equal(refused.source, 'plan_catalogue');
  // RETRYABLE so that IAM reports it as a configuration block and the operation PARKS rather than
  // failing terminally: during a rolling replacement the disagreeing pod is the transient one.
  assert.equal(refused.retryable, true);
  assert.match(refused.reason ?? '', /catalogue revision recorded on the tenant/);
});

// THE ROLLING-REPLACEMENT HALF, stated as two pods rather than as one edit. Construction-time
// parsing gives one catalogue per PROCESS, so during a rollout the old pod and the new pod hold
// different catalogues. Without the fence they answer the SAME `(tenant, entitlementRevision)`
// question with different capability sets and whichever reply lands last decides the tenant's
// permissions — equal fences, different grants.
test('two pods holding different catalogue revisions cannot both answer for one tenant', async () => {
  const oldPod = serviceWith(catalogue(catalogueEntry()));
  const newPod = serviceWith(
    catalogue({
      ...catalogueEntry(PLAN_ID, ['dashboard', 'alerts', 'forensics']),
      catalogueRevision: 2,
    }),
  );

  assert.equal((await oldPod.resolve(pointer())).status, 'resolved');
  assert.equal((await newPod.resolve(pointer())).status, 'unresolved');
});

// The revision on the snapshot is the AGGREGATE's, proved by moving the aggregate rather than the
// request: same pointer, different stored revision, and the refusal is what changes.
test('the snapshot revision comes from the row, not from the question', async () => {
  const behind = serviceWith(catalogue(catalogueEntry()), { entitlementRevision: 3 });
  assert.equal((await behind.resolve(pointer())).status, 'unresolved');

  const level = serviceWith(catalogue(catalogueEntry()), { entitlementRevision: 4 });
  assert.equal((await level.resolve(pointer())).status, 'resolved');
});

// ---------------------------------------------------------------------------------------------
// The command surface.
// ---------------------------------------------------------------------------------------------

function controllerWith(plans: PlanCatalogue, overrides: Record<string, unknown> = {}) {
  const tenants = seedTenant(tenantCollection(), overrides);
  const entitlements = new EntitlementResolutionService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(seedCause(operationCollection())) as unknown as Model<TenantOperationEntity>,
    plans,
  );
  return new TenantScopedCommandController(
    undefined as unknown as TenantCatalogService,
    entitlements,
    undefined as unknown as MeasurementAIPlanRpc,
  );
}

// Shape refusals are 400s and everything else is a resolution, because the two travel differently:
// IAM rethrows a 4xx unchanged so the saga STOPS, and re-drives an `unresolved` whose own
// `retryable` flag says so. A malformed pointer is refused identically on every retry.
//
// MUTATION PROOF: return `unresolved` instead of throwing for any of the three and this goes red.
test('tenancy.entitlements.resolve refuses a payload that is not a pointer, with a 400', async () => {
  const controller = controllerWith(catalogue(catalogueEntry()));

  await assert.rejects(() => controller.entitlementsResolve({}), /requires tenantId/);
  await assert.rejects(
    () => controller.entitlementsResolve({ tenantId: REALM }),
    /requires planId/,
  );
  for (const entitlementRevision of [undefined, '4', 4.5, -1]) {
    await assert.rejects(
      () =>
        controller.entitlementsResolve({ tenantId: REALM, planId: PLAN_ID, entitlementRevision }),
      /requires entitlementRevision to be a non-negative integer/,
    );
  }
});

test('a well-formed pointer reaches the resolver and comes back as a contract resolution', async () => {
  const controller = controllerWith(catalogue(catalogueEntry()));

  const resolution = await controller.entitlementsResolve({
    tenantId: REALM,
    planId: PLAN_ID,
    entitlementRevision: 4,
    entitlementReadCapability: CAPABILITY,
  });
  assert.equal(resolution.status, 'resolved');
});

/**
 * THE WIRE DOES NOT CARRY THE COMPOSITION FIELDS THIS RELEASE — round-3 finding F3.
 *
 * The IAM pods already running hold a `.strict()` snapshot schema compiled from the previous source
 * and reject `moduleSet`, `moduleRevision` and `capabilitySources` as unknown keys. That is
 * `entitlement_snapshot_malformed`, which is RETRYABLE, which spends a create saga's eight attempts
 * and can park a brand-new customer at `PROVISIONING_FAILED`. Nothing can be edited in a pod that is
 * already running, so the only side that can prevent it is the sender — and this is the seam that
 * sends.
 *
 * IT IS ASSERTED ON THE CONTROLLER, NOT ON THE SERVICE, and that is the whole point of the test. The
 * strip must sit at the wire and NOWHERE EARLIER: `EntitlementResolutionService.resolve` is shared
 * verbatim with the operator console's Plan & Features read, which needs the fields. A strip applied
 * one layer down would pass a service-level test and blank the console.
 *
 * MUTATION PROOF: delete the `stripUndeployedCompositionFields` call in
 * `tenant-scoped-command.controller.ts` and this goes red while every other test stays green.
 */
test('tenancy.entitlements.resolve does not put the composition fields on the wire', async () => {
  const controller = controllerWith(catalogue(catalogueEntry()), {
    moduleSet: ['analytics', 'lnpr'],
    moduleRevision: 3,
  });

  const reply = (await controller.entitlementsResolve(pointer())) as {
    status: string;
    snapshot: Record<string, unknown>;
  };

  assert.equal(reply.status, 'resolved');
  for (const field of ['moduleSet', 'moduleRevision', 'capabilitySources']) {
    assert.equal(
      field in reply.snapshot,
      false,
      `${field} would be rejected as an unknown key by an IAM pod running the previous release`,
    );
  }
  // AND THE REPLY IS STILL A REAL ANSWER. A strip that took the entitlements with it would resolve
  // every customer to nothing while parsing cleanly on both sides — worse than the defect it fixes.
  assert.deepEqual(
    (reply.snapshot.entitlements as { capabilities: string[] }).capabilities.includes('lnpr'),
    true,
    'the module still grants the capability; only the ECHO of the composition is withheld',
  );
});

/**
 * THE CONSOLE'S OWN READ IS NOT STRIPPED — the other half, and the one that makes the test above
 * mean "at the wire" rather than merely "somewhere".
 */
test('the shared resolution still carries the composition for the console', async () => {
  const service = serviceWith(catalogue(catalogueEntry()), {
    moduleSet: ['analytics', 'lnpr'],
    moduleRevision: 3,
  });

  const resolution = await service.resolve(pointer());
  assert.equal(resolution.status, 'resolved');
  const snapshot = (resolution as Extract<typeof resolution, { status: 'resolved' }>).snapshot;

  assert.deepEqual(snapshot.moduleSet, ['analytics', 'lnpr']);
  assert.equal(snapshot.moduleRevision, 3);
  assert.ok(capabilitySourcesOf(snapshot).length > 0);
});
