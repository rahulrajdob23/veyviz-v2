import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import {
  EXACT_CROSSING_COLLECTION,
  ExactCrossingLedger,
  type CrossingInput,
  type CrossingWriterAccess,
  type CrossingLedgerDocument,
} from './exact-crossing-ledger';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const suite = uri ? describe : describe.skip;

suite('exact message transactions (actual isolated loopback Mongo)', () => {
  const databaseName = `operator_first_recovery_test_${randomUUID().replace(/-/g, '')}`;
  let connection: Connection;
  let ledger: ExactCrossingLedger;
  const limits = {
    maxIdentityBytes: 512,
    maxAssignments: 10,
    maxRangeMs: 86400000,
    maxPageSize: 100,
    maxAggregateEvents: 1000,
    queryTimeoutMs: 3000,
  };
  const access: CrossingWriterAccess = {
    tenantId: 'isolated-customer',
    publisherId: 'fixture',
    activeProducerGeneration: 'generation-1',
    allowedContractVersions: [1],
    cameraId: 'camera-1',
    boundaryId: 'east',
  };
  function item(id: string, delta = 3) {
    const event: CrossingInput = {
      tenantId: access.tenantId,
      publisherId: access.publisherId,
      producerGeneration: access.activeProducerGeneration,
      contractVersion: 1,
      eventFamily: 'crossing',
      sourceEventId: id,
      cameraId: access.cameraId,
      boundaryId: access.boundaryId,
      observedAt: '2026-09-05T12:00:00.000Z',
      entryDelta: delta,
      exitDelta: 0,
    };
    return { access, event };
  }
  const collection = () =>
    connection.db!.collection<CrossingLedgerDocument>(EXACT_CROSSING_COLLECTION);

  beforeAll(async () => {
    const target = new URL(uri!);
    if (
      target.protocol !== 'mongodb:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    )
      throw new Error('Explicit loopback Mongo URI required');
    connection = await createConnection(uri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
    }).asPromise();
    ledger = ExactCrossingLedger.fromConnection(connection, databaseName, limits);
    await ledger.ensureQueryIndex();
    await ledger.verifyTransactions();
  }, 15000);
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (!connection) return;
    try {
      if (
        connection.db?.databaseName === databaseName &&
        /^operator_first_recovery_test_[a-f0-9]{32}$/.test(databaseName)
      )
        await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  });

  it('commits no durable prefix when a later item conflicts and replays the eventual complete message', async () => {
    await ledger.acceptBatch([item('conflict-second')]);
    await expect(
      ledger.acceptBatch([item('conflict-first'), item('conflict-second', 4)]),
    ).rejects.toMatchObject({ code: 'content_conflict' });
    expect(await collection().countDocuments({ sourceEventId: 'conflict-first' })).toBe(0);
    const batch = [item('conflict-first'), item('conflict-second')];
    await ledger.acceptBatch(batch);
    await ledger.acceptBatch(batch);
    expect(
      await collection().countDocuments({
        sourceEventId: { $in: batch.map(({ event }) => event.sourceEventId) },
      }),
    ).toBe(2);
  });

  it('rolls back actual earlier Mongo inserts when a later insert fails', async () => {
    const target = collection();
    const insert = target.insertOne.bind(target);
    jest
      .spyOn(target, 'insertOne')
      .mockImplementationOnce(insert)
      .mockRejectedValueOnce(new Error('fault after first insert'));
    const faulted = new ExactCrossingLedger(target, limits, undefined, () =>
      connection.startSession(),
    );
    await expect(
      faulted.acceptBatch([item('write-failure-first'), item('write-failure-second')]),
    ).rejects.toMatchObject({ code: 'persistence_unavailable' });
    expect(await collection().countDocuments({ sourceEventId: /^write-failure-/ })).toBe(0);
  });

  it('resolves an ambiguous post-commit failure by replay without another delta', async () => {
    const session = await connection.startSession();
    const commit = session.commitTransaction.bind(session);
    jest.spyOn(session, 'commitTransaction').mockImplementation(async () => {
      await commit();
      throw new Error('commit response lost');
    });
    const faulted = new ExactCrossingLedger(collection(), limits, undefined, async () => session);
    const batch = [item('ambiguous-first'), item('ambiguous-second')];
    await expect(faulted.acceptBatch(batch)).rejects.toMatchObject({
      code: 'persistence_unavailable',
    });
    expect(await collection().countDocuments({ sourceEventId: /^ambiguous-/ })).toBe(2);
    await ledger.acceptBatch(batch);
    expect(await collection().countDocuments({ sourceEventId: /^ambiguous-/ })).toBe(2);
  });

  it('keeps competing whole-message writers exact and a stale changed replay denied', async () => {
    const fresh = ExactCrossingLedger.fromConnection(connection, databaseName, limits);
    const batch = [item('competing-first'), item('competing-second')];
    const results = await Promise.allSettled([ledger.acceptBatch(batch), fresh.acceptBatch(batch)]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    // A transient write conflict stays pending and is retried by a consumer.
    await ledger.acceptBatch(batch);
    await fresh.acceptBatch(batch);
    expect(await collection().countDocuments({ sourceEventId: /^competing-/ })).toBe(2);
    await expect(
      fresh.acceptBatch([item('competing-first', 99), item('competing-second')]),
    ).rejects.toMatchObject({ code: 'content_conflict' });
    expect(await collection().countDocuments({ sourceEventId: /^competing-/ })).toBe(2);
  });

  it('does not create zero crossings and rolls back an earlier item before a zero replay conflict', async () => {
    await ledger.acceptBatch([item('zero-only', 0)]);
    expect(await collection().countDocuments({ sourceEventId: 'zero-only' })).toBe(0);
    await ledger.acceptBatch([item('zero-conflict')]);
    await expect(
      ledger.acceptBatch([item('zero-prefix'), item('zero-conflict', 0)]),
    ).rejects.toMatchObject({ code: 'content_conflict' });
    expect(await collection().countDocuments({ sourceEventId: 'zero-prefix' })).toBe(0);
  });
});
