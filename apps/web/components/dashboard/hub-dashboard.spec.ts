import { readFileSync } from 'node:fs';
import path from 'node:path';

describe('dashboard alert media viewer', () => {
  const source = readFileSync(path.join(__dirname, 'hub-dashboard.tsx'), 'utf8');

  it('keeps alert image and recording clip media inside app dialogs', () => {
    expect(source).not.toContain('alertMediaDownloadUrl');
    expect(source).not.toContain('/web-api/media/alerts/${encodeURIComponent(alert.id)}/download');
    expect(source).toContain("setMediaDialog('snapshot')");
    expect(source).toContain("setMediaDialog('clip')");
    expect(source).toContain('<Dialog open={mediaDialog !== null}');
    expect(source).toContain('src={evidenceMedia.videoUrl}');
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
