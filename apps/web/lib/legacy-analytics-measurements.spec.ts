import type { OperatorFact, OperatorSiteFacts } from '@/lib/operator-facts';
import {
  isSampledAnalyticsValue,
  resolveCrossingMeasurement,
} from './legacy-analytics-measurements';

function fact(
  metric: OperatorFact['metric'],
  value: number | null,
  boundaryIds: string[],
  exactness: NonNullable<OperatorFact['source']>['exactness'] = 'exact_post_cutover',
): OperatorFact {
  const available = value !== null;
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: 'tenant-a',
    metric,
    unit: 'crossings',
    calculation: 'direct_reading',
    scope: { kind: 'boundary', id: 'main-door', label: 'Main Door' },
    status: available ? 'available' : 'unavailable',
    value,
    observedAt: available ? '2026-09-08T01:20:00.000Z' : null,
    businessDate: available ? '2026-09-07' : null,
    timezone: available ? 'Asia/Kolkata' : null,
    timePolicyVersion: available ? 1 : null,
    quality: { state: available ? 'good' : 'unknown' },
    source: {
      perimeterOrBoundaryIds: boundaryIds,
      methodVersion: 'exact-v1',
      exactness,
    },
    ...(available ? {} : { reason: 'crossing_window_incomplete' }),
  };
}

function siteFacts(boundaryIds = ['main-door-line']): OperatorSiteFacts {
  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId: 'tenant-a',
    siteId: 'site-a',
    siteLabel: 'Demo Mall',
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
    areas: [],
    boundaries: [
      {
        boundarySetId: 'main-door',
        label: 'Main Door',
        latestActivity: {
          entries: fact('entry_crossings', 3, boundaryIds),
          exits: fact('exit_crossings', 1, boundaryIds),
        },
        businessDayTotals: {
          entries: fact('entry_crossings', 1245, boundaryIds),
          exits: fact('exit_crossings', 1015, boundaryIds),
        },
        mallOccupancyEstimate: {
          ...fact('entry_crossings', 230, boundaryIds),
          metric: 'mall_occupancy_estimate',
          unit: 'people',
          calculation: 'entry_exit_balance',
          scope: { kind: 'site', id: 'site-a', label: 'Demo Mall' },
        },
      },
    ],
  };
}

describe('legacy analytics measurement truth', () => {
  it('uses the exact reporting-day fact for the same single boundary', () => {
    expect(resolveCrossingMeasurement('main-door-line', 600, 350, siteFacts())).toEqual({
      entries: 1245,
      exits: 1015,
      trust: 'verified_reporting_day',
    });
  });

  it('does not copy a multi-boundary site total into one boundary row', () => {
    expect(
      resolveCrossingMeasurement(
        'main-door-line',
        600,
        350,
        siteFacts(['main-door-line', 'side-door-line']),
      ),
    ).toEqual({ entries: 600, exits: 350, trust: 'sampled_non_auditable' });
  });

  it('does not promote a sampled operator fact as an exact total', () => {
    const facts = siteFacts();
    const sampled = fact('entry_crossings', 1245, ['main-door-line'], 'sampled_legacy');
    facts.boundaries[0].latestActivity.entries = sampled;
    facts.boundaries[0].latestActivity.exits = { ...sampled, metric: 'exit_crossings' };
    facts.boundaries[0].businessDayTotals.entries = sampled;
    facts.boundaries[0].businessDayTotals.exits = { ...sampled, metric: 'exit_crossings' };

    expect(resolveCrossingMeasurement('main-door-line', 12, 9, facts).trust).toBe(
      'sampled_non_auditable',
    );
  });

  it('keeps a real sampled zero and turns missing or invalid values into unavailable', () => {
    expect(resolveCrossingMeasurement('unknown', 0, undefined, null)).toEqual({
      entries: 0,
      exits: null,
      trust: 'sampled_non_auditable',
    });
    expect(isSampledAnalyticsValue(0)).toBe(true);
    expect(isSampledAnalyticsValue(Number.NaN)).toBe(false);
    expect(isSampledAnalyticsValue(-1)).toBe(false);
  });
});
