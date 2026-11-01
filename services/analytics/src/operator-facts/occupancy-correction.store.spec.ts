import type { mongo } from 'mongoose';
import {
  MongoOccupancyCorrectionStore,
  type OccupancyCorrectionInput,
} from './occupancy-correction.store';

function setup() {
  const rows = new Map<string, any>();
  const matches = (row: any, query: any) => row._id >= query._id.$gte && row._id < query._id.$lt &&
    (!query.correctionId || row.correctionId === query.correctionId) &&
    (!query.configurationVersion || row.configurationVersion === query.configurationVersion) &&
    (!query.effectiveAt?.$lte || row.effectiveAt <= query.effectiveAt.$lte) &&
    (!query.effectiveAt?.$gt || row.effectiveAt > query.effectiveAt.$gt);
  const collection = {
    findOne: jest.fn(async (query: any, options: any) => {
      const selected = [...rows.values()].filter((row) => matches(row, query));
      if (options.sort) selected.sort((a, b) => b._id.localeCompare(a._id));
      return selected[0] ?? null;
    }),
    find: jest.fn((query: any) => {
      let selected = [...rows.values()].filter((row) => matches(row, query));
      const cursor: { sort: jest.Mock; limit: jest.Mock; toArray: jest.Mock } = { sort: jest.fn(() => { selected.sort((a, b) => a._id.localeCompare(b._id));return cursor; }),
        limit: jest.fn((limit: number) => { selected = selected.slice(0, limit);return cursor; }),
        toArray: jest.fn(async () => selected) };
      return cursor;
    }),
    insertOne: jest.fn(async (row: any) => {
      if (rows.has(row._id)) throw { code: 11000 };
      rows.set(row._id, { ...row });
      return { acknowledged: true };
    }),
  };
  const store = new MongoOccupancyCorrectionStore(
    collection as unknown as mongo.Collection<any>,
    () => new Date('2026-09-21T12:00:00.000Z'),
  );
  const input: OccupancyCorrectionInput = {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    boundarySetId: 'floor-a',
    correctionId: 'verified-zero-1',
    expectedRevision: 0,
    configurationVersion: 'a'.repeat(64),
    value: 0,
    effectiveAt: '2026-09-21T11:00:00.000Z',
    actor: 'operator-1',
    reason: 'Verified empty',
    evidence: 'Walk-through log 42',
  };
  return { store, input, rows, collection };
}

describe('immutable occupancy corrections', () => {
  it('deduplicates concurrent retries and retains unknown previous balance as null', async () => {
    const s = setup();
    const [a, b] = await Promise.all([
      s.store.append(s.input, null),
      s.store.append(s.input, null),
    ]);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ revision: 1, value: 0, previousBalance: null });
    expect(s.rows.size).toBe(1);
  });
  it('allows one concurrent correction per expected revision and rejects altered retries', async () => {
    const s = setup();
    const results = await Promise.allSettled([
      s.store.append(s.input, 9),
      s.store.append({ ...s.input, correctionId: 'other' }, 9),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(s.rows.size).toBe(1);
    await expect(s.store.append({ ...s.input, value: 5 }, 9)).rejects.toMatchObject({
      code: 'correction_conflict',
    });
  });
  it('preserves revisions, separates tenants and rejects backdated revisions', async () => {
    const s = setup();
    await s.store.append(s.input, 9);
    const next = {
      ...s.input,
      correctionId: 'next',
      expectedRevision: 1,
      value: 7,
      effectiveAt: '2026-09-21T11:30:00.000Z',
    };
    await s.store.append(next, 2);
    expect(s.rows.size).toBe(2);
    expect(await s.store.latest(s.input)).toMatchObject({
      revision: 2,
      value: 7,
      previousBalance: 2,
    });
    expect(await s.store.latest({ ...s.input, tenantId: 'tenant-b' })).toBeNull();
    await expect(
      s.store.append(
        { ...next, correctionId: 'older', expectedRevision: 2, effectiveAt: s.input.effectiveAt },
        7,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('reads the exact predecessor and bounded window, exposing the first hidden correction', async () => {
    const s = setup();
    for (let index = 0; index < 5; index++) await s.store.append({ ...s.input, correctionId: 'c'+index,
      expectedRevision: index, effectiveAt: `2026-09-21T11:${String(index * 10).padStart(2, '0')}:00.000Z`, value: index }, null);
    const range = { configurationVersion: s.input.configurationVersion, fromInclusive: '2026-09-21T11:15:00.000Z',
      toInclusive: '2026-09-21T11:50:00.000Z', limit: 2 };
    const history = await s.store.history(s.input, range);
    expect(history.items.map((item) => item.revision)).toEqual([2, 3, 4]);
    expect(history).toMatchObject({ truncated: true, nextEffectiveAt: '2026-09-21T11:40:00.000Z' });
    expect(s.collection.find).toHaveBeenCalledWith(expect.objectContaining({ configurationVersion: s.input.configurationVersion }),
      expect.objectContaining({ maxTimeMS: 3000, readConcern: { level: 'majority' }, readPreference: 'primary' }));
    expect((await s.store.history({ ...s.input, tenantId: 'foreign' }, range)).items).toEqual([]);
    expect((await s.store.history(s.input, { ...range, configurationVersion: 'b'.repeat(64) })).items).toEqual([]);
    await expect(s.store.history(s.input, { ...range, limit: 33 })).rejects.toMatchObject({ code: 'invalid_input' });
    const row = [...s.rows.values()][1];row.tenantId = 'foreign';
    await expect(s.store.history(s.input, range)).rejects.toMatchObject({ code: 'persistence_unavailable' });
  });
});
