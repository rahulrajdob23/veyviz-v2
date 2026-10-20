import { buildReportTemplateData } from './report-template.builder';

type BuildInput = Parameters<typeof buildReportTemplateData>[0];

function createTemplateInput(): BuildInput {
  return {
    meta: {
      reportId: 'RPT-demo-20260417T120000-000',
      siteName: 'Demo Site',
      siteLocation: 'Pune',
      preparedFor: 'Operations',
      generatedAt: '2026-04-17T12:00:00.000Z',
      dateFrom: '2026-04-17T11:00:00.000Z',
      dateTo: '2026-04-17T12:00:00.000Z',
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
      totalOccupancy: 87,
      peakOccupancy: 123,
      peakTime: '11:45',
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
        lowZone: 'Zone 3',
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
      total: 5,
      byCategory: [
        { category: 'suspicious', count: 3 },
        { category: 'operational', count: 2 },
      ],
      byType: [
        { type: 'door-forced', count: 1 },
        { type: 'overcrowd', count: 4 },
      ],
      byZone: [
        { zone: 'Zone B', floor: 'Floor B', count: 1 },
        { zone: 'Zone A', floor: 'Floor A', count: 4 },
      ],
      byFloor: [
        { floor: 'Floor B', count: 1 },
        { floor: 'Floor A', count: 4 },
      ],
      queueBreaches: [
        {
          alertType: 'ai_rule_queue_threshold',
          category: 'operational',
          severity: 'high',
          cameraId: 'cam-queue-1',
          zoneName: 'Queue East',
          occurredAt: '2026-04-17T11:30:00.000Z',
          ruleId: 'rule_queue_1',
          ruleName: 'Checkout Queue',
          intent: 'queue_zone',
          geometryId: 'geom-queue-1',
          calibrationVersion: 12,
          criteriaHash: 'sha256:queue',
          criteriaSummary: 'queueDepth >= 10',
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 12,
        },
      ],
    },
    analytics: {
      footfall: {
        totalIn: 1500,
        totalOut: 1440,
        netTally: 60,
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
          utilizationPct: 82,
          windowFlow: 24,
          sampleCount: 3,
        },
        {
          zone: 'Zone A',
          cameraId: 'cam-3',
          avgOccupancy: 5.5,
          maxOccupancy: 12,
          utilizationPct: 18,
          windowFlow: 18,
          sampleCount: 4,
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
          {
            perimeterId: 'perimeter-b',
            name: 'Zone B',
            flow: 24,
            peakPeriod: '11:40',
            peakBucketStartIso: '2026-04-17T11:00:00.000Z',
            sampleCount: 3,
            basis: 'window_flow',
            insight: 'Busy.',
          },
        ],
        cold: [
          {
            perimeterId: 'perimeter-a',
            name: 'Zone A',
            flow: 18,
            peakPeriod: '11:20',
            peakBucketStartIso: '2026-04-17T11:00:00.000Z',
            sampleCount: 4,
            basis: 'window_flow',
            insight: 'Quiet.',
          },
        ],
      },
      conversionFunnel: [
        {
          storeId: 'store-a',
          storeName: 'Store A',
          captureRate: 15.5,
          fromPassage: 'Main Passage',
          fromPassageId: 'passage-a',
          storeEntries: 30,
          passageTraffic: 200,
          matchBasis: 'camera',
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
        byDwellTime: [],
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
  };
}

describe('report-template.builder', () => {
  it('normalizes report data for the enterprise HTML template', () => {
    const data = buildReportTemplateData(createTemplateInput());

    expect(data.dataQuality).toEqual({
      label: 'Complete',
      description:
        'Core report sections were populated for this reporting window. Pre-cutover crossing history is sampled, can undercount, and is not auditable.',
      coveragePct: 100,
      tone: 'good',
    });
    expect(data.kpis.avgDwellTime).toBeUndefined();
    expect(data.topAlertCategory).toEqual({ name: 'Suspicious', count: 3 });
    expect(data.topEntryLocation).toEqual({ name: 'East Entry', totalIn: 95 });
    expect(data.alertTotals).toEqual({
      operational: 2,
      suspicious: 3,
      unclassified: 0,
    });
    expect(data.alerts.queueBreaches).toEqual([
      expect.objectContaining({
        ruleId: 'rule_queue_1',
        intent: 'queue_zone',
        geometryId: 'geom-queue-1',
        calibrationVersion: 12,
        criteriaHash: 'sha256:queue',
        queueDepth: 12,
      }),
    ]);
    expect(data.cameraHealthBreakdown).toEqual({
      online: 10,
      offline: 2,
    });
    expect(data.trafficInsight).toContain('East Entry');
    expect(data.trafficInsight).toContain('Sampled pre-cutover crossing history');
    expect(data.trafficInsight).toContain('not auditable totals');
    expect(data.occupancyInsight).toBe(
      'Peak recorded area count reached 123, while the average sampled area count was 87.',
    );
    expect(data.occupancyInsight).not.toMatch(/current occupancy|current snapshot/i);
    expect(data.infrastructureNarrative).toContain('2 cameras were offline');
    expect(data.topRisks).toHaveLength(3);
    expect(data.recommendedActions).toEqual([
      {
        action: 'Investigate the priority anomaly',
        owner: 'Security',
        priority: 'High',
      },
      {
        action: 'Review suspicious alerts',
        owner: 'Operations',
        priority: 'High',
      },
      {
        action: 'Restore offline cameras and confirm heartbeats',
        owner: 'Infrastructure',
        priority: 'High',
      },
    ]);
    expect(data.zonePerformanceRows).toEqual([
      expect.objectContaining({
        name: 'Zone B',
        status: 'Hot',
        flow: 24,
        peakPeriod: '11:40',
      }),
      expect.objectContaining({
        name: 'Zone A',
        status: 'Cold',
        flow: 18,
        peakPeriod: '11:20',
      }),
    ]);
    expect(data.zonePerformanceRows.every((row) => /sampled/i.test(row.insight))).toBe(true);
    expect(data.zonePerformanceRows.every((row) => /not auditable/i.test(row.insight))).toBe(true);
    expect(data.analytics.footfall.entries[0]).toMatchObject({
      location: 'West Entry',
      totalFlow: 51,
    });
    expect(data.analytics.perimeters[0]).toMatchObject({
      zone: 'Zone B',
      windowFlow: 24,
      sampleCount: 3,
    });
    expect(data.analytics.hourlyFootfallHasData).toBe(true);
    expect(data.analytics.occupancyCurveHasData).toBe(true);
    expect(data.analytics.anomaliesHasData).toBe(true);
    expect(data.analytics.offlineCamerasHasData).toBe(true);
    expect(data.visibility).toEqual({
      topRisks: true,
      recommendedActions: true,
      zonePerformance: true,
      alerts: {
        anomalies: true,
        offlineCameras: true,
      },
      charts: {
        hourlyFootfall: true,
        occupancyCurve: true,
      },
    });
    expect(data.charts).toEqual({});
  });

  it('names a derived mall estimate without presenting it as current or average occupancy', () => {
    const input = createTemplateInput();
    input.kpis.mallPeopleEstimate = 230;
    input.kpis.totalOccupancy = undefined;
    input.kpis.peakOccupancy = undefined;

    const data = buildReportTemplateData(input);

    expect(data.kpis.mallPeopleEstimate).toBe(230);
    expect(data.occupancyInsight).toBe(
      'Mall people estimate is 230. It is derived from the opening people count plus reporting-day entries minus reporting-day exits, and is separate from direct area counts.',
    );
    expect(data.occupancyInsight).not.toMatch(/current occupancy|average occupancy/i);
  });

  it('marks empty sections and charts explicitly when the window has no usable data', () => {
    const emptyInput: BuildInput = {
      meta: {
        reportId: 'RPT-empty',
        siteName: 'Empty Site',
        generatedAt: '2026-04-17T12:00:00.000Z',
        classification: 'Confidential',
        window: '11:00 - 12:00',
        locale: 'en',
        direction: 'ltr',
      },
      summary: {
        status: 'Nominal',
        text: '',
      },
      kpis: {
        totalEntries: undefined,
        peakOccupancy: undefined,
        peakTime: undefined,
        cameraHealth: undefined,
        cameraTotal: undefined,
        cameraOffline: undefined,
        totalOccupancy: undefined,
        floorsMonitored: undefined,
        activeZones: undefined,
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
        total: 0,
        byCategory: [],
        byType: [],
        byZone: [],
      },
      analytics: {
        footfall: {
          totalIn: 0,
          totalOut: 0,
          netTally: 0,
          entries: [],
        },
        perimeters: [],
        hourlyFootfall: [],
        occupancyCurve: [],
        anomalies: [],
      },
    };

    const data = buildReportTemplateData(emptyInput);

    expect(data.dataQuality.tone).toBe('bad');
    expect(data.topRisks).toEqual([]);
    expect(data.recommendedActions).toEqual([]);
    expect(data.topAlertCategory).toBeUndefined();
    expect(data.topEntryLocation).toBeUndefined();
    expect(data.zonePerformanceRows).toEqual([]);
    expect(data.analytics.hourlyFootfallHasData).toBe(false);
    expect(data.analytics.occupancyCurveHasData).toBe(false);
    expect(data.analytics.anomaliesHasData).toBe(false);
    expect(data.analytics.offlineCamerasHasData).toBe(false);
    expect(data.visibility).toEqual({
      topRisks: false,
      recommendedActions: false,
      zonePerformance: false,
      alerts: {
        anomalies: false,
        offlineCameras: false,
      },
      charts: {
        hourlyFootfall: false,
        occupancyCurve: false,
      },
    });
    expect(data.trafficInsight).toContain('No sampled pre-cutover crossing history');
    expect(data.occupancyInsight).toContain('No usable occupancy data');
    expect(data.infrastructureNarrative).toContain('No camera health data');
  });

  it('counts a real zero observation as coverage but not a configured source with no observations', () => {
    const base = createTemplateInput();
    const silentEntry = {
      location: 'Main Door',
      cameraId: 'cam-door',
      totalIn: 0,
      totalOut: 0,
      netTally: 0,
      sampleCount: 0,
    };
    const missing = buildReportTemplateData({
      ...base,
      analytics: {
        ...base.analytics,
        footfall: { entries: [silentEntry] },
        hourlyFootfall: [],
      },
    });
    const observedZero = buildReportTemplateData({
      ...base,
      analytics: {
        ...base.analytics,
        footfall: {
          totalIn: 0,
          totalOut: 0,
          netTally: 0,
          entries: [{ ...silentEntry, sampleCount: 1 }],
        },
        hourlyFootfall: [{ hour: '11:00', count: 0 }],
      },
    });

    expect(missing.analytics.hourlyFootfallHasData).toBe(false);
    expect(missing.visibility.charts.hourlyFootfall).toBe(false);
    expect(observedZero.analytics.hourlyFootfallHasData).toBe(true);
    expect(observedZero.visibility.charts.hourlyFootfall).toBe(true);
    expect(observedZero.dataQuality.coveragePct).toBeGreaterThan(missing.dataQuality.coveragePct);
  });

  it('preserves configured code-like zone names exactly in customer-facing rows', () => {
    const data = buildReportTemplateData({
      ...createTemplateInput(),
      analytics: {
        ...createTemplateInput().analytics,
        perimeters: [
          {
            zone: 'perimeter_zone_b',
            cameraId: 'CAM-ENT-01',
            avgOccupancy: 4.2,
            maxOccupancy: 10,
            utilizationPct: 82,
            windowFlow: 24,
            sampleCount: 3,
          },
        ],
        hotColdZones: {
          hot: [
            {
              perimeterId: 'perimeter-b',
              name: 'perimeter_zone_b',
              flow: 24,
              peakPeriod: '11:40',
              basis: 'window_flow',
              insight: 'Busy.',
            },
          ],
          cold: [],
        },
      },
    });

    expect(data.zonePerformanceRows).toEqual([
      expect.objectContaining({
        name: 'perimeter_zone_b',
        status: 'Hot',
        flow: 24,
        insight: expect.stringContaining('perimeter_zone_b'),
      }),
    ]);
  });
});
