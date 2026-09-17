import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  OperatorFactSchema,
  SiteBusinessTimePolicySchema,
  businessWindowForDate,
  businessWindowForInstant,
  calculateApprovedMallBalance,
} = require('../dist/operator-facts.js');

const policy = (overrides = {}) => ({
  contractVersion: 'site.business-time.v1',
  tenantId: 'test-tenant',
  siteId: 'test-site',
  version: 3,
  ianaTimezone: 'Asia/Kolkata',
  businessDayStartsAt: '07:00',
  boundaryDisambiguation: 'reject',
  source: 'admin_confirmed',
  effectiveFrom: '2020-01-01T00:00:00.000Z',
  confirmedBy: 'test-site-admin',
  ...overrides,
});
const fact = (overrides = {}) => ({
  responseVersion: 'operator.fact.v1',
  contractVersion: 2,
  tenantId: 'test-tenant',
  metric: 'area_people_count',
  status: 'available',
  value: 87,
  unit: 'people',
  calculation: 'direct_reading',
  scope: { kind: 'named_area', id: 'food-court', label: 'Food Court' },
  observedAt: '2026-09-05T01:29:00.000Z',
  businessDate: '2026-09-04',
  timezone: 'Asia/Kolkata',
  timePolicyVersion: 3,
  quality: { state: 'good' },
  source: {
    perimeterOrBoundaryIds: ['food-court'],
    methodVersion: 'direct-v1',
    exactness: 'direct_observation',
  },
  ...overrides,
});

test('Food Court 87 remains a direct named-area observation; a real zero remains available', () => {
  assert.equal(OperatorFactSchema.parse(fact()).value, 87);
  assert.equal(OperatorFactSchema.parse(fact({ value: 0 })).status, 'available');
});
test('unavailable is explicit and cannot be a numeric zero, NaN, or good-quality answer', () => {
  const missing = fact({
    status: 'unavailable',
    value: null,
    reason: 'sensor_missing',
    quality: { state: 'unknown' },
  });
  assert.equal(OperatorFactSchema.parse(missing).value, null);
  for (const value of [0, NaN, undefined])
    assert.equal(OperatorFactSchema.safeParse({ ...missing, value }).success, false);
  assert.equal(
    OperatorFactSchema.safeParse({ ...missing, quality: { state: 'good' } }).success,
    false,
  );
});
test('missing observation, site policy and exterior setup can be represented without fabricated context', () => {
  const missing = fact({
    status: 'unavailable',
    value: null,
    reason: 'site_policy_and_source_missing',
    quality: { state: 'unknown' },
    observedAt: null,
    businessDate: null,
    timezone: null,
    timePolicyVersion: null,
    source: null,
  });
  assert.equal(OperatorFactSchema.parse(missing).source, null);
  assert.equal(
    OperatorFactSchema.safeParse({ ...missing, status: 'available', value: 0 }).success,
    false,
  );
  for (const key of ['observedAt', 'businessDate', 'timezone', 'timePolicyVersion', 'source']) {
    const candidate = { ...missing };
    delete candidate[key];
    assert.equal(OperatorFactSchema.safeParse(candidate).success, false, key);
  }
});
test('direct area metric cannot advertise area sums and normalized lineage cannot repeat', () => {
  assert.equal(
    OperatorFactSchema.safeParse(fact({ calculation: 'sum_of_non_overlapping_areas' })).success,
    false,
  );
  assert.equal(
    OperatorFactSchema.safeParse(
      fact({
        source: { ...fact().source, perimeterOrBoundaryIds: ['door', ' door '] },
      }),
    ).success,
    false,
  );
});
test('fact calendar dates reject impossible dates and admit leap dates', () => {
  for (const date of ['2026-02-30', '2026-02-29', '2026-04-31', '2026-00-01', '2026-13-01']) {
    assert.equal(OperatorFactSchema.safeParse(fact({ businessDate: date })).success, false, date);
  }
  assert.equal(OperatorFactSchema.safeParse(fact({ businessDate: '2028-02-29' })).success, true);
});
test('all source-required fields are enforced and unknown unversioned fields refused', () => {
  for (const key of [
    'metric',
    'unit',
    'calculation',
    'scope',
    'observedAt',
    'timezone',
    'quality',
    'source',
  ]) {
    const candidate = fact();
    delete candidate[key];
    assert.equal(OperatorFactSchema.safeParse(candidate).success, false, key);
  }
  assert.equal(
    OperatorFactSchema.safeParse(fact({ unexpectedProviderField: true })).success,
    false,
  );
});
test('metric units, nonnegative integer counts and finite values cannot drift', () => {
  for (const patch of [
    { unit: 'seconds' },
    { value: 1.5 },
    { value: -1 },
    { value: Infinity },
    { value: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    assert.equal(OperatorFactSchema.safeParse(fact(patch)).success, false);
  }
  assert.equal(
    OperatorFactSchema.safeParse(
      fact({ metric: 'availability_percent', unit: 'percent', value: 101 }),
    ).success,
    false,
  );
});
test('entry/exit deltas and mall estimate retain different scope and method semantics', () => {
  for (const [metric, value] of [
    ['entry_crossings', 3],
    ['exit_crossings', 1],
  ]) {
    assert.equal(
      OperatorFactSchema.parse(
        fact({
          metric,
          value,
          unit: 'crossings',
          scope: { kind: 'boundary', id: 'door', label: 'Main Door' },
        }),
      ).value,
      value,
    );
  }
  assert.equal(
    OperatorFactSchema.safeParse(fact({ metric: 'entry_crossings', unit: 'crossings' })).success,
    false,
  );
  assert.equal(
    OperatorFactSchema.safeParse(fact({ metric: 'mall_occupancy_estimate', value: 230 })).success,
    false,
  );
  assert.equal(
    OperatorFactSchema.safeParse(fact({ calculation: 'entry_exit_balance' })).success,
    false,
  );
});
test('stale available reading keeps its observation and requires the explicit caveat', () => {
  assert.equal(OperatorFactSchema.safeParse(fact({ quality: { state: 'stale' } })).success, false);
  const stale = OperatorFactSchema.parse(
    fact({ quality: { state: 'stale', reason: 'expected_observation_missing' } }),
  );
  assert.equal(stale.value, 87);
  assert.equal(stale.observedAt, fact().observedAt);
});
test('approved exterior arithmetic returns 230; carried balance changes by +2 after rollover', () => {
  assert.deepEqual(
    calculateApprovedMallBalance({
      openingBalance: 0,
      exteriorCoverageConfirmed: true,
      approvedBoundaryIds: ['door'],
      boundaries: [{ boundaryId: 'door', entries: 1242 + 3, exits: 1014 + 1 }],
    }),
    { status: 'available', value: 230 },
  );
  assert.deepEqual(
    calculateApprovedMallBalance({
      openingBalance: 230,
      exteriorCoverageConfirmed: true,
      approvedBoundaryIds: ['door'],
      boundaries: [{ boundaryId: 'door', entries: 3, exits: 1 }],
    }),
    { status: 'available', value: 232 },
  );
});
test('missing baseline, missing/extra/duplicate boundaries, or unconfirmed coverage never return zero', () => {
  const configured = {
    openingBalance: 0,
    exteriorCoverageConfirmed: true,
    approvedBoundaryIds: ['door'],
    boundaries: [{ boundaryId: 'door', entries: 0, exits: 0 }],
  };
  assert.deepEqual(calculateApprovedMallBalance(configured), { status: 'available', value: 0 });
  for (const patch of [
    { openingBalance: null },
    { exteriorCoverageConfirmed: false },
    { approvedBoundaryIds: [] },
    { approvedBoundaryIds: ['door', 'door'] },
    {
      approvedBoundaryIds: ['door', ' door '],
      boundaries: [
        { boundaryId: 'door', entries: 10, exits: 0 },
        { boundaryId: ' door ', entries: 10, exits: 0 },
      ],
    },
    { approvedBoundaryIds: ['door', 'missing'] },
    { boundaries: [{ boundaryId: 'extra', entries: 0, exits: 0 }] },
    { boundaries: [...configured.boundaries, ...configured.boundaries] },
  ]) {
    const result = calculateApprovedMallBalance({ ...configured, ...patch });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.value, null);
  }
});
test('negative or overflowing balance is unavailable; intermediate arithmetic is exact and order independent', () => {
  const base = {
    openingBalance: 0,
    exteriorCoverageConfirmed: true,
    approvedBoundaryIds: ['door'],
  };
  assert.equal(
    calculateApprovedMallBalance({
      ...base,
      boundaries: [{ boundaryId: 'door', entries: 0, exits: 1 }],
    }).status,
    'unavailable',
  );
  assert.equal(
    calculateApprovedMallBalance({
      ...base,
      openingBalance: Number.MAX_SAFE_INTEGER,
      boundaries: [{ boundaryId: 'door', entries: 1, exits: 0 }],
    }).status,
    'unavailable',
  );
  const a = { boundaryId: 'a', entries: Number.MAX_SAFE_INTEGER, exits: 0 },
    b = { boundaryId: 'b', entries: 0, exits: Number.MAX_SAFE_INTEGER };
  for (const boundaries of [
    [a, b],
    [b, a],
  ])
    assert.deepEqual(
      calculateApprovedMallBalance({
        ...base,
        openingBalance: 1,
        approvedBoundaryIds: ['a', 'b'],
        boundaries,
      }),
      { status: 'available', value: 1 },
    );
});
test('site policy requires an administrator, exact time, timezone and explicit DST treatment', () => {
  for (const patch of [
    { ianaTimezone: 'local-browser' },
    { ianaTimezone: '+05:30' },
    { businessDayStartsAt: '24:00' },
    { source: 'browser_detected' },
    { confirmedBy: '' },
    { boundaryDisambiguation: undefined },
  ]) {
    assert.equal(SiteBusinessTimePolicySchema.safeParse(policy(patch)).success, false);
  }
});
test('Kolkata reporting day uses a half-open 07:00 site interval', () => {
  const before = businessWindowForInstant('2026-09-05T01:29:00.000Z', policy());
  const after = businessWindowForInstant('2026-09-05T01:30:00.000Z', policy());
  assert.equal(before.businessDate, '2026-09-04');
  assert.equal(after.businessDate, '2026-09-05');
  assert.equal(before.endExclusive, after.startInclusive);
  assert.equal(after.startInclusive, '2026-09-05T01:30:00.000Z');
  assert.equal(after.endExclusive, '2026-09-06T01:30:00.000Z');
});
test('UTC and Kolkata policies use different dates for the same observed instant', () => {
  const instant = '2026-09-04T20:00:00.000Z';
  assert.equal(
    businessWindowForInstant(instant, policy({ businessDayStartsAt: '00:00' })).businessDate,
    '2026-09-05',
  );
  assert.equal(
    businessWindowForInstant(instant, policy({ ianaTimezone: 'UTC', businessDayStartsAt: '00:00' }))
      .businessDate,
    '2026-09-04',
  );
});
test('New York DST windows last 23 and 25 hours; ordinary day lasts 24', () => {
  for (const [date, hours] of [
    ['2026-03-08', 23],
    ['2026-11-01', 25],
    ['2026-09-05', 24],
  ]) {
    const range = businessWindowForDate(
      date,
      policy({ ianaTimezone: 'America/New_York', businessDayStartsAt: '00:00' }),
    );
    assert.equal(
      (Date.parse(range.endExclusive) - Date.parse(range.startInclusive)) / 3600000,
      hours,
    );
  }
});
test('nonexistent boundary refuses; ambiguous boundary needs explicit earlier/later choice', () => {
  assert.throws(
    () =>
      businessWindowForDate(
        '2026-03-08',
        policy({ ianaTimezone: 'America/New_York', businessDayStartsAt: '02:30' }),
      ),
    /Nonexistent/,
  );
  const ambiguous = policy({ ianaTimezone: 'America/New_York', businessDayStartsAt: '01:30' });
  assert.throws(() => businessWindowForDate('2026-11-01', ambiguous), /Ambiguous/);
  const early = businessWindowForDate('2026-11-01', {
    ...ambiguous,
    boundaryDisambiguation: 'earlier',
  });
  const late = businessWindowForDate('2026-11-01', {
    ...ambiguous,
    boundaryDisambiguation: 'later',
  });
  assert.equal(Date.parse(late.startInclusive) - Date.parse(early.startInclusive), 3600000);
});
test('invalid calendar date, unqualified instant and not-yet-effective policy refuse', () => {
  assert.throws(() => businessWindowForDate('2026-02-30', policy()), /Invalid business date/);
  assert.throws(() => businessWindowForInstant('2026-09-05T07:00:00', policy()));
  assert.throws(
    () =>
      businessWindowForDate('2026-09-05', policy({ effectiveFrom: '2026-09-06T00:00:00.000Z' })),
    /not effective/,
  );
});
