import type { CanonicalReportEmailData } from './report-email-renderer';
import { renderReportAttachmentEmail, renderReportDeliveryEmail } from './report-email-renderer';
import { buildReportCustomerPresentation, reportCustomerText } from './report-customer-presentation';

it('uses the shared readable projection for actual delivery emails', () => {
  const report = Object.assign(createReportFixture(), { reportPresentationVersion: 'plain-v1' as const });
  const rendered = renderReportDeliveryEmail({ report });
  expect(rendered.text).toBe(reportCustomerText(buildReportCustomerPresentation(report)));
  expect(rendered.html).toContain('Safety and activity summary');
  expect(rendered.html).not.toContain('camera status does not');
});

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

it.each(['en'])('shows exact frozen labels and TEST REPLAY across email surfaces in %s', locale => {
  const report = createReportFixture();
  report.meta.locale = locale as 'en' | 'ar';
  if (report.meta.runContext) report.meta.runContext.locale = locale as 'en' | 'ar';
  report.meta.testReplay = true;
  report.alerts.byType = [{type: 'ai_rule_restricted_presence', label: 'CAM_gate_v2', testReplay: true, count: 5}];
  report.analytics.offlineCameras = [{cameraId: 'private_camera_key', location: 'camera_name_A-01', lastHeartbeat: '2026-04-17 08:30:00'}];
  const rendered = renderReportDeliveryEmail({report});
  expect(rendered.subject).toMatch(/^TEST REPLAY/);
  expect(rendered.text).toMatch(/^TEST REPLAY/);
  expect(rendered.html).toContain('<strong>TEST REPLAY</strong>');
  expect(rendered.text).toContain('TEST REPLAY — CAM_gate_v2');
  expect(rendered.html).toContain('TEST REPLAY — CAM_gate_v2');
  expect(rendered.text).toContain('camera_name_A-01');
  expect(rendered.html).not.toContain('private_camera_key');
  expect(rendered.html).not.toContain('ai_rule_restricted_presence');
  expect(report.alerts.byType[0].type).toBe('ai_rule_restricted_presence');
});

it('does not use a context site identifier as an attachment email name', () => {
  const rendered = renderReportAttachmentEmail({locale: 'en', testReplay: true, context: {
    tenantId: 'tenant-1', locale: 'en', site: 'private_site_key', timezone: 'UTC',
  }});
  expect(rendered.subject).toMatch(/^TEST REPLAY/);
  expect(rendered.text).toMatch(/^TEST REPLAY/);
  expect(rendered.text).toContain('Site name unavailable');
  expect(rendered.html).not.toContain('private_site_key');
});

function withOperatorFacts(report = createReportFixture()): CanonicalReportEmailData {
  const available = (value: number) => ({
    status: 'available' as const,
    value,
    observedAt: '2026-04-17T12:00:00.000Z',
  });
  const unavailable = {
    status: 'unavailable' as const,
    value: null,
    reason: 'not_configured',
    observedAt: null,
  };
  report.kpis.mallPeopleEstimate = 230;
  report.kpis.totalOccupancy = undefined;
  report.kpis.peakOccupancy = undefined;
  report.kpis.totalEntries = 1245;
  report.operatorFacts = {
    status: 'available',
    siteId: 'site-a',
    siteLabel: 'R1A Test Mall',
    reportingTime: {
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      businessDate: '2026-04-17',
      startInclusive: '2026-04-17T01:30:00.000Z',
      endExclusive: '2026-04-18T01:30:00.000Z',
      timePolicyVersion: 1,
    },
    areas: [
      { id: 'food-court', label: 'Food Court', currentPeople: available(87) },
      { id: 'atrium', label: 'Atrium', currentPeople: available(0) },
      { id: 'cinema', label: 'Cinema', currentPeople: unavailable },
    ],
    boundaries: [
      {
        id: 'main-door',
        label: 'Main Door',
        latestEntries: available(3),
        latestExits: available(1),
        dayEntries: available(1245),
        dayExits: available(1015),
        mallEstimate: available(230),
      },
    ],
  };
  return report;
}

describe('report-email-renderer', () => {
  it('keeps direct area counts, movement, reporting-day totals, and the mall estimate distinct', () => {
    const rendered = renderReportDeliveryEmail({ report: withOperatorFacts() });

    expect(rendered.text).toContain('Food Court — People here now: 87');
    expect(rendered.text).toContain('Atrium — People here now: 0');
    expect(rendered.text).toContain('Cinema — People here now: Unavailable');
    expect(rendered.text).toContain('Main Door — Latest movement: Entries 3 · Exits 1');
    expect(rendered.text).toContain(
      'Main Door — Reporting-day totals: Entries 1,245 · Exits 1,015',
    );
    expect(rendered.text).toContain('Main Door — Mall people estimate: 230');
    expect(rendered.text).toContain('Reporting day: 2026-04-17 · Asia/Kolkata · starts at 07:00');
    expect(rendered.text).not.toMatch(/current occupancy|avg true occupancy|average occupancy/i);
  });

  it('localizes the verified people-count email labels in Arabic', () => {
    const report = withOperatorFacts();
    report.meta.locale = 'ar';
    report.meta.direction = 'rtl';
    if (report.meta.runContext) report.meta.runContext.locale = 'ar';

    const rendered = renderReportDeliveryEmail({ report });

    expect(rendered.html).toContain('dir="rtl"');
    expect(rendered.text).toContain('Food Court — الأشخاص الموجودون هنا الآن');
    expect(rendered.text).toContain('Main Door — أحدث حركة');
    expect(rendered.text).toContain('Main Door — إجماليات يوم التقارير');
    expect(rendered.text).toContain('Main Door — تقدير الأشخاص في المركز');
    expect(rendered.text).toContain('غير متاح');
    expect(rendered.text).not.toMatch(/Current Occupancy|Avg True Occupancy/);
  });

  it.each(['en', 'ar'] as const)('excludes signed storage locators from %s report emails', locale => {
    const report = createReportFixture();
    report.meta.locale = locale;
    if (report.meta.runContext) report.meta.runContext.locale = locale;
    const link = 'https://storage.googleapis.com/private-reports/report.pdf?X-Goog-Signature=private-signature';
    const rendered = renderReportDeliveryEmail({ report, link });
    for (const body of [rendered.html, rendered.text]) {
      expect(body).not.toContain('storage.googleapis.com');
      expect(body).not.toContain('X-Goog-');
      expect(body).not.toContain('private-signature');
    }
  });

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
    expect(rendered.text).toContain('Cameras Online: 10 / 12');
    expect(rendered.html).toContain(
      'Alert Summary: 3 Suspicious alert events in this reporting window.',
    );
    expect(rendered.html).toContain(
      'Edge Infrastructure Health: 1 camera offline. First affected asset: West Gate.',
    );
    expect(rendered.html).toContain(
      'Mall &lt;North&gt; Operations, Security &amp; Infrastructure Report',
    );
    expect(rendered.html).not.toContain('https://example.com/report');
    expect(rendered.html).not.toContain('Open secure report');
    expect(rendered.html).toContain('Attached PDF report');
    expect(rendered.html).not.toContain('~45 min (est)');

    expect(rendered.text).toContain('Site: Mall <North>');
    expect(rendered.text).toContain('Date Range: April 16, 2026 - April 17, 2026');
    expect(rendered.text).toContain('Report ID: tenant-1-20260416120000');
    expect(rendered.text).toContain('Average sampled area count: 87');
    expect(rendered.text).toContain('Sampled facility entries (not auditable): 1,500');
    expect(rendered.text).toContain('Sampled peak hourly activity (not auditable): 14:00');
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
    expect(rendered.text).not.toContain('A secure browser link is also available below.');
    expect(rendered.text).not.toContain('https://example.com/report');
    expect(rendered.html).not.toContain('cam-&lt;1&gt;');
    expect(rendered.text).not.toContain('cam-<1>');
  });

  it('uses frozen site camera counts and labels partial coverage without deriving uptime', () => {
    const report = createReportFixture();
    report.analytics.systemUptimePct = undefined;
    Object.assign(report, {
      siteFacts: {
        sources: {
          systemHealth: {
            status: 'partial',
            source: 'topology.cameras + live_state.current_status',
            metrics: {
              configuredCameras: 4,
              onlineCameras: 1,
              degradedCameras: 1,
              confirmedOfflineCameras: 1,
              unreportedCameras: 1,
            },
            reason: 'One camera is unreported.',
            timeBasis: 'Captured site snapshot.',
          },
        },
      },
    });

    const rendered = renderReportDeliveryEmail({ report });

    expect(rendered.text).toContain(
      'Cameras Online: 1 / 4 online (partial; 1 degraded, 1 offline, 1 unreported)',
    );
    expect(rendered.text).not.toMatch(/System Uptime:\s*83\.3%/);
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
    expect(rendered.html).not.toContain(
      'No immediate risks were detected in the reporting window.',
    );
    expect(rendered.html).not.toContain(
      'No immediate action is required. Continue routine monitoring and archive this report.',
    );

    expect(rendered.text).not.toContain('javascript:alert(1)');
    expect(rendered.text).not.toContain('Site Location');
    expect(rendered.text).not.toContain('Last Heartbeat: Unknown');
    expect(rendered.text).not.toContain('A secure browser link is also available below.');
    expect(rendered.text).not.toContain('(-)');
    expect(rendered.text).toContain('Sampled peak hourly activity (not auditable): 123');
    expect(rendered.text).not.toContain('Top Risks');
    expect(rendered.text).not.toContain('Recommended Actions');
    expect(rendered.text).not.toContain(
      'No immediate risks were detected in the reporting window.',
    );
    expect(rendered.text).not.toContain(
      'No immediate action is required. Continue routine monitoring and archive this report.',
    );
  });

  it('localizes the sampled and not-auditable legacy crossing labels in Arabic', () => {
    const report = createReportFixture();
    report.meta.locale = 'ar';
    report.meta.direction = 'rtl';
    if (report.meta.runContext) report.meta.runContext.locale = 'ar';

    const rendered = renderReportDeliveryEmail({ report });

    expect(rendered.text).toContain('عمليات دخول مأخوذة بالعينة (غير قابلة للتدقيق)');
    expect(rendered.text).toContain('أعلى نشاط بالساعة من عينة (غير قابل للتدقيق)');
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

  it('uses unavailable names for unknown keys and unnamed cameras without humanizing IDs', () => {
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

    expect(rendered.html).toContain('Alert type unavailable');
    expect(rendered.html).not.toContain('door_forced');
    expect(rendered.html).toContain('Camera name unavailable');
    expect(rendered.html).not.toContain('CAM-ENT-07');
    expect(rendered.text).toContain('Alert type unavailable');
    expect(rendered.text).toContain('Camera name unavailable');
  });
});
