import type { mongo } from 'mongoose';
import {
  MongoOccupancyCorrectionStore,
  type OccupancyCorrectionInput,
} from './occupancy-correction.store';

function setup() {
  const rows = new Map<string, any>();
  const collection = {
    findOne: jest.fn(async (query: any, options: any) => {
      const matches = [...rows.values()].filter(
        (row) =>
          row._id >= query._id.$gte &&
          row._id < query._id.$lt &&
          (!query.correctionId || row.correctionId === query.correctionId),
      );
      if (options.sort) matches.sort((a, b) => b._id.localeCompare(a._id));
      return matches[0] ?? null;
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
});
