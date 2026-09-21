import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import {
  MongoOccupancyCorrectionStore,
  type OccupancyCorrectionInput,
} from './occupancy-correction.store';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const suite = uri ? describe : describe.skip;
suite('occupancy corrections (isolated actual Mongo)', () => {
  const databaseName = `occupancy_correction_test_${randomUUID().replace(/-/g, '')}`;
  let connection: Connection;
  let store: MongoOccupancyCorrectionStore;
  const input: OccupancyCorrectionInput = {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    boundarySetId: 'floor-a',
    correctionId: 'verified-empty',
    expectedRevision: 0,
    configurationVersion: 'a'.repeat(64),
    value: 0,
    effectiveAt: '2026-09-21T11:00:00.000Z',
    actor: 'operator-a',
    reason: 'Verified empty floor',
    evidence: 'Walk-through log 42',
  };
  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri!).hostname))
      throw new Error('Loopback test Mongo required');
    connection = await createConnection(uri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
    }).asPromise();
    store = new MongoOccupancyCorrectionStore(connection.db!.collection('occupancy_corrections'));
  });
  afterAll(async () => {
    if (connection) {
      await connection.dropDatabase();
      await connection.close();
    }
  });
  it('serializes concurrent initialization, deduplicates retries and survives reopening the store', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => store.append(input, null)));
    expect(results.every((result) => result.revision === 1 && result.value === 0)).toBe(true);
    expect(await connection.db!.collection('occupancy_corrections').countDocuments()).toBe(1);
    store = new MongoOccupancyCorrectionStore(connection.db!.collection('occupancy_corrections'));
    expect(await store.latest(input)).toMatchObject({
      correctionId: input.correctionId,
      revision: 1,
      previousBalance: null,
    });
    const competing = await Promise.allSettled(
      ['left', 'right'].map((correctionId) =>
        store.append({ ...input, correctionId, expectedRevision: 1, value: 8 }, 0),
      ),
    );
    expect(competing.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await connection.db!.collection('occupancy_corrections').countDocuments()).toBe(2);
    expect(await store.latest({ ...input, tenantId: 'tenant-b' })).toBeNull();
    await expect(store.append({ ...input, value: 1 }, null)).rejects.toMatchObject({
      code: 'correction_conflict',
    });
  });
});
