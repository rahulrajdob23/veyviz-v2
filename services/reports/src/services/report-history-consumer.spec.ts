import { of } from 'rxjs';
import { ReportsService } from './reports.service';
import { ReportIncidentProjectionService } from './report-incident-projection.service';
import { forecastHistoryWindow } from './report-forecast-owner-adapter';

it.each([0, 1])('uses the existing authenticated native client and refuses changed owner revision%d', async offset => {
  const capturedAt = '2026-10-01T12:00:00.000Z', window = forecastHistoryWindow(capturedAt, 'UTC');
  const snapshot = { sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId: 'tenant', throughRevision: 0, capturedAt, detections: [], totalAlerts: 0,
    baselineComplete: true, resetRequired: false, overflow: false, historyCoverage: {
      checkpointId: 'd6ced378-0672-4b1a-910f-c84872f0717f', verifiedFrom: '2026-01-01T00:00:00.000Z',
      retentionFloor: '2026-01-01T00:00:00.000Z', completeThrough: capturedAt, throughRevision: 0, valid: true,
      sourceContractVersion: 'alerts.incidents.changes.page.v2' } };
  const projection = new ReportIncidentProjectionService({} as any, {} as any, {} as any, {} as any, {} as any);
  const service: any = Object.create(ReportsService.prototype), send = jest.fn(() => of(snapshot));
  service.alertsFactsClient = { send }; service.resolveSecretEnv = () => 'isolated-owner-test';
  service.forecastHistoryReader = (scope: any, owner: any) => projection.readHistoryFacts(scope, owner);
  const result = await service.readDetectionForecast({ tenantId: 'tenant', siteId: 'site', cameraIds: ['camera'],
    timezone: 'UTC', capturedAt, incidentFacts: { journalCursor: { throughRevision: offset }, sourceAudit: { selected: 'owner' } } });
  expect(send).toHaveBeenCalledWith({ cmd: 'alerts.incidents.changes.snapshot.v2' }, {
    tenantId: 'tenant', internalToken: 'isolated-owner-test' });
  expect(result).toMatchObject(offset ? { status: 'unavailable', reason: 'history_revision_changed', forecast: [] } :
    { status: 'available', scope: { watermark: '0' }, completeness: { fromDay: new Date(window.from).toISOString().slice(0, 10) } });
});
