import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { MEASUREMENT_V2_REDIS_STREAM as stream, MEASUREMENT_V2_REDIS_GROUP as group,
  MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY as markerKey } from '@veyviz/shared/dist/domain/redis-publisher';
import { MEASUREMENT_READER_INITIALIZE, MEASUREMENT_TERMINAL_ACK_DELETE, MeasurementStreamConsumer } from './measurement-stream-consumer';

const url = process.env.D2_REDIS_TEST_URL;
(url ? describe : describe.skip)('REAL Redis D2 reader first-setup/restart/split-state contracts', () => {
  let redis: Redis, owned: boolean;
  const marker = (startId = '0-0') => JSON.stringify({ version: 1, stream, group, startId });
  const initialize = (startId = '0-0') => redis.eval(MEASUREMENT_READER_INITIALIZE, 2, stream, markerKey, startId, marker(startId));
  const terminal = (id: string, startId = '0-0') => redis.eval(MEASUREMENT_TERMINAL_ACK_DELETE, 2, stream, markerKey, id, startId);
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

  it('a retained PEL hole is reported loudly and never ACKs or accepts fresh work', async () => {
    await initialize();
    await redis.xadd(stream, '1001-0', 'payload', 'lost'); await redis.xreadgroup('GROUP', group, 'old', 'STREAMS', stream, '>');
    await redis.call('XCLAIM', stream, group, 'old', '0', '1001-0', 'IDLE', '2000', 'JUSTID'); await redis.xdel(stream, '1001-0');
    const accepted = jest.fn(), failed = jest.fn();
    const consumer = new MeasurementStreamConsumer({ call: (...args) => redis.call(args[0], ...args.slice(1)) }, 'new', '0-0', accepted, failed);
    await consumer.pollOnce(); expect(consumer.health().retainedPayloadGap).toBe(true); expect(accepted).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledWith('1001-0', 'measurement_retained_payload_missing');
  });

  it('terminal cleanup preserves unrelated pending and undelivered rows and refuses a changed reader contract before writes', async () => {
    await initialize(); await redis.xadd(stream, '1000-0', 'payload', 'poison'); await redis.xadd(stream, '1001-0', 'payload', 'committed');
    await redis.xreadgroup('GROUP', group, 'worker', 'COUNT', 2, 'STREAMS', stream, '>'); await redis.xadd(stream, '1002-0', 'payload', 'undelivered');
    expect(await terminal('1001-0')).toEqual([1, 'removed']);
    expect((await redis.xrange(stream, '-', '+')).map(row => row[0])).toEqual(['1000-0', '1002-0']);
    expect((await redis.xpending(stream, group) as unknown[]).slice(0, 3)).toEqual([1, '1000-0', '1000-0']);
    expect(await terminal('1002-0')).toEqual([0, 'measurement_terminal_entry_not_delivered']);
    await redis.xgroup('CREATE', stream, 'unexpected', '0-0'); const before = await redis.dump(stream);
    expect(await terminal('1000-0')).toEqual([0, 'measurement_terminal_reader_set_changed']); expect(await redis.dump(stream)).toEqual(before);
    await redis.xgroup('DESTROY', stream, 'unexpected'); await redis.set(markerKey, '{"version":2}');
    const changed = await redis.dump(stream); expect(await terminal('1000-0')).toEqual([0, 'measurement_terminal_contract_changed']);
    expect(await redis.dump(stream)).toEqual(changed);
  });

  it('restart detects ACKed-retained partial cleanup without borrowing lost memory or deleting it; pre-cutover rows are excluded', async () => {
    await redis.xadd(stream, '999-0', 'payload', 'approved-pre-cutover'); await initialize('1000-0');
    expect(await terminal('999-0', '1000-0')).toEqual([0, 'measurement_terminal_entry_not_delivered']);
    const first = new MeasurementStreamConsumer({ call: (...args) => redis.call(args[0], ...args.slice(1)) }, 'first', '1000-0', jest.fn(), () => {});
    await first.pollOnce(); expect(first.health()).not.toHaveProperty('operatorRecoveryHold'); first.stop();
    await redis.xadd(stream, '1001-0', 'payload', 'committed-before-partial-cleanup');
    await redis.xreadgroup('GROUP', group, 'dead', 'STREAMS', stream, '>'); await redis.xack(stream, group, '1001-0');
    const before = await redis.dump(stream), accepted = jest.fn(), failed = jest.fn(), verify=jest.fn().mockResolvedValue(false);
    const restarted = new MeasurementStreamConsumer({ call: (...args) => redis.call(args[0], ...args.slice(1)) }, 'restart', '1000-0', accepted, failed, verify);
    await restarted.pollOnce(); await restarted.pollOnce();
    expect(restarted.health()).toHaveProperty('operatorRecoveryHold', 'measurement_terminal_partial_cleanup_operator_recovery_required');
    expect(failed).toHaveBeenCalledWith('', 'measurement_terminal_partial_cleanup_operator_recovery_required');
    expect(accepted).not.toHaveBeenCalled(); expect(verify).toHaveBeenCalledWith(['payload','committed-before-partial-cleanup'],'1001-0');
    expect(await redis.dump(stream)).toEqual(before);
  });

  it.each(['partial-after-ack', 'reply-lost-after-both'])('same-process confirmed terminal proof reconciles %s without a second owner call', async fault => {
    await initialize(); const clock = jest.spyOn(Date, 'now'), accepted = jest.fn(async () => ({ version: 1 as const, disposition: 'committed' as const,
      receipt: { eventId: 'owner-committed', result: 'accepted' as const } }));
    const now = Date.now(); clock.mockReturnValue(now); let inject = true;
    const consumer = new MeasurementStreamConsumer({ call: async (...args) => {
      if (args[0] === 'EVAL' && args[1] === MEASUREMENT_TERMINAL_ACK_DELETE && inject) {
        inject = false;
        if (fault === 'partial-after-ack') return redis.eval("redis.call('XACK',KEYS[1],ARGV[1],ARGV[2]);return redis.error_reply('injected after ACK')", 1, stream, group, args[5]);
        await redis.call(args[0], ...args.slice(1)); throw new Error('reply lost after ACK/delete');
      }
      return redis.call(args[0], ...args.slice(1));
    } }, 'worker', '0-0', accepted, () => {}, jest.fn().mockResolvedValue(true));
    try {
      await consumer.pollOnce(); await redis.xadd(stream, '1000-0', 'payload', 'committed'); await consumer.pollOnce();
      expect(consumer.health().retrying).toBe(1); expect((await redis.xpending(stream, group) as unknown[])[0]).toBe(0);
      expect(await redis.xlen(stream)).toBe(fault === 'partial-after-ack' ? 1 : 0);
      clock.mockReturnValue(now + 1001); await consumer.pollOnce();
      if (fault === 'partial-after-ack') expect(consumer.health().retrying).toBe(0);
      else expect(consumer.health().operatorRecoveryHold).toBe('measurement_terminal_partial_cleanup_operator_recovery_required');
      expect(await redis.xlen(stream)).toBe(0); expect(accepted).toHaveBeenCalledTimes(1);
    } finally { clock.mockRestore(); consumer.stop(); }
  }, 10000);

  it.each(['revoked', 'tampered'])('holds a deferred %s proof without invoking the writer again', async state => {
    await initialize(); const clock=jest.spyOn(Date,'now');const now=Date.now();clock.mockReturnValue(now);
    const accepted=jest.fn(async()=>({version:1 as const,disposition:'committed' as const,receipt:{eventId:'owner',result:'accepted' as const}}));
    let valid=true,inject=true;const verify=jest.fn(async(fields:string[])=>valid && fields[1]==='committed');
    const consumer=new MeasurementStreamConsumer({call:async(...args)=>{
      if(args[0]==='EVAL'&&args[1]===MEASUREMENT_TERMINAL_ACK_DELETE&&inject){inject=false;return redis.eval("redis.call('XACK',KEYS[1],ARGV[1],ARGV[2]);return redis.error_reply('injected after ACK')",1,stream,group,args[5]);}
      return redis.call(args[0],...args.slice(1));
    }},'worker','0-0',accepted,()=>{},verify);
    try{
      await consumer.pollOnce();await redis.xadd(stream,'1000-0','payload','committed');await consumer.pollOnce();
      expect(await redis.xlen(stream)).toBe(1);valid=false;clock.mockReturnValue(now+1001);
      await consumer.pollOnce();await consumer.pollOnce();
      expect(consumer.health().operatorRecoveryHold).toBe('measurement_terminal_partial_cleanup_operator_recovery_required');
      expect(await redis.xrange(stream,'1000-0','1000-0')).toHaveLength(1);expect(accepted).toHaveBeenCalledTimes(1);
      expect(verify).toHaveBeenCalledWith(['payload','committed'],'1000-0');
    }finally{clock.mockRestore();consumer.stop();}
  });

  it('checks XDEL ACL before XACK so denied terminal deletion leaves both payload and pending receipt untouched', async () => {
    await initialize(); await redis.xadd(stream, '1000-0', 'payload', 'committed'); await redis.xreadgroup('GROUP', group, 'worker', 'STREAMS', stream, '>');
    const username = `d2_terminal_${randomUUID().replaceAll('-', '')}`, password = randomUUID();
    await redis.acl('SETUSER', username, 'on', `>${password}`, `~${stream}`, `~${markerKey}`,
      '+eval', '+type', '+get', '+xinfo', '+xpending', '+xrange', '+xack', '-xdel');
    const restricted = redis.duplicate({ username, password, maxRetriesPerRequest: 1, commandTimeout: 5000 });
    try {
      expect(await restricted.eval(MEASUREMENT_TERMINAL_ACK_DELETE, 2, stream, markerKey, '1000-0', '0-0')).toEqual([0, 'measurement_terminal_acl_unavailable']);
      expect((await redis.xpending(stream, group) as unknown[])[0]).toBe(1); expect(await redis.xrange(stream, '1000-0', '1000-0')).toHaveLength(1);
    } finally { restricted.disconnect(); await redis.acl('DELUSER', username); }
  });
});
