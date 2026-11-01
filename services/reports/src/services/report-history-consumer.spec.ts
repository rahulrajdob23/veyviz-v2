import { of } from 'rxjs';
import { ReportsService } from './reports.service';
import { ReportIncidentProjectionService } from './report-incident-projection.service';
import { forecastHistoryWindow } from './report-forecast-owner-adapter';

it('classifies aggregate forecast and people counts as unsupported without issuing owner reads', async () => {
  const service: any = Object.create(ReportsService.prototype), read = jest.fn(), send = jest.fn();
  service.forecastHistoryReader = read;
  service.analyticsFactsClient = { send };
  const forecast = await service.readDetectionForecast({ tenantId: 'tenant-a', siteId: 'all', cameraIds: ['camera-a'],
    timezone: 'UTC', capturedAt: '2026-10-24T12:00:00.000Z', incidentFacts: {} });
  expect(forecast).toMatchObject({ status: 'unavailable', reason: 'aggregate_forecast_not_supported', forecast: [] });
  expect(await service.readOperatorFacts('tenant-a', 'all')).toEqual({ status: 'unavailable',
    reason: 'aggregate_operator_facts_not_supported', areas: [], boundaries: [] });
  expect(read).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
});

it.each([0, 1])('uses the authenticated daily client at the selected fact cut%d', async offset => {
  const capturedAt = '2026-10-01T12:00:00.000Z', window = forecastHistoryWindow(capturedAt, 'UTC');
  const scope = { tenantId: 'tenant', siteId: 'site', cameraIds: ['camera'], timezone: 'UTC', ...window };
  const history = { sourceContractVersion: 'alerts.incidents.changes.page.v2', scope, throughRevision: 0, capturedAt,
    status: offset ? 'unavailable' : 'available', ...(offset ? { reason: 'history_revision_changed' } : {}), daily: [], historyCoverage: {
      checkpointId: 'checkpoint', verifiedFrom: '2026-01-01T00:00:00.000Z', retentionFloor: '2026-01-01T00:00:00.000Z',
      completeThrough: capturedAt, throughRevision: 0, valid: true, sourceContractVersion: 'alerts.incidents.changes.page.v2' } };
  const projection = new ReportIncidentProjectionService({} as any, {} as any, {} as any, {} as any, {} as any);
  const service: any = Object.create(ReportsService.prototype), send = jest.fn(() => of(history));
  service.alertsFactsClient = { send }; service.resolveSecretEnv = () => 'isolated-owner-test';
  service.forecastHistoryReader = (request: any, owner: any) => projection.readHistoryFacts(request, owner);
  const incidentFacts = { from: Date.parse('2026-09-30T12:00:00Z'), to: Date.parse(capturedAt),
    detectionTotal: 31, journalCursor: { throughRevision: offset }, sourceAudit: { selected: 'owner' },
    reportSnapshot: { source: 'alerts.incidents.changes.page.v2', sourceContractVersion: 'alerts.incidents.changes.page.v2' } };
  const before = structuredClone(incidentFacts);
  const result = await service.readDetectionForecast({ ...scope, capturedAt, incidentFacts });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({ cmd: 'alerts.incidents.history.daily.v1' }, {
    ...scope, expectedRevision: offset, internalToken: 'isolated-owner-test' });
  expect(incidentFacts).toEqual(before);
  expect(result).toMatchObject(offset ? { status: 'unavailable', reason: 'history_revision_changed', forecast: [] } :
    { status: 'available', scope: { watermark: '0' } });
});

it.each(['source', 'sourceContractVersion'])('refuses explicit v1 %s authority even when the v2 numeric revision could match', async field => {
  const service: any = Object.create(ReportsService.prototype), read = jest.fn();
  service.forecastHistoryReader = read;
  const incidentFacts = { detectionTotal: 31, journalCursor: { throughRevision: 0 }, sourceAudit: { selected: 'legacy' },
    reportSnapshot: { [field]: 'alerts.incidents.journal.page.v1' } };
  const before = structuredClone(incidentFacts);
  expect(await service.readDetectionForecast({ tenantId: 'tenant', siteId: 'site', cameraIds: ['camera'],
    timezone: 'UTC', capturedAt: '2026-10-01T12:00:00.000Z', incidentFacts })).toMatchObject({
    status: 'unavailable', reason: 'history_incident_cut_unavailable', forecast: [] });
  expect(read).not.toHaveBeenCalled(); expect(incidentFacts).toEqual(before);
});


it('does not request or present a complete forecast from a partial frozen incident cut', async () => {
  const service: any = Object.create(ReportsService.prototype), read = jest.fn();
  service.forecastHistoryReader = read;
  const incidentFacts = { completeness: 'partial', journalCursor: { throughRevision: 7 },
    reportSnapshot: { completeness: 'partial', source: 'alerts.incidents.changes.page.v2' } };
  const result = await service.readDetectionForecast({ tenantId: 'tenant-a', siteId: 'site-a',
    cameraIds: ['camera-a'], timezone: 'UTC', capturedAt: '2026-10-01T12:00:00.000Z', incidentFacts });
  expect(result).toMatchObject({ status: 'unavailable', reason: 'history_incomplete', forecast: [] });
  expect(read).not.toHaveBeenCalled();
});
