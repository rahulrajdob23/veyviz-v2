import { createConnection, type Connection } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { CanonicalCameraMeasurementFrameV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import { MEASUREMENT_V2_DURABLE_MODELS, MeasurementConfigProjectionEntity, MeasurementConfigProjectionSchema, MeasurementConfigHandoffReceiptEntity, MeasurementConfigHandoffReceiptSchema } from '../models/measurement-v2.model';
import { MeasurementConfigProjectionService } from '../services/measurement-config-projection.service';
import { MeasurementV2Service } from '../services/measurement-v2.service';
import { measurementPayloadHash } from '../services/measurement-v2-episode';
import { MeasurementStreamAdapter } from './measurement-stream-adapter';
import { MeasurementStreamAuthority } from './measurement-stream-authority';
import { transportFixture } from './measurement-stream.fixture';
import Redis from 'ioredis';
import { MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY } from '@veyviz/shared/dist/domain/redis-publisher';
import { MEASUREMENT_TERMINAL_ACK_DELETE, MeasurementStreamConsumer } from './measurement-stream-consumer';

const uri = process.env.ANALYTICS_V2_MONGO_URI;
(uri ? describe : describe.skip)('REAL Mongo D2 owner receipt/readback (fixture issuer, no external authority proof)', () => {
  let connection: Connection, writer: MeasurementV2Service, projector: MeasurementConfigProjectionService;
  let fixture: ReturnType<typeof transportFixture>;
  const savedEnv = { ...process.env };
  const model = (name: string) => connection.model<Record<string, any>>(name);
  const install = async () => {
    const payload = { authorityEventId: randomUUID(), expectedGeneration: 0, fence: fixture.fence };
    await writer.installMeasurementWork({ ...payload, payloadHash: createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex') });
  };
  const counts = async () => Promise.all(['MeasurementInbox', 'MeasurementCurrentState', 'MeasurementHistory', 'RuleEpisode', 'AnalyticsBusinessOutbox'].map(name => model(name).countDocuments({ tenantId: 'tenant-a' })));

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName: `d2_durable_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const config = connection.model(MeasurementConfigProjectionEntity.name, MeasurementConfigProjectionSchema);
    connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema);
    for (const { name, schema } of MEASUREMENT_V2_DURABLE_MODELS) { const m = connection.model(name, schema); await m.createIndexes(); }
    writer = new MeasurementV2Service(connection); projector = new MeasurementConfigProjectionService(config); await projector.onModuleInit();
  });
  beforeEach(async () => {
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true'; process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'true';
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'off'; process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'tenant-a';
    for(const m of Object.values(connection.models)) await m.deleteMany({});
    fixture = transportFixture(`camera-${randomUUID()}`);
    fixture.projection.bindings = fixture.projection.bindings.map(row => ({ ...row, historyAnalyticsEnabled: true }));
    await projector.project('tenant-a', fixture.projection); await install();
  });
  afterAll(async () => { process.env = savedEnv; await connection?.close(); });

  it.each(['off', 'shadow'])('stores zero/current/history with evaluator %s and creates no episode or outbox', async mode => {
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = mode;
    const zero = { ...fixture.frame, observations: fixture.frame.observations.map(row => ({ ...row, queueDepth: 0 })) };
    const accepted = await writer.submitDurable('tenant-a', 'worker-a', zero, fixture.fence);
    expect(accepted.disposition).toBe('committed');
    expect(await counts()).toEqual([1, 1, 1, 0, 0]);
    expect(await writer.readCurrentAnalytics('tenant-a', [fixture.frame.registryId])).toEqual(expect.arrayContaining([expect.objectContaining({ value: 0 })]));
    const history = []; for await (const row of writer.readAnalyticsHistory('tenant-a', [fixture.frame.registryId], 0, Date.now())) history.push(row);
    expect(history).toEqual([expect.objectContaining({ value: 0, bindingRevisionId: fixture.frame.observations[0].bindingRevisionId })]);
    expect(writer.capabilities('tenant-a').data).toMatchObject({ available: false, acquisitionAvailable: true, ruleEvaluationAvailable: false });
  });

  it('lost response after actual commit reads back exact old hash and replay produces one owner effect', async () => {
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    const rule = fixture.projection.rules.find(row => row.ruleId === 'queue-rule')!;
    const frame = { ...fixture.frame, ruleTargets: [{ ruleId: rule.ruleId, ruleRevisionId: rule.ruleRevisionId, ruleHash: rule.ruleHash }] };
    const submit = writer.submit.bind(writer);
    const lost = jest.spyOn(writer, 'submit').mockImplementationOnce(async (...args) => { await submit(...args); throw new Error('simulated response loss after commit'); });
    expect((await writer.submitDurable('tenant-a', 'worker-a', frame, fixture.fence)).disposition).toBe('committed');
    lost.mockRestore();
    const restarted = new MeasurementV2Service(connection);
    expect((await restarted.submitDurable('tenant-a', 'worker-a', frame, fixture.fence)).disposition).toBe('duplicate-committed');
    expect(await counts()).toEqual([1, 1, 1, 1, 1]);
    const inbox = await model('MeasurementInbox').findOne({ tenantId: 'tenant-a', eventId: fixture.frame.eventId }).lean();
    expect(inbox?.payloadHash).toBe(measurementPayloadHash({ tenantId: 'tenant-a', publisherId: 'worker-a', body: CanonicalCameraMeasurementFrameV2Schema.parse(frame) }));
    expect(inbox?.frame).not.toHaveProperty('workClaim');
    const changed = { ...frame, observations: frame.observations.map(row => ({ ...row, queueDepth: 13 })) };
    expect((await restarted.submitDurable('tenant-a', 'worker-a', changed, fixture.fence)).disposition).toBe('conflict-recorded');
    expect((await restarted.submitDurable('tenant-a', 'worker-a', changed, fixture.fence)).disposition).toBe('conflict-recorded');
    expect(await counts()).toEqual([1, 1, 1, 1, 1]);
    expect(await model('MeasurementDeadLetter').countDocuments({ reason: 'conflict' })).toBe(1);
    expect((await model('MeasurementDeadLetter').findOne({ reason: 'conflict' }).lean())?.body).toEqual({ version: 1, redacted: true });
    const nextAt = new Date(Date.parse(frame.occurredAt) + 5000).toISOString();
    const next = { ...frame, eventId: 'distinct-same-reading', sequence: 2, occurredAt: nextAt, emittedAt: nextAt };
    expect((await restarted.submitDurable('tenant-a', 'worker-a', next, fixture.fence)).disposition).toBe('committed');
    expect((await restarted.submitDurable('tenant-a', 'worker-a', next, fixture.fence)).disposition).toBe('duplicate-committed');
    expect(await counts()).toEqual([2, 1, 2, 1, 2]);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({ command: 'alerts.rule-episode.open' })).toBe(1);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({ command: 'alerts.rule-episode.observe' })).toBe(1);
  });

  it('retains old off-mode HTTP rejection unless count-only is explicitly enabled; malformed owner control receipts are redacted and idempotent', async () => {
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'false';
    expect(await writer.submit('tenant-a', 'worker-a', fixture.frame, fixture.fence)).toEqual({ data: {
      eventId: fixture.frame.eventId, result: 'rejected', reason: 'capability_disabled' } });
    expect(await counts()).toEqual([0, 0, 0, 0, 0]);
    const hash = 'b'.repeat(64);
    const expected = { version: 1, disposition: 'rejection-recorded', receipt: {
      eventId: `transport:${measurementPayloadHash({ tenantId: 'tenant-a', publisherId: 'worker-a', source: fixture.sourceIdentity })}`,
      result: 'rejected', reason: 'schema_invalid' } };
    expect(await writer.recordTransportRejection('tenant-a', 'worker-a', fixture.sourceIdentity, hash, 'schema_invalid')).toEqual(expected);
    expect(await writer.recordTransportRejection('tenant-a', 'worker-a', fixture.sourceIdentity, hash, 'schema_invalid')).toEqual(expected);
    const rows = await model('MeasurementDeadLetter').find({ payloadHash: hash }).lean();
    expect(rows).toHaveLength(1); expect(rows[0].body).toEqual({ version: 1, redacted: true });
  });

  it.each(['tenant', 'camera', 'claim'])('wrong %s current authority produces zero business effects', async kind => {
    const fence = { ...fixture.fence, ...(kind === 'tenant' ? { tenantId: 'tenant-b' } : kind === 'camera' ? { registryId: 'other-camera' } : { workGeneration: 2 }) };
    const adapter = new MeasurementStreamAdapter(writer, new MeasurementStreamAuthority({ ...fixture.ports,
      resolveCurrentWork: async () => ({ ...fixture.authority, fence }) }), '0-0');
    expect((await adapter.accept(fixture.fields(), '2000-0')).disposition).toBe('retry');
    expect(await counts()).toEqual([0, 0, 0, 0, 0]);
  });

  (process.env.D2_REDIS_TEST_URL ? it.each(['revoked', 'tampered']) : it.skip.each(['revoked', 'tampered']))('deferred partial ACK checks actual %s receipt/authority again before deletion', async fault => {
    const redis=new Redis(process.env.D2_REDIS_TEST_URL!,{maxRetriesPerRequest:1,commandTimeout:5000});
    const adapter=new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority(fixture.ports),'0-0');
    const accept=jest.fn((fields:string[],id:string)=>adapter.accept(fields,id));const verify=jest.fn((fields:string[],id:string)=>adapter.verify(fields,id));
    const clock=jest.spyOn(Date,'now');const now=Date.now();clock.mockReturnValue(now);let owned=false,inject=true;
    const consumer=new MeasurementStreamConsumer({call:async(...args:string[])=>{
      if(args[0]==='EVAL'&&args[1]===MEASUREMENT_TERMINAL_ACK_DELETE&&inject){inject=false;return redis.eval("redis.call('XACK',KEYS[1],ARGV[1],ARGV[2]);return redis.error_reply('partial ACK')",1,MEASUREMENT_V2_REDIS_STREAM,MEASUREMENT_V2_REDIS_GROUP,args[5]);}
      return redis.call(args[0],...args.slice(1));
    }},'worker','0-0',accept,()=>{},verify);
    try{
      expect(await redis.exists(MEASUREMENT_V2_REDIS_STREAM,MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY)).toBe(0);owned=true;
      await consumer.pollOnce();const id=await redis.xadd(MEASUREMENT_V2_REDIS_STREAM,'*',...fixture.fields());await consumer.pollOnce();
      expect(id).toBeTruthy();expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a'})).toBe(1);
      expect(await model('MeasurementDeliveryReceipt').countDocuments({tenantId:'tenant-a'})).toBe(1);
      if(fault==='revoked')await model('MeasurementWorkFence').updateMany({tenantId:'tenant-a',kind:'binding'},{$set:{state:'revoked'}});
      else {
        const changed=await model('MeasurementDeliveryReceipt').updateOne({tenantId:'tenant-a',deliveryId:id},{$set:{'identity.fieldsHash':'f'.repeat(64)}});
        expect(changed.matchedCount).toBe(1);
        expect((await model('MeasurementDeliveryReceipt').findOne({tenantId:'tenant-a',deliveryId:id}).lean())?.identity?.fieldsHash).toBe('f'.repeat(64));
      }
      clock.mockReturnValue(now+1001);await consumer.pollOnce();await consumer.pollOnce();
      expect(consumer.health().operatorRecoveryHold).toBe('measurement_terminal_partial_cleanup_operator_recovery_required');
      expect(await redis.xrange(MEASUREMENT_V2_REDIS_STREAM,id!,id!)).toHaveLength(1);expect(accept).toHaveBeenCalledTimes(1);expect(verify).toHaveBeenCalledTimes(1);
      expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a'})).toBe(1);
    }finally{consumer.stop();clock.mockRestore();if(owned)await redis.del(MEASUREMENT_V2_REDIS_STREAM,MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY);redis.disconnect();}
  },15000);

  it('owner proof unavailable stays pending and revoked generation cannot replay an old committed receipt', async () => {
    expect((await writer.submitDurable('tenant-a', 'worker-a', fixture.frame, fixture.fence)).disposition).toBe('committed');
    const submit = jest.spyOn(writer, 'submit').mockRejectedValueOnce(new Error('unknown owner write'));
    const different = { ...fixture.frame, eventId: 'unconfirmed' };
    expect(await writer.submitDurable('tenant-a', 'worker-a', different, fixture.fence)).toEqual({ version: 1, disposition: 'retry', code: 'owner_commit_unconfirmed' });
    submit.mockRestore();
    await model('MeasurementWorkFence').updateMany({ kind: 'binding', tenantId: 'tenant-a' }, { $set: { state: 'revoked' } });
    expect((await writer.submitDurable('tenant-a', 'worker-a', fixture.frame, fixture.fence)).disposition).toBe('retry');
    expect(await counts()).toEqual([1, 1, 1, 0, 0]);
  });

  (process.env.D2_REDIS_TEST_URL ? it.each(['before', 'after', 'partial']) : it.skip.each(['before', 'after', 'partial']))('REAL Redis loss %s terminal ACK/delete after Mongo commit yields one receipt/effect', async loss => {
    const redis = new Redis(process.env.D2_REDIS_TEST_URL!, { maxRetriesPerRequest: 1, commandTimeout: 5000 });
    let owned = false;
    try {
      // This fixed dedicated stream test must run serially in an explicit disposable Cloud Redis.
      expect(await redis.exists(MEASUREMENT_V2_REDIS_STREAM)).toBe(0);
      expect(await redis.exists(MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY)).toBe(0); owned = true;
      const adapter = new MeasurementStreamAdapter(writer, new MeasurementStreamAuthority(fixture.ports), '0-0');
      let dropAck = true;
      const first = new MeasurementStreamConsumer({ call: async (...args) => {
        if (args[0] === 'EVAL' && args[1] === MEASUREMENT_TERMINAL_ACK_DELETE && dropAck) {
          dropAck = false;
          if (loss === 'after') await redis.call(args[0], ...args.slice(1));
          if (loss === 'partial') await redis.xack(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, args[5]);
          throw new Error('lost terminal cleanup response');
        }
        return redis.call(args[0], ...args.slice(1));
      } }, 'dead-consumer', '0-0', (fields, messageId) => adapter.accept(fields, messageId), () => {});
      await first.pollOnce();
      const id = await redis.xadd(MEASUREMENT_V2_REDIS_STREAM, '*', ...fixture.fields());
      await first.pollOnce(); first.stop();
      expect(await counts()).toEqual([1, 1, 1, 0, 0]);
      expect((await redis.xpending(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP) as unknown[])[0]).toBe(loss === 'before' ? 1 : 0);
      expect(await redis.xlen(MEASUREMENT_V2_REDIS_STREAM)).toBe(loss === 'after' ? 0 : 1);
      if (loss === 'before') await redis.call('XCLAIM', MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, 'dead-consumer', '0', id!, 'IDLE', '2000', 'JUSTID');
      const restarted = new MeasurementStreamConsumer({ call: (...args) => redis.call(args[0], ...args.slice(1)) },
        'restarted-consumer', '0-0', (fields, messageId) => adapter.accept(fields, messageId), () => {}, (fields,messageId)=>adapter.verify(fields,messageId));
      await restarted.pollOnce(); restarted.stop();
      expect((await redis.xpending(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP) as unknown[])[0]).toBe(0);
      expect(await counts()).toEqual([1, 1, 1, 0, 0]);
      expect(await redis.xlen(MEASUREMENT_V2_REDIS_STREAM)).toBe(0);
      expect((await writer.submitDurable('tenant-a', 'worker-a', fixture.frame, fixture.fence)).disposition).toBe('duplicate-committed');
      expect(await counts()).toEqual([1, 1, 1, 0, 0]);
    } finally { if (owned) await redis.del(MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY); redis.disconnect(); }
  }, 15000);
  it('requires exact delivery, cut, current work and retained canonical receipt without replaying effects', async () => {
    const adapter=new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority(fixture.ports),'0-0');
    expect((await adapter.accept(fixture.fields(),'2000-0')).disposition).toBe('committed');
    const before=await counts();
    expect((await adapter.accept(fixture.fields(),'2000-0')).disposition).toBe('duplicate-committed');
    expect(await model('MeasurementDeliveryReceipt').countDocuments({tenantId:'tenant-a'})).toBe(1);
    const fences=await model('MeasurementWorkFence').find({tenantId:'tenant-a'}).sort({_id:1}).lean();
    expect(await adapter.verify(fixture.fields(),'2000-0')).toBe(true);
    expect(await model('MeasurementWorkFence').find({tenantId:'tenant-a'}).sort({_id:1}).lean()).toEqual(fences);
    expect(await adapter.verify(fixture.fields(),'2001-0')).toBe(false);
    expect(await new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority(fixture.ports),'1-0').verify(fixture.fields(),'2000-0')).toBe(false);
    expect(await new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority({...fixture.ports,resolveIssuedRoute:async()=>undefined}),'0-0').verify(fixture.fields(),'2000-0')).toBe(false);
    expect(await new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority({...fixture.ports,resolveCurrentWork:async()=>({...fixture.authority,fence:{...fixture.fence,expiresAt:'2000-01-01T00:00:00.000Z'}})}),'0-0').verify(fixture.fields(),'2000-0')).toBe(false);
    const altered=[...fixture.fields()];altered[altered.length-1]+=' ';
    expect(await adapter.verify(altered,'2000-0')).toBe(false);
    const original=await model('MeasurementDeliveryReceipt').findOne({deliveryId:'2000-0'}).lean();
    await model('MeasurementDeliveryReceipt').updateOne({deliveryId:'2000-0'},{$set:{outcome:{eventId:fixture.frame.eventId,result:'rejected',reason:'binding_disabled'}}});
    expect((await adapter.accept(fixture.fields(),'2000-0')).disposition).toBe('retry');
    expect(await adapter.verify(fixture.fields(),'2000-0')).toBe(false);
    await model('MeasurementDeliveryReceipt').updateOne({deliveryId:'2000-0'},{$set:{outcome:original!.outcome}});
    await model('MeasurementWorkFence').updateMany({tenantId:'tenant-a',kind:'binding'},{$set:{state:'revoked'}});
    expect(await adapter.verify(fixture.fields(),'2000-0')).toBe(false);
    await model('MeasurementWorkFence').updateMany({tenantId:'tenant-a',kind:'binding'},{$set:{state:'active'}});
    await model('MeasurementDeliveryReceipt').deleteOne({deliveryId:'2000-0'});
    expect(await adapter.verify(fixture.fields(),'2000-0')).toBe(false);
    expect(await counts()).toEqual(before);
  });
  it('records malformed delivery identity without making an unverifiable orphan eligible for cleanup', async () => {
    const adapter=new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority(fixture.ports),'0-0');
    const malformed={version:1,frame:{...fixture.frame,forged:true},workClaim:fixture.workClaim},fields=fixture.fields(malformed);
    expect((await adapter.accept(fields,'2000-0')).disposition).toBe('rejection-recorded');
    const row=await model('MeasurementDeliveryReceipt').findOne({deliveryId:'2000-0'}).lean();
    expect(row?.outcome?.result).toBe('rejected');expect(JSON.stringify(row)).not.toContain('forged');
    expect(await adapter.verify(fields,'2000-0')).toBe(false);
    expect(await counts()).toEqual([0,0,0,0,0]);
  });
  it('returns the original permanent rejection on an exact delivery retry without a business effect', async () => {
    const adapter=new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority(fixture.ports),'0-0');
    const frame={...fixture.frame,occurredAt:new Date(Date.now()+180000).toISOString()},fields=fixture.fields({version:1,frame,workClaim:fixture.workClaim});
    const first=await adapter.accept(fields,'2000-0'),second=await adapter.accept(fields,'2000-0');
    expect(first).toEqual(second);expect(first).toMatchObject({disposition:'rejection-recorded',receipt:{reason:'clock_skew_too_large'}});
    expect(await adapter.verify(fields,'2000-0')).toBe(true);
    expect(await model('MeasurementDeliveryReceipt').countDocuments({tenantId:'tenant-a'})).toBe(1);
    expect(await counts()).toEqual([0,0,0,0,0]);
  });
  it('does not commit a terminal rejection when local work was revoked after the issued-route read', async () => {
    const adapter=new MeasurementStreamAdapter(writer,new MeasurementStreamAuthority(fixture.ports),'0-0');
    await model('MeasurementWorkFence').updateMany({tenantId:'tenant-a',kind:'binding'},{$set:{state:'revoked'}});
    const frame={...fixture.frame,occurredAt:new Date(Date.now()+180000).toISOString()},fields=fixture.fields({version:1,frame,workClaim:fixture.workClaim});
    expect((await adapter.accept(fields,'2000-0')).disposition).toBe('retry');
    expect(await model('MeasurementDeliveryReceipt').countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await model('MeasurementDeadLetter').countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await counts()).toEqual([0,0,0,0,0]);
  });
});
