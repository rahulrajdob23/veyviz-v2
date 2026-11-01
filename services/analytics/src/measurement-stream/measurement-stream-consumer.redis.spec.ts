import Redis from 'ioredis';
import { MEASUREMENT_V2_REDIS_STREAM as stream, MEASUREMENT_V2_REDIS_GROUP as group,
  MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY as markerKey } from '@veyviz/shared/dist/domain/redis-publisher';
import { MEASUREMENT_READER_INITIALIZE, MeasurementStreamConsumer } from './measurement-stream-consumer';

const url = process.env.D2_REDIS_TEST_URL;
(url ? describe : describe.skip)('REAL Redis D2 reader first-setup/restart/split-state contracts', () => {
  let redis: Redis, owned: boolean;
  const marker = (startId = '0-0') => JSON.stringify({ version: 1, stream, group, startId });
  const initialize = (startId = '0-0') => redis.eval(MEASUREMENT_READER_INITIALIZE, 2, stream, markerKey, startId, marker(startId));
  beforeAll(() => { redis = new Redis(url!, { maxRetriesPerRequest: 1, commandTimeout: 5000 }); });
  beforeEach(async () => { owned = false; expect(await redis.exists(stream, markerKey)).toBe(0); owned = true; });
  afterEach(async () => { if (owned) await redis.del(stream, markerKey); });
  afterAll(() => { redis.disconnect(); });

  it('records exact immutable cutover without TTL and resumes the existing pending cursor on restart', async () => {
    expect(await initialize('1234-0')).toEqual([1, 'created']); expect(await redis.get(markerKey)).toBe(marker('1234-0')); expect(await redis.ttl(markerKey)).toBe(-1);
    await redis.xadd(stream, '1235-0', 'payload', 'retained');
    await redis.xreadgroup('GROUP', group, 'old-worker', 'STREAMS', stream, '>');
    expect(await initialize('1234-0')).toEqual([1, 'existing']);
    expect((await redis.xpending(stream, group) as unknown[])[0]).toBe(1);
    expect(await initialize('1235-0')).toEqual([0, 'measurement_reader_contract_changed']);
    expect((await redis.xpending(stream, group) as unknown[])[0]).toBe(1);
  });

  it.each(['missing-marker', 'missing-group', 'unknown-schema', 'wrong-type'])('holds %s without seek/recreate or partial repair', async kind => {
    await initialize();
    if (kind === 'missing-marker') await redis.del(markerKey);
    if (kind === 'missing-group') await redis.xgroup('DESTROY', stream, group);
    if (kind === 'unknown-schema') await redis.set(markerKey, '{"version":2}');
    if (kind === 'wrong-type') { await redis.del(markerKey); await redis.lpush(markerKey, 'wrong'); }
    const before = await redis.dump(stream), markerBefore = await redis.dump(markerKey);
    expect((await initialize() as unknown[])[0]).toBe(0);
    expect(await redis.dump(stream)).toEqual(before); expect(await redis.dump(markerKey)).toEqual(markerBefore);
  });

  it('a reclaimed PEL hole is reported loudly and never ACKs or accepts fresh work', async () => {
    await initialize();
    await redis.xadd(stream, '1001-0', 'payload', 'lost'); await redis.xreadgroup('GROUP', group, 'old', 'STREAMS', stream, '>');
    await redis.call('XCLAIM', stream, group, 'old', '0', '1001-0', 'IDLE', '2000', 'JUSTID'); await redis.xdel(stream, '1001-0');
    const accepted = jest.fn(), failed = jest.fn();
    const consumer = new MeasurementStreamConsumer({ call: (...args) => redis.call(args[0], ...args.slice(1)) }, 'new', '0-0', accepted, failed);
    await consumer.pollOnce(); expect(consumer.health().retainedPayloadGap).toBe(true); expect(accepted).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledWith('1001-0', 'measurement_retained_payload_missing');
  });
});
