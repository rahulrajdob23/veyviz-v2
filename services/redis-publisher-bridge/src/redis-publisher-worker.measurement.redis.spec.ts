import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { LEGACY_MEASUREMENT_APPEND_WITH_RETENTION } from './measurement-append-legacy.fixture';
import { MEASUREMENT_V2_REDIS_GROUP, MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY } from '@veyviz/shared/dist/domain/redis-publisher';
import { CONSUMER_GROUP, MEASUREMENT_APPEND_WITH_RETENTION, RedisPublisherWorker } from './redis-publisher-worker';

// Cloud-only fixture: explicit disposable Redis URL, unique owned keys, no FLUSHDB or old stream mutation.
const url = process.env.D2_REDIS_TEST_URL;
(url ? describe : describe.skip)('REAL Redis D2 exact required-reader retention', () => {
  let redis: Redis, key: string, marker: string;
  const fields = (tenant = 'tenant-a') => ['tenant_id', tenant, 'publisher_id', 'issuer-fixture', 'publisher_generation', 'generation-a',
    'source_stream', 'issued-source', 'source_message_id', '1000-0', 'payload', '{}'];
  const append = (tenant = 'tenant-a') => redis.eval(MEASUREMENT_APPEND_WITH_RETENTION, 2, key, marker,
    MEASUREMENT_V2_REDIS_GROUP, tenant, '270336', ...fields(tenant), '0-0');
  const entries = () => redis.xrange(key, '-', '+');
  beforeAll(() => { redis = new Redis(url!, { maxRetriesPerRequest: 1, commandTimeout: 5000 }); });
  beforeEach(async () => { key = `d2-fixture:${randomUUID()}`; marker = `${key}:reader-contract`; await redis.xgroup('CREATE', key, MEASUREMENT_V2_REDIS_GROUP, '0-0', 'MKSTREAM'); await redis.set(marker, JSON.stringify({version:1,stream:MEASUREMENT_V2_REDIS_STREAM,group:MEASUREMENT_V2_REDIS_GROUP,startId:'0-0'})); });
  afterEach(async () => { await redis.del(key, marker); });
  afterAll(() => { redis.disconnect(); });

  it('retains oldest pending, ACKed later entries and every undelivered entry across exact MINID trim', async () => {
    for (let index = 0; index < 5; index++) await redis.xadd(key, `${1000 + index}-0`, ...fields());
    await redis.xreadgroup('GROUP', MEASUREMENT_V2_REDIS_GROUP, 'dead-worker', 'COUNT', 3, 'STREAMS', key, '>');
    await redis.xack(key, MEASUREMENT_V2_REDIS_GROUP, '1000-0', '1002-0');
    const beforeOrphan = await entries();
    expect(await append()).toEqual([0, 'measurement_terminal_cleanup_unconfirmed']);
    expect(await entries()).toEqual(beforeOrphan);
    await redis.xdel(key, '1000-0', '1002-0');
    expect((await append() as unknown[])[0]).toBe(1);
    const ids = (await entries()).map(row => row[0]);
    expect(ids).not.toContain('1000-0'); expect(ids).toEqual(expect.arrayContaining(['1001-0', '1003-0', '1004-0']));
    expect((await redis.xpending(key, MEASUREMENT_V2_REDIS_GROUP) as unknown[]).slice(0, 3)).toEqual([1, '1001-0', '1001-0']);
    await redis.xdel(key, '1001-0'); const before = await entries();
    expect(await append()).toEqual([0, 'measurement_pending_payload_missing']); expect(await entries()).toEqual(before);
  });

  it('does not trim or append when an unexpected required reader exists or trusted metadata is unknown', async () => {
    await redis.xadd(key, '1000-0', ...fields()); await redis.xgroup('CREATE', key, 'unexpected-reader', '0-0');
    const before = await entries(); expect(await append()).toEqual([0, 'measurement_required_reader_set_changed']); expect(await entries()).toEqual(before);
    await redis.xgroup('DESTROY', key, 'unexpected-reader');
    await redis.xadd(key, '1001-0', 'payload', 'untrusted-body-tenant-is-not-metadata');
    const unknown = await entries(); expect(await append()).toEqual([0, 'measurement_trusted_metadata_unavailable']); expect(await entries()).toEqual(unknown);
  });

  it('fails closed on absent, malformed or foreign reader marker and preserves pre-cut rows', async () => {
    await redis.del(marker);
    expect(await append()).toEqual([0, 'measurement_reader_contract_invalid']);
    await redis.set(marker, '{bad');
    expect(await append()).toEqual([0, 'measurement_reader_contract_invalid']);
    await redis.set(marker, JSON.stringify({version:1,stream:MEASUREMENT_V2_REDIS_STREAM,group:'foreign',startId:'0-0'}));
    expect(await append()).toEqual([0, 'measurement_reader_contract_invalid']);
    await redis.set(marker, JSON.stringify({version:1,stream:MEASUREMENT_V2_REDIS_STREAM,group:MEASUREMENT_V2_REDIS_GROUP,startId:'1000-0'}));
    expect(await append()).toEqual([0, 'measurement_reader_contract_invalid']);
    await redis.xadd(key, '1000-0', ...fields());
    await redis.xreadgroup('GROUP', MEASUREMENT_V2_REDIS_GROUP, 'fixture', 'COUNT', 1, 'STREAMS', key, '>');
    await redis.xack(key, MEASUREMENT_V2_REDIS_GROUP, '1000-0');
    expect((await redis.eval(MEASUREMENT_APPEND_WITH_RETENTION,2,key,marker,MEASUREMENT_V2_REDIS_GROUP,'tenant-a','270336',...fields(),'1000-0') as unknown[])[0]).toBe(1);
  });

  it('demonstrates an old bridge can trim the held orphan and why the replacement barrier is required', async () => {
    await redis.xadd(key, '1000-0', ...fields());
    await redis.xadd(key, '1001-0', ...fields());
    await redis.xreadgroup('GROUP', MEASUREMENT_V2_REDIS_GROUP, 'crashed', 'COUNT', 2, 'STREAMS', key, '>');
    await redis.xack(key, MEASUREMENT_V2_REDIS_GROUP, '1000-0');
    expect(await append()).toEqual([0, 'measurement_terminal_cleanup_unconfirmed']);
    expect(await redis.xrange(key, '1000-0', '1000-0')).toHaveLength(1);
    expect((await redis.eval(LEGACY_MEASUREMENT_APPEND_WITH_RETENTION, 1, key, MEASUREMENT_V2_REDIS_GROUP, 'tenant-b', '270336', ...fields('tenant-b')) as unknown[])[0]).toBe(1);
    expect(await redis.xrange(key, '1000-0', '1000-0')).toHaveLength(0);
  });

  it('caps one tenant at 32 while other tenants retain admission up to the initial global 128 cap', async () => {
    for (let index = 0; index < 32; index++) expect((await append('tenant-a') as unknown[])[0]).toBe(1);
    const before = await entries(); expect(await append('tenant-a')).toEqual([0, 'measurement_backlog_quota_exceeded']); expect(await entries()).toEqual(before);
    for (const tenant of ['tenant-b', 'tenant-c', 'tenant-d'])
      for (let index = 0; index < 32; index++) expect((await append(tenant) as unknown[])[0]).toBe(1);
    expect(await redis.xlen(key)).toBe(128);
    expect(await append('tenant-e')).toEqual([0, 'measurement_backlog_quota_exceeded']); expect(await redis.xlen(key)).toBe(128);
  }, 30000);

  it('rejects oversized incoming or retained metadata before count/trim/append', async () => {
    const before = await entries();
    expect(await redis.eval(MEASUREMENT_APPEND_WITH_RETENTION, 2, key, marker, MEASUREMENT_V2_REDIS_GROUP, 'tenant-a', '10', ...fields(), '0-0'))
      .toEqual([0, 'measurement_transport_bounds_violation']); expect(await entries()).toEqual(before);
    await redis.xadd(key, '1000-0', ...fields(), 'tenant_id', 'tenant-b');
    const ambiguous = await entries(); expect(await append()).toEqual([0, 'measurement_trusted_metadata_unavailable']); expect(await entries()).toEqual(ambiguous);
  });

  it('one old poison PEL does not block more than 128 healthy admissions while pending and undelivered rows stay retained', async () => {
    // Root builds Analytics before this Cloud fixture. Exercise its actual consumer, not a duplicated test ACK/trim algorithm.
    const { MeasurementStreamConsumer } = require('../../analytics/dist/measurement-stream/measurement-stream-consumer') as {
      MeasurementStreamConsumer: new (...args: any[]) => { pollOnce(): Promise<void>; stop(): void };
    };
    let owned = false; const completed: string[] = [];
    const consumer = new MeasurementStreamConsumer({ call: (...args: string[]) => redis.call(args[0], ...args.slice(1)) }, 'fair-reader', '0-0',
      async (fields: string[], id: string) => {
        if (fields[fields.indexOf('tenant_id') + 1] === 'tenant-a') return { version: 1, disposition: 'retry', code: 'poison_needs_owner_authority' };
        completed.push(id); return { version: 1, disposition: 'committed', receipt: { eventId: `owner-${id}`, result: 'accepted' } };
      }, () => {});
    try {
      expect(await redis.exists(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY)).toBe(0); owned = true;
      await consumer.pollOnce();
      const appendToActualStream = (tenant: string) => redis.eval(MEASUREMENT_APPEND_WITH_RETENTION, 2, MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY,
        MEASUREMENT_V2_REDIS_GROUP, tenant, '270336', ...fields(tenant), '0-0');
      const poison = await appendToActualStream('tenant-a') as [number, string]; expect(poison[0]).toBe(1);
      await consumer.pollOnce();
      for (let round = 0; round < 10; round++) {
        // One more than READ_COUNT leaves actual undelivered work across healthy terminal deletions.
        let tail = '';
        for (let index = 0; index < 17; index++) {
          const admitted = await appendToActualStream('tenant-b') as [number, string]; expect(admitted[0]).toBe(1); tail = admitted[1];
        }
        await consumer.pollOnce();
        expect(await redis.xrange(MEASUREMENT_V2_REDIS_STREAM, poison[1], poison[1])).toHaveLength(1);
        expect(await redis.xrange(MEASUREMENT_V2_REDIS_STREAM, tail, tail)).toHaveLength(1);
        expect(await redis.xpending(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, tail, tail, 1)).toEqual([]);
        expect((await redis.xpending(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP) as unknown[]).slice(0, 3)).toEqual([1, poison[1], poison[1]]);
      }
      expect(completed).toHaveLength(160); expect(new Set(completed).size).toBe(160);
      expect(await redis.xlen(MEASUREMENT_V2_REDIS_STREAM)).toBe(11); // poison plus ten not-yet-delivered, no ACKed payload accumulation.
    } finally { consumer.stop(); if (owned) await redis.del(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY); }
  }, 30000);

  it('bridge append-before-marker crash preserves source PEL and original identity; malformed new entries never use Redis-only terminal ACK', async () => {
    const username = `redis_d2_${randomUUID().replaceAll('-', '')}`, source = `tenant:tenant-a:publisher:${username}:${MEASUREMENT_V2_REDIS_STREAM}`;
    let destinationOwned = false;
    const command = (...args: unknown[]) => redis.call(String(args[0]), ...args.slice(1).map(String));
    const normal = { call: command, xadd: (...args: unknown[]) => command('XADD', ...args) };
    const dl = { call: jest.fn(command), xadd: jest.fn(async (..._args: unknown[]) => { throw new Error('must not write Redis DL'); }) };
    let failMarker = true;
    const crash = { ...normal, call: async (...args: unknown[]) => {
      if (args[0] === 'SET' && String(args[1]).startsWith('bridge:fwd:') && failMarker) { failMarker = false; throw new Error('crash after append before marker'); }
      return command(...args);
    } };
    const make = (target = normal) => new RedisPublisherWorker({ gatewayRedis: normal, internalRedis: normal, analyticsRedis: target,
      deadLetterRedis: dl, publishers: [{ tenantId: 'tenant-a', publisherId: 'broker-a', username, status: 'active', keySchema: 'v2',
        producerGeneration: 'generation-a', allowedStreams: [MEASUREMENT_V2_REDIS_STREAM] }], streams: [source], blockMs: 1,
      autoClaimMinIdleMs: 0, acceptMeasurementStream: true, measurementSourceStartId: '0-0', measurementInternalStartId: '0-0' });
    const hash = `sha256:${'a'.repeat(64)}`, now = new Date().toISOString();
    const frame = { schemaVersion: 2, eventId: 'stable-original-event', sourceInstanceId: 'source-a', sequence: 1, occurredAt: now, emittedAt: now,
      registryId: 'camera-a', calibrationVersion: 1, projectionSeq: 1, deliveryMode: 'live', ruleTargets: [], observations: [{ geometryId: 'geometry-a',
        measurementBindingId: 'queue', bindingRevisionId: 'revision-a', bindingHash: hash, objectClass: 'person', measurementKind: 'queue_depth', queueDepth: 0 }] };
    const payload = JSON.stringify({ version: 1, frame, workClaim: { version: 1, assignmentId: 'assignment-a', workGeneration: 1,
      installationRef: 'install-a', sessionEpoch: 1, sourceInstanceId: 'source-a' } });
    let sourceId: string | null = null, malformedId: string | null = null;
    try {
      expect(await redis.exists(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY)).toBe(0);
      await redis.xgroup('CREATE', MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, '0-0', 'MKSTREAM'); destinationOwned = true;
      await redis.set(MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY, JSON.stringify({version:1,stream:MEASUREMENT_V2_REDIS_STREAM,group:MEASUREMENT_V2_REDIS_GROUP,startId:'0-0'}));
      sourceId = await redis.xadd(source, '*', 'payload', payload);
      expect((await make(crash).pollOnce()).accepted).toBe(0);
      expect(await redis.xlen(MEASUREMENT_V2_REDIS_STREAM)).toBe(1);
      expect((await redis.xpending(source, CONSUMER_GROUP) as unknown[])[0]).toBe(1);
      const initial = await redis.xrange(MEASUREMENT_V2_REDIS_STREAM, '-', '+');
      await redis.xreadgroup('GROUP', MEASUREMENT_V2_REDIS_GROUP, 'crashed-reader', 'COUNT', 1, 'STREAMS', MEASUREMENT_V2_REDIS_STREAM, '>');
      await redis.xack(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, initial[0][0]);
      expect((await make().pollOnce()).accepted).toBe(0);
      expect((await redis.xpending(source, CONSUMER_GROUP) as unknown[])[0]).toBe(1);
      expect(await redis.xrange(MEASUREMENT_V2_REDIS_STREAM, initial[0][0], initial[0][0])).toHaveLength(1);
      // Fixture models a separately verified cleanup; this does not itself establish receipt proof.
      await redis.xdel(MEASUREMENT_V2_REDIS_STREAM, initial[0][0]);
      expect((await make().pollOnce()).accepted).toBe(1);
      expect((await redis.xpending(source, CONSUMER_GROUP) as unknown[])[0]).toBe(0);
      const delivered = await redis.xrange(MEASUREMENT_V2_REDIS_STREAM, '-', '+'); expect(delivered).toHaveLength(1);
      for (const [, fields] of delivered) {
        const map = Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, index) => [fields[index * 2], fields[index * 2 + 1]]));
        expect(map).toMatchObject({ source_stream: source, source_message_id: sourceId, payload, publisher_id: 'broker-a', publisher_generation: 'generation-a' });
      }
      malformedId = await redis.xadd(source, '*', 'payload', '{"jpeg":"private-media"}');
      await make().pollOnce();
      expect((await redis.xpending(source, CONSUMER_GROUP) as unknown[])[0]).toBe(1);
      expect(await redis.xlen(MEASUREMENT_V2_REDIS_STREAM)).toBe(1); expect(dl.xadd).not.toHaveBeenCalled();
      // Existing group is never reset if its durable creation marker survives group loss.
      await redis.xgroup('DESTROY', source, CONSUMER_GROUP);
      await expect(make().pollOnce()).rejects.toThrow('measurement_source_group_missing_operator_recovery_required');
    } finally {
      await redis.del(source, `bridge:group-created:${source}`, ...(sourceId ? [`bridge:fwd:${source}:${sourceId}`] : []),
        ...(malformedId ? [`bridge:fwd:${source}:${malformedId}`] : []));
      if (destinationOwned) await redis.del(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY);
    }
  }, 15000);
});
