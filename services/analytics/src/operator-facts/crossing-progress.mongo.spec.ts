import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import {
  ExactCrossingLedger,
  type CrossingInput,
  type CrossingWriterAccess,
} from '../operator-first/exact-crossing-ledger';
import { MongoCrossingProgressStore, type CrossingProgressInput } from './crossing-progress.store';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const mongoSuite = uri ? describe : describe.skip;

mongoSuite('crossing progress and exact ledger (isolated local Mongo)', () => {
  const databaseName = `operator_first_progress_test_${randomUUID().replace(/-/g, '')}`;
  const siteId = 'test-site';
  const access: CrossingWriterAccess = {
    tenantId: 'test-tenant',
    publisherId: 'test-publisher',
    activeProducerGeneration: 'boot-1',
    cameraId: 'entrance-camera',
    boundaryId: 'exterior-line',
    allowedContractVersions: [2],
  };
  const assignments = [{ cameraId: access.cameraId, boundaryId: access.boundaryId }];
  const limits = {
    maxIdentityBytes: 256,
    maxAssignments: 10,
    maxRangeMs: 60_000,
    maxPageSize: 10,
    maxAggregateEvents: 100,
    queryTimeoutMs: 3000,
  };
  const start = '2026-09-25T10:00:00.000Z';
  const time = (second: number) => `2026-09-25T10:00:0${second}.000Z`;
  const range = (through: string) => ({
    tenantId: access.tenantId,
    assignments,
    fromInclusive: start,
    toExclusive: through,
  });
  const event = (sequence: number, entryDelta: number, exitDelta: number): CrossingInput => ({
    tenantId: access.tenantId,
    publisherId: access.publisherId,
    producerGeneration: access.activeProducerGeneration,
    contractVersion: 2,
    eventFamily: 'crossing',
    sourceEventId: `observation-${sequence}`,
    cameraId: access.cameraId,
    boundaryId: access.boundaryId,
    observedAt: time(sequence),
    entryDelta,
    exitDelta,
  });
  const progress = (sequence: number): CrossingProgressInput => ({
    observationSequence: sequence,
    progress: { processedFrom: start, completeThrough: time(sequence + 1), unknownIntervals: [] },
  });
  let connection: Connection | undefined;
  let ledger: ExactCrossingLedger;
  let store: MongoCrossingProgressStore;

  beforeAll(async () => {
    const target = new URL(uri!);
    if (
      target.protocol !== 'mongodb:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    )
      throw new Error('Mongo proof requires an explicit loopback Mongo URI');
    connection = await createConnection(uri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
    }).asPromise();
    ledger = ExactCrossingLedger.fromConnection(connection, databaseName, limits);
    await ledger.ensureQueryIndex();
    await connection.db!.createCollection('operator_first_crossing_progress');
    store = MongoCrossingProgressStore.fromConnection(connection, databaseName, ledger, limits);
    await store.verifyReadiness();
  }, 15000);

  afterAll(async () => {
    if (!connection) return;
    try {
      if (
        connection.db?.databaseName === databaseName &&
        /^operator_first_progress_test_[a-f0-9]{32}$/.test(databaseName)
      )
        await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  });

  it('commits counts, ignores replay, and recovers a provisional out-of-order observation', async () => {
    const deliver = (sequence: number, entries: number, exits: number) => {
      const crossing = event(sequence, entries, exits);
      return ledger.acceptBatch([{ access, event: crossing }], (session) =>
        store.accept(access, crossing, progress(sequence), session, siteId),
      );
    };
    const reader = { tenantId: access.tenantId, allowedAssignments: assignments };
    const estimateAt = async (second: number) => {
      const through = time(second + 1);
      const verified = await store.read(access, range(through), siteId);
      if (!verified) return null;
      const totals = await ledger.totals(reader, range(through));
      return 10 + totals.entryCrossings - totals.exitCrossings;
    };

    await deliver(1, 3, 0);
    expect(await estimateAt(1)).toBe(13);
    await deliver(2, 0, 1);
    expect(await estimateAt(2)).toBe(12);
    await deliver(3, 0, 0);
    expect(await estimateAt(3)).toBe(12);
    expect(await store.latest(access, siteId)).toBe(time(4));
    expect(await ledger.totals(reader, range(time(4)))).toEqual({
      acceptedEvents: 2,
      entryCrossings: 3,
      exitCrossings: 1,
    });

    await deliver(1, 3, 0);
    await deliver(2, 0, 1);
    await deliver(3, 0, 0);
    expect(await estimateAt(3)).toBe(12);
    await deliver(5, 1, 0);
    expect(await store.latest(access, siteId)).toBeNull();
    expect(await estimateAt(5)).toBeNull();
    const old = event(4, 1, 0);
    old.observedAt = '2026-09-25T10:00:02.500Z';
    await expect(
      ledger.acceptBatch([{ access, event: old }], (session) =>
        store.accept(access, old, progress(4), session, siteId),
      ),
    ).rejects.toThrow();
    expect(await ledger.totals(reader, range(time(6)))).toEqual({
      acceptedEvents: 3,
      entryCrossings: 4,
      exitCrossings: 1,
    });
    await deliver(4, 0, 0);
    expect(await estimateAt(5)).toBe(13);
    expect(await ledger.totals(reader, range(time(6)))).toEqual({
      acceptedEvents: 3,
      entryCrossings: 4,
      exitCrossings: 1,
    });
    expect(await store.latest(access, siteId)).toBe(time(6));
  }, 30000);
});
