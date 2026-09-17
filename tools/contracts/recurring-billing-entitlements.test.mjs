import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  BASE_TOOL_CAPABILITIES,
  complianceEntitlementHoldSchema,
  entitlementResolutionSchema,
  entitlementResolverInputSchema,
  operatorEntitlementGrantLogSchema,
  operatorEntitlementGrantSchema,
  paymentCurrencySchema,
  planCatalogueEntrySchema,
  planCatalogueSchema,
  planIdSchema,
  refineCapabilitySourceCoverage,
  resolveEntitlementSnapshot,
  unresolvedEntitlementSnapshotSchema,
  stripUndeployedCompositionFields,
} = require('../../libs/contracts/dist/billing-entitlements.js');
const { PAYMENT_CURRENCIES } = require('../../libs/shared/dist/domain/integration-providers.js');

const at = '2026-08-10T00:00:00.000Z';
const window = { unit: 'month', count: 1 };
const resolved = (value) => ({ status: 'resolved', value });

function entitlements(capabilities, hours) {
  return {
    capabilities,
    cameraHours:
      hours === Infinity ? { kind: 'unlimited', window } : { kind: 'capped', hours, window },
  };
}

function plan(capabilities = ['core.view'], hours = 10) {
  const billingCadence = hours === Infinity ? 'monthly' : 'none';
  return planCatalogueEntrySchema.parse({
    planId: 'catalog-plan',
    catalogueRevision: 1,
    displayName: 'Contract fixture',
    entitlements: entitlements(capabilities, hours),
    commercialTerms: {
      billingCadence,
      amountMinor: billingCadence === 'none' ? 0 : 100,
      currency: 'INR',
      gstInvoicing: {
        treatment: 'not_applicable',
        rateBasisPoints: 0,
        invoicePolicyRef: 'required-test-input',
      },
    },
    renewalFailurePolicy: {
      resolution: 'captured_for_later_billing_lifecycle_lane',
      gracePeriodHours: 0,
      degradationWindowHours: 0,
      degradedEntitlements: entitlements([], 0),
    },
  });
}

function subscription(capabilities, hours, source = 'paid', billingCadence = 'monthly') {
  return {
    subscriptionId: 'sub-1',
    tenantId: 'tenant-1',
    planId: planIdSchema.parse('catalog-plan'),
    source,
    billingCadence,
    effectiveEntitlements: entitlements(capabilities, hours),
    effectiveFrom: '2026-08-01T00:00:00.000Z',
    effectiveUntil: null,
  };
}

function grant(capabilities, hours, sequence = 1) {
  return operatorEntitlementGrantSchema.parse({
    grantId: `grant-${sequence}`,
    tenantId: 'tenant-1',
    sequence,
    issuedBy: 'operator-1',
    issuedAt: '2026-08-01T00:00:00.000Z',
    reason: 'contract property fixture',
    validity: { kind: 'bounded', expiresAt: '2027-08-01T00:00:00.000Z' },
    addCapabilities: capabilities,
    addCameraHours:
      hours === null
        ? { kind: 'none' }
        : hours === Infinity
          ? { kind: 'unlimited' }
          : { kind: 'add', hours },
  });
}

function hold(capabilities, hours) {
  return complianceEntitlementHoldSchema.parse({
    holdId: 'hold-1',
    tenantId: 'tenant-1',
    reason: 'contract property fixture',
    removeCapabilities: capabilities,
    cameraHoursRestriction:
      hours === null
        ? { kind: 'none' }
        : hours === 'suspend'
          ? { kind: 'suspend' }
          : { kind: 'cap', hours, window },
  });
}

function input({
  planValue = plan(),
  subscriptionValue = null,
  grants = [],
  holds = [],
  moduleSet = [],
  moduleRevision = 2,
} = {}) {
  return {
    tenantId: 'tenant-1',
    entitlementRevision: 3,
    evaluatedAt: at,
    plan: resolved(planValue),
    subscription: resolved(subscriptionValue),
    operatorGrants: resolved(grants),
    complianceHolds: resolved(holds),
    moduleSet,
    moduleRevision,
    boundedGrantIssuerIds: ['operator-1'],
    perpetualGrantIssuerIds: ['operator-1'],
  };
}

/**
 * D15b's base tools, which `resolveEntitlementSnapshot` unions into every non-lapsed resolution
 * regardless of tier, module set or grant. Imported from the contract rather than restated, so the
 * expectations below cannot drift from the constant they are expectations about.
 *
 * The fixtures in this file use an invented vocabulary (`core.view`, `a`, `b`) precisely so that a
 * capability assertion is about the RESOLVER and not about the product's real pack ids. That still
 * holds: every expected set below is `withBaseTools(...)`, so the base tools are visible in the
 * assertion rather than hidden inside it, and a base tool going missing reddens every one of them.
 */
function withBaseTools(...capabilities) {
  return [...new Set([...BASE_TOOL_CAPABILITIES, ...capabilities])].sort();
}

/** Every reason one capability is in a resolved set, or `undefined` when it is not in it at all. */
function originsOf(result, capability) {
  return result.snapshot.capabilitySources.find((source) => source.capability === capability)
    ?.origins;
}

function assertUnresolved(result, source) {
  assert.equal(result.status, 'unresolved');
  assert.equal(
    result.failures.some((failure) => failure.source === source),
    true,
  );
  assert.equal('snapshot' in result, false);
  assert.equal(entitlementResolutionSchema.safeParse(result).success, true);
}

function allowanceValue(allowance) {
  return allowance.kind === 'unlimited' ? Infinity : allowance.hours;
}

test('plan catalogue is schema-only, strict, uniquely keyed, and carries every undecided input', () => {
  const valid = plan();
  assert.deepEqual(planCatalogueSchema.parse([valid]), [valid]);
  assert.throws(() => planIdSchema.parse('any non-empty string'));
  assert.throws(() => planCatalogueSchema.parse([valid, valid]), /duplicate planId/);

  for (const missing of ['entitlements', 'commercialTerms', 'renewalFailurePolicy']) {
    const candidate = structuredClone(valid);
    delete candidate[missing];
    assert.equal(
      planCatalogueEntrySchema.safeParse(candidate).success,
      false,
      `${missing} required`,
    );
  }

  const cameraCount = structuredClone(valid);
  cameraCount.entitlements.cameraCount = 2;
  assert.equal(
    planCatalogueEntrySchema.safeParse(cameraCount).success,
    false,
    'camera count must not become a representable free-plan limit',
  );

  const misleadingRenewalPolicy = structuredClone(valid);
  delete misleadingRenewalPolicy.renewalFailurePolicy.resolution;
  assert.equal(
    planCatalogueEntrySchema.safeParse(misleadingRenewalPolicy).success,
    false,
    'renewal policy must name the later billing lifecycle lane that owns enforcement',
  );
});

test('cadence none cannot carry unlimited camera-hours', () => {
  const candidate = structuredClone(plan());
  candidate.entitlements.cameraHours = { kind: 'unlimited', window };
  assert.equal(planCatalogueEntrySchema.safeParse(candidate).success, false);
});

test('billing catalogue and integration-provider currencies stay identical', () => {
  assert.deepEqual(paymentCurrencySchema.options, [...PAYMENT_CURRENCIES]);
  for (const currency of PAYMENT_CURRENCIES) {
    const candidate = structuredClone(plan());
    candidate.commercialTerms.currency = currency;
    assert.equal(planCatalogueEntrySchema.safeParse(candidate).success, true);
  }
});

test('grant and hold schemas make their polarity structural', () => {
  const additive = grant(['extra.view'], 5);
  assert.equal(operatorEntitlementGrantSchema.parse(additive).addCameraHours.kind, 'add');
  assert.deepEqual(operatorEntitlementGrantLogSchema.parse([additive]), [additive]);
  assert.equal(
    operatorEntitlementGrantLogSchema.safeParse([additive, additive]).success,
    false,
    'append-only log rejects duplicate ids and non-increasing sequence',
  );
  assert.equal(
    operatorEntitlementGrantSchema.safeParse({ ...additive, removeCapabilities: ['core.view'] })
      .success,
    false,
  );
  assert.equal(grant([], null).addCameraHours.kind, 'none');
  const unboundGrant = structuredClone(additive);
  delete unboundGrant.tenantId;
  assert.equal(operatorEntitlementGrantSchema.safeParse(unboundGrant).success, false);

  const subtractive = hold(['core.view'], 3);
  assert.equal(
    complianceEntitlementHoldSchema.parse(subtractive).cameraHoursRestriction.kind,
    'cap',
  );
  assert.equal(
    complianceEntitlementHoldSchema.safeParse({ ...subtractive, addCapabilities: ['extra.view'] })
      .success,
    false,
  );
  assert.equal(hold([], null).cameraHoursRestriction.kind, 'none');
  assert.equal(hold([], 'suspend').cameraHoursRestriction.kind, 'suspend');
  const unboundHold = structuredClone(subtractive);
  delete unboundHold.tenantId;
  assert.equal(complianceEntitlementHoldSchema.safeParse(unboundHold).success, false);
  const missingWindow = structuredClone(subtractive);
  delete missingWindow.cameraHoursRestriction.window;
  assert.equal(complianceEntitlementHoldSchema.safeParse(missingWindow).success, false);
});

test('resolver input schema fails closed on malformed clocks and plain-JS junk plan ids', () => {
  assert.equal(entitlementResolverInputSchema.safeParse(input()).success, true);
  for (const missing of ['boundedGrantIssuerIds', 'perpetualGrantIssuerIds']) {
    const candidate = input();
    delete candidate[missing];
    assert.equal(entitlementResolverInputSchema.safeParse(candidate).success, false);
  }
  for (const evaluatedAt of ['2026-08-10T05:30:00+05:30', '2026-08-10T05:30:00']) {
    assert.equal(
      entitlementResolverInputSchema.safeParse({ ...input(), evaluatedAt }).success,
      false,
    );
  }
  const expired = {
    ...grant(['ghost.superpower'], Infinity),
    validity: { kind: 'bounded', expiresAt: '2020-01-01T00:00:00.000Z' },
  };
  const badClock = resolveEntitlementSnapshot({
    ...input({ grants: [expired] }),
    evaluatedAt: 'not-a-date',
  });
  assertUnresolved(badClock, 'resolver_input');

  const malformedGrantClock = resolveEntitlementSnapshot(
    input({
      grants: [
        {
          ...grant(['ghost.superpower'], Infinity),
          validity: { kind: 'bounded', expiresAt: 'yesterday' },
        },
      ],
    }),
  );
  assertUnresolved(malformedGrantClock, 'operator_grants');

  const junkPlanInput = structuredClone(input());
  junkPlanInput.plan.value.planId = 'any non-empty string';
  assertUnresolved(resolveEntitlementSnapshot(junkPlanInput), 'plan_catalogue');
});

test('unresolved is not an empty entitlement and every failed read propagates', () => {
  const failure = resolveEntitlementSnapshot({
    ...input(),
    subscription: {
      status: 'unresolved',
      source: 'subscription',
      reason: 'billing store unavailable',
      retryable: true,
    },
    complianceHolds: {
      status: 'unresolved',
      source: 'compliance_holds',
      reason: 'compliance store denied the read',
      retryable: false,
    },
  });
  assert.deepEqual(failure, {
    status: 'unresolved',
    tenantId: 'tenant-1',
    failures: [
      {
        source: 'subscription',
        reason: 'billing store unavailable',
        retryable: true,
      },
      {
        source: 'compliance_holds',
        reason: 'compliance store denied the read',
        retryable: false,
      },
    ],
  });
  assert.equal('snapshot' in failure, false);
  assert.equal('entitlements' in failure, false);
  assert.equal(unresolvedEntitlementSnapshotSchema.safeParse(failure).success, true);
  assert.equal(
    entitlementResolutionSchema.safeParse({ ...failure, entitlements: entitlements([], 0) })
      .success,
    false,
  );
});

test('free, monthly, yearly, trial and comped all use the same resolver input', () => {
  const cases = [
    input(),
    input({
      planValue: plan(['core.view', 'monthly.view'], 20),
      subscriptionValue: subscription(['monthly.view'], 20),
    }),
    input({
      planValue: plan(['core.view', 'yearly.view'], 200),
      subscriptionValue: subscription(['yearly.view'], 200, 'paid', 'yearly'),
    }),
    input({
      planValue: plan(['core.view', 'trial.view'], 15),
      subscriptionValue: subscription(['trial.view'], 15, 'trial'),
    }),
    input({ grants: [grant(['comped.view'], 5)] }),
  ];
  for (const candidate of cases) {
    const result = resolveEntitlementSnapshot(candidate);
    assert.equal(result.status, 'resolved');
    assert.equal(entitlementResolutionSchema.safeParse(result).success, true);
  }
});

test('the resolved snapshot echoes the entitlement revision it was asked for', () => {
  // A consumer names a revision in its request and can only verify the answer belongs to that
  // question if the answer carries it back. `version` is the schema version and is 1 forever, so
  // it cannot stand in for this.
  const asked = resolveEntitlementSnapshot({ ...input(), entitlementRevision: 11 });
  assert.equal(asked.status, 'resolved');
  assert.equal(asked.snapshot.entitlementRevision, 11);
  assert.notEqual(asked.snapshot.entitlementRevision, asked.snapshot.version);

  // Required, not optional: a producer that cannot state the revision produces no snapshot.
  const { entitlementRevision: _omitted, ...withoutRevision } = input();
  assertUnresolved(resolveEntitlementSnapshot(withoutRevision), 'resolver_input');
  assertUnresolved(
    resolveEntitlementSnapshot({ ...input(), entitlementRevision: -1 }),
    'resolver_input',
  );
});

test('subscriptions are active only inside both effective bounds', () => {
  const cataloguePlan = plan(['ai.hd', 'core.view', 'export.bulk'], Infinity);
  cataloguePlan.renewalFailurePolicy.degradedEntitlements = entitlements(['core.view'], 5);
  const lapsed = resolveEntitlementSnapshot(
    input({
      planValue: cataloguePlan,
      subscriptionValue: {
        ...subscription(['core.view'], 5),
        effectiveUntil: '2020-01-01T00:00:00.000Z',
      },
    }),
  );
  assert.equal(lapsed.status, 'resolved');
  assert.deepEqual(
    lapsed.snapshot.entitlements,
    cataloguePlan.renewalFailurePolicy.degradedEntitlements,
  );
  assert.equal(lapsed.snapshot.subscriptionId, null);

  const future = resolveEntitlementSnapshot(
    input({
      planValue: cataloguePlan,
      subscriptionValue: {
        ...subscription(['core.view'], 5),
        effectiveFrom: '2030-01-01T00:00:00.000Z',
      },
    }),
  );
  assert.equal(future.status, 'resolved');
  assert.deepEqual(
    future.snapshot.entitlements,
    cataloguePlan.renewalFailurePolicy.degradedEntitlements,
  );
  assert.equal(future.snapshot.subscriptionId, null);
});

test('an active subscription cannot exceed its catalogue plan', () => {
  const excessiveCapability = resolveEntitlementSnapshot(
    input({ subscriptionValue: subscription(['not.in.any.plan'], 10) }),
  );
  assertUnresolved(excessiveCapability, 'subscription');
  assert.equal(excessiveCapability.failures[0].retryable, false);

  const excessiveHours = resolveEntitlementSnapshot(
    input({ subscriptionValue: subscription(['core.view'], Infinity) }),
  );
  assertUnresolved(excessiveHours, 'subscription');
  assert.equal(excessiveHours.failures[0].retryable, false);
});

test('tenant isolation rejects another tenant subscription and marks failure non-retryable', () => {
  const denied = resolveEntitlementSnapshot(
    input({
      subscriptionValue: {
        ...subscription(['core.view'], 10),
        tenantId: 'tenant-2',
      },
    }),
  );
  assertUnresolved(denied, 'subscription');
  assert.equal(denied.failures[0].retryable, false);
});

test('tenant isolation rejects another tenant operator grant and marks failure non-retryable', () => {
  const denied = resolveEntitlementSnapshot(
    input({
      grants: [
        {
          ...grant(['comped.view'], Infinity),
          tenantId: 'tenant-2',
        },
      ],
    }),
  );
  assertUnresolved(denied, 'operator_grants');
  assert.equal(denied.failures[0].retryable, false);
});

test('tenant isolation rejects another tenant compliance hold and marks failure non-retryable', () => {
  const denied = resolveEntitlementSnapshot(
    input({
      holds: [
        {
          ...hold(['core.view'], 'suspend'),
          tenantId: 'tenant-2',
        },
      ],
    }),
  );
  assertUnresolved(denied, 'compliance_holds');
  assert.equal(denied.failures[0].retryable, false);
});

test('bounded grants expire and far-future bounded grants require an authorized issuer', () => {
  const expired = {
    ...grant(['ghost.superpower'], Infinity),
    grantId: 'expired-grant',
    validity: { kind: 'bounded', expiresAt: '2020-01-01T00:00:00.000Z' },
  };
  const expiredResult = resolveEntitlementSnapshot(input({ grants: [expired] }));
  assert.equal(expiredResult.status, 'resolved');
  assert.equal(
    expiredResult.snapshot.entitlements.capabilities.includes('ghost.superpower'),
    false,
  );
  assert.deepEqual(expiredResult.snapshot.appliedGrantIds, []);
  assert.equal(expiredResult.snapshot.entitlements.cameraHours.kind, 'capped');

  const farFuture = {
    ...grant(['ghost.superpower'], Infinity),
    validity: { kind: 'bounded', expiresAt: '9999-12-31T23:59:59.000Z' },
  };
  const unauthorized = resolveEntitlementSnapshot({
    ...input({ grants: [farFuture] }),
    boundedGrantIssuerIds: [],
  });
  assertUnresolved(unauthorized, 'operator_grants');
  assert.equal(unauthorized.failures[0].retryable, false);
});

test('unlimited plan, subscription, and grant plus suspend and none resolve explicitly', () => {
  const unlimitedPlan = plan(['core.view', 'paid.premium'], Infinity);
  const noneResult = resolveEntitlementSnapshot(
    input({
      planValue: unlimitedPlan,
      subscriptionValue: subscription(['paid.premium'], Infinity),
      grants: [grant([], null)],
      holds: [hold([], null)],
    }),
  );
  assert.equal(noneResult.status, 'resolved');
  assert.equal(noneResult.snapshot.entitlements.cameraHours.kind, 'unlimited');
  assert.deepEqual(noneResult.snapshot.appliedHoldIds, []);

  const grantedUnlimited = resolveEntitlementSnapshot(input({ grants: [grant([], Infinity)] }));
  assert.equal(grantedUnlimited.status, 'resolved');
  assert.equal(grantedUnlimited.snapshot.entitlements.cameraHours.kind, 'unlimited');

  const suspended = resolveEntitlementSnapshot(
    input({ planValue: unlimitedPlan, holds: [hold([], 'suspend')] }),
  );
  assert.equal(suspended.status, 'resolved');
  assert.deepEqual(suspended.snapshot.entitlements.cameraHours, {
    kind: 'capped',
    hours: 0,
    window,
  });
  assert.deepEqual(suspended.snapshot.appliedHoldIds, ['hold-1']);
});

test('only effective holds are audited as applied and cap windows cannot be inherited', () => {
  const noOp = hold(['not.present'], null);
  const nonbindingCap = { ...hold([], 20), holdId: 'nonbinding-cap' };
  const effective = { ...hold(['core.view'], 5), holdId: 'effective-hold' };
  const result = resolveEntitlementSnapshot(input({ holds: [noOp, nonbindingCap, effective] }));
  assert.equal(result.status, 'resolved');
  assert.deepEqual(result.snapshot.appliedHoldIds, ['effective-hold']);

  const mismatchedWindow = {
    ...hold([], 5),
    cameraHoursRestriction: {
      kind: 'cap',
      hours: 5,
      window: { unit: 'day', count: 1 },
    },
  };
  const rejected = resolveEntitlementSnapshot(input({ holds: [mismatchedWindow] }));
  assertUnresolved(rejected, 'compliance_holds');
  assert.equal(rejected.failures[0].retryable, false);
});

/** Deterministic property generator: 512 combinations across capped and unlimited allowances. */
test('property: subscription stays inside plan, grants only add, and holds remove last', () => {
  let state = 0x6d2b79f5;
  const random = (max) => {
    state = (Math.imul(state ^ (state >>> 15), 1 | state) + 0x6d2b79f5) | 0;
    return (state >>> 0) % max;
  };
  const universe = Array.from({ length: 12 }, (_, index) => `feature.${index}`);
  const coverage = {
    planUnlimited: 0,
    subscriptionUnlimited: 0,
    grantUnlimited: 0,
    grantNone: 0,
    holdSuspend: 0,
    holdNone: 0,
  };

  for (let iteration = 0; iteration < 512; iteration += 1) {
    const choose = () => universe.filter(() => random(2) === 1);
    const planCapabilities = choose();
    const payerCapabilities = planCapabilities.filter(() => random(2) === 1);
    const grantCapabilities = choose();
    const heldCapabilities = choose();
    const planHours = random(4) === 0 ? Infinity : random(100);
    const payerHours =
      planHours === Infinity ? (random(3) === 0 ? Infinity : random(100)) : random(planHours + 1);
    const grantKind = random(3);
    const grantHours = grantKind === 0 ? null : grantKind === 1 ? random(50) + 1 : Infinity;
    const holdKind = random(3);
    const holdRestriction = holdKind === 0 ? null : holdKind === 1 ? random(100) : 'suspend';
    const hasSubscription = random(2) === 1;
    const activeBase = hasSubscription ? payerCapabilities : planCapabilities;
    const activeHours = hasSubscription ? payerHours : planHours;

    coverage.planUnlimited += planHours === Infinity ? 1 : 0;
    coverage.subscriptionUnlimited += hasSubscription && payerHours === Infinity ? 1 : 0;
    coverage.grantUnlimited += grantHours === Infinity ? 1 : 0;
    coverage.grantNone += grantHours === null ? 1 : 0;
    coverage.holdSuspend += holdRestriction === 'suspend' ? 1 : 0;
    coverage.holdNone += holdRestriction === null ? 1 : 0;

    const baseInput = input({
      planValue: plan(planCapabilities, planHours),
      subscriptionValue: hasSubscription ? subscription(payerCapabilities, payerHours) : null,
      holds: [hold(heldCapabilities, holdRestriction)],
    });
    const compedInput = {
      ...baseInput,
      operatorGrants: resolved([grant(grantCapabilities, grantHours)]),
    };
    const beforeComp = resolveEntitlementSnapshot(baseInput);
    const afterComp = resolveEntitlementSnapshot(compedInput);
    assert.equal(beforeComp.status, 'resolved');
    assert.equal(afterComp.status, 'resolved');

    const before = new Set(beforeComp.snapshot.entitlements.capabilities);
    const after = new Set(afterComp.snapshot.entitlements.capabilities);
    for (const capability of activeBase) {
      if (!heldCapabilities.includes(capability)) {
        assert.equal(after.has(capability), true, 'grant downgraded an existing entitlement');
      }
    }
    for (const capability of grantCapabilities) {
      if (!heldCapabilities.includes(capability)) {
        assert.equal(after.has(capability), true, 'grant failed to add an unheld entitlement');
      }
    }
    for (const capability of heldCapabilities) {
      assert.equal(after.has(capability), false, 'grant lifted a compliance hold');
    }
    for (const capability of before) {
      assert.equal(after.has(capability), true, 'comp downgraded a payer');
    }

    const holdCeiling =
      holdRestriction === null ? Infinity : holdRestriction === 'suspend' ? 0 : holdRestriction;
    const afterGrant =
      grantHours === Infinity
        ? Infinity
        : grantHours === null || activeHours === Infinity
          ? activeHours
          : activeHours + grantHours;
    const beforeHours = allowanceValue(beforeComp.snapshot.entitlements.cameraHours);
    const afterHours = allowanceValue(afterComp.snapshot.entitlements.cameraHours);
    assert.equal(beforeHours, Math.min(activeHours, holdCeiling));
    assert.equal(afterHours, Math.min(afterGrant, holdCeiling));
    assert.ok(afterHours >= beforeHours, 'grant reduced camera-hours');
    assert.ok(afterHours <= holdCeiling, 'grant lifted camera-hours hold');
  }

  for (const [name, count] of Object.entries(coverage)) {
    assert.ok(count > 0, `${name} was not generated`);
  }
});

test('perpetual comp requires explicit D12 issuer input and fails closed without it', () => {
  const perpetual = {
    ...grant(['comped.view'], 5),
    validity: { kind: 'perpetual', authorityPolicyRef: 'owner-decision-d12' },
  };
  const boundedOnlyAuthority = {
    ...input({ grants: [perpetual] }),
    perpetualGrantIssuerIds: [],
  };
  assert.deepEqual(boundedOnlyAuthority.boundedGrantIssuerIds, ['operator-1']);
  const denied = resolveEntitlementSnapshot(boundedOnlyAuthority);
  assertUnresolved(denied, 'operator_grants');
  assert.equal(denied.failures[0].retryable, false);

  const allowed = resolveEntitlementSnapshot(input({ grants: [perpetual] }));
  assert.equal(allowed.status, 'resolved');
  assert.ok(allowed.snapshot.entitlements.capabilities.includes('comped.view'));
});

/**
 * D15 (2026-08-19) — MODULES DECOUPLED FROM TIERS. The four tests below drive the REAL resolver,
 * not a mirror of it: the deploy gate `tools/deploy/tenancy-plan-catalogue.test.mjs` asserts that
 * the seeded DATA composes to the right customer sets, and this file asserts that the composition
 * rule itself is what the owner ruled.
 */
test('the resolved set is exactly base tools, tier attributes and the module set', () => {
  const tierOnly = resolveEntitlementSnapshot(
    input({ planValue: plan(['tier.attribute'], Infinity) }),
  );
  assert.equal(tierOnly.status, 'resolved');
  assert.deepEqual(tierOnly.snapshot.entitlements.capabilities, withBaseTools('tier.attribute'));

  const composed = resolveEntitlementSnapshot(
    input({
      planValue: plan(['tier.attribute'], Infinity),
      moduleSet: ['analytics', 'lnpr'],
    }),
  );
  assert.equal(composed.status, 'resolved');
  assert.deepEqual(
    composed.snapshot.entitlements.capabilities,
    withBaseTools('tier.attribute', 'analytics', 'lnpr'),
  );

  // DROPPING A MODULE DROPS EXACTLY THAT MODULE'S CAPABILITIES AND NOTHING ELSE. This is the whole
  // point of keying the resolver on the composition rather than on a per-tier list: an operator
  // taking Number-plate off a customer must take Number-plate off, not a screen next to it.
  const withoutLnpr = resolveEntitlementSnapshot(
    input({ planValue: plan(['tier.attribute'], Infinity), moduleSet: ['analytics'] }),
  );
  assert.equal(withoutLnpr.status, 'resolved');
  assert.deepEqual(
    withoutLnpr.snapshot.entitlements.capabilities,
    withBaseTools('tier.attribute', 'analytics'),
  );
  assert.equal(withoutLnpr.snapshot.entitlements.capabilities.includes('lnpr'), false);

  // The composition is echoed with its revision, sorted and de-duplicated, so a console can tell a
  // stale snapshot from a fresh one — and so it can render what the customer BOUGHT beside what
  // they can reach, which a compliance hold makes different things.
  const duplicated = resolveEntitlementSnapshot(
    input({ moduleSet: ['lnpr', 'analytics', 'lnpr'], moduleRevision: 7 }),
  );
  assert.equal(duplicated.status, 'resolved');
  assert.deepEqual(duplicated.snapshot.moduleSet, ['analytics', 'lnpr']);
  assert.equal(duplicated.snapshot.moduleRevision, 7);
  // AND THE PROVENANCE IS DE-DUPLICATED TOO — which this test already drove the input for and never
  // checked. `['lnpr', 'analytics', 'lnpr']` produced TWO identical `{kind: 'module'}` origins on
  // `lnpr` while every suite stayed green, so deleting the de-duplication in `addCapability` was a
  // free mutation. A console rendering "where did this screen come from" would list the same reason
  // twice, and the day a capability is both bought and gifted that list is exactly what an operator
  // reads to decide whether an expiry costs the customer anything.
  assert.deepEqual(originsOf(duplicated, 'lnpr'), [{ kind: 'module' }]);
});

test('D15b: a composition containing nothing still resolves the drawing base tools', () => {
  // The owner, in his own words: "drawing is not a feature that depends on a purchase or features
  // like analytics, lpr, watchlist, forensics etc. its an independent tool". So: no modules, no
  // tier attributes, no grants, no subscription — and `site-topology`, which carries
  // /admin/tools/drawing and the zone/polygon/ai-rule keys, is still there.
  const nothingComposed = resolveEntitlementSnapshot(
    input({ planValue: plan([], Infinity), moduleSet: [] }),
  );
  assert.equal(nothingComposed.status, 'resolved');
  assert.deepEqual(nothingComposed.snapshot.entitlements.capabilities, withBaseTools());
  assert.ok(
    nothingComposed.snapshot.entitlements.capabilities.includes('site-topology'),
    'a customer who bought no module and sits on a tier that grants nothing must still hold the drawing surface',
  );
  assert.deepEqual(nothingComposed.snapshot.moduleSet, []);

  // Every base tool is present, and each one says WHY it is present. A base tool that arrived as a
  // tier attribute would resolve identically and be withholdable by editing a plan, which is the
  // defect D15b names; the origin is what tells the two apart.
  for (const capability of BASE_TOOL_CAPABILITIES) {
    const row = nothingComposed.snapshot.capabilitySources.find(
      (source) => source.capability === capability,
    );
    assert.ok(row, `${capability} must be in the resolved set`);
    assert.deepEqual(row.origins, [{ kind: 'base_tool' }]);
  }
});

test('every resolved capability says where it came from, and an expired grant says nothing', () => {
  const live = grant(['gifted.module'], null, 1);
  const expired = {
    ...grant(['ghost.module'], null, 2),
    validity: { kind: 'bounded', expiresAt: '2026-08-01T00:00:00.000Z' },
  };
  const result = resolveEntitlementSnapshot(
    input({
      planValue: plan(['tier.attribute'], Infinity),
      moduleSet: ['analytics'],
      grants: [live, expired],
    }),
  );
  assert.equal(result.status, 'resolved');

  // Four different sentences the console has to be able to write, and they are different sentences.
  assert.deepEqual(originsOf(result, 'site-topology'), [{ kind: 'base_tool' }]);
  assert.deepEqual(originsOf(result, 'tier.attribute'), [
    { kind: 'tier_attribute', planId: 'catalog-plan' },
  ]);
  assert.deepEqual(originsOf(result, 'analytics'), [{ kind: 'module' }]);
  assert.deepEqual(originsOf(result, 'gifted.module'), [
    { kind: 'grant', grantId: 'grant-1', expiresAt: '2027-08-01T00:00:00.000Z' },
  ]);

  // AN EXPIRED GRANT RESOLVES NOTHING AND EXPLAINS NOTHING. `appliedGrantIds` already said the
  // grant was skipped; this says the capability it would have granted is absent, so a console
  // cannot render an expired gift as a live one.
  assert.equal(result.snapshot.entitlements.capabilities.includes('ghost.module'), false);
  assert.equal(originsOf(result, 'ghost.module'), undefined);
  assert.deepEqual(result.snapshot.appliedGrantIds, ['grant-1']);

  // Every row covers a capability that is actually in the set, and every capability has a row —
  // stated as an equality so provenance cannot drift into a partial explanation.
  assert.deepEqual(
    result.snapshot.capabilitySources.map((source) => source.capability),
    result.snapshot.entitlements.capabilities,
  );

  // BOUGHT AND GIFTED IS TWO TRUE STATEMENTS. Dropping either one makes the console show a customer
  // losing a screen on expiry when they will not.
  const both = resolveEntitlementSnapshot(
    input({ moduleSet: ['analytics'], grants: [grant(['analytics'], null, 1)] }),
  );
  assert.equal(both.status, 'resolved');
  assert.deepEqual(originsOf(both, 'analytics'), [
    { kind: 'module' },
    { kind: 'grant', grantId: 'grant-1', expiresAt: '2027-08-01T00:00:00.000Z' },
  ]);

  // A hold removes the capability AND its provenance: a leftover row would tell the console the
  // customer still holds something the resolver has taken away.
  const held = resolveEntitlementSnapshot(
    input({ moduleSet: ['analytics'], holds: [hold(['analytics'], null)] }),
  );
  assert.equal(held.status, 'resolved');
  assert.equal(held.snapshot.entitlements.capabilities.includes('analytics'), false);
  assert.equal(originsOf(held, 'analytics'), undefined);
  // ...and the module set still says they BOUGHT it. What they bought and what they can reach are
  // different facts, and an operator fielding "why is analytics gone" needs both.
  assert.deepEqual(held.snapshot.moduleSet, ['analytics']);
});

test('a lapsed customer gets the degraded surface only: no base tools, no modules', () => {
  // BILL-001: "stopped = product off, billing screen on". D15b frees drawing from tiers and
  // modules, not from paying — unioning the base tools in here would hand a customer who has
  // stopped paying Live, Alerts, Recordings and the drawing tools.
  const lapsedPlan = plan(['tier.attribute'], Infinity);
  const expiredSubscription = {
    ...subscription(['tier.attribute'], Infinity),
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveUntil: '2026-02-01T00:00:00.000Z',
  };
  const lapsed = resolveEntitlementSnapshot(
    input({
      planValue: lapsedPlan,
      subscriptionValue: expiredSubscription,
      moduleSet: ['analytics', 'lnpr'],
    }),
  );
  assert.equal(lapsed.status, 'resolved');
  // The fixture plan degrades to nothing, which is what "product off" means here.
  assert.deepEqual(lapsed.snapshot.entitlements.capabilities, []);
  assert.deepEqual(lapsed.snapshot.capabilitySources, []);
  assert.equal(lapsed.snapshot.subscriptionId, null);
  // The composition survives untouched, so paying restores exactly what they had.
  assert.deepEqual(lapsed.snapshot.moduleSet, ['analytics', 'lnpr']);

  // The same customer, paying, gets base tools + tier + modules — the positive control, without
  // which the assertion above would pass for a resolver that returned nothing for everybody.
  const paying = resolveEntitlementSnapshot(
    input({
      planValue: lapsedPlan,
      subscriptionValue: subscription(['tier.attribute'], Infinity),
      moduleSet: ['analytics', 'lnpr'],
    }),
  );
  assert.equal(paying.status, 'resolved');
  assert.deepEqual(
    paying.snapshot.entitlements.capabilities,
    withBaseTools('tier.attribute', 'analytics', 'lnpr'),
  );
  // An ACTIVE subscription stands in for the plan's tier attributes, and says so.
  assert.deepEqual(originsOf(paying, 'tier.attribute'), [
    { kind: 'subscription', subscriptionId: 'sub-1' },
  ]);

  // And a lapsed plan that degrades to the pay-only surface names it as such, so the console can
  // write "you are lapsed" rather than "you have no permissions".
  const payOnlyPlan = {
    ...lapsedPlan,
    renewalFailurePolicy: {
      ...lapsedPlan.renewalFailurePolicy,
      degradedEntitlements: entitlements(['platform-core'], 0),
    },
  };
  const payOnly = resolveEntitlementSnapshot(
    input({ planValue: payOnlyPlan, subscriptionValue: expiredSubscription }),
  );
  assert.equal(payOnly.status, 'resolved');
  assert.deepEqual(payOnly.snapshot.entitlements.capabilities, ['platform-core']);
  assert.deepEqual(originsOf(payOnly, 'platform-core'), [{ kind: 'degraded' }]);
});

/**
 * "ONE ROW PER RESOLVED CAPABILITY, COVERING `entitlements.capabilities` EXACTLY" — the property two
 * comments asserted and nothing enforced.
 *
 * MEASURED against `dist` before the `superRefine` existed: a snapshot carrying three capabilities
 * and ONE source row parsed ACCEPTED, and a source row naming a capability absent from the resolved
 * set parsed ACCEPTED. `capabilitySources` was a bare `z.array(...)`.
 *
 * It does no live harm today — IAM derives roles from `entitlements.capabilities` — but the iam
 * fixture's entire derivation is justified by this requirement, and this is the field D15 calls
 * "recorded, reviewable" and the console renders. A provenance allowed to disagree with the set it
 * explains is worse than none.
 *
 * ORDER IS DELIBERATELY NOT REFUSED: it is a rendering convenience, and refusing on it would refuse
 * a truthful snapshot.
 *
 * MUTATION PROOF: delete the `superRefine` and the three refusals below go green at `true`.
 */
test('a provenance that disagrees with the capability set it explains is refused', () => {
  const honest = resolveEntitlementSnapshot(
    input({ moduleSet: ['analytics'], planValue: plan(['tier.attribute'], Infinity) }),
  );
  assert.equal(honest.status, 'resolved');
  // POSITIVE CONTROL. Without it every refusal below would also pass for a rule that refused
  // everything, which is how an over-tight schema looks exactly like a working one.
  assert.equal(entitlementResolutionSchema.safeParse(honest).success, true);
  assert.ok(honest.snapshot.capabilitySources.length > 1, 'the fixture must have rows to drop');

  const withSources = (capabilitySources) => ({
    ...honest,
    snapshot: { ...honest.snapshot, capabilitySources },
  });

  // A capability with no row: the console renders a screen the customer holds and cannot say why.
  assert.equal(
    entitlementResolutionSchema.safeParse(withSources([honest.snapshot.capabilitySources[0]]))
      .success,
    false,
  );

  // A row for a capability the resolver did not grant — exactly what a hold leaves behind if the
  // provenance is not rebuilt with the set.
  assert.equal(
    entitlementResolutionSchema.safeParse(
      withSources([
        ...honest.snapshot.capabilitySources,
        { capability: 'ghost.module', origins: [{ kind: 'module' }] },
      ]),
    ).success,
    false,
  );

  // Two rows for one capability: an operator reading the detail screen sees the same grant twice and
  // cannot tell a duplicate from a genuinely doubled entitlement.
  assert.equal(
    entitlementResolutionSchema.safeParse(
      withSources([...honest.snapshot.capabilitySources, honest.snapshot.capabilitySources[0]]),
    ).success,
    false,
  );

  // ORDER IS NOT A REFUSAL, stated as a test so a later tightening is a decision rather than a slip.
  assert.equal(
    entitlementResolutionSchema.safeParse(
      withSources([...honest.snapshot.capabilitySources].reverse()),
    ).success,
    true,
  );
});

/**
 * AN ABSENT PROVENANCE IS NOT A DISAGREEMENT, and the check above must say NOTHING about it.
 *
 * `mtp/console-plan-features` makes `capabilitySources` optional and strips all three D15 fields at
 * the RPC door for one rollout, so an already-running IAM pod does not reject them as unknown keys.
 * Composed with a coverage check written against the required field, `for (const source of
 * undefined)` throws a TypeError OUT OF `safeParse` — and `readSnapshot` in
 * `tenant-role-bootstrap.service.ts` expects a result object, so an old pod crashes the read rather
 * than failing cleanly as `entitlement_snapshot_malformed`. Strictly worse than the defect the
 * optional field closes. Defaulting to `[]` instead is no better: every capability then reads as
 * unexplained and every stripped snapshot is refused.
 *
 * DRIVEN THROUGH THE SHIPPED FUNCTION, not through a schema this test rebuilt. The absent branch is
 * unreachable through `entitlementResolutionSchema` on this branch — the field is required, so zod
 * refuses the missing key before any refinement runs — and a locally-assembled optional schema would
 * be a second implementation agreeing with itself.
 *
 * MUTATION PROOF: delete `if (!sources) return;` from `refineCapabilitySourceCoverage` and this goes
 * red, alone — every other test here parses a snapshot that carries the field.
 */
test('a snapshot from a version that carries no provenance is accepted, not refused', () => {
  const honest = resolveEntitlementSnapshot(
    input({ moduleSet: ['analytics'], planValue: plan(['tier.attribute'], Infinity) }),
  );
  assert.equal(honest.status, 'resolved');

  // POSITIVE CONTROL, on the same driver. Without it a refinement that never fires at all would
  // pass the absent case below and look like a decision.
  const raised = [];
  refineCapabilitySourceCoverage(
    { entitlements: honest.snapshot.entitlements, capabilitySources: [] },
    { addIssue: (issue) => raised.push(issue) },
  );
  assert.equal(raised.length, 1, 'present-and-empty is still a disagreement');

  // The rollout payload: the field removed entirely, exactly as `stripUndeployedCompositionFields`
  // sends it. Nothing to check, so nothing is refused — and nothing throws.
  const issues = [];
  refineCapabilitySourceCoverage(
    { entitlements: honest.snapshot.entitlements },
    {
      addIssue: (issue) => issues.push(issue),
    },
  );
  assert.deepEqual(issues, []);
});
/* --------------------------------------------------------------------------------------------- *
 * THE ROLLING-DEPLOY WINDOW — round-3 finding F3.
 *
 * `resolvedEntitlementSnapshotSchema` crosses the wire from tenancy to IAM. During a Helm upgrade
 * both versions run at once, so the schema must survive a skew in BOTH directions:
 *   - new IAM reading an OLD tenancy -> the three composition fields are ABSENT
 *   - old IAM reading a NEW tenancy  -> the three composition fields are UNKNOWN KEYS
 * Either failure is `entitlement_snapshot_malformed`, which is retryable, which spends a create
 * saga's eight attempts and can park a brand-new customer at `PROVISIONING_FAILED` — the exact dead
 * state three tenants are already stuck in.
 *
 * The old pod cannot be edited, so direction two is closed by the SENDER: see
 * `stripUndeployedCompositionFields`, called at tenancy's RPC controller.
 * --------------------------------------------------------------------------------------------- */

/** A resolved snapshot exactly as this release's resolver produces it. */
function resolvedSnapshotFixture() {
  const result = resolveEntitlementSnapshot(input({}));
  assert.equal(
    result.status,
    'resolved',
    'the fixture must resolve for this test to mean anything',
  );
  return result;
}

test('a snapshot from a tenancy pod that predates the composition fields still parses', () => {
  const result = resolvedSnapshotFixture();
  const { moduleSet, moduleRevision, capabilitySources, ...legacySnapshot } = result.snapshot;
  void moduleSet;
  void moduleRevision;
  void capabilitySources;

  const parsed = entitlementResolutionSchema.safeParse({
    status: 'resolved',
    snapshot: legacySnapshot,
  });

  assert.equal(
    parsed.success,
    true,
    'a new IAM pod must not reject an old tenancy pod mid-rollout; the three fields are optional',
  );
});

test('a snapshot carrying a field this release has never heard of is not rejected', () => {
  // Direction two, from the perspective of the pod that CAN be edited: the snapshot object is no
  // longer `.strict()`, so the NEXT additive field does not repeat this finding. Unknown keys are
  // dropped rather than refused.
  const result = resolvedSnapshotFixture();

  const parsed = entitlementResolutionSchema.safeParse({
    status: 'resolved',
    snapshot: { ...result.snapshot, someFieldFromALaterRelease: 'whatever' },
  });

  assert.equal(parsed.success, true, 'an unknown key must be dropped, never rejected');
  assert.equal(
    'someFieldFromALaterRelease' in parsed.data.snapshot,
    false,
    'and dropped rather than passed through, so nothing downstream reads an unvalidated field',
  );
});

test('the outer envelope is still strict, because nobody ever adds a key to it', () => {
  const result = resolvedSnapshotFixture();

  assert.equal(
    entitlementResolutionSchema.safeParse({ ...result, extra: 1 }).success,
    false,
    'the discriminator and the payload are the whole envelope; an extra key there is a real defect',
  );
});

test('the wire strip removes exactly the three composition fields and nothing else', () => {
  const result = resolvedSnapshotFixture();
  const stripped = stripUndeployedCompositionFields(result);

  for (const field of ['moduleSet', 'moduleRevision', 'capabilitySources']) {
    assert.equal(field in stripped.snapshot, false, `${field} must not reach an old IAM pod`);
  }
  // Everything else is untouched — a strip that also dropped `entitlements` would silently resolve
  // every customer to nothing, which is the failure this whole seam exists to prevent.
  const { moduleSet, moduleRevision, capabilitySources, ...expected } = result.snapshot;
  void moduleSet;
  void moduleRevision;
  void capabilitySources;
  assert.deepEqual(stripped.snapshot, expected);
});

test('the stripped snapshot is exactly what the ALREADY-DEPLOYED strict schema would accept', () => {
  // The point of the strip, asserted against a reconstruction of the schema the running pod holds:
  // the same object, `.strict()`, without the three fields. If this ever goes red the strip has
  // stopped matching the thing it exists to satisfy.
  const stripped = stripUndeployedCompositionFields(resolvedSnapshotFixture());

  assert.deepEqual(
    Object.keys(stripped.snapshot).sort(),
    [
      'appliedGrantIds',
      'appliedHoldIds',
      'entitlementRevision',
      'entitlements',
      'evaluatedAt',
      'planId',
      'subscriptionId',
      'tenantId',
      'version',
    ],
    'the previous release’s snapshot key set, exactly — a strict schema rejects any addition',
  );
});

test('the strip leaves an unresolved resolution alone', () => {
  const failure = { status: 'unresolved', tenantId: 'acme', failures: [] };
  assert.equal(stripUndeployedCompositionFields(failure), failure);
});

// MERGING WITH `mtp/d15-modules-schema`: THE CONFLICT HERE IS A TRAP, AND IT IS MECHANICAL RATHER
// THAN SEMANTIC — which is why it is written at the exact line somebody will be standing on.
//
// Both branches APPEND tests at this EOF, so git presents one conflict hunk whose two sides SHARE
// the trailing `});` above. Taking the union — the resolution this shape invites — consumes that
// closer once and leaves the LAST test unterminated, turning the whole file into a syntax error
// rather than a failing assertion. Keep both blocks of tests AND re-add one `});` by hand.
//
// The semantic half of the same merge is recorded in
// `tools/deploy/tenancy-plan-catalogue.test.mjs` and enforced by a gate there: this lane must not
// reach trunk or a cluster without that branch.
