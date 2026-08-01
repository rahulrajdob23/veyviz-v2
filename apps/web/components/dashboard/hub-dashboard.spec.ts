import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('dashboard alert media viewer', () => {
  const source = readFileSync(path.join(__dirname, 'hub-dashboard.tsx'), 'utf8');
  const loaders = readFileSync(
    path.join(__dirname, '..', '..', 'hooks', 'use-mock-data.ts'),
    'utf8',
  );

  it('keeps alert image and recording clip media inside app dialogs', () => {
    expect(source).not.toContain('alertMediaDownloadUrl');
    expect(source).not.toContain('/web-api/media/alerts/${encodeURIComponent(alert.id)}/download');
    expect(source).toContain("setMediaDialog('snapshot')");
    expect(source).toContain("setMediaDialog('clip')");
    expect(source).toContain('<Dialog open={mediaDialog !== null}');
    expect(source).toContain('src={evidenceMedia.videoUrl}');
  });

  it('never claims a calm site from an alert count that never arrived', () => {
    // The loader must hand back a sentinel, not a manufactured zero. Before the first response
    // there is no error yet, so trusting the error flag still rendered a green "0 / ALL CLEAR".
    expect(loaders).toContain('total: null,');
    expect(loaders).toContain('byFloor: null,');
    expect(source).not.toContain('!alertStatsError');
    expect(source).toContain('const alertCountTrusted = alertStats.total !== null;');
    expect(source).toContain('criticalCount={alertCountTrusted ? criticalAlertsToday : null}');
    expect(source).toContain("t('systemAlerts.countUnavailable')");
  });

  it('reports unknown floor alert counts instead of a green zero', () => {
    expect(source).toContain('floorAlertCounts: Map<string, number> | null;');
    expect(source).toContain('alertsCount: number | null;');
    expect(source).toContain("t('floorCard.alertsUnavailable')");
  });

  it('keeps a stats failure out of the whole-page access-denied path', () => {
    // A 403 on the stats widget alone must not blank a dashboard the operator can otherwise use.
    expect(source).toContain(
      '[agentsError, inventoryError, alertsError, snapshotError, historyError]',
    );
    // It still reaches the header banner, which is what labels the count on screen as stale.
    expect(source).toContain('[...coreDashboardErrors, alertStatsError]');
  });

  it('polls through a transient stats failure but stops on a denial', () => {
    // Stopping on every error froze the count until a page reload; never stopping re-polled a
    // permanent 403 every 30 seconds forever.
    expect(source).toContain('if (isForbiddenErrorMessage(alertStatsError)) {');
    expect(source).toContain('}, [alertStatsError, refetchAlertStats]);');
  });

  it('starts a dashboard report without a recipient lookup preflight', () => {
    const handlerStart = source.indexOf('const handleSendReport = async () => {');
    const handlerEnd = source.indexOf('\n  if (dashboardAccessDenied)', handlerStart);
    const handler = source.slice(handlerStart, handlerEnd);

    expect(handlerStart).toBeGreaterThanOrEqual(0);
    expect(handlerEnd).toBeGreaterThan(handlerStart);
    expect(handler).toContain('requestDashboardReport({');
    expect(handler).toContain('payload: buildDashboardReportRunPayload()');
    expect(handler).toContain('pollReportDeliveryStatus(reportId, controller)');
    expect(handler).toContain("title: t('header.reportSentTitle')");
    expect(handler).not.toContain('/reports/recipients');
  });
});
