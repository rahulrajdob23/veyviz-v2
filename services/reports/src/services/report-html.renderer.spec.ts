import type { ReportPdfData } from './report-pdf';
import { renderEnterpriseReportHtml } from './report-html.renderer';

function createReportFixture(): ReportPdfData {
  return {
    meta: {
      reportId: 'RPT-demo-20260417T120000-000',
      siteName: 'Mall <North>',
      siteLocation: 'Level 1 & West',
      preparedFor: 'Operations Team',
      generatedAt: '2026-04-17T12:00:00.000Z',
      dateFrom: '2026-04-16T12:00:00.000Z',
      dateTo: '2026-04-17T12:00:00.000Z',
      classification: 'Confidential / Internal',
      window: '09:00 - 18:00',
      locale: 'en',
      direction: 'ltr',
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
    demographics: { distribution: [] },
    timeAnalysis: { hourly: [], segments: [] },
    floorPerformance: [
      {
        floor: 'Floor B',
        totalCount: 9,
        peakCount: 14,
        peakPeriod: '11:30',
        segments: { morning: 3, afternoon: 4, evening: 2 },
        topZone: 'Zone 2',
      },
    ],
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
        entries: [
          { location: 'West Entry', cameraId: 'cam-2', totalIn: 30, totalOut: 21, netTally: 9 },
          { location: 'East Entry', cameraId: 'cam-1', totalIn: 95, totalOut: 69, netTally: 26 },
        ],
      },
      perimeters: [
        { zone: 'Zone B', cameraId: 'cam-4', avgOccupancy: 4.2, maxOccupancy: 10 },
        { zone: 'Zone A', cameraId: 'cam-3', avgOccupancy: 5.5, maxOccupancy: 12 },
      ],
      hourlyFootfall: [{ hour: '14:00', count: 42 }],
      occupancyCurve: [{ hour: '14:00', count: 123 }],
      anomalies: [{ message: 'Door <left> open', time: '2026-04-17 08:45:00', severity: 'critical' }],
      hotColdZones: {
        hot: [{ name: 'Zone Z', flow: 320, insight: 'Busy.' }],
        cold: [{ name: 'Zone C', flow: 20, insight: 'Quiet.' }],
      },
      conversionFunnel: [],
      leaderboards: { byVolume: [], byDensity: [], byDwellTime: [] },
      offlineCameras: [{ cameraId: 'cam-2', location: 'West Entry', lastHeartbeat: '2026-04-17 11:55:00' }],
      systemUptimePct: 98.5,
      avgCaptureRate: 15.5,
    },
  } as unknown as ReportPdfData;
}

describe('report-html.renderer', () => {
  it('renders the enterprise template from canonical report data deterministically', () => {
    const report = createReportFixture();
    const charts = {
      hourlyFootfall: 'data:image/png;base64,aGVsbG8=',
      occupancyCurve: 'data:image/png;base64,d29ybGQ=',
    };

    const first = renderEnterpriseReportHtml({ data: report, charts });
    const second = renderEnterpriseReportHtml({ data: report, charts });

    expect(first).toBe(second);
    expect(first).toContain('Veyviz Intelligence Report');
    expect(first).toContain('Executive Summary');
    expect(first).toContain('Traffic &amp; Occupancy');
    expect(first).toContain('Alerts, Anomalies &amp; Infrastructure');
    expect(first).toContain('Methodology & Caveats');
    expect(first).toContain('Mall &lt;North&gt;');
    expect(first).toContain('West Entry');
    expect(first).toContain('Door &lt;left&gt; open');
    expect(first).not.toContain('~45 min (est)');
    expect(first).not.toContain('cam-1');
  });

  it('hides empty charts and empty detail sections', () => {
    const report = createReportFixture();
    report.summary.text = '';
    report.analytics.hourlyFootfall = [];
    report.analytics.occupancyCurve = [];
    report.floorPerformance = [];
    report.analytics.perimeters = [];
    report.analytics.hotColdZones = { hot: [], cold: [] };
    report.analytics.anomalies = [];
    report.analytics.offlineCameras = [];
    report.alerts = { total: 0, byCategory: [], byType: [], byZone: [], byFloor: [] };

    const rendered = renderEnterpriseReportHtml({ data: report });

    expect(rendered).not.toContain('<div class="chart-card">');
    expect(rendered).not.toContain('Zone Performance');
    expect(rendered).not.toContain('Floor Performance');
    expect(rendered).not.toContain('Top Risks & Exceptions');
    expect(rendered).not.toContain('Recommended Actions');
    expect(rendered).not.toContain('<h2>Offline Cameras</h2>');
    expect(rendered).toContain('Methodology & Caveats');
  });
});
