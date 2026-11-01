import type { ExactCrossingAdapterConfig } from '../operator-first/exact-crossing-bridge-adapter';
import type { ExactCrossingLedger } from '../operator-first/exact-crossing-ledger';
import {
  correctionConfigurationHash,
  MongoOccupancyCorrectionStore,
} from './occupancy-correction.store';
import type {
  OperatorFactConfigurationOwner,
  OperatorFactSiteReader,
} from './operator-fact-site-reader';
import { CrossingCoverageOwner } from './crossing-coverage.owner';
import { SiteEstimateHistoryReader } from './site-estimate-history-reader';

it('folds simultaneous crossings through a zero heartbeat with correction or Topology baseline', async () => {
  const start = '2026-09-25T10:00:00.000Z';
  const eventAt = '2026-09-25T10:00:01.000Z';
  const cutoff = '2026-09-25T10:00:10.000Z';
  const set = {
    id: 'exterior',
    label: 'Exterior',
    assignments: [{ cameraId: 'camera', boundaryId: 'door' }],
    configurationVersion: 'approved-v1',
  };
  const current = {
    metric: 'mall_occupancy_estimate',
    status: 'available',
    value: 12,
    observedAt: cutoff,
    timePolicyVersion: 1,
    scope: { kind: 'site', id: 'site', label: 'Site' },
  };
  const currentReader = {
    current: jest.fn().mockResolvedValue({
      boundaries: [{ boundarySetId: 'exterior', mallOccupancyEstimate: current }],
    }),
  } as unknown as OperatorFactSiteReader;
  const configurationOwner = {
    read: jest.fn().mockResolvedValue({
      authority: {
        tenantId: 'tenant',
        siteId: 'site',
        policy: { version: 1 },
        boundarySets: [set],
      },
      approvals: [
        {
          tenantId: 'tenant',
          siteId: 'site',
          boundarySetId: 'exterior',
          timePolicyVersion: 1,
          completeExteriorCoverage: true,
          nonOverlapping: true,
          assignments: set.assignments,
        },
      ],
    }),
  } as unknown as OperatorFactConfigurationOwner;
  const corrections = {
    latest: jest.fn().mockResolvedValue({
      value: 10,
      effectiveAt: start,
      configurationVersion: correctionConfigurationHash([
        'tenant',
        'site',
        'exterior',
        'approved-v1',
        'site',
        'site',
        [['camera', 'door']],
      ]),
    }),
  } as unknown as MongoOccupancyCorrectionStore;
  corrections.history = jest.fn(async () => {
    const correction = await corrections.latest({ tenantId: 'tenant', siteId: 'site', boundarySetId: 'exterior' });
    return { items: correction ? [correction] : [], truncated: false };
  });
  const ledger = {
    list: jest.fn().mockResolvedValue({
      items: [
        { observedAt: eventAt, entryDelta: 3, exitDelta: 0 },
        { observedAt: eventAt, entryDelta: 0, exitDelta: 1 },
      ],
      nextCursor: null,
    }),
    totals: jest.fn().mockResolvedValue({ acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 }),
  } as unknown as ExactCrossingLedger;
  const coverage = {
    times: jest.fn().mockResolvedValue(['2026-09-25T10:00:02.000Z', cutoff]),
    latest: jest.fn().mockResolvedValue(cutoff),
    read: jest.fn().mockResolvedValue({ completeThrough: cutoff }),
  } as unknown as CrossingCoverageOwner;
  coverage.contiguousThrough = jest.fn(async (range) => {
    const through = range.toExclusive < cutoff ? range.toExclusive : cutoff;
    return await coverage.read({ ...range, toExclusive: through }) ? through : null;
  });
  const requestCoverage = { latest: coverage.latest, read: coverage.read, times: coverage.times, contiguousThrough: coverage.contiguousThrough };
  const forRead = jest.fn().mockReturnValue(requestCoverage);
  coverage.forRead = forRead;
  const config = {
    contractVersion: 2,
    limits: { maxPageSize: 10, maxAggregateEvents: 10, maxRangeMs: 60_000 },
  } as ExactCrossingAdapterConfig;
  const reader = new SiteEstimateHistoryReader(
    currentReader,
    configurationOwner,
    corrections,
    ledger,
    coverage,
    config,
    () => new Date('2026-09-25T10:00:20.000Z'),
  );
  const result = await reader.read({
    tenantId: 'tenant',
    siteId: 'site',
    from: start,
    to: '2026-09-25T10:00:20.000Z',
    limit: 10,
  });
  expect(result.current).toEqual(current);
  expect(forRead).toHaveBeenCalledTimes(1);
  expect(currentReader.current).toHaveBeenCalledWith({ tenantId: 'tenant', siteId: 'site' }, requestCoverage,
    {ownerSnapshot:expect.objectContaining({authority:expect.objectContaining({tenantId:'tenant',siteId:'site'})}),includeAreas:false});
  expect(configurationOwner.read).toHaveBeenCalledTimes(1);
  expect(result.points).toEqual([
    { observedAt: start, value: 10 },
    { observedAt: eventAt, value: 12 },
    { observedAt: '2026-09-25T10:00:02.000Z', value: 12 },
    { observedAt: cutoff, value: 12 },
  ]);
  expect(result.truncated).toBe(false);
  const sampled = await reader.read({
    tenantId: 'tenant',
    siteId: 'site',
    from: start,
    to: '2026-09-25T10:00:20.000Z',
    limit: 3,
  });
  expect(forRead).toHaveBeenCalledTimes(2);
  expect(sampled).toMatchObject({
    truncated: true,
    points: [
      { observedAt: start, value: 10 },
      { observedAt: eventAt, value: 12 },
      { observedAt: cutoff, value: 12 },
    ],
  });
  expect(
    (await reader.read({ tenantId: 'tenant', siteId: 'site', from: start, to: cutoff, limit: 1 }))
      .points,
  ).toEqual([{ observedAt: cutoff, value: 12 }]);
  expect(
    (
      await reader.read({
        tenantId: 'tenant',
        siteId: 'site',
        from: start,
        to: '2026-09-25T10:00:20.000Z',
        limit: 500,
      })
    ).points,
  ).toEqual(result.points);
  expect((ledger.list as jest.Mock).mock.calls[1][1].pageSize).toBe(10);
  (configurationOwner.read as jest.Mock).mockResolvedValue({
    authority: { tenantId: 'tenant', siteId: 'site', policy: { version: 1 }, boundarySets: [set] },
    approvals: [
      {
        tenantId: 'tenant',
        siteId: 'site',
        boundarySetId: 'exterior',
        timePolicyVersion: 1,
        completeExteriorCoverage: true,
        nonOverlapping: true,
        assignments: set.assignments,
        confirmedAt: start,
        openingBaseline: { value: 10, asOf: start },
      },
    ],
  });
  (corrections.latest as jest.Mock).mockResolvedValue(null);
  expect(
    (
      await reader.read({
        tenantId: 'tenant',
        siteId: 'site',
        from: start,
        to: '2026-09-25T10:00:20.000Z',
        limit: 10,
      })
    ).points,
  ).toEqual(result.points);
  (currentReader.current as jest.Mock).mockResolvedValue({
    boundaries: [{boundarySetId:'exterior',mallOccupancyEstimate:{...current,
      quality:{state:'stale',reason:'crossing_coverage_stale'}}}],
  });
  const retained=await reader.read({tenantId:'tenant',siteId:'site',from:start,
    to:'2026-09-25T10:00:20.000Z',limit:10});
  expect(retained.current).toMatchObject({status:'available',value:current.value,
    observedAt:current.observedAt,quality:{state:'stale'}});
  expect(retained.points).toEqual(result.points);
  (currentReader.current as jest.Mock).mockResolvedValue({
    boundaries: [
      {
        boundarySetId: 'exterior',
        mallOccupancyEstimate: {
          ...current,
          status: 'unavailable',
          value: null,
          observedAt: null,
          reason: 'crossing_coverage_stale',
          quality: { state: 'stale', reason: 'crossing_coverage_stale' },
        },
      },
    ],
  });
  const stopped = await reader.read({
    tenantId: 'tenant',
    siteId: 'site',
    from: start,
    to: '2026-09-25T10:00:20.000Z',
    limit: 10,
  });
  expect(stopped.current.status).toBe('unavailable');
  expect(stopped.points).toEqual(result.points);
  expect(coverage.read as jest.Mock).toHaveBeenCalledWith(
    expect.objectContaining({
      tenantId: 'tenant',
      siteId: 'site',
      fromInclusive: start,
      toExclusive: cutoff,
    }),
  );
  (coverage.read as jest.Mock).mockResolvedValue(null);
  expect(
    (await reader.read({ tenantId: 'tenant', siteId: 'site', from: start, to: cutoff, limit: 10 }))
      .points,
  ).toEqual([]);
});

function segmentedHistory(options: { zero?: boolean; corrections?: boolean; hiddenAt?: string; foreign?: boolean } = {}) {
  const at = (seconds: number) => new Date(Date.parse('2026-09-25T10:00:00.000Z') + seconds * 1000).toISOString();
  const assignments = [{ cameraId: 'camera', boundaryId: 'door' }];
  const configurationVersion = correctionConfigurationHash(['tenant', 'site', 'exterior', 'v1', 'site', 'site', [['camera', 'door']]]);
  const current = { metric: 'mall_occupancy_estimate', status: 'unavailable', value: null, observedAt: null,
    reason: 'crossing_coverage_missing', timePolicyVersion: 1, scope: { kind: 'site', id: 'site', label: 'Site' } };
  const rows = options.zero ? [] : [{ observedAt: at(5), entryDelta: 2, exitDelta: 0 }, { observedAt: at(25), entryDelta: 1, exitDelta: 0 }];
  const read = jest.fn(async () => ({ authority: { tenantId: 'tenant', siteId: 'site', policy: { version: 1 },
    boundarySets: [{ id: 'exterior', assignments, configurationVersion: 'v1' }] }, approvals: [{ tenantId: 'tenant', siteId: 'site',
    boundarySetId: 'exterior', assignments, completeExteriorCoverage: true, nonOverlapping: true, timePolicyVersion: 1,
    confirmedAt: at(0), openingBaseline: { asOf: at(0), value: options.zero ? 0 : 10 } }] }));
  const corrections = { history: jest.fn(async () => ({ items: options.corrections === false ? [] : [
    { configurationVersion: options.foreign ? 'foreign' : configurationVersion, effectiveAt: at(20), recordedAt: at(20), value: options.zero ? 0 : 20 },
    { configurationVersion, effectiveAt: at(40), recordedAt: at(40), value: 0 }],
    truncated: !!options.hiddenAt, ...(options.hiddenAt ? { nextEffectiveAt: options.hiddenAt } : {}) })) };
  const coverage = { forRead: jest.fn(), latest: jest.fn(async () => null), read: jest.fn(),
    contiguousThrough: jest.fn(async (range: { fromInclusive: string; toExclusive: string }) => {
      const interval = [[at(0), at(10)], [at(20), at(30)]].find(([start, end]) => range.fromInclusive >= start && range.fromInclusive < end);
      return interval ? (range.toExclusive < interval[1] ? range.toExclusive : interval[1]) : null;
    }), times: jest.fn(async (range: { fromInclusive: string; toExclusive: string }) => [at(2), at(10), at(22), at(30)]
      .filter((time) => time >= range.fromInclusive && time <= range.toExclusive)) };
  coverage.forRead.mockReturnValue(coverage);
  const ledger = { list: jest.fn(async (_access: unknown, range: { fromInclusive: string; toExclusive: string }) => ({ items: rows.filter((row) => row.observedAt >= range.fromInclusive && row.observedAt < range.toExclusive), nextCursor: null })),
    totals: jest.fn(async (_access: unknown, range: { fromInclusive: string; toExclusive: string }) => ({ acceptedEvents: 0, entryCrossings: rows.filter((row) => row.observedAt >= range.fromInclusive && row.observedAt < range.toExclusive).reduce((sum, row) => sum + row.entryDelta, 0), exitCrossings: 0 })) };
  const reader = new SiteEstimateHistoryReader({ current: async () => ({ boundaries: [{ boundarySetId: 'exterior', mallOccupancyEstimate: current }] }) } as unknown as OperatorFactSiteReader,
    { read } as unknown as OperatorFactConfigurationOwner, corrections as unknown as MongoOccupancyCorrectionStore,
    ledger as unknown as ExactCrossingLedger, coverage as unknown as CrossingCoverageOwner,
    { contractVersion: 2, limits: { maxPageSize: 10, maxAggregateEvents: 1000, maxRangeMs: 60_000 } } as ExactCrossingAdapterConfig, () => new Date(at(50)));
  return { reader, at, current, read, coverage, corrections, ledger, request: { tenantId: 'tenant', siteId: 'site', from: at(0), to: at(50), limit: 500 } };
}

it('keeps independently anchored recorded segments after gaps and corrections on a stopped fresh read', async () => {
  const s = segmentedHistory();
  const result = await s.reader.read(s.request);
  expect(result.current).toEqual(s.current);
  expect(result.points).toEqual([
    { observedAt: s.at(0), value: 10 }, { observedAt: s.at(2), value: 10 }, { observedAt: s.at(5), value: 12 }, { observedAt: s.at(10), value: 12 },
    { observedAt: '2026-09-25T10:00:10.001Z', value: null }, { observedAt: s.at(20), value: 20 }, { observedAt: s.at(22), value: 20 },
    { observedAt: s.at(25), value: 21 }, { observedAt: s.at(30), value: 21 },
  ]);
  expect(result.points.some((point) => point.observedAt >= s.at(40))).toBe(false);
  expect(s.coverage.forRead).toHaveBeenCalledTimes(1);
  expect(s.coverage.contiguousThrough).toHaveBeenCalledTimes(3);
  const sampled = await s.reader.read({ ...s.request, limit: 5 });
  expect(sampled.points).toHaveLength(5);expect(sampled.points.some((point) => point.value === null)).toBe(true);
  expect(sampled.truncated).toBe(true);
  const overflow = await s.reader.read({ ...s.request, limit: 2 });
  expect(overflow.truncated).toBe(true);
  expect(overflow.points).toEqual(result.points.slice(-2));
  const recent = await s.reader.read({ ...s.request, from: s.at(15) });
  expect(recent.points.every((point) => point.observedAt >= s.at(20))).toBe(true);
  for (const response of [result, sampled, recent]) response.points.forEach((point, index) => {
    expect(Date.parse(point.observedAt)).toBeLessThanOrEqual(Date.parse(response.readAt));
    if (index) expect(Date.parse(point.observedAt)).toBeGreaterThan(Date.parse(response.points[index - 1].observedAt));
  });
});

it('separates a correction at the exact prior cutoff with strictly ordered consumer timestamps', async () => {
  const s = segmentedHistory();
  s.coverage.contiguousThrough.mockImplementation(async (range) => range.fromInclusive < s.at(30)
    ? (range.toExclusive < s.at(30) ? range.toExclusive : s.at(30)) : null);
  const adjacent = '2026-09-25T10:00:19.999Z';
  s.coverage.times.mockImplementation(async (range) => [s.at(10), adjacent, s.at(30)]
    .filter((time) => time >= range.fromInclusive && time <= range.toExclusive));
  const result = await s.reader.read(s.request);
  expect(result.truncated).toBe(true);
  expect(result.points.some((point) => point.observedAt === adjacent)).toBe(false);
  expect(result.points).toContainEqual({ observedAt: s.at(20), value: 20 });
  expect(result.points.some((point) => point.value === null && point.observedAt < s.at(20))).toBe(true);
  expect(result.points.filter((point) => point.observedAt === s.at(20))).toHaveLength(1);
  result.points.forEach((point, index) => {
    expect(Date.parse(point.observedAt)).toBeLessThanOrEqual(Date.parse(result.readAt));
    if (index) expect(Date.parse(point.observedAt)).toBeGreaterThan(Date.parse(result.points[index - 1].observedAt));
  });
});

it('retains a real all-zero prefix without extrapolating through a gap or inventing a current zero', async () => {
  const s = segmentedHistory({ zero: true, corrections: false });
  const result = await s.reader.read(s.request);
  expect(result.points).toEqual([{ observedAt: s.at(0), value: 0 }, { observedAt: s.at(2), value: 0 }, { observedAt: s.at(10), value: 0 }]);
  expect(result.current.value).toBeNull();expect(result.current.status).toBe('unavailable');
});

it('stops before an omitted correction and rejects foreign configuration and unauthorized approvals', async () => {
  const s = segmentedHistory({ hiddenAt: '2026-09-25T10:00:26.000Z' });
  const result = await s.reader.read(s.request);
  expect(result.truncated).toBe(true);expect(result.points.at(-1)).toEqual({ observedAt: s.at(26), value: null });
  const foreign = segmentedHistory({ foreign: true });expect((await foreign.reader.read(foreign.request)).points).toEqual([]);
  const denied = segmentedHistory();
  const owner = await denied.read();owner.approvals[0].nonOverlapping = false;denied.read.mockResolvedValue(owner);
  expect((await denied.reader.read(denied.request)).points).toEqual([]);
  expect(denied.corrections.history).not.toHaveBeenCalled();
});

it('nets simultaneous entry and exit before checking a zero baseline', async () => {
  const start = '2026-09-25T10:00:00.000Z';
  const at = '2026-09-25T10:00:01.000Z';
  const cutoff = '2026-09-25T10:00:02.000Z';
  const assignments = [{ cameraId: 'camera', boundaryId: 'door' }];
  const current = {
    metric: 'mall_occupancy_estimate',
    status: 'available',
    value: 0,
    observedAt: cutoff,
    timePolicyVersion: 1,
    scope: { kind: 'site', id: 'site', label: 'Site' },
  };
  const owner = {
    read: async () => ({
      authority: {
        tenantId: 'tenant',
        siteId: 'site',
        policy: { version: 1 },
        boundarySets: [{ id: 'exterior', assignments, configurationVersion: 'v1' }],
      },
      approvals: [
        {
          tenantId: 'tenant',
          siteId: 'site',
          boundarySetId: 'exterior',
          timePolicyVersion: 1,
          completeExteriorCoverage: true,
          nonOverlapping: true,
          assignments,
          confirmedAt: start,
          openingBaseline: { value: 0, asOf: start },
        },
      ],
    }),
  } as unknown as OperatorFactConfigurationOwner;
  const reader = new SiteEstimateHistoryReader(
    {
      current: async () => ({
        boundaries: [{ boundarySetId: 'exterior', mallOccupancyEstimate: current }],
      }),
    } as unknown as OperatorFactSiteReader,
    owner,
    { history: async () => ({ items: [], truncated: false }) } as unknown as MongoOccupancyCorrectionStore,
    {
      list: async () => ({
        items: [
          { observedAt: at, entryDelta: 0, exitDelta: 1 },
          { observedAt: at, entryDelta: 1, exitDelta: 0 },
        ],
        nextCursor: null,
      }),
    } as unknown as ExactCrossingLedger,
    { times: async () => [cutoff] } as unknown as CrossingCoverageOwner,
    {
      contractVersion: 2,
      limits: { maxPageSize: 10, maxAggregateEvents: 10, maxRangeMs: 60_000 },
    } as ExactCrossingAdapterConfig,
    () => new Date('2026-09-25T10:00:03.000Z'),
  );
  expect(
    (await reader.read({ tenantId: 'tenant', siteId: 'site', from: start, to: cutoff, limit: 10 }))
      .points,
  ).toEqual([
    { observedAt: start, value: 0 },
    { observedAt: at, value: 0 },
    { observedAt: cutoff, value: 0 },
  ]);
});

it('reconstructs a bounded recent window after an older approved baseline and day rollover', async () => {
  const baselineAt = '2026-09-20T00:00:00.000Z';
  const from = '2026-09-24T12:00:00.000Z';
  const at = '2026-09-25T01:00:00.000Z';
  const cutoff = '2026-09-25T12:00:00.000Z';
  const assignments = [{ cameraId: 'camera', boundaryId: 'door' }];
  const current = {
    metric: 'mall_occupancy_estimate',
    status: 'available',
    value: 12,
    observedAt: cutoff,
    timePolicyVersion: 1,
    scope: { kind: 'site', id: 'site', label: 'Site' },
  };
  const list = jest.fn().mockResolvedValue({
    items: [
      { observedAt: at, entryDelta: 3, exitDelta: 0 },
      { observedAt: at, entryDelta: 0, exitDelta: 1 },
    ],
    nextCursor: null,
  });
  const currentReader = {
    current: jest.fn().mockResolvedValue({
      boundaries: [{ boundarySetId: 'exterior', mallOccupancyEstimate: current }],
    }),
  } as unknown as OperatorFactSiteReader;
  const coverage = {
    times: jest.fn().mockResolvedValue([cutoff]),
    latest: jest.fn().mockResolvedValue(cutoff),
    read: jest.fn().mockResolvedValue({ completeThrough: cutoff }),
  } as unknown as CrossingCoverageOwner;
  coverage.contiguousThrough = jest.fn(async (range) => {
    const through = range.toExclusive < cutoff ? range.toExclusive : cutoff;
    return await coverage.read({ ...range, toExclusive: through }) ? through : null;
  });
  const totals = jest.fn().mockResolvedValue({
    acceptedEvents: 0,
    entryCrossings: 0,
    exitCrossings: 0,
  });
  let readAt = '2026-09-25T12:00:01.000Z';
  const reader = new SiteEstimateHistoryReader(
    currentReader,
    {
      read: async () => ({
        authority: {
          tenantId: 'tenant',
          siteId: 'site',
          policy: { version: 1 },
          boundarySets: [{ id: 'exterior', assignments, configurationVersion: 'v1' }],
        },
        approvals: [
          {
            tenantId: 'tenant',
            siteId: 'site',
            boundarySetId: 'exterior',
            timePolicyVersion: 1,
            completeExteriorCoverage: true,
            nonOverlapping: true,
            assignments,
            confirmedAt: baselineAt,
            openingBaseline: { value: 10, asOf: baselineAt },
          },
        ],
      }),
    } as unknown as OperatorFactConfigurationOwner,
    { history: async () => ({ items: [], truncated: false }) } as unknown as MongoOccupancyCorrectionStore,
    { list, totals } as unknown as ExactCrossingLedger,
    coverage,
    {
      contractVersion: 2,
      limits: { maxPageSize: 10, maxAggregateEvents: 10, maxRangeMs: 86_400_000 },
    } as ExactCrossingAdapterConfig,
    () => new Date(readAt),
  );
  const result = await reader.read({
    tenantId: 'tenant',
    siteId: 'site',
    from,
    to: cutoff,
    limit: 10,
  });
  expect(list.mock.calls[0][1]).toMatchObject({ fromInclusive: from, toExclusive: cutoff });
  expect(result).toMatchObject({
    current,
    truncated: false,
    points: [
      { observedAt: at, value: 12 },
      { observedAt: cutoff, value: 12 },
    ],
  });
  (currentReader.current as jest.Mock).mockResolvedValue({
    boundaries: [
      {
        boundarySetId: 'exterior',
        mallOccupancyEstimate: {
          ...current,
          status: 'unavailable',
          value: null,
          observedAt: null,
          reason: 'crossing_coverage_stale',
          quality: { state: 'stale', reason: 'crossing_coverage_stale' },
        },
      },
    ],
  });
  const stopped = await reader.read({
    tenantId: 'tenant',
    siteId: 'site',
    from,
    to: cutoff,
    limit: 10,
  });
  expect(stopped.points).toEqual(result.points);
  expect((coverage.read as jest.Mock).mock.calls.length).toBeGreaterThan(1);
  expect(totals).toHaveBeenCalled();
  readAt = '2026-09-26T00:00:01.000Z';
  (currentReader.current as jest.Mock).mockResolvedValue({
    boundaries: [
      {
        boundarySetId: 'exterior',
        mallOccupancyEstimate: {
          ...current,
          status: 'unavailable',
          value: null,
          observedAt: null,
          reason: 'crossing_coverage_missing',
          quality: { state: 'unknown', reason: 'crossing_coverage_missing' },
        },
      },
    ],
  });
  expect(
    (
      await reader.read({
        tenantId: 'tenant',
        siteId: 'site',
        from: '2026-09-25T00:00:01.000Z',
        to: readAt,
        limit: 10,
      })
    ).points,
  ).toEqual(result.points);
  (coverage.latest as jest.Mock).mockResolvedValue(null);
  // A missing latest suffix must not erase an independently qualified earlier prefix.
  expect(
    (
      await reader.read({
        tenantId: 'tenant',
        siteId: 'site',
        from: '2026-09-25T00:00:01.000Z',
        to: readAt,
        limit: 10,
      })
    ).points,
  ).toEqual(result.points);
});


it('preserves recorded zero onset and recovery when sampling a dense history', async () => {
  const s = segmentedHistory({ corrections: false });
  s.coverage.contiguousThrough.mockImplementation(async (range) => range.toExclusive < s.at(30) ? range.toExclusive : s.at(30));
  const base = Date.parse(s.at(0));
  const at = (index: number) => new Date(base + index * 40).toISOString();
  s.coverage.times.mockImplementation(async (range) => Array.from({ length: 600 }, (_, index) => at(index + 1))
    .filter((time) => time >= range.fromInclusive && time <= range.toExclusive));
  const events = [
    { observedAt: at(100), entryDelta: 0, exitDelta: 10 },
    { observedAt: at(300), entryDelta: 3, exitDelta: 0 },
  ];
  s.ledger.list.mockImplementation(async (_access, range) => ({
    items: events.filter((event) => event.observedAt >= range.fromInclusive && event.observedAt < range.toExclusive), nextCursor: null,
  }));
  const result = await s.reader.read(s.request);
  expect(result.truncated).toBe(true);
  expect(result.points).toHaveLength(500);
  expect(result.points).toContainEqual({ observedAt: at(100), value: 0 });
  expect(result.points).toContainEqual({ observedAt: at(300), value: 3 });
  expect(await s.reader.read(s.request)).toEqual(result);
  expect((await s.reader.read({ ...s.request, limit: 1 })).points).toEqual([{ observedAt: s.at(30), value: 3 }]);
});

it('returns a contiguous timestamped suffix when transitions exceed the point budget', async () => {
  const s = segmentedHistory({ corrections: false });
  s.coverage.contiguousThrough.mockImplementation(async (range) => range.toExclusive < s.at(30) ? range.toExclusive : s.at(30));
  const base = Date.parse(s.at(0));
  const at = (index: number) => new Date(base + index * 40).toISOString();
  s.coverage.times.mockImplementation(async (range) => Array.from({ length: 600 }, (_, index) => at(index + 1))
    .filter((time) => time >= range.fromInclusive && time <= range.toExclusive));
  const events = Array.from({ length: 600 }, (_, index) => ({
    observedAt: at(index + 1), entryDelta: index % 2 ? 10 : 0, exitDelta: index % 2 ? 0 : 10,
  }));
  s.ledger.list.mockImplementation(async (_access, range) => ({
    items: events.filter((event) => event.observedAt >= range.fromInclusive && event.observedAt < range.toExclusive), nextCursor: null,
  }));
  // The fixture deliberately exceeds the usual aggregate bound to exercise display overflow.
  const result = await s.reader.read(s.request);
  expect(result.truncated).toBe(true);
  expect(result.points).toHaveLength(500);
  expect(result.points[0].observedAt).toBe(at(102));
  expect(result.points.at(-1)).toEqual({ observedAt: s.at(30), value: 10 });
  expect(result.points.filter((point) => point.value === 0)).toHaveLength(249);
});


it('retains a near-simultaneous one to zero to one transition at its source timestamps', async () => {
  const s = segmentedHistory({ zero: true, corrections: false });
  const owner = await s.read();
  owner.approvals[0].openingBaseline.value = 1;
  s.read.mockResolvedValue(owner);
  s.coverage.contiguousThrough.mockImplementation(async (range) => range.toExclusive < s.at(30) ? range.toExclusive : s.at(30));
  const base = Date.parse(s.at(0));
  const zero = new Date(base + 5000).toISOString();
  const recovery = new Date(base + 5001).toISOString();
  s.coverage.times.mockImplementation(async (range) => Array.from({ length: 600 }, (_, index) => new Date(base + (index + 1) * 40).toISOString())
    .filter((time) => time >= range.fromInclusive && time <= range.toExclusive));
  const events = [
    { observedAt: zero, entryDelta: 0, exitDelta: 1 },
    { observedAt: recovery, entryDelta: 1, exitDelta: 0 },
  ];
  s.ledger.list.mockImplementation(async (_access, range) => ({
    items: events.filter((event) => event.observedAt >= range.fromInclusive && event.observedAt < range.toExclusive), nextCursor: null,
  }));
  const result = await s.reader.read(s.request);
  expect(result.truncated).toBe(true);
  expect(result.points).toHaveLength(500);
  expect(result.points).toContainEqual({ observedAt: zero, value: 0 });
  expect(result.points).toContainEqual({ observedAt: recovery, value: 1 });
  expect((await s.reader.read({ ...s.request, limit: 1 })).points).toEqual([{ observedAt: s.at(30), value: 1 }]);
});

it('keeps the gap separator within an overfull dense transition suffix', async () => {
  const s = segmentedHistory();
  const base = Date.parse(s.at(0));
  const time = (milliseconds: number) => new Date(base + milliseconds).toISOString();
  const rows = [
    ...Array.from({ length: 500 }, (_, index) => ({ observedAt: time(10 + index * 15),
      entryDelta: index % 2 ? 10 : 0, exitDelta: index % 2 ? 0 : 10 })),
    ...Array.from({ length: 100 }, (_, index) => ({ observedAt: time(20010 + index * 60),
      entryDelta: index % 2 ? 20 : 0, exitDelta: index % 2 ? 0 : 20 })),
  ];
  const times = [
    ...Array.from({ length: 300 }, (_, index) => time(20 + index * 25)),
    ...Array.from({ length: 100 }, (_, index) => time(20020 + index * 60)),
  ];
  s.ledger.list.mockImplementation(async (_access, range) => ({
    items: rows.filter((row) => row.observedAt >= range.fromInclusive && row.observedAt < range.toExclusive), nextCursor: null,
  }));
  s.coverage.times.mockImplementation(async (range) => times.filter((at) => at >= range.fromInclusive && at <= range.toExclusive));
  const result = await s.reader.read(s.request);
  expect(result.truncated).toBe(true);
  expect(result.points).toHaveLength(500);
  const gap = result.points.findIndex((point) => point.value === null);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(result.points.length - 1);
  expect(result.points[gap]).toEqual({ observedAt: time(10001), value: null });
  expect(result.points[gap - 1].observedAt).toBe(s.at(10));
  expect(result.points[gap + 1]).toEqual({ observedAt: s.at(20), value: 20 });
  expect((await s.reader.read({ ...s.request, limit: 1 })).points).toEqual([{ observedAt: s.at(30), value: 20 }]);
});
