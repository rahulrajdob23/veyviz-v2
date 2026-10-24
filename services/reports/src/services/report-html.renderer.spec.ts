import type { ReportPdfData } from './report-pdf';
import { renderEnterpriseReportHtml } from './report-html.renderer';
import type { ReportOperatorFacts } from './report-metrics';
import { buildReportEvidence } from './report-evidence';

it.each(['en', 'ar'] as const)('explains single-site people-count support in %s without false missing data', locale => {
  const data = createReportFixture();
  data.meta.locale = locale;
  data.operatorFacts = { status: 'unavailable', reason: 'aggregate_operator_facts_not_supported', areas: [], boundaries: [] };
  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain(locale === 'ar' ? 'لكل موقع على حدة' : 'one site at a time');
  expect(html).not.toContain('aggregate_operator_facts_not_supported');
  expect(html).not.toContain('The report does not show zero in place of missing data.');
});

it.each(['en'])('uses frozen exact labels and replay markers in enterprise HTML/PDF input in %s', locale => {
  const data = createReportFixture();
  data.meta.locale = locale as 'en' | 'ar';
  data.meta.runContext = undefined;
  data.meta.testReplay = true;
  data.alerts.byType = [{type: 'ai_rule_restricted_presence', label: 'North_gate_V2', count: 2, testReplay: true}, {type: 'internal_custom_key', count: 1}];
  data.analytics.offlineCameras = [{cameraId: 'private_camera_key', location: '', lastHeartbeat: '2026-04-17 08:30:00'}];
  const html = renderEnterpriseReportHtml({data});
  expect(html).toContain('TEST REPLAY — North_gate_V2');
  expect(html).toContain('<title>TEST REPLAY');
  expect(html).toContain(locale === 'ar' ? 'نوع التنبيه غير متاح' : 'Alert type unavailable');
  expect(html).toContain(locale === 'ar' ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable');
  expect(html).not.toContain('private_camera_key');
  expect(html).not.toContain('internal_custom_key');
  expect(html).not.toContain('ai_rule_restricted_presence');
});

it('labels grouped incident buckets separately from detections and exposes unavailable coverage', () => {
  const data = Object.assign(createReportFixture(), {
    incidentFacts: {
      hourly: [{ from: 0, to: 3600000, incidentCount: 2, detectionCount: 9 }],
      reportSnapshot: {
        schemaVersion: 'reports.incident-summary.v1',
        source: 'alerts.incidents.journal.page.v1',
        scope: {
          tenantId: 'tenant-a',
          siteId: 'site-a',
          cameraIds: ['camera-a'],
          from: 0,
          to: 3600000,
        },
        metric: 'grouped_incidents',
        timeBasis: 'detection_event_time',
        timezone: 'UTC',
        dimensions: [],
        buckets: { hourly: 'available', daily: 'unavailable' },
        capturedAt: '1970-01-01T01:00:00.000Z',
        journalCursor: { fromRevision: 0, throughRevision: 12, baselineComplete: false },
        completeness: 'partial',
      },
    },
    sourceAvailability: { lpr: 'unavailable' },
  });
  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain('Hourly incidents and detections (UTC)');
  expect(html).toContain('bucket totals may exceed the distinct window total');
  expect(html).toContain('Alerts journal snapshot');
  expect(html).toContain('01/01/1970, 01:00 GMT+00:00');
  expect(html).toContain('Hourly buckets');
  expect(html).toContain('Daily buckets');
  expect(html).toContain('Frozen revisions');
  expect(html).toContain('0 through 12');
  expect(html).toContain('Legacy alert coverage');
  expect(html).toContain('incomplete');
  expect(html).toContain('Projection freshness');
  expect(html).toContain('Checked at');
  expect(html).toContain('Owner revision');
  expect(html).toContain('Recovery reason');
  expect(html).toContain('Local bucket start (UTC offset)');
  expect(html).toContain('Projection freshness');
  expect(html).toContain('unavailable');
  expect(html).toContain('Report coverage');
  expect(html).toContain('Unavailable');
});

it('renders elapsed-hour starts and projection freshness in the frozen timezone with an offset', () => {
  const data = Object.assign(createReportFixture(), {
    incidentFacts: {
      hourly: [
        {
          from: Date.parse('2026-04-04T14:00:00.000Z'),
          to: Date.parse('2026-04-04T15:00:00.000Z'),
          incidentCount: 1,
          detectionCount: 2,
        },
        {
          from: Date.parse('2026-04-04T15:00:00.000Z'),
          to: Date.parse('2026-04-04T16:00:00.000Z'),
          incidentCount: 1,
          detectionCount: 1,
        },
      ],
      reportSnapshot: {
        schemaVersion: 'reports.incident-summary.v2',
        source: 'alerts.incidents.changes.page.v2',
        scope: {
          tenantId: 'tenant-a',
          siteId: 'site-a',
          cameraIds: ['camera-a'],
          from: Date.parse('2026-04-04T14:00:00.000Z'),
          to: Date.parse('2026-04-04T16:00:00.000Z'),
        },
        metric: 'grouped_incidents',
        timeBasis: 'detection_event_time',
        timezone: 'Australia/Lord_Howe',
        dimensions: [],
        buckets: { hourly: 'available', daily: 'unavailable' },
        capturedAt: '2026-04-04T16:00:00.000Z',
        journalCursor: { fromRevision: 0, throughRevision: 12, baselineComplete: true },
        completeness: 'complete',
        freshness: {
          status: 'recomputed',
          checkedAt: '2026-04-04T16:00:00.000Z',
          ownerRevision: 12,
          recoveryReason: 'bucket_projection_mismatch',
        },
      },
    },
  });

  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain('Hourly incidents and detections (Australia/Lord_Howe)');
  expect(html).toContain('01:00 GMT+11:00');
  expect(html).toContain('01:30 GMT+10:30');
  expect(html).toContain('Projection freshness');
  expect(html).toContain('recomputed');
  expect(html).toContain('Owner revision');
  expect(html).toContain('Recovery reason');
  expect(html).toContain('bucket projection mismatch');

  const arabic = renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } });
  expect(arabic).toContain('المنطقة الزمنية للتقرير');
  expect(arabic).toContain('بداية الكتلة بالتوقيت المحلي');
  expect(arabic).toContain('حالة تحديث الإسقاط');
  expect(arabic).toContain('عدم تطابق إسقاط الكتل');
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
          source: 'watchlist.report_summary',
          metrics: {
            confirmedMatchAlerts: 2,
            belowThresholdMatchAlerts: 3,
            unknownDecisionMatchAlerts: 1,
          },
          reason: 'Counts cover retained owner records only.',
          timeBasis: 'Distinct Watchlist records in [from, to).',
        },
        notifications: {
          status: 'partial',
          source: 'notification-deliveries.summary',
          metrics: { email_submitted: 1, whatsapp_delivered: 1, test_only: 0 },
          reason: 'Alert deliveries only; report email jobs are separate.',
          timeBasis: 'Alert source events in [from, to).',
        },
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
          reason: 'Missing state is unreported, not offline; historical uptime is unavailable.',
          timeBasis: 'Current camera status snapshot captured at 2026-03-25T12:00:00.000Z.',
        },
      },
    },
  });
  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain('Site-wide source facts');
  expect(html).toContain('Site Mall &lt;North&gt;; camera inventory: 4.');
  expect(html).toContain('Partial');
  expect(html).toContain('Confirmed Watchlist matches');
  expect(html).toContain('Watchlist matches below the threshold');
  expect(html).toContain('Watchlist matches with unknown decisions');
  expect(html).toContain('Email — Provider-accepted deliveries; receipt not confirmed');
  expect(html).toContain('Alert deliveries only');
  expect(html).toContain('Cameras without a status report');
  expect(html).toMatch(/<bdi dir="ltr"[^>]*>1 \/ 4<\/bdi>/);
  expect(html).toContain('Partial snapshot: 1 degraded, 1 confirmed offline, 1 unreported.');
  expect(html).toContain('12:00:00.000 GMT+00:00 (UTC)');
  expect(html).not.toContain('[from, to)');
  expect(html).toContain('historical uptime is unavailable');
  expect(html).not.toContain('<site-a>');
  expect(html).toMatch(/<thead><tr class="source-context"><th colspan="2" dir="auto">Retained Watchlist matches — Partial<\/th><\/tr>/);
  expect(html).toContain('Confirmed Watchlist matches');
  const arabic = renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } });
  expect(arabic).toMatch(/<thead><tr class="source-context"><th colspan="2" dir="auto">مطابقات قائمة المراقبة المحتفظ بها — جزئي<\/th><\/tr>/);
});

it('separates the report heading from the complete escaped site identity for English and Arabic', () => {
  const data = createReportFixture();
  data.meta.siteName = 'Controlled <site> & company ' + 'long-name-'.repeat(16);
  const identity = 'Controlled &lt;site&gt; &amp; company ' + 'long-name-'.repeat(16);
  for (const locale of ['en', 'ar'] as const) {
    const html = renderEnterpriseReportHtml({ data, localeInput: { locale } });
    expect(html).toContain(`<p class="site-identity" dir="auto">${identity}</p>`);
    expect(html).not.toMatch(/<h1[^>]*>Controlled/);
    expect(html).toContain('RPT-demo-20260417T120000-000');
    expect(html).toContain('Operations Team');
    expect(html).toContain('counter(page) " / " counter(pages)');
    expect(html).toContain('.source-notes p{break-inside:avoid;page-break-inside:avoid;widows:3;orphans:3}');
    expect(html).not.toContain('<site>');
  }
});

it('groups unavailable sources and states a shared limitation once without inventing totals', () => {
  const data = Object.assign(createReportFixture(), {
    siteFacts: {
      scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: [], from: 0, to: 3600000 },
      capturedAt: '1970-01-01T01:00:00.000Z',
      sources: {
        lpr: { status: 'unavailable', source: 'lpr.report_summary', reason: 'Owner data could not be read.' },
        watchlist: { status: 'unavailable', source: 'watchlist.report_summary', reason: 'Owner data could not be read.' },
      },
    },
  });
  const html = renderEnterpriseReportHtml({ data });
  expect(html.split('Owner data could not be read.')).toHaveLength(2);
  expect(html).toContain('Source scope and limitations');
  expect(html).toContain('Unavailable:');
  expect(html).not.toMatch(/<h3>[^<]+ — Unavailable<\/h3>/);
  expect(html).toContain('camera inventory: Unavailable');
});

it('English source presentation uses the frozen configured site and explicit source basis copy without changing stored facts', () => {
  const data = Object.assign(createReportFixture(), {
    siteFacts: {
      scope: { tenantId: 'tenant-a', siteId: 'workflow-owner-20261002-fde507d6-site', cameraIds: ['camera-a'], from: 0, to: 3600000 },
      capturedAt: '1970-01-01T01:00:00.000Z',
      sources: {
        watchlistProfiles: { status: 'available' as const, source: 'watchlist.report_summary',
          capturedAt: '1970-01-01T01:00:00.000Z', basis: 'current_tenant_profile_inventory',
          reason: 'current_tenant_profile_inventory', metrics: { profileInventory: 2 },
          timeBasis: 'Current tenant-wide profile inventory at capture time; no selected-site attribution.' },
        lprPolicies: { status: 'available' as const, source: 'lpr.report_summary',
          capturedAt: '1970-01-01T01:00:00.000Z', basis: 'current_tenant_policy_inventory',
          reason: 'current_tenant_policy_inventory', metrics: { policyInventory: 1 },
          timeBasis: 'Current tenant-wide policy inventory at capture time; no selected-site attribution.' },
        lprActors: { status: 'partial' as const, source: 'lpr.report_summary',
          reason: 'Controlled operator observations.', timeBasis: 'Operator decisions within the reporting window.',
          metrics: { distinctActors: 2, unknownActorEvents: 1 } },
        recordings: { status: 'available' as const, source: 'recordings.report_summary',
          reason: 'Controlled indexed recording observations.', timeBasis: 'Indexed coverage within the reporting window.',
          metrics: { indexedCoverageMs: 1250, indexedGapsMs: 0 } },
        notifications: { status: 'partial' as const, source: 'notification-deliveries.summary',
          reason: 'Controlled delivery observations.', timeBasis: 'Delivery jobs within the reporting window.',
          metrics: { submitted: 3, email_submitted: 2, whatsapp_failed: 1 } },
        forensics: { status: 'available' as const, source: 'forensics.report_summary',
          reason: 'Controlled retained search observations.', timeBasis: 'Searches within the reporting window.',
          metrics: { searches_total: 8, person_tasks_completed_without_results: 3, result_count: 0 } },
      },
    },
  });
  data.meta.siteName = '  gate_code-v2 <East> & West  ';
  data.meta.testReplay = true;
  data.evidence = buildReportEvidence(data, { tenantId: 'tenant-a', site: data.siteFacts.scope.siteId, generatedAt: data.meta.generatedAt });
  const frozen = JSON.stringify(data);
  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain('Site   gate_code-v2 &lt;East&gt; &amp; West  ; camera inventory:');
  expect(html).toContain('Current tenant-wide Watchlist profile inventory at capture time');
  expect(html).toContain('Current tenant-wide vehicle policy inventory at capture time');
  expect(html).toContain('no selected-site attribution.');
  expect(html).toContain('AI-generated report summary');
  expect(html).toContain('E-001');
  expect(html).toContain('C-001');
  expect(html).toContain('TEST REPLAY');
  for (const description of ['Verified operators by decision time', 'Distinct verified operators',
    'Decision events with unknown operator identity', 'Indexed recording coverage (camera-seconds)',
    'Indexed recording gaps (camera-seconds)', 'Email — Provider-accepted deliveries; receipt not confirmed',
    'WhatsApp — Failed deliveries', 'Total retained searches', 'Completed person search tasks without results',
    'Results from completed search tasks']) expect(html).toContain(description);
  expect(html).toContain('1.25');
  expect(html).toContain('Partial');
  expect(html).not.toMatch(/distinctActors|unknownActorEvents|indexedCoverageMs|email_submitted|whatsapp_failed|searches_total|person_tasks_completed_without_results|result_count/);
  expect(html).not.toMatch(/workflow-owner-20261002-fde507d6-site|current_tenant_profile_inventory|current_tenant_policy_inventory|Llm Summary/);
  expect(html).not.toContain('<East>');
  expect(JSON.stringify(data)).toBe(frozen);
  expect(renderEnterpriseReportHtml({ data })).toBe(html);
});

it('English source presentation makes an unknown source basis unavailable while preserving authored limitations', () => {
  const data = Object.assign(createReportFixture(), {
    siteFacts: {
      scope: { tenantId: 'tenant-a', siteId: 'private-site-reference', cameraIds: [], from: 0, to: 3600000 },
      capturedAt: '1970-01-01T01:00:00.000Z', sources: {
        watchlistProfiles: { status: 'partial' as const, source: 'watchlist.report_summary', capturedAt: '1970-01-01T01:00:00.000Z',
          basis: 'future_internal_basis_code', reason: 'future_internal_basis_code', timeBasis: 'Authored <scope> note: retain_code-like_names.' },
        'future_source_code<script>': { status: 'future_status_code<script>', source: 'future.owner',
          metrics: { 'future_metric_code<script>': 7 }, reason: 'Authored reason <keep> & retain_code-like_names.' },
      },
    },
    sourceAvailability: { 'future_coverage_source<script>': 'future_coverage_status<script>', analytics: 'partial' },
  });
  data.meta.siteName = '';
  const frozen = JSON.stringify(data);
  const html = renderEnterpriseReportHtml({ data });
  expect(html).toContain('Site Site name unavailable; camera inventory:');
  expect(html).toContain('Source basis details unavailable');
  expect(html).toContain('Authored &lt;scope&gt; note: retain_code-like_names.');
  expect(html).toContain('Authored reason &lt;keep&gt; &amp; retain_code-like_names.');
  expect(html).toContain('Source name unavailable');
  expect(html).toContain('Metric description unavailable');
  expect(html).toContain('Status unavailable');
  expect(html).toContain('Analytics');
  expect(html).toContain('Partial');
  expect(html).not.toMatch(/private-site-reference|future_internal_basis_code|future_source|future_status|future_metric|future_coverage|Future Source|Future Status|Future Metric|Future Coverage|<script>|<keep>/);
  expect(JSON.stringify(data)).toBe(frozen);
  expect(renderEnterpriseReportHtml({ data })).toBe(html);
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

it('uses neutral site people labels and preserves the estimate arithmetic in both locales', () => {
  const data = withOperatorFacts(createReportFixture());
  data.meta.siteName = 'Gated Community';
  const en = renderEnterpriseReportHtml({ data });
  const ar = renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } });
  expect(en).toContain('Estimated people on site');
  expect(en).toContain('opening balance + reporting-day entries - reporting-day exits');
  expect(en).not.toContain('Mall people estimate');
  expect(ar).toContain('تقدير الأشخاص في الموقع');
  expect(ar).toContain('الرصيد الافتتاحي + دخول يوم التقارير − خروج يوم التقارير');
  expect(ar).not.toContain('تقدير الأشخاص في المركز');
});

it.each([0, 1, 3])('localizes supported claim count %i without treating one as plural', supported => {
  const data = createReportFixture();
  data.evidence = buildReportEvidence(data, { tenantId: 'tenant-a', site: 'site-a', generatedAt: data.meta.generatedAt });
  data.evidence.coverage.supported = supported;
  const en = renderEnterpriseReportHtml({ data });
  const ar = renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } });
  expect(en).toContain(supported === 0 ? 'No supported claims' : `${supported} supported claim${supported === 1 ? '' : 's'}`);
  expect(ar).toContain(supported === 0 ? 'لا توجد ادعاءات مدعومة' : supported === 1 ? 'ادعاء واحد مدعوم' : '٣ ادعاءات مدعومة');
  if (supported === 1) expect(en).not.toContain('1 supported claims');
});

it('renders exact frozen boundaries and one empty-retention limitation while preserving distinct caveats', () => {
  const data = Object.assign(createReportFixture(), {
    siteFacts: {
      scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], from: 123, to: 3600456 },
      capturedAt: '1970-01-01T01:00:00.789Z',
      sources: { forensics: {
        status: 'partial', source: 'forensics.report.site-summary', capturedAt: '1970-01-01T01:00:00.789Z',
        basis: 'retained_search_rows', metrics: { searches_total: 0 },
        reason: 'No retained search rows were found in the report window. Pending and failed tasks are separate.',
        timeBasis: 'Searches created in [from,to); owner snapshot capturedAt.',
      }, watchlist: {
        status: 'partial', source: 'watchlist.report_summary',
        reason: 'Counts cover retained owner records only.', timeBasis: 'Distinct records in [from, to).',
      } },
    },
  });
  Object.assign(data.meta, { runContext: { timezone: 'Asia/Kolkata' } });
  const en = renderEnterpriseReportHtml({ data });
  expect(en).toContain('05:30:00.123 GMT+05:30 (Asia/Kolkata) (inclusive)');
  expect(en).toContain('06:30:00.456 GMT+05:30 (Asia/Kolkata) (exclusive)');
  expect(en).toContain('06:30:00.789 GMT+05:30 (Asia/Kolkata)');
  expect(en.split('No retained search rows were found in the report window.')).toHaveLength(2);
  expect(en).toContain('Pending and failed tasks are separate.');
  expect(en).toContain('Counts cover retained owner records only.');
  const ar = renderEnterpriseReportHtml({ data, localeInput: { locale: 'ar' } });
  expect(ar.split('لم يُعثر على سجلات بحث محتفظ بها خلال فترة التقرير.')).toHaveLength(2);
  expect(ar).toContain('(Asia/Kolkata)');
  expect(ar).toContain('(شامل)');
  expect(ar).toContain('(غير شامل)');
  expect(en).toContain('Partial');
  expect(ar).toContain('جزئي');
  for (const html of [en, ar]) {
    expect(html).not.toMatch(/\[from,\s*to\)|capturedAt|no retained rows to no retained rows/);
  }
});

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
    expect(first).toContain('VEYVIZ INTELLIGENCE REPORT');
    expect(first).toContain('Executive Summary');
    expect(first).toContain('Verified people counts');
    expect(first).toContain('Alerts, Anomalies &amp; Infrastructure');
    expect(first).toContain('Methodology &amp; Caveats');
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
    expect(rendered).toContain('Estimated people on site');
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

  it('keeps owner-provenance stale facts distinct from missing facts and valid zero in every shared formatter', () => {
    const report = withOperatorFacts(createReportFixture()) as ReportPdfData & { operatorFacts: ReportOperatorFacts };
    const stale: ReportOperatorFacts['areas'][number]['currentPeople'] = {
      status: 'unavailable', value: null, observedAt: '2026-04-17T12:00:00.000Z', reason: 'direct_reading_stale',
      provenance: {
        responseVersion: 'operator.fact.v1', contractVersion: 2, metric: 'area_people_count', unit: 'people',
        calculation: 'direct_reading', scope: { kind: 'named_area', id: 'food-court', label: 'Food Court' },
        quality: { state: 'stale' }, source: null,
      },
    };
    const missing = { status: 'unavailable' as const, value: null, observedAt: null };
    report.operatorFacts.areas[0].currentPeople = stale;
    report.operatorFacts.areas.push({ id: 'missing-area', label: 'Missing Area', currentPeople: missing });
    const legacy = { ...missing, provenance: { responseVersion: 'legacy' } } as unknown as typeof stale;
    report.operatorFacts.areas.push({ id: 'legacy-area', label: 'Legacy Area', currentPeople: legacy });
    Object.assign(report.operatorFacts.boundaries[0], {
      mallEstimate: stale, latestEntries: stale, latestExits: missing, dayEntries: stale,
      dayExits: report.operatorFacts.areas[1].currentPeople,
    });
    const before = JSON.stringify(report);
    for (const [locale, staleLabel, unavailableLabel] of [['en', 'Stale', 'Unavailable'], ['ar', 'قديم', 'غير متاح']]) {
      const html = renderEnterpriseReportHtml({ data: report, localeInput: { locale } });
      expect(html).toContain(`class="mm-value">${staleLabel}<`);
      expect(html).toContain(`class="mm-value">${unavailableLabel}<`);
      expect(html).toMatch(/class="mm-value">(?:0|٠)</);
      expect(html).toContain(locale === 'en'
        ? 'Latest movement: Stale entries and Unavailable exits.'
        : 'أحدث حركة: دخول قديم وخروج غير متاح.');
      expect(html).toContain(locale === 'en' ? 'Entries Stale · Exits 0' : 'دخول قديم · خروج ٠');
      expect(JSON.stringify(report)).toBe(before);
    }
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
    expect(rendered).toContain('Methodology &amp; Caveats');
  });
});
