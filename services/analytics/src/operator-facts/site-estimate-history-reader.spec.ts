import type { ExactCrossingAdapterConfig } from '../operator-first/exact-crossing-bridge-adapter';
import type { ExactCrossingLedger } from '../operator-first/exact-crossing-ledger';
import { correctionConfigurationHash, MongoOccupancyCorrectionStore } from './occupancy-correction.store';
import type { OperatorFactConfigurationOwner, OperatorFactSiteReader } from './operator-fact-site-reader';
import { CrossingCoverageOwner } from './crossing-coverage.owner';
import { SiteEstimateHistoryReader } from './site-estimate-history-reader';

it('folds simultaneous crossings through a zero heartbeat with correction or Topology baseline', async () => {
  const start = '2026-09-25T10:00:00.000Z';
  const eventAt = '2026-09-25T10:00:01.000Z';
  const cutoff = '2026-09-25T10:00:10.000Z';
  const set = { id: 'exterior', label: 'Exterior', assignments: [
    { cameraId: 'camera', boundaryId: 'door' }], configurationVersion: 'approved-v1' };
  const current = { metric: 'mall_occupancy_estimate', status: 'available', value: 12,
    observedAt: cutoff, timePolicyVersion: 1, scope: { kind: 'site', id: 'site', label: 'Site' } };
  const currentReader = { current: jest.fn().mockResolvedValue({ boundaries: [
    { boundarySetId: 'exterior', mallOccupancyEstimate: current },
  ] }) } as unknown as OperatorFactSiteReader;
  const configurationOwner = { read: jest.fn().mockResolvedValue({
    authority: { tenantId: 'tenant', siteId: 'site', policy: { version: 1 }, boundarySets: [set] },
    approvals: [{ tenantId: 'tenant', siteId: 'site', boundarySetId: 'exterior', timePolicyVersion: 1,
      completeExteriorCoverage: true, nonOverlapping: true, assignments: set.assignments }],
  }) } as unknown as OperatorFactConfigurationOwner;
  const corrections = { latest: jest.fn().mockResolvedValue({
    value: 10, effectiveAt: start,
    configurationVersion: correctionConfigurationHash([
      'tenant', 'site', 'exterior', 'approved-v1', 'site', 'site', [['camera', 'door']],
    ]),
  }) } as unknown as MongoOccupancyCorrectionStore;
  const ledger = { list: jest.fn().mockResolvedValue({ items: [
    { observedAt: eventAt, entryDelta: 3, exitDelta: 0 },
    { observedAt: eventAt, entryDelta: 0, exitDelta: 1 },
  ], nextCursor: null }) } as unknown as ExactCrossingLedger;
  const coverage = { times: jest.fn().mockResolvedValue([
    '2026-09-25T10:00:02.000Z', cutoff,
  ]) } as unknown as CrossingCoverageOwner;
  const config = { contractVersion: 2,
    limits: { maxPageSize: 10, maxAggregateEvents: 10, maxRangeMs: 60_000 },
  } as ExactCrossingAdapterConfig;
  const reader = new SiteEstimateHistoryReader(
    currentReader, configurationOwner, corrections, ledger, coverage, config,
    () => new Date('2026-09-25T10:00:20.000Z'),
  );
  const result = await reader.read({ tenantId: 'tenant', siteId: 'site',
    from: start, to: '2026-09-25T10:00:20.000Z', limit: 10 });
  expect(result.current).toEqual(current);
  expect(result.points).toEqual([
    { observedAt: start, value: 10 },
    { observedAt: eventAt, value: 12 },
    { observedAt: '2026-09-25T10:00:02.000Z', value: 12 },
    { observedAt: cutoff, value: 12 },
  ]);
  expect(result.truncated).toBe(false);
  (configurationOwner.read as jest.Mock).mockResolvedValue({
    authority: { tenantId: 'tenant', siteId: 'site', policy: { version: 1 }, boundarySets: [set] },
    approvals: [{ tenantId: 'tenant', siteId: 'site', boundarySetId: 'exterior',
      timePolicyVersion: 1, completeExteriorCoverage: true, nonOverlapping: true,
      assignments: set.assignments, confirmedAt: start,
      openingBaseline: { value: 10, asOf: start } }],
  });
  (corrections.latest as jest.Mock).mockResolvedValue(null);
  expect((await reader.read({ tenantId: 'tenant', siteId: 'site', from: start,
    to: '2026-09-25T10:00:20.000Z', limit: 10 })).points).toEqual(result.points);
});
