import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const projection = loadServiceModule('../redesign-v2/insights/operatorFactsProjection.ts');
const ports = loadServiceModule('veyvizPorts.ts');
const plain = (value) => JSON.parse(JSON.stringify(value));

function availableFact({ metric, value, scope, observedAt = '2026-07-18T04:45:00.000Z' }) {
  const unit = metric.endsWith('_crossings') ? 'crossings' : 'people';
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: 'tenant-a',
    metric,
    value,
    status: 'available',
    unit,
    calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
    scope,
    observedAt,
    businessDate: '2026-07-18',
    timezone: 'Asia/Kolkata',
    timePolicyVersion: 3,
    quality: { state: 'good', inputCoverage: 100 },
    source: {
      perimeterOrBoundaryIds: [scope.id],
      methodVersion: 'r1a.fixture.v1',
      exactness: metric === 'area_people_count' ? 'direct_observation' : 'exact_post_cutover',
    },
  };
}

function unavailableArea() {
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: 'tenant-a',
    metric: 'area_people_count',
    value: null,
    status: 'unavailable',
    reason: 'operator_fact_configuration_missing',
    unit: 'people',
    calculation: 'direct_reading',
    scope: { kind: 'named_area', id: 'cinema', label: 'Cinema' },
    observedAt: null,
    businessDate: null,
    timezone: null,
    timePolicyVersion: null,
    quality: { state: 'unknown', reason: 'operator_fact_configuration_missing' },
    source: null,
  };
}

const snapshot = {
  responseVersion: 'operator.site-facts.v1',
  tenantId: 'tenant-a',
  siteId: 'site-1',
  siteLabel: 'City Mall',
  reportingTime: {
    status: 'available',
    ianaTimezone: 'Asia/Kolkata',
    businessDayStartsAt: '07:00',
    window: {
      businessDate: '2026-07-18',
      startInclusive: '2026-07-18T01:30:00.000Z',
      endExclusive: '2026-07-19T01:30:00.000Z',
      timezone: 'Asia/Kolkata',
      timePolicyVersion: 3,
    },
  },
  areas: [
    availableFact({
      metric: 'area_people_count',
      value: 87,
      scope: { kind: 'named_area', id: 'food-court', label: 'Food Court' },
    }),
    availableFact({
      metric: 'area_people_count',
      value: 0,
      scope: { kind: 'named_area', id: 'atrium', label: 'Atrium' },
    }),
    unavailableArea(),
  ],
  boundaries: [
    {
      boundarySetId: 'exterior',
      label: 'Main Door',
      latestActivity: {
        entries: availableFact({
          metric: 'entry_crossings',
          value: 3,
          scope: { kind: 'boundary', id: 'exterior', label: 'Main Door' },
        }),
        exits: availableFact({
          metric: 'exit_crossings',
          value: 1,
          scope: { kind: 'boundary', id: 'exterior', label: 'Main Door' },
        }),
      },
      businessDayTotals: {
        entries: availableFact({
          metric: 'entry_crossings',
          value: 1245,
          scope: { kind: 'boundary', id: 'exterior', label: 'Main Door' },
        }),
        exits: availableFact({
          metric: 'exit_crossings',
          value: 1015,
          scope: { kind: 'boundary', id: 'exterior', label: 'Main Door' },
        }),
      },
      mallOccupancyEstimate: availableFact({
        metric: 'mall_occupancy_estimate',
        value: 230,
        scope: { kind: 'site', id: 'site-1', label: 'City Mall' },
      }),
    },
  ],
};

test('a floor estimate does not imply a whole-site estimate', () => {
  const floorOnly = structuredClone(snapshot);
  floorOnly.boundaries[0].mallOccupancyEstimate.scope = { kind: 'floor', id: 'floor-1', label: 'Floor 1' };
  const result = projection.projectOperatorFacts(floorOnly, 'en');
  assert.ok(result.missingSiteEstimate);
  assert.equal(result.boundaries[0].estimate.metricLabel, 'Occupancy estimate');
});

test('projects direct area counts separately from a whole-site estimate and crossings', () => {
  const result = plain(projection.projectOperatorFacts(snapshot, 'en'));
  assert.deepEqual(
    result.areas.map(({ label, value, available, methodLabel }) => ({
      label,
      value,
      available,
      methodLabel,
    })),
    [
      { label: 'Food Court', value: '87', available: true, methodLabel: 'Direct camera reading' },
      { label: 'Atrium', value: '0', available: true, methodLabel: 'Direct camera reading' },
      {
        label: 'Cinema',
        value: 'Unavailable',
        available: false,
        methodLabel: 'Direct camera reading',
      },
    ],
  );
  assert.equal(result.boundaries[0].label, 'Main Door');
  assert.equal(result.boundaries[0].estimate.value, '230');
  assert.equal(result.boundaries[0].estimate.methodLabel, 'Opening count + entries − exits');
  assert.equal(result.boundaries[0].latestEntries.value, '3');
  assert.equal(result.boundaries[0].latestExits.value, '1');
  assert.equal(result.boundaries[0].dayEntries.value, '1,245');
  assert.equal(result.boundaries[0].dayExits.value, '1,015');
  assert.equal(JSON.stringify(result).includes('currentOccupancy'), false);
  assert.equal(result.reportingTime, 'Asia/Kolkata · day starts 07:00');
  assert.equal(result.areas[0].observedLabel, 'Observed 10:15');
  assert.equal(result.missingSiteEstimate, null);
});

test('keeps direct 87 and real zero while naming a missing whole-site estimate', () => {
  const result = plain(
    projection.projectOperatorFacts(
      {
        ...snapshot,
        boundaries: [],
      },
      'en',
    ),
  );

  assert.deepEqual(
    result.areas.slice(0, 2).map(({ label, value, available }) => ({ label, value, available })),
    [
      { label: 'Food Court', value: '87', available: true },
      { label: 'Atrium', value: '0', available: true },
    ],
  );
  assert.deepEqual(result.missingSiteEstimate, {
    id: 'site-1',
    label: 'City Mall',
    value: 'Unavailable',
    available: false,
    metricLabel: 'Mall people estimate',
    methodLabel: 'Opening count + entries − exits',
    quality: { label: 'Unavailable', tone: 'neutral' },
    limitation: 'The exterior entrances and exits have not been confirmed.',
    setupNotice:
      'Add and confirm every exterior entrance and exit before using a whole-site estimate.',
  });
  assert.equal(result.boundaries.length, 0);
  assert.equal(JSON.stringify(result.missingSiteEstimate).includes('4'), false);
});

test('Arabic projection uses Arabic copy, localized digits and RTL direction', () => {
  const result = plain(projection.projectOperatorFacts(snapshot, 'ar'));
  assert.equal(result.rtl, true);
  assert.equal(result.copy.peopleCounts, 'أعداد الأشخاص');
  assert.notEqual(result.areas[0].value, '87');
  assert.equal(result.areas[2].value, 'غير متاح');
  assert.match(result.reportingTime, /Asia\/Kolkata/);
});

test('Arabic names the missing whole-site estimate and setup need without inventing a value', () => {
  const result = plain(
    projection.projectOperatorFacts(
      {
        ...snapshot,
        boundaries: [],
      },
      'ar',
    ),
  );

  assert.equal(result.rtl, true);
  assert.equal(result.missingSiteEstimate.value, 'غير متاح');
  assert.equal(result.missingSiteEstimate.limitation, 'لم يتم تأكيد المداخل والمخارج الخارجية.');
  assert.match(result.missingSiteEstimate.setupNotice, /أضف كل مدخل ومخرج خارجي/);
});

test('a boundary never claims good quality when one crossing fact is unavailable', () => {
  const missingExit = {
    ...unavailableArea(),
    metric: 'exit_crossings',
    unit: 'crossings',
    scope: { kind: 'boundary', id: 'exterior', label: 'Main Door' },
  };
  const result = plain(
    projection.projectOperatorFacts(
      {
        ...snapshot,
        boundaries: [
          {
            ...snapshot.boundaries[0],
            latestActivity: {
              ...snapshot.boundaries[0].latestActivity,
              exits: missingExit,
            },
          },
        ],
      },
      'en',
    ),
  );
  assert.deepEqual(result.boundaries[0].quality, {
    label: 'Unavailable',
    tone: 'neutral',
  });
  assert.equal(result.boundaries[0].latestExits.value, 'Unavailable');
  assert.equal(result.boundaries[0].estimate.value, '230');
});

test('an incomplete entrance configuration tells the user what setup must be completed', () => {
  const unavailableEstimate = {
    ...availableFact({
      metric: 'mall_occupancy_estimate',
      value: 230,
      scope: { kind: 'site', id: 'site-1', label: 'City Mall' },
    }),
    value: null,
    status: 'unavailable',
    reason: 'exterior_coverage_unconfirmed',
    observedAt: null,
    businessDate: null,
    timezone: null,
    timePolicyVersion: null,
    quality: { state: 'unknown', reason: 'exterior_coverage_unconfirmed' },
    source: null,
  };
  const result = plain(
    projection.projectOperatorFacts(
      {
        ...snapshot,
        boundaries: [
          {
            ...snapshot.boundaries[0],
            mallOccupancyEstimate: unavailableEstimate,
          },
        ],
      },
      'en',
    ),
  );

  assert.equal(result.boundaries[0].estimate.value, 'Unavailable');
  assert.equal(
    result.boundaries[0].estimate.setupNotice,
    'Confirm that every exterior entrance and exit is covered once before using this estimate.',
  );
});

test('a missing reporting-time policy is stated as unavailable', () => {
  const result = plain(
    projection.projectOperatorFacts(
      {
        ...snapshot,
        reportingTime: {
          status: 'unavailable',
          ianaTimezone: null,
          businessDayStartsAt: null,
          window: null,
          reason: 'site_time_policy_missing',
        },
      },
      'en',
    ),
  );
  assert.equal(result.reportingTime, 'Reporting time is unavailable');
  assert.equal(JSON.stringify(result).includes('site_time_policy_missing'), false);
});

test('the mobile boundary accepts real zero and unavailable but rejects wrong scope identity', () => {
  const parsed = ports.parseMobileOperatorSiteFactSnapshot(snapshot, 'site-1', 'tenant-a');
  assert.ok(parsed);
  assert.equal(parsed.areas[1].value, 0);
  assert.equal(parsed.areas[2].value, null);
  assert.equal(
    ports.parseMobileOperatorSiteFactSnapshot(snapshot, 'site-2', 'tenant-a'),
    undefined,
  );
  assert.equal(
    ports.parseMobileOperatorSiteFactSnapshot(snapshot, 'site-1', 'tenant-b'),
    undefined,
  );
});

test('the mobile boundary rejects a malformed or semantically ambiguous count response', () => {
  assert.equal(
    ports.parseMobileOperatorSiteFactSnapshot({ ...snapshot, responseVersion: 'legacy' }),
    undefined,
  );
  assert.equal(
    ports.parseMobileOperatorSiteFactSnapshot({
      ...snapshot,
      areas: [{ ...snapshot.areas[0], metric: 'mall_occupancy_estimate' }],
    }),
    undefined,
  );
  assert.equal(
    ports.parseMobileOperatorSiteFactSnapshot({
      ...snapshot,
      areas: [{ ...snapshot.areas[0], value: null, status: 'available' }],
    }),
    undefined,
  );
});
