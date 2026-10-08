import { chromium } from 'playwright';
import { renderEnterpriseReportHtml } from './report-enterprise-html.renderer';
import { createReportI18n } from '../i18n/report-i18n';
import {
  assertReportRendererAvailable,
  getReportPdfSectionManifest,
  REDUCED_FIDELITY_PEOPLE_COUNT_METHODOLOGY,
  renderReportPdf,
} from './report-pdf.renderer';
import {
  formatReportDate,
  formatReportNumber,
  formatReportPercent,
  getReportPdfFilename,
  stabilizeReportPdfData,
  type ReportPdfData,
} from './report-pdf';

jest.mock('playwright', () => ({
  chromium: {
    launch: jest.fn(),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
});

function createReportData(): ReportPdfData {
  return {
    meta: {
      reportId: 'RPT-demo-20260417T120000-000',
      siteName: 'Demo Site',
      siteLocation: 'Pune',
      preparedFor: 'Operations',
      generatedAt: '2026-04-17T12:00:00.000Z',
      dateFrom: '2026-04-17T11:00:00.000Z',
      classification: 'Confidential',
      window: '11:00 - 12:00',
      locale: 'en',
      direction: 'ltr',
    },
    summary: {
      status: 'Nominal',
      text: 'Demo report summary.',
    },
    kpis: {
      totalOccupancy: 15,
      peakOccupancy: 21,
      peakTime: '11:45',
      avgDwellTime: '~45 min (est)',
      cameraHealth: 98.5,
      cameraTotal: 4,
      cameraOffline: 1,
      totalEntries: 125,
      floorsMonitored: 2,
      activeZones: 5,
    },
    demographics: {
      distribution: [],
    },
    timeAnalysis: {
      hourly: [
        { time: '12:00', count: 8 },
        { time: '11:00', count: 4 },
      ],
      segments: [
        { label: 'Morning', avgOccupancy: 10, trend: '+5%' },
        { label: 'Afternoon', avgOccupancy: 12, trend: '+8%' },
      ],
    },
    floorPerformance: [
      {
        floor: 'Floor B',
        totalCount: 9,
        peakCount: 14,
        peakPeriod: '11:30',
        segments: { morning: 3, afternoon: 4, evening: 2 },
        topZone: 'Zone 2',
      },
      {
        floor: 'Floor A',
        totalCount: 6,
        peakCount: 10,
        peakPeriod: '11:15',
        segments: { morning: 2, afternoon: 3, evening: 1 },
        topZone: 'Zone 1',
      },
    ],
    alerts: {
      total: 3,
      byCategory: [
        { category: 'suspicious', count: 1 },
        { category: 'operational', count: 2 },
      ],
      byType: [
        { type: 'door-forced', count: 1 },
        { type: 'overcrowd', count: 2 },
      ],
      byZone: [
        { zone: 'Zone B', floor: 'Floor B', count: 1 },
        { zone: 'Zone A', floor: 'Floor A', count: 2 },
      ],
      byFloor: [
        { floor: 'Floor B', count: 1 },
        { floor: 'Floor A', count: 2 },
      ],
    },
    analytics: {
      footfall: {
        totalIn: 125,
        totalOut: 90,
        netTally: 35,
        peakHour: '11:00 - 12:00',
        entries: [
          {
            location: 'West Entry',
            cameraId: 'cam-2',
            totalIn: 30,
            totalOut: 21,
            netTally: 9,
          },
          {
            location: 'East Entry',
            cameraId: 'cam-1',
            totalIn: 95,
            totalOut: 69,
            netTally: 26,
          },
        ],
      },
      perimeters: [
        {
          zone: 'Zone B',
          cameraId: 'cam-4',
          avgOccupancy: 4.2,
          maxOccupancy: 10,
        },
        {
          zone: 'Zone A',
          cameraId: 'cam-3',
          avgOccupancy: 5.5,
          maxOccupancy: 12,
        },
      ],
      hourlyFootfall: [
        { hour: '11:00', count: 95 },
        { hour: '12:00', count: 30 },
      ],
      occupancyCurve: [
        { hour: '11:00', count: 87 },
        { hour: '12:00', count: 81 },
      ],
      anomalies: [
        { message: 'Second anomaly', time: '11:40', severity: 'high' },
        { message: 'First anomaly', time: '11:10', severity: 'critical' },
      ],
      hotColdZones: {
        hot: [
          { name: 'Zone Z', flow: 320, insight: 'Busy.' },
          { name: 'Zone A', flow: 320, insight: 'Also busy.' },
        ],
        cold: [
          { name: 'Zone C', flow: 20, insight: 'Quiet.' },
          { name: 'Zone B', flow: 20, insight: 'Also quiet.' },
        ],
      },
      conversionFunnel: [
        {
          storeName: 'Store B',
          captureRate: 15.5,
          fromPassage: 'Main Passage',
          storeEntries: 31,
          passageTraffic: 200,
        },
        {
          storeName: 'Store A',
          captureRate: 15.5,
          fromPassage: 'Main Passage',
          storeEntries: 30,
          passageTraffic: 200,
        },
      ],
      leaderboards: {
        byVolume: [
          { name: 'Zone B', entries: 50 },
          { name: 'Zone A', entries: 50 },
        ],
        byDensity: [
          { name: 'Zone B', count: 12 },
          { name: 'Zone A', count: 12 },
        ],
        byDwellTime: [
          { name: 'Zone B', minutes: 9 },
          { name: 'Zone A', minutes: 9 },
        ],
      },
      offlineCameras: [
        { cameraId: 'cam-2', location: 'West Entry', lastHeartbeat: '2026-04-17 11:55:00' },
        { cameraId: 'cam-1', location: 'East Entry', lastHeartbeat: '2026-04-17 11:50:00' },
      ],
      systemUptimePct: 98.5,
      avgCaptureRate: 15.5,
      topConversionStore: {
        name: 'Store A',
        rate: 15.5,
        passage: 'Main Passage',
      },
    },
    dataQuality: {
      label: 'Complete',
      description: 'Core report sections were populated for this reporting window.',
      coveragePct: 92,
      tone: 'good',
    },
    topRisks: [
      { title: 'Priority anomaly', detail: 'Investigate the critical alert recorded at 11:10.' },
      { title: 'Offline cameras', detail: 'Two cameras were offline during the window.' },
    ],
    recommendedActions: [
      { action: 'Review the anomaly', owner: 'Security', priority: 'High' },
      { action: 'Restore the offline cameras', owner: 'Infrastructure', priority: 'High' },
      { action: 'Confirm uptime trend', owner: 'Operations', priority: 'Medium' },
    ],
  } as unknown as ReportPdfData;
}

function createBrowserMock() {
  const context = { route: jest.fn().mockResolvedValue(undefined) };
  const page = {
    context: () => context,
    setContent: jest.fn().mockResolvedValue(undefined),
    emulateMedia: jest.fn().mockResolvedValue(undefined),
    pdf: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4\nmock pdf')),
  };
  const browser = {
    newPage: jest.fn().mockResolvedValue(page),
    close: jest.fn().mockResolvedValue(undefined),
  };
  return { browser, page };
}

describe('report-pdf helpers', () => {
  it('stabilizes report data ordering without changing the original object', () => {
    const original = createReportData();
    const stabilized = stabilizeReportPdfData(original);

    expect(stabilized).not.toBe(original);
    expect(original.floorPerformance[0].floor).toBe('Floor B');
    expect(stabilized.floorPerformance.map((entry) => entry.floor)).toEqual(['Floor A', 'Floor B']);
    expect(stabilized.alerts.byCategory).toEqual([
      { category: 'operational', count: 2 },
      { category: 'suspicious', count: 1 },
    ]);
    expect(stabilized.analytics.hotColdZones?.hot.map((entry) => entry.name)).toEqual([
      'Zone A',
      'Zone Z',
    ]);
    expect(stabilized.analytics.hotColdZones?.cold.map((entry) => entry.name)).toEqual([
      'Zone B',
      'Zone C',
    ]);
    expect(stabilized.analytics.conversionFunnel?.map((entry) => entry.storeName)).toEqual([
      'Store A',
      'Store B',
    ]);
  });

  it('formats filenames and fallback values consistently', () => {
    expect(getReportPdfFilename('RPT-123')).toBe('Veyviz_Report_RPT-123.pdf');
    expect(formatReportNumber(undefined)).toBe('-');
    expect(formatReportPercent(undefined)).toBe('-');
    expect(formatReportDate(undefined)).toBe('-');
  });
});

describe('report-html-renderer', () => {
  it('renders an evidence appendix when source-backed claims are present', () => {
    const data = stabilizeReportPdfData({
      ...createReportData(),
      evidence: {
        schemaVersion: 'veyviz.reportEvidence.v1',
        sources: [
          {
            id: 'E-001',
            label: 'Camera health snapshot',
            kind: 'aggregate',
            generatedAt: '2026-04-17T12:00:00.000Z',
            tenantId: 'tenant-1',
            site: 'site-a',
            fields: ['cameraId', 'status', 'updatedAt'],
            recordCount: 4,
          },
        ],
        claims: [
          {
            id: 'C-001',
            text: '1 of 4 cameras were offline at report end.',
            type: 'metric',
            evidenceIds: ['E-001'],
            status: 'supported',
          },
        ],
        coverage: { supported: 1, partial: 0, unavailable: 0 },
        warnings: [],
      },
    } as unknown as ReportPdfData);

    const html = renderEnterpriseReportHtml({ data, charts: {} });

    expect(html).toContain('Evidence Appendix');
    expect(html).toContain('Camera health snapshot');
    expect(html).toContain('1 of 4 cameras were offline at report end.');
    expect(html).toContain('E-001');
  });

  it('renders the enterprise HTML template without unsupported legacy occupancy charts', () => {
    const data = stabilizeReportPdfData(createReportData());
    const html = renderEnterpriseReportHtml({
      data,
      charts: {
        hourlyFootfall: 'data:image/png;base64,hourly',
        occupancyCurve: 'data:image/png;base64,occupancy',
      },
    });

    expect(html).toContain('Operations, Security &amp; Infrastructure Report');
    expect(html).toContain('Report Confidence: Complete');
    expect(html).not.toContain('data:image/png;base64,hourly');
    expect(html).not.toContain('data:image/png;base64,occupancy');
    expect(html.match(/<section class="page">/g)).toHaveLength(2);
    expect(html).not.toContain('~45 min (est)');
  });

  it('formats the saved ISO window in its frozen timezone instead of the stored display string', () => {
    const data = createReportData();
    data.meta.dateFrom = '2026-10-02T10:11:00.000Z';
    data.meta.dateTo = '2026-10-02T11:11:00.000Z';
    data.meta.window = 'wrong host window 15:41 - 16:41';
    data.meta.runContext = { timezone: 'UTC' };
    const before = structuredClone(data);
    const html = renderEnterpriseReportHtml({ data });
    expect(html).toContain('10/02/2026, 10:11:00 – 10/02/2026, 11:11:00 (UTC)');
    expect(html).not.toContain('wrong host window');
    expect(html).not.toContain('15:41');
    expect(data).toEqual(before);
    const i18n = createReportI18n('en');
    expect(i18n.formatTimeRange(data.meta.dateFrom, data.meta.dateTo, 'UTC')).toBe('10:11 - 11:11');
    expect(i18n.formatTimeRange(data.meta.dateFrom, data.meta.dateTo, 'Asia/Kolkata')).toBe(
      '15:41 - 16:41',
    );
    expect(i18n.formatDateTime(data.meta.dateFrom, 'UTC')).toContain('10:11');
    expect(i18n.formatDate('2026-10-02T23:11:00.000Z', 'UTC')).toBe('10/02/2026');
    expect(i18n.formatDate('2026-10-02T23:11:00.000Z', 'Asia/Kolkata')).toBe('10/03/2026');
  });

  it('localizes enterprise structural labels while retaining saved owner statements and identifiers', () => {
    const data = Object.assign(createReportData(), {
      sourceAvailability: { scope: 'available', incidents: 'partial', forecast: 'unavailable' },
    });
    const before = structuredClone(data);
    const html = renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } });
    for (const label of [
      'فترة التقرير',
      'الملخص التنفيذي',
      'لقطة جودة البيانات',
      'تغطية التقرير',
      'المنهجية والملاحظات',
      'دلالات المقاييس',
      'قواعد العرض',
      'البنية التحتية',
      'حالة الدليل',
    ]) {
      expect(html).toContain(label);
    }
    for (const label of [
      'Reporting Window',
      'Executive Summary',
      'Data Quality Snapshot',
      'Report coverage',
      'Metric Semantics',
      'Rendering Rules',
      'Evidence status',
    ]) {
      expect(html).not.toContain(label);
    }
    expect(html).toContain(data.summary.text);
    expect(html).toContain(data.meta.reportId);
    expect(data).toEqual(before);
  });

  it('reports the frozen physical camera inventory rather than incident-scope aliases', () => {
    const base = createReportData();
    const scope = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraIds: ['registry-1', 'local-1'],
      from: Date.parse(base.meta.dateFrom!),
      to: Date.parse(base.meta.generatedAt),
    };
    const data = Object.assign(base, {
      incidentFacts: {
        reportSnapshot: {
          timezone: 'UTC',
          completeness: 'complete',
          scope,
          buckets: { hourly: 'unavailable', daily: 'unavailable' },
          journalCursor: { fromRevision: 0, throughRevision: 1, baselineComplete: true },
        },
      },
      siteFacts: {
        scope,
        capturedAt: base.meta.generatedAt,
        sources: {
          systemHealth: {
            status: 'partial',
            reason: 'Owner health caveat retained.',
            timeBasis: 'snapshot',
            metrics: {
              configuredCameras: 1,
              onlineCameras: 1,
              degradedCameras: 0,
              confirmedOfflineCameras: 0,
              unreportedCameras: 0,
            },
          },
        },
      },
    });
    const before = structuredClone(data);
    const html = renderEnterpriseReportHtml({ data });
    expect(html).toContain('<td dir="auto">Cameras</td><td dir="auto">1</td>');
    expect(html).not.toContain('<td dir="auto">Cameras</td><td dir="auto">2</td>');
    expect(html).toContain('camera inventory: 1');
    expect(html).not.toContain('2 registered cameras');
    expect(html).toContain('Owner health caveat retained.');
    expect(data).toEqual(before);
    delete (data as { siteFacts?: unknown }).siteFacts;
    expect(renderEnterpriseReportHtml({ data })).toContain(
      '<td dir="auto">Cameras</td><td dir="auto">unavailable</td>',
    );
  });

  it('isolates only the Arabic camera ratio from inherited RTL direction', () => {
    const base = createReportData();
    const scope = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraIds: ['camera-1'],
      from: Date.parse(base.meta.dateFrom!),
      to: Date.parse(base.meta.generatedAt),
    };
    const data = Object.assign(base, {
      siteFacts: {
        scope,
        capturedAt: base.meta.generatedAt,
        sources: {
          systemHealth: {
            status: 'partial',
            reason: 'Snapshot available.',
            timeBasis: 'snapshot',
            metrics: {
              configuredCameras: 1,
              onlineCameras: 0,
              degradedCameras: 0,
              confirmedOfflineCameras: 1,
              unreportedCameras: 0,
            },
          },
        },
      },
    });
    const html = renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } });
    const i18n = createReportI18n('ar');

    const bidiOverride = (online: number, configured: number) =>
      `<bdi dir="ltr" style="unicode-bidi:isolate-override">${i18n.formatCount(online, '-')} / ${i18n.formatCount(configured, '-')}</bdi>`;
    expect(html.split(bidiOverride(0, 1))).toHaveLength(3);
    expect(html.match(/<bdi dir="ltr" style="unicode-bidi:isolate-override">/g)).toHaveLength(2);

    data.siteFacts.sources.systemHealth.metrics = {
      configuredCameras: 12,
      onlineCameras: 10,
      degradedCameras: 0,
      confirmedOfflineCameras: 2,
      unreportedCameras: 0,
    };
    expect(renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } })).toContain(
      bidiOverride(10, 12),
    );
  });

  it('keeps cover identity legible and print groups intact while permitting long table pagination', () => {
    const html = renderEnterpriseReportHtml({
      data: Object.assign(createReportData(), {
        sourceAvailability: { scope: 'available' },
      }),
    });
    expect(html).toContain('.hero .meta-value.mono{color:#fff}');
    expect(html).toContain('@media screen and (max-width:1080px)');
    expect(html).toContain('.panel:has(table){break-inside:auto}');
    expect(html).toContain('.panel.report-coverage{break-inside:avoid;page-break-inside:avoid}');
    expect(html).toContain('<div class="panel report-coverage"><h3>Report coverage</h3>');
    expect(html).toContain('.section-heading,.section-header,h2,h3,h4{break-after:avoid');
    expect(html).toContain(
      '.footer{break-before:avoid;page-break-before:avoid;break-inside:avoid}',
    );
    expect(html).toContain('thead{display:table-header-group}');
  });

  it('omits the traffic page when the window is effectively zero-only', () => {
    const data = stabilizeReportPdfData({
      ...createReportData(),
      analytics: {
        ...createReportData().analytics,
        footfall: {
          ...createReportData().analytics.footfall,
          totalIn: 0,
          totalOut: 0,
          netTally: 0,
        },
        hourlyFootfall: [
          { hour: '11:00', count: 0 },
          { hour: '12:00', count: 0 },
        ],
        occupancyCurve: [
          { hour: '11:00', count: 0 },
          { hour: '12:00', count: 0 },
        ],
        perimeters: [],
      },
      floorPerformance: [],
      zonePerformanceRows: [],
    });
    const html = renderEnterpriseReportHtml({
      data,
      charts: {},
    });

    expect(html).not.toContain('Traffic & Occupancy');
    expect(html).toContain('Alerts, Anomalies &amp; Infrastructure');
    expect(html).not.toContain('data:image/png;base64,');
  });

  it('skips all-zero charts so sparse windows stay visually quiet', async () => {
    const data = stabilizeReportPdfData({
      ...createReportData(),
      analytics: {
        ...createReportData().analytics,
        hourlyFootfall: [
          { hour: '11:00', count: 0 },
          { hour: '12:00', count: 0 },
        ],
        occupancyCurve: [
          { hour: '11:00', count: 0 },
          { hour: '12:00', count: 0 },
        ],
      },
    });
    const { browser, page } = createBrowserMock();
    const launchMock = jest.mocked(chromium.launch);
    launchMock.mockResolvedValue(browser as never);

    await renderReportPdf({ data });

    expect(page.setContent).toHaveBeenCalledTimes(1);
    expect(String(page.setContent.mock.calls[0][0])).not.toContain('data:image/svg+xml;base64,');
    expect(browser.close).toHaveBeenCalledTimes(1);
  });
});

describe('renderReportPdf', () => {
  it('exposes the canonical section manifest in the expected order', () => {
    const data = stabilizeReportPdfData(createReportData());

    expect(getReportPdfSectionManifest(data)).toEqual([
      {
        key: 'executive-summary',
        title: 'Executive Summary',
        fields: [
          'meta.reportId',
          'meta.siteName',
          'meta.siteLocation',
          'meta.generatedAt',
          'summary.status',
          'summary.text',
          'dataQuality',
          'topRisks',
          'recommendedActions',
        ],
      },
      {
        key: 'verified-people-counts',
        title: 'Verified People Counts',
        fields: ['operatorFacts', 'kpis.mallPeopleEstimate', 'kpis.totalEntries'],
      },
      {
        key: 'alerts-infrastructure',
        title: 'Alerts / Infrastructure',
        fields: [
          'alerts.total',
          'alerts.byCategory',
          'alerts.byType',
          'alerts.byZone',
          'analytics.anomalies',
          'analytics.offlineCameras',
          'analytics.systemUptimePct',
        ],
      },
      {
        key: 'methodology-caveats',
        title: 'Methodology / Caveats',
        fields: [
          'meta.window',
          'meta.dateFrom',
          'meta.dateTo',
          'meta.generatedAt',
          'meta.classification',
          'meta.locale',
          'meta.direction',
          'meta.runContext',
          'dataQuality',
          'visibility',
          'charts',
        ],
      },
    ]);
  });

  it('uses the same people-count definitions in the reduced-fidelity PDF', () => {
    expect(REDUCED_FIDELITY_PEOPLE_COUNT_METHODOLOGY).toContain(
      'People here now = latest valid direct reading for one named area.',
    );
    expect(REDUCED_FIDELITY_PEOPLE_COUNT_METHODOLOGY).toContain(
      'Mall people estimate = opening balance + reporting-day entries - reporting-day exits.',
    );
    expect(REDUCED_FIDELITY_PEOPLE_COUNT_METHODOLOGY.join(' ')).toContain(
      'Pre-cutover crossing history is sampled, can undercount, and is not auditable',
    );
    expect(REDUCED_FIDELITY_PEOPLE_COUNT_METHODOLOGY.join(' ')).not.toContain('Current Occupancy');
  });

  it('renders PDF through Playwright setContent and page.pdf', async () => {
    const data = stabilizeReportPdfData(createReportData());
    const { browser, page } = createBrowserMock();
    const launchMock = jest.mocked(chromium.launch);
    launchMock.mockResolvedValue(browser as never);

    const result = await renderReportPdf({ data });

    expect(launchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        headless: true,
        chromiumSandbox: true,
        args: ['--disable-dev-shm-usage'],
        env: expect.objectContaining({ HOME: '/tmp' }),
      }),
    );
    expect(Object.keys(launchMock.mock.calls[0][0]?.env ?? {}).sort()).toEqual(
      ['HOME', 'PATH', 'SystemRoot', 'TEMP', 'TMP', 'LANG']
        .filter((name) => name === 'HOME' || process.env[name] !== undefined)
        .sort(),
    );
    expect(page.setContent).toHaveBeenCalledTimes(1);
    expect(String(page.setContent.mock.calls[0][0])).toContain('<div class="report">');
    expect(String(page.setContent.mock.calls[0][0])).not.toContain('data:image/svg+xml;base64,');
    expect(page.emulateMedia).toHaveBeenCalledWith({ media: 'print' });
    expect(page.pdf).toHaveBeenCalledWith({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      tagged: true,
      outline: true,
    });
    expect(result.filename).toBe('Veyviz_Report_RPT-demo-20260417T120000-000.pdf');
    expect(result.pdfBuffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it('prints unavailable instead of a daily total from a different report window', async () => {
    const source = createReportData();
    const data = stabilizeReportPdfData({
      ...source,
      kpis: {
        ...source.kpis,
        totalOccupancy: undefined,
        totalEntries: undefined,
        mallPeopleEstimate: undefined,
      },
      operatorFacts: {
        status: 'unavailable',
        reason: 'analytics_owner_facts_report_window_mismatch',
        areas: [],
        boundaries: [],
      },
    } as unknown as ReportPdfData);
    const { browser, page } = createBrowserMock();
    jest.mocked(chromium.launch).mockResolvedValue(browser as never);

    await renderReportPdf({ data });

    const html = String(page.setContent.mock.calls[0][0]);
    expect(html).toContain('Verified people-count data is unavailable');
    expect(html).not.toContain('Entries 1,245');
    expect(html).not.toContain('>230<');
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it('uses the reduced-fidelity PDFKit document only when REPORT_RENDERER=pdfkit, and says so', async () => {
    await withRenderer('pdfkit', async () => {
      const data = stabilizeReportPdfData(createReportData());
      const { browser, page } = createBrowserMock();
      const launchMock = jest.mocked(chromium.launch);
      const onWarn = jest.fn();

      const result = await renderReportPdf({ data, onWarn });

      expect(launchMock).not.toHaveBeenCalled();
      expect(page.setContent).not.toHaveBeenCalled();
      expect(browser.close).not.toHaveBeenCalled();
      expect(onWarn).toHaveBeenCalledWith(expect.stringContaining('reduced-fidelity'));
      expect(result.filename).toBe('Veyviz_Report_RPT-demo-20260417T120000-000.pdf');
      expect(result.pdfBuffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    });
  });

  it('fails the report instead of silently downgrading when Chromium cannot launch', async () => {
    const data = stabilizeReportPdfData(createReportData());
    const launchMock = jest.mocked(chromium.launch);
    launchMock.mockRejectedValue(new Error('chromium unavailable'));

    await expect(renderReportPdf({ data })).rejects.toThrow(/chromium unavailable/);
    await expect(renderReportPdf({ data })).rejects.toThrow(
      /REPORT_RENDERER=playwright but Chromium could not be launched/,
    );
  });
});

describe('assertReportRendererAvailable', () => {
  const logger = { log: jest.fn(), warn: jest.fn() };

  beforeEach(() => {
    logger.log.mockClear();
    logger.warn.mockClear();
  });

  it('passes and reports readiness when Chromium can render a PDF', async () => {
    const { browser, page } = createBrowserMock();
    jest.mocked(chromium.launch).mockResolvedValue(browser as never);

    await expect(assertReportRendererAvailable(logger)).resolves.toBe('html_playwright');

    expect(page.pdf).toHaveBeenCalled();
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('Report renderer ready'));
  });

  it('throws with an actionable hint when the image has no usable Chromium', async () => {
    jest.mocked(chromium.launch).mockRejectedValue(new Error('spawn ENOENT'));

    await expect(assertReportRendererAvailable(logger)).rejects.toThrow(
      /cannot launch Chromium.*spawn ENOENT/s,
    );
    await expect(assertReportRendererAvailable(logger)).rejects.toThrow(/apk add chromium/);
  });

  it('warns rather than throws when pdfkit is the deliberate configured choice', async () => {
    await withRenderer('pdfkit', async () => {
      await expect(assertReportRendererAvailable(logger)).resolves.toBe('pdfkit');

      expect(jest.mocked(chromium.launch)).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('reduced-fidelity'));
    });
  });
});

async function withRenderer(value: string, run: () => Promise<void>) {
  const previous = process.env.REPORT_RENDERER;
  process.env.REPORT_RENDERER = value;
  try {
    await run();
  } finally {
    if (previous === undefined) {
      delete process.env.REPORT_RENDERER;
    } else {
      process.env.REPORT_RENDERER = previous;
    }
  }
}
