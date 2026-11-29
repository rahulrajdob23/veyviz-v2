import { ClientProxyFactory } from '@nestjs/microservices';
import { getConnectionToken } from '@nestjs/mongoose';
import { of } from 'rxjs';
import Redis from 'ioredis';
import type { Connection } from 'mongoose';
import { AnalyticsService } from './analytics.service';
import type { ExactCrossingConsumer } from '../operator-first/exact-crossing-consumer';
import * as adapterModule from '../operator-first/exact-crossing-bridge-adapter';
import {
  EXACT_CROSSING_COLLECTION,
  type CrossingLedgerDocument,
} from '../operator-first/exact-crossing-ledger';

jest.mock('ioredis', () => jest.fn());

// Synthetic assignments and application test bounds; no supplier/default capacity values.
const ENV = {
  ANALYTICS_EXACT_CROSSING_ENABLED: 'true',
  ANALYTICS_EXACT_CROSSING_CONFIG_FILE: '/operator/exact-crossings.json',
  ANALYTICS_EXACT_CROSSING_CONFIG_MAX_BYTES: '8192',
  ANALYTICS_MONGO_DB: 'isolated-analytics-owner',
};
function fixture() {
  return {
    contractVersion: 1,
    maxItemsPerMessage: 10,
    registryMaxEntries: 10,
    consumer: {
      group: 'veyviz-r1a-exact-run-20260909',
      startId: '0-0',
      readCount: 10,
      blockMs: 100,
      reclaimIdleMs: 1000,
      reclaimCount: 10,
      maxReclaimPages: 2,
      retryBackoffMs: 100,
    },
    limits: {
      maxIdentityBytes: 512,
      maxAssignments: 10,
      maxRangeMs: 86400000,
      maxPageSize: 100,
      maxAggregateEvents: 1000,
      queryTimeoutMs: 1000,
    },
    assignments: [
      {
        tenantId: 'tenant-a',
        publisherId: 'publisher-a',
        publisherGeneration: 'generation-1',
        sourceStream: 'tenant:tenant-a:publisher:redis_publisher_a:analytics:footfall',
        canonicalCameraId: 'agent-1-cam-1',
        itemKey: '1',
        boundaryId: 'food-court-east',
        allowedContractVersions: [1],
      },
    ],
    coverage: {
      contractVersion: 'r1a.finite-fixture-coverage.v1' as const,
      status: 'collecting' as const,
      fixtureRunId: 'r1a-run-20260909',
      approvalDigest: 'a'.repeat(64),
      tenantId: 'tenant-a',
      siteId: 'r1a-test-site',
      timePolicyVersion: 1,
      fromInclusive: '2026-09-06T01:30:00.000Z',
      publisherId: 'publisher-a',
      publisherGeneration: 'generation-1',
      sourceStream: 'tenant:tenant-a:publisher:redis_publisher_a:analytics:footfall',
      consumerStartId: '0-0',
      expectedReceipts: [
        {
          sourceEventId: 'publisher-event-1',
          cameraId: 'agent-1-cam-1',
          boundaryId: 'food-court-east',
          observedAt: new Date(TS).toISOString(),
          entryDelta: 3,
          exitDelta: 1,
        },
      ],
      seal: null,
    },
  };
}
function parse(value = fixture(), env = ENV) {
  return adapterModule.loadExactCrossingAdapterConfig(env, () =>
    Buffer.from(JSON.stringify(value)),
  )!;
}
const TS = Date.parse('2026-09-06T12:00:00Z');
function fields(
  overrides: Record<string, unknown> = {},
  stamps: Record<string, string | undefined> = {},
) {
  const outer = {
    publisher_id: 'publisher-a',
    publisher_generation: 'generation-1',
    source_stream: fixture().assignments[0].sourceStream,
    source_message_id: '1000-1',
    ...stamps,
  };
  const body = {
    tenant_id: 'tenant-a',
    kind: 'footfall_data',
    agent_id: 'agent-1',
    camera_id: 'cam-1',
    ts: TS,
    data: [{ line_entrance_id: 1, name: 'east', in: 3, out: 1 }],
    ...overrides,
  } as Record<string, unknown>;
  if (Array.isArray(body.data)) {
    body.data = body.data.map((item, index) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? { sourceEventId: `publisher-event-${index + 1}`, ...item }
        : item,
    );
  }
  return [
    ...Object.entries(outer)
      .filter(([, value]) => value !== undefined)
      .flatMap(([key, value]) => [key, value!]),
    'meta',
    JSON.stringify(body),
  ];
}
function exactSource(sourceMessageId = '1000-1') {
  return {
    sourceStreamName: 'analytics:footfall',
    sourceMessageId,
    exactCrossingDelivery: true as const,
  };
}
function owner() {
  // Explicit collection double: the reusable core's separate Mongo suite covers the actual engine.
  const rows = new Map<string, CrossingLedgerDocument>();
  const indexes = [
    { name: '_id_', key: { _id: 1 } },
    {
      name: 'exact_crossing_scoped_order_v1',
      key: { tenantId: 1, cameraId: 1, boundaryId: 1, observedAt: 1, _id: 1 },
    },
  ];
  const collection = {
    listIndexes: jest.fn(() => ({ toArray: async () => indexes })),
    createIndex: jest.fn(),
    insertOne: jest.fn(
      async (row: CrossingLedgerDocument, options?: { session?: { rows: typeof rows } }) => {
        const target = options?.session?.rows ?? rows;
        if (target.has(row._id)) throw Object.assign(new Error('duplicate'), { code: 11000 });
        target.set(row._id, row);
        return { acknowledged: true, insertedId: row._id };
      },
    ),
    findOne: jest.fn(
      async (
        filter: { _id: string; tenantId?: string },
        options?: { session?: { rows: typeof rows } },
      ) => {
        const row = (options?.session?.rows ?? rows).get(filter._id);
        return row?.tenantId === filter.tenantId ? row : null;
      },
    ),
  };
  const connection = {
    readyState: 1,
    db: { databaseName: ENV.ANALYTICS_MONGO_DB, collection: jest.fn(() => collection) },
    startSession: jest.fn(async () => {
      let active = false;
      const session = {
        rows: new Map(rows),
        startTransaction: jest.fn(() => {
          active = true;
        }),
        inTransaction: () => active,
        commitTransaction: jest.fn(async () => {
          rows.clear();
          session.rows.forEach((row, key) => rows.set(key, row));
          active = false;
        }),
        abortTransaction: jest.fn(async () => {
          active = false;
        }),
        endSession: jest.fn(async () => undefined),
      };
      return session;
    }),
  } as unknown as Connection;
  return { rows, indexes, collection, connection };
}

describe('exact-crossing adapter configuration', () => {
  it('defaults off without reading any registry, and rejects non-boolean enablement', () => {
    const read = jest.fn();
    expect(adapterModule.loadExactCrossingAdapterConfig({}, read)).toBeNull();
    expect(
      adapterModule.loadExactCrossingAdapterConfig(
        { ...ENV, ANALYTICS_EXACT_CROSSING_ENABLED: 'false' },
        read,
      ),
    ).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(() =>
      adapterModule.loadExactCrossingAdapterConfig(
        { ...ENV, ANALYTICS_EXACT_CROSSING_ENABLED: '1' },
        read,
      ),
    ).toThrow('invalid_config');
  });

  it('allows only an explicit issued configuration requirement on a v2 assignment', () => {
    const { coverage, ...base } = fixture();
    const v2Row = { ...base.assignments[0], allowedContractVersions: [2] };
    const load = (value: unknown) => adapterModule.loadExactCrossingAdapterConfig(ENV, () => Buffer.from(JSON.stringify(value)));
    expect(load({ ...base, contractVersion: 2, assignments: [v2Row] })?.assignments[0]).toEqual(v2Row);
    expect(load({ ...base, contractVersion: 2, assignments: [{ ...v2Row, requireIssuedConfiguration: true }] })?.assignments[0])
      .toMatchObject({ requireIssuedConfiguration: true });
    for (const invalid of [false, 'true', null])
      expect(() => load({ ...base, contractVersion: 2, assignments: [{ ...v2Row, requireIssuedConfiguration: invalid }] }))
        .toThrow('invalid_config');
    expect(() => load({ ...base, coverage, assignments: [{ ...base.assignments[0], requireIssuedConfiguration: true }] }))
      .toThrow('invalid_config');
  });

  it.each([
    'ANALYTICS_EXACT_CROSSING_CONFIG_FILE',
    'ANALYTICS_EXACT_CROSSING_CONFIG_MAX_BYTES',
    'ANALYTICS_MONGO_DB',
  ] as const)('requires explicit %s when enabled', (key) => {
    expect(() => parse(fixture(), { ...ENV, [key]: '' })).toThrow('invalid_config');
  });

  it('refuses an absent/malformed/oversized file and an empty or over-limit registry', () => {
    expect(() =>
      adapterModule.loadExactCrossingAdapterConfig(ENV, () => {
        throw new Error('private file details');
      }),
    ).toThrow('Exact crossing adapter: invalid_config');
    expect(() => adapterModule.loadExactCrossingAdapterConfig(ENV, () => Buffer.from('{'))).toThrow(
      'invalid_config',
    );
    expect(() =>
      adapterModule.loadExactCrossingAdapterConfig(ENV, () => Buffer.alloc(8193)),
    ).toThrow('invalid_config');
    expect(() => parse({ ...fixture(), assignments: [] })).toThrow('invalid_config');
    expect(() =>
      parse({
        ...fixture(),
        registryMaxEntries: 1,
        assignments: [
          ...fixture().assignments,
          { ...fixture().assignments[0], itemKey: '2', boundaryId: 'west' },
        ],
      }),
    ).toThrow('invalid_config');
  });

  it.each([
    'maxIdentityBytes',
    'maxAssignments',
    'maxRangeMs',
    'maxPageSize',
    'maxAggregateEvents',
    'queryTimeoutMs',
  ] as const)('requires explicit positive %s rather than installing a default', (key) => {
    expect(() => parse({ ...fixture(), limits: { ...fixture().limits, [key]: 0 } })).toThrow(
      'invalid_config',
    );
  });

  it('rejects duplicate or ambiguous item/boundary ownership, mixed generations and unapproved versions', () => {
    const original = fixture().assignments[0];
    for (const changed of [
      original,
      { ...original, boundaryId: 'other' },
      { ...original, itemKey: '2' },
      { ...original, publisherGeneration: 'generation-2', itemKey: '2', boundaryId: 'other' },
    ]) {
      expect(() => parse({ ...fixture(), assignments: [original, changed] })).toThrow(
        'invalid_config',
      );
    }
    expect(() =>
      parse({ ...fixture(), assignments: [{ ...original, allowedContractVersions: [2] }] }),
    ).toThrow('invalid_config');
    expect(() =>
      parse({ ...fixture(), assignments: [{ ...original, sourceStream: 'analytics:footfall' }] }),
    ).toThrow('invalid_config');
    expect(() =>
      parse({ ...fixture(), assignments: [{ ...original, itemKey: 'bad-\uD800' }] }),
    ).toThrow('invalid_config');
  });

  it('requires an explicit bounded consumer cutover', () => {
    expect(() => parse({ ...fixture(), consumer: undefined } as never)).toThrow('invalid_config');
    expect(() =>
      parse({ ...fixture(), consumer: { ...fixture().consumer, startId: '$' } }),
    ).toThrow('invalid_config');
  });

  it('claims only the configured publisher generation and publisher-scoped stream', async () => {
    const db = owner();
    const adapter = await adapterModule.ExactCrossingBridgeAdapter.initialize(
      parse(),
      db.connection,
    );
    expect(adapter.claimsFootfallDelivery(fields())).toBe(true);
    // A missing delivery ID is still this fixture's traffic and must reach strict validation.
    expect(adapter.claimsFootfallDelivery(fields({}, { source_message_id: undefined }))).toBe(true);
    expect(adapter.claimsFootfallDelivery(['meta', '{}'])).toBe(false);
    expect(adapter.claimsFootfallDelivery(fields({}, { publisher_id: 'other' }))).toBe(false);
    expect(adapter.claimsFootfallDelivery(fields({}, { publisher_generation: 'other' }))).toBe(
      false,
    );
    expect(adapter.claimsFootfallDelivery(fields({}, { source_stream: 'other' }))).toBe(false);
  });
});

describe('AnalyticsService gated exact crossing boot and ingress (collection double)', () => {
  const previousEnv = process.env;
  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...previousEnv, ANALYTICS_EXACT_CROSSING_ENABLED: 'false' };
    jest.spyOn(ClientProxyFactory, 'create').mockReturnValue({
      close: jest.fn(),
      send: jest.fn().mockReturnValue(of({})),
      emit: jest.fn(),
      connect: jest.fn(),
    } as never);
    (Redis as unknown as jest.Mock).mockImplementation(() => ({
      connect: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue(undefined),
      call: jest.fn().mockResolvedValue('OK'),
      disconnect: jest.fn(),
    }));
  });
  afterEach(() => {
    process.env = previousEnv;
    jest.restoreAllMocks();
  });

  function service(connection?: Connection, enabled = true, invalidConfiguration = false) {
    const config = enabled ? parse() : null;
    const loader = jest.spyOn(adapterModule, 'loadExactCrossingAdapterConfig');
    if (invalidConfiguration)
      loader.mockImplementation(() => {
        throw new Error('private invalid fixture detail');
      });
    else loader.mockReturnValue(config);
    const lean = (rows: unknown[]) => ({ lean: async () => rows });
    const value = new AnalyticsService(
      {} as never,
      {} as never,
      {
        find: jest.fn(() =>
          lean([
            { tenantId: 'tenant-a', id: 'agent-1-cam-1', cameraId: 'cam-1', name: 'Food Court' },
            { tenantId: 'tenant-b', id: 'agent-1-cam-1', cameraId: 'cam-1' },
            { tenantId: 'tenant-a', id: 'agent-1-cam-2', cameraId: 'cam-2' },
          ]),
        ),
      } as never,
      {
        find: jest.fn(() =>
          lean([
            { tenantId: 'tenant-a', id: 'agent-1' },
            { tenantId: 'tenant-b', id: 'agent-1' },
          ]),
        ),
      } as never,
      { find: jest.fn(() => lean([])) } as never,
      {} as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
      undefined,
      undefined,
      connection,
    );
    // Exercise real boot/registry and accumulation; don't run unrelated long-lived Redis/backfill loops.
    const internal = value as unknown as {
      consumeStream: () => Promise<void>;
      consumeExactFootfall: () => Promise<void>;
      exactConsumer: ExactCrossingConsumer;
      pollExactFootfallOnce: (consumer: ExactCrossingConsumer) => Promise<void>;
      redisRetryTimer: NodeJS.Timeout | null;
      exactRetryTimer: NodeJS.Timeout | null;
      startExactCrossing: () => Promise<void>;
      ensureLprVisitSessionBackfill: () => Promise<void>;
      accumulate: (
        fields: string[],
        kind: 'footfall',
        source?: {
          sourceStreamName: string;
          sourceMessageId: string;
          exactCrossingDelivery?: true;
        },
      ) => Promise<void>;
      pendingUpdates: Map<string, { deltaIn: number }>;
    };
    jest.spyOn(internal, 'consumeStream').mockResolvedValue(undefined);
    jest.spyOn(internal, 'consumeExactFootfall').mockResolvedValue(undefined);
    jest.spyOn(internal, 'ensureLprVisitSessionBackfill').mockResolvedValue(undefined);
    return { value, internal, loader };
  }
  async function withBoot(
    run: (context: ReturnType<typeof service> & ReturnType<typeof owner>) => Promise<void>,
  ) {
    const db = owner(),
      app = service(db.connection);
    await app.value.onModuleInit();
    try {
      await run({ ...app, ...db });
    } finally {
      app.internal.pendingUpdates.clear();
      await app.value.onModuleDestroy();
    }
  }

  it('keeps the existing constructor/default-off consumer compatible without an owner connection', async () => {
    const app = service(undefined, false);
    expect(app.value.getExactCrossingStatus()).toEqual({
      enabled: false,
      ready: true,
      state: 'disabled',
    });
    await app.value.onModuleInit();
    expect(Redis).toHaveBeenCalledTimes(1);
    await app.internal.accumulate(fields(), 'footfall');
    expect(app.internal.pendingUpdates.get('tenant-a:agent-1-cam-1_f1')?.deltaIn).toBe(3);
    app.internal.pendingUpdates.clear();
    const injection = Reflect.getMetadata('self:paramtypes', AnalyticsService) as Array<{
      index: number;
      param: unknown;
    }>;
    expect(injection).toContainEqual({ index: 11, param: getConnectionToken() });
    await app.value.onModuleDestroy();
    expect(app.value.getExactCrossingStatus()).toEqual({
      enabled: false,
      ready: true,
      state: 'disabled',
    });
  });

  it('excludes the exact publisher tuple while keeping unrelated shared footfall active', async () => {
    await withBoot(async ({ internal, rows }) => {
      await internal.accumulate(fields(), 'footfall');
      expect(internal.pendingUpdates.size).toBe(0);
      await internal.accumulate(fields({}, { publisher_id: 'unrelated-publisher' }), 'footfall');
      expect(internal.pendingUpdates.get('tenant-a:agent-1-cam-1_f1')?.deltaIn).toBe(3);
      expect(rows.size).toBe(0);
      expect(internal.consumeStream).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'analytics:footfall', type: 'footfall' }),
      );
      expect(internal.consumeExactFootfall).toHaveBeenCalledTimes(1);
    });
  });

  it('adds the exact fact only for the assigned boundary without a legacy additive update', async () => {
    await withBoot(async ({ internal, rows }) => {
      await internal.accumulate(fields(), 'footfall');
      await internal.accumulate(fields(), 'footfall', exactSource());
      expect(internal.pendingUpdates.size).toBe(0);
      expect([...rows.values()]).toHaveLength(1);
      expect([...rows.values()][0]).toMatchObject({
        tenantId: 'tenant-a',
        cameraId: 'agent-1-cam-1',
        boundaryId: 'food-court-east',
        entryDelta: expect.anything(),
        exitDelta: expect.anything(),
      });
      await expect(
        internal.accumulate(
          fields({ data: [{ line_entrance_id: 2, name: 'other', in: 9, out: 0 }] }),
          'footfall',
          exactSource('1000-2'),
        ),
      ).rejects.toMatchObject({ code: 'unresolved_scope' });
      expect([...rows.values()]).toHaveLength(1);
    });
  });

  it('keeps shared readers active when optional exact configuration is invalid', async () => {
    const app = service(undefined, true, true);
    try {
      await app.value.onModuleInit();
      expect(app.value.getExactCrossingStatus()).toEqual({
        enabled: true,
        ready: false,
        state: 'unavailable',
      });
      expect(app.internal.consumeStream).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'footfall' }),
      );
      expect(Redis).toHaveBeenCalledTimes(1);
    } finally {
      await app.value.onModuleDestroy();
    }
  });

  it('acknowledges unrelated shared-stream traffic without writing the exact ledger', async () => {
    const db = owner();
    let delivered = false;
    const exactCall = jest.fn(async (command: string): Promise<unknown> => {
      if (command === 'XGROUP') return 'OK';
      if (command === 'XAUTOCLAIM') return ['0-0', []];
      if (command === 'XREADGROUP') {
        if (delivered) return null;
        delivered = true;
        return [
          ['analytics:footfall', [['1000-9', fields({}, { publisher_id: 'another-publisher' })]]],
        ];
      }
      if (command === 'XACK') return 1;
      throw new Error(`unexpected ${command}`);
    });
    jest
      .mocked(Redis)
      .mockImplementationOnce(
        () =>
          ({
            connect: jest.fn().mockResolvedValue(undefined),
            disconnect: jest.fn(),
            quit: jest.fn().mockResolvedValue(undefined),
          }) as never,
      )
      .mockImplementationOnce(
        () =>
          ({
            connect: jest.fn().mockResolvedValue(undefined),
            disconnect: jest.fn(),
            call: exactCall,
          }) as never,
      );
    const app = service(db.connection);
    try {
      await app.value.onModuleInit();
      await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
      expect(exactCall).toHaveBeenCalledWith(
        'XACK',
        'analytics:footfall',
        fixture().consumer.group,
        '1000-9',
      );
      expect(db.rows.size).toBe(0);
      expect(app.value.getExactCrossingStatus().ready).toBe(true);
      expect(app.internal.consumeStream).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'footfall' }),
      );
    } finally {
      await app.value.onModuleDestroy();
    }
  });

  it('retains and retries invalid traffic from the configured fixture publisher', async () => {
    const db = owner();
    const invalid = fields({
      kind: 'perimeter_data',
      data: [{ perimeter_id: 1, occupancy: 87 }],
    });
    let delivered = false;
    const exactCall = jest.fn(async (command: string): Promise<unknown> => {
      if (command === 'XGROUP') return 'OK';
      if (command === 'XAUTOCLAIM') return delivered ? ['0-0', [['1000-8', invalid]]] : ['0-0', []];
      if (command === 'XREADGROUP') {
        delivered = true;
        return [['analytics:footfall', [['1000-8', invalid]]]];
      }
      if (command === 'XACK') return 1;
      throw new Error(`unexpected ${command}`);
    });
    jest
      .mocked(Redis)
      .mockImplementationOnce(
        () =>
          ({
            connect: jest.fn().mockResolvedValue(undefined),
            disconnect: jest.fn(),
            quit: jest.fn().mockResolvedValue(undefined),
          }) as never,
      )
      .mockImplementationOnce(
        () =>
          ({
            connect: jest.fn().mockResolvedValue(undefined),
            disconnect: jest.fn(),
            call: exactCall,
          }) as never,
      );
    const app = service(db.connection);
    try {
      await app.value.onModuleInit();
      await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
      await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
      expect(exactCall.mock.calls.filter(([command]) => command === 'XREADGROUP')).toHaveLength(1);
      expect(exactCall.mock.calls.filter(([command]) => command === 'XAUTOCLAIM')).toHaveLength(2);
      expect(exactCall.mock.calls.filter(([command]) => command === 'XACK')).toHaveLength(0);
      expect(db.rows.size).toBe(0);
      expect(app.value.getExactCrossingStatus().ready).toBe(false);
      expect(app.internal.consumeStream).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'footfall' }),
      );
    } finally {
      await app.value.onModuleDestroy();
    }
  });

  it('keeps XGROUP NOPERM startup unready through retry until a complete poll proves recovery', async () => {
    const app = service(owner().connection);
    let denied = true;
    const call = jest.fn(async (command: string) => {
      if (command === 'XGROUP') {
        if (denied) throw new Error('NOPERM no permission for XGROUP');
        return 'OK';
      }
      return command === 'XAUTOCLAIM' ? ['0-0', []] : null;
    });
    jest.mocked(Redis).mockImplementation(
      () =>
        ({
          connect: jest.fn().mockResolvedValue(undefined),
          disconnect: jest.fn(),
          quit: jest.fn().mockResolvedValue(undefined),
          call,
        }) as never,
    );
    try {
      expect(app.value.getExactCrossingStatus().ready).toBe(false);
      await app.value.onModuleInit();
      expect(app.value.getExactCrossingStatus()).toEqual({
        enabled: true,
        ready: false,
        state: 'unavailable',
      });
      expect(app.internal.consumeExactFootfall).not.toHaveBeenCalled();
      expect(call.mock.calls.some(([name]) => name === 'XAUTOCLAIM')).toBe(false);
      denied = false;
      clearTimeout(app.internal.exactRetryTimer!);
      Object.assign(app.internal, { exactRetryTimer: null });
      await app.internal.startExactCrossing();
      expect(app.value.getExactCrossingStatus().ready).toBe(false);
      await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
      expect(app.value.getExactCrossingStatus()).toEqual({
        enabled: true,
        ready: true,
        state: 'ready',
      });
    } finally {
      await app.value.onModuleDestroy();
    }
  });

  it.each([
    ['XAUTOCLAIM', "ERR unknown command 'XAUTOCLAIM'"],
    ['XAUTOCLAIM', 'NOPERM no permission for XAUTOCLAIM'],
    ['XREADGROUP', 'connection lost'],
    ['XACK', 'NOPERM no permission for XACK'],
  ])(
    'fails readiness on %s transport failure and recovers after successful polling (%s)',
    async (command, message) => {
      const app = service(owner().connection);
      let failedCommand: string | null = command;
      let ackPending = false;
      const call = jest.fn(async (name: string, ...args: string[]) => {
        if (name === failedCommand) {
          if (name === 'XACK') ackPending = true;
          throw new Error(message);
        }
        if (name === 'XGROUP') return 'OK';
        if (name === 'XPENDING') {
          if (args.length > 2)
            return ackPending ? [[args[2], 'analytics-exact-test', 1000, 1]] : [];
          return [ackPending ? 1 : 0, null, null, []];
        }
        if (name === 'XAUTOCLAIM')
          return ackPending ? ['0-0', [['1000-1', fields()]]] : ['0-0', []];
        if (name === 'XREADGROUP' && command === 'XACK')
          return [['analytics:footfall', [['1000-1', fields()]]]];
        if (name === 'XACK') {
          ackPending = false;
          return 1;
        }
        return null;
      });
      jest.mocked(Redis).mockImplementation(
        () =>
          ({
            connect: jest.fn().mockResolvedValue(undefined),
            disconnect: jest.fn(),
            quit: jest.fn().mockResolvedValue(undefined),
            call,
          }) as never,
      );
      try {
        await app.value.onModuleInit();
        expect(app.value.getExactCrossingStatus()).toEqual({
          enabled: true,
          ready: false,
          state: 'starting',
        });
        await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
        expect(app.value.getExactCrossingStatus()).toEqual({
          enabled: true,
          ready: false,
          state: 'unavailable',
        });
        failedCommand = null;
        await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
        expect(app.value.getExactCrossingStatus().ready).toBe(true);
        failedCommand = command;
        await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
        expect(app.value.getExactCrossingStatus().ready).toBe(false);
        failedCommand = null;
        await app.internal.pollExactFootfallOnce(app.internal.exactConsumer);
        expect(app.value.getExactCrossingStatus().ready).toBe(true);
      } finally {
        await app.value.onModuleDestroy();
        expect(app.value.getExactCrossingStatus()).toEqual({
          enabled: true,
          ready: false,
          state: 'stopped',
        });
      }
    },
  );

  it('keeps normal readers active when exact transaction readiness fails', async () => {
    const db = owner();
    jest
      .mocked(db.connection.startSession)
      .mockRejectedValueOnce(new Error('transactions unavailable'));
    const app = service(db.connection);
    try {
      await expect(app.value.onModuleInit()).resolves.toBeUndefined();
      expect(app.value.getExactCrossingStatus()).toMatchObject({
        enabled: true,
        ready: false,
        state: 'unavailable',
      });
      expect(app.internal.consumeStream).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'footfall' }),
      );
      expect(Redis).toHaveBeenCalledTimes(1);
    } finally {
      await app.value.onModuleDestroy();
    }
  });

  it('keeps normal readers active when the exact topology check fails', async () => {
    const db = owner(),
      app = service(db.connection);
    jest
      .spyOn(app.value as never as { refreshRegistry: () => Promise<void> }, 'refreshRegistry')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('registry unavailable'));
    try {
      await expect(app.value.onModuleInit()).resolves.toBeUndefined();
      expect(app.value.getExactCrossingStatus()).toMatchObject({
        enabled: true,
        ready: false,
        state: 'unavailable',
      });
      expect(app.internal.consumeStream).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'footfall' }),
      );
      expect(Redis).toHaveBeenCalledTimes(1);
    } finally {
      await app.value.onModuleDestroy();
    }
  });

  it('rejects malformed and disguised exact stream messages without legacy fallback', async () => {
    await withBoot(async ({ internal, rows }) => {
      for (const message of [
        ['meta', 'null'],
        ['meta', '[]'],
        ['other', 'missing'],
        fields({ kind: 'perimeter_data', data: [{ perimeter_id: 1, occupancy: 87 }] }),
      ]) {
        await expect(internal.accumulate(message, 'footfall', exactSource())).rejects.toMatchObject(
          {
            code: 'invalid_item',
          },
        );
      }
      expect(rows.size).toBe(0);
      expect(internal.pendingUpdates.size).toBe(0);
    });
  });

  it.each([
    'missing',
    'wrong-database',
    'disconnected',
    'missing-query-index',
    'missing-id-index',
    'hidden-query-index',
    'ttl',
    'unavailable',
  ] as const)(
    'keeps normal counting active when exact owner prerequisites are %s',
    async (failure) => {
      const db = owner();
      if (failure === 'wrong-database')
        Object.assign(db.connection.db!, { databaseName: 'other-owner' });
      if (failure === 'disconnected') Object.assign(db.connection, { readyState: 0 });
      if (failure === 'missing-query-index') db.indexes.pop();
      if (failure === 'missing-id-index') db.indexes.shift();
      if (failure === 'hidden-query-index') Object.assign(db.indexes[1], { hidden: true });
      if (failure === 'ttl') Object.assign(db.indexes[1], { expireAfterSeconds: 10 });
      if (failure === 'unavailable')
        db.collection.listIndexes.mockImplementationOnce(() => {
          throw new Error('private datastore detail');
        });
      const app = service(failure === 'missing' ? undefined : db.connection);
      try {
        await expect(app.value.onModuleInit()).resolves.toBeUndefined();
        expect(app.value.getExactCrossingStatus()).toMatchObject({
          enabled: true,
          ready: false,
          state: 'unavailable',
        });
        expect(app.internal.consumeStream).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'footfall' }),
        );
        expect(Redis).toHaveBeenCalledTimes(1);
        expect(db.rows.size).toBe(0);
        expect(db.collection.createIndex).not.toHaveBeenCalled();
      } finally {
        await app.value.onModuleDestroy();
      }
    },
  );

  it('registers on the owner connection and keeps replay identity in the publisher event rather than Redis delivery IDs', async () => {
    await withBoot(async ({ internal, loader, rows, collection, connection }) => {
      expect(connection.db!.collection).toHaveBeenCalledWith(EXACT_CROSSING_COLLECTION);
      expect(collection.createIndex).not.toHaveBeenCalled();
      const forged = {
        publisher_id: 'body-forged',
        publisher_generation: 'retired',
        source_stream: 'internal',
        source_message_id: '999-1',
        contractVersion: 99,
        sourceEventId: 'body-forged',
      };
      await internal.accumulate(fields(forged), 'footfall', {
        sourceStreamName: 'analytics:footfall',
        sourceMessageId: '11-1',
        exactCrossingDelivery: true,
      });
      await internal.accumulate(fields(), 'footfall', {
        sourceStreamName: 'different:internal',
        sourceMessageId: '22-2',
        exactCrossingDelivery: true,
      });
      expect(loader).toHaveBeenCalledTimes(1);
      expect(rows.size).toBe(1);
      const row = [...rows.values()][0];
      expect(row).toMatchObject({
        tenantId: 'tenant-a',
        publisherId: 'publisher-a',
        producerGeneration: 'generation-1',
        cameraId: 'agent-1-cam-1',
        boundaryId: 'food-court-east',
        contractVersion: 1,
        observedAt: new Date(TS),
      });
      expect(row.sourceEventId).toBe('publisher-event-1');
      expect(row.entryDelta.toString()).toBe('3');
      expect(row.exitDelta.toString()).toBe('1');
      expect(internal.pendingUpdates.size).toBe(0);
      expect(internal.consumeExactFootfall).toHaveBeenCalledTimes(1);
      expect(internal.consumeStream).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'footfall' }),
      );
    });
  });

  it('surfaces content conflict without adding an exact row or accumulating the conflicting legacy delta', async () => {
    await withBoot(async ({ internal, rows }) => {
      await internal.accumulate(fields(), 'footfall', exactSource());
      await expect(
        internal.accumulate(
          fields({ data: [{ line_entrance_id: 1, in: 4, out: 1 }] }),
          'footfall',
          exactSource(),
        ),
      ).rejects.toMatchObject({ code: 'content_conflict' });
      expect(rows.size).toBe(1);
      expect(internal.pendingUpdates.size).toBe(0);
    });
  });

  it.each(['publisher_id', 'publisher_generation', 'source_stream', 'source_message_id'])(
    'refuses missing outer %s despite matching claims in the body',
    async (key) => {
      await withBoot(async ({ internal, rows }) => {
        const bodyStamps = Object.fromEntries(
          fields()
            .slice(0, 8)
            .reduce<string[][]>(
              (pairs, value, index, all) =>
                index % 2 ? pairs : [...pairs, [value, all[index + 1]]],
              [],
            ),
        );
        await expect(
          internal.accumulate(fields(bodyStamps, { [key]: undefined }), 'footfall', exactSource()),
        ).rejects.toMatchObject({ code: 'invalid_stamps' });
        expect(rows.size).toBe(0);
        expect(internal.pendingUpdates.size).toBe(0);
      });
    },
  );

  it('rejects duplicate outer stamps and refuses a source message ID that is not a Redis entry identity', async () => {
    await withBoot(async ({ internal, rows }) => {
      await expect(
        internal.accumulate(
          [...fields(), 'publisher_id', 'publisher-a'],
          'footfall',
          exactSource(),
        ),
      ).rejects.toMatchObject({ code: 'invalid_stamps' });
      await expect(
        internal.accumulate(
          fields({}, { source_message_id: 'arbitrary' }),
          'footfall',
          exactSource(),
        ),
      ).rejects.toMatchObject({ code: 'invalid_stamps' });
      expect(rows.size).toBe(0);
    });
  });

  it.each([
    [{ tenant_id: 'tenant-b' }, {}],
    [{ camera_id: 'cam-2' }, {}],
    [{ camera_id: 'unknown' }, {}],
    [{ data: [{ line_entrance_id: 2, in: 3, out: 1 }] }, {}],
    [{}, { publisher_id: 'other' }],
    [{}, { publisher_generation: 'generation-2' }],
    [{}, { source_stream: 'analytics:footfall' }],
  ])('refuses an unassigned or registry-invalid scope (%j, %j)', async (body, stamps) => {
    await withBoot(async ({ internal, rows }) => {
      await expect(
        internal.accumulate(fields(body, stamps), 'footfall', exactSource()),
      ).rejects.toMatchObject({ code: 'unresolved_scope' });
      expect(rows.size).toBe(0);
      expect(internal.pendingUpdates.size).toBe(0);
    });
  });

  it('does not fabricate crossings for zero/zero and validates all items before the first write', async () => {
    await withBoot(async ({ internal, rows, collection }) => {
      await internal.accumulate(
        fields({ data: [{ line_entrance_id: 1, in: 0, out: 0 }] }),
        'footfall',
        exactSource(),
      );
      expect(rows.size).toBe(0);
      expect(collection.insertOne).not.toHaveBeenCalled();
      await expect(
        internal.accumulate(
          fields({
            data: [
              { line_entrance_id: 1, in: 3, out: 1 },
              { line_entrance_id: 2, in: 1, out: 0 },
            ],
          }),
          'footfall',
          exactSource(),
        ),
      ).rejects.toMatchObject({ code: 'unresolved_scope' });
      expect(rows.size).toBe(0);
    });
  });

  it('refuses a zero/zero replay that changes an already accepted crossing', async () => {
    await withBoot(async ({ internal, rows }) => {
      await internal.accumulate(fields(), 'footfall', exactSource());
      await expect(
        internal.accumulate(
          fields({ data: [{ line_entrance_id: 1, in: 0, out: 0 }] }),
          'footfall',
          exactSource(),
        ),
      ).rejects.toMatchObject({ code: 'content_conflict' });
      expect(rows.size).toBe(1);
      expect(internal.pendingUpdates.size).toBe(0);
    });
  });

  it.each([
    { ts: undefined },
    { ts: String(TS) },
    { ts: -1 },
    { data: [{ line_entrance_id: 1, in: '3', out: 1 }] },
    { data: [{ line_entrance_id: 1, in: -1, out: 1 }] },
    { data: [{ line_entrance_id: 1, in: 1.5, out: 0 }] },
    { data: [{ name: 'east', in: 3, out: 1 }] },
    { data: Array.from({ length: 11 }, () => ({ line_entrance_id: 1, in: 1, out: 0 })) },
  ])('rejects malformed or unbounded exact inputs: %j', async (body) => {
    await withBoot(async ({ internal, rows }) => {
      await expect(
        internal.accumulate(fields(body), 'footfall', exactSource()),
      ).rejects.toMatchObject({ code: 'invalid_item' });
      expect(rows.size).toBe(0);
      expect(internal.pendingUpdates.size).toBe(0);
    });
  });

  it('propagates durable write failure without legacy fallback or raw datastore details', async () => {
    await withBoot(async ({ internal, collection, rows }) => {
      collection.insertOne.mockRejectedValueOnce(new Error('private datastore details'));
      await expect(internal.accumulate(fields(), 'footfall', exactSource())).rejects.toMatchObject({
        code: 'persistence_unavailable',
        message: 'Exact crossing ledger: persistence_unavailable',
      });
      expect(rows.size).toBe(0);
      expect(internal.pendingUpdates.size).toBe(0);
    });
  });

  it('rolls back an earlier new item when a later item conflicts, then accepts and replays a corrected whole batch', async () => {
    const db = owner();
    const assignments = [
      fixture().assignments[0],
      { ...fixture().assignments[0], itemKey: '2', boundaryId: 'west' },
    ];
    const adapter = await adapterModule.ExactCrossingBridgeAdapter.initialize(
      parse({ ...fixture(), assignments }),
      db.connection,
    );
    const scope = { tenantId: 'tenant-a', canonicalCameraId: 'agent-1-cam-1' };
    await adapter.acceptFootfallItems(
      fields(),
      scope,
      [{ line_entrance_id: 2, sourceEventId: 'publisher-event-2', in: 3, out: 1 }],
      TS,
    );
    await expect(
      adapter.acceptFootfallItems(
        fields(),
        scope,
        [
          { line_entrance_id: 1, sourceEventId: 'publisher-event-1', in: 2, out: 0 },
          { line_entrance_id: 2, sourceEventId: 'publisher-event-2', in: 4, out: 1 },
        ],
        TS,
      ),
    ).rejects.toMatchObject({ code: 'content_conflict' });
    expect(db.rows.size).toBe(1);
    const valid = [
      { line_entrance_id: 1, sourceEventId: 'publisher-event-1', in: 2, out: 0 },
      { line_entrance_id: 2, sourceEventId: 'publisher-event-2', in: 3, out: 1 },
    ];
    await adapter.acceptFootfallItems(fields(), scope, valid, TS);
    await adapter.acceptFootfallItems(fields(), scope, valid, TS);
    expect(db.rows.size).toBe(2);
  });

  it('rolls back the entire batch when a later durable write fails', async () => {
    const db = owner();
    const adapter = await adapterModule.ExactCrossingBridgeAdapter.initialize(
      parse({
        ...fixture(),
        assignments: [
          fixture().assignments[0],
          { ...fixture().assignments[0], itemKey: '2', boundaryId: 'west' },
        ],
      }),
      db.connection,
    );
    const insert = db.collection.insertOne.getMockImplementation()!;
    db.collection.insertOne
      .mockImplementationOnce(insert)
      .mockRejectedValueOnce(new Error('second insert failed'));
    await expect(
      adapter.acceptFootfallItems(
        fields(),
        { tenantId: 'tenant-a', canonicalCameraId: 'agent-1-cam-1' },
        [
          { line_entrance_id: 1, sourceEventId: 'publisher-event-1', in: 2, out: 0 },
          { line_entrance_id: 2, sourceEventId: 'publisher-event-2', in: 3, out: 1 },
        ],
        TS,
      ),
    ).rejects.toMatchObject({ code: 'persistence_unavailable' });
    expect(db.rows.size).toBe(0);
  });
});
