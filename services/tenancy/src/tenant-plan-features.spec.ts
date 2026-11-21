import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import type { PlanCatalogue } from '@veyviz/contracts';
import { TENANCY_ERROR_CODES, TenancyService } from './tenancy.service';
import { SELLABLE_MODULE_IDS, unsellableNamedModules } from './entitlements/tenant-modules';
import type { TenantEntity } from './models/tenant.model';
import {
  BOOTSTRAP_IAM_ROLES_STEP,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  composedModulesRepairKey,
} from './tenant-operation.engine';
import {
  FakeCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
} from './testing/fake-mongo';

/**
 * PLAN & FEATURES — the read the operator console draws, and the write that composes a customer.
 *
 * THE FOUR RULES THIS FILE EXISTS TO MAKE UNBREAKABLE, each with the consequence rather than the
 * principle:
 *
 *  1. A module with no capability pack is REFUSED BY NAME. A review measured that the fence the D15
 *     schema lane documented had ZERO production callers, so every string in a module set reached
 *     the resolver ungated — and `deriveRoleSpecs` THROWS on a capability id with no pack, so one
 *     bad id fails that customer's ENTIRE role bootstrap and they sign in holding nothing.
 *  2. A base tool cannot be withheld (D15b). It is not sellable, so naming one is refused by rule 1;
 *     and the resolver unions the base tools in unconditionally, so no composition can subtract one.
 *  3. A save that races another operator LOSES VISIBLY. The compare-and-set is on `moduleRevision`.
 *  4. A price is absent, never zero. The catalogue refuses a zero; the wire must be able to say
 *     "absent" or that refusal is undone one hop later.
 */

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

const CATALOGUE: PlanCatalogue = [
  {
    planId: 'business',
    catalogueRevision: 3,
    displayName: 'Business',
    entitlements: {
      capabilities: ['reports'],
      cameraHours: { kind: 'capped', hours: 100, window: { unit: 'month', count: 1 } },
    },
    usageBilling: {
      rateCardVersion: 1,
      minBillableCameras: 2,
      recordingRetentionDays: 30,
      recordingModes: ['full_event'],
      perCameraAiRates: [{ service: 'face_recognition', unitPriceMinor: 50000 }],
      // ONE MODULE IS PRICED AND THE OTHERS ARE NOT, deliberately: that is the real state of this
      // deployment, where no seeded plan carries a rate card at all.
      modules: [{ module: 'analytics', unitPriceMinor: 50000 }],
    },
    commercialTerms: {
      billingCadence: 'monthly',
      amountMinor: 250000,
      currency: 'INR',
      gstInvoicing: {
        treatment: 'exclusive',
        rateBasisPoints: 1800,
        invoicePolicyRef: 'policy-1',
      },
    },
    renewalFailurePolicy: {
      resolution: 'captured_for_later_billing_lifecycle_lane',
      gracePeriodHours: 24,
      degradationWindowHours: 72,
      degradedEntitlements: {
        capabilities: ['platform-core'],
        cameraHours: { kind: 'capped', hours: 0, window: { unit: 'month', count: 1 } },
      },
    },
  },
] as unknown as PlanCatalogue;

/**
 * A stored tenant. An override of `undefined` REMOVES the field rather than setting it to
 * `undefined`, and the distinction is not pedantry: MongoDB does not store `undefined`, so a fixture
 * that leaves the key present with an undefined value is modelling a document that cannot exist —
 * and it is exactly the document a compare-and-set filter written for a MISSING field would fail to
 * match. The revision-0 test below depends on getting this right.
 */
function tenantRow(overrides: Record<string, unknown> = {}) {
  const row = {
    id: TENANT_ID,
    slug: 'acme-corp',
    displayName: 'Acme',
    lifecycleState: 'ACTIVE',
    planId: 'business',
    planRevision: 3,
    entitlementRevision: 4,
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    moduleSet: ['analytics'],
    moduleRevision: 4,
    moduleSetOrigin: 'operator_composed',
    ...overrides,
  } as Record<string, unknown>;
  for (const [key, value] of Object.entries(row)) if (value === undefined) delete row[key];
  return row;
}

/**
 * A `bootstrap-iam-roles` step that succeeded, which is what says "this customer's roles have been
 * derived once already, so a later compose owes a convergence".
 */
function bootstrappedCreateRow(overrides: Record<string, unknown> = {}) {
  return {
    operationId: '33333333-3333-4333-8333-333333333333',
    tenantId: TENANT_ID,
    idempotencyKey: 'create-1',
    operationType: TENANCY_OPERATION_TYPES.tenantCreate,
    state: TENANCY_OPERATION_STATES.succeeded,
    stepResults: [{ step: BOOTSTRAP_IAM_ROLES_STEP, state: TENANCY_STEP_STATES.succeeded }],
    ...overrides,
  };
}

/**
 * `operationCollection()` rather than a bare `[['operationId']]` fake, and the difference is
 * load-bearing rather than tidiness: the compose's convergence is idempotent ONLY because
 * `{tenantId, operationType, idempotencyKey}` is unique, and a fake without that index would let a
 * second row insert cleanly and prove the opposite of what these tests claim.
 */
function buildService(
  rows: Record<string, unknown>[],
  catalogue: PlanCatalogue = CATALOGUE,
  operationRows: Record<string, unknown>[] = [],
) {
  const tenants = tenantCollection();
  for (const row of rows) tenants.insert(row);
  const operations = operationCollection();
  for (const row of operationRows) operations.insert(row);
  return {
    tenants,
    operations,
    service: new TenancyService(
      fakeModel(tenants) as unknown as Model<TenantEntity>,
      fakeModel(operations) as unknown as ConstructorParameters<typeof TenancyService>[1],
      fakeModel(new FakeCollection([['idempotencyKey']], {})) as unknown as ConstructorParameters<
        typeof TenancyService
      >[2],
      catalogue,
    ),
  };
}

test('current capability authority follows composition before role repair and preserves base tools', async () => {
  const { service } = buildService([tenantRow()], CATALOGUE, [bootstrappedCreateRow()]);
  assert.ok((await service.readCurrentCapabilities('acme-corp')).capabilities.includes('analytics'));
  await service.composeModules(TENANT_ID, {
    moduleSet: ['watchlist'],
    expectedModuleRevision: 4,
    actorId: 'operator-a',
  });
  const current = await service.readCurrentCapabilities('acme-corp');
  assert.equal(current.realm, 'acme-corp');
  assert.equal(current.moduleRevision, 5);
  assert.ok(current.capabilities.includes('watchlist'));
  assert.ok(current.capabilities.includes('reports'));
  assert.ok(current.capabilities.includes('site-topology'));
  assert.ok(!current.capabilities.includes('analytics'));
});

test('current capability authority refuses missing tenants and unresolved entitlement inputs', async () => {
  for (const { service } of [buildService([]), buildService([tenantRow()], [])]) {
    await assert.rejects(service.readCurrentCapabilities('acme-corp'), (error: unknown) =>
      (error as { getStatus?: () => number }).getStatus?.() === 503);
  }
});

/** The repair rows this tenant has, newest-agnostic — there is at most one per module revision. */
function repairsOf(operations: FakeCollection) {
  return operations
    .findSync({ tenantId: TENANT_ID })
    .filter((row) => row.operationType === TENANCY_OPERATION_TYPES.tenantRepairRoles);
}

async function refusalOf(run: () => Promise<unknown>) {
  try {
    await run();
    return null;
  } catch (error) {
    const response = (error as { getResponse?: () => unknown }).getResponse?.();
    return { status: (error as { getStatus?: () => number }).getStatus?.(), response };
  }
}

/* ------------------------------------------------------------------------------------------- *
 * The read.
 * ------------------------------------------------------------------------------------------- */

test('the read answers with the composition, the offers and the provenance', async () => {
  const { service } = buildService([tenantRow()]);

  const features = await service.readPlanFeatures(TENANT_ID);

  assert.equal(features.planId, 'business');
  assert.equal(features.planDisplayName, 'Business');
  assert.equal(features.moduleRevision, 4);
  assert.deepEqual(features.moduleSet, ['analytics']);
  assert.equal(features.moduleSetOrigin, 'operator_composed');
  // The provenance is the RESOLVER's, so `analytics` is there because it was bought and the base
  // tools are there because everybody has them.
  const sources = new Map(
    (features.capabilitySources ?? []).map((entry) => [entry.capability as string, entry.origins]),
  );
  assert.deepEqual(sources.get('analytics'), [{ kind: 'module' }]);
  assert.deepEqual(sources.get('site-topology'), [{ kind: 'base_tool' }]);
  assert.deepEqual(sources.get('reports'), [{ kind: 'tier_attribute', planId: 'business' }]);
});

test('every sellable module is offered, priced or not, and an unpriced one carries no price at all', async () => {
  const { service } = buildService([tenantRow()]);

  const features = await service.readPlanFeatures(TENANT_ID);

  assert.deepEqual(
    features.offers.map((offer) => offer.module),
    [...SELLABLE_MODULE_IDS],
    'a module with no price line is still composable, and hiding it would hide what customers hold',
  );
  const analytics = features.offers.find((offer) => offer.module === 'analytics');
  assert.deepEqual(analytics, {
    module: 'analytics',
    decisionSpelling: 'analytics',
    held: true,
    unitPriceMinor: 50000,
    currency: 'INR',
  });

  const watchlist = features.offers.find((offer) => offer.module === 'watchlist');
  assert.equal(watchlist?.held, false);
  // ABSENT, NOT ZERO. `planModuleRateSchema` refuses a zero at the catalogue precisely because a
  // zero reads as "free" on an invoice and as "offered" to a price preview; the wire has to be able
  // to say "absent" or that refusal is undone one hop later.
  assert.equal(Object.prototype.hasOwnProperty.call(watchlist ?? {}, 'unitPriceMinor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(watchlist ?? {}, 'currency'), false);
});

test('the module this deployment cannot sell is named rather than omitted', async () => {
  const { service } = buildService([tenantRow()]);

  const features = await service.readPlanFeatures(TENANT_ID);

  assert.deepEqual(features.unsellable, unsellableNamedModules());
  assert.ok(
    features.unsellable.some((entry) => entry.module === 'operations-ledger'),
    'D15 names operations-ledger as sellable and no capability pack grants it',
  );
  assert.ok(
    !features.offers.some((offer) => offer.module === 'operations-ledger'),
    'and it is offered nowhere, so it cannot be ticked',
  );
});

/**
 * OWNER DECISION D15d, 2026-08-20: "API access" is not a sellable module until it is a real product
 * surface, and it must be "refused by name rather than silently offered".
 *
 * The `integrations` pack EXISTS and grants real keys, which is what makes this a second reason
 * rather than a second instance of the first: `operations-ledger` has no pack at all, so composing
 * it costs the customer their whole sign-in, while this one would sell a mechanism with no screen,
 * no read API, and a feed alerts never travel.
 */
test('API access is offered nowhere and named as deferred, with its own reason (D15d)', async () => {
  const { service } = buildService([tenantRow()]);

  const features = await service.readPlanFeatures(TENANT_ID);

  assert.ok(
    !features.offers.some((offer) => offer.module === 'integrations'),
    'D15d: it must not be tickable',
  );
  const named = features.unsellable.find((entry) => entry.module === 'integrations');
  assert.deepEqual(named, {
    module: 'integrations',
    decisionSpelling: 'api-access',
    reason: 'no_product_surface',
  });
});

test('composing API access is refused by name, and nothing is written', async () => {
  const { service, tenants } = buildService([tenantRow()]);

  const refusal = await refusalOf(() =>
    service.composeModules(TENANT_ID, {
      moduleSet: ['integrations'],
      expectedModuleRevision: 4,
      actorId: 'operator-b',
    }),
  );

  assert.equal(refusal?.status, 400);
  const response = refusal?.response as { code?: string; modules?: string[] };
  assert.equal(response.code, TENANCY_ERROR_CODES.moduleNotSellable);
  assert.deepEqual(response.modules, ['integrations']);
  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.deepEqual(row?.moduleSet, ['analytics']);
});

test('the two unsellable reasons are derived, so they cannot swap when a list changes', async () => {
  const { service } = buildService([tenantRow()]);

  const features = await service.readPlanFeatures(TENANT_ID);

  const reasons = new Map(features.unsellable.map((entry) => [entry.module, entry.reason]));
  assert.equal(reasons.get('operations-ledger'), 'no_capability_pack', 'no pack exists for it');
  assert.equal(
    reasons.get('integrations'),
    'no_product_surface',
    'a pack exists, a product does not',
  );
});

test('a composition the product refuses resolves to nothing, and says which module (the console must not offer a retry)', async () => {
  // The owner marks this NON-RETRYABLE: a stored composition does not become sellable by asking
  // again. The row here is one an operator (or an older build) could have written before the fence
  // existed, and the point is what the console is told about it.
  const { service } = buildService([tenantRow({ moduleSet: ['operations-ledger'] })]);

  const features = await service.readPlanFeatures(TENANT_ID);

  assert.equal(features.capabilities, undefined);
  assert.equal(features.capabilitySources, undefined);
  assert.equal(features.unresolvedReason, 'resolver_input');
  // And the composition itself is still shown, because it is what the operator has to correct.
  assert.deepEqual(features.moduleSet, ['operations-ledger']);
});

test('the base tools are stated, and they are not among the things that can be bought', async () => {
  const { service } = buildService([tenantRow()]);

  const features = await service.readPlanFeatures(TENANT_ID);

  assert.ok(features.baseTools.includes('site-topology'), 'D15b: drawing is a base tool');
  for (const base of features.baseTools) {
    assert.ok(
      !features.offers.some((offer) => offer.module === base),
      `${base} is a base tool and must never be offered as a purchase`,
    );
  }
});

test('an unresolved entitlement answers with the reason and NO capability list', async () => {
  // "This customer can reach nothing" and "this deployment could not work out what they can reach"
  // are different statements with opposite remedies. An empty list would render as the first.
  const { service } = buildService([tenantRow()], [] as unknown as PlanCatalogue);

  const features = await service.readPlanFeatures(TENANT_ID);

  assert.equal(features.capabilities, undefined);
  assert.equal(features.capabilitySources, undefined);
  assert.equal(features.unresolvedReason, 'plan_catalogue');
  assert.equal(features.planDisplayName, null);
  // The composition itself is still stated: what they bought is what they bought.
  assert.deepEqual(features.moduleSet, ['analytics']);
});

test('the three module-set origins each reach the console unchanged', async () => {
  // They are three different sentences to a human: an operator CHOSE this, the platform INHERITED it
  // from the tier the customer was on before features were separated from plans, or the customer was
  // created after that and took the plan's DEFAULT because nobody has composed them. A console that
  // could not tell them apart would call a default a sale.
  for (const origin of ['operator_composed', 'd15_tier_migration', 'plan_default']) {
    const { service } = buildService([tenantRow({ moduleSetOrigin: origin })]);
    const features = await service.readPlanFeatures(TENANT_ID);
    assert.equal(features.moduleSetOrigin, origin);
  }

  // And absent stays absent rather than being defaulted to one of the three: a plan the default
  // table does not name leaves the row uncomposed, which is a fourth true statement.
  const { service } = buildService([tenantRow({ moduleSetOrigin: undefined })]);
  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(Object.prototype.hasOwnProperty.call(features, 'moduleSetOrigin'), false);
});

test('the read refuses an id that names nobody', async () => {
  const { service } = buildService([]);

  const refusal = await refusalOf(() => service.readPlanFeatures(TENANT_ID));

  assert.equal((refusal?.response as { code?: string })?.code, TENANCY_ERROR_CODES.tenantNotFound);
});

/* ------------------------------------------------------------------------------------------- *
 * The compose.
 * ------------------------------------------------------------------------------------------- */

test('an operator composes a customer, and the row records who and from what', async () => {
  const { service, tenants } = buildService([tenantRow()]);

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: ['watchlist', 'analytics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  assert.deepEqual(
    features.moduleSet,
    ['analytics', 'watchlist'],
    'sorted, so storage order is not click order',
  );
  assert.equal(features.moduleRevision, 5);
  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.equal(row?.moduleSetOrigin, 'operator_composed');
  assert.equal(row?.moduleSetComposedBy, 'operator-b');
});

test('a repeated module is stored once, so the provenance cannot say the same reason twice', async () => {
  const { service, tenants } = buildService([tenantRow()]);

  await service.composeModules(TENANT_ID, {
    moduleSet: ['lnpr', 'lnpr', 'analytics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.deepEqual(row?.moduleSet, ['analytics', 'lnpr']);
});

test('a customer can be composed down to nothing', async () => {
  // D15's own examples include "Forensics+alerts and nothing else": an empty set is a real
  // composition, and refusing it would force an operator to leave a module ticked.
  const { service } = buildService([tenantRow()]);

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: [],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  assert.deepEqual(features.moduleSet, []);
});

test('a module with no capability pack is refused BY NAME, and nothing is written', async () => {
  const { service, tenants } = buildService([tenantRow()]);

  const refusal = await refusalOf(() =>
    service.composeModules(TENANT_ID, {
      moduleSet: ['analytics', 'operations-ledger'],
      expectedModuleRevision: 4,
      actorId: 'operator-b',
    }),
  );

  assert.equal(refusal?.status, 400);
  const response = refusal?.response as { code?: string; modules?: string[]; message?: string };
  assert.equal(response.code, TENANCY_ERROR_CODES.moduleNotSellable);
  assert.deepEqual(response.modules, ['operations-ledger'], 'the offenders are named, not counted');
  assert.match(String(response.message), /operations-ledger/);
  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.deepEqual(row?.moduleSet, ['analytics'], 'the refusal wrote nothing');
  assert.equal(row?.moduleRevision, 4);
});

test('a base tool named as a module is refused by the same fence (D15b)', async () => {
  // A base tool is not sellable BECAUSE everybody already has it. There is deliberately no separate
  // branch for this: a branch could be edited to make one withholdable, and D15b calls a fence that
  // withholds them a defect.
  const { service } = buildService([tenantRow()]);

  const refusal = await refusalOf(() =>
    service.composeModules(TENANT_ID, {
      moduleSet: ['site-topology'],
      expectedModuleRevision: 4,
      actorId: 'operator-b',
    }),
  );

  assert.equal(
    (refusal?.response as { code?: string })?.code,
    TENANCY_ERROR_CODES.moduleNotSellable,
  );
});

test('composing a customer cannot take a base tool away from them', async () => {
  const { service } = buildService([tenantRow()]);

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: [],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  for (const base of features.baseTools) {
    assert.ok(
      (features.capabilities ?? []).includes(base),
      `${base} survived a composition down to nothing`,
    );
  }
});

test('a save against a stale revision is refused, and writes nothing', async () => {
  const { service, tenants } = buildService([tenantRow()]);

  const refusal = await refusalOf(() =>
    service.composeModules(TENANT_ID, {
      moduleSet: ['lnpr'],
      expectedModuleRevision: 3,
      actorId: 'operator-b',
    }),
  );

  assert.equal(refusal?.status, 409);
  const response = refusal?.response as { code?: string; moduleRevision?: number };
  assert.equal(response.code, TENANCY_ERROR_CODES.moduleRevisionConflict);
  assert.equal(response.moduleRevision, 4, 'the answer names the revision that is current');
  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.deepEqual(row?.moduleSet, ['analytics'], 'the stale save was not applied');
});

test('two operators who both read revision 4 do not both win', async () => {
  // THE MUTATION THIS PINS: last-write-wins. Both pass the expectation check, both reach the
  // update, and exactly one `updateOne` matches — the loser is told rather than silently discarded.
  const { service, tenants } = buildService([tenantRow()]);

  const first = await service.composeModules(TENANT_ID, {
    moduleSet: ['lnpr'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });
  assert.deepEqual(first.moduleSet, ['lnpr']);

  const refusal = await refusalOf(() =>
    service.composeModules(TENANT_ID, {
      moduleSet: ['watchlist'],
      expectedModuleRevision: 4,
      actorId: 'operator-c',
    }),
  );

  assert.equal(
    (refusal?.response as { code?: string })?.code,
    TENANCY_ERROR_CODES.moduleRevisionConflict,
  );
  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.deepEqual(row?.moduleSet, ['lnpr'], 'the first operator’s save survived');
});

test('a save that loses the race AFTER passing the expectation check is still refused', async () => {
  /**
   * THE COMPARE-AND-SET ITSELF, AND IT TOOK A MUTATION TO NOTICE IT WAS UNPINNED.
   *
   * The test above ("two operators who both read revision 4") does not reach this: by the time the
   * second operator sends, the aggregate is already at revision 5, so the EXPECTATION check refuses
   * them and the update never runs. Deleting the revision from the update filter therefore left
   * that test green — measured, as mutation M12.
   *
   * The case the filter exists for is the genuine interleave: both operators read revision 4, so
   * both PASS the expectation check, and the other write lands between this one's read and its
   * update. That is what this fixture stages — the competing write is applied the moment the read
   * returns — and it is why the expectation check is advisory while the filter is the guarantee.
   */
  const { tenants } = buildService([tenantRow()]);
  const model = fakeModel(tenants);
  let raced = false;
  const racingModel = new Proxy(model as unknown as Record<string, unknown>, {
    get(target, property) {
      if (property !== 'findOne') return Reflect.get(target, property);
      return (...args: unknown[]) => {
        const chain = (target.findOne as (...a: unknown[]) => Record<string, unknown>)(...args);
        return {
          ...chain,
          lean: () => ({
            exec: async () => {
              const found = await (chain.lean as () => { exec: () => Promise<unknown> })().exec();
              if (!raced) {
                // The other operator's save lands here — after this one has read, before it writes.
                raced = true;
                tenants.updateOneSync(
                  { id: TENANT_ID },
                  { $set: { moduleSet: ['lnpr'], moduleRevision: 5 } },
                );
              }
              return found;
            },
          }),
        };
      };
    },
  });
  const racing = new TenancyService(
    racingModel as unknown as Model<TenantEntity>,
    fakeModel(new FakeCollection([['operationId']], {})) as unknown as ConstructorParameters<
      typeof TenancyService
    >[1],
    fakeModel(new FakeCollection([['idempotencyKey']], {})) as unknown as ConstructorParameters<
      typeof TenancyService
    >[2],
    CATALOGUE,
  );

  const refusal = await refusalOf(() =>
    racing.composeModules(TENANT_ID, {
      moduleSet: ['watchlist'],
      expectedModuleRevision: 4,
      actorId: 'operator-c',
    }),
  );

  assert.equal(refusal?.status, 409);
  assert.equal(
    (refusal?.response as { code?: string })?.code,
    TENANCY_ERROR_CODES.moduleRevisionConflict,
  );
  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.deepEqual(row?.moduleSet, ['lnpr'], 'the other operator’s save survived untouched');
  assert.equal(row?.moduleRevision, 5);
});

test('a customer who has never been composed can be composed at revision 0', async () => {
  // The D15 migration deliberately leaves a plan it does not recognise untouched, so such a row has
  // no `moduleSet` and no `moduleRevision` at all. Absent is not a conflict.
  const { service, tenants } = buildService([
    tenantRow({ moduleSet: undefined, moduleRevision: undefined, moduleSetOrigin: undefined }),
  ]);

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: ['lnpr'],
    expectedModuleRevision: 0,
    actorId: 'operator-b',
  });

  assert.deepEqual(features.moduleSet, ['lnpr']);
  assert.equal(features.moduleRevision, 1);
  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.equal(row?.moduleSetOrigin, 'operator_composed');
});

test('composing an inherited customer drops the migration provenance', async () => {
  // `moduleSetMigratedFromCatalogueRevision` is a statement about an INHERITED composition. Once a
  // human has chosen, it is no longer true, and leaving it would read as "this is what the tier gave
  // them".
  const { service, tenants } = buildService([
    tenantRow({
      moduleSetOrigin: 'd15_tier_migration',
      moduleSetMigratedFromCatalogueRevision: 1,
    }),
  ]);

  await service.composeModules(TENANT_ID, {
    moduleSet: ['lnpr'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  const [row] = tenants.findSync({ id: TENANT_ID });
  assert.equal(
    Object.prototype.hasOwnProperty.call(row ?? {}, 'moduleSetMigratedFromCatalogueRevision'),
    false,
  );
});

test('a customer in the deletion chain cannot be composed, and a suspended one can', async () => {
  // A purchase recorded against an aggregate being torn down is a purchase nobody can honour. A
  // SUSPENDED customer is different: BILL-001 has them resolving to the degraded set whatever they
  // hold, so their composition is what they come back to — and it is the one an operator most often
  // needs to re-price.
  const { service: dying } = buildService([tenantRow({ lifecycleState: 'PURGING' })]);
  const refusal = await refusalOf(() =>
    dying.composeModules(TENANT_ID, {
      moduleSet: ['lnpr'],
      expectedModuleRevision: 4,
      actorId: 'operator-b',
    }),
  );
  assert.equal(refusal?.status, 409);
  assert.equal(
    (refusal?.response as { code?: string })?.code,
    TENANCY_ERROR_CODES.moduleCompositionNotLegal,
  );

  const { service: suspended } = buildService([tenantRow({ lifecycleState: 'SUSPENDED' })]);
  const features = await suspended.composeModules(TENANT_ID, {
    moduleSet: ['lnpr'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });
  assert.deepEqual(features.moduleSet, ['lnpr']);
});

test('the unsellable check runs before the lifecycle check, so a doomed customer is told the real reason', async () => {
  // Order matters for what the operator is told: "you named a module we cannot sell" is about their
  // request, "this customer is being removed" is about the customer, and the first is the one they
  // can act on.
  const { service } = buildService([tenantRow({ lifecycleState: 'PURGING' })]);

  const refusal = await refusalOf(() =>
    service.composeModules(TENANT_ID, {
      moduleSet: ['operations-ledger'],
      expectedModuleRevision: 4,
      actorId: 'operator-b',
    }),
  );

  assert.equal(
    (refusal?.response as { code?: string })?.code,
    TENANCY_ERROR_CODES.moduleNotSellable,
  );
});

/* ------------------------------------------------------------------------------------------- *
 * THE PROPAGATION — a saved composition reaching the customer's actual permissions.
 *
 * THE DEFECT THIS BLOCK EXISTS FOR, measured by call graph before any of it was written.
 * `composeModules` writes `moduleSet`, `moduleRevision`, `moduleSetOrigin` and the two composed-by
 * fields, and NOTHING ELSE: no `entitlementRevision` bump, no catalog republish, no call to IAM. The
 * only path from a module set to a permission a customer can use is IAM's `deriveRoleSpecs`, reached
 * solely through `iam.tenant.bootstrap-roles`, whose only triggers were the provisioning saga and the
 * boot-time role-repair sweep — neither of which re-runs for a customer who is already live. So an
 * operator ticked Forensics, read "Saved. This customer's modules are now as shown", read a
 * provenance row saying "From a module they hold", and the customer could not open the screen.
 *
 * The fix reuses `tenant.repair-roles` rather than inventing a second grant path, so there is ONE
 * mechanism that makes roles match entitlements. These tests pin that it is opened, that it is one
 * row per composition, that it is NOT opened when the create is still going to do the same work, and
 * that the screen is told the truth at every stage rather than the finished state.
 * ------------------------------------------------------------------------------------------- */

test('a compose opens a role convergence, and the read says it is still applying', async () => {
  const { service, operations } = buildService([tenantRow()], CATALOGUE, [bootstrappedCreateRow()]);

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics', 'forensics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  const repairs = repairsOf(operations);
  assert.equal(repairs.length, 1, 'the compose must enqueue exactly one convergence');
  assert.equal(repairs[0]?.idempotencyKey, composedModulesRepairKey(5));
  assert.equal(repairs[0]?.state, TENANCY_OPERATION_STATES.pending);
  assert.ok(repairs[0]?.nextAttemptAt, 'a row with no nextAttemptAt is never claimed');
  // AND THE SCREEN IS NOT TOLD IT IS DONE. That is the whole point: the composition is durable, the
  // customer's access is not there yet, and the reply says which.
  assert.equal(features.moduleAccessState, 'applying');
  assert.deepEqual(features.moduleSet, ['analytics', 'forensics']);
});

test('the convergence is reported converged only once it has actually succeeded', async () => {
  const { service, operations } = buildService([tenantRow()], CATALOGUE, [bootstrappedCreateRow()]);

  await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics', 'forensics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });
  operations.updateOneSync(
    { idempotencyKey: composedModulesRepairKey(5) },
    { $set: { state: TENANCY_OPERATION_STATES.succeeded } },
  );

  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(features.moduleAccessState, 'converged');
});

test('a convergence that spent its attempts is reported failed, never as saved-and-done', async () => {
  const { service, operations } = buildService([tenantRow()], CATALOGUE, [bootstrappedCreateRow()]);

  await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics', 'forensics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });
  operations.updateOneSync(
    { idempotencyKey: composedModulesRepairKey(5) },
    { $set: { state: TENANCY_OPERATION_STATES.failed } },
  );

  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(
    features.moduleAccessState,
    'failed',
    'the record is ahead of reality and the screen must say so',
  );
});

test('a composition with no convergence at all is failed, not assumed fine', async () => {
  // The reachable case: `convergeModuleAccess` swallows a store fault while opening the repair,
  // because failing the save after the composition is already durable would tell the operator the
  // opposite of what happened. The read is what refuses to paper over it.
  const { service } = buildService([tenantRow({ moduleRevision: 4 })], CATALOGUE, [
    bootstrappedCreateRow(),
  ]);

  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(features.moduleAccessState, 'failed');
});

test('a customer whose roles were never derived is applying, because the create will derive them', async () => {
  const { service, operations } = buildService(
    [tenantRow({ lifecycleState: 'PROVISIONING' })],
    CATALOGUE,
    // A create row with NO succeeded bootstrap step — the create has not reached it yet.
    [bootstrappedCreateRow({ stepResults: [] })],
  );

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics', 'forensics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  assert.equal(
    repairsOf(operations).length,
    0,
    'a repair racing the create would converge the same roles twice for no gain',
  );
  assert.equal(features.moduleAccessState, 'applying');
});

test('a never-composed customer whose create derived its roles is converged', async () => {
  const { service } = buildService(
    [tenantRow({ moduleRevision: undefined, moduleSetOrigin: undefined })],
    CATALOGUE,
    [bootstrappedCreateRow()],
  );

  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(features.moduleRevision, 0);
  assert.equal(features.moduleAccessState, 'converged');
});

test('two composes open two convergences, one per revision, and the older one is left alone', async () => {
  const { service, operations } = buildService([tenantRow()], CATALOGUE, [bootstrappedCreateRow()]);

  await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics', 'forensics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });
  operations.updateOneSync(
    { idempotencyKey: composedModulesRepairKey(5) },
    { $set: { state: TENANCY_OPERATION_STATES.failed, attemptCount: 8 } },
  );
  await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics'],
    expectedModuleRevision: 5,
    actorId: 'operator-b',
  });

  const repairs = repairsOf(operations);
  assert.deepEqual(
    repairs.map((row) => row.idempotencyKey).sort(),
    [composedModulesRepairKey(5), composedModulesRepairKey(6)].sort(),
    'one row per revision, never two for one and never one for two',
  );
  assert.equal(
    repairs.find((row) => row.idempotencyKey === composedModulesRepairKey(5))?.state,
    TENANCY_OPERATION_STATES.failed,
    'a spent attempt budget on an old composition is history, not something to reset',
  );
});

test('the convergence key depends on the revision, or two compositions collapse into one', async () => {
  // MUTATION TARGET for `composedModulesRepairKey`. Returning a constant makes the unique index
  // refuse the SECOND compose's row, so that composition converges nothing while the screen reports
  // it saved — and the read, deriving the same constant key, finds the FIRST row and calls it
  // converged. Both halves of the lie in one edit.
  assert.notEqual(composedModulesRepairKey(5), composedModulesRepairKey(6));
  assert.equal(
    composedModulesRepairKey(5),
    composedModulesRepairKey(5),
    'and it is re-derivable from the aggregate alone, which is why the grant fingerprint is not in it',
  );
});

test('a compose that cannot open its convergence still saves, and reports the truth', async () => {
  const { service, operations } = buildService([tenantRow()], CATALOGUE, [bootstrappedCreateRow()]);
  operations.insert = () => {
    throw new Error('the operations store is unreachable');
  };

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics', 'forensics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  assert.deepEqual(features.moduleSet, ['analytics', 'forensics'], 'the composition is durable');
  assert.equal(
    features.moduleAccessState,
    'failed',
    'and the screen is told the customer cannot reach it yet',
  );
});

test('the operator-facing spelling rides on every offer, so the console never renders a pack id', async () => {
  const { service } = buildService([tenantRow()], CATALOGUE, [bootstrappedCreateRow()]);

  const features = await service.readPlanFeatures(TENANT_ID);

  const lnpr = features.offers.find((offer) => offer.module === 'lnpr');
  assert.equal(lnpr?.decisionSpelling, 'lpr', 'D15 spells the LPR pack `lpr`, never `lnpr`');
});

/* ------------------------------------------------------------------------------------------- *
 * THE STATUS MUST ANSWER ABOUT *THIS* COMPOSITION — round-3 findings F1 and F7.
 *
 * F1: the derivation used to end `moduleRevision === 0 ? 'converged' : 'failed'`, and the same
 * commit made revision 0 unreachable for a new customer (`mintOrAdoptDraft` and the D15 boot sweep
 * both write `moduleRevision: 1`). So EVERY healthy customer rendered `failed` behind a destructive
 * red banner on day one, and the remedy that banner offered — re-save the same set — cleared it only
 * by flipping `moduleSetOrigin` to `operator_composed`, destroying the provenance `plan_default`
 * exists to preserve. The two tests below are the two origins the create and the migration actually
 * write, and the suite covered NEITHER.
 *
 * F7: dropping `document.idempotencyKey === key` from the read's filter left the whole suite green.
 * That condition is the only thing making this answer about THIS composition, and every live tenant
 * carries the boot sweep's `role-grant-<fingerprint>` row, normally SUCCEEDED.
 * ------------------------------------------------------------------------------------------- */

test('a brand-new customer on a plan default is converged, not failed — the create derived the roles', async () => {
  // Exactly what `mintOrAdoptDraft` writes at create: the plan's default composition at revision 1,
  // stamped `plan_default`. It opens NO repair row, deliberately — the create's own
  // `bootstrap-iam-roles` derives the roles from this very composition, so nothing is left to apply.
  const { service, operations } = buildService(
    [tenantRow({ moduleRevision: 1, moduleSetOrigin: 'plan_default' })],
    CATALOGUE,
    [bootstrappedCreateRow()],
  );

  assert.equal(repairsOf(operations).length, 0, 'the create opens no repair, and owes none');
  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(features.moduleAccessState, 'converged');
});

test('a customer the D15 boot sweep migrated is converged, not failed', async () => {
  // What the boot sweep writes: revision 1, stamped `d15_tier_migration`. It opens no per-revision
  // repair either — those customers converge under the sweep's own fingerprint key.
  const { service } = buildService(
    [tenantRow({ moduleRevision: 1, moduleSetOrigin: 'd15_tier_migration' })],
    CATALOGUE,
    [bootstrappedCreateRow()],
  );

  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(features.moduleAccessState, 'converged');
});

test('an operator composition with no repair row is still failed, so the real defect stays visible', async () => {
  // The discrimination half of the two tests above: `operator_composed` DOES owe a row, so its
  // absence is the record standing ahead of reality and must keep reading `failed`. A fix for F1
  // that simply returned `converged` for every no-row case would pass both tests above and silence
  // the one customer who is genuinely broken.
  const { service } = buildService(
    [tenantRow({ moduleRevision: 1, moduleSetOrigin: 'operator_composed' })],
    CATALOGUE,
    [bootstrappedCreateRow()],
  );

  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(features.moduleAccessState, 'failed');
});

test('the boot sweep’s own succeeded repair does not answer for a composition that failed', async () => {
  // F7, pinned. The sweep's row is `tenant.repair-roles` and SUCCEEDED, and it is inserted FIRST so
  // that a filter which does not compare `idempotencyKey` finds it before the compose's own row.
  // Under that mutation this reads `converged` — a customer told they hold Forensics when the only
  // convergence that could have granted it failed.
  const { service } = buildService([tenantRow({ moduleRevision: 4 })], CATALOGUE, [
    bootstrappedCreateRow(),
    {
      operationId: '44444444-4444-4444-8444-444444444444',
      tenantId: TENANT_ID,
      idempotencyKey: 'role-grant-deadbeefdeadbeef',
      operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
      state: TENANCY_OPERATION_STATES.succeeded,
      stepResults: [{ step: BOOTSTRAP_IAM_ROLES_STEP, state: TENANCY_STEP_STATES.succeeded }],
    },
    {
      operationId: '55555555-5555-4555-8555-555555555555',
      tenantId: TENANT_ID,
      idempotencyKey: composedModulesRepairKey(4),
      operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
      state: TENANCY_OPERATION_STATES.failed,
      stepResults: [],
    },
  ]);

  const features = await service.readPlanFeatures(TENANT_ID);
  assert.equal(
    features.moduleAccessState,
    'failed',
    'the compose’s own repair failed; an unrelated succeeded repair must not answer for it',
  );
});

/* ------------------------------------------------------------------------------------------- *
 * A DEAD CREATE CANNOT BE COMPOSED — round-3 finding F5.
 *
 * `convergeModuleAccess` opens no repair when `bootstrap-iam-roles` has never succeeded, which is
 * right while a create is still running and wrong once it is dead: nothing will re-drive it, so the
 * composition reads `applying` for ever — a spinner and a sentence promising progress that cannot
 * happen. Three tenants sit in exactly this state on the cell.
 * ------------------------------------------------------------------------------------------- */

test('a customer whose setup died before deriving roles is refused, with the remedy named', async () => {
  const { service, tenants } = buildService(
    [tenantRow({ lifecycleState: 'PROVISIONING_FAILED' })],
    CATALOGUE,
    [bootstrappedCreateRow({ state: TENANCY_OPERATION_STATES.failed, stepResults: [] })],
  );

  const refusal = await refusalOf(() =>
    service.composeModules(TENANT_ID, {
      moduleSet: ['analytics', 'forensics'],
      expectedModuleRevision: 4,
      actorId: 'operator-b',
    }),
  );

  assert.equal(refusal?.status, 409);
  assert.equal(
    (refusal?.response as { code?: string })?.code,
    TENANCY_ERROR_CODES.moduleCompositionSetupIncomplete,
  );
  assert.match(
    (refusal?.response as { message?: string })?.message ?? '',
    /retry the setup first/,
    'the operator is told what to do next, not merely that it failed',
  );
  assert.deepEqual(
    (tenants.findSync({ id: TENANT_ID })[0] as { moduleSet: string[] }).moduleSet,
    ['analytics'],
    'and nothing was written',
  );
});

test('a setup that failed AFTER deriving roles can still be composed', async () => {
  // The discrimination half: refusing on lifecycle state alone would block a composition that works
  // perfectly well. This create reached `bootstrap-iam-roles` and succeeded there before dying, so
  // `convergeModuleAccess` opens a real repair and the screen can report how it went.
  const { service, operations } = buildService(
    [tenantRow({ lifecycleState: 'PROVISIONING_FAILED' })],
    CATALOGUE,
    [bootstrappedCreateRow({ state: TENANCY_OPERATION_STATES.failed })],
  );

  const features = await service.composeModules(TENANT_ID, {
    moduleSet: ['analytics', 'forensics'],
    expectedModuleRevision: 4,
    actorId: 'operator-b',
  });

  assert.equal(repairsOf(operations).length, 1, 'a convergence really did open');
  assert.equal(features.moduleAccessState, 'applying');
});
