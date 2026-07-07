import {
  buildWindowScopedAnalyticsMetrics,
  buildWindowScopedOccupancyMetrics,
  normalizeReportMetricWindow,
} from './report-metrics';

function iso(year: number, monthIndex: number, day: number, hour: number, minute = 0) {
  return new Date(Date.UTC(year, monthIndex, day, hour, minute, 0)).toISOString();
}

describe('report-metrics', () => {
  it('builds window-true occupancy metrics and previous-window trends', () => {
    const window = {
      from: Date.UTC(2026, 3, 17, 8, 0, 0),
      to: Date.UTC(2026, 3, 17, 14, 0, 0),
    };
    const previousWindow = {
      from: Date.UTC(2026, 3, 17, 2, 0, 0),
      to: Date.UTC(2026, 3, 17, 8, 0, 0),
    };

    const metrics = buildWindowScopedOccupancyMetrics({
      window,
      previousWindow,
      events: [
        { ts: Date.UTC(2026, 3, 17, 8, 0, 0), cameraId: 'cam-a', floorId: 'floor-a', zoneName: 'Zone A', peopleCount: 10 },
        { ts: Date.UTC(2026, 3, 17, 8, 30, 0), cameraId: 'cam-a', floorId: 'floor-a', zoneName: 'Zone A', peopleCount: 14 },
        { ts: Date.UTC(2026, 3, 17, 9, 0, 0), cameraId: 'cam-b', floorId: 'floor-a', zoneName: 'Zone A', peopleCount: 20 },
        { ts: Date.UTC(2026, 3, 17, 10, 15, 0), cameraId: 'cam-c', floorId: 'floor-b', zoneName: 'Zone B', peopleCount: 30 },
        { ts: Date.UTC(2026, 3, 17, 12, 15, 0), cameraId: 'cam-a', floorId: 'floor-a', zoneName: 'Zone A', peopleCount: 40 },
        { ts: Date.UTC(2026, 3, 17, 14, 0, 0), cameraId: 'cam-a', floorId: 'floor-a', zoneName: 'Zone A', peopleCount: 999 },
      ],
      previousEvents: [
        { ts: Date.UTC(2026, 3, 17, 2, 15, 0), cameraId: 'cam-a', floorId: 'floor-a', zoneName: 'Zone A', peopleCount: 5 },
        { ts: Date.UTC(2026, 3, 17, 3, 15, 0), cameraId: 'cam-b', floorId: 'floor-a', zoneName: 'Zone A', peopleCount: 5 },
        { ts: Date.UTC(2026, 3, 17, 6, 15, 0), cameraId: 'cam-c', floorId: 'floor-b', zoneName: 'Zone B', peopleCount: 20 },
        { ts: Date.UTC(2026, 3, 17, 7, 15, 0), cameraId: 'cam-c', floorId: 'floor-b', zoneName: 'Zone B', peopleCount: 20 },
      ],
      floorNamesById: new Map([
        ['floor-a', 'Floor A'],
        ['floor-b', 'Floor B'],
      ]),
    });

    expect(normalizeReportMetricWindow(window)).toEqual(window);
    expect(metrics.totalOccupancy).toBeCloseTo(22.8, 1);
    expect(metrics.latestOccupancy).toBe(90);
    expect(metrics.peakOccupancy).toBe(40);
    expect(metrics.peakTime).toBe('12:15');
    expect(metrics.peakBucketStartIso).toBe(iso(2026, 3, 17, 12));
    expect(metrics.sampleHours).toBe(4);

    expect(metrics.hourly.map((bucket) => bucket.label)).toEqual([
      '08:00',
      '09:00',
      '10:00',
      '11:00',
      '12:00',
      '13:00',
    ]);
    expect(metrics.hourly[0]).toMatchObject({ count: 12, sampleCount: 2 });
    expect(metrics.hourly[3]).toMatchObject({ count: 0, sampleCount: 0 });

    expect(metrics.segments).toEqual([
      {
        key: 'morning',
        avgOccupancy: 18.5,
        previousAvgOccupancy: 12.5,
        trendPct: 48,
        hourCount: 3,
      },
      {
        key: 'afternoon',
        avgOccupancy: 40,
        previousAvgOccupancy: undefined,
        trendPct: undefined,
        hourCount: 1,
      },
      {
        key: 'evening',
        avgOccupancy: undefined,
        previousAvgOccupancy: undefined,
        trendPct: undefined,
        hourCount: 0,
      },
    ]);

    expect(metrics.floorPerformance).toEqual([
      {
        floorId: 'floor-a',
        floor: 'Floor A',
        totalCount: 60,
        avgOccupancy: 21,
        peakCount: 40,
        peakPeriod: '12:15',
        segments: { morning: 14.7, afternoon: 40, evening: undefined },
        topZone: 'Zone A',
        lowZone: 'Zone A',
        sampleHours: 3,
      },
      {
        floorId: 'floor-b',
        floor: 'Floor B',
        totalCount: 30,
        avgOccupancy: 30,
        peakCount: 30,
        peakPeriod: '10:15',
        segments: { morning: 30, afternoon: undefined, evening: undefined },
        topZone: 'Zone B',
        lowZone: 'Zone B',
        sampleHours: 1,
      },
    ]);
  });

  it('builds deterministic analytics metrics and skips fake capture-rate denominators', () => {
    const metrics = buildWindowScopedAnalyticsMetrics({
      window: {
        from: Date.UTC(2026, 3, 17, 10, 0, 0),
        to: Date.UTC(2026, 3, 17, 12, 0, 0),
      },
      footfallItems: [
        {
          id: 'entry-a',
          slug: 'entry-a',
          label: 'Alpha Entry',
          cameraId: 'cam-a',
          agentId: 'floor-1',
          category: 'entry',
          is_passage: true,
          totalIn: 100,
          totalOut: 10,
        },
        {
          id: 'entry-b',
          slug: 'entry-b',
          label: 'Beta Entry',
          cameraId: 'cam-b',
          agentId: 'floor-1',
          category: 'entry',
          is_passage: true,
          totalIn: 100,
          totalOut: 20,
        },
        {
          id: 'entry-zero',
          slug: 'entry-zero',
          label: 'Zero Passage',
          cameraId: 'cam-zero',
          agentId: 'floor-9',
          category: 'entry',
          is_passage: true,
          totalIn: 0,
          totalOut: 0,
        },
        {
          id: 'store-a',
          slug: 'store-a',
          label: 'Alpha Store',
          cameraId: 'cam-a',
          agentId: 'floor-1',
          category: 'store',
          is_stall_entry: true,
          totalIn: 20,
          totalOut: 0,
        },
        {
          id: 'store-b',
          slug: 'store-b',
          label: 'Beta Store',
          cameraId: 'cam-x',
          agentId: 'floor-x',
          category: 'store',
          is_stall_entry: true,
          totalIn: 20,
          totalOut: 0,
        },
        {
          id: 'store-zero',
          slug: 'store-zero',
          label: 'Zero Store',
          cameraId: 'cam-zero',
          agentId: 'floor-9',
          category: 'store',
          is_stall_entry: true,
          totalIn: 10,
          totalOut: 0,
        },
      ],
      footfallEvents: [
        { ts: Date.UTC(2026, 3, 17, 10, 0, 0), perimeterId: 'entry-a', cameraId: 'cam-a', agentId: 'floor-1', type: 'footfall', countIn: 60, countOut: 6 },
        { ts: Date.UTC(2026, 3, 17, 11, 0, 0), perimeterId: 'entry-a', cameraId: 'cam-a', agentId: 'floor-1', type: 'footfall', countIn: 40, countOut: 4 },
        { ts: Date.UTC(2026, 3, 17, 10, 0, 0), perimeterId: 'entry-b', cameraId: 'cam-b', agentId: 'floor-1', type: 'footfall', countIn: 60, countOut: 8 },
        { ts: Date.UTC(2026, 3, 17, 11, 0, 0), perimeterId: 'entry-b', cameraId: 'cam-b', agentId: 'floor-1', type: 'footfall', countIn: 40, countOut: 12 },
      ],
      perimeterItems: [
        { id: 'zone-a', slug: 'zone-a', label: 'Zone A', cameraId: 'cam-a' },
        { id: 'zone-b', slug: 'zone-b', label: 'Zone B', cameraId: 'cam-b' },
        { id: 'zone-c', slug: 'zone-c', label: 'Zone C', cameraId: 'cam-c' },
      ],
      perimeterEvents: [
        { ts: Date.UTC(2026, 3, 17, 10, 15, 0), perimeterId: 'zone-a', cameraId: 'cam-a', agentId: 'floor-1', type: 'perimeter', count: 30 },
        { ts: Date.UTC(2026, 3, 17, 11, 15, 0), perimeterId: 'zone-a', cameraId: 'cam-a', agentId: 'floor-1', type: 'perimeter', count: 70 },
        { ts: Date.UTC(2026, 3, 17, 10, 15, 0), perimeterId: 'zone-b', cameraId: 'cam-b', agentId: 'floor-1', type: 'perimeter', count: 50 },
        { ts: Date.UTC(2026, 3, 17, 11, 15, 0), perimeterId: 'zone-b', cameraId: 'cam-b', agentId: 'floor-1', type: 'perimeter', count: 50 },
        { ts: Date.UTC(2026, 3, 17, 10, 15, 0), perimeterId: 'zone-c', cameraId: 'cam-c', agentId: 'floor-1', type: 'perimeter', count: 10 },
      ],
    });

    expect(metrics.footfall.totalIn).toBe(200);
    expect(metrics.footfall.totalOut).toBe(30);
    expect(metrics.footfall.netTally).toBe(170);
    expect(metrics.footfall.peakHour).toBe('10:00');
    expect(metrics.footfall.peakBucketStartIso).toBe(iso(2026, 3, 17, 10));
    expect(metrics.footfall.entries.map((entry) => entry.location)).toEqual([
      'Alpha Entry',
      'Beta Entry',
      'Alpha Store',
      'Beta Store',
      'Zero Passage',
      'Zero Store',
    ]);

    expect(metrics.hourlyFootfall).toEqual([
      {
        bucketStart: Date.UTC(2026, 3, 17, 10, 0, 0),
        bucketStartIso: iso(2026, 3, 17, 10),
        label: '10:00',
        count: 120,
        sampleCount: 2,
      },
      {
        bucketStart: Date.UTC(2026, 3, 17, 11, 0, 0),
        bucketStartIso: iso(2026, 3, 17, 11),
        label: '11:00',
        count: 80,
        sampleCount: 2,
      },
    ]);

    expect(metrics.perimeters.map((item) => item.zone)).toEqual(['Zone A', 'Zone B', 'Zone C']);
    expect(metrics.perimeters[0]).toMatchObject({ avgOccupancy: 50, maxOccupancy: 70, sampleCount: 2 });

    expect(metrics.conversionFunnel).toEqual([
      {
        storeId: 'store-a',
        storeName: 'Alpha Store',
        captureRate: 0,
        fromPassage: 'Alpha Entry',
        fromPassageId: 'entry-a',
        storeEntries: 0,
        passageTraffic: 100,
        matchBasis: 'camera',
      },
      {
        storeId: 'store-b',
        storeName: 'Beta Store',
        captureRate: 0,
        fromPassage: 'Alpha Entry',
        fromPassageId: 'entry-a',
        storeEntries: 0,
        passageTraffic: 100,
        matchBasis: 'agent',
      },
    ]);
    expect(metrics.avgCaptureRate).toBe(0);
    expect(metrics.topConversionStore).toEqual({
      name: 'Alpha Store',
      rate: 0,
      passage: 'Alpha Entry',
    });

    expect(metrics.leaderboards).toEqual({
      byVolume: [
        { name: 'Alpha Entry', entries: 100 },
        { name: 'Beta Entry', entries: 100 },
        { name: 'Zero Passage', entries: 0 },
      ],
      byDensity: [
        { name: 'Zone A', count: 50 },
        { name: 'Zone B', count: 50 },
        { name: 'Zone C', count: 10 },
      ],
      byDwellTime: [],
    });

    expect(metrics.hotColdZones).toEqual({
      hot: [
        {
          perimeterId: 'entry-a',
          name: 'Alpha Entry',
          flow: 100,
          peakPeriod: '10:00',
          peakBucketStartIso: iso(2026, 3, 17, 10),
          sampleCount: 2,
          basis: 'window_flow',
        },
        {
          perimeterId: 'entry-b',
          name: 'Beta Entry',
          flow: 100,
          peakPeriod: '10:00',
          peakBucketStartIso: iso(2026, 3, 17, 10),
          sampleCount: 2,
          basis: 'window_flow',
        },
        {
          perimeterId: 'zone-a',
          name: 'Zone A',
          flow: 100,
          peakPeriod: undefined,
          peakBucketStartIso: undefined,
          sampleCount: 2,
          basis: 'window_flow',
        },
      ],
      cold: [
        {
          perimeterId: 'store-a',
          name: 'Alpha Store',
          flow: 0,
          peakPeriod: undefined,
          peakBucketStartIso: undefined,
          sampleCount: 0,
          basis: 'window_flow',
        },
        {
          perimeterId: 'store-b',
          name: 'Beta Store',
          flow: 0,
          peakPeriod: undefined,
          peakBucketStartIso: undefined,
          sampleCount: 0,
          basis: 'window_flow',
        },
        {
          perimeterId: 'entry-zero',
          name: 'Zero Passage',
          flow: 0,
          peakPeriod: undefined,
          peakBucketStartIso: undefined,
          sampleCount: 0,
          basis: 'window_flow',
        },
      ],
    });
  });
});
