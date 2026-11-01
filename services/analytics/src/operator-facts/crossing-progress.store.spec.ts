import { mongo } from 'mongoose';
import { historyRequestProfile } from './history-request-profile';
import {
  MongoCrossingProgressStore,
  type CrossingProgressInput,
} from './crossing-progress.store';
import type {
  CrossingInput, CrossingLedgerLimits, CrossingWriterAccess, ExactCrossingLedger,
} from '../operator-first/exact-crossing-ledger';

const access: CrossingWriterAccess = {
  tenantId: 'tenant', publisherId: 'publisher', activeProducerGeneration: 'boot-1',
  cameraId: 'camera', boundaryId: 'exterior', allowedContractVersions: [2],
};
const limits: CrossingLedgerLimits = {
  maxIdentityBytes: 256, maxAssignments: 10, maxRangeMs: 3600000,
  maxPageSize: 10, maxAggregateEvents: 10, queryTimeoutMs: 1000,
};
const event = (sequence: number): CrossingInput => ({
  tenantId: access.tenantId, publisherId: access.publisherId,
  producerGeneration: access.activeProducerGeneration, contractVersion: 2,
  eventFamily: 'crossing', sourceEventId: `event-${sequence}`,
  cameraId: access.cameraId, boundaryId: access.boundaryId,
  observedAt: `2026-09-25T10:00:0${sequence}.000Z`, entryDelta: 1, exitDelta: 0,
});
const input = (sequence: number): CrossingProgressInput => ({
  observationSequence: sequence,
  progress: {
    processedFrom: '2026-09-25T10:00:00.000Z',
    completeThrough: `2026-09-25T10:00:0${sequence + 1}.000Z`,
    unknownIntervals: [],
  },
});

it('validates optional issued configuration provenance without changing legacy progress input', () => {
  const store = new MongoCrossingProgressStore({} as never, {} as never, limits);
  const issuedConfiguration = { calibrationVersion: 1, projectionSeq: 1, geometryId: access.boundaryId,
    geometryRevisionId: 'geometry-v1', measurementBindingId: 'binding', bindingRevisionId: 'binding-v1',
    bindingHash: `sha256:${'a'.repeat(64)}` };
  expect(() => store.validate(event(1), input(1))).not.toThrow();
  expect(() => store.validate(event(1), { ...input(1), issuedConfiguration })).not.toThrow();
  for (const change of [{ calibrationVersion: 0 }, { projectionSeq: Number.MAX_SAFE_INTEGER + 1 },
    { geometryId: 'other-boundary' }, { geometryRevisionId: '' }, { bindingHash: 'not-a-hash' },
    { measurementBindingId: ' x ' }, { extraAuthority: 'forged' }]) {
    expect(() => store.validate(event(1), { ...input(1), issuedConfiguration: { ...issuedConfiguration, ...change } }))
      .toThrow('Invalid crossing progress');
  }
});

describe('request-local exact raw gap deduplication', () => {
  type Snapshot = { rows: { progress: { unknownIntervals: unknown[] } }[];
    gaps?: { from: number; to: number }[] | null };
  const snapshot = (gaps: unknown[]): Snapshot => ({ rows: [{ progress: { unknownIntervals: gaps } }] });
  const gapReader = () => new MongoCrossingProgressStore({} as never, {} as never, limits) as unknown as {
    gaps(value: Snapshot): { from: number; to: number }[] | null;
  };
  const first = { fromInclusive: '2026-09-25T10:00:03.000Z', toExclusive: '2026-09-25T10:00:04.000Z' };
  const backward = { fromInclusive: '2026-09-25T10:00:00.000Z', toExclusive: '2026-09-25T10:00:01.000Z' };

  it('parses each exact gap pair once while retaining backward disclosures and request isolation', () => {
    const expected = [first, backward].map(gap => ({ from: Date.parse(gap.fromInclusive), to: Date.parse(gap.toExclusive) }));
    const parse = jest.spyOn(Date, 'parse'), owner = gapReader();
    const request = snapshot([first, { ...first }, backward, { ...backward }, { ...first }]);
    try {
      const result = owner.gaps(request);
      expect(result).toEqual(expected); expect(parse).toHaveBeenCalledTimes(4);
      expect(owner.gaps(request)).toBe(result); expect(parse).toHaveBeenCalledTimes(4);
      expect(owner.gaps(snapshot([first, backward]))).toEqual(expected);
      expect(parse).toHaveBeenCalledTimes(8);
    } finally { parse.mockRestore(); }
  });

  it.each([
    ['missing', undefined], ['null', null],
    ['number', { ...first, fromInclusive: 123 }],
    ['alternative milliseconds', { ...first, fromInclusive: first.fromInclusive.replace('.000Z', '.00Z') }],
    ['alternative timezone', { ...first, toExclusive: first.toExclusive.replace('Z', '+00:00') }],
    ['impossible date', { ...first, fromInclusive: '2026-02-30T10:00:03.000Z' }],
    ['empty interval', { ...first, toExclusive: first.fromInclusive }],
    ['reversed interval', { fromInclusive: first.toExclusive, toExclusive: first.fromInclusive }],
  ])('never masks an invalid %s pair after an already valid duplicate', (_name, invalid) => {
    const owner = gapReader(), request = snapshot([first, { ...first }, invalid]);
    expect(owner.gaps(request)).toBeNull();
    request.rows[0].progress.unknownIntervals = [first];
    expect(owner.gaps(request)).toBeNull();
  });

  it('checks both raw types before deduplication or serialization', () => {
    const toJSON = jest.fn(() => first.fromInclusive);
    expect(gapReader().gaps(snapshot([first, { ...first, fromInclusive: { toJSON } }]))).toBeNull();
    expect(toJSON).not.toHaveBeenCalled();
    expect(gapReader().gaps(snapshot([first, { ...first, toExclusive: 123 }]))).toBeNull();
  });
});

it('keeps progress unknown across sequence gaps, unknown intervals and extra ledger events', async () => {
  const rows = new Map<string, Record<string, unknown>>();
  const collection = {
    findOne: async ({ _id }: { _id: string }) => rows.get(_id) ?? null,
    insertOne: async (row: Record<string, unknown>) => { rows.set(row._id as string, row); },
    updateOne: async () => undefined,
    find: ({ _id }: { _id: { $gte?: string; $gt?: string; $lt: string } }) => ({
      sort: ({ _id: direction }: { _id: number }) => ({
        limit: (count: number) => ({ toArray: async () => [...rows.values()]
          .filter((row) => (!_id.$gte || String(row._id) >= _id.$gte) &&
            (!_id.$gt || String(row._id) > _id.$gt) && String(row._id) < _id.$lt)
          .sort((a, b) => direction * String(a._id).localeCompare(String(b._id)))
          .slice(0, count) }),
      }),
    }),
  } as unknown as mongo.Collection;
  let extra = 0, badReceipt = false;
  let appendOnVerify: (() => Promise<void>) | undefined;
  const ledger = {
    verifyObservationReceipts: jest.fn(async () => {
      await appendOnVerify?.();
      return !badReceipt;
    }),
    totals: async (_reader: unknown, range: { fromInclusive: string; toExclusive: string }) => {
      const count = event(1).observedAt >= range.fromInclusive && event(1).observedAt < range.toExclusive ? 1 : 0;
      return { acceptedEvents: count + extra, entryCrossings: count + extra, exitCrossings: 0 };
    },
  } as unknown as ExactCrossingLedger;
  const scans = jest.spyOn(collection, 'find');
  const store = new MongoCrossingProgressStore(collection as never, ledger, limits);
  const session = {} as mongo.ClientSession;
  const range = { fromInclusive: '2026-09-25T10:00:00.000Z', toExclusive: '2026-09-25T10:00:03.000Z' };
  await store.accept(access, { ...event(2), entryDelta: 0 }, input(2), session, 'site');
  expect(await store.read(access, range, 'site')).toBeNull();
  await store.accept(access, event(1), input(1), session, 'site');
  await store.accept(access, { ...event(2), entryDelta: 0 }, input(2), session, 'site');
  await store.accept(access, event(1), input(1), session, 'site');
  expect(rows.size).toBe(2);
  expect(await store.read(access, range, 'site')).toMatchObject({ observationSequence: 2 });
  expect(await store.read(access, range, 'other-site')).toBeNull();
  expect(await store.recorded(access, range, 'other-site')).toBeNull();
  expect((await store.recorded(access, range, 'site'))?.records).toHaveLength(2);
  expect(ledger.verifyObservationReceipts).toHaveBeenCalledWith(access,expect.arrayContaining([
    expect.objectContaining({entryDelta:0,exitDelta:0}),
  ]));
  await expect(store.accept(access, { ...event(1), entryDelta: 2 }, input(1), session, 'site'))
    .rejects.toThrow('Conflicting crossing progress');
  extra = 1;
  expect(await store.read(access, range, 'site')).toBeNull();
  expect(await store.recorded(access, range, 'site')).toBeNull();
  extra = 0;
  const unknown = input(3);
  await expect(store.accept(access, {
    ...event(3), observedAt: '2026-09-25T10:00:02.500Z', entryDelta: 0,
  }, unknown, session, 'site')).rejects.toThrow('Crossing progress sequence or time gap');
  unknown.progress.unknownIntervals = [{
    fromInclusive: '2026-09-25T10:00:03.000Z', toExclusive: '2026-09-25T10:00:04.000Z',
  }];
  await store.accept(access, { ...event(3), entryDelta: 0 }, unknown, session, 'site');
  expect(await store.read(access, { ...range, toExclusive: '2026-09-25T10:00:04.000Z' }, 'site'))
    .toBeNull();
  const recorded = await store.recorded(access, { ...range, toExclusive: '2026-09-25T10:00:04.000Z' }, 'site');
  expect(recorded).toMatchObject({ complete: false });
  expect(recorded?.records.reduce((sum, row) => sum + row.entryDelta, 0)).toBe(1);
  expect((await store.recorded(access, { fromInclusive: '2026-09-25T10:00:02.000Z', toExclusive: '2026-09-25T10:00:03.000Z' }, 'site'))?.records).toEqual([{ observedAt: '2026-09-25T10:00:02.000Z', entryDelta: 0, exitDelta: 0 }]);
  // A later gap cannot invalidate an earlier range whose exclusive end touches the gap.
  expect(await store.read(access, range, 'site')).toMatchObject({ observationSequence: 3 });
  expect(await store.latest(access, 'site')).toBeNull();
  const recovered = input(4);
  recovered.progress.unknownIntervals = unknown.progress.unknownIntervals;
  await store.accept(access, { ...event(4), entryDelta: 0 }, recovered, session, 'site');
  const suffix = { fromInclusive: '2026-09-25T10:00:04.000Z', toExclusive: '2026-09-25T10:00:05.000Z' };
  expect(await store.contiguousThrough(access, 'site', { ...range, toExclusive: suffix.toExclusive }))
    .toBe(range.toExclusive);
  expect(await store.contiguousThrough(access, 'site', { ...range, fromInclusive: range.toExclusive,
    toExclusive: suffix.toExclusive })).toBeNull();
  expect(await store.contiguousThrough(access, 'site', suffix)).toBe(suffix.toExclusive);
  // The cumulative gap remains saved, but does not overlap this new baseline's range.
  expect(await store.read(access, suffix, 'site')).toMatchObject({ observationSequence: 4 });
  scans.mockClear();
  expect(await store.latest(access, 'site')).toBe(suffix.toExclusive);
  expect(scans).toHaveBeenCalledTimes(1);
  expect(await store.read(access, { ...range, toExclusive: suffix.toExclusive }, 'site')).toBeNull();
  badReceipt = true;
  expect(await store.contiguousThrough(access, 'site', range)).toBeNull();
  expect(await store.read(access, suffix, 'site')).toBeNull();
  expect(await store.latest(access, 'site')).toBeNull();
  badReceipt = false;
  extra = 1;
  expect(await store.read(access, suffix, 'site')).toBeNull();
  extra = 0;
  appendOnVerify = async () => {
    appendOnVerify = undefined;
    await store.accept(access, { ...event(5), entryDelta: 0 }, {
      ...input(5), progress: { ...input(5).progress, unknownIntervals: unknown.progress.unknownIntervals },
    }, session, 'site');
  };
  // An append during verification cannot advance this read's already selected cutoff.
  expect(await store.latest(access, 'site')).toBe(suffix.toExclusive);
  expect(await store.latest(access, 'site')).toBe(input(5).progress.completeThrough);
  const scoped = store.forRead();
  scans.mockClear();
  const verifyReceipts = jest.mocked(ledger.verifyObservationReceipts);
  verifyReceipts.mockClear();
  const phases = jest.spyOn(historyRequestProfile, 'sync');
  const [latest, covered, times] = await Promise.all([
    scoped.latest(access, 'site'),
    scoped.read(access, suffix, 'site'),
    scoped.times(access, 'site', suffix),
  ]);
  expect(latest).toBe(input(5).progress.completeThrough);
  expect(covered).toMatchObject({ observationSequence: 5 });
  expect(times).toContain(suffix.toExclusive);
  expect(scans).toHaveBeenCalledTimes(1);
  expect(verifyReceipts).toHaveBeenCalledTimes(1);
  expect(phases.mock.calls.filter(([name]) => name === 'progress_validation_hash')).toHaveLength(1);
  expect(phases.mock.calls.filter(([name]) => name === 'progress_range_fold')).toHaveLength(2);
  phases.mockRestore();
  expect(await scoped.read(access, { ...range, toExclusive: latest! }, 'site')).toBeNull();
  expect(await scoped.latest({ ...access, tenantId: 'other-tenant' }, 'site')).toBeNull();
  expect(await scoped.latest({ ...access, activeProducerGeneration: 'other-boot' }, 'site')).toBeNull();
  expect(await scoped.latest(access, 'other-site')).toBeNull();
  expect(scans).toHaveBeenCalledTimes(4);
  extra = 1;
  expect(await scoped.read(access, suffix, 'site')).toBeNull();
  extra = 0;
  // A later publisher omission cannot erase an earlier immutable unknown interval.
  await store.accept(access, { ...event(6), entryDelta: 0 }, input(6), session, 'site');
  expect(await store.forRead().read(access, { ...range, toExclusive: input(6).progress.completeThrough }, 'site')).toBeNull();
  expect(await scoped.latest(access, 'site')).toBe(input(5).progress.completeThrough);
  expect(await store.forRead().latest(access, 'site')).toBe(input(6).progress.completeThrough);
  const retry = store.forRead();
  scans.mockImplementationOnce(() => ({
    sort: () => ({ limit: () => ({ toArray: async () => {
      throw new Error('temporary query failure');
    } }) }),
  }) as never);
  await expect(retry.latest(access, 'site')).rejects.toThrow('temporary query failure');
  verifyReceipts.mockRejectedValueOnce(new Error('temporary receipt failure'));
  await expect(retry.latest(access, 'site')).rejects.toThrow('temporary receipt failure');
  expect(await retry.latest(access, 'site')).toBe(input(6).progress.completeThrough);
  const saved = [...rows.entries()].find(([, row]) => row.observationSequence === 2)!;
  rows.delete(saved[0]);
  expect(await store.latest(access, 'site')).toBeNull();
  rows.set(saved[0], saved[1]);
  saved[1].digest = 'tampered';
  expect(await store.contiguousThrough(access, 'site', range)).toBeNull();
  expect(await store.latest(access, 'site')).toBeNull();
  expect(await store.forRead().latest(access, 'site')).toBeNull();
});

it.each([1,2,3])('keeps corrupted progress position %s invalid for that request and revalidates the next request', async position => {
  const rows = new Map<string, Record<string, any>>();
  const collection = {
    findOne: async ({ _id }: { _id: string }) => rows.get(_id) ?? null,
    updateOne: async () => undefined,
    insertOne: async (row: Record<string, any>) => { rows.set(row._id, row); },
    find: ({ _id }: { _id: { $gte?: string; $gt?: string; $lt: string } }) => ({
      sort: ({ _id: direction }: { _id: number }) => ({ limit: (count: number) => ({
        toArray: async () => [...rows.values()].filter(row =>
          (!_id.$gte || row._id >= _id.$gte) && (!_id.$gt || row._id > _id.$gt) && row._id < _id.$lt)
          .sort((a,b) => direction * a._id.localeCompare(b._id)).slice(0,count),
      }) }),
    }),
  } as unknown as mongo.Collection;
  const ledger = {
    verifyObservationReceipts: jest.fn(async () => true),
    totals: jest.fn(async (_access: unknown, range: { fromInclusive: string; toExclusive: string }) => {
      const count = [1,2,3].filter(index => event(index).observedAt >= range.fromInclusive && event(index).observedAt < range.toExclusive).length;
      return { acceptedEvents: count, entryCrossings: count, exitCrossings: 0 };
    }),
  };
  const store = new MongoCrossingProgressStore(collection as never, ledger as unknown as ExactCrossingLedger, limits);
  for (const index of [1,2,3]) await store.accept(access,event(index),input(index),{} as mongo.ClientSession,'site');
  const range = { fromInclusive: input(1).progress.processedFrom, toExclusive: input(3).progress.completeThrough };
  const corrupted = [...rows.values()].find(row => row.observationSequence === position)!;
  const digest = corrupted.digest; corrupted.digest = 'tampered';
  const scoped = store.forRead(), phases = jest.spyOn(historyRequestProfile,'sync');
  expect(await scoped.read(access,range,'site')).toBeNull();
  corrupted.digest = digest;
  expect(await scoped.read(access,range,'site')).toBeNull();
  expect(phases.mock.calls.filter(([name]) => name === 'progress_validation_hash')).toHaveLength(1);
  expect(ledger.verifyObservationReceipts).not.toHaveBeenCalled();
  const fresh = store.forRead();
  expect(await fresh.read(access,range,'site')).toMatchObject({observationSequence:3});
  expect(await fresh.read(access,{...range,toExclusive:input(2).progress.completeThrough},'site')).not.toBeNull();
  expect(await fresh.read(access,{fromInclusive:input(2).progress.completeThrough,toExclusive:range.toExclusive},'site')).not.toBeNull();
  expect(phases.mock.calls.filter(([name]) => name === 'progress_validation_hash')).toHaveLength(2);
  expect(ledger.verifyObservationReceipts).toHaveBeenCalledTimes(1);
  expect(ledger.totals).toHaveBeenCalledTimes(3);
  expect(await fresh.read(access,range,'other-site')).toBeNull();
  expect(await fresh.read(access,range,'site')).toMatchObject({observationSequence:3});
  phases.mockRestore();
});

it('admits a later receipt provisionally and qualifies only after the missing sequence arrives', async () => {
  const rows = new Map<string, Record<string, any>>();
  const collection = {
    findOne: async ({ _id }: { _id: string }) => rows.get(_id) ?? null,
    updateOne: async () => undefined,
    insertOne: async (row: Record<string, any>) => { rows.set(row._id, row); },
    find: ({ _id }: { _id: { $gte?: string; $gt?: string; $lt: string } }) => ({
      sort: ({ _id: direction }: { _id: number }) => ({ limit: (count: number) => ({
        toArray: async () => [...rows.values()].filter((row) =>
          (!_id.$gte || row._id >= _id.$gte) && (!_id.$gt || row._id > _id.$gt) &&
          row._id < _id.$lt).sort((a, b) => direction * a._id.localeCompare(b._id))
          .slice(0, count),
      }) }),
    }),
  } as unknown as mongo.Collection;
  const ledger = {
    verifyObservationReceipts: async () => true,
    totals: async () => ({ acceptedEvents: 3, entryCrossings: 3, exitCrossings: 0 }),
  } as unknown as ExactCrossingLedger;
  const store = new MongoCrossingProgressStore(collection as never, ledger, limits);
  const session = {} as mongo.ClientSession;
  await store.accept(access, event(1), input(1), session, 'site');
  await store.accept(access, event(3), input(3), session, 'site');
  expect(await store.read(access, { fromInclusive: input(1).progress.processedFrom,
    toExclusive: input(3).progress.completeThrough }, 'site')).toBeNull();
  await store.accept(access, event(2), input(2), session, 'site');
  expect(await store.read(access, { fromInclusive: input(1).progress.processedFrom,
    toExclusive: input(3).progress.completeThrough }, 'site'))
    .toMatchObject({ observationSequence: 3 });
});
