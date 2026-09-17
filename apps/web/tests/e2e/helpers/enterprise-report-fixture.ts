import type { ReportData } from '@veyviz/shared';

export const enterpriseReportFixture = {
  meta: {
    reportId: 'enterprise-2026-09-07',
    siteName: 'Veyviz HQ',
    siteLocation: 'Mumbai, India',
    preparedFor: 'Operations Leadership',
    generatedAt: '2026-09-08T02:00:00.000Z',
    dateFrom: '2026-09-07T01:30:00.000Z',
    dateTo: '2026-09-08T01:30:00.000Z',
    classification: 'Confidential',
    window: 'Sep 7, 2026 07:00 to Sep 8, 2026 07:00 (Asia/Kolkata)',
    locale: 'en',
    direction: 'ltr',
  },
  summary: {
    status: 'healthy',
    text: 'Sampled pre-cutover crossing history suggests steady traffic, but those crossing values can undercount and are not auditable totals. Alert volume remained contained, and infrastructure health was stable.',
  },
  kpis: {
    mallPeopleEstimate: 128,
    totalOccupancy: 128,
    peakOccupancy: 184,
    peakTime: '18:15',
    cameraHealth: 97,
    cameraTotal: 84,
    cameraOffline: 2,
    floorsMonitored: 5,
    activeZones: 12,
    totalEntries: 3_482,
  },
  demographics: {
    male: 52,
    female: 48,
    distribution: [
      { age: '18-24', pct: 12 },
      { age: '25-34', pct: 36 },
      { age: '35-44', pct: 28 },
      { age: '45-54', pct: 16 },
      { age: '55+', pct: 8 },
    ],
  },
  timeAnalysis: {
    hourly: [
      { time: '08:00', count: 42 },
      { time: '12:00', count: 114 },
      { time: '18:00', count: 184 },
    ],
    segments: [
      { label: 'Morning', avgOccupancy: 72, trend: 'up' },
      { label: 'Afternoon', avgOccupancy: 109, trend: 'steady' },
      { label: 'Evening', avgOccupancy: 98, trend: 'down' },
    ],
  },
  floorPerformance: [
    {
      floor: 'Ground',
      totalCount: 1_420,
      peakCount: 184,
      peakPeriod: '18:00-19:00',
      segments: { morning: 412, afternoon: 498, evening: 510 },
      topZone: 'Reception',
      alertCount: 1,
      camerasOnline: 18,
      camerasTotal: 18,
    },
    {
      floor: 'Level 1',
      totalCount: 1_086,
      peakCount: 142,
      peakPeriod: '12:00-13:00',
      segments: { morning: 310, afternoon: 438, evening: 338 },
      topZone: 'Conference Wing',
      alertCount: 0,
      camerasOnline: 16,
      camerasTotal: 16,
    },
  ],
  alerts: {
    total: 7,
    byCategory: [
      { category: 'Operational', count: 4 },
      { category: 'Suspicious', count: 2 },
      { category: 'Unclassified', count: 1 },
    ],
    byType: [
      { type: 'Camera offline', count: 2 },
      { type: 'Zone congestion', count: 3 },
      { type: 'After-hours access', count: 2 },
    ],
    byZone: [
      { zone: 'Reception', floor: 'Ground', count: 3 },
      { zone: 'Conference Wing', floor: 'Level 1', count: 2 },
      { zone: 'Parking', floor: 'Basement', count: 2 },
    ],
    byFloor: [
      { floor: 'Ground', count: 4 },
      { floor: 'Level 1', count: 2 },
      { floor: 'Basement', count: 1 },
    ],
  },
  analytics: {
    footfall: {
      totalIn: 1_860,
      totalOut: 1_622,
      netTally: 238,
      peakHour: '18:00',
      entries: [
        {
          location: 'Main Lobby',
          cameraId: 'CAM-ENT-01',
          totalIn: 1_240,
          totalOut: 1_118,
          netTally: 122,
          busiestHour: '18:00',
        },
        {
          location: 'Service Entry',
          cameraId: 'CAM-SRV-02',
          totalIn: 620,
          totalOut: 504,
          netTally: 116,
          busiestHour: '12:00',
        },
      ],
    },
    perimeters: [
      {
        zone: 'Reception',
        cameraId: 'CAM-ENT-01',
        avgOccupancy: 44,
        maxOccupancy: 84,
        utilizationPct: 61,
      },
      {
        zone: 'Conference Wing',
        cameraId: 'CAM-L1-03',
        avgOccupancy: 35,
        maxOccupancy: 72,
        utilizationPct: 54,
      },
    ],
    hourlyFootfall: [
      { hour: '08:00', count: 42 },
      { hour: '12:00', count: 114 },
      { hour: '18:00', count: 184 },
    ],
    occupancyCurve: [
      { hour: '08:00', count: 58 },
      { hour: '12:00', count: 102 },
      { hour: '18:00', count: 128 },
    ],
    anomalies: [],
    hotColdZones: {
      hot: [
        {
          name: 'Reception',
          flow: 184,
          peakPeriod: '18:00-19:00',
          insight: 'Peak traffic concentrated at closing time.',
        },
      ],
      cold: [
        {
          name: 'Parking',
          flow: 24,
          peakPeriod: '07:00-08:00',
          insight: 'Low but consistent flow matched commuter arrival patterns.',
        },
      ],
    },
    conversionFunnel: [
      {
        storeName: 'Reception Desk',
        captureRate: 24.5,
        fromPassage: 'Main Lobby',
        storeEntries: 396,
        passageTraffic: 1_614,
      },
    ],
    leaderboards: {
      byVolume: [
        { name: 'Main Lobby', entries: 1_240 },
        { name: 'Service Entry', entries: 620 },
      ],
      byDensity: [
        { name: 'Reception', count: 84 },
        { name: 'Conference Wing', count: 72 },
      ],
      byDwellTime: [
        { name: 'Reception', minutes: 18 },
        { name: 'Conference Wing', minutes: 14 },
      ],
    },
    offlineCameras: [
      {
        cameraId: 'CAM-ENT-07',
        location: 'Level 2 / North Hall',
        lastHeartbeat: '2026-09-08T01:12:00.000Z',
      },
      {
        cameraId: 'CAM-BSM-02',
        location: 'Basement / Parking',
        lastHeartbeat: '2026-09-08T00:25:00.000Z',
      },
    ],
    systemUptimePct: 97,
    avgCaptureRate: 24.5,
    topConversionStore: {
      name: 'Reception Desk',
      rate: 24.5,
      passage: 'Main Lobby',
    },
  },
  topRisks: [
    {
      title: 'Basement camera heartbeat delay',
      detail: 'Two cameras reported delayed heartbeats during the early morning window.',
    },
    {
      title: 'Evening reception congestion',
      detail: 'Peak arrival flow remained concentrated in the final reporting hour.',
    },
  ],
  recommendedActions: [
    {
      action: 'Review network health for the basement camera pair before the next shift.',
      owner: 'Security Operations',
      priority: 'High',
    },
    {
      action: 'Keep reception staffing aligned to the evening peak period.',
      owner: 'Facilities',
      priority: 'Medium',
    },
  ],
  dataQuality: {
    label: 'High',
    description: 'All required reporting feeds were available for the selected window.',
    tone: 'good',
    coveragePct: 98,
  },
  cameraHealthBreakdown: {
    online: 82,
    offline: 2,
  },
  alertTone: 'warn',
  topAlertCategory: {
    name: 'Operational',
    count: 4,
  },
  topEntryLocation: {
    name: 'Main Lobby',
    totalIn: 1_240,
  },
  trafficInsight:
    'Sampled pre-cutover crossing history suggests activity was concentrated around the evening close, with the main lobby carrying most of the recorded load. These values can undercount and are not auditable totals.',
  occupancyInsight:
    'Occupancy climbed gradually during the day and stabilized after the lunch period.',
  infrastructureNarrative:
    'Infrastructure stayed within expected bounds. Investigate the delayed basement heartbeats but no broader outage was observed.',
  zonePerformanceRows: [
    {
      name: 'Reception',
      status: 'Hot',
      flow: 184,
      peakPeriod: '18:00-19:00',
      insight: 'Consistent evening demand.',
    },
    {
      name: 'Conference Wing',
      status: 'Warm',
      flow: 72,
      peakPeriod: '12:00-13:00',
      insight: 'No unusual pressure points.',
    },
  ],
  charts: {
    hourlyFootfall: '/static/charts/hourly-footfall.svg',
    occupancyCurve: '/static/charts/occupancy-curve.svg',
  },
  visibility: {
    topRisks: true,
    recommendedActions: true,
    zonePerformance: true,
    alerts: {
      anomalies: false,
      offlineCameras: true,
    },
    charts: {
      hourlyFootfall: true,
      occupancyCurve: true,
    },
  },
} as unknown as ReportData;

export function createSparseEnterpriseReportFixture(): ReportData {
  return {
    ...enterpriseReportFixture,
    meta: {
      ...enterpriseReportFixture.meta,
      reportId: 'enterprise-2026-09-07-sparse',
    },
    summary: {
      ...enterpriseReportFixture.summary,
      text: 'Sparse window with no usable chart data.',
    },
    kpis: {
      ...enterpriseReportFixture.kpis,
      cameraOffline: 0,
      cameraHealth: 100,
      totalEntries: 0,
      mallPeopleEstimate: 0,
      totalOccupancy: 0,
      peakOccupancy: 0,
      peakTime: undefined,
    },
    alerts: {
      ...enterpriseReportFixture.alerts,
      total: 0,
      byCategory: [
        { category: 'operational', count: 0 },
        { category: 'suspicious', count: 0 },
      ],
      byType: [],
      byZone: [],
      byFloor: [],
    },
    analytics: {
      ...enterpriseReportFixture.analytics,
      footfall: {
        ...enterpriseReportFixture.analytics.footfall,
        totalIn: 0,
        totalOut: 0,
        netTally: 0,
        peakHour: undefined,
        entries: [],
      },
      perimeters: [],
      hourlyFootfall: [
        { hour: '08:00', count: 0 },
        { hour: '12:00', count: 0 },
      ],
      occupancyCurve: [
        { hour: '08:00', count: 0 },
        { hour: '12:00', count: 0 },
      ],
      anomalies: [],
      hotColdZones: undefined,
      leaderboards: {
        byVolume: [],
        byDensity: [],
        byDwellTime: [],
      },
      offlineCameras: [],
      systemUptimePct: 100,
      avgCaptureRate: 0,
      topConversionStore: undefined,
    },
    topRisks: [],
    recommendedActions: [],
    dataQuality: {
      label: 'Limited',
      description: 'Sparse reporting window.',
      tone: 'bad',
      coveragePct: 12,
    },
    cameraHealthBreakdown: {
      online: 84,
      offline: 0,
    },
    alertTone: 'good',
    topAlertCategory: undefined,
    topEntryLocation: undefined,
    trafficInsight:
      'No sampled pre-cutover crossing history was available for this reporting window.',
    occupancyInsight: 'No usable occupancy data was recorded in this reporting window.',
    infrastructureNarrative: 'No camera health data was available for this report window.',
    zonePerformanceRows: [],
    visibility: {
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
    },
  } as unknown as ReportData;
}
