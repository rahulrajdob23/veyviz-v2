import {
  factDisplayValue,
  operatorFactsRequestPath,
  parseOperatorSiteFacts,
} from './operator-facts';
import en from '@/i18n/messages/en.json';
import ar from '@/i18n/messages/ar.json';

const observedAt = '2026-09-07T01:29:00.000Z';

function fact(
  metric: 'area_people_count' | 'entry_crossings' | 'exit_crossings' | 'mall_occupancy_estimate',
  value: number | null,
  scope: { kind: 'named_area' | 'boundary' | 'site'; id: string; label: string },
) {
  const available = value !== null;
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: 'test-tenant',
    metric,
    unit: metric.endsWith('_crossings') ? 'crossings' : 'people',
    calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
    scope,
    status: available ? 'available' : 'unavailable',
    value,
    observedAt: available ? observedAt : null,
    businessDate: available ? '2026-09-07' : null,
    timezone: available ? 'Asia/Kolkata' : null,
    timePolicyVersion: available ? 1 : null,
    quality: { state: available ? 'good' : 'unknown' },
    source: available
      ? {
          perimeterOrBoundaryIds: [scope.id],
          methodVersion: 'fixture-v1',
          exactness: 'direct_observation',
        }
      : null,
    ...(available ? {} : { reason: 'direct_reading_missing' }),
  };
}

function siteFacts(estimate = 230) {
  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId: 'test-tenant',
    siteId: 'mall-one',
    siteLabel: 'Mall One',
    reportingTime: {
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      window: {
        businessDate: '2026-09-07',
        startInclusive: '2026-09-07T01:30:00.000Z',
        endExclusive: '2026-09-08T01:30:00.000Z',
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 1,
      },
    },
    areas: [
      fact('area_people_count', 87, {
        kind: 'named_area',
        id: 'food-court',
        label: 'Food Court',
      }),
      fact('area_people_count', 0, {
        kind: 'named_area',
        id: 'atrium',
        label: 'Atrium',
      }),
      fact('area_people_count', null, {
        kind: 'named_area',
        id: 'cinema',
        label: 'Cinema',
      }),
    ],
    boundaries: [
      {
        boundarySetId: 'main-door',
        label: 'Main Door',
        latestActivity: {
          entries: fact('entry_crossings', 3, {
            kind: 'boundary',
            id: 'main-door',
            label: 'Main Door',
          }),
          exits: fact('exit_crossings', 1, {
            kind: 'boundary',
            id: 'main-door',
            label: 'Main Door',
          }),
        },
        businessDayTotals: {
          entries: fact('entry_crossings', 1245, {
            kind: 'boundary',
            id: 'main-door',
            label: 'Main Door',
          }),
          exits: fact('exit_crossings', 1015, {
            kind: 'boundary',
            id: 'main-door',
            label: 'Main Door',
          }),
        },
        mallOccupancyEstimate: fact('mall_occupancy_estimate', estimate, {
          kind: 'site',
          id: 'mall-one',
          label: 'Mall One',
        }),
      },
    ],
  };
}

describe('operator facts screen adapter', () => {
  it.each(['floor', 'named_area'] as const)(
    'preserves a %s estimate without treating it as site occupancy',
    (kind) => {
      const input = parseOperatorSiteFacts(siteFacts());
      input.boundaries[0].mallOccupancyEstimate.scope = {
        kind,
        id: 'place-a',
        label: 'Measured place',
      };
      expect(parseOperatorSiteFacts(input).boundaries[0].mallOccupancyEstimate.scope).toEqual({
        kind,
        id: 'place-a',
        label: 'Measured place',
      });
    },
  );

  it('accepts direct observations without a reporting clock while rejecting partial metadata and clockless estimates', () => {
    const input = parseOperatorSiteFacts(siteFacts());
    Object.assign(input.areas[0], { businessDate: null, timezone: null, timePolicyVersion: null });
    expect(parseOperatorSiteFacts(input).areas[0].value).toBe(87);
    input.areas[0].timezone = 'UTC';
    expect(() => parseOperatorSiteFacts(input)).toThrow('verified people-count response');
    const estimateInput = parseOperatorSiteFacts(siteFacts());
    Object.assign(estimateInput.boundaries[0].mallOccupancyEstimate, {
      businessDate: null,
      timezone: null,
      timePolicyVersion: null,
    });
    expect(() => parseOperatorSiteFacts(estimateInput)).toThrow('verified people-count response');
  });
  it('keeps Food Court direct people, Main Door movement, day totals and estimate separate', () => {
    const parsed = parseOperatorSiteFacts(siteFacts());
    expect(parsed.areas[0]).toMatchObject({ metric: 'area_people_count', value: 87 });
    expect(parsed.boundaries[0].latestActivity.entries.value).toBe(3);
    expect(parsed.boundaries[0].latestActivity.exits.value).toBe(1);
    expect(parsed.boundaries[0].businessDayTotals.entries.value).toBe(1245);
    expect(parsed.boundaries[0].businessDayTotals.exits.value).toBe(1015);
    expect(parsed.boundaries[0].mallOccupancyEstimate.value).toBe(230);
    expect(parsed.boundaries[0].mallOccupancyEstimate.value).not.toBe(4);
  });

  it('preserves a real zero and never turns unavailable into zero', () => {
    const parsed = parseOperatorSiteFacts(siteFacts());
    expect(factDisplayValue(parsed.areas[1])).toBe(0);
    expect(factDisplayValue(parsed.areas[2])).toBeNull();
  });

  it('keeps the saved reporting clock and accepts a carried estimate of 232 after +3/-1', () => {
    const parsed = parseOperatorSiteFacts(siteFacts(232));
    expect(parsed.reportingTime).toMatchObject({
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
    });
    expect(parsed.areas[0].value).toBe(87);
    expect(parsed.boundaries[0].mallOccupancyEstimate.value).toBe(232);
  });

  it('does not send a viewer display timezone to the owner query', () => {
    expect(operatorFactsRequestPath('mall-one')).toBe(
      '/web-api/analytics/operator-facts?siteId=mall-one',
    );
  });

  it('refuses a fact whose metric and unit disagree', () => {
    const input = siteFacts();
    input.areas[0].unit = 'crossings';
    expect(() => parseOperatorSiteFacts(input)).toThrow('verified people-count response');
  });

  it('refuses a nested fact from another customer or boundary', () => {
    const wrongTenant = siteFacts();
    wrongTenant.areas[0].tenantId = 'another-tenant';
    expect(() => parseOperatorSiteFacts(wrongTenant)).toThrow('verified people-count response');

    const wrongBoundary = siteFacts();
    wrongBoundary.boundaries[0].latestActivity.entries.scope.id = 'side-door';
    expect(() => parseOperatorSiteFacts(wrongBoundary)).toThrow('verified people-count response');
  });

  it('ships equivalent English and Arabic customer labels', () => {
    expect(en.analytics.operatorFacts.peopleHereNow).toBe('People here now');
    expect(en.analytics.operatorFacts.reportingDayTotals).toBe('Reporting-day totals');
    expect(ar.analytics.operatorFacts.peopleHereNow).toBe('الأشخاص الموجودون هنا الآن');
    expect(ar.analytics.operatorFacts.reportingDayTotals).toBe('إجماليات يوم التقارير');
    expect(ar.analytics.operatorFacts.unavailable).toBe('غير متاح');
  });
});
