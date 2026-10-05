import { ReportIncidentProjectionService } from './report-incident-projection.service';
import { adaptDailyDetectionForecast, forecastHistoryWindow } from './report-forecast-owner-adapter';

const projection = new ReportIncidentProjectionService({} as any, {} as any, {} as any, {} as any, {} as any);
function nativeSnapshot(timezone = 'UTC') {
  const capturedAt = '2026-10-01T12:00:00.000Z';
  const scope = { tenantId: 'tenant', siteId: 'site', cameraIds: ['camera'], timezone, ...forecastHistoryWindow(capturedAt, timezone) };
  return { scope, capturedAt, snapshot: { sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId: 'tenant', throughRevision: 0, capturedAt, detections: [],
    totalAlerts: 0, baselineComplete: true, overflow: false, resetRequired: false, historyCoverage: {
      checkpointId: 'd6ced378-0672-4b1a-910f-c84872f0717f', verifiedFrom: '2026-01-01T00:00:00.000Z',
      retentionFloor: '2026-01-01T00:00:00.000Z', completeThrough: capturedAt, throughRevision: 0, valid: true,
      sourceContractVersion: 'alerts.incidents.changes.page.v2' as const } } };
}
it.each(['UTC', 'America/New_York'])('uses one native snapshot revision and certified %s local days for zero history', async timezone => {
  const { scope, capturedAt, snapshot } = nativeSnapshot(timezone);
  const readSnapshot = jest.fn(async () => snapshot), readPage = jest.fn();
  const history = await projection.readHistoryFacts(scope, { readSnapshot, readPage });
  expect(readSnapshot).toHaveBeenCalledTimes(1); expect(readPage).not.toHaveBeenCalled();
  expect(history.facts.daily).toEqual([]); // Sparse certified days become zero only in the adapter.
  const forecast = adaptDailyDetectionForecast({ ...scope, capturedAt, history });
  expect(forecast).toMatchObject({ status: 'available',
    scope: { sourceRevision: 'alerts.incidents.changes.page.v2@0' }, quality: { accepted: true } });
  expect(forecast.forecast.map(row => row.point)).toEqual(Array(7).fill(0));
});
it('feeds seasonal local daily counts through the real adapter without synthetic-authority bypass', async () => {
  const { scope, capturedAt, snapshot } = nativeSnapshot();
  const detections = Array.from({ length: 84 }, (_, index) => Array.from({ length: index % 7 + 1 }, (_, count) => ({
    sourceEventId: `${index}-${count}`, incidentId: `incident-${index}`, occurredAt: scope.from + index * 86400000 + 1000,
    cameraId: 'camera', siteId: 'site', type: 'queue', severity: 'high' }))).flat();
  snapshot.detections = detections as any; snapshot.totalAlerts = detections.length;
  snapshot.throughRevision = detections.length; snapshot.historyCoverage.throughRevision = detections.length;
  const history = await projection.readHistoryFacts(scope, { readSnapshot: async () => snapshot, readPage: jest.fn() });
  const forecast = adaptDailyDetectionForecast({ ...scope, capturedAt, history });
  expect(history.facts.daily?.map(row => row.detectionCount)).toEqual(Array.from({ length: 84 }, (_, index) => index % 7 + 1));
  expect(forecast).toMatchObject({ status: 'available', quality: { accepted: true, candidateMae: 0, lag7Mae: 0 } });
  expect(forecast.forecast.map(row => row.point)).toEqual([1, 2, 3, 4, 5, 6, 7]);
});
it('includes only the exact authorized camera and site even when other same-site cameras exist', async () => {
  const { scope, snapshot } = nativeSnapshot();
  const fact = { sourceEventId: 'one', incidentId: 'one', occurredAt: scope.from + 1000, cameraId: 'camera', siteId: 'site', type: 'queue', severity: 'high' };
  snapshot.detections = [fact, { ...fact, sourceEventId: 'other-camera', cameraId: 'other' }, { ...fact, sourceEventId: 'other-site', siteId: 'other' }] as any;
  const history = await projection.readHistoryFacts(scope, { readSnapshot: async () => snapshot, readPage: jest.fn() });
  expect(history.facts.detectionTotal).toBe(1);
});
it.each(['unknown', 'gap', 'reset', 'revision', 'floor', 'tenant', 'contract'])('refuses %s history authority', async kind => {
  const { scope, snapshot, capturedAt } = nativeSnapshot();
  if (kind === 'unknown') delete (snapshot as any).historyCoverage;
  if (kind === 'gap') snapshot.historyCoverage.valid = false;
  if (kind === 'reset') snapshot.resetRequired = true;
  if (kind === 'revision') snapshot.historyCoverage.throughRevision = 1;
  if (kind === 'floor') snapshot.historyCoverage.retentionFloor = '2026-09-30T00:00:00.000Z';
  if (kind === 'tenant') snapshot.tenantId = 'other';
  if (kind === 'contract') (snapshot.historyCoverage as any).sourceContractVersion = 'unknown';
  const read = projection.readHistoryFacts(scope, { readSnapshot: async () => snapshot, readPage: jest.fn() });
  if (['unknown', 'gap', 'floor'].includes(kind)) {
    expect(adaptDailyDetectionForecast({ ...scope, capturedAt, history: await read })).toMatchObject({
      status: 'unavailable', reason: kind === 'floor' ? 'history_coverage_insufficient' : 'history_coverage_unavailable', forecast: [] });
  } else await expect(read).rejects.toThrow();
});
