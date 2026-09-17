import {
  CONSUMER_GROUP,
  emptyPollStats,
  mergePollStats,
  RedisPublisherWorker,
  sanitizeLoggedValue,
  type RedisPublisherWorkerGatewayClient,
  type RedisPublisherWorkerRedisClient,
} from './redis-publisher-worker';
import type { RegisteredRedisPublisher } from './redis-publisher-bridge';

type Entry = { id: string; fields: string[] };
type Group = { lastDelivered: string; pending: Map<string, number> };

function idOrder(id: string): [number, number] {
  const [ms, seq] = id.split('-');
  return [Number(ms), Number(seq ?? 0)];
}

function isAfter(candidate: string, cursor: string): boolean {
  const [candidateMs, candidateSeq] = idOrder(candidate);
  const [cursorMs, cursorSeq] = idOrder(cursor);
  return candidateMs > cursorMs || (candidateMs === cursorMs && candidateSeq > cursorSeq);
}

/**
 * Enough of the Redis consumer-group contract to run the pack's kill-the-bridge drill
 * offline: delivery advances a per-group cursor, delivered-but-unacknowledged entries sit
 * in a pending list, XACK removes them and XAUTOCLAIM hands them back. The live drill
 * against a real Redis is still outstanding — this is its offline proxy, not a substitute.
 */
class FakeGatewayRedis implements RedisPublisherWorkerGatewayClient {
  public readonly calls: unknown[][] = [];
  public now = 1_000_000;
  private readonly streams = new Map<string, Entry[]>();
  private readonly groups = new Map<string, Group>();
  /**
   * Plain keys, in the same instance as the groups — this is where the durable
   * `bridge:group-created:*` marker lives, and it survives a worker restart because the
   * instance does. Deleting a group does not delete it, which is the whole point.
   */
  private readonly keys = new Set<string>();
  /** Set to a message id to make its XACK throw, i.e. kill the process between forward and ack. */
  public failAckFor?: string;
  /** Set to a stream key to make its XGROUP CREATE throw, i.e. a candidate stream that refuses. */
  public failGroupCreateFor?: string;
  /** Set to make the durable marker write throw, i.e. the fail-closed path. */
  public failMarkerWrite = false;

  seed(streamKey: string, entries: Entry[]): void {
    this.streams.set(streamKey, [...(this.streams.get(streamKey) ?? []), ...entries]);
  }

  /** An operator deleting the group by hand, or a failed-over Redis that lost it. */
  deleteGroup(streamKey: string): void {
    this.groups.delete(this.groupKey(streamKey));
  }

  /**
   * The durable `bridge:group-created:*` marker deleted out of band — an eviction, a stray
   * DEL, a failover that dropped the key but not the group. The group stays; only the marker
   * that decides its re-create start id is gone.
   */
  deleteMarker(streamKey: string): void {
    this.keys.delete(`bridge:group-created:${streamKey}`);
  }

  /**
   * A group left behind by a bridge that predates the durable marker: it is there, and nothing
   * records that it is. The next XGROUP CREATE against it answers BUSYGROUP.
   */
  seedGroupWithoutMarker(streamKey: string): void {
    if (!this.streams.has(streamKey)) {
      this.streams.set(streamKey, []);
    }
    this.groups.set(this.groupKey(streamKey), { lastDelivered: '0-0', pending: new Map() });
  }

  groupStartIds(): string[] {
    return this.calls.filter((call) => call[0] === 'XGROUP').map((call) => String(call[4]));
  }

  markerKeys(): string[] {
    return [...this.keys];
  }

  pendingIds(streamKey: string): string[] {
    return [...(this.groups.get(this.groupKey(streamKey))?.pending.keys() ?? [])];
  }

  async call(...args: unknown[]): Promise<unknown> {
    this.calls.push(args);
    const [command] = args as [string, ...unknown[]];
    switch (command) {
      case 'XGROUP':
        return this.xgroupCreate(args as string[]);
      case 'XREADGROUP':
        return this.xreadgroup(args);
      case 'XACK':
        return this.xack(args as string[]);
      case 'XAUTOCLAIM':
        return this.xautoclaim(args);
      case 'EXISTS':
        return this.keys.has(String(args[1])) ? 1 : 0;
      case 'SET':
        if (this.failMarkerWrite) {
          throw new Error('simulated marker write failure');
        }
        this.keys.add(String(args[1]));
        return 'OK';
      default:
        throw new Error(`unexpected command ${String(command)}`);
    }
  }

  private groupKey(streamKey: string): string {
    return `${streamKey}|${CONSUMER_GROUP}`;
  }

  private xgroupCreate(args: string[]): string {
    const [, , streamKey, , startId] = args;
    if (this.failGroupCreateFor === streamKey) {
      throw new Error(`simulated XGROUP CREATE failure for ${streamKey}`);
    }
    if (!this.streams.has(streamKey)) {
      this.streams.set(streamKey, []);
    }
    if (this.groups.has(this.groupKey(streamKey))) {
      throw new Error('BUSYGROUP Consumer Group name already exists');
    }
    const entries = this.streams.get(streamKey) ?? [];
    const lastDelivered =
      startId === '$' ? (entries[entries.length - 1]?.id ?? '0-0') : (startId ?? '0-0');
    this.groups.set(this.groupKey(streamKey), { lastDelivered, pending: new Map() });
    return 'OK';
  }

  private xreadgroup(args: unknown[]): unknown[] | null {
    const count = Number(args[args.indexOf('COUNT') + 1]);
    const streamsAt = args.indexOf('STREAMS') + 1;
    const rest = args.slice(streamsAt) as string[];
    const streamKeys = rest.slice(0, rest.length / 2);
    const output: unknown[] = [];

    for (const streamKey of streamKeys) {
      const group = this.groups.get(this.groupKey(streamKey));
      if (!group) {
        throw new Error(`NOGROUP No such consumer group ${CONSUMER_GROUP} for key ${streamKey}`);
      }
      const fresh = (this.streams.get(streamKey) ?? [])
        .filter((entry) => isAfter(entry.id, group.lastDelivered))
        .slice(0, count);
      if (fresh.length === 0) {
        continue;
      }
      for (const entry of fresh) {
        group.pending.set(entry.id, this.now);
        group.lastDelivered = entry.id;
      }
      output.push([streamKey, fresh.map((entry) => [entry.id, entry.fields])]);
    }

    return output.length > 0 ? output : null;
  }

  private xack(args: string[]): number {
    const [, streamKey, , messageId] = args;
    if (this.failAckFor === messageId) {
      throw new Error('simulated process death before XACK landed');
    }
    return this.groups.get(this.groupKey(streamKey))?.pending.delete(messageId) ? 1 : 0;
  }

  /**
   * Real XAUTOCLAIM scans the pending list in id order starting at the given id, claims at
   * most COUNT of the entries it finds idle enough, and returns the id to resume the scan
   * from — `0-0` only once the scan has reached the end. A fake that always answers `0-0`
   * hides the starvation a discarded cursor causes, so this one returns the real cursor.
   */
  private xautoclaim(args: unknown[]): unknown[] {
    const [, streamKey, , , minIdleMs, startId] = args as [
      string,
      string,
      string,
      string,
      number,
      string,
    ];
    const count = Number(args[args.indexOf('COUNT') + 1]);
    const group = this.groups.get(this.groupKey(streamKey));
    if (!group) {
      throw new Error(`NOGROUP No such consumer group ${CONSUMER_GROUP} for key ${streamKey}`);
    }
    const entries = this.streams.get(streamKey) ?? [];
    const scannable = [...group.pending.entries()]
      .sort(([left], [right]) => (isAfter(left, right) ? 1 : -1))
      .filter(([id]) => id === startId || isAfter(id, startId));

    const claimed: Entry[] = [];
    let cursor = '0-0';
    for (const [id, deliveredAt] of scannable) {
      if (claimed.length >= count) {
        cursor = id;
        break;
      }
      if (this.now - deliveredAt < Number(minIdleMs)) {
        continue;
      }
      const entry = entries.find((candidate) => candidate.id === id);
      if (entry) {
        claimed.push(entry);
      }
    }
    for (const entry of claimed) {
      group.pending.set(entry.id, this.now);
    }
    return [cursor, claimed.map((entry) => [entry.id, entry.fields]), []];
  }
}

/**
 * One downstream Redis: the forwarded stream and the forward markers that guard it live in
 * the same instance, as they do in production. Two workers pointed at one FakeSink is a
 * restart against the same downstream, not two downstreams.
 */
class FakeSink implements RedisPublisherWorkerRedisClient {
  public readonly xaddCalls: unknown[][] = [];
  /** Commands in the order they were issued, so ordering is provable, not assumed. */
  public readonly commands: string[] = [];
  private readonly keys = new Set<string>();
  /** Set to a source message id to make its forward throw, i.e. die before the downstream write. */
  public failForSourceMessageId?: string;

  async xadd(...args: unknown[]): Promise<string> {
    const sourceMessageId = args[args.indexOf('source_message_id') + 1];
    if (this.failForSourceMessageId && sourceMessageId === this.failForSourceMessageId) {
      throw new Error('simulated downstream Redis failure');
    }
    this.commands.push('XADD');
    this.xaddCalls.push(args);
    return `${Date.now()}-0`;
  }

  async call(...args: unknown[]): Promise<unknown> {
    const [command, key] = args as [string, string];
    this.commands.push(command);
    switch (command) {
      case 'EXISTS':
        return this.keys.has(key) ? 1 : 0;
      case 'SET':
        // NX: a second SET on an existing key writes nothing and answers nil.
        if (this.keys.has(key)) {
          return null;
        }
        this.keys.add(key);
        return 'OK';
      default:
        throw new Error(`unexpected command ${String(command)}`);
    }
  }

  markerKeys(): string[] {
    return [...this.keys];
  }
}

const publisher: RegisteredRedisPublisher = {
  publisherId: 'kgf-ai',
  tenantId: 'kgf-studio',
  username: 'redis_kgf_ai_writer',
  status: 'active',
  allowedStreams: ['analytics:lnpr'],
};

const LNPR_STREAM = 'tenant:kgf-studio:analytics:lnpr';

function lnprEntry(id: string): Entry {
  return {
    id,
    fields: [
      'publisher_username',
      'redis_kgf_ai_writer',
      'meta',
      JSON.stringify({ tenant_id: 'kgf-studio', kind: 'lnpr_data', data: [] }),
    ],
  };
}

function forwardedSourceIds(sink: FakeSink): string[] {
  return sink.xaddCalls.map((call) => String(call[call.indexOf('source_message_id') + 1]));
}

/**
 * Groups are created at `$`, so a message only counts as new if it was written after the
 * bridge registered the stream. One empty poll is that registration — the same order a real
 * deployment sees: the operator registers the publisher, then the vendor starts writing.
 */
async function register(worker: RedisPublisherWorker): Promise<void> {
  await worker.pollOnce();
}

describe('RedisPublisherWorker', () => {
  it('routes analytics streams to analytics Redis and occupancy streams to topology Redis', async () => {
    const multiStreamPublisher: RegisteredRedisPublisher = {
      ...publisher,
      allowedStreams: ['img:stream', 'analytics:footfall', 'analytics:perimeter', 'analytics:lnpr'],
    };
    const gatewayRedis = new FakeGatewayRedis();
    const streams = [
      'tenant:kgf-studio:img:stream',
      'tenant:kgf-studio:analytics:footfall',
      'tenant:kgf-studio:analytics:perimeter',
      'tenant:kgf-studio:analytics:lnpr',
    ];
    const kinds = ['occupancy', 'footfall_data', 'perimeter_data', 'lnpr_data'];
    const topologyRedis = new FakeSink();
    const analyticsRedis = new FakeSink();
    const deadLetterRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: topologyRedis,
      analyticsRedis,
      deadLetterRedis,
      publishers: [multiStreamPublisher],
      streams,
      blockMs: 1,
      // The routing rule is what this test is about, so img:stream is switched on here only.
      acceptImgStream: true,
    });

    await register(worker);
    streams.forEach((streamKey, index) => {
      gatewayRedis.seed(streamKey, [
        {
          id: `1710000000000-${index}`,
          fields: [
            'publisher_username',
            'redis_kgf_ai_writer',
            'meta',
            JSON.stringify({ tenant_id: 'kgf-studio', kind: kinds[index], data: [] }),
          ],
        },
      ]);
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

  it('reads tenant-prefixed streams through the consumer group and forwards accepted messages', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const deadLetterRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis,
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
      consumerName: 'bridge-under-test',
    });

    await register(worker);
    gatewayRedis.seed(LNPR_STREAM, [
      {
        id: '1710000000000-0',
        fields: [
          'publisher_username',
          'redis_kgf_ai_writer',
          'meta',
          JSON.stringify({
            tenant_id: 'kgf-studio',
            kind: 'lnpr_data',
            data: [{ plate_text: 'KL07AB1234' }],
          }),
        ],
      },
    ]);
    const stats = await worker.pollOnce();

    expect(stats).toEqual({ accepted: 1, rejected: 0, rejectedByReason: {}, rejectSamples: {} });
    expect(gatewayRedis.calls.find((call) => call[0] === 'XREADGROUP')).toEqual([
      'XREADGROUP',
      'GROUP',
      CONSUMER_GROUP,
      'bridge-under-test',
      'COUNT',
      50,
      'BLOCK',
      1,
      'STREAMS',
      LNPR_STREAM,
      '>',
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
        'publisher_generation',
        'legacy_faff1e77840cd0fe93a12f9ecda8005963c72e68059ca714541ce7c8fefe1e8a',
        'source_stream',
        LNPR_STREAM,
        'source_message_id',
        '1710000000000-0',
        'meta',
        expect.stringContaining('"tenant_id":"kgf-studio"'),
      ],
    ]);
    expect(deadLetterRedis.xaddCalls).toEqual([]);
    // Acknowledged only after the forward landed, so nothing stays pending.
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual([]);
  });

  it('writes rejected messages to a tenant-scoped dead-letter stream and acknowledges them', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const deadLetterRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis,
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    await register(worker);
    gatewayRedis.seed(LNPR_STREAM, [
      {
        id: '1710000000000-1',
        fields: [
          'publisher_username',
          'redis_kgf_ai_writer',
          'meta',
          JSON.stringify({ tenant_id: 'pukalakkatt-builders' }),
        ],
      },
    ]);
    const stats = await worker.pollOnce();

    expect(stats).toEqual({
      accepted: 0,
      rejected: 1,
      rejectedByReason: { payload_tenant_mismatch: 1 },
      rejectSamples: {
        payload_tenant_mismatch: {
          publisherUsername: 'redis_kgf_ai_writer',
          sourceStream: LNPR_STREAM,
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
        LNPR_STREAM,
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
    // A dead-lettered message is finished with. Leaving it pending would replay it forever.
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual([]);
  });

  it('starts a newly registered stream from now, not from the beginning of its history', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    // History the vendor wrote before we ever registered it. Registration must not replay it.
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1700000000000-0'), lnprEntry('1700000000000-1')]);
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    const first = await worker.pollOnce();
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    const second = await worker.pollOnce();

    // The behaviour first, so a regression reports the replayed history rather than an
    // argument mismatch: pre-existing entries are never forwarded, only what arrives after.
    expect(first.accepted).toBe(0);
    expect(second.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
    expect(gatewayRedis.calls.find((call) => call[0] === 'XGROUP')).toEqual([
      'XGROUP',
      'CREATE',
      LNPR_STREAM,
      CONSUMER_GROUP,
      '$',
      'MKSTREAM',
    ]);
    // No marker existed, which is what "the bridge has never seen this stream" means, and the
    // marker is written once the group is there so the next loss can be told apart from this.
    expect(gatewayRedis.markerKeys()).toEqual([`bridge:group-created:${LNPR_STREAM}`]);
  });

  it('creates the group once per stream and adds groups for streams a registry refresh brings in', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    await worker.pollOnce();
    const refreshed = {
      publishers: [
        publisher,
        {
          publisherId: 'puk-ai',
          tenantId: 'pukalakkatt-builders',
          username: 'redis_puk_ai_writer',
          status: 'active' as const,
          allowedStreams: ['analytics:footfall' as const],
        },
      ],
      streams: [LNPR_STREAM, 'tenant:pukalakkatt-builders:analytics:footfall'],
    };
    await worker.stageRegistry(refreshed);
    worker.commitRegistry(refreshed);
    await worker.pollOnce();

    expect(
      gatewayRedis.calls.filter((call) => call[0] === 'XGROUP').map((call) => call[2]),
    ).toEqual([LNPR_STREAM, 'tenant:pukalakkatt-builders:analytics:footfall']);
  });

  it('prunes a deregistered stream out of both ensuredGroups and consumedGroups', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    const sets = worker as unknown as { ensuredGroups: Set<string>; consumedGroups: Set<string> };

    // Consuming the stream records it in BOTH sets.
    await register(worker);
    expect(sets.ensuredGroups.has(LNPR_STREAM)).toBe(true);
    expect(sets.consumedGroups.has(LNPR_STREAM)).toBe(true);

    // Genuine deregistration: the registry no longer wants this stream. Without the
    // consumedGroups prune, retired username-derived keys from rotated v2 publishers pile up
    // here until restart — the heap/OOM leak this guards against.
    worker.commitRegistry({ publishers: [], streams: [] });
    expect(sets.ensuredGroups.has(LNPR_STREAM)).toBe(false);
    expect(sets.consumedGroups.has(LNPR_STREAM)).toBe(false);
  });

  it('keeps a still-registered stream in consumedGroups across a NOGROUP (round-4 invariant)', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    const sets = worker as unknown as { ensuredGroups: Set<string>; consumedGroups: Set<string> };

    await register(worker);
    // The group is lost, but the registry still wants the stream. NOGROUP clears ensuredGroups
    // yet MUST leave consumedGroups intact, so recovery re-creates at `0-0`, never `$`.
    gatewayRedis.deleteGroup(LNPR_STREAM);
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    await worker.pollOnce();

    expect(sets.ensuredGroups.has(LNPR_STREAM)).toBe(false);
    expect(sets.consumedGroups.has(LNPR_STREAM)).toBe(true);
  });

  it('creates the group when the registry is applied, so the first message a vendor writes is not skipped', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [],
      streams: [],
      blockMs: 1,
    });

    // The registry refresh: the caller applies the publisher's Redis ACL between these two
    // calls, so the group has to exist by then. No poll has run.
    const refreshed = { publishers: [publisher], streams: [LNPR_STREAM] };
    await worker.stageRegistry(refreshed);
    worker.commitRegistry(refreshed);
    // The vendor's very first write, admitted by the ACL that was just applied.
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    const stats = await worker.pollOnce();

    // Creating the group on the first poll instead would place it at `$` after this message
    // already existed, and `$` skips it — a silent loss of a vendor's opening messages.
    expect(stats.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
  });

  it('re-creates a group that vanished from 0-0, not from now, so retained entries are not skipped', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    await register(worker);
    // The group is deleted underneath us — by hand, or by a Redis that failed over without it.
    gatewayRedis.deleteGroup(LNPR_STREAM);
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);

    const noGroupPoll = await worker.pollOnce();
    const recoveryPoll = await worker.pollOnce();

    expect(noGroupPoll.accepted).toBe(0);
    // Re-creating at `$` here would discard every entry written while the group was missing.
    expect(recoveryPoll.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
    expect(gatewayRedis.groupStartIds()).toEqual(['$', '0-0']);
  });

  it('re-creates a consumed group from 0-0 even after its marker was deleted out of band', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    // The bridge consumed this stream this process, so the group provably existed and its
    // marker was written.
    await register(worker);
    // The marker is deleted out of band while the stream is still cached as ensured — an
    // eviction or a stray DEL. Nothing re-checks the marker for a cached stream, so this goes
    // unnoticed. THEN the group itself is lost.
    gatewayRedis.deleteMarker(LNPR_STREAM);
    gatewayRedis.deleteGroup(LNPR_STREAM);
    // Entries accumulate while the group is gone.
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);

    const noGroupPoll = await worker.pollOnce();
    const recoveryPoll = await worker.pollOnce();

    expect(noGroupPoll.accepted).toBe(0);
    // Marker gone, but this process consumed the group, so recovery must be `0-0`, not `$`.
    // Deciding on the marker alone would re-create at `$` and skip the retained entry forever.
    expect(recoveryPoll.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
    expect(gatewayRedis.groupStartIds()).toEqual(['$', '0-0']);
    // The recovery re-writes the marker, so the cross-restart signal is restored too.
    expect(gatewayRedis.markerKeys()).toEqual([`bridge:group-created:${LNPR_STREAM}`]);
  });

  it('re-creates from 0-0 after a restart, because the marker outlives the process that made it', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const firstWorker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    await register(firstWorker);

    // The pod dies. Then the group goes — a failed-over Redis, or an operator's hand — and the
    // vendor keeps writing. Nothing in this process's memory survives to say the group existed.
    gatewayRedis.deleteGroup(LNPR_STREAM);
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);

    const internalRedis = new FakeSink();
    const restartedWorker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    const stats = await restartedWorker.pollOnce();

    // A process-memory flag would be gone here, the fresh process would re-create at `$`, and
    // everything the vendor wrote while the group was missing would be skipped permanently.
    expect(stats.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
    expect(gatewayRedis.groupStartIds()).toEqual(['$', '0-0']);
  });

  it('leaves a stream unensured when the durable marker cannot be written', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    gatewayRedis.failMarkerWrite = true;
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    let lines: string[];
    try {
      await worker.pollOnce();
      await worker.pollOnce();
      lines = error.mock.calls.map((call) => String(call[0]));
    } finally {
      error.mockRestore();
    }

    // Retried every poll rather than remembered as done: without the marker, a group lost
    // later would be re-created at `$` and skip whatever the vendor had written.
    expect(gatewayRedis.markerKeys()).toEqual([]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('redis_publisher_bridge_group_marker_write_failed');
  });

  it('does not consume a stream whose marker failed, and delivers the retained entry once it lands', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    gatewayRedis.failMarkerWrite = true;
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // The group is created; the marker is not. Reading from it is what makes the missing
      // marker matter — lose the group later and the re-create picks `$` and skips this entry.
      const blocked = await worker.pollOnce();
      gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
      const stillBlocked = await worker.pollOnce();

      expect(blocked.accepted).toBe(0);
      expect(stillBlocked.accepted).toBe(0);
      expect(gatewayRedis.calls.some((call) => call[0] === 'XREADGROUP')).toBe(false);
      expect(forwardedSourceIds(internalRedis)).toEqual([]);
    } finally {
      error.mockRestore();
    }

    gatewayRedis.failMarkerWrite = false;
    const recovered = await worker.pollOnce();

    // Held, not dropped: the entry written while the stream was unensured is still delivered.
    expect(recovered.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
    expect(gatewayRedis.markerKeys()).toEqual([`bridge:group-created:${LNPR_STREAM}`]);
  });

  it('does not treat a BUSYGROUP-adopted group as ensured until its marker lands', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    // The legacy case: a group from a bridge that predates the marker, so XGROUP answers
    // BUSYGROUP and the marker write is the only thing that can record the adoption.
    gatewayRedis.seedGroupWithoutMarker(LNPR_STREAM);
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    gatewayRedis.failMarkerWrite = true;
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    let blocked: Awaited<ReturnType<RedisPublisherWorker['pollOnce']>>;
    try {
      blocked = await worker.pollOnce();
    } finally {
      error.mockRestore();
    }

    // Adopting without recording the adoption is the same hole as creating without recording it.
    expect(blocked.accepted).toBe(0);
    expect(gatewayRedis.calls.some((call) => call[0] === 'XREADGROUP')).toBe(false);
    expect(gatewayRedis.markerKeys()).toEqual([]);

    gatewayRedis.failMarkerWrite = false;
    const recovered = await worker.pollOnce();

    expect(recovered.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
    expect(gatewayRedis.markerKeys()).toEqual([`bridge:group-created:${LNPR_STREAM}`]);
  });
});

describe('RedisPublisherWorker staged registry refresh', () => {
  const pukStream = 'tenant:pukalakkatt-builders:analytics:footfall';
  const pukPublisher: RegisteredRedisPublisher = {
    publisherId: 'puk-ai',
    tenantId: 'pukalakkatt-builders',
    username: 'redis_puk_ai_writer',
    status: 'active',
    allowedStreams: ['analytics:footfall'],
  };
  const refusingStream = 'tenant:pukalakkatt-builders:analytics:perimeter';

  function pukEntry(id: string): Entry {
    return {
      id,
      fields: [
        'publisher_username',
        'redis_puk_ai_writer',
        'meta',
        JSON.stringify({ tenant_id: 'pukalakkatt-builders', kind: 'footfall_data', data: [] }),
      ],
    };
  }

  it('keeps the old registry polling when a candidate stream refuses its group, and names it', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    await register(worker);

    gatewayRedis.failGroupCreateFor = refusingStream;
    const candidate = {
      publishers: [pukPublisher],
      streams: [pukStream, refusingStream],
    };

    // main.ts commits only after this AND the ACL reconcile have returned, so a throw here
    // means nothing was committed.
    await expect(worker.stageRegistry(candidate)).rejects.toThrow(refusingStream);
    expect(worker.streamCount).toBe(1);

    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    gatewayRedis.seed(pukStream, [lnprEntry('1710000000000-1')]);
    const stats = await worker.pollOnce();

    // The old stream is still the one being polled; the staged candidate is not.
    expect(stats.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
    // The candidate stream that did succeed keeps its group. Harmless: it exists in Redis and
    // nobody polls it, and the next attempt finds it via BUSYGROUP.
    expect(gatewayRedis.markerKeys()).toEqual([
      `bridge:group-created:${LNPR_STREAM}`,
      `bridge:group-created:${pukStream}`,
    ]);
  });

  it('refuses the whole stage when a candidate marker cannot be written, and stages it once it can', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    await register(worker);

    gatewayRedis.failMarkerWrite = true;
    const candidate = { publishers: [pukPublisher], streams: [pukStream] };

    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Whole-stage refusal, the same shape a failed XGROUP CREATE already has: main.ts commits
      // only after this returns, so nothing was committed and the old registry stays live.
      await expect(worker.stageRegistry(candidate)).rejects.toThrow(pukStream);
    } finally {
      error.mockRestore();
    }
    expect(worker.streamCount).toBe(1);
    expect(gatewayRedis.markerKeys()).toEqual([`bridge:group-created:${LNPR_STREAM}`]);

    // The old stream is still the one being polled; the candidate is not.
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    gatewayRedis.seed(pukStream, [pukEntry('1710000000000-1')]);
    const oldRegistryPoll = await worker.pollOnce();

    expect(oldRegistryPoll.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);

    // Retry: the marker write lands, the group already created is adopted via BUSYGROUP, and
    // the entry the vendor wrote in between is delivered rather than skipped.
    gatewayRedis.failMarkerWrite = false;
    await worker.stageRegistry(candidate);
    worker.commitRegistry(candidate);
    const recovered = await worker.pollOnce();

    expect(recovered.accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0', '1710000000000-1']);
    expect(gatewayRedis.markerKeys()).toEqual([
      `bridge:group-created:${LNPR_STREAM}`,
      `bridge:group-created:${pukStream}`,
    ]);
  });

  it('polls the candidate only once commitRegistry runs', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    await register(worker);

    const candidate = { publishers: [pukPublisher], streams: [pukStream] };
    await worker.stageRegistry(candidate);
    gatewayRedis.seed(pukStream, [
      {
        id: '1710000000000-0',
        fields: [
          'publisher_username',
          'redis_puk_ai_writer',
          'meta',
          JSON.stringify({ tenant_id: 'pukalakkatt-builders', kind: 'footfall_data', data: [] }),
        ],
      },
    ]);

    // Staged, not committed: the ACL reconcile that sits between the two has not run.
    expect((await worker.pollOnce()).accepted).toBe(0);
    expect(forwardedSourceIds(internalRedis)).toEqual([]);

    worker.commitRegistry(candidate);

    // Nothing was skipped: the group was created before the ACL would have admitted the
    // vendor, so the message written in between is still there to read.
    expect((await worker.pollOnce()).accepted).toBe(1);
    expect(forwardedSourceIds(internalRedis)).toEqual(['1710000000000-0']);
  });
});

describe('RedisPublisherWorker durability (offline proxy for the live kill-the-bridge drill)', () => {
  it('re-delivers an entry whose acknowledgement never landed and forwards it exactly once', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    // One downstream Redis across the restart, as in production: the forward marker the first
    // process wrote is still there when the second one re-reads the same entry.
    const sink = new FakeSink();
    const firstWorker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: sink,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    await register(firstWorker);
    gatewayRedis.seed(LNPR_STREAM, [
      lnprEntry('1710000000000-0'),
      lnprEntry('1710000000000-1'),
      lnprEntry('1710000000000-2'),
    ]);

    // Killed between the downstream xadd and the XACK of the second entry.
    gatewayRedis.failAckFor = '1710000000000-1';
    await expect(firstWorker.pollOnce()).rejects.toThrow(/simulated process death/);
    expect(forwardedSourceIds(sink)).toEqual(['1710000000000-0', '1710000000000-1']);
    // The whole batch was delivered before any of it was processed, so the entry that was
    // forwarded-but-not-acknowledged and the entry that was never reached are both pending.
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual(['1710000000000-1', '1710000000000-2']);

    // Restart: same gateway, same group, same downstream, fresh process.
    gatewayRedis.failAckFor = undefined;
    const secondWorker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: sink,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
      autoClaimMinIdleMs: 0,
    });
    await secondWorker.pollOnce();

    // Nothing lost and nothing doubled: the abandoned entry came back via XAUTOCLAIM, its
    // marker showed the forward had already landed, so it was acknowledged without a second
    // xadd; the untouched third entry arrived as new.
    expect(forwardedSourceIds(sink)).toEqual([
      '1710000000000-0',
      '1710000000000-1',
      '1710000000000-2',
    ]);
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual([]);
    expect(sink.markerKeys()).toEqual([
      `bridge:fwd:${LNPR_STREAM}:1710000000000-0`,
      `bridge:fwd:${LNPR_STREAM}:1710000000000-1`,
      `bridge:fwd:${LNPR_STREAM}:1710000000000-2`,
    ]);
  });

  it('writes the forward marker after the forward, never before', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const sink = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: sink,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    await register(worker);
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    await worker.pollOnce();

    // A marker written first would turn a crash between the two into permanent loss: the
    // replay would find the marker and skip a forward that never happened.
    expect(sink.commands).toEqual(['EXISTS', 'XADD', 'SET']);
  });

  it('loses nothing when the process dies before the downstream write', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const firstSink = new FakeSink();
    firstSink.failForSourceMessageId = '1710000000000-1';
    const firstWorker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: firstSink,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    await register(firstWorker);
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0'), lnprEntry('1710000000000-1')]);

    await expect(firstWorker.pollOnce()).rejects.toThrow(/simulated downstream Redis failure/);
    expect(forwardedSourceIds(firstSink)).toEqual(['1710000000000-0']);
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual(['1710000000000-1']);

    const secondSink = new FakeSink();
    const secondWorker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: secondSink,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
      autoClaimMinIdleMs: 0,
    });
    await secondWorker.pollOnce();

    expect(forwardedSourceIds(secondSink)).toEqual(['1710000000000-1']);
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual([]);
  });

  it('does not re-deliver an entry that is still in flight below the idle threshold', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const options = {
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    };
    const firstWorker = new RedisPublisherWorker(options);
    await register(firstWorker);
    gatewayRedis.seed(LNPR_STREAM, [lnprEntry('1710000000000-0')]);
    gatewayRedis.failAckFor = '1710000000000-0';
    await expect(firstWorker.pollOnce()).rejects.toThrow();

    gatewayRedis.failAckFor = undefined;
    const sink = new FakeSink();
    // Default 60 s idle window, and no time has passed.
    await new RedisPublisherWorker({ ...options, internalRedis: sink }).pollOnce();
    expect(forwardedSourceIds(sink)).toEqual([]);

    gatewayRedis.now += 60_000;
    const laterSink = new FakeSink();
    await new RedisPublisherWorker({ ...options, internalRedis: laterSink }).pollOnce();
    expect(forwardedSourceIds(laterSink)).toEqual(['1710000000000-0']);
  });

  it('follows the XAUTOCLAIM cursor, so a pending list longer than COUNT does not starve its tail', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const abandoned = ['1710000000000-0', '1710000000000-1', '1710000000000-2'];
    const firstWorker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });
    await register(firstWorker);
    gatewayRedis.seed(
      LNPR_STREAM,
      abandoned.map((id) => lnprEntry(id)),
    );
    // Dies on the first acknowledgement, leaving all three delivered and pending.
    gatewayRedis.failAckFor = abandoned[0];
    await expect(firstWorker.pollOnce()).rejects.toThrow(/simulated process death/);
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual(abandoned);

    gatewayRedis.failAckFor = undefined;
    // Fresh downstream, so the recovery is judged by what it reclaims, not by the markers the
    // dead process left behind.
    const sink = new FakeSink();
    await new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: sink,
      deadLetterRedis: new FakeSink(),
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
      // One entry per claim, so the pending list is three claims deep.
      count: 1,
      autoClaimMinIdleMs: 0,
    }).pollOnce();

    // Restarting every claim at `0-0` reclaims only the first entry per poll, and the two
    // behind it wait on a poll that may never come while new traffic keeps arriving.
    expect(forwardedSourceIds(sink)).toEqual(abandoned);
    expect(gatewayRedis.pendingIds(LNPR_STREAM)).toEqual([]);
  });
});

describe('RedisPublisherWorker reserved fields', () => {
  const forgedEntry = (id: string): Entry => ({
    id,
    fields: [
      'publisher_username',
      'redis_kgf_ai_writer',
      'publisher_id',
      'somebody-elses-publisher',
      'publisher_generation',
      'forged-generation',
      'publisher_generation',
      'another-forged-generation',
      'source_stream',
      'tenant:pukalakkatt-builders:analytics:lnpr',
      'source_message_id',
      '1600000000000-9',
      'tenant_id',
      'pukalakkatt-builders',
      'meta',
      JSON.stringify({ tenant_id: 'kgf-studio', kind: 'lnpr_data', data: [] }),
    ],
  });

  it.each([undefined, 'gen_0123456789abcdef0123456789abcdef'])(
    'drops vendor-supplied provenance and forwards trusted generation %s',
    async (producerGeneration) => {
      const gatewayRedis = new FakeGatewayRedis();
      const internalRedis = new FakeSink();
      const worker = new RedisPublisherWorker({
        gatewayRedis,
        internalRedis,
        deadLetterRedis: new FakeSink(),
        publishers: [{ ...publisher, producerGeneration }],
        streams: [LNPR_STREAM],
        blockMs: 1,
      });

      await register(worker);
      gatewayRedis.seed(LNPR_STREAM, [forgedEntry('1710000000000-0')]);
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      let lines: string[];
      try {
        await worker.pollOnce();
        gatewayRedis.seed(LNPR_STREAM, [forgedEntry('1710000000000-1')]);
        await worker.pollOnce();
        lines = warn.mock.calls.map((call) => String(call[0]));
      } finally {
        warn.mockRestore();
      }

      // Every reserved field appears once, with the bridge's value. Downstream builds its field
      // map by overwrite, so a surviving vendor copy after ours would be the one that counts.
      expect(internalRedis.xaddCalls[0]).toEqual([
        'analytics:lnpr',
        'MAXLEN',
        '~',
        20000,
        '*',
        'publisher_id',
        'kgf-ai',
        'publisher_generation',
        producerGeneration ??
          'legacy_faff1e77840cd0fe93a12f9ecda8005963c72e68059ca714541ce7c8fefe1e8a',
        'source_stream',
        LNPR_STREAM,
        'source_message_id',
        '1710000000000-0',
        'meta',
        expect.stringContaining('"tenant_id":"kgf-studio"'),
      ]);
      // One line per stream, not one per message.
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(
        'dropped vendor-supplied reserved field(s) publisher_generation, publisher_id, source_message_id, source_stream, tenant_id',
      );
    },
  );
});

describe('RedisPublisherWorker img:stream (pack 08 G12)', () => {
  const imgPublisher: RegisteredRedisPublisher = {
    ...publisher,
    allowedStreams: ['img:stream'],
  };
  const imgStreamKey = 'tenant:kgf-studio:img:stream';

  function seedOccupancy(gatewayRedis: FakeGatewayRedis): void {
    gatewayRedis.seed(imgStreamKey, [
      {
        id: '1710000000000-0',
        fields: [
          'publisher_username',
          'redis_kgf_ai_writer',
          'meta',
          JSON.stringify({ tenant_id: 'kgf-studio', kind: 'occupancy' }),
        ],
      },
    ]);
  }

  it('refuses img:stream by default because no service reads it, and says so in the dead letter', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const deadLetterRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis,
      publishers: [imgPublisher],
      streams: [imgStreamKey],
      blockMs: 1,
    });

    await register(worker);
    seedOccupancy(gatewayRedis);
    const stats = await worker.pollOnce();

    expect(stats.accepted).toBe(0);
    expect(stats.rejectedByReason).toEqual({ stream_has_no_consumer: 1 });
    expect(internalRedis.xaddCalls).toEqual([]);
    expect(deadLetterRedis.xaddCalls[0]).toContain('stream_has_no_consumer');
    expect(gatewayRedis.pendingIds(imgStreamKey)).toEqual([]);
  });

  it('forwards img:stream only when an operator explicitly turns it on', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const internalRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis,
      deadLetterRedis: new FakeSink(),
      publishers: [imgPublisher],
      streams: [imgStreamKey],
      blockMs: 1,
      acceptImgStream: true,
    });

    await register(worker);
    seedOccupancy(gatewayRedis);
    const stats = await worker.pollOnce();

    expect(stats.accepted).toBe(1);
    expect(internalRedis.xaddCalls.map((call) => call[0])).toEqual(['img:stream']);
  });
});

describe('RedisPublisherWorker ignored publisher claims', () => {
  const streamKey = 'tenant:kgf-studio:publisher:redis_kgf_ai_writer:analytics:lnpr';
  const v2Publisher: RegisteredRedisPublisher = { ...publisher, keySchema: 'v2' };

  it('logs an ignored publisher_username once per publisher, not once per message', async () => {
    const forgedEntry = (id: string): Entry => ({
      id,
      fields: [
        'publisher_username',
        'redis_somebody_else_writer',
        'meta',
        JSON.stringify({ tenant_id: 'kgf-studio', kind: 'lnpr_data', data: [] }),
      ],
    });
    const gatewayRedis = new FakeGatewayRedis();
    const claims: unknown[] = [];
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      analyticsRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [v2Publisher],
      streams: [streamKey],
      blockMs: 1,
      onIgnoredPublisherClaim: (claim) => {
        claims.push(claim);
      },
    });

    await register(worker);
    gatewayRedis.seed(streamKey, [forgedEntry('1710000000000-0'), forgedEntry('1710000000000-1')]);
    const first = await worker.pollOnce();
    gatewayRedis.seed(streamKey, [forgedEntry('1710000000000-2')]);
    const second = await worker.pollOnce();

    expect(first.accepted).toBe(2);
    expect(second.accepted).toBe(1);
    expect(claims).toEqual([
      {
        publisherId: 'kgf-ai',
        tenantId: 'kgf-studio',
        keyPublisherUsername: 'redis_kgf_ai_writer',
        claimedPublisherUsername: 'redis_somebody_else_writer',
      },
    ]);
  });

  it('strips control characters and truncates a forged username before it reaches the log', () => {
    const LF = String.fromCharCode(10);
    const CR = String.fromCharCode(13);
    const TAB = String.fromCharCode(9);
    const LINE_SEPARATOR = String.fromCharCode(0x2028);
    const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

    expect(sanitizeLoggedValue('redis_a' + LF + 'WARN forged log line')).toBe(
      'redis_a?WARN forged log line',
    );
    expect(sanitizeLoggedValue('redis_a' + CR + LF + TAB)).toBe('redis_a???');
    // Not control characters, but a log viewer still breaks the line on them.
    expect(
      sanitizeLoggedValue('redis_a' + LINE_SEPARATOR + PARAGRAPH_SEPARATOR + 'WARN forged'),
    ).toBe('redis_a??WARN forged');

    // 64 is the whole budget, marker included — not 64 plus a marker.
    const flood = sanitizeLoggedValue('x'.repeat(500));
    expect(flood).toHaveLength(64);
    expect(flood.endsWith('...(truncated)')).toBe(true);
  });

  it('sanitizes the forged username on the console.warn line the operator actually reads', async () => {
    const LF = String.fromCharCode(10);
    const LINE_SEPARATOR = String.fromCharCode(0x2028);
    const gatewayRedis = new FakeGatewayRedis();
    // No onIgnoredPublisherClaim, so the worker takes its console.warn path.
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      analyticsRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [v2Publisher],
      streams: [streamKey],
      blockMs: 1,
    });
    await register(worker);
    gatewayRedis.seed(streamKey, [
      {
        id: '1710000000000-0',
        fields: [
          'publisher_username',
          `redis_forged${LF}WARN attacker${LINE_SEPARATOR}owns this line`,
          'meta',
          JSON.stringify({ tenant_id: 'kgf-studio', kind: 'lnpr' }),
        ],
      },
    ]);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let lines: string[];

    try {
      await worker.pollOnce();
      // Read before restoring: mockRestore clears the recorded calls.
      lines = warn.mock.calls.map((call) => String(call[0]));
    } finally {
      warn.mockRestore();
    }

    expect(lines).toHaveLength(1);
    const [line] = lines;
    expect(line).not.toContain(LF);
    expect(line).not.toContain(LINE_SEPARATOR);
    expect(line).toContain('publisher_username="redis_forged?WARN attacker?owns this line"');
  });

  it('bounds the logged-claim cache so a publisher cycling identities cannot grow it forever', async () => {
    const worker = new RedisPublisherWorker({
      gatewayRedis: new FakeGatewayRedis(),
      internalRedis: new FakeSink(),
      analyticsRedis: new FakeSink(),
      deadLetterRedis: new FakeSink(),
      publishers: [v2Publisher],
      streams: [streamKey],
      onIgnoredPublisherClaim: () => {},
    });

    const cache = (worker as unknown as { loggedIgnoredClaims: Set<string> }).loggedIgnoredClaims;
    const report = (
      worker as unknown as {
        reportIgnoredPublisherClaim: (claim: {
          publisherId: string;
          tenantId: string;
          keyPublisherUsername: string;
          claimedPublisherUsername: string;
        }) => void;
      }
    ).reportIgnoredPublisherClaim.bind(worker);

    for (let index = 0; index < 1500; index += 1) {
      report({
        publisherId: `publisher-${index}`,
        tenantId: 'kgf-studio',
        keyPublisherUsername: 'redis_kgf_ai_writer',
        claimedPublisherUsername: `redis_forged_${index}`,
      });
    }

    expect(cache.size).toBe(1000);
    // Oldest first: keys 0-499 were evicted by the 500 that followed them, and the survivors
    // are still in insertion order. A cache that evicted the newest would let a publisher
    // cycling identities keep the log quiet about whatever it did last.
    expect(cache.has('kgf-studio/publisher-0')).toBe(false);
    expect(cache.has('kgf-studio/publisher-499')).toBe(false);
    expect([...cache][0]).toBe('kgf-studio/publisher-500');
    expect([...cache][999]).toBe('kgf-studio/publisher-1499');
  });
});

describe('RedisPublisherWorker dead-letter identity', () => {
  const v2Stream = 'tenant:kgf-studio:publisher:redis_kgf_ai_writer:analytics:lnpr';
  const v2Publisher: RegisteredRedisPublisher = { ...publisher, keySchema: 'v2' };

  /** Wrong tenant in the payload, so it is dead-lettered, and somebody else's name on it. */
  const forgedRejectEntry = (id: string): Entry => ({
    id,
    fields: [
      'publisher_username',
      'redis_somebody_else_writer',
      'meta',
      JSON.stringify({ tenant_id: 'pukalakkatt-builders', kind: 'lnpr_data', data: [] }),
    ],
  });

  it('attributes a v2 dead letter to the key owner and files the claim as untrusted', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const deadLetterRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      analyticsRedis: new FakeSink(),
      deadLetterRedis,
      publishers: [v2Publisher],
      streams: [v2Stream],
      blockMs: 1,
      onIgnoredPublisherClaim: () => {},
    });

    await register(worker);
    gatewayRedis.seed(v2Stream, [forgedRejectEntry('1710000000000-0')]);
    await worker.pollOnce();

    // The key prefix is ACL-scoped to one publisher, so it is the authenticated identity.
    // Recording the claim as provenance would let this key's owner file invalid events under
    // a rival publisher's name, in the tenant's own audit stream.
    expect(deadLetterRedis.xaddCalls[0]).toEqual([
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
      v2Stream,
      'source_message_id',
      '1710000000000-0',
      'claimed_publisher_username_untrusted',
      'redis_somebody_else_writer',
      'publisher_id',
      'kgf-ai',
      'payload_tenant_id',
      'pukalakkatt-builders',
      'internal_stream',
      'analytics:lnpr',
      'fields_json',
      expect.stringContaining('pukalakkatt-builders'),
    ]);
  });

  it('records no untrusted claim when a v2 message names its own key owner', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const deadLetterRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      analyticsRedis: new FakeSink(),
      deadLetterRedis,
      publishers: [v2Publisher],
      streams: [v2Stream],
      blockMs: 1,
    });

    await register(worker);
    gatewayRedis.seed(v2Stream, [
      {
        ...forgedRejectEntry('1710000000000-0'),
        fields: [
          'publisher_username',
          'redis_kgf_ai_writer',
          'meta',
          JSON.stringify({ tenant_id: 'pukalakkatt-builders', kind: 'lnpr_data', data: [] }),
        ],
      },
    ]);
    await worker.pollOnce();

    expect(deadLetterRedis.xaddCalls[0]).not.toContain('claimed_publisher_username_untrusted');
    expect(deadLetterRedis.xaddCalls[0]).toContain('redis_kgf_ai_writer');
  });

  it('keeps the claimed username as v1 provenance, because a v1 key carries no other identity', async () => {
    const gatewayRedis = new FakeGatewayRedis();
    const deadLetterRedis = new FakeSink();
    const worker = new RedisPublisherWorker({
      gatewayRedis,
      internalRedis: new FakeSink(),
      deadLetterRedis,
      publishers: [publisher],
      streams: [LNPR_STREAM],
      blockMs: 1,
    });

    await register(worker);
    gatewayRedis.seed(LNPR_STREAM, [forgedRejectEntry('1710000000000-0')]);
    await worker.pollOnce();

    // `redis_somebody_else_writer` is not registered, so this is `unknown_publisher` — and the
    // name it claimed is the only thing that identifies the sender at all under v1.
    expect(deadLetterRedis.xaddCalls[0]).toContain('unknown_publisher');
    expect(deadLetterRedis.xaddCalls[0]).toContain('redis_somebody_else_writer');
    expect(deadLetterRedis.xaddCalls[0]).not.toContain('claimed_publisher_username_untrusted');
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
