import type { ReportData } from '@veyviz/shared';

export const enterpriseReportFixture: ReportData = {
  meta: {
    reportId: 'RPT-demo-20260417T120000-000',
    siteName: 'Veyviz HQ',
    siteLocation: 'Downtown Campus',
    preparedFor: 'Operations Team',
    generatedAt: '2026-04-17T12:00:00.000Z',
    dateFrom: '2026-04-16T12:00:00.000Z',
    dateTo: '2026-04-17T12:00:00.000Z',
    classification: 'CONFIDENTIAL / INTERNAL',
    window: '16 Apr 2026, 12:00 - 17 Apr 2026, 12:00',
    locale: 'en',
    direction: 'ltr',
  },
  summary: {
    status: 'Operational summary',
    text: 'Crowd volume increased around the main lobby entrance while the loading-bay camera requires attention.',
  },
  dataQuality: {
    label: 'Complete',
    description: 'Core report sections were populated for this reporting window.',
    coveragePct: 91,
    tone: 'good',
  },
  kpis: {
    totalOccupancy: 132,
    peakOccupancy: 184,
    peakTime: '14:00',
    cameraHealth: 95.6,
    cameraTotal: 12,
    cameraOffline: 1,
    totalEntries: 3240,
    floorsMonitored: 4,
    activeZones: 8,
  },
  demographics: {
    distribution: [],
  },
  timeAnalysis: {
    hourly: [],
    segments: [],
  },
  floorPerformance: [
    {
      floor: 'Level 1',
      totalCount: 132,
      peakCount: 184,
      peakPeriod: '14:00',
      segments: { morning: 84, afternoon: 132, evening: 61 },
      topZone: 'Main Lobby',
    },
  ],
  alerts: {
    total: 7,
    byCategory: [
      { category: 'operational', count: 4 },
      { category: 'suspicious', count: 3 },
    ],
    byType: [
      { type: 'door_forced', count: 2 },
      { type: 'tailgating', count: 5 },
    ],
    byZone: [{ zone: 'Main Lobby', floor: 'Level 1', count: 7 }],
    byFloor: [{ floor: 'Level 1', count: 7 }],
  },
  analytics: {
    footfall: {
      totalIn: 3240,
      totalOut: 3012,
      netTally: 228,
      peakHour: '14:00',
      entries: [
        {
          location: 'Main Lobby',
          cameraId: 'cam-main-lobby',
          totalIn: 1480,
          totalOut: 1332,
          netTally: 148,
        },
      ],
    },
    perimeters: [],
    hourlyFootfall: [{ hour: '14:00', count: 420 }],
    occupancyCurve: [{ hour: '14:00', count: 184 }],
    anomalies: [
      {
        message: 'Loading bay door remained open longer than the configured threshold.',
        time: '2026-04-17 13:42:00',
        severity: 'high',
      },
    ],
    hotColdZones: {
      hot: [{ name: 'Main Lobby', flow: 920, insight: 'Highest visitor concentration.' }],
      cold: [{ name: 'Service Corridor', flow: 44, insight: 'Sparse movement.' }],
    },
    conversionFunnel: [],
    leaderboards: { byVolume: [], byDensity: [], byDwellTime: [] },
    offlineCameras: [
      {
        cameraId: 'cam-loading-bay',
        location: 'Loading Bay',
        lastHeartbeat: '2026-04-17 13:55:00',
      },
    ],
    systemUptimePct: 95.6,
    avgCaptureRate: 88.4,
  },
  topRisks: [
    {
      title: 'Loading Bay Exception',
      detail: 'Door open anomaly needs operator follow-up.',
    },
  ],
  recommendedActions: [
    {
      action: 'Inspect the loading bay camera and verify door sensor status.',
      owner: 'Infrastructure',
      priority: 'High',
    },
  ],
  topAlertCategory: {
    name: 'Operational',
    count: 4,
  },
  topEntryLocation: {
    name: 'Main Lobby',
    totalIn: 1480,
  },
  trafficInsight: 'Traffic centered around the main lobby during the 14:00 peak.',
  occupancyInsight: 'Peak occupancy reached 184 and settled to 132 by report end.',
  infrastructureNarrative: 'One camera is offline and requires operator follow-up.',
  alertTotals: {
    operational: 4,
    suspicious: 3,
    unclassified: 0,
  },
  alertTone: 'warn',
  cameraHealthBreakdown: {
    online: 11,
    offline: 1,
  },
  zonePerformanceRows: [
    {
      name: 'Main Lobby',
      status: 'Hot',
      flow: 920,
      peakPeriod: '14:00',
      insight: 'Highest visitor concentration.',
    },
  ],
  charts: {},
} as unknown as ReportData;

export function createSparseEnterpriseReportFixture(): ReportData {
  return {
    ...enterpriseReportFixture,
    summary: {
      status: 'Sparse window',
      text: '',
    },
    floorPerformance: [],
    alerts: {
      total: 0,
      byCategory: [],
      byType: [],
      byZone: [],
      byFloor: [],
    },
    analytics: {
      ...enterpriseReportFixture.analytics,
      hourlyFootfall: [],
      occupancyCurve: [],
      anomalies: [],
      offlineCameras: [],
      hotColdZones: { hot: [], cold: [] },
    },
    topRisks: [],
    recommendedActions: [],
    zonePerformanceRows: [],
  } as unknown as ReportData;
}
