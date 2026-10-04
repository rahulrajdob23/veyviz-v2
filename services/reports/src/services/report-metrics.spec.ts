import {
  buildWindowScopedAnalyticsMetrics,
  buildWindowScopedOccupancyMetrics,
  normalizeReportOperatorFacts,
  normalizeReportMetricWindow,
  operatorFactsForReportWindow,
} from './report-metrics';

function iso(year: number, monthIndex: number, day: number, hour: number, minute = 0) {
  return new Date(Date.UTC(year, monthIndex, day, hour, minute, 0)).toISOString();
}

describe('report-metrics', () => {
  it.each(['site', 'floor', 'named_area'])('accepts %s owner estimates and preserves zero separately from unavailable', (scopeKind) => {
    const fact = (
      metric: string,
      value: number | null,
      scope: { kind: string; id: string; label: string },
      reason?: string,
    ) => ({
      responseVersion: 'operator.fact.v1',
      contractVersion: 2,
      tenantId: 'tenant-a',
      metric,
      unit: metric.endsWith('_crossings') ? 'crossings' : 'people',
      calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
      scope,
      status: value === null ? 'unavailable' : 'available',
      value,
      observedAt: value === null ? null : '2026-04-17T12:00:00.000Z',
      businessDate: value === null ? null : '2026-04-17',
      timezone: value === null ? null : 'Asia/Kolkata',
      timePolicyVersion: value === null ? null : 1,
      quality: { state: value === null ? 'unknown' : 'good' },
      source:
        value === null
          ? null
          : {
              perimeterOrBoundaryIds: [scope.id],
              methodVersion: 'fixture-v1',
              exactness:
                metric === 'area_people_count' ? 'direct_observation' : 'exact_post_cutover',
            },
      ...(reason ? { reason } : {}),
    });
    const areaScope = (id: string, label: string) => ({ kind: 'named_area', id, label });
    const boundaryScope = { kind: 'boundary', id: 'main-door', label: 'Main Door' };
    const result = normalizeReportOperatorFacts(
      {
        responseVersion: 'operator.site-facts.v1',
        tenantId: 'tenant-a',
        siteId: 'site-a',
        siteLabel: 'Demo Mall',
        reportingTime: {
          status: 'available',
          ianaTimezone: 'Asia/Kolkata',
          businessDayStartsAt: '07:00',
          window: {
            businessDate: '2026-04-17',
            startInclusive: '2026-04-17T01:30:00.000Z',
            endExclusive: '2026-04-18T01:30:00.000Z',
            timezone: 'Asia/Kolkata',
            timePolicyVersion: 1,
          },
        },
        areas: [
          fact('area_people_count', 87, areaScope('food-court', 'Food Court')),
          { ...fact('area_people_count', 0, areaScope('quiet', 'Quiet Area')), businessDate: null, timezone: null, timePolicyVersion: null },
          fact('area_people_count', null, areaScope('unknown', 'Unknown Area'), 'not_configured'),
        ],
        boundaries: [
          {
            boundarySetId: 'main-door',
            label: 'Main Door',
            latestActivity: {
              entries: fact('entry_crossings', 3, boundaryScope),
              exits: fact('exit_crossings', 1, boundaryScope),
            },
            businessDayTotals: {
              entries: fact('entry_crossings', 1245, boundaryScope),
              exits: fact('exit_crossings', 1015, boundaryScope),
            },
            mallOccupancyEstimate: fact('mall_occupancy_estimate', 230, {
              kind: scopeKind,
              id: scopeKind === 'site' ? 'site-a' : 'place-a',
              label: 'Demo Mall',
            }),
          },
        ],
      },
      { tenantId: 'tenant-a', siteId: 'site-a' },
    );

    expect(result.status).toBe('available');
    expect(result.reportingTime).toEqual({
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      businessDate: '2026-04-17',
      startInclusive: '2026-04-17T01:30:00.000Z',
      endExclusive: '2026-04-18T01:30:00.000Z',
      timePolicyVersion: 1,
    });
    expect(result.areas.map((area) => area.currentPeople.value)).toEqual([87, 0, null]);
    expect(result.boundaries[0].dayEntries.provenance).toEqual({
      responseVersion: 'operator.fact.v1', contractVersion: 2,
      metric: 'entry_crossings', unit: 'crossings', calculation: 'direct_reading',
      scope: boundaryScope, quality: { state: 'good' },
      source: { perimeterOrBoundaryIds: ['main-door'], methodVersion: 'fixture-v1', exactness: 'exact_post_cutover' },
    });
    expect(result.areas[2].currentPeople.provenance).toMatchObject({
      metric: 'area_people_count', unit: 'people', quality: { state: 'unknown' }, source: null,
    });
    expect(result.areas[1].currentPeople.timePolicyVersion).toBeUndefined();
    expect(result.boundaries[0]).toMatchObject({
      latestEntries: { value: 3 },
      latestExits: { value: 1 },
      dayEntries: { value: 1245 },
      dayExits: { value: 1015 },
      mallEstimate: { value: 230 },
    });

    expect(
      normalizeReportOperatorFacts(
        { responseVersion: 'operator.site-facts.v1', tenantId: 'wrong' },
        { tenantId: 'tenant-a', siteId: 'site-a' },
      ),
    ).toMatchObject({ status: 'unavailable', reason: 'analytics_owner_facts_unavailable' });

    expect(
      operatorFactsForReportWindow(result, {
        from: '2026-04-17T07:00:00.000+05:30',
        to: '2026-04-18T07:00:00.000+05:30',
      }),
    ).toBe(result);

    const historicalReportFacts = operatorFactsForReportWindow(result, {
      from: '2026-04-16T01:30:00.000Z',
      to: '2026-04-17T01:30:00.000Z',
    });
    expect(historicalReportFacts).toMatchObject({
      status: 'unavailable',
      reason: 'analytics_owner_facts_report_window_mismatch',
      reportingTime: {
        businessDate: '2026-04-17',
        startInclusive: '2026-04-17T01:30:00.000Z',
        endExclusive: '2026-04-18T01:30:00.000Z',
      },
      areas: [],
      boundaries: [],
    });
    const rollingCurrentReportFacts = operatorFactsForReportWindow(result, {
      from: '2026-04-16T12:00:00.000Z',
      to: '2026-04-17T12:00:00.000Z',
    });
    expect(rollingCurrentReportFacts).toBe(result);
    expect(rollingCurrentReportFacts).toMatchObject({
      status: 'available',
      areas: [
        { label: 'Food Court', currentPeople: { status: 'available', value: 87 } },
        { label: 'Quiet Area', currentPeople: { status: 'available', value: 0 } },
        {
          label: 'Unknown Area',
          currentPeople: { status: 'unavailable', value: null, reason: 'not_configured' },
        },
      ],
      boundaries: [
        {
          label: 'Main Door',
          latestEntries: { value: 3 },
          latestExits: { value: 1 },
          dayEntries: { value: 1245 },
          dayExits: { value: 1015 },
          mallEstimate: { value: 230 },
        },
      ],
    });
  });

  it('rejects a malformed nested fact instead of showing it as a trusted zero', () => {
    const result = normalizeReportOperatorFacts(
      {
        responseVersion: 'operator.site-facts.v1',
        tenantId: 'tenant-a',
        siteId: 'site-a',
        siteLabel: 'Demo Mall',
        reportingTime: {
          status: 'unavailable',
          ianaTimezone: null,
          businessDayStartsAt: null,
          window: null,
          reason: 'site_time_policy_missing',
        },
        areas: [
          {
            responseVersion: 'operator.fact.v1',
            contractVersion: 2,
            tenantId: 'another-tenant',
            metric: 'area_people_count',
            unit: 'people',
            calculation: 'direct_reading',
            scope: { kind: 'named_area', id: 'quiet', label: 'Quiet Area' },
            status: 'available',
            value: 0,
            observedAt: '2026-04-17T12:00:00.000Z',
            businessDate: '2026-04-17',
            timezone: 'Asia/Kolkata',
            timePolicyVersion: 1,
            quality: { state: 'good' },
            source: {
              perimeterOrBoundaryIds: ['quiet'],
              methodVersion: 'fixture-v1',
              exactness: 'direct_observation',
            },
          },
        ],
        boundaries: [],
      },
      { tenantId: 'tenant-a', siteId: 'site-a' },
    );

    expect(result).toMatchObject({
      status: 'unavailable',
      reason: 'analytics_owner_facts_invalid',
    });
  });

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
        {
          ts: Date.UTC(2026, 3, 17, 8, 0, 0),
          cameraId: 'cam-a',
          floorId: 'floor-a',
          zoneName: 'Zone A',
          peopleCount: 10,
        },
        {
          ts: Date.UTC(2026, 3, 17, 8, 30, 0),
          cameraId: 'cam-a',
          floorId: 'floor-a',
          zoneName: 'Zone A',
          peopleCount: 14,
        },
        {
          ts: Date.UTC(2026, 3, 17, 9, 0, 0),
          cameraId: 'cam-b',
          floorId: 'floor-a',
          zoneName: 'Zone A',
          peopleCount: 20,
        },
        {
          ts: Date.UTC(2026, 3, 17, 10, 15, 0),
          cameraId: 'cam-c',
          floorId: 'floor-b',
          zoneName: 'Zone B',
          peopleCount: 30,
        },
        {
          ts: Date.UTC(2026, 3, 17, 12, 15, 0),
          cameraId: 'cam-a',
          floorId: 'floor-a',
          zoneName: 'Zone A',
          peopleCount: 40,
        },
        {
          ts: Date.UTC(2026, 3, 17, 14, 0, 0),
          cameraId: 'cam-a',
          floorId: 'floor-a',
          zoneName: 'Zone A',
          peopleCount: 999,
        },
      ],
      previousEvents: [
        {
          ts: Date.UTC(2026, 3, 17, 2, 15, 0),
          cameraId: 'cam-a',
          floorId: 'floor-a',
          zoneName: 'Zone A',
          peopleCount: 5,
        },
        {
          ts: Date.UTC(2026, 3, 17, 3, 15, 0),
          cameraId: 'cam-b',
          floorId: 'floor-a',
          zoneName: 'Zone A',
          peopleCount: 5,
        },
        {
          ts: Date.UTC(2026, 3, 17, 6, 15, 0),
          cameraId: 'cam-c',
          floorId: 'floor-b',
          zoneName: 'Zone B',
          peopleCount: 20,
        },
        {
          ts: Date.UTC(2026, 3, 17, 7, 15, 0),
          cameraId: 'cam-c',
          floorId: 'floor-b',
          zoneName: 'Zone B',
          peopleCount: 20,
        },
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
      '12:00',
    ]);
    expect(metrics.hourly[0]).toMatchObject({ count: 12, sampleCount: 2 });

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
        {
          ts: Date.UTC(2026, 3, 17, 10, 0, 0),
          perimeterId: 'entry-a',
          cameraId: 'cam-a',
          agentId: 'floor-1',
          type: 'footfall',
          countIn: 60,
          countOut: 6,
        },
        {
          ts: Date.UTC(2026, 3, 17, 11, 0, 0),
          perimeterId: 'entry-a',
          cameraId: 'cam-a',
          agentId: 'floor-1',
          type: 'footfall',
          countIn: 40,
          countOut: 4,
        },
        {
          ts: Date.UTC(2026, 3, 17, 10, 0, 0),
          perimeterId: 'entry-b',
          cameraId: 'cam-b',
          agentId: 'floor-1',
          type: 'footfall',
          countIn: 60,
          countOut: 8,
        },
        {
          ts: Date.UTC(2026, 3, 17, 11, 0, 0),
          perimeterId: 'entry-b',
          cameraId: 'cam-b',
          agentId: 'floor-1',
          type: 'footfall',
          countIn: 40,
          countOut: 12,
        },
      ],
      perimeterItems: [
        { id: 'zone-a', slug: 'zone-a', label: 'Zone A', cameraId: 'cam-a' },
        { id: 'zone-b', slug: 'zone-b', label: 'Zone B', cameraId: 'cam-b' },
        { id: 'zone-c', slug: 'zone-c', label: 'Zone C', cameraId: 'cam-c' },
      ],
      perimeterEvents: [
        {
          ts: Date.UTC(2026, 3, 17, 10, 15, 0),
          perimeterId: 'zone-a',
          cameraId: 'cam-a',
          agentId: 'floor-1',
          type: 'perimeter',
          count: 30,
        },
        {
          ts: Date.UTC(2026, 3, 17, 11, 15, 0),
          perimeterId: 'zone-a',
          cameraId: 'cam-a',
          agentId: 'floor-1',
          type: 'perimeter',
          count: 70,
        },
        {
          ts: Date.UTC(2026, 3, 17, 10, 15, 0),
          perimeterId: 'zone-b',
          cameraId: 'cam-b',
          agentId: 'floor-1',
          type: 'perimeter',
          count: 50,
        },
        {
          ts: Date.UTC(2026, 3, 17, 11, 15, 0),
          perimeterId: 'zone-b',
          cameraId: 'cam-b',
          agentId: 'floor-1',
          type: 'perimeter',
          count: 50,
        },
        {
          ts: Date.UTC(2026, 3, 17, 10, 15, 0),
          perimeterId: 'zone-c',
          cameraId: 'cam-c',
          agentId: 'floor-1',
          type: 'perimeter',
          count: 10,
        },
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
    expect(metrics.perimeters[0]).toMatchObject({
      avgOccupancy: 50,
      maxOccupancy: 70,
      sampleCount: 2,
    });

    expect(metrics.conversionFunnel).toBeUndefined();
    expect(metrics.avgCaptureRate).toBeUndefined();
    expect(metrics.topConversionStore).toBeUndefined();

    expect(metrics.leaderboards).toEqual({
      byVolume: [
        { name: 'Alpha Entry', entries: 100 },
        { name: 'Beta Entry', entries: 100 },
      ],
      byDensity: [
        { name: 'Zone A', count: 50 },
        { name: 'Zone B', count: 50 },
        { name: 'Zone C', count: 10 },
      ],
      byDwellTime: [],
    });

    expect(metrics.hotColdZones?.hot[0]).toMatchObject({
      perimeterId: 'entry-a',
      flow: 100,
      peakPeriod: '10:00',
      sampleCount: 2,
    });
    expect(metrics.hotColdZones?.cold[0]).toMatchObject({
      perimeterId: 'zone-c',
      flow: 10,
      sampleCount: 1,
    });
    expect(
      [...(metrics.hotColdZones?.hot ?? []), ...(metrics.hotColdZones?.cold ?? [])].every(
        (entry) => entry.sampleCount > 0,
      ),
    ).toBe(true);
  });

  it('keeps missing hourly evidence distinct from an observed zero', () => {
    const window = {
      from: Date.UTC(2026, 3, 17, 10, 0, 0),
      to: Date.UTC(2026, 3, 17, 12, 0, 0),
    };
    const configuredDoor = {
      id: 'main-door',
      slug: 'main-door',
      label: 'Main Door',
      type: 'footfall',
      is_passage: true,
    };

    const missingOccupancy = buildWindowScopedOccupancyMetrics({ window, events: [] });
    const observedZeroOccupancy = buildWindowScopedOccupancyMetrics({
      window,
      events: [
        {
          ts: Date.UTC(2026, 3, 17, 10, 5, 0),
          cameraId: 'cam-a',
          peopleCount: 0,
        },
      ],
    });
    const missingFootfall = buildWindowScopedAnalyticsMetrics({
      window,
      footfallItems: [configuredDoor],
      footfallEvents: [],
      perimeterItems: [],
      perimeterEvents: [],
    });
    const observedZeroFootfall = buildWindowScopedAnalyticsMetrics({
      window,
      footfallItems: [configuredDoor],
      footfallEvents: [
        {
          ts: Date.UTC(2026, 3, 17, 10, 10, 0),
          perimeterId: 'main-door',
          countIn: 0,
          countOut: 0,
        },
      ],
      perimeterItems: [],
      perimeterEvents: [],
    });

    expect(missingOccupancy.hourly).toEqual([]);
    expect(observedZeroOccupancy.hourly).toEqual([
      expect.objectContaining({ label: '10:00', count: 0, sampleCount: 1 }),
    ]);
    expect(missingFootfall.footfall).toMatchObject({
      totalIn: undefined,
      totalOut: undefined,
      netTally: undefined,
      entries: [],
    });
    expect(missingFootfall.hourlyFootfall).toEqual([]);
    expect(observedZeroFootfall.footfall).toMatchObject({
      totalIn: 0,
      totalOut: 0,
      netTally: 0,
      entries: [expect.objectContaining({ sampleCount: 1, totalIn: 0, totalOut: 0 })],
    });
    expect(observedZeroFootfall.hourlyFootfall).toEqual([
      expect.objectContaining({ label: '10:00', count: 0, sampleCount: 1 }),
    ]);
  });
});

it('retains validated stale owner provenance without restoring a reading or incoherent calendar metadata', () => {
  const stale={responseVersion:'operator.fact.v1',contractVersion:2,tenantId:'tenant-a',metric:'area_people_count',unit:'people',calculation:'direct_reading',
    scope:{kind:'named_area',id:'area-a',label:'Area A'},status:'unavailable',value:null,observedAt:'2026-10-02T23:38:30.500Z',
    businessDate:'2026-10-02',timezone:'UTC',timePolicyVersion:1,quality:{state:'stale'},reason:'direct_reading_stale',
    source:{perimeterOrBoundaryIds:['area-a'],methodVersion:'analytics.direct-area.area-a',exactness:'direct_observation'}};
  const read=(fact:unknown)=>normalizeReportOperatorFacts({responseVersion:'operator.site-facts.v1',tenantId:'tenant-a',siteId:'site-a',siteLabel:'Site A',
    reportingTime:{status:'available',ianaTimezone:'UTC',businessDayStartsAt:'00:00',window:{businessDate:'2026-10-04',startInclusive:'2026-10-04T00:00:00.000Z',endExclusive:'2026-10-05T00:00:00.000Z',timezone:'UTC',timePolicyVersion:1}},areas:[fact],boundaries:[]},{tenantId:'tenant-a',siteId:'site-a'}).areas[0].currentPeople;
  const good=read(stale);
  expect(good).toMatchObject({status:'unavailable',value:null,reason:'direct_reading_stale',observedAt:stale.observedAt,
    businessDate:'2026-10-02',timezone:'UTC',timePolicyVersion:1,provenance:{source:stale.source,quality:{state:'stale'}}});
  expect(good).not.toHaveProperty('calculatedAt');expect(good).not.toHaveProperty('dataThrough');
  const malformed=read({...stale,businessDate:'2026-02-31',source:{...stale.source,methodVersion:'',perimeterOrBoundaryIds:['area-a',null]}});
  expect(malformed).toMatchObject({status:'unavailable',value:null,reason:'direct_reading_stale',provenance:{source:null,quality:{state:'stale'}}});
  for(const field of ['businessDate','timezone','timePolicyVersion'])expect(malformed).not.toHaveProperty(field);
  expect(stale.source.perimeterOrBoundaryIds).toEqual(['area-a']);
});
