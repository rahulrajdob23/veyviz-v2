import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConnection, type Connection } from 'mongoose';
import {
  ExactCrossingLedger,
  type CrossingInput,
  type CrossingWriterAccess,
} from './exact-crossing-ledger';

/** Opt-in local Mongo proof. Never reads a configured product DB or silently falls back to one. */
const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const mongoSuite = uri ? describe : describe.skip;

mongoSuite('operator-first exact crossing ledger (actual isolated local Mongo)', () => {
  const databaseName = `operator_first_exact_test_${randomUUID().replace(/-/g, '')}`;
  let connection: Connection | undefined;
  let ledger: ExactCrossingLedger;
  const access: CrossingWriterAccess = {
    tenantId: 'isolated-test-customer',
    publisherId: 'fixture-publisher',
    activeProducerGeneration: 'boot-1',
    cameraId: 'fixture-camera',
    boundaryId: 'test-exterior-boundary',
    allowedContractVersions: [1],
  };
  const assignments = [{ cameraId: access.cameraId, boundaryId: access.boundaryId }];
  const reader = { tenantId: access.tenantId, allowedAssignments: assignments };
  const range = {
    tenantId: access.tenantId,
    assignments,
    fromInclusive: '2026-09-05T00:00:00Z',
    toExclusive: '2026-09-06T00:00:00Z',
  };
  const limits = {
    maxIdentityBytes: 256,
    maxAssignments: 10,
    maxRangeMs: 86_400_000,
    maxPageSize: 100,
    maxAggregateEvents: 2000,
    queryTimeoutMs: 3000,
  };

  beforeAll(async () => {
    const target = new URL(uri!);
    if (
      target.protocol !== 'mongodb:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    ) {
      throw new Error(
        'Mongo proof requires an explicit loopback Mongo URI. Remote targets are refused.',
      );
    }
    connection = await createConnection(uri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
    }).asPromise();
    ledger = ExactCrossingLedger.fromConnection(connection, databaseName, limits);
    await ledger.ensureQueryIndex();
  }, 15000);

  afterAll(async () => {
    if (!connection) return;
    try {
      // Delete only this test's freshly generated isolated database, never a URI-selected database.
      if (
        connection.db?.databaseName === databaseName &&
        /^operator_first_exact_test_[a-f0-9]{32}$/.test(databaseName)
      ) {
        await connection.dropDatabase();
      }
    } finally {
      await connection.close();
    }
  });

  it('proves actual unique insert, Long/Decimal totals, replay, conflict, stable pages and a fresh owner instance', async () => {
    const fixture = JSON.parse(
      readFileSync(join(__dirname, 'fixtures/crossing-1000-deliveries.json'), 'utf8'),
    ) as {
      deliveries: Array<{
        tenantId: string;
        boundaryId: string;
        sourceEventId: string;
        entryDelta: number;
        exitDelta: number;
        offsetMs: number;
      }>;
    };
    const inputs: CrossingInput[] = fixture.deliveries.map(({ offsetMs, ...delta }) => ({
      ...delta,
      publisherId: access.publisherId,
      producerGeneration: access.activeProducerGeneration,
      cameraId: access.cameraId,
      eventFamily: 'crossing',
      contractVersion: 1,
      observedAt: new Date(Date.parse('2026-09-05T10:00:00Z') + offsetMs).toISOString(),
    }));
    // Deliberately bounded concurrency is a test choice, not a provider or performance guarantee.
    for (let index = 0; index < inputs.length; index += 10) {
      await Promise.all(
        inputs.slice(index, index + 10).map((input) => ledger.accept(access, input)),
      );
    }
    expect(await ledger.totals(reader, range)).toEqual({
      acceptedEvents: 950,
      entryCrossings: 600,
      exitCrossings: 350,
    });
    const original = await ledger.accept(access, inputs[0]);
    for (const input of inputs)
      expect((await ledger.accept(access, input)).status).toBe('replayed');
    const freshOwner = ExactCrossingLedger.fromConnection(connection!, databaseName, limits);
    const duplicateAttempts = await Promise.all(
      Array.from({ length: 10 }, () => freshOwner.accept(access, inputs[0])),
    );
    expect(duplicateAttempts.every((result) => result.status === 'replayed')).toBe(true);
    expect(
      duplicateAttempts.every(
        (result) => JSON.stringify(result.receipt) === JSON.stringify(original.receipt),
      ),
    ).toBe(true);
    const racing = { ...inputs[0], sourceEventId: 'concurrent-new', observedAt: range.toExclusive };
    const firstAttempts = await Promise.all(
      Array.from({ length: 10 }, () => freshOwner.accept(access, racing)),
    );
    expect(firstAttempts.filter((result) => result.status === 'accepted')).toHaveLength(1);
    expect(new Set(firstAttempts.map((result) => JSON.stringify(result.receipt))).size).toBe(1);
    await expect(freshOwner.accept(access, { ...inputs[0], entryDelta: 42 })).rejects.toMatchObject(
      { code: 'content_conflict' },
    );
    for (const field of ['cameraId', 'boundaryId'] as const) {
      const movedAccess = { ...access, [field]: 'new-assignment' };
      await expect(
        freshOwner.accept(movedAccess, { ...inputs[0], [field]: 'new-assignment' }),
      ).rejects.toMatchObject({ code: 'content_conflict' });
      const movedAssignments = [
        { cameraId: movedAccess.cameraId, boundaryId: movedAccess.boundaryId },
      ];
      expect(
        await freshOwner.totals(
          { ...reader, allowedAssignments: movedAssignments },
          { ...range, assignments: movedAssignments },
        ),
      ).toEqual({ acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 });
    }
    expect((await freshOwner.accept(access, inputs[0])).receipt).toEqual(original.receipt);
    expect(await freshOwner.totals(reader, range)).toEqual({
      acceptedEvents: 950,
      entryCrossings: 600,
      exitCrossings: 350,
    });
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await freshOwner.list(reader, { ...range, pageSize: 100, cursor });
      ids.push(...page.items.map((row) => row.ledgerId));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(ids).toHaveLength(950);
    expect(new Set(ids).size).toBe(950);
  }, 60000);
});
