import {
  buildDailyBusinessForecast,
  type BusinessForecastHistory,
  type BusinessForecastScope,
} from './report-forecast';

const base = {
  tenantId: 'test-tenant',
  siteId: 'test-site',
  cameraIds: ['camera-a', 'camera-b'],
  timezone: 'America/New_York',
  configurationRevision: 'binding-revision-1',
};
const capturedAt = '2026-03-26T07:00:00.000Z';
const day = (index: number) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);

function history(scope: BusinessForecastScope, values: Array<number | null>): BusinessForecastHistory {
  return {
    scope: { ...scope, cameraIds: [...scope.cameraIds].reverse() },
    source: { timezone: scope.timezone, sourceRevision: 'owner-revision-11', watermark: 'owner-cut-84', capturedAt },
    completeness: {
      status: 'complete',
      fromDay: day(0),
      throughDay: day(83),
      sourceRevision: 'owner-revision-11',
      watermark: 'owner-cut-84',
    },
    days: values.map((count, index) => ({ day: day(index), count, sourceRevision: 'owner-revision-11' })),
  };
}

const businessCases: Array<{ scope: BusinessForecastScope; level: number }> = [
  { scope: { ...base, metric: 'daily_customer_entries', unit: 'entries' }, level: 12 },
  { scope: { ...base, metric: 'daily_site_peak_occupancy_estimate', unit: 'people' }, level: 5.5 },
  { scope: { ...base, metric: 'daily_area_peak_occupancy', unit: 'people', areaId: 'zone-1', bindingId: 'occupancy-1' }, level: 9 },
  { scope: { ...base, metric: 'daily_area_entries', unit: 'entries', areaId: 'zone-1', bindingId: 'entry-1' }, level: 4 },
  { scope: { ...base, metric: 'daily_queue_peak_depth', unit: 'people', areaId: 'checkout', bindingId: 'queue-1', localHour: 17 }, level: 0 },
];

describe('certified daily business forecasts', () => {
  it.each(businessCases)('keeps $scope.metric separate with explicit values and units', ({ scope, level }) => {
    const values = Array.from({ length: 84 }, (_, index) => level + index % 7);
    const series = history(scope, values);
    const result = buildDailyBusinessForecast({ scope, capturedAt, history: series });

    expect(result.scope).toMatchObject({ metric: scope.metric, unit: scope.unit });
    expect(result.status).toBe('available');
    expect(result.history?.[0]).toEqual({ day: '2026-01-01', value: level });
    expect(result.forecast[0]).toEqual({ horizon: 1, day: '2026-03-26', point: level, lower: level, upper: level });
    expect(result.forecast.map(point => point.point)).toEqual(values.slice(0, 7));
    expect(result.heldOutCoverage).toEqual(Array.from({ length: 7 }, (_, index) => ({
      horizon: index + 1, covered: 4, total: 4,
    })));
    expect(Object.isFrozen(series.scope.cameraIds)).toBe(false);
  });

  it('withholds prediction for missing, unknown or incomplete business days', () => {
    const scope = businessCases[4].scope;
    const certified = history(scope, Array(84).fill(0));
    const missing = { ...certified, days: certified.days.slice(1) };
    const unknown = { ...certified, days: certified.days.map((row, i) => i === 20 ? { ...row, count: null } : row) };
    const partial = { ...certified, completeness: { ...certified.completeness!, status: 'partial' as const } };
    for (const series of [missing, unknown, partial]) {
      expect(buildDailyBusinessForecast({ scope, capturedAt, history: series })).toMatchObject({
        status: 'unavailable', reason: 'history_incomplete', forecast: [],
      });
    }
  });

  it('withholds history if the tenant, site, bindings, cameras, hour or metric differs', () => {
    const scope = businessCases[4].scope;
    const certified = history(scope, Array(84).fill(3));
    const wrong = [
      { ...scope, tenantId: 'another-tenant' },
      { ...scope, siteId: 'another-site' },
      { ...scope, cameraIds: ['camera-a'] },
      { ...scope, areaId: 'other-checkout' },
      { ...scope, bindingId: 'replacement-sensor' },
      { ...scope, localHour: 18 },
      businessCases[2].scope,
    ];
    for (const wrongScope of wrong) {
      const result = buildDailyBusinessForecast({ scope, capturedAt, history: { ...certified, scope: wrongScope } });
      expect(result).toMatchObject({ status: 'unavailable', reason: 'history_scope_mismatch', forecast: [] });
      expect(result.history).toBeUndefined();
    }
  });

  it('requires the requested configuration, exact read cut and one revision across the series', () => {
    const scope = businessCases[0].scope;
    const certified = history(scope, Array(84).fill(7));
    const variants = [
      { ...certified, scope: { ...certified.scope, configurationRevision: 'changed' } },
      { ...certified, source: { ...certified.source, capturedAt: '2026-03-26T07:00:01.000Z' } },
      { ...certified, source: { ...certified.source, watermark: 'changed' } },
      { ...certified, days: certified.days.map((row, i) => i === 60 ? { ...row, sourceRevision: 'changed' } : row) },
    ];
    for (const series of variants) {
      expect(buildDailyBusinessForecast({ scope, capturedAt, history: series })).toMatchObject({
        status: 'unavailable', reason: 'mixed_source_revision', forecast: [],
      });
    }
  });

  it('holds the current local day, an unsupported metric and a forecast without owner history', () => {
    const scope = businessCases[0].scope;
    const certified = history(scope, Array(84).fill(7));
    expect(buildDailyBusinessForecast({ scope, capturedAt })).toMatchObject({
      status: 'unavailable', reason: 'history_owner_unavailable',
    });
    expect(buildDailyBusinessForecast({
      scope: { ...scope, unit: 'people' } as BusinessForecastScope, capturedAt, history: certified,
    })).toMatchObject({ status: 'unavailable', reason: 'unsupported_metric' });
    expect(buildDailyBusinessForecast({
      scope, capturedAt,
      history: { ...certified, completeness: { ...certified.completeness!, throughDay: day(84) } },
    })).toMatchObject({ status: 'unavailable', reason: 'partial_current_day' });
  });

  it('keeps descriptive history if a change in the held-out period invalidates the forecast', () => {
    const scope = businessCases[0].scope;
    const series = history(scope, Array.from({ length: 84 }, (_, i) => i < 56 ? 0 : 50));
    const result = buildDailyBusinessForecast({ scope, capturedAt, history: series });
    expect(result).toMatchObject({ status: 'unavailable', quality: { accepted: false }, forecast: [] });
    expect(result.history).toHaveLength(84);
  });
});
