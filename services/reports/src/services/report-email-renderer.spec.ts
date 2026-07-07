import type { CanonicalReportEmailData } from './report-email-renderer';
import {
  renderReportAttachmentEmail,
  renderReportDeliveryEmail,
} from './report-email-renderer';

function createReportFixture(): CanonicalReportEmailData {
  return {
    meta: {
      reportId: 'tenant-1-20260416120000',
      siteName: 'Mall <North>',
      siteLocation: 'Level 1 & West',
      preparedFor: 'Operations Team',
      generatedAt: '2026-04-17T12:00:00.000Z',
      dateFrom: '2026-04-16T12:00:00.000Z',
      dateTo: '2026-04-17T12:00:00.000Z',
      classification: 'CONFIDENTIAL / INTERNAL',
      window: '09:00 - 18:00',
      locale: 'en',
      direction: 'ltr',
      runContext: {
        reportRunId: 'run-42',
        tenantId: 'tenant-1',
        site: 'Mall <North>',
        from: '2026-04-16T12:00:00.000Z',
        to: '2026-04-17T12:00:00.000Z',
        generatedAt: '2026-04-17T12:00:00.000Z',
        locale: 'en',
        timezone: 'Asia/Calcutta',
      },
    },
    summary: {
      status: 'Operational snapshot',
      text: 'Crowd <stable> & rising\nInvestigate loading-bay traffic.',
    },
    kpis: {
      totalOccupancy: 87,
      peakOccupancy: 123,
      peakTime: '14:00',
      avgDwellTime: '~45 min (est)',
      cameraHealth: 83.3,
      cameraTotal: 12,
      cameraOffline: 2,
      totalEntries: 1500,
      floorsMonitored: 4,
      activeZones: 9,
    },
    demographics: {
      distribution: [],
    },
    timeAnalysis: {
      hourly: [],
      segments: [],
    },
    floorPerformance: [],
    alerts: {
      total: 5,
      byCategory: [
        { category: 'suspicious', count: 3 },
        { category: 'operational', count: 2 },
      ],
      byType: [{ type: 'door_forced', count: 5 }],
      byZone: [],
      byFloor: [],
    },
    analytics: {
      footfall: {
        totalIn: 1500,
        totalOut: 1440,
        netTally: 60,
        peakHour: '14:00',
        entries: [],
      },
      perimeters: [],
      hourlyFootfall: [],
      occupancyCurve: [],
      anomalies: [
        {
          message: 'Door <left> open',
          time: '2026-04-17 08:45:00',
          severity: 'critical',
        },
      ],
      hotColdZones: { hot: [], cold: [] },
      conversionFunnel: [],
      leaderboards: {
        byVolume: [],
        byDensity: [],
        byDwellTime: [],
      },
      offlineCameras: [
        {
          cameraId: 'cam-<1>',
          location: 'West Gate',
          lastHeartbeat: '2026-04-17 08:30:00',
        },
      ],
      systemUptimePct: 98.7,
      avgCaptureRate: 0.5,
    },
  } as unknown as CanonicalReportEmailData;
}

describe('report-email-renderer', () => {
  it('renders deterministic enterprise HTML and text from canonical report data', () => {
    const report = createReportFixture();

    const rendered = renderReportDeliveryEmail({
      report,
      link: 'https://example.com/report?token=abc&tenant=1',
    });

    expect(rendered).toEqual(
      renderReportDeliveryEmail({
        report,
        link: 'https://example.com/report?token=abc&tenant=1',
      }),
    );
    expect(rendered.subject).toBe(
      'Veyviz Analytics - Weekly Mall Operations & Security Report: 04/16/2026',
    );
    expect(rendered.html).toContain('Mall &lt;North&gt;');
    expect(rendered.html).toContain('Report ID');
    expect(rendered.html).toContain('tenant-1-20260416120000');
    expect(rendered.html).toContain('Date Range');
    expect(rendered.html).toContain('April 16, 2026 - April 17, 2026');
    expect(rendered.html).toContain('Top Risks');
    expect(rendered.html).toContain('Recommended Actions');
    expect(rendered.html).toContain('Door &lt;left&gt; open');
    expect(rendered.html).toContain(
      'Alert Summary: 3 Suspicious alert events in this reporting window.',
    );
    expect(rendered.html).toContain(
      'Edge Infrastructure Health: 1 camera offline. First affected asset: West Gate.',
    );
    expect(rendered.html).toContain('Mall &lt;North&gt; Operations, Security &amp; Infrastructure Report');
    expect(rendered.html).toContain('href="https://example.com/report?token=abc&amp;tenant=1"');
    expect(rendered.html).toContain('Open secure report');
    expect(rendered.html).not.toContain('~45 min (est)');

    expect(rendered.text).toContain('Site: Mall <North>');
    expect(rendered.text).toContain('Date Range: April 16, 2026 - April 17, 2026');
    expect(rendered.text).toContain('Report ID: tenant-1-20260416120000');
    expect(rendered.text).toContain('Top Risks');
    expect(rendered.text).toContain('Recommended Actions');
    expect(rendered.text).toContain(
      '- Alert Summary: 3 Suspicious alert events in this reporting window.',
    );
    expect(rendered.text).toContain(
      '- Review Suspicious alerts and verify escalation or suppression decisions.',
    );
    expect(rendered.text).toContain(
      'Restore heartbeat and connectivity for offline cameras, then confirm edge health.',
    );
    expect(rendered.text).toContain('A secure browser link is also available below.');
    expect(rendered.text).toContain('https://example.com/report?token=abc&tenant=1');
    expect(rendered.html).not.toContain('cam-&lt;1&gt;');
    expect(rendered.text).not.toContain('cam-<1>');
  });

  it('omits unsafe links and renders clean fallback sections when optional fields are missing', () => {
    const report = createReportFixture();
    report.summary.status = '-';
    report.summary.text = '';
    report.meta.siteLocation = '-';
    report.analytics.footfall.peakHour = undefined;
    report.kpis.peakTime = '-';
    report.analytics.offlineCameras = [
      {
        cameraId: '-',
        location: '-',
        lastHeartbeat: 'Unknown',
      },
    ];
    report.analytics.anomalies = [];
    report.alerts = {
      total: 0,
      byCategory: [],
      byType: [],
      byZone: [],
      byFloor: [],
    };
    report.kpis.totalEntries = undefined;
    report.kpis.totalOccupancy = undefined;
    report.kpis.cameraHealth = undefined;
    report.kpis.floorsMonitored = undefined;
    report.kpis.activeZones = undefined;
    report.kpis.cameraTotal = undefined;
    report.kpis.cameraOffline = undefined;
    report.analytics.systemUptimePct = undefined;

    const rendered = renderReportDeliveryEmail({
      report,
      link: 'javascript:alert(1)',
    });

    expect(rendered.html).not.toContain('href="javascript:alert(1)"');
    expect(rendered.html).not.toContain('Operational snapshot');
    expect(rendered.html).not.toContain('Site Location');
    expect(rendered.html).not.toContain('Last Heartbeat: Unknown');
    expect(rendered.html).not.toContain('A secure browser link is also available below.');
    expect(rendered.html).not.toContain('(-)');
    expect(rendered.html).not.toContain('Top Risks');
    expect(rendered.html).not.toContain('Recommended Actions');
    expect(rendered.html).not.toContain('No immediate risks were detected in the reporting window.');
    expect(rendered.html).not.toContain(
      'No immediate action is required. Continue routine monitoring and archive this report.',
    );

    expect(rendered.text).not.toContain('javascript:alert(1)');
    expect(rendered.text).not.toContain('Site Location');
    expect(rendered.text).not.toContain('Last Heartbeat: Unknown');
    expect(rendered.text).not.toContain('A secure browser link is also available below.');
    expect(rendered.text).not.toContain('(-)');
    expect(rendered.text).toContain('Peak Hourly Flow: 123');
    expect(rendered.text).not.toContain('Top Risks');
    expect(rendered.text).not.toContain('Recommended Actions');
    expect(rendered.text).not.toContain(
      'No immediate risks were detected in the reporting window.',
    );
    expect(rendered.text).not.toContain(
      'No immediate action is required. Continue routine monitoring and archive this report.',
    );
  });

  it('renders attachment-only delivery with HTML and plain-text fallback', () => {
    const rendered = renderReportAttachmentEmail({
      locale: 'en',
      site: 'North <Annex>',
      sentAtIso: '2026-04-18T09:30:00.000Z',
    });

    expect(rendered.subject).toBe(
      'Veyviz Analytics - Weekly Mall Operations & Security Report: 04/18/2026',
    );
    expect(rendered.html).toContain('North &lt;Annex&gt;');
    expect(rendered.html).toContain('Your Veyviz Analytics report is attached.');
    expect(rendered.html).toContain('Please review the attached PDF report.');
    expect(rendered.text).toContain('Please review the attached PDF report.');
    expect(rendered.text).toContain('North <Annex>');
  });

  it('humanizes internal labels and suppresses zero-only alert rows', () => {
    const report = createReportFixture();
    report.alerts = {
      total: 1,
      byCategory: [{ category: 'operational', count: 0 }],
      byType: [{ type: 'door_forced', count: 1 }],
      byZone: [],
      byFloor: [],
    };
    report.analytics.offlineCameras = [
      {
        cameraId: 'CAM-ENT-07',
        location: '',
        lastHeartbeat: '2026-04-17 08:30:00',
      },
    ];

    const rendered = renderReportDeliveryEmail({
      report,
      link: 'https://example.com/report',
    });

    expect(rendered.html).toContain('Door Forced');
    expect(rendered.html).not.toContain('door_forced');
    expect(rendered.html).toContain('Cam Ent 07');
    expect(rendered.html).not.toContain('CAM-ENT-07');
    expect(rendered.text).toContain('Door Forced');
    expect(rendered.text).toContain('Cam Ent 07');
  });
});
