import { RecordedCrossingActivityReader } from './recorded-crossing-activity';
import type { ExactCrossingAdapterConfig } from '../operator-first/exact-crossing-bridge-adapter';
import type { OperatorFactConfigurationOwner } from './operator-fact-site-reader';
import type { MongoCrossingProgressStore } from './crossing-progress.store';
import { businessWindowForDate, businessWindowForInstant } from '@veyviz/contracts/dist/operator-facts';

jest.mock('@veyviz/contracts/dist/operator-facts', () => {
  const actual = jest.requireActual('@veyviz/contracts/dist/operator-facts');
  return { ...actual, businessWindowForDate: jest.fn(actual.businessWindowForDate),
    businessWindowForInstant: jest.fn(actual.businessWindowForInstant) };
});

const make = () => {
  const authority = { tenantId: 'tenant', siteId: 'site', siteLabel: 'Place', policy: {
    contractVersion: 'site.business-time.v1', tenantId: 'tenant', siteId: 'site', version: 1,
    ianaTimezone: 'Asia/Kolkata', businessDayStartsAt: '07:00', boundaryDisambiguation: 'reject',
    source: 'admin_confirmed', effectiveFrom: '2026-10-28T00:00:00.000Z', confirmedBy: 'admin',
  }, areas: [], boundarySets: [{ id: 'site:site', label: 'Place', scope: { kind: 'site', id: 'site', label: 'Place' }, assignments: [{ cameraId: 'camera', boundaryId: 'door' }] }] };
  const approval = { tenantId: 'tenant', siteId: 'site', boundarySetId: 'site:site', completeExteriorCoverage: true,
    nonOverlapping: true, timePolicyVersion: 1, assignments: [{ cameraId: 'camera', boundaryId: 'door' }] };
  const owner = { read: jest.fn(async () => ({ authority, approvals: [approval] })) };
  let rows = [{ observedAt: '2026-10-30T06:15:00.000Z', entryDelta: 3, exitDelta: 1 }];
  let complete = false;
  const progress = { latest: jest.fn(async () => '2026-10-30T13:00:00.000Z'), recorded: jest.fn(async (_access: unknown, range: { fromInclusive: string; toExclusive: string }) => ({
    completeThrough: range.toExclusive, observationSequence: 1, complete,
    records: rows.filter(row => row.observedAt >= range.fromInclusive && row.observedAt < range.toExclusive),
  })) };
  const config = { contractVersion: 2, limits: { maxAssignments: 10, maxRangeMs: 86400000, maxAggregateEvents: 100 },
    assignments: [{ tenantId: 'tenant', publisherId: 'publisher', publisherGeneration: 'generation', canonicalCameraId: 'camera', boundaryId: 'door', allowedContractVersions: [2] }] } as ExactCrossingAdapterConfig;
  return { authority, approval, owner, progress, config, setRows: (next: typeof rows) => { rows = next; }, setComplete: (value: boolean) => { complete = value; },
    reader: new RecordedCrossingActivityReader(owner as unknown as OperatorFactConfigurationOwner,
      progress as unknown as MongoCrossingProgressStore, config, () => new Date('2026-10-30T13:00:00.000Z')) };
};
const request = { tenantId: 'tenant', siteId: 'site', allowedCameraIds: ['camera'] };

it('returns separately named recorded counts and local reporting-hour buckets without asserting full coverage', async () => {
  const f = make(), result = await f.reader.read(request);
  expect(result).toMatchObject({ responseVersion: 'analytics.recorded-crossings.v1', status: 'available',
    entries: 3, exits: 1, coverage: 'partial', fromInclusive: '2026-10-30T01:30:00.000Z', observedAt: '2026-10-30T13:00:00.000Z',
    buckets: [{ fromInclusive: '2026-10-30T05:30:00.000Z', toExclusive: '2026-10-30T06:30:00.000Z', label: '11:00', entries: 3, exits: 1 }] });
  expect(f.progress.recorded.mock.calls[0][0]).toMatchObject({ tenantId: 'tenant', publisherId: 'publisher', activeProducerGeneration: 'generation' });
});
it('distinguishes an observed zero from no observations', async () => {
  const f = make(); f.setComplete(true); f.setRows([{ observedAt: '2026-10-30T06:15:00.000Z', entryDelta: 0, exitDelta: 0 }]);
  expect(await f.reader.read(request)).toMatchObject({ status: 'available', entries: 0, exits: 0, coverage: 'complete' });
  f.setRows([]); expect(await f.reader.read(request)).toMatchObject({ status: 'unavailable', reason: 'no_recorded_crossings' });
});
it('retains saved observations after the source stops', async () => {
  const f = make(); f.progress.latest.mockResolvedValue('2026-10-30T07:00:00.000Z');
  expect(await f.reader.read(request)).toMatchObject({ status: 'available', entries: 3, exits: 1, observedAt: '2026-10-30T07:00:00.000Z' });
});
it('denies wrong tenant, wrong site, restricted cameras and overlapping boundary assignments', async () => {
  for (const mutate of [(f: ReturnType<typeof make>) => { f.authority.tenantId = 'other'; },
    (f: ReturnType<typeof make>) => { f.authority.siteId = 'other'; },
    (f: ReturnType<typeof make>) => { f.approval.tenantId = 'other'; },
    (f: ReturnType<typeof make>) => { f.approval.nonOverlapping = false; },
    (f: ReturnType<typeof make>) => { f.authority.boundarySets[0].assignments.push({ cameraId: 'camera', boundaryId: 'door' }); }]) {
    const f = make(); mutate(f); expect(await f.reader.read(request)).toMatchObject({ status: 'unavailable' }); expect(f.progress.recorded).not.toHaveBeenCalled();
  }
  const f = make(); expect(await f.reader.read({ ...request, allowedCameraIds: [] })).toMatchObject({ status: 'unavailable' });
});
it('fails closed on missing or rejected source receipts and excessive work', async () => {
  const f = make(); f.progress.recorded.mockResolvedValueOnce(null as never);
  expect(await f.reader.read(request)).toMatchObject({ status: 'unavailable', reason: 'recorded_evidence_unavailable' });
  f.config.limits.maxAggregateEvents = 0;
  expect(await f.reader.read(request)).toMatchObject({ status: 'unavailable', reason: 'recorded_history_limit' });
});
it('reads longer selections in bounded slices and never requests history before the saved policy', async () => {
  const f = make(); const result = await f.reader.read(request, 'week');
  expect(result).toMatchObject({ status: 'available', entries: 3, exits: 1, coverage: 'partial', fromInclusive: '2026-10-28T00:00:00.000Z' });
  expect(f.progress.recorded.mock.calls.length).toBe(3);
  for (const [,range] of f.progress.recorded.mock.calls) expect(Date.parse(range.toExclusive)-Date.parse(range.fromInclusive)).toBeLessThanOrEqual(86400000);
});

it.each(['day', 'week', 'month'])('buckets 6500 verified observations for %s with calendar work bounded by selected days', async range => {
  const f = make(); f.config.limits.maxAggregateEvents = 7000;
  const from = Date.parse(range === 'day' ? '2026-10-30T01:30:00.000Z' : '2026-10-28T00:00:00.000Z');
  const to = Date.parse('2026-10-30T13:00:00.000Z');
  const rows = Array.from({ length: 6500 }, (_, index) => ({
    observedAt: new Date(from + Math.floor(index * (to - from) / 6500)).toISOString(),
    entryDelta: index % 4, exitDelta: index % 3,
  }));
  f.setRows(rows); f.setComplete(true);
  jest.mocked(businessWindowForDate).mockClear(); jest.mocked(businessWindowForInstant).mockClear();
  const result = await f.reader.read(request, range);
  expect(result).toMatchObject({ status: 'available', entries: 9750, exits: 6499,
    fromInclusive: new Date(from).toISOString(), coverage: range === 'day' ? 'complete' : 'partial' });
  if (result.status !== 'available') throw new Error('Expected recorded history');
  expect(result.buckets.reduce((sum, bucket) => sum + bucket.entries, 0)).toBe(9750);
  expect(result.buckets.reduce((sum, bucket) => sum + bucket.exits, 0)).toBe(6499);
  expect(result.buckets.every(bucket => bucket.fromInclusive >= result.fromInclusive && bucket.toExclusive <= result.toExclusive)).toBe(true);
  expect(businessWindowForInstant).toHaveBeenCalledTimes(1);
  expect(businessWindowForDate).toHaveBeenCalledTimes(range === 'day' ? 0 : range === 'week' ? 7 : 30);
});
