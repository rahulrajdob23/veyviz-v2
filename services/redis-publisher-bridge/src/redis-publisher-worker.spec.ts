import {
  emptyPollStats,
  mergePollStats,
  RedisPublisherWorker,
  type RedisPublisherWorkerRedisClient,
} from './redis-publisher-worker';
import type { RegisteredRedisPublisher } from './redis-publisher-bridge';

class FakeRedis implements RedisPublisherWorkerRedisClient {
  public readonly xreadCalls: unknown[][] = [];
  public readonly xaddCalls: unknown[][] = [];
  private readonly batches: Array<unknown[] | null>;

  constructor(batches: Array<unknown[] | null>) {
    this.batches = [...batches];
  }

  async xread(...args: unknown[]): Promise<unknown[] | null> {
    this.xreadCalls.push(args);
    return this.batches.shift() ?? null;
  }

  async xadd(...args: unknown[]): Promise<string> {
    this.xaddCalls.push(args);
    return `${Date.now()}-0`;
  }
}

const publisher: RegisteredRedisPublisher = {
  publisherId: 'kgf-ai',
  tenantId: 'kgf-studio',
  username: 'redis_kgf_ai_writer',
  status: 'active',
  allowedStreams: ['analytics:lnpr'],
};

describe('RedisPublisherWorker', () => {
  it('routes analytics streams to analytics Redis and occupancy streams to topology Redis', async () => {
    const multiStreamPublisher: RegisteredRedisPublisher = {
      ...publisher,
      allowedStreams: ['img:stream', 'analytics:footfall', 'analytics:perimeter', 'analytics:lnpr'],
    };
    const gatewayRedis = new FakeRedis([
      [
        [
          'tenant:kgf-studio:img:stream',
          [
            [
              '1710000000000-0',
              [
                'publisher_username',
                'redis_kgf_ai_writer',
                'meta',
                JSON.stringify({ tenant_id: 'kgf-studio', kind: 'occupancy' }),
              ],
            ],
          ],
        ],
        [
          'tenant:kgf-studio:analytics:footfall',
          [
            [
              '1710000000000-1',
              [
                'publisher_username',
                'redis_kgf_ai_writer',
                'meta',
                JSON.stringify({ tenant_id: 'kgf-studio', kind: 'footfall_data', data: [] }),
              ],
            ],
          ],
        ],
        [
          'tenant:kgf-studio:analytics:perimeter',
          [
            [
              '1710000000000-2',
              [
                'publisher_username',
                'redis_kgf_ai_writer',
                'meta',
                JSON.stringify({ tenant_id: 'kgf-studio', kind: 'perimeter_data', data: [] }),
              ],
            ],
          ],
        ],
        [
          'tenant:kgf-studio:analytics:lnpr',
          [
            [
              '1710000000000-3',
              [
                'publisher_username',
                'redis_kgf_ai_writer',
                'meta',
                JSON.stringify({ tenant_id: 'kgf-studio', kind: 'lnpr_data', data: [] }),
              ],
            ],
          ],
        ],
      ],
    ]);
    const topologyRedis = new FakeRedis([]);
    const analyticsRedis = new FakeRedis([]);
    const deadLetterRedis = new FakeRedis([]);
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: topologyRedis,
      analyticsRedis,
      deadLetterRedis,
      publishers: [multiStreamPublisher],
      streams: [
        'tenant:kgf-studio:img:stream',
        'tenant:kgf-studio:analytics:footfall',
        'tenant:kgf-studio:analytics:perimeter',
        'tenant:kgf-studio:analytics:lnpr',
      ],
      blockMs: 1,
    });

    const stats = await worker.pollOnce();

    expect(stats).toEqual({ accepted: 4, rejected: 0, rejectedByReason: {}, rejectSamples: {} });
    expect(topologyRedis.xaddCalls.map((call) => call[0])).toEqual(['img:stream']);
    expect(analyticsRedis.xaddCalls.map((call) => call[0])).toEqual([
      'analytics:footfall',
      'analytics:perimeter',
      'analytics:lnpr',
    ]);
    expect(deadLetterRedis.xaddCalls).toEqual([]);
  });

  it('reads tenant-prefixed streams and forwards accepted messages to internal Redis', async () => {
    const gatewayRedis = new FakeRedis([
      [
        [
          'tenant:kgf-studio:analytics:lnpr',
          [
            [
              '1710000000000-0',
              [
                'publisher_username',
                'redis_kgf_ai_writer',
                'meta',
                JSON.stringify({
                  tenant_id: 'kgf-studio',
                  kind: 'lnpr_data',
                  data: [{ plate_text: 'KL07AB1234' }],
                }),
              ],
            ],
          ],
        ],
      ],
    ]);
    const internalRedis = new FakeRedis([]);
    const deadLetterRedis = new FakeRedis([]);
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis,
      publishers: [publisher],
      streams: ['tenant:kgf-studio:analytics:lnpr'],
      blockMs: 1,
    });

    const stats = await worker.pollOnce();

    expect(stats).toEqual({ accepted: 1, rejected: 0, rejectedByReason: {}, rejectSamples: {} });
    expect(gatewayRedis.xreadCalls[0]).toEqual([
      'BLOCK',
      1,
      'COUNT',
      50,
      'STREAMS',
      'tenant:kgf-studio:analytics:lnpr',
      '0-0',
    ]);
    expect(internalRedis.xaddCalls).toEqual([
      [
        'analytics:lnpr',
        'MAXLEN',
        '~',
        20000,
        '*',
        'publisher_id',
        'kgf-ai',
        'source_stream',
        'tenant:kgf-studio:analytics:lnpr',
        'source_message_id',
        '1710000000000-0',
        'meta',
        expect.stringContaining('"tenant_id":"kgf-studio"'),
      ],
    ]);
    expect(deadLetterRedis.xaddCalls).toEqual([]);
  });

  it('writes rejected messages to a tenant-scoped dead-letter stream', async () => {
    const gatewayRedis = new FakeRedis([
      [
        [
          'tenant:kgf-studio:analytics:lnpr',
          [
            [
              '1710000000000-1',
              [
                'publisher_username',
                'redis_kgf_ai_writer',
                'meta',
                JSON.stringify({ tenant_id: 'pukalakkatt-builders' }),
              ],
            ],
          ],
        ],
      ],
    ]);
    const internalRedis = new FakeRedis([]);
    const deadLetterRedis = new FakeRedis([]);
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis,
      publishers: [publisher],
      streams: ['tenant:kgf-studio:analytics:lnpr'],
      blockMs: 1,
    });

    const stats = await worker.pollOnce();

    expect(stats).toEqual({
      accepted: 0,
      rejected: 1,
      rejectedByReason: { payload_tenant_mismatch: 1 },
      rejectSamples: {
        payload_tenant_mismatch: {
          publisherUsername: 'redis_kgf_ai_writer',
          sourceStream: 'tenant:kgf-studio:analytics:lnpr',
          payloadTenantId: 'pukalakkatt-builders',
        },
      },
    });
    expect(internalRedis.xaddCalls).toEqual([]);
    expect(deadLetterRedis.xaddCalls).toEqual([
      [
        'tenant:kgf-studio:redis-publisher:dead-letter',
        'MAXLEN',
        '~',
        20000,
        '*',
        'reason',
        'payload_tenant_mismatch',
        'publisher_username',
        'redis_kgf_ai_writer',
        'source_stream',
        'tenant:kgf-studio:analytics:lnpr',
        'source_message_id',
        '1710000000000-1',
        'publisher_id',
        'kgf-ai',
        'payload_tenant_id',
        'pukalakkatt-builders',
        'internal_stream',
        'analytics:lnpr',
        'fields_json',
        expect.stringContaining('pukalakkatt-builders'),
      ],
    ]);
  });

  it('updates publishers and streams without rewinding unchanged stream checkpoints', async () => {
    const gatewayRedis = new FakeRedis([
      [
        [
          'tenant:kgf-studio:analytics:lnpr',
          [
            [
              '1710000000000-2',
              [
                'publisher_username',
                'redis_kgf_ai_writer',
                'meta',
                JSON.stringify({ tenant_id: 'kgf-studio' }),
              ],
            ],
          ],
        ],
      ],
      null,
    ]);
    const internalRedis = new FakeRedis([]);
    const deadLetterRedis = new FakeRedis([]);
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis,
      publishers: [publisher],
      streams: ['tenant:kgf-studio:analytics:lnpr'],
      blockMs: 1,
    });

    await worker.pollOnce();
    worker.updateRegistry({
      publishers: [
        publisher,
        {
          publisherId: 'puk-ai',
          tenantId: 'pukalakkatt-builders',
          username: 'redis_puk_ai_writer',
          status: 'active',
          allowedStreams: ['img:stream'],
        },
      ],
      streams: ['tenant:kgf-studio:analytics:lnpr', 'tenant:pukalakkatt-builders:img:stream'],
    });
    await worker.pollOnce();

    expect(gatewayRedis.xreadCalls[1]).toEqual([
      'BLOCK',
      1,
      'COUNT',
      50,
      'STREAMS',
      'tenant:kgf-studio:analytics:lnpr',
      'tenant:pukalakkatt-builders:img:stream',
      '1710000000000-2',
      '0-0',
    ]);
  });
});

describe('mergePollStats', () => {
  it('sums per-reason counts across polls and keeps the first sample', () => {
    const total = mergePollStats(
      mergePollStats(emptyPollStats(), {
        accepted: 1,
        rejected: 1,
        rejectedByReason: { unknown_publisher: 1 },
        rejectSamples: {
          unknown_publisher: { publisherUsername: 'first', sourceStream: 'tenant:a:img:stream' },
        },
      }),
      {
        accepted: 0,
        rejected: 2,
        rejectedByReason: { unknown_publisher: 1, invalid_payload_shape: 1 },
        rejectSamples: {
          unknown_publisher: { publisherUsername: 'second', sourceStream: 'tenant:a:img:stream' },
          invalid_payload_shape: {
            publisherUsername: 'second',
            sourceStream: 'tenant:a:img:stream',
          },
        },
      },
    );

    expect(total.accepted).toBe(1);
    expect(total.rejected).toBe(3);
    expect(total.rejectedByReason).toEqual({ unknown_publisher: 2, invalid_payload_shape: 1 });
    expect(total.rejectSamples.unknown_publisher?.publisherUsername).toBe('first');
  });
});
