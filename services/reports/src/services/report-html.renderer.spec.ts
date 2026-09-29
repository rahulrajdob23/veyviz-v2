import type { ReportPdfData } from './report-pdf';
import { renderEnterpriseReportHtml } from './report-html.renderer';
import type { ReportOperatorFacts } from './report-metrics';

it('labels grouped incident buckets separately from detections and exposes unavailable coverage', () => {
  const data = Object.assign(createReportFixture(), {
    incidentFacts: { hourly: [{ from: 0, to: 3600000, incidentCount: 2, detectionCount: 9 }] },
    sourceAvailability: { lpr: 'unavailable' },
  });
  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain('Hourly incidents and detections (UTC)');
  expect(html).toContain('bucket totals may exceed the distinct window total');
  expect(html).toContain('Report coverage');
  expect(html).toContain('Unavailable');
});

it('renders frozen site facts with their scope and partial-evidence caveats', () => {
  const data = Object.assign(createReportFixture(), {
    siteFacts: {
      scope: {
        tenantId: 'tenant-a',
        siteId: '<site-a>',
        cameraIds: ['camera-a'],
        from: 0,
        to: 3600000,
      },
      capturedAt: '1970-01-01T01:00:00.000Z',
      sources: {
        watchlist: {
          status: 'partial',
          source: 'watchlist.alert_match_ids',
          metrics: { confirmedLinkedMatchAlerts: 2 },
          reason: 'Lower bound; zero does not prove no matches.',
          timeBasis: 'Linked events in the report window.',
        },
      },
    },
  });
  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain('Site-wide source facts');
  expect(html).toContain('Site &lt;site-a&gt;; 1 registered cameras');
  expect(html).toContain('Partial');
  expect(html).toContain('zero does not prove no matches');
  expect(html).not.toContain('<site-a>');
});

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
      anomalies: [
        { message: 'Door <left> open', time: '2026-04-17 08:45:00', severity: 'critical' },
      ],
      hotColdZones: {
        hot: [{ name: 'Zone Z', flow: 320, insight: 'Busy.' }],
        cold: [{ name: 'Zone C', flow: 20, insight: 'Quiet.' }],
      },
      conversionFunnel: [],
      leaderboards: { byVolume: [], byDensity: [], byDwellTime: [] },
      offlineCameras: [
        { cameraId: 'cam-2', location: 'West Entry', lastHeartbeat: '2026-04-17 11:55:00' },
      ],
      systemUptimePct: 98.5,
      avgCaptureRate: 15.5,
    },
  } as unknown as ReportPdfData;
}

function withOperatorFacts(report: ReportPdfData): ReportPdfData {
  (report as ReportPdfData & { operatorFacts: ReportOperatorFacts }).operatorFacts = {
    status: 'available',
    siteId: 'site-a',
    siteLabel: 'Demo Mall',
    reportingTime: {
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      businessDate: '2026-04-17',
      startInclusive: '2026-04-17T01:30:00.000Z',
      endExclusive: '2026-04-18T01:30:00.000Z',
      timePolicyVersion: 1,
    },
    areas: [
      {
        id: 'food-court',
        label: 'Food Court',
        currentPeople: { status: 'available', value: 87, observedAt: '2026-04-17T12:00:00.000Z' },
      },
      {
        id: 'empty-area',
        label: 'Quiet Area',
        currentPeople: { status: 'available', value: 0, observedAt: '2026-04-17T12:00:00.000Z' },
      },
    ],
    boundaries: [
      {
        id: 'main-door',
        label: 'Main Door',
        latestEntries: { status: 'available', value: 3, observedAt: '2026-04-17T12:00:00.000Z' },
        latestExits: { status: 'available', value: 1, observedAt: '2026-04-17T12:00:00.000Z' },
        dayEntries: { status: 'available', value: 1245, observedAt: '2026-04-17T12:00:00.000Z' },
        dayExits: { status: 'available', value: 1015, observedAt: '2026-04-17T12:00:00.000Z' },
        mallEstimate: { status: 'available', value: 230, observedAt: '2026-04-17T12:00:00.000Z' },
      },
    ],
  };
  return report;
}

describe('report-html.renderer', () => {
  it('renders the enterprise template from canonical report data deterministically', () => {
    const report = withOperatorFacts(createReportFixture());
    const charts = {
      hourlyFootfall: 'data:image/png;base64,aGVsbG8=',
      occupancyCurve: 'data:image/png;base64,d29ybGQ=',
    };

    const first = renderEnterpriseReportHtml({ data: report, charts });
    const second = renderEnterpriseReportHtml({ data: report, charts });

    expect(first).toBe(second);
    expect(first).toContain('Veyviz Intelligence Report');
    expect(first).toContain('Executive Summary');
    expect(first).toContain('Verified people counts');
    expect(first).toContain('Alerts, Anomalies &amp; Infrastructure');
    expect(first).toContain('Methodology & Caveats');
    expect(first).toContain('Mall &lt;North&gt;');
    expect(first).toContain('Food Court');
    expect(first).toContain('Door &lt;left&gt; open');
    expect(first).toContain(
      'Pre-cutover crossing history is sampled, can undercount, and is not auditable.',
    );
    expect(first).toContain(
      'Legacy crossing fields are excluded from verified people-count cards.',
    );
    expect(first).not.toContain('~45 min (est)');
    expect(first).not.toContain('cam-1');
  });

  it('keeps direct count, movement, reporting-day totals, estimate, zero, and time policy distinct', () => {
    const rendered = renderEnterpriseReportHtml({ data: withOperatorFacts(createReportFixture()) });

    expect(rendered).toContain('People here now');
    expect(rendered).toContain('Food Court');
    expect(rendered).toContain('>87<');
    expect(rendered).toContain('Quiet Area');
    expect(rendered).toContain('>0<');
    expect(rendered).toContain('Main Door');
    expect(rendered).toContain('Entries 3 · Exits 1');
    expect(rendered).toContain('Entries 1,245 · Exits 1,015');
    expect(rendered).toContain('Mall people estimate');
    expect(rendered).toContain('>230<');
    expect(rendered).toContain('Asia/Kolkata');
    expect(rendered).toContain('07:00');
    expect(rendered).not.toContain('Current Occupancy');
    expect(rendered).not.toContain('Peak Occupancy');
  });

  it('renders unavailable separately from zero and supports Arabic direction and labels', () => {
    const report = createReportFixture() as ReportPdfData & { operatorFacts: ReportOperatorFacts };
    report.operatorFacts = {
      status: 'unavailable',
      reason: 'not_configured',
      areas: [],
      boundaries: [],
    };

    const english = renderEnterpriseReportHtml({ data: report });
    const arabic = renderEnterpriseReportHtml({ data: report, localeInput: { locale: 'ar' } });

    expect(english).toContain('Verified people-count data is unavailable');
    expect(english).not.toContain('Current Occupancy');
    expect(arabic).toContain('dir="rtl"');
    expect(arabic).toContain('تعداد الأشخاص الموثّق');
    expect(arabic).toContain('غير متاحة');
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
