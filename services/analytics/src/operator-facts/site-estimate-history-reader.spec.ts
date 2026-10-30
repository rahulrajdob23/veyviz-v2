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
  const requestCoverage = { latest: coverage.latest, read: coverage.read, times: coverage.times };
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
  expect(currentReader.current).toHaveBeenCalledWith({ tenantId: 'tenant', siteId: 'site' }, requestCoverage);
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
    { latest: async () => null } as unknown as MongoOccupancyCorrectionStore,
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
    { latest: async () => null } as unknown as MongoOccupancyCorrectionStore,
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
  ).toEqual([]);
});
