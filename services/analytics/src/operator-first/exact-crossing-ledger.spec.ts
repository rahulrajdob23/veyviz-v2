import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mongo } from 'mongoose';
import {
  ExactCrossingLedger,
  type CrossingInput,
  type CrossingLedgerDocument,
  type CrossingLedgerLimits,
  type CrossingWriterAccess,
  type CrossingReaderAccess,
  type CrossingRange,
} from './exact-crossing-ledger';

// These are test bounds and identities, not supplier commitments or service defaults.
const LIMITS: CrossingLedgerLimits = {
  maxIdentityBytes: 256,
  maxAssignments: 10,
  maxRangeMs: 86_400_000,
  maxPageSize: 100,
  maxAggregateEvents: 2000,
  queryTimeoutMs: 1000,
};
const NOW = new Date('2026-09-05T10:00:00.000Z');
const ACCESS: CrossingWriterAccess = {
  tenantId: 'isolated-test-customer',
  publisherId: 'fixture-publisher',
  activeProducerGeneration: 'boot-1',
  cameraId: 'fixture-camera',
  boundaryId: 'test-exterior-boundary',
  allowedContractVersions: [1],
};
const READER: CrossingReaderAccess = {
  tenantId: ACCESS.tenantId,
  allowedAssignments: [{ cameraId: ACCESS.cameraId, boundaryId: ACCESS.boundaryId }],
};
const RANGE: CrossingRange = {
  tenantId: ACCESS.tenantId,
  assignments: READER.allowedAssignments,
  fromInclusive: '2026-09-05T00:00:00Z',
  toExclusive: '2026-09-06T00:00:00Z',
};
function event(overrides: Partial<CrossingInput> = {}): CrossingInput {
  return {
    tenantId: ACCESS.tenantId,
    publisherId: ACCESS.publisherId,
    producerGeneration: ACCESS.activeProducerGeneration,
    cameraId: ACCESS.cameraId,
    boundaryId: ACCESS.boundaryId,
    sourceEventId: 'event-1',
    contractVersion: 1,
    eventFamily: 'crossing',
    observedAt: NOW.toISOString(),
    entryDelta: 1,
    exitDelta: 0,
    ...overrides,
  };
}

/** Collection double only. Real Mongo uniqueness, durability and query behavior have a separate opt-in suite. */
function collectionDouble() {
  const documents = new Map<string, CrossingLedgerDocument>();
  function matches(row: CrossingLedgerDocument, filter: Record<string, unknown>): boolean {
    return Object.entries(filter).every(([key, condition]) => {
      if (key === '$or')
        return (condition as Record<string, unknown>[]).some((f) => matches(row, f));
      if (key === '$and')
        return (condition as Record<string, unknown>[]).every((f) => matches(row, f));
      const value = (row as unknown as Record<string, unknown>)[key];
      if (condition instanceof Date)
        return value instanceof Date && value.getTime() === condition.getTime();
      if (condition && typeof condition === 'object') {
        return Object.entries(condition).every(([operator, bound]) => {
          const left = value instanceof Date ? value.getTime() : value;
          const right = bound instanceof Date ? bound.getTime() : bound;
          if (operator === '$gte') return (left as number) >= (right as number);
          if (operator === '$gt') return (left as number) > (right as number);
          if (operator === '$lt') return (left as number) < (right as number);
          if (operator === '$in') return (bound as unknown[]).includes(value);
          throw new Error(`Unsupported test filter: ${operator}`);
        });
      }
      return value === condition;
    });
  }
  const fake = {
    createIndex: jest.fn(async () => 'exact_crossing_scoped_order_v1'),
    insertOne: jest.fn(async (document: CrossingLedgerDocument, _options?: unknown) => {
      if (documents.has(document._id)) throw Object.assign(new Error('duplicate'), { code: 11000 });
      // Atomic insertion precedes the async return, as required of the Mongo unique _id index.
      documents.set(document._id, document);
      return { acknowledged: true, insertedId: document._id };
    }),
    findOne: jest.fn(
      async (filter: Record<string, unknown>, _options?: unknown) =>
        [...documents.values()].find((row) => matches(row, filter)) ?? null,
    ),
    find: jest.fn((filter: Record<string, unknown>, _options?: unknown) => {
      let count = Infinity;
      type TestCursor = {
        sort: () => TestCursor;
        limit: (next: number) => TestCursor;
        toArray: () => Promise<CrossingLedgerDocument[]>;
      };
      const cursor: TestCursor = {
        sort: jest.fn(() => cursor),
        limit: jest.fn((next: number) => {
          count = next;
          return cursor;
        }),
        toArray: async () =>
          [...documents.values()]
            .filter((row) => matches(row, filter))
            .sort(
              (a, b) =>
                a.observedAt.getTime() - b.observedAt.getTime() ||
                (a._id < b._id ? -1 : a._id > b._id ? 1 : 0),
            )
            .slice(0, count),
      };
      return cursor;
    }),
    aggregate: jest.fn((pipeline: Record<string, unknown>[], _options?: unknown) => ({
      toArray: async () => {
        const selected = [...documents.values()]
          .filter((row) => matches(row, pipeline[0].$match as Record<string, unknown>))
          .slice(0, pipeline[1].$limit as number);
        if (!selected.length) return [];
        const sum = (key: 'entryDelta' | 'exitDelta') =>
          selected.reduce(
            (total, row) =>
              total + (typeof row[key] === 'number' ? BigInt(row[key]) : row[key].toBigInt()),
            0n,
          );
        return [
          {
            acceptedEvents: selected.length,
            entryCrossings: mongo.Decimal128.fromString(sum('entryDelta').toString()),
            exitCrossings: mongo.Decimal128.fromString(sum('exitDelta').toString()),
          },
        ];
      },
    })),
  };
  return {
    documents,
    fake,
    collection: fake as unknown as mongo.Collection<CrossingLedgerDocument>,
  };
}
function setup(limits = LIMITS) {
  const store = collectionDouble();
  return {
    ...store,
    ledger: new ExactCrossingLedger(store.collection, limits, () => new Date(NOW)),
  };
}

describe('bounded observation receipt verification', () => {
  it.each(['success', 'missing', 'conflict', 'query failure'])(
    'bounds receipt reads to three, drains them and preserves ordered %s outcomes', async outcome => {
      const { ledger, fake } = setup({ ...LIMITS, maxAggregateEvents: 5000 });
      const inputs = Array.from({ length: 4001 }, (_, index) =>
        event({ sourceEventId: `parallel-${index}`, entryDelta: 0 }));
      if (outcome === 'missing') inputs[0].entryDelta = 1;
      if (outcome === 'conflict') await ledger.accept(ACCESS, { ...inputs[0], entryDelta: 1 });
      const original = fake.find.getMockImplementation()!;
      const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
      let active = 0, maximum = 0, settled = false;
      fake.find.mockImplementation((filter, options) => {
        const cursor = original(filter, options), read = cursor.toArray;
        cursor.toArray = async () => {
          active++; maximum = Math.max(maximum, active);
          try {
            await new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
            return await read();
          } finally { active--; }
        };
        return cursor;
      });
      const result = ledger.verifyObservationReceipts(ACCESS, inputs).then(
        value => { settled = true; return { value }; },
        error => { settled = true; return { error }; },
      );
      expect(pending).toHaveLength(3); expect(active).toBe(3);
      if (outcome === 'query failure') pending[0].reject(new Error('first query failed'));
      else pending[0].resolve();
      // A later query error cannot replace an earlier missing receipt or content conflict.
      if (outcome !== 'success') pending[1].reject(new Error('later query failed'));
      else pending[1].resolve();
      await Promise.resolve();
      expect(settled).toBe(false); expect(pending).toHaveLength(3);
      pending[2].resolve();
      if (outcome === 'success') {
        // Wait for the next bounded group to start, without using a timing-dependent sleep.
        for (let turn = 0; turn < 20 && pending.length < 5 && !settled; turn++) await Promise.resolve();
        expect(pending).toHaveLength(5);
        pending[3].resolve(); pending[4].resolve();
      }
      const actual = await result;
      expect(active).toBe(0); expect(maximum).toBe(3);
      expect(fake.find).toHaveBeenCalledTimes(outcome === 'success' ? 5 : 3);
      if (outcome === 'success') expect(actual).toEqual({ value: true });
      else if (outcome === 'missing') expect(actual).toEqual({ value: false });
      else expect(actual).toMatchObject({ error: {
        code: outcome === 'conflict' ? 'content_conflict' : 'persistence_unavailable',
      } });
    },
  );

  it.each([
    [500, [500]],
    [501, [501]],
    [1001, [1000, 1]],
  ])('verifies %i positive/zero observations in bounded batches of1000 with no per-row lookup', async (count, batches) => {
    const {ledger,fake}=setup();
    const inputs=Array.from({length:count as number},(_,index)=>event({sourceEventId:`bulk-${index}`,entryDelta:index%3===0?0:1}));
    for(const input of inputs)if(input.entryDelta)await ledger.accept(ACCESS,input);
    fake.findOne.mockClear();fake.find.mockClear();
    await expect(ledger.verifyObservationReceipts(ACCESS,inputs)).resolves.toBe(true);
    expect(fake.findOne).not.toHaveBeenCalled();expect(fake.find).toHaveBeenCalledTimes((batches as number[]).length);
    expect(fake.find.mock.calls.map(([filter])=>(filter._id as {$in:string[]}).$in.length)).toEqual(batches);
    for(const [filter,options]of fake.find.mock.calls){
      expect(filter.tenantId).toBe(ACCESS.tenantId);
      expect(options).toMatchObject({readConcern:{level:'majority'},readPreference:'primary',maxTimeMS:LIMITS.queryTimeoutMs});
    }
  });

  it.each([500,1000])('preserves missing, tampered and zero-conflict proof across the%i-observation boundary and prevalidates foreign scope', async boundaryIndex => {
    const {ledger,documents,fake}=setup();
    const inputs=Array.from({length:boundaryIndex+2},(_,index)=>event({sourceEventId:`edge-${index}`,entryDelta:index===boundaryIndex+1?0:1}));
    for(const input of inputs)if(input.entryDelta)await ledger.accept(ACCESS,input);
    const boundary=[...documents.values()].find(row=>row.sourceEventId===inputs[boundaryIndex].sourceEventId)!;
    documents.delete(boundary._id);
    await expect(ledger.verifyObservationReceipts(ACCESS,inputs)).resolves.toBe(false);
    documents.set(boundary._id,boundary);
    const digest=boundary.contentDigest;boundary.contentDigest='f'.repeat(64);
    await expect(ledger.verifyObservationReceipts(ACCESS,inputs)).rejects.toMatchObject({code:'content_conflict'});
    boundary.contentDigest=digest;
    const tenant=boundary.tenantId;boundary.tenantId='foreign-tenant';
    await expect(ledger.verifyObservationReceipts(ACCESS,inputs)).resolves.toBe(false);
    boundary.tenantId=tenant;
    await ledger.accept(ACCESS,{...inputs[boundaryIndex+1],entryDelta:1});
    await expect(ledger.verifyObservationReceipts(ACCESS,inputs)).rejects.toMatchObject({code:'content_conflict'});
    for(const invalid of [{tenantId:'foreign-tenant'},{producerGeneration:'foreign-generation'}]){
      fake.find.mockClear();
      const changed=inputs.map((input,index)=>index===boundaryIndex?{...input,...invalid}:input);
      await expect(ledger.verifyObservationReceipts(ACCESS,changed)).rejects.toMatchObject({code:'forbidden'});
      expect(fake.find).not.toHaveBeenCalled();
    }
  });

  it('keeps missing, changed, zero-conflict and foreign receipts unqualified', async () => {
    const {ledger,documents,fake}=setup(),positive=event();
    await expect(ledger.verifyObservationReceipts(ACCESS,[positive])).resolves.toBe(false);
    await ledger.accept(ACCESS,positive);
    await expect(ledger.verifyObservationReceipts(ACCESS,[{...positive,entryDelta:2}])).rejects.toMatchObject({code:'content_conflict'});
    const stored=[...documents.values()][0];stored.contentDigest='f'.repeat(64);
    await expect(ledger.verifyObservationReceipts(ACCESS,[positive])).rejects.toMatchObject({code:'content_conflict'});
    documents.clear();await ledger.accept(ACCESS,positive);
    await expect(ledger.verifyObservationReceipts(ACCESS,[{...positive,entryDelta:0}])).rejects.toMatchObject({code:'content_conflict'});
    const foreign=[...documents.values()][0];foreign.tenantId='foreign';
    await expect(ledger.verifyObservationReceipts(ACCESS,[positive])).resolves.toBe(false);
    for(const invalid of [{tenantId:'foreign'},{publisherId:'foreign'},{producerGeneration:'foreign'},{cameraId:'foreign'},{boundaryId:'foreign'}]){
      fake.find.mockClear();
      await expect(ledger.verifyObservationReceipts(ACCESS,[positive,{...positive,...invalid}])).rejects.toMatchObject({code:'forbidden'});
      expect(fake.find).not.toHaveBeenCalled();
    }
  });

  it('preserves bounded-input and unavailable-store failures', async () => {
    const {ledger,fake}=setup({...LIMITS,maxAggregateEvents:1});
    await expect(ledger.verifyObservationReceipts(ACCESS,[event(),event()])).rejects.toMatchObject({code:'query_limit'});
    expect(fake.find).not.toHaveBeenCalled();
    fake.find.mockImplementationOnce(()=>{throw new Error('private datastore failure');});
    await expect(ledger.verifyObservationReceipts(ACCESS,[event()])).rejects.toMatchObject({code:'persistence_unavailable',retryable:true});
    await expect(ledger.verifyObservationReceipts(ACCESS,[])).resolves.toBe(true);
  });
});

describe('operator-first exact crossing ledger (collection-double unit tests)', () => {
  it('never writes a no-crossing marker, refuses changed accepted content and fails on unavailable majority lookup', async () => {
    const { ledger, documents, fake } = setup();
    const zero = event({ entryDelta: 0, exitDelta: 0 });
    await ledger.assertNoCrossing(ACCESS, zero);
    expect(documents.size).toBe(0);
    expect(fake.insertOne).not.toHaveBeenCalled();
    expect(fake.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: ACCESS.tenantId }),
      expect.objectContaining({ readConcern: { level: 'majority' }, readPreference: 'primary' }),
    );
    await expect(
      ledger.assertNoCrossing({ ...ACCESS, tenantId: 'other' }, zero),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ledger.assertNoCrossing(ACCESS, event())).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await ledger.accept(ACCESS, event());
    await expect(ledger.assertNoCrossing(ACCESS, zero)).rejects.toMatchObject({
      code: 'content_conflict',
    });
    expect(documents.size).toBe(1);
    fake.findOne.mockRejectedValueOnce(new Error('private datastore details'));
    await expect(ledger.assertNoCrossing(ACCESS, zero)).rejects.toMatchObject({
      code: 'persistence_unavailable',
      retryable: true,
    });
  });

  it('conserves the unchanged 1000-delivery fixture as 950 events and 600/350 after restart and whole replay', async () => {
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
    expect(fixture.deliveries).toHaveLength(1000);
    expect(new Set(fixture.deliveries.map((item) => item.sourceEventId)).size).toBe(950);
    const { ledger, documents, collection } = setup();
    const inputs = fixture.deliveries.map(({ offsetMs, ...delta }) =>
      event({
        ...delta,
        observedAt: new Date(NOW.getTime() + offsetMs).toISOString(),
      }),
    );
    const statuses = [];
    for (const input of inputs) statuses.push((await ledger.accept(ACCESS, input)).status);
    expect(statuses.filter((s) => s === 'accepted')).toHaveLength(950);
    expect(statuses.filter((s) => s === 'replayed')).toHaveLength(50);
    expect(documents.size).toBe(950);
    expect(await ledger.totals(READER, RANGE)).toEqual({
      acceptedEvents: 950,
      entryCrossings: 600,
      exitCrossings: 350,
    });
    const restarted = new ExactCrossingLedger(
      collection,
      LIMITS,
      () => new Date(NOW.getTime() + 10_000),
    );
    for (const input of inputs)
      expect((await restarted.accept(ACCESS, input)).status).toBe('replayed');
    expect(documents.size).toBe(950);
    expect(await restarted.totals(READER, RANGE)).toEqual({
      acceptedEvents: 950,
      entryCrossings: 600,
      exitCrossings: 350,
    });
  });

  it('retains every five-second delta, including the first event: five entries and one exit', async () => {
    const { ledger } = setup();
    for (const [i, [entryDelta, exitDelta]] of [
      [1, 0],
      [1, 0],
      [0, 1],
      [2, 0],
      [1, 0],
    ].entries()) {
      await ledger.accept(
        ACCESS,
        event({
          sourceEventId: `delta-${i}`,
          entryDelta,
          exitDelta,
          observedAt: new Date(NOW.getTime() + i * 500).toISOString(),
        }),
      );
    }
    expect(await ledger.totals(READER, RANGE)).toEqual({
      acceptedEvents: 5,
      entryCrossings: 5,
      exitCrossings: 1,
    });
  });

  it('returns the original receipt after duplicate insert and majority readback; separate core instances share acceptance', async () => {
    const { ledger, collection, fake } = setup();
    const original = await ledger.accept(ACCESS, event());
    const restarted = new ExactCrossingLedger(
      collection,
      LIMITS,
      () => new Date(NOW.getTime() + 10000),
    );
    expect(await restarted.accept(ACCESS, event())).toEqual({
      status: 'replayed',
      receipt: original.receipt,
    });
    expect(fake.insertOne.mock.calls[0][1]).toEqual({ writeConcern: { w: 'majority', j: true } });
    expect(fake.findOne.mock.calls[0][1]).toMatchObject({
      readConcern: { level: 'majority' },
      readPreference: 'primary',
    });
  });

  it('reads a durable receipt without creating one and rejects changed expected content', async () => {
    const { ledger, documents, fake } = setup();
    await expect(ledger.readReceipt(ACCESS, event())).resolves.toBeNull();
    expect(fake.insertOne).not.toHaveBeenCalled();

    const accepted = await ledger.accept(ACCESS, event());
    await expect(ledger.readReceipt(ACCESS, event())).resolves.toEqual(accepted.receipt);
    expect(documents.size).toBe(1);
    await expect(ledger.readReceipt(ACCESS, event({ entryDelta: 2 }))).rejects.toMatchObject({
      code: 'content_conflict',
    });
    expect(documents.size).toBe(1);
  });

  it('converges concurrent duplicate attempts to one accepted record and one receipt', async () => {
    const { ledger, documents, collection } = setup();
    const second = new ExactCrossingLedger(collection, LIMITS);
    const results = await Promise.all(
      Array.from({ length: 24 }, (_, i) => (i % 2 ? second : ledger).accept(ACCESS, event())),
    );
    expect(results.filter((r) => r.status === 'accepted')).toHaveLength(1);
    expect(new Set(results.map((r) => JSON.stringify(r.receipt))).size).toBe(1);
    expect(documents.size).toBe(1);
  });

  it.each(['entryDelta', 'exitDelta', 'observedAt'] as const)(
    'rejects changed %s under the same identity without changing original content',
    async (field) => {
      const { ledger, documents } = setup();
      const original = await ledger.accept(ACCESS, event());
      const changed = event({ [field]: field === 'observedAt' ? '2026-09-05T10:00:01Z' : 2 });
      await expect(ledger.accept(ACCESS, changed)).rejects.toMatchObject({
        code: 'content_conflict',
        retryable: false,
      });
      expect(await ledger.accept(ACCESS, event())).toEqual({
        status: 'replayed',
        receipt: original.receipt,
      });
      expect(documents.size).toBe(1);
      expect(await ledger.totals(READER, RANGE)).toEqual({
        acceptedEvents: 1,
        entryCrossings: 1,
        exitCrossings: 0,
      });
    },
  );

  it.each(['cameraId', 'boundaryId'] as const)(
    'rejects changed %s even after the writer is authorized for the new assignment',
    async (field) => {
      const { ledger, documents } = setup();
      const original = await ledger.accept(ACCESS, event());
      const movedAccess = { ...ACCESS, [field]: 'new-assignment' };
      await expect(
        ledger.accept(movedAccess, event({ [field]: 'new-assignment' })),
      ).rejects.toMatchObject({ code: 'content_conflict', retryable: false });
      expect(await ledger.accept(ACCESS, event())).toEqual({
        status: 'replayed',
        receipt: original.receipt,
      });
      expect(documents.size).toBe(1);
      expect(await ledger.totals(READER, RANGE)).toEqual({
        acceptedEvents: 1,
        entryCrossings: 1,
        exitCrossings: 0,
      });
      const movedAssignments = [
        { cameraId: movedAccess.cameraId, boundaryId: movedAccess.boundaryId },
      ];
      expect(
        await ledger.totals(
          { ...READER, allowedAssignments: movedAssignments },
          { ...RANGE, assignments: movedAssignments },
        ),
      ).toEqual({ acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 });
    },
  );

  it('keeps a reused source event ID distinct under authorized tenant, publisher, generation and contract version identities', async () => {
    const { ledger, documents } = setup();
    const results = await Promise.all([
      ledger.accept(ACCESS, event()),
      ledger.accept({ ...ACCESS, tenantId: 'other' }, event({ tenantId: 'other' })),
      ledger.accept({ ...ACCESS, publisherId: 'other' }, event({ publisherId: 'other' })),
      ledger.accept(
        { ...ACCESS, activeProducerGeneration: 'boot-2' },
        event({ producerGeneration: 'boot-2' }),
      ),
      ledger.accept({ ...ACCESS, allowedContractVersions: [2] }, event({ contractVersion: 2 })),
    ]);
    expect(results.every((result) => result.status === 'accepted')).toBe(true);
    expect(new Set(results.map((result) => result.receipt.ledgerId)).size).toBe(5);
    expect(documents.size).toBe(5);
    expect(await ledger.totals(READER, RANGE)).toEqual({
      acceptedEvents: 4,
      entryCrossings: 4,
      exitCrossings: 0,
    });
  });

  it('canonicalizes equivalent UTC fractions and object key order without delimiter collisions', async () => {
    const { ledger } = setup();
    const accepted = await ledger.accept(ACCESS, event({ observedAt: '2026-09-05T10:00:00Z' }));
    const reversed = Object.fromEntries(Object.entries(event()).reverse());
    expect((await ledger.accept(ACCESS, reversed)).receipt).toEqual(accepted.receipt);
    const a = await ledger.accept(
      { ...ACCESS, publisherId: 'p:a' },
      event({ publisherId: 'p:a', sourceEventId: 'b' }),
    );
    const b = await ledger.accept(
      { ...ACCESS, publisherId: 'p' },
      event({ publisherId: 'p', sourceEventId: 'a:b' }),
    );
    expect(a.receipt.ledgerId).not.toBe(b.receipt.ledgerId);
  });

  it.each([
    'tenantId',
    'publisherId',
    'producerGeneration',
    'sourceEventId',
    'cameraId',
    'boundaryId',
  ] as const)(
    'rejects unpaired Unicode surrogates in %s before hashing or BSON serialization',
    async (field) => {
      const { ledger, fake } = setup();
      for (const value of [
        'bad-\uD800',
        'bad-\uDC00',
        '\uD800\uD800\uDC00',
        '\uD800\uDC00\uDC00',
      ]) {
        const input = event({ [field]: value });
        const access = {
          ...ACCESS,
          [field === 'producerGeneration' ? 'activeProducerGeneration' : field]: value,
        };
        await expect(ledger.accept(access, input)).rejects.toMatchObject({ code: 'invalid_input' });
      }
      expect(fake.insertOne).not.toHaveBeenCalled();
    },
  );

  it('preserves valid Unicode identity and sealed content through the actual BSON codec', async () => {
    const { ledger, documents } = setup();
    // The BSON codec replaces malformed UTF-16, which is why acceptance must reject it above.
    expect(
      mongo.BSON.deserialize(mongo.BSON.serialize({ sourceEventId: 'bad-\uD800' })).sourceEventId,
    ).toBe('bad-\uFFFD');
    const input = event({
      tenantId: 'tenant-\uD83D\uDE80',
      publisherId: 'publisher-\uD83D\uDE80',
      producerGeneration: 'generation-\uD83D\uDE80',
      sourceEventId: 'source-\uD83D\uDE80',
      cameraId: 'camera-\uD83D\uDE80',
      boundaryId: 'boundary-\uD83D\uDE80',
    });
    const access = { ...ACCESS, ...input, activeProducerGeneration: input.producerGeneration };
    const original = await ledger.accept(access, input);
    const row = [...documents.values()][0];
    const persisted = mongo.BSON.deserialize(mongo.BSON.serialize(row)) as CrossingLedgerDocument;
    documents.set(row._id, persisted);
    for (const field of [
      'tenantId',
      'publisherId',
      'producerGeneration',
      'sourceEventId',
      'cameraId',
      'boundaryId',
    ] as const) {
      expect(persisted[field]).toBe(input[field]);
    }
    expect(persisted.canonicalContent).toBe(row.canonicalContent);
    expect(await ledger.accept(access, input)).toEqual({
      status: 'replayed',
      receipt: original.receipt,
    });
  });

  it.each(['tenantId', 'publisherId', 'cameraId', 'boundaryId', 'producerGeneration'] as const)(
    'refuses a body-forged %s before persistence',
    async (key) => {
      const { ledger, fake } = setup();
      await expect(ledger.accept(ACCESS, event({ [key]: 'wrong' }))).rejects.toMatchObject({
        code: 'forbidden',
      });
      expect(fake.insertOne).not.toHaveBeenCalled();
    },
  );

  it('fences an old producer after authenticated generation changes and preserves independent new-generation identity', async () => {
    const { ledger, documents } = setup();
    const old = await ledger.accept(ACCESS, event());
    const rotated = { ...ACCESS, activeProducerGeneration: 'boot-2' };
    await expect(ledger.accept(rotated, event())).rejects.toMatchObject({ code: 'forbidden' });
    const next = await ledger.accept(rotated, event({ producerGeneration: 'boot-2' }));
    expect(next.receipt.ledgerId).not.toBe(old.receipt.ledgerId);
    expect(documents.size).toBe(2);
  });

  it('requires an authenticated allowed contract version, not the version claimed by a producer', async () => {
    const { ledger, fake } = setup();
    await expect(ledger.accept(ACCESS, event({ contractVersion: 2 }))).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      ledger.accept({ ...ACCESS, allowedContractVersions: [] }, event()),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(fake.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    { sourceEventId: undefined },
    { publisherId: '' },
    { boundaryId: ' x ' },
    { cameraId: 'cam\u0000' },
    { contractVersion: 0 },
    { eventFamily: 'occupancy' },
    { entryDelta: -1 },
    { entryDelta: 1.5 },
    { entryDelta: '1' },
    { entryDelta: Infinity },
    { entryDelta: NaN },
    { exitDelta: Number.MAX_SAFE_INTEGER + 1 },
    { entryDelta: 0, exitDelta: 0 },
    { observedAt: '2026-02-30T10:00:00Z' },
    { observedAt: '2026-09-05T10:00:00+05:30' },
    { observedAt: 'not-a-time' },
    { observedAt: '2026-09-05T25:00:00Z' },
    { sourceEventId: 'x'.repeat(257) },
    { hidden: true },
  ])('rejects malformed input %j before any write', async (change) => {
    const { ledger, fake } = setup();
    await expect(ledger.accept(ACCESS, { ...event(), ...change })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    expect(fake.insertOne).not.toHaveBeenCalled();
  });

  it('does not acknowledge failed or unacknowledged writes; an ambiguous committed write is only accepted on verified replay', async () => {
    const { ledger, fake, documents } = setup();
    fake.insertOne.mockRejectedValueOnce(new Error('network failure'));
    await expect(ledger.accept(ACCESS, event())).rejects.toMatchObject({
      code: 'persistence_unavailable',
      retryable: true,
    });
    expect(documents.size).toBe(0);
    fake.insertOne.mockResolvedValueOnce({ acknowledged: false, insertedId: 'unconfirmed' });
    await expect(ledger.accept(ACCESS, event())).rejects.toMatchObject({
      code: 'persistence_unavailable',
    });
    fake.insertOne.mockImplementationOnce(async (row) => {
      documents.set(row._id, row);
      throw new Error('response lost');
    });
    await expect(ledger.accept(ACCESS, event())).rejects.toMatchObject({
      code: 'persistence_unavailable',
    });
    expect((await ledger.accept(ACCESS, event())).status).toBe('replayed');
    expect(documents.size).toBe(1);
  });

  it('never turns missing/failed majority readback after duplicate-key into an acceptance receipt', async () => {
    const { ledger, fake } = setup();
    await ledger.accept(ACCESS, event());
    fake.findOne.mockResolvedValueOnce(null);
    await expect(ledger.accept(ACCESS, event())).rejects.toMatchObject({
      code: 'persistence_unavailable',
    });
    fake.findOne.mockRejectedValueOnce(new Error('read failed'));
    await expect(ledger.accept(ACCESS, event())).rejects.toMatchObject({
      code: 'persistence_unavailable',
    });
  });

  it('excludes other tenant and camera/boundary data from list and totals', async () => {
    const { ledger } = setup();
    await ledger.accept(ACCESS, event());
    await ledger.accept(
      { ...ACCESS, tenantId: 'other' },
      event({ tenantId: 'other', entryDelta: 99 }),
    );
    await ledger.accept(
      { ...ACCESS, cameraId: 'other-camera' },
      event({ sourceEventId: 'other-camera-event', cameraId: 'other-camera', entryDelta: 88 }),
    );
    expect(
      (await ledger.list(READER, { ...RANGE, pageSize: 10 })).items.map((row) => row.entryDelta),
    ).toEqual([1]);
    expect(await ledger.totals(READER, RANGE)).toEqual({
      acceptedEvents: 1,
      entryCrossings: 1,
      exitCrossings: 0,
    });
    await expect(ledger.totals(READER, { ...RANGE, tenantId: 'other' })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(
      ledger.totals(READER, {
        ...RANGE,
        assignments: [{ cameraId: 'other-camera', boundaryId: ACCESS.boundaryId }],
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const crossProductAccess = {
      ...READER,
      allowedAssignments: [
        { cameraId: 'a', boundaryId: '1' },
        { cameraId: 'b', boundaryId: '2' },
      ],
    };
    await expect(
      ledger.totals(crossProductAccess, {
        ...RANGE,
        assignments: [{ cameraId: 'a', boundaryId: '2' }],
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('pages in observedAt/ledgerId order even when insertion is late or timestamps tie; cursor is bound to scope and range', async () => {
    const { ledger } = setup();
    for (const [id, observedAt] of [
      ['late', '2026-09-05T12:00:00Z'],
      ['tie-b', NOW.toISOString()],
      ['early', '2026-09-05T09:00:00Z'],
      ['tie-a', NOW.toISOString()],
    ]) {
      await ledger.accept(ACCESS, event({ sourceEventId: id, observedAt }));
    }
    const first = await ledger.list(READER, { ...RANGE, pageSize: 2 });
    const second = await ledger.list(READER, { ...RANGE, pageSize: 2, cursor: first.nextCursor! });
    expect(first.items[0].sourceEventId).toBe('early');
    expect(second.items[1].sourceEventId).toBe('late');
    expect(new Set([...first.items, ...second.items].map((row) => row.ledgerId)).size).toBe(4);
    expect(second.nextCursor).toBeNull();
    await expect(
      ledger.list(READER, {
        ...RANGE,
        fromInclusive: '2026-09-05T01:00:00Z',
        pageSize: 2,
        cursor: first.nextCursor!,
      }),
    ).rejects.toMatchObject({ code: 'invalid_cursor' });
    await expect(
      ledger.list(READER, { ...RANGE, pageSize: 2, cursor: 'not-json' }),
    ).rejects.toMatchObject({ code: 'invalid_cursor' });
  });

  it('uses a half-open UTC range and refuses unbounded/reversed reads, unsafe totals or excessive aggregation', async () => {
    const { ledger } = setup();
    await ledger.accept(ACCESS, event({ observedAt: RANGE.fromInclusive }));
    await ledger.accept(ACCESS, event({ sourceEventId: 'at-end', observedAt: RANGE.toExclusive }));
    expect((await ledger.totals(READER, RANGE)).acceptedEvents).toBe(1);
    await expect(
      ledger.totals(READER, { ...RANGE, toExclusive: '2026-09-07T00:00:00Z' }),
    ).rejects.toMatchObject({ code: 'query_limit' });
    await expect(
      ledger.totals(READER, { ...RANGE, toExclusive: RANGE.fromInclusive }),
    ).rejects.toMatchObject({ code: 'query_limit' });
    await expect(ledger.list(READER, { ...RANGE, pageSize: 101 })).rejects.toMatchObject({
      code: 'query_limit',
    });
    const small = setup({ ...LIMITS, maxAggregateEvents: 1 });
    await small.ledger.accept(ACCESS, event());
    await small.ledger.accept(ACCESS, event({ sourceEventId: 'second' }));
    await expect(small.ledger.totals(READER, RANGE)).rejects.toMatchObject({ code: 'query_limit' });
    const huge = setup();
    await huge.ledger.accept(ACCESS, event({ entryDelta: Number.MAX_SAFE_INTEGER }));
    await huge.ledger.accept(ACCESS, event({ sourceEventId: 'overflow', entryDelta: 1 }));
    await expect(huge.ledger.totals(READER, RANGE)).rejects.toMatchObject({ code: 'unsafe_total' });
  });

  it('creates only a scoped ordered query index, has no TTL, and never creates it as an accept side effect', async () => {
    const { ledger, fake } = setup();
    await ledger.accept(ACCESS, event());
    expect(fake.createIndex).not.toHaveBeenCalled();
    await ledger.ensureQueryIndex();
    expect(fake.createIndex).toHaveBeenCalledWith(
      { tenantId: 1, cameraId: 1, boundaryId: 1, observedAt: 1, _id: 1 },
      { name: 'exact_crossing_scoped_order_v1', collation: { locale: 'simple' } },
    );
  });

  it('stores exact BSON integers and asks Mongo to sum Decimal128 rather than rounded double conversions', async () => {
    const { ledger, fake, documents } = setup();
    await ledger.accept(ACCESS, event({ entryDelta: Number.MAX_SAFE_INTEGER }));
    const row = [...documents.values()][0];
    expect(mongo.Long.isLong(row.entryDelta)).toBe(true);
    expect(row.entryDelta.toString()).toBe('9007199254740991');
    expect(await ledger.totals(READER, RANGE)).toEqual({
      acceptedEvents: 1,
      entryCrossings: Number.MAX_SAFE_INTEGER,
      exitCrossings: 0,
    });
    expect(fake.aggregate.mock.calls[0][0][2]).toEqual({
      $group: {
        _id: null,
        acceptedEvents: { $sum: 1 },
        entryCrossings: { $sum: { $toDecimal: '$entryDelta' } },
        exitCrossings: { $sum: { $toDecimal: '$exitDelta' } },
      },
    });
  });

  it('reports unavailable owner reads without returning false empty totals or raw datastore messages', async () => {
    const { ledger, fake } = setup();
    fake.find.mockImplementationOnce(() => {
      throw new Error('private database details');
    });
    await expect(ledger.list(READER, { ...RANGE, pageSize: 10 })).rejects.toMatchObject({
      code: 'persistence_unavailable',
      message: 'Exact crossing ledger: persistence_unavailable',
      retryable: true,
    });
    fake.aggregate.mockImplementationOnce(() => {
      throw new Error('private database details');
    });
    await expect(ledger.totals(READER, RANGE)).rejects.toMatchObject({
      code: 'persistence_unavailable',
    });
  });
});
