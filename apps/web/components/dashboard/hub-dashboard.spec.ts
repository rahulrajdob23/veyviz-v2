import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('HubDashboardExperience', () => {
  const source = readFileSync(path.join(__dirname, 'hub-dashboard.tsx'), 'utf8');
  const chartSource = readFileSync(path.join(__dirname, 'hub-dashboard-charts.tsx'), 'utf8');
  const factsHook = readFileSync(
    path.join(__dirname, '..', '..', 'hooks', 'use-operator-facts.ts'),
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

  it('scopes alert evidence and counts to the selected site cameras', () => {
    expect(source).toContain('filteredCameras = useMemo(');
    expect(source).toContain('normalizeId(camera.site) === normalizeId(operatorFactsSiteId)');
    expect(source).toContain('if (!camera) {');
    expect(source).toContain("normalizeId(camera.site) !== normalizeId(siteFilterId ?? '')");
    expect(source).toContain('getDashboardSideAlertsCount(alertsAvailable ? alerts : null)');
    expect(source).not.toContain('useAlertStats');
  });

  it('does not leak delayed facts from site A after switching to site B', () => {
    expect(factsHook).toContain('return () => requestRef.current?.abort();');
    expect(factsHook).toContain('signal: controller.signal');
    expect(factsHook).toContain('if (controller.signal.aborted) return;');
    expect(factsHook).toContain('facts: facts?.siteId === siteId ? facts : null');
  });

  it('shows empty, offline, and unavailable camera states without claiming zero is healthy', () => {
    expect(source).toContain('total === 0');
    expect(source).toContain("t('cameraStatus.empty')");
    expect(source).toContain("t('cameraStatus.unavailableDescription')");
    expect(source).toContain("t('cameraStatus.camerasOffline', { count: offline })");
    expect(source).toContain("t('cameraStatus.unknownStatus')");
    expect(source).toContain("camera.streamStatus === 'down'");
  });

  it('starts a site-scoped dashboard report without a recipient lookup preflight', () => {
    const handlerStart = source.indexOf('const handleSendReport = async () => {');
    const handlerEnd = source.indexOf('\n  if (dashboardAccessDenied)', handlerStart);
    const handler = source.slice(handlerStart, handlerEnd);

    expect(handlerStart).toBeGreaterThanOrEqual(0);
    expect(handlerEnd).toBeGreaterThan(handlerStart);
    expect(handler).toContain('requestDashboardReport({');
    expect(handler).toContain('site: operatorFactsSiteId ?? undefined');
    expect(handler).toContain('pollReportDeliveryStatus(reportId, controller)');
    expect(handler).toContain("title: t('header.reportSentTitle')");
    expect(handler).not.toContain('/reports/recipients');
  });

  it('keeps the original occupancy and floor layout with site-scoped verified estimate history', () => {
    expect(source).toContain('current={mallEstimate}');
    expect(source).toContain("'site-estimate-history'");
    expect(source).toContain('siteEstimateHistory?.current');
    expect(source).toContain('<FloorCarousel');
    expect(source).toContain('<FloorMap');
    expect(source).toContain('<SideAlertsPanel');
    expect(source).toContain('estimateStream.siteId === operatorFactsSiteId');
    expect(source).toContain('history={siteEstimateHistory?.points ?? []}');
    expect(source).toContain('value: point.value');
    expect(chartSource).toContain('connectNulls={false}');
    expect(chartSource).toContain('d.value === null');
    expect(source).not.toContain('<CustomerDashboard');
    expect(source).not.toContain('<OperatorFactsPanel');
  });
});
