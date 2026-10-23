import { ReportIncidentProjectionService } from './report-incident-projection.service';
import { adaptDailyDetectionForecast, forecastHistoryWindow } from './report-forecast-owner-adapter';
import { reportForecastOwnerFixture } from './__fixtures__/report-forecast-owner.fixture';
import type { AlertsDailyHistory } from '@veyviz/contracts/dist/alerts-incident-history';

const projection = new ReportIncidentProjectionService({} as any, {} as any, {} as any, {} as any, {} as any);
function dailyOwner(timezone = 'UTC', capturedAt = '2026-10-01T12:00:00.000Z') {
  const scope = { tenantId: 'tenant', siteId: 'site', cameraIds: ['camera'], timezone, ...forecastHistoryWindow(capturedAt, timezone) };
  const history: AlertsDailyHistory = { sourceContractVersion: 'alerts.incidents.changes.page.v2',
    scope, throughRevision: 0, capturedAt, status: 'available', daily: [], historyCoverage: {
      checkpointId: 'checkpoint', verifiedFrom: '2026-01-01T00:00:00.000Z', retentionFloor: '2026-01-01T00:00:00.000Z',
      completeThrough: capturedAt, throughRevision: 0, valid: true, sourceContractVersion: 'alerts.incidents.changes.page.v2' } };
  return { scope, request: { ...scope, expectedRevision: 0 }, capturedAt, history };
}

it.each(['UTC', 'America/New_York', 'Asia/Kolkata'])('uses one daily owner command and certified %s zero days without tenant pagination', async timezone => {
  const { scope, request, capturedAt, history } = dailyOwner(timezone);
  const readDailyHistory = jest.fn(async () => history), readSnapshot = jest.fn(), readPage = jest.fn(), readSnapshotPage = jest.fn();
  const result = await projection.readHistoryFacts(request, { readDailyHistory, readSnapshot, readPage, readSnapshotPage });
  expect(readDailyHistory).toHaveBeenCalledWith(request); expect(readDailyHistory).toHaveBeenCalledTimes(1);
  expect(readSnapshot).not.toHaveBeenCalled(); expect(readSnapshotPage).not.toHaveBeenCalled(); expect(readPage).not.toHaveBeenCalled();
  expect(result.daily).toEqual([]);
  const forecast = adaptDailyDetectionForecast({ ...scope, capturedAt, history: result });
  expect(forecast).toMatchObject({ status: 'available', scope: { sourceRevision: 'alerts.incidents.changes.page.v2@0' }, quality: { accepted: true } });
  expect(forecast.forecast.map(row => row.point)).toEqual(Array(7).fill(0));
});

it.each(['UTC', 'America/New_York', 'Asia/Kolkata'])('preserves forecast statistics and frozen results from %s full facts', timezone => {
  const fixture = reportForecastOwnerFixture({ timezone });
  const daily: AlertsDailyHistory = { sourceContractVersion: 'alerts.incidents.changes.page.v2', scope: fixture.scope,
    throughRevision: fixture.history.facts.journalCursor.throughRevision, capturedAt: fixture.capturedAt, status: 'available',
    daily: fixture.history.facts.daily!.map(({ from, to, detectionCount }) => ({ from, to, detectionCount })),
    historyCoverage: { checkpointId: 'checkpoint', verifiedFrom: new Date(fixture.scope.from).toISOString(),
      retentionFloor: new Date(fixture.scope.from).toISOString(), completeThrough: fixture.capturedAt,
      throughRevision: fixture.history.facts.journalCursor.throughRevision, valid: true, sourceContractVersion: 'alerts.incidents.changes.page.v2' } };
  const forecast = adaptDailyDetectionForecast({ ...fixture.input, history: daily });
  expect(forecast).toEqual(adaptDailyDetectionForecast({ ...fixture.input, allowSyntheticFixture: true }));
  expect(forecast.status).toBe('available');
  if (timezone === 'America/New_York') expect(daily.daily.some(row => row.to - row.from === 23 * 3600000)).toBe(true);
  if (timezone === 'Asia/Kolkata') expect(daily.daily[0].from % 3600000).toBe(1800000);
  daily.daily[0].detectionCount = 999;
  expect(forecast.forecast[0].point).toBe(2); expect(Object.isFrozen(forecast.forecast[0])).toBe(true);
});

it('preserves the seasonal forecast using detection counts', async () => {
  const { scope, request, capturedAt, history } = dailyOwner();
  history.daily = Array.from({ length: 84 }, (_, index) => ({ from: scope.from + index * 86400000,
    to: scope.from + (index + 1) * 86400000, detectionCount: index % 7 + 1 }));
  const result = await projection.readHistoryFacts(request, { readDailyHistory: async () => history, readSnapshot: jest.fn(), readPage: jest.fn() });
  const forecast = adaptDailyDetectionForecast({ ...scope, capturedAt, history: result });
  expect(forecast).toMatchObject({ status: 'available', quality: { accepted: true, candidateMae: 0, lag7Mae: 0 } });
  expect(forecast.forecast.map(row => row.point)).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

it.each(['tenant', 'site', 'camera', 'timezone', 'window', 'revision', 'contract', 'size'])('rejects %s daily owner response mismatch', async kind => {
  const { request, history } = dailyOwner();
  history.scope = structuredClone(history.scope);
  if (kind === 'tenant') history.scope.tenantId = 'other';
  if (kind === 'site') history.scope.siteId = 'other';
  if (kind === 'camera') history.scope.cameraIds = ['other'];
  if (kind === 'timezone') history.scope.timezone = 'Asia/Kolkata';
  if (kind === 'window') history.scope.from++;
  if (kind === 'revision') history.throughRevision++;
  if (kind === 'contract') (history as any).sourceContractVersion = 'unknown';
  if (kind === 'size') history.daily = Array(85).fill({ from: request.from, to: request.from + 86400000, detectionCount: 1 });
  await expect(projection.readHistoryFacts(request, { readDailyHistory: async () => history,
    readSnapshot: jest.fn(), readPage: jest.fn() })).rejects.toThrow();
});

it.each(['unknown', 'gap', 'revision', 'floor', 'capture', 'boundary', 'duplicate'])('refuses %s daily history authority without filling zeros', kind => {
  const { scope, history, capturedAt } = dailyOwner();
  if (kind === 'unknown') delete history.historyCoverage;
  if (kind === 'gap') history.historyCoverage!.valid = false;
  if (kind === 'revision') history.historyCoverage!.throughRevision = 1;
  if (kind === 'floor') history.historyCoverage!.retentionFloor = '2026-09-30T00:00:00.000Z';
  if (kind === 'capture') history.historyCoverage!.completeThrough = '2026-10-01T00:00:00.000Z';
  if (kind === 'boundary') history.daily = [{ from: scope.from + 1, to: scope.from + 86400000, detectionCount: 1 }];
  if (kind === 'duplicate') history.daily = Array(2).fill({ from: scope.from, to: scope.from + 86400000, detectionCount: 1 });
  expect(adaptDailyDetectionForecast({ ...scope, capturedAt, history })).toMatchObject({ status: 'unavailable', forecast: [] });
});

it('does not fall back to the general tenant snapshot when the daily owner is unavailable', async () => {
  const { request } = dailyOwner(), readSnapshot = jest.fn(), readPage = jest.fn();
  await expect(projection.readHistoryFacts(request, { readSnapshot, readPage })).rejects.toThrow('daily history owner is unavailable');
  expect(readSnapshot).not.toHaveBeenCalled(); expect(readPage).not.toHaveBeenCalled();
});
