import { MEASUREMENT_V2_REDIS_GROUP, MEASUREMENT_V2_REDIS_STREAM } from '@veyviz/shared/dist/domain/redis-publisher';
import { MEASUREMENT_TERMINAL_ACK_DELETE, MeasurementStreamConsumer } from './measurement-stream-consumer';

function redisFixture(options: { hole?: boolean; extraGroup?: boolean } = {}) {
  const calls: string[][] = [];
  const call = async (...args: string[]): Promise<unknown> => {
    calls.push(args);
    if (args[0] === 'EVAL') return [1, 'created'];
    if (args[0] === 'XINFO') return [['name', MEASUREMENT_V2_REDIS_GROUP], ...(options.extraGroup ? [['name', 'other']] : [])];
    if (args[0] === 'XAUTOCLAIM') return ['0-0', [], []];
    if (args[0] === 'XREADGROUP' && args[args.length - 1] === '>') return [[MEASUREMENT_V2_REDIS_STREAM,
      options.hole ? [['1000-0', null]] : [['1000-0', ['payload', 'retry']], ['1001-0', ['payload', 'good']]]]];
    if (args[0] === 'XACK') return 1;
    return null;
  };
  return { call, calls };
}

it('a retrying tenant stays pending while the next durable item ACKs; raw receipts/forged nested fields cannot ACK', async () => {
  const redis = redisFixture(), failed = jest.fn();
  const consumer = new MeasurementStreamConsumer(redis, 'worker-a', '0-0', async (_fields, id) => id === '1000-0'
    ? { version: 1, disposition: 'retry', code: 'configuration_pending' }
    : { version: 1, disposition: 'committed', receipt: { eventId: 'business-1', result: 'accepted' } }, failed);
  await consumer.pollOnce();
  expect(redis.calls.filter(call => call[0] === 'EVAL' && call[1] === MEASUREMENT_TERMINAL_ACK_DELETE))
    .toEqual([['EVAL', MEASUREMENT_TERMINAL_ACK_DELETE, '2', MEASUREMENT_V2_REDIS_STREAM,
      'analytics:measurements:v2:reader-contract', '1001-0', '0-0']]);
  expect(consumer.health().retrying).toBe(1);
  const bad = redisFixture();
  const forged = new MeasurementStreamConsumer(bad, 'worker-a', '0-0', async () => ({ version: 1, disposition: 'committed',
    receipt: { eventId: 'business-1', result: 'accepted', forged: true } } as never), () => {});
  await forged.pollOnce(); expect(bad.calls.some(call => call[1] === MEASUREMENT_TERMINAL_ACK_DELETE)).toBe(false);
});

it('a retained payload hole is loudly fenced and cannot subsequently read fresh work', async () => {
  const redis = redisFixture({ hole: true }), failed = jest.fn();
  const consumer = new MeasurementStreamConsumer(redis, 'worker-a', '1234-0', jest.fn(), failed);
  await consumer.pollOnce(); const before = redis.calls.length; await consumer.pollOnce();
  expect(redis.calls).toHaveLength(before); expect(consumer.health().retainedPayloadGap).toBe(true);
  expect(failed).toHaveBeenCalledWith('1000-0', 'measurement_retained_payload_missing');
  expect(redis.calls.some(call => call[1] === MEASUREMENT_TERMINAL_ACK_DELETE)).toBe(false);
  expect(redis.calls[0][0]).toBe('EVAL'); expect(redis.calls[0].slice(-2)).toEqual(['1234-0', JSON.stringify({ version: 1,
    stream: MEASUREMENT_V2_REDIS_STREAM, group: MEASUREMENT_V2_REDIS_GROUP, startId: '1234-0' })]);
});

it('unexpected reader set prevents source reads and no implicit latest cutover is accepted', async () => {
  const redis = redisFixture({ extraGroup: true });
  const consumer = new MeasurementStreamConsumer(redis, 'worker-a', '0-0', jest.fn(), () => {});
  await expect(consumer.pollOnce()).rejects.toThrow('measurement_required_reader_set_changed');
  expect(redis.calls.some(call => call[0] === 'XREADGROUP' || call[1] === MEASUREMENT_TERMINAL_ACK_DELETE)).toBe(false);
  expect(() => new MeasurementStreamConsumer(redis, 'worker-a', '$', jest.fn(), () => {})).toThrow('explicit numeric cutover');
});
