import test from 'node:test';
import assert from 'node:assert/strict';
import {
  billableAiServiceSchema,
  computeSubscriptionCharge,
  effectiveEntitlementSubscriptionSchema,
  planCatalogueEntrySchema,
  planUsageBillingSchema,
  recordingModeSchema,
  subscriptionBillingTermsSchema,
} from '../dist/billing-entitlements.js';

const window = { unit: 'month', count: 1 };

/**
 * The plan as a plain object, NOT parsed. `planEntry` below is the same thing through the real
 * schema; the unparsed form exists so a test can hand `computeSubscriptionCharge` the kind of plan a
 * caller can actually build in TypeScript — empty rate card, zero price, duplicate row — none of
 * which the type refuses.
 */
function planObject({
  planId = 'starter',
  floorMinor = 50_000,
  rates = [
    { service: 'motion_intrusion', unitPriceMinor: 25_000 },
    { service: 'face_recognition', unitPriceMinor: 50_000 },
    { service: 'tracking', unitPriceMinor: 100_000 },
  ],
  rateCardVersion = 1,
  minBillableCameras = 2,
  recordingRetentionDays = 90,
  gstTreatment = 'exclusive',
  gstRateBasisPoints = 1800,
  billingCadence = 'monthly',
  // A yearly plan has to declare what `amountMinor` means, so every yearly example below reads as a
  // plan an operator could actually seed. The one test that proves the rule passes `null`.
  amountBasis = billingCadence === 'yearly' ? 'monthly_floor' : null,
  cameraHours = { kind: 'unlimited', window },
  degradedCapabilities = null,
  degradedCameraHours = null,
  usageBilling = undefined,
  omitUsageBilling = false,
} = {}) {
  const entitlements = { capabilities: ['core.view'], cameraHours };
  const entry = {
    planId,
    catalogueRevision: 1,
    displayName: planId,
    entitlements,
    commercialTerms: {
      billingCadence,
      amountMinor: floorMinor,
      ...(amountBasis === null ? {} : { amountBasis }),
      currency: 'INR',
      gstInvoicing: {
        treatment: gstTreatment,
        rateBasisPoints: gstRateBasisPoints,
        invoicePolicyRef: 'pack-13/gst',
      },
    },
    renewalFailurePolicy: {
      resolution: 'captured_for_later_billing_lifecycle_lane',
      gracePeriodHours: 72,
      degradationWindowHours: 168,
      degradedEntitlements: {
        capabilities: degradedCapabilities ?? entitlements.capabilities,
        cameraHours: degradedCameraHours ?? cameraHours,
      },
    },
  };
  if (!omitUsageBilling) {
    entry.usageBilling = usageBilling ?? {
      rateCardVersion,
      perCameraAiRates: rates,
      minBillableCameras,
      recordingRetentionDays,
      recordingModes: ['full_event', 'images_only'],
    };
  }
  return entry;
}

/** The two launch plans exactly as pack 13 approves them, built through the real schema. */
function planEntry(options) {
  return planCatalogueEntrySchema.parse(planObject(options));
}

const starter = () => planEntry();
const business = () =>
  planEntry({
    planId: 'business',
    floorMinor: 250_000,
    minBillableCameras: 10,
    recordingRetentionDays: 180,
    rates: [
      { service: 'motion_intrusion', unitPriceMinor: 25_000 },
      { service: 'face_recognition', unitPriceMinor: 50_000 },
      { service: 'tracking', unitPriceMinor: 100_000 },
      { service: 'lpr', unitPriceMinor: 100_000 },
    ],
  });

/**
 * A subscription and the usage it accrued. `planId` is stated by the SUBSCRIPTION, so every call
 * below that bills a plan other than `starter` has to say so — which is the point of the field:
 * the terms are the sale's, not a copy of the plan's.
 */
const use = (
  assignments,
  pinnedRateCardVersion = 1,
  billingCadence = 'monthly',
  planId = 'starter',
) => ({
  subscription: { subscriptionId: 'sub-1', planId, billingCadence, pinnedRateCardVersion },
  assignments,
});
/** The same usage sold on a yearly term. */
const useYear = (assignments, pinnedRateCardVersion = 1, planId = 'starter') =>
  use(assignments, pinnedRateCardVersion, 'yearly', planId);

function computed(plan, usage) {
  const result = computeSubscriptionCharge(plan, usage);
  assert.equal(result.status, 'computed', JSON.stringify(result));
  return result.charge;
}

function refused(plan, usage) {
  const result = computeSubscriptionCharge(plan, usage);
  assert.equal(result.status, 'refused', JSON.stringify(result));
  assert.ok(result.failures.length >= 1);
  assert.equal(result.charge, undefined);
  return result.failures;
}

// ---------------------------------------------------------------------------
// The schema stays additive
// ---------------------------------------------------------------------------

test('a catalogue entry that predates usage billing still parses', () => {
  // The key is genuinely ABSENT, not present-and-undefined — the runtime half of
  // `_UsageBillingIsOptional`, which asserts the same omission at compile time.
  const raw = planObject({ omitUsageBilling: true });
  assert.equal('usageBilling' in raw, false);
  const entry = planEntry({ omitUsageBilling: true });
  assert.equal(entry.usageBilling, undefined);
  assert.equal(entry.planId, 'starter');
});

test('a plan with no rate card is refused, never billed at zero', () => {
  const failures = refused(planEntry({ omitUsageBilling: true }), use([]));
  assert.equal(failures[0].code, 'plan_has_no_rate_card');
});

/**
 * THE D15 MODULE PRICE LINE, held to `perCameraAiRates`'s discipline verbatim: A MODULE A PLAN DOES
 * NOT SELL IS EXPRESSED BY ABSENCE, NEVER BY A ZERO.
 *
 * `modules` was added to the rate card by the D15 lane and nothing pinned it — the schema said
 * `.positive()` and no test would have noticed it becoming `.nonnegative()`. A zero here reads as
 * "free" on an invoice and as "offered" to the console's price preview, which is how a module gets
 * composed onto a customer and billed at nothing. That is the exact failure the sibling test below
 * stops for AI services; the two row types are now guarded the same way.
 *
 * The absence half is asserted in the same test as the zero half deliberately. "Absent parses" and
 * "zero is refused" are one rule stated twice, and splitting them lets somebody satisfy the first
 * while deleting the second.
 */
test('the rate card refuses a zero-priced module and a duplicated module, and absence is not zero', () => {
  const base = {
    rateCardVersion: 1,
    perCameraAiRates: [{ service: 'motion_intrusion', unitPriceMinor: 25_000 }],
    minBillableCameras: 2,
    recordingRetentionDays: 90,
    recordingModes: ['full_event'],
  };

  // ABSENCE: a rate card that prices cameras and sells no module is a real thing and must parse.
  const absent = planUsageBillingSchema.safeParse(base);
  assert.equal(absent.success, true);
  assert.equal(absent.data.modules, undefined);

  // A priced module parses, so the refusals below are about the price and not about the field.
  assert.equal(
    planUsageBillingSchema.safeParse({
      ...base,
      modules: [{ module: 'analytics', unitPriceMinor: 150_000 }],
    }).success,
    true,
  );

  // ZERO: refused. This is the assertion `unitPriceMinor: z.number().int().positive()` exists for.
  assert.equal(
    planUsageBillingSchema.safeParse({
      ...base,
      modules: [{ module: 'lnpr', unitPriceMinor: 0 }],
    }).success,
    false,
    'a module priced at zero must be refused: a plan that does not sell a module says so by ABSENCE, and a zero would invoice a sold module at nothing',
  );

  // Negative too, so `.positive()` cannot be softened to a sign check that still admits zero.
  assert.equal(
    planUsageBillingSchema.safeParse({
      ...base,
      modules: [{ module: 'lnpr', unitPriceMinor: -1 }],
    }).success,
    false,
  );

  // TWO ROWS FOR ONE MODULE IS TWO PRICES; the superRefine names the offender.
  const duplicated = planUsageBillingSchema.safeParse({
    ...base,
    modules: [
      { module: 'watchlist', unitPriceMinor: 100_000 },
      { module: 'watchlist', unitPriceMinor: 1 },
    ],
  });
  assert.equal(duplicated.success, false);
  assert.match(duplicated.error.issues[0].message, /duplicate rate card module: watchlist/);
});

test('the rate card refuses a zero price and a duplicated service', () => {
  const base = {
    rateCardVersion: 1,
    perCameraAiRates: [{ service: 'motion_intrusion', unitPriceMinor: 25_000 }],
    minBillableCameras: 2,
    recordingRetentionDays: 90,
    recordingModes: ['full_event'],
  };
  assert.equal(planUsageBillingSchema.safeParse(base).success, true);
  assert.equal(
    planUsageBillingSchema.safeParse({
      ...base,
      perCameraAiRates: [{ service: 'lpr', unitPriceMinor: 0 }],
    }).success,
    false,
  );
  const duplicated = planUsageBillingSchema.safeParse({
    ...base,
    perCameraAiRates: [
      { service: 'tracking', unitPriceMinor: 100_000 },
      { service: 'tracking', unitPriceMinor: 1 },
    ],
  });
  assert.equal(duplicated.success, false);
  assert.match(duplicated.error.issues[0].message, /duplicate rate card service: tracking/);
  assert.equal(
    planUsageBillingSchema.safeParse({ ...base, recordingModes: ['full_event', 'full_event'] })
      .success,
    false,
  );
});

test('the vocabulary is the four rate-card rows and the two recording modes', () => {
  assert.deepEqual(billableAiServiceSchema.options, [
    'motion_intrusion',
    'face_recognition',
    'tracking',
    'lpr',
  ]);
  assert.deepEqual(recordingModeSchema.options, ['full_event', 'images_only']);
});

// ---------------------------------------------------------------------------
// R1 — the owner's own worked examples, verbatim
// ---------------------------------------------------------------------------

test("owner's worked example: starter, 4 cameras, 2 motion + 1 face + 1 tracking = 2360 rupees", () => {
  // "a shop with 4 cameras - 2 on Motion+Intrusion, 1 also on Face, 1 on Tracking"
  const charge = computed(
    starter(),
    use([
      { cameraId: 'cam-1', service: 'motion_intrusion' },
      { cameraId: 'cam-2', service: 'motion_intrusion' },
      { cameraId: 'cam-2', service: 'face_recognition' },
      { cameraId: 'cam-3', service: 'tracking' },
    ]),
  );
  assert.deepEqual(charge.lineItems, [
    {
      service: 'motion_intrusion',
      assignments: 2,
      unitPriceMinor: 25_000,
      amountMinor: 50_000,
    },
    {
      service: 'face_recognition',
      assignments: 1,
      unitPriceMinor: 50_000,
      amountMinor: 50_000,
    },
    { service: 'tracking', assignments: 1, unitPriceMinor: 100_000, amountMinor: 100_000 },
  ]);
  assert.equal(charge.usageSubtotalMinor, 200_000); // 2000 rupees
  assert.equal(charge.chargedBasis, 'usage');
  assert.equal(charge.subtotalMinor, 200_000);
  assert.equal(charge.taxMinor, 36_000); // 18%
  assert.equal(charge.totalMinor, 236_000); // 2360 rupees
});

test('one camera running three services is three billable assignments, not one camera', () => {
  const charge = computed(
    starter(),
    use([
      { cameraId: 'cam-1', service: 'motion_intrusion' },
      { cameraId: 'cam-1', service: 'face_recognition' },
      { cameraId: 'cam-1', service: 'tracking' },
    ]),
  );
  assert.equal(charge.usageSubtotalMinor, 175_000);
  assert.equal(charge.lineItems.length, 3);
  charge.lineItems.forEach((line) => assert.equal(line.assignments, 1));
});

// ---------------------------------------------------------------------------
// R2 — the floor
// ---------------------------------------------------------------------------

test("owner's worked example: starter, 1 camera on motion, pays the 500 rupee floor = 590", () => {
  const charge = computed(starter(), use([{ cameraId: 'cam-1', service: 'motion_intrusion' }]));
  assert.equal(charge.usageSubtotalMinor, 25_000); // 250 rupees of usage
  assert.equal(charge.floorMinor, 50_000); // 500 rupee floor
  assert.equal(charge.chargedBasis, 'floor');
  assert.equal(charge.subtotalMinor, 50_000);
  assert.equal(charge.taxMinor, 9_000);
  assert.equal(charge.totalMinor, 59_000); // 590 rupees
});

test('usage exactly equal to the floor is charged on the usage basis', () => {
  const charge = computed(
    starter(),
    use([
      { cameraId: 'cam-1', service: 'motion_intrusion' },
      { cameraId: 'cam-2', service: 'motion_intrusion' },
    ]),
  );
  assert.equal(charge.usageSubtotalMinor, 50_000);
  assert.equal(charge.chargedBasis, 'usage');
  assert.equal(charge.subtotalMinor, 50_000);
});

test('business carries its own 2500 rupee floor and 10 camera minimum', () => {
  const charge = computed(
    business(),
    use([{ cameraId: 'cam-1', service: 'lpr' }], 1, 'monthly', 'business'),
  );
  assert.equal(charge.floorMinor, 250_000);
  assert.equal(charge.minBillableCameras, 10);
  assert.equal(charge.chargedBasis, 'floor');
  assert.equal(charge.totalMinor, 295_000);
});

// ---------------------------------------------------------------------------
// R3 — a service the plan does not offer is REFUSED
// ---------------------------------------------------------------------------

test('number-plate on starter is refused, not billed at zero and not dropped', () => {
  const failures = refused(
    starter(),
    use([
      { cameraId: 'cam-1', service: 'motion_intrusion' },
      { cameraId: 'cam-2', service: 'lpr' },
    ]),
  );
  assert.equal(failures.length, 1);
  assert.equal(failures[0].code, 'service_not_in_rate_card');
  assert.match(failures[0].reason, /does not offer AI service: lpr/);
});

test('number-plate on business is billed at its own rate', () => {
  const charge = computed(
    business(),
    use([{ cameraId: 'cam-1', service: 'lpr' }], 1, 'monthly', 'business'),
  );
  assert.deepEqual(charge.lineItems, [
    { service: 'lpr', assignments: 1, unitPriceMinor: 100_000, amountMinor: 100_000 },
  ]);
});

test('every unoffered service is reported, not just the first', () => {
  const oneRow = planEntry({ rates: [{ service: 'motion_intrusion', unitPriceMinor: 25_000 }] });
  const failures = refused(
    oneRow,
    use([
      { cameraId: 'cam-1', service: 'tracking' },
      { cameraId: 'cam-2', service: 'lpr' },
      { cameraId: 'cam-3', service: 'tracking' },
    ]),
  );
  assert.deepEqual(
    failures.map((failure) => failure.reason.split(': ').pop()),
    ['lpr', 'tracking'],
  );
});

// ---------------------------------------------------------------------------
// R4 — GST is exclusive, taken from the plan, rounded half-up
// ---------------------------------------------------------------------------

test('the GST rate comes from the plan, never a constant', () => {
  const fivePercent = planEntry({ gstRateBasisPoints: 500 });
  const charge = computed(fivePercent, use([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(charge.taxRateBasisPoints, 500);
  assert.equal(charge.subtotalMinor, 100_000);
  assert.equal(charge.taxMinor, 5_000);
  assert.equal(charge.totalMinor, 105_000);
});

test('tax is added on top of the subtotal, never carved out of it', () => {
  const charge = computed(starter(), use([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(charge.totalMinor, charge.subtotalMinor + charge.taxMinor);
  assert.ok(charge.totalMinor > charge.subtotalMinor);
});

test('a tax tie rounds HALF-UP: 25 paise at 18% is 4.5 and bills as 5', () => {
  const tiny = planEntry({
    floorMinor: 0,
    rates: [{ service: 'motion_intrusion', unitPriceMinor: 25 }],
  });
  const charge = computed(tiny, use([{ cameraId: 'cam-1', service: 'motion_intrusion' }]));
  assert.equal(charge.subtotalMinor, 25);
  assert.equal(charge.taxMinor, 5);
  assert.equal(charge.totalMinor, 30);
});

test('a tax below the tie rounds DOWN: 24 paise at 18% is 4.32 and bills as 4', () => {
  const tiny = planEntry({
    floorMinor: 0,
    rates: [{ service: 'motion_intrusion', unitPriceMinor: 24 }],
  });
  const charge = computed(tiny, use([{ cameraId: 'cam-1', service: 'motion_intrusion' }]));
  assert.equal(charge.taxMinor, 4);
});

test('a not_applicable GST treatment charges no tax; an inclusive one is refused', () => {
  const exempt = planEntry({ gstTreatment: 'not_applicable', gstRateBasisPoints: 1800 });
  const charge = computed(exempt, use([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(charge.taxRateBasisPoints, 0);
  assert.equal(charge.taxMinor, 0);
  assert.equal(charge.totalMinor, charge.subtotalMinor);

  const failures = refused(
    planEntry({ gstTreatment: 'inclusive' }),
    use([{ cameraId: 'cam-1', service: 'tracking' }]),
  );
  assert.equal(failures[0].code, 'gst_treatment_not_supported');
});

// ---------------------------------------------------------------------------
// R5 — duplicates count once
// ---------------------------------------------------------------------------

test('a duplicated (camera, service) pair counts once', () => {
  const charge = computed(
    starter(),
    use([
      { cameraId: 'cam-1', service: 'tracking' },
      { cameraId: 'cam-1', service: 'tracking' },
      { cameraId: 'cam-1', service: 'tracking' },
    ]),
  );
  assert.equal(charge.lineItems[0].assignments, 1);
  assert.equal(charge.usageSubtotalMinor, 100_000);
});

test('the same camera on two services is two assignments, not a duplicate', () => {
  const charge = computed(
    starter(),
    use([
      { cameraId: 'cam-1', service: 'tracking' },
      { cameraId: 'cam-1', service: 'face_recognition' },
    ]),
  );
  assert.equal(charge.usageSubtotalMinor, 150_000);
});

// ---------------------------------------------------------------------------
// R6 — empty usage charges the floor
// ---------------------------------------------------------------------------

test('an empty usage set on a plan with a floor charges the floor, not zero', () => {
  const charge = computed(starter(), use([]));
  assert.deepEqual(charge.lineItems, []);
  assert.equal(charge.usageSubtotalMinor, 0);
  assert.equal(charge.chargedBasis, 'floor');
  assert.equal(charge.subtotalMinor, 50_000);
  assert.equal(charge.totalMinor, 59_000);
});

test('an empty usage set on a zero-floor plan charges zero', () => {
  const charge = computed(planEntry({ floorMinor: 0 }), use([]));
  assert.equal(charge.totalMinor, 0);
});

// ---------------------------------------------------------------------------
// The pinned rate-card version
// ---------------------------------------------------------------------------

test('a bill is refused when the pinned rate-card version is not the one published', () => {
  const failures = refused(starter(), use([{ cameraId: 'cam-1', service: 'tracking' }], 2));
  assert.equal(failures[0].code, 'rate_card_version_mismatch');
  assert.match(failures[0].reason, /pins rate card version 2 but plan starter publishes 1/);
});

test('a repriced card bills the pinned version it was computed against', () => {
  const v2 = planEntry({
    rateCardVersion: 2,
    rates: [{ service: 'face_recognition', unitPriceMinor: 60_000 }],
  });
  const charge = computed(v2, use([{ cameraId: 'cam-1', service: 'face_recognition' }], 2));
  assert.equal(charge.rateCardVersion, 2);
  assert.equal(charge.usageSubtotalMinor, 60_000);
});

test('malformed usage is refused rather than silently counted', () => {
  assert.equal(
    refused(starter(), use([{ cameraId: '  ', service: 'tracking' }]))[0].code,
    'invalid_usage_input',
  );
  assert.equal(
    refused(starter(), use([{ cameraId: 'cam-1', service: 'weather' }]))[0].code,
    'invalid_usage_input',
  );
  // A rate-card version of 0 is refused BY THE POSITIVITY RULE, and the assertion says so. The
  // earlier form passed a subscription that also stated no cadence, which already guarantees
  // `invalid_usage_input` on its own — so deleting the positivity check entirely would have left
  // this green. Every other field is valid here, and the reason has to name the one that is not.
  const zeroVersion = computeSubscriptionCharge(starter(), {
    subscription: {
      subscriptionId: 'sub-1',
      planId: 'starter',
      billingCadence: 'monthly',
      pinnedRateCardVersion: 0,
    },
    assignments: [],
  });
  assert.equal(zeroVersion.failures[0].code, 'invalid_usage_input');
  assert.match(zeroVersion.failures[0].reason, /subscription\.pinnedRateCardVersion/);
});

// ---------------------------------------------------------------------------
// The cadence — `amountMinor` is the MONTHLY floor, the cadence says how many
// months are taken at once (owner, 2026-08-12: "pay 10 months, get 12")
// ---------------------------------------------------------------------------

const starterYearly = () => planEntry({ billingCadence: 'yearly' });

test('a monthly plan bills one month and covers one month', () => {
  const charge = computed(starter(), use([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(charge.billingCadence, 'monthly');
  assert.equal(charge.monthsBilled, 1);
  assert.equal(charge.monthsCovered, 1);
  // The monthly basis and the charged subtotal are the same number on a monthly plan, which is why
  // every example above still reads `subtotalMinor` and did not have to change.
  assert.equal(charge.monthlySubtotalMinor, charge.subtotalMinor);
});

test("owner's worked example on a yearly term: 10 x 2360 is 23600 rupees, charged once", () => {
  const charge = computed(
    starterYearly(),
    useYear([
      { cameraId: 'cam-1', service: 'motion_intrusion' },
      { cameraId: 'cam-2', service: 'motion_intrusion' },
      { cameraId: 'cam-2', service: 'face_recognition' },
      { cameraId: 'cam-3', service: 'tracking' },
    ]),
  );
  assert.equal(charge.billingCadence, 'yearly');
  assert.equal(charge.monthsBilled, 10);
  assert.equal(charge.monthsCovered, 12); // the two free months are visible in the data
  // The line items and the usage subtotal stay MONTHLY: an invoice has to show the rate the
  // customer agreed to per camera per month, not that rate multiplied by ten.
  assert.deepEqual(
    charge.lineItems.map((line) => line.amountMinor),
    [50_000, 50_000, 100_000],
  );
  assert.equal(charge.usageSubtotalMinor, 200_000);
  assert.equal(charge.floorMinor, 50_000);
  assert.equal(charge.chargedBasis, 'usage');
  assert.equal(charge.monthlySubtotalMinor, 200_000); // 2000 rupees a month
  assert.equal(charge.subtotalMinor, 2_000_000); // x10 = 20000 rupees
  assert.equal(charge.taxMinor, 360_000);
  assert.equal(charge.totalMinor, 2_360_000); // 23600 rupees, one payment
});

test('the floor is monthly and is multiplied: starter yearly at the floor is 5000 rupees + GST', () => {
  // One camera on Motion+Intrusion is 250 rupees of usage against a 500 rupee monthly floor, so the
  // floor decides the month and the year is ten of those floors — the 5000 + GST the owner implied.
  const charge = computed(
    starterYearly(),
    useYear([{ cameraId: 'cam-1', service: 'motion_intrusion' }]),
  );
  assert.equal(charge.chargedBasis, 'floor');
  assert.equal(charge.monthlySubtotalMinor, 50_000);
  assert.equal(charge.subtotalMinor, 500_000); // 5000 rupees
  assert.equal(charge.taxMinor, 90_000);
  assert.equal(charge.totalMinor, 590_000); // 5900 rupees
});

test('business yearly at its floor is 25000 rupees + GST', () => {
  const yearly = planEntry({
    planId: 'business',
    billingCadence: 'yearly',
    floorMinor: 250_000,
    minBillableCameras: 10,
  });
  const charge = computed(
    yearly,
    useYear([{ cameraId: 'cam-1', service: 'motion_intrusion' }], 1, 'business'),
  );
  assert.equal(charge.subtotalMinor, 2_500_000); // 25000 rupees
  assert.equal(charge.totalMinor, 2_950_000); // + 18% GST
});

test('the year is taxed ONCE on the year, not as ten separately rounded months', () => {
  // 25 paise a month. A month taxes 4.5 paise and rounds HALF-UP to 5, so ten rounded months are
  // 300; the year taxes 250 paise at 18% = 45 exactly and totals 295. One payment carries one
  // taxable value, not ten roundings.
  //
  // SIZED, because "the ordering matters" invites a hunt for rupees that are not there. The gap is
  // at most 5 paise for ANY input — `10 x round(x) - round(10 x)` is bounded by 5 — and it is
  // exactly 0 on every plan the owner's approved card can express, because at 1800 basis points the
  // tax is exact whenever the subtotal divides by 50, which every sum of 25,000-paise rows and both
  // floors do. This test needs a 25-paise row, which no approved card carries, to exhibit it at all.
  const rates = [{ service: 'motion_intrusion', unitPriceMinor: 25 }];
  const cam = [{ cameraId: 'cam-1', service: 'motion_intrusion' }];
  const monthly = computed(planEntry({ floorMinor: 0, rates }), use(cam));
  assert.equal(monthly.taxMinor, 5);
  assert.equal(monthly.totalMinor, 30);

  const yearly = computed(
    planEntry({ floorMinor: 0, rates, billingCadence: 'yearly' }),
    useYear(cam),
  );
  assert.equal(yearly.subtotalMinor, 250);
  assert.equal(yearly.taxMinor, 45);
  assert.equal(yearly.totalMinor, 295);
  assert.equal(monthly.totalMinor * 10 - yearly.totalMinor, 5); // the whole divergence, in paise

  // And on the owner's own worked example the two orderings agree exactly, which is the case that
  // will actually be invoiced.
  const approved = [
    { cameraId: 'cam-1', service: 'motion_intrusion' },
    { cameraId: 'cam-2', service: 'face_recognition' },
  ];
  const approvedMonth = computed(starter(), use(approved));
  const approvedYear = computed(starterYearly(), useYear(approved));
  assert.equal(approvedMonth.totalMinor * 10, approvedYear.totalMinor);
});

test('a cadence-none plan is refused, never billed at its amountMinor', () => {
  const sponsored = planEntry({
    billingCadence: 'none',
    floorMinor: 90_000,
    cameraHours: { kind: 'capped', hours: 100, window },
  });
  // D10 deleted the free tier: there is no recurring price to multiply, so no number is emitted.
  // The WHOLE failure object is compared rather than pattern-matched. The earlier form asserted
  // only that the JSON carried no `amountMinor"` key, which nothing was ever going to produce — it
  // ran green against a mutation that interpolated the plan's amount straight into the reason
  // string, because an interpolated number is not a key.
  assert.deepEqual(refused(sponsored, use([])), [
    {
      code: 'billing_cadence_not_billable',
      reason: 'plan starter bills on cadence none; there is no recurring price to charge',
    },
  ]);
});

// ---------------------------------------------------------------------------
// The cadence is checked against the subscription, not taken from the plan alone
// ---------------------------------------------------------------------------

test('a subscription sold monthly against a yearly plan is refused, not billed one month of ten', () => {
  // The 10x this guard exists for: without it the customer pays 590 for a year they agreed 5,900
  // for, and every field of the breakdown is internally consistent, so the invoice looks right.
  const failures = refused(
    starterYearly(),
    use([{ cameraId: 'cam-1', service: 'motion_intrusion' }]),
  );
  assert.equal(failures[0].code, 'billing_cadence_mismatch');
  assert.match(failures[0].reason, /billed monthly but plan starter publishes yearly/);
});

test('a subscription sold yearly against a monthly plan is refused just as hard', () => {
  const failures = refused(
    starter(),
    useYear([{ cameraId: 'cam-1', service: 'motion_intrusion' }]),
  );
  assert.equal(failures[0].code, 'billing_cadence_mismatch');
  assert.match(failures[0].reason, /billed yearly but plan starter publishes monthly/);
});

test('usage that does not state a cadence at all is refused, never defaulted to monthly', () => {
  const result = computeSubscriptionCharge(starter(), {
    subscription: { subscriptionId: 'sub-1', planId: 'starter', pinnedRateCardVersion: 1 },
    assignments: [],
  });
  assert.equal(result.status, 'refused');
  assert.equal(result.failures[0].code, 'invalid_usage_input');
  assert.match(result.failures[0].reason, /subscription\.billingCadence/);
});

test('a subscription is refused against a plan it was not sold on, before any arithmetic', () => {
  // The terms have to be the SALE's, and the plan id is what says so. A subscription sold on
  // business, billed against starter's rate card, produces a complete and internally consistent
  // invoice at the wrong prices — starter has no number-plate row at all, so the customer would be
  // refused a service they pay for, or charged a floor they never agreed to.
  const failures = refused(
    starter(),
    use([{ cameraId: 'cam-1', service: 'motion_intrusion' }], 1, 'monthly', 'business'),
  );
  assert.deepEqual(failures, [
    {
      code: 'subscription_plan_mismatch',
      reason: 'subscription sub-1 is sold on plan business but the plan given is starter',
    },
  ]);
});

test('a subscription that names no plan and no sale is refused, never assumed to mean this one', () => {
  const noPlan = computeSubscriptionCharge(starter(), {
    subscription: { subscriptionId: 'sub-1', billingCadence: 'monthly', pinnedRateCardVersion: 1 },
    assignments: [],
  });
  assert.equal(noPlan.status, 'refused');
  assert.equal(noPlan.failures[0].code, 'invalid_usage_input');
  assert.match(noPlan.failures[0].reason, /subscription\.planId/);

  // `subscriptionId` is asserted here BECAUSE it is unused by the arithmetic. Nothing else in this
  // file can notice it going missing — measured: making it optional left all 55 tests green — and
  // it is the field that forces a caller to name the sale rather than assemble all four terms out
  // of the plan it already has open, which is the whole reason the cadence comparison is worth
  // making.
  const noSale = computeSubscriptionCharge(starter(), {
    subscription: { planId: 'starter', billingCadence: 'monthly', pinnedRateCardVersion: 1 },
    assignments: [],
  });
  assert.equal(noSale.status, 'refused');
  assert.equal(noSale.failures[0].code, 'invalid_usage_input');
  assert.match(noSale.failures[0].reason, /subscription\.subscriptionId/);
});

test('a cadence-none plan is refused before the cadence comparison, with the clearer message', () => {
  // `none` cannot appear on the usage side at all, so the two could only ever "mismatch". The plan
  // refusal is the one that names the real problem.
  const sponsored = planEntry({
    billingCadence: 'none',
    cameraHours: { kind: 'capped', hours: 100, window },
  });
  assert.equal(refused(sponsored, useYear([]))[0].code, 'billing_cadence_not_billable');
});

test('a monthly subtotal inside the exact range whose ten-month term is not is refused', () => {
  const plan = planEntry({
    billingCadence: 'yearly',
    floorMinor: 0,
    gstTreatment: 'not_applicable',
    rates: [{ service: 'tracking', unitPriceMinor: Number.MAX_SAFE_INTEGER }],
  });
  // The MONTH is exactly at the bound and bills fine on a monthly plan; only the x10 leaves it.
  assert.equal(
    computed(
      planEntry({
        floorMinor: 0,
        gstTreatment: 'not_applicable',
        rates: [{ service: 'tracking', unitPriceMinor: Number.MAX_SAFE_INTEGER }],
      }),
      use([{ cameraId: 'cam-1', service: 'tracking' }]),
    ).totalMinor,
    Number.MAX_SAFE_INTEGER,
  );
  const failures = refused(plan, useYear([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(failures[0].code, 'amount_exceeds_safe_range');
  assert.match(failures[0].reason, /10 months/);
});

// ---------------------------------------------------------------------------
// The money stays exact — an amount outside the safe-integer range is refused
// ---------------------------------------------------------------------------

test('the schema itself admits an integer too large to be exact, which is why the guard exists', () => {
  // `z.number().int()` is Number.isInteger, not Number.isSafeInteger: this parses today.
  const parsed = planCatalogueEntrySchema.safeParse(
    planObject({ floorMinor: Number.MAX_SAFE_INTEGER + 1 }),
  );
  assert.equal(parsed.success, true);
  // And the multiplication such a price feeds is silently wrong, while Number.isInteger says fine.
  assert.equal(3 * Number.MAX_SAFE_INTEGER, 27_021_597_764_222_972); // exact answer ends ...973
  assert.equal(Number.isInteger(3 * Number.MAX_SAFE_INTEGER), true);
  assert.equal(Number.isSafeInteger(3 * Number.MAX_SAFE_INTEGER), false);
});

test('a line item outside the exact range is refused, not silently mis-multiplied', () => {
  const huge = planEntry({
    floorMinor: 0,
    gstTreatment: 'not_applicable',
    rates: [{ service: 'tracking', unitPriceMinor: Number.MAX_SAFE_INTEGER }],
  });
  const failures = refused(
    huge,
    use([
      { cameraId: 'cam-1', service: 'tracking' },
      { cameraId: 'cam-2', service: 'tracking' },
      { cameraId: 'cam-3', service: 'tracking' },
    ]),
  );
  assert.equal(failures[0].code, 'amount_exceeds_safe_range');
  // The AMOUNT guard, named apart from the total guard below, so each one has its own proof and
  // an operator is told which number broke rather than only that the last one did.
  assert.match(failures[0].reason, /produces an amount outside the exact integer range/);
});

test('a subtotal exactly at the bound still bills — the guard refuses excess, not size', () => {
  const atBound = planEntry({
    floorMinor: 0,
    gstTreatment: 'not_applicable',
    rates: [{ service: 'tracking', unitPriceMinor: Number.MAX_SAFE_INTEGER }],
  });
  const charge = computed(atBound, use([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(charge.subtotalMinor, Number.MAX_SAFE_INTEGER);
  assert.equal(charge.totalMinor, Number.MAX_SAFE_INTEGER);
});

test('two line items each inside the bound whose SUM is not are refused', () => {
  const half = 2 ** 52; // two of these sum to exactly 2 ** 53, the first inexact integer
  assert.equal(Number.isSafeInteger(half), true);
  assert.equal(Number.isSafeInteger(half + half), false);
  const plan = planEntry({
    floorMinor: 0,
    gstTreatment: 'not_applicable',
    rates: [
      { service: 'motion_intrusion', unitPriceMinor: half },
      { service: 'tracking', unitPriceMinor: half },
    ],
  });
  const failures = refused(
    plan,
    use([
      { cameraId: 'cam-1', service: 'motion_intrusion' },
      { cameraId: 'cam-1', service: 'tracking' },
    ]),
  );
  assert.equal(failures[0].code, 'amount_exceeds_safe_range');
  assert.match(failures[0].reason, /produces an amount outside the exact integer range/);
});

test('a floor outside the exact range is refused even with no usage at all', () => {
  const plan = planEntry({ floorMinor: Number.MAX_SAFE_INTEGER + 1 });
  const failures = refused(plan, use([]));
  assert.equal(failures[0].code, 'amount_exceeds_safe_range');
  assert.match(failures[0].reason, /produces an amount outside the exact integer range/);
});

test('a tax multiply that leaves the exact range is refused rather than rounded to a wrong tax', () => {
  // Subtotal is exactly at the bound, so only `subtotal x 1800` leaves it.
  const plan = planEntry({
    floorMinor: 0,
    rates: [{ service: 'tracking', unitPriceMinor: Number.MAX_SAFE_INTEGER }],
  });
  const failures = refused(plan, use([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(failures[0].code, 'amount_exceeds_safe_range');
  assert.match(failures[0].reason, /basis points/);
});

test('a TOTAL outside the exact range is refused even when subtotal and tax are both inside it', () => {
  // 1 basis point: subtotal x 1 is exact and the tax is small, but subtotal + tax is not exact.
  const plan = planEntry({
    floorMinor: 0,
    gstRateBasisPoints: 1,
    rates: [{ service: 'tracking', unitPriceMinor: Number.MAX_SAFE_INTEGER }],
  });
  const failures = refused(plan, use([{ cameraId: 'cam-1', service: 'tracking' }]));
  assert.equal(failures[0].code, 'amount_exceeds_safe_range');
  assert.match(failures[0].reason, /total outside the exact integer range/);
});

// ---------------------------------------------------------------------------
// The PLAN is validated at the door, exactly as the usage is
// ---------------------------------------------------------------------------

test('an empty rate card is refused rather than producing a complete-looking zero invoice', () => {
  const failures = refused(planObject({ rates: [] }), use([]));
  assert.equal(failures[0].code, 'invalid_plan_input');
  assert.match(failures[0].reason, /perCameraAiRates/);
});

test('a zero-priced row is refused at the door, never billed at nothing', () => {
  const failures = refused(
    planObject({ rates: [{ service: 'lpr', unitPriceMinor: 0 }] }),
    use([{ cameraId: 'cam-1', service: 'lpr' }]),
  );
  assert.equal(failures[0].code, 'invalid_plan_input');
});

test('a duplicated rate-card row is refused at the door, never double-billed', () => {
  const failures = refused(
    planObject({
      rates: [
        { service: 'tracking', unitPriceMinor: 100_000 },
        { service: 'tracking', unitPriceMinor: 100_000 },
      ],
    }),
    use([{ cameraId: 'cam-1', service: 'tracking' }]),
  );
  assert.equal(failures[0].code, 'invalid_plan_input');
  assert.match(failures[0].reason, /duplicate rate card service: tracking/);
});

test('a structurally wrong plan is refused rather than throwing', () => {
  const failures = refused({ planId: 'starter' }, use([]));
  assert.equal(failures[0].code, 'invalid_plan_input');
});

// ---------------------------------------------------------------------------
// The schema refuses what only a deploy gate used to refuse
// ---------------------------------------------------------------------------

test('a yearly plan that does not declare its amount basis is refused by the schema', () => {
  // The 10x this literal exists for: `amountMinor` is a MONTHLY floor, so 50000 on a yearly plan
  // bills 5,000 rupees a year. A seed that meant 500 rupees a year cannot say so, and now cannot
  // stay silent about it either.
  const silent = planCatalogueEntrySchema.safeParse(
    planObject({ billingCadence: 'yearly', amountBasis: null }),
  );
  assert.equal(silent.success, false);
  assert.match(silent.error.issues[0].message, /amountMinor is the MONTHLY floor/);
  assert.deepEqual(silent.error.issues[0].path, ['commercialTerms', 'amountBasis']);

  assert.equal(
    planCatalogueEntrySchema.safeParse(planObject({ billingCadence: 'yearly' })).success,
    true,
  );
  // Not demanded where there is no second reading to confuse it with.
  assert.equal(
    planCatalogueEntrySchema.safeParse(planObject({ billingCadence: 'monthly' })).success,
    true,
  );
});

test('a degraded set that grants MORE than the plan is refused by the schema, not just by the gate', () => {
  // Measured before this rule existed: this exact entry parsed `success: true`, so not paying would
  // have handed the customer Number-plate, reports and forensics.
  const gaining = planCatalogueEntrySchema.safeParse(
    planObject({
      cameraHours: { kind: 'capped', hours: 0, window },
      degradedCapabilities: ['core.view', 'lnpr', 'reports', 'forensics'],
      degradedCameraHours: { kind: 'unlimited', window },
    }),
  );
  assert.equal(gaining.success, false);
  const messages = gaining.error.issues.map((issue) => issue.message);
  assert.deepEqual(
    messages.filter((message) => message.startsWith('degraded capability is absent')),
    [
      'degraded capability is absent from the plan: lnpr',
      'degraded capability is absent from the plan: reports',
      'degraded capability is absent from the plan: forensics',
    ],
  );
  assert.ok(messages.includes('degraded camera-hours are unlimited but the plan is capped'));
});

test('degraded camera-hours may not exceed the cap, and may not change the window to dodge it', () => {
  const capped = (hours, hoursWindow = window) => ({ kind: 'capped', hours, window: hoursWindow });
  const parse = (options) => planCatalogueEntrySchema.safeParse(planObject(options));

  assert.equal(
    parse({ cameraHours: capped(100), degradedCameraHours: capped(0) }).success,
    true,
    'degrading to zero hours is the normal case',
  );
  assert.equal(
    parse({ cameraHours: capped(100), degradedCameraHours: capped(101) }).success,
    false,
    'a lapsed customer must not gain an hour',
  );
  // 100 a month and 100 a day are the same number and a thirtyfold increase. Refused rather than
  // converted: there is no cross-window plan to serve, so a unit converter here would be arithmetic
  // nobody asked for on the money path.
  const crossWindow = parse({
    cameraHours: capped(100),
    degradedCameraHours: capped(100, { unit: 'day', count: 1 }),
  });
  assert.equal(crossWindow.success, false);
  assert.match(crossWindow.error.issues[0].message, /degraded camera-hours use window 1 day/);
  // But ZERO in another window is the plan an operator actually writes — capped by the month,
  // nothing per day while lapsed — and it must parse. No hours is no hours in any window, so
  // there is nothing here for the window rule to protect, and refusing it would have refused the
  // whole catalogue at tenancy startup and denied every customer in the cell their access.
  assert.equal(
    parse({
      cameraHours: capped(100),
      degradedCameraHours: capped(0, { unit: 'day', count: 1 }),
    }).success,
    true,
    'degrading to zero hours must not depend on the window it is written in',
  );
  // An unlimited plan can degrade to anything, because nothing is above unlimited.
  assert.equal(
    parse({
      cameraHours: { kind: 'unlimited', window },
      degradedCameraHours: capped(5, { unit: 'day', count: 1 }),
    }).success,
    true,
  );
});

// ---------------------------------------------------------------------------
// R7 — properties, over generated input rather than examples
// ---------------------------------------------------------------------------

/**
 * Deterministic generator, so a failure is reproducible from its seed alone.
 *
 * mulberry32 rather than a plain LCG, and the reason is a measured defect rather than taste: the
 * first draft used `(state * 1664525 + 1013904223) % bound`, whose LOW bits have a period of only a
 * few values, so `% 4` and `% 12` collapsed the space — across 200 seeds no service ever reached 4
 * distinct cameras, and a mutation that made the total FALL at the fourth assignment stayed green.
 * A property test over a degenerate generator is a property test that lies.
 */
function makeRandom(seed) {
  let state = seed >>> 0;
  return (bound) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * bound);
  };
}

const ALL_SERVICES = ['motion_intrusion', 'face_recognition', 'tracking', 'lpr'];

function randomAssignments(random, count) {
  return Array.from({ length: count }, () => ({
    cameraId: `cam-${random(12)}`,
    service: ALL_SERVICES[random(ALL_SERVICES.length)],
  }));
}

test('property: adding an assignment never decreases the total', () => {
  const plan = business();
  for (let seed = 1; seed <= 200; seed += 1) {
    const random = makeRandom(seed);
    // Grown one assignment at a time from empty, so EVERY per-service count boundary is crossed
    // and observed. Comparing two independently generated sets skips most of them: a discount that
    // only bites at the fourth camera on one service is invisible unless the walk passes through it.
    const assignments = randomAssignments(random, 4 + random(20));
    let previous = computed(plan, use([], 1, 'monthly', plan.planId));
    const growing = [];
    for (const assignment of assignments) {
      growing.push(assignment);
      const next = computed(plan, use(growing, 1, 'monthly', plan.planId));
      assert.ok(
        next.totalMinor >= previous.totalMinor,
        `seed ${seed} at ${growing.length}: total fell ${previous.totalMinor} -> ${next.totalMinor}`,
      );
      assert.ok(
        next.usageSubtotalMinor >= previous.usageSubtotalMinor,
        `seed ${seed} at ${growing.length}: subtotal fell ${previous.usageSubtotalMinor} -> ${next.usageSubtotalMinor}`,
      );
      previous = next;
    }
  }
});

test('property: the total is never below the floor, and every money field is an integer', () => {
  const plans = [starter(), business(), planEntry({ floorMinor: 0 })];
  for (let seed = 1; seed <= 200; seed += 1) {
    const random = makeRandom(seed);
    const plan = plans[random(plans.length)];
    const assignments = randomAssignments(random, random(14)).filter((assignment) =>
      plan.usageBilling.perCameraAiRates.some((rate) => rate.service === assignment.service),
    );
    const charge = computed(plan, use(assignments, 1, 'monthly', plan.planId));
    assert.ok(
      charge.totalMinor >= charge.floorMinor,
      `seed ${seed}: total ${charge.totalMinor} below floor ${charge.floorMinor}`,
    );
    assert.ok(charge.subtotalMinor >= charge.floorMinor, `seed ${seed}: subtotal below floor`);
    for (const field of [
      'usageSubtotalMinor',
      'floorMinor',
      'subtotalMinor',
      'taxMinor',
      'totalMinor',
    ]) {
      // isSafeInteger, not isInteger: an inexact product is still an "integer" to isInteger, so
      // the weaker check cannot see the one failure that puts a wrong number on an invoice.
      assert.ok(
        Number.isSafeInteger(charge[field]),
        `seed ${seed}: ${field} is not an exact integer: ${charge[field]}`,
      );
    }
    charge.lineItems.forEach((line) => {
      assert.ok(Number.isSafeInteger(line.amountMinor));
      assert.equal(line.amountMinor, line.assignments * line.unitPriceMinor);
    });
    assert.equal(
      charge.usageSubtotalMinor,
      charge.lineItems.reduce((total, line) => total + line.amountMinor, 0),
    );
    assert.equal(charge.totalMinor, charge.subtotalMinor + charge.taxMinor);
  }
});

test('property: a yearly term is exactly ten of the same month, never a re-derived bill', () => {
  // The monthly computation must run UNCHANGED and the year be derived from it. Anything that
  // forked the arithmetic — a second summation, a per-term rate, a floor applied once to the year —
  // shows up here as a line item or a monthly basis that stops matching.
  const monthlyPlan = business();
  const yearlyPlan = planEntry({
    planId: 'business',
    billingCadence: 'yearly',
    floorMinor: 250_000,
    minBillableCameras: 10,
    rates: [
      { service: 'motion_intrusion', unitPriceMinor: 25_000 },
      { service: 'face_recognition', unitPriceMinor: 50_000 },
      { service: 'tracking', unitPriceMinor: 100_000 },
      { service: 'lpr', unitPriceMinor: 100_000 },
    ],
  });
  for (let seed = 1; seed <= 200; seed += 1) {
    const random = makeRandom(seed);
    const assignments = randomAssignments(random, random(20));
    const month = computed(monthlyPlan, use(assignments, 1, 'monthly', 'business'));
    const year = computed(yearlyPlan, useYear(assignments, 1, 'business'));
    assert.deepEqual(year.lineItems, month.lineItems, `seed ${seed}: line items are not monthly`);
    assert.equal(year.usageSubtotalMinor, month.usageSubtotalMinor, `seed ${seed}: usage subtotal`);
    assert.equal(year.floorMinor, month.floorMinor, `seed ${seed}: floor is not monthly`);
    assert.equal(year.chargedBasis, month.chargedBasis, `seed ${seed}: basis diverged`);
    assert.equal(year.monthlySubtotalMinor, month.subtotalMinor, `seed ${seed}: monthly basis`);
    assert.equal(year.subtotalMinor, month.subtotalMinor * 10, `seed ${seed}: term subtotal`);
    assert.equal(year.totalMinor, year.subtotalMinor + year.taxMinor, `seed ${seed}: total`);
    assert.ok(Number.isSafeInteger(year.totalMinor), `seed ${seed}: total is not exact`);
  }
});

test('property: the function is pure — same answer twice, and no input is mutated', () => {
  const plan = business();
  for (let seed = 1; seed <= 100; seed += 1) {
    const random = makeRandom(seed);
    const assignments = randomAssignments(random, random(10));
    const usage = use(assignments, 1, 'monthly', 'business');
    const planBefore = JSON.stringify(plan);
    const usageBefore = JSON.stringify(usage);
    const first = computeSubscriptionCharge(plan, usage);
    const second = computeSubscriptionCharge(plan, usage);
    assert.deepEqual(first, second, `seed ${seed}: not deterministic`);
    assert.equal(JSON.stringify(plan), planBefore, `seed ${seed}: plan mutated`);
    assert.equal(JSON.stringify(usage), usageBefore, `seed ${seed}: usage mutated`);
  }
});

test('the terms cannot be spread from the one subscription shape this repository has', () => {
  // Pins the two facts `subscriptionBillingTermsSchema`'s comment states, because the sentence that
  // used to stand there claimed the opposite — that a caller holding a subscription row passes it
  // straight through — and nothing in the tree could see it was wrong. If a later lane makes that
  // pass-through real, this is the test it has to come through, and the comment goes with it.
  const effective = {
    subscriptionId: 'sub-1',
    tenantId: 'tenant-1',
    planId: 'starter',
    source: 'paid',
    billingCadence: 'monthly',
    effectiveEntitlements: {
      capabilities: ['core.view'],
      cameraHours: { kind: 'unlimited', window },
    },
    effectiveFrom: '2026-08-01T00:00:00.000Z',
    effectiveUntil: null,
  };
  assert.equal(effectiveEntitlementSubscriptionSchema.safeParse(effective).success, true);

  // 1. That row carries no pinned rate-card version, so it cannot supply all four terms.
  const withVersion = effectiveEntitlementSubscriptionSchema.safeParse({
    ...effective,
    pinnedRateCardVersion: 1,
  });
  assert.equal(withVersion.success, false);
  assert.deepEqual(
    withVersion.error.issues.map((issue) => issue.code),
    ['unrecognized_keys'],
  );

  // 2. And adding it there would not make a spread work: these terms are strict, so the row's five
  //    entitlement-side keys are refused.
  const asTerms = subscriptionBillingTermsSchema.safeParse({
    ...effective,
    pinnedRateCardVersion: 1,
  });
  assert.equal(asTerms.success, false);
  assert.deepEqual(
    asTerms.error.issues.find((issue) => issue.code === 'unrecognized_keys').keys.sort(),
    ['effectiveEntitlements', 'effectiveFrom', 'effectiveUntil', 'source', 'tenantId'],
  );
});
