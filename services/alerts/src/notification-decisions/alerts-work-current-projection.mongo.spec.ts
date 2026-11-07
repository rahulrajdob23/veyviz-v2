import { Test, type TestingModule } from '@nestjs/testing';
import type { INestMicroservice } from '@nestjs/common';
import { ClientProxyFactory, Transport, type ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { createServer } from 'node:net';
import { ALERTS_MEASUREMENT_PROJECTION_COMMANDS } from '@veyviz/contracts/dist/runtime-projection-intent-v1';
import { AlertsMeasurementProjectionController } from './alerts-measurement-projection.controller';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
// Disposable Cloud Mongo only. D1 replies and installed projection rows are test fixtures, not live issuer proof.
import {createConnection,type Connection} from 'mongoose';
import {createHash,randomUUID} from 'node:crypto';
import {of} from 'rxjs';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,policyCatalogFenceScope} from '../response-policy/response-policy.store';
import {AlertsWorkCurrentProjection,workHeadKey} from './alerts-work-current-projection';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
const hash=(value:unknown)=>createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
(uri?describe:describe.skip)('I4 local current work assertion with fixture owner replies',()=>{
  let connection:Connection,service:AlertsWorkCurrentProjection;
  const oldToken=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN,oldFile=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  const fence:MeasurementWorkFence={tenantId:'tenant-a',registryId:'camera-a',assignmentId:'assignment-a',measurementBindingIds:['binding-a'],
    publisherId:'publisher-a',installationRef:'install-a',sessionEpoch:1,sourceInstanceId:'source-a',expiresAt:new Date(Date.now()+3600000).toISOString(),workGeneration:1,state:'active'};
  const fixtureReply={data:{fence,authorityEventId:'work-event',projectionSeq:1,calibrationVersion:1}};
  const model=()=>connection.model<Record<string,any>>(RESPONSE_POLICY_MODEL);
  const scope=()=>{const {tenantId,policyId}=policyCatalogFenceScope(fence.tenantId);return {tenantId,policyId};};
  const install=async()=>{
    const planPayload={version:1 as const,authorityEventId:'plan-event',expectedGeneration:0,fence:{tenantId:fence.tenantId,planGeneration:1,state:'enabled' as const,
      decision:{version:1 as const,tenantId:fence.tenantId,status:'eligible' as const,reason:'plan_includes_ai' as const,planId:'premium',planRevision:1,entitlementRevision:1},sourceOperationId:'plan-op',actorId:'admin'}};
    const plan={...planPayload,payloadHash:hash(planPayload)},commercialAuthority={version:1 as const,planGeneration:1,authorityEventId:plan.authorityEventId,payloadHash:plan.payloadHash};
    const workPayload={version:2 as const,authorityEventId:'work-event',expectedGeneration:0,fence,commercialAuthority};
    await model().create([{...scope(),kind:'i4.plan-head',key:'head',data:plan},
      {...scope(),kind:'i4.config-head',key:fence.registryId,data:{tenantId:fence.tenantId,registryId:fence.registryId,projectionSeq:1,calibrationVersion:1,payloadHash:'a'.repeat(64),state:'enabled',phase:'final'}},
      {...scope(),kind:'i4.admission-epoch',key:'head',data:{},fence:1},
      {...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a'),data:{...workPayload,payloadHash:hash(workPayload)}}]);
  };
  const inTransaction=async(fn:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>{
    const session=await connection.startSession();try{return await session.withTransaction(()=>fn(session));}finally{await session.endSession();}
  };
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName:`i4_work_${randomUUID().replaceAll('-','')}`}).asPromise();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();});
  beforeEach(async()=>{for(const value of Object.values(connection.models))await value.deleteMany({});
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
    service=new AlertsWorkCurrentProjection(connection);Reflect.set(service,'client',{send:()=>of(fixtureReply),close:()=>undefined});});
  afterAll(async()=>{if(oldToken===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN=oldToken;
    if(oldFile===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE=oldFile;await connection?.close();});
  it('receives all three exact work projection commands over TCP and preserves token, schema and owner denial',async()=>{
    await install();
    const plan=(await model().findOne({...scope(),kind:'i4.plan-head',key:'head'}).lean().exec())!.data;
    const work=(await model().findOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')}).lean().exec())!.data;
    await model().deleteMany({});
    const legacyPayload={authorityEventId:'tcp-legacy',expectedGeneration:0,fence:{...fence,assignmentId:'legacy-assignment',measurementBindingIds:['legacy-binding']}};
    const legacy={...legacyPayload,payloadHash:hash(legacyPayload)};
    const replies=new Map<string,unknown>([[plan.authorityEventId,{kind:'plan',install:plan,disposition:'current_pending'}],
      [work.authorityEventId,{kind:'work',install:work,disposition:'current_pending'}],
      [legacy.authorityEventId,{kind:'work',install:legacy,disposition:'current_pending'}]]);
    const owner=jest.fn((_pattern:unknown,request:{authorityEventId:string})=>of({data:replies.get(request.authorityEventId)??null}));
    Reflect.set(service,'client',{send:owner,close:()=>undefined});
    const tokenBefore=process.env.INTERNAL_SERVICE_TOKEN,fileBefore=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    let app:INestMicroservice|undefined,client:ClientProxy|undefined,fixtureModule:TestingModule|undefined;
    try{
    process.env.INTERNAL_SERVICE_TOKEN='tcp-projection-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const port=await new Promise<number>((resolve,reject)=>{
      const listener=createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{
        const address=listener.address();if(!address||typeof address==='string'){listener.close();reject(new Error('TCP fixture address unavailable'));return;}
        listener.close(error=>error?reject(error):resolve(address.port));
      });
    });
    fixtureModule=await Test.createTestingModule({controllers:[AlertsMeasurementProjectionController],
      providers:[{provide:AlertsWorkCurrentProjection,useValue:service}]}).compile();
    app=fixtureModule.createNestMicroservice({transport:Transport.TCP,options:{host:'127.0.0.1',port}});
    app.useGlobalFilters(new HttpRpcExceptionFilter());
    client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port}});
    const send=(cmd:string,payload:Record<string,unknown>)=>firstValueFrom(client!.send({cmd},payload).pipe(timeout(5000)));
      await app.listen();await client.connect();
      for(const [command,payload] of [[ALERTS_MEASUREMENT_PROJECTION_COMMANDS.work,legacy],
        [ALERTS_MEASUREMENT_PROJECTION_COMMANDS.plan,plan],[ALERTS_MEASUREMENT_PROJECTION_COMMANDS.planWork,work]] as const){
        await expect(send(command,{...payload,internalToken:'wrong'})).rejects.toMatchObject({statusCode:403});
        expect(owner).not.toHaveBeenCalled();
      }
      expect(await model().countDocuments({})).toBe(0);
      const auth={internalToken:'tcp-projection-fixture'};
      await expect(send(ALERTS_MEASUREMENT_PROJECTION_COMMANDS.work,{...legacy,...auth,unexpected:true})).rejects.toMatchObject({statusCode:400});
      expect(owner).not.toHaveBeenCalled();
      const legacyAck=await send(ALERTS_MEASUREMENT_PROJECTION_COMMANDS.work,{...legacy,...auth});
      expect(legacyAck).toEqual({data:{authorityEventId:legacy.authorityEventId,payloadHash:legacy.payloadHash,fence:legacy.fence}});
      const planAck=await send(ALERTS_MEASUREMENT_PROJECTION_COMMANDS.plan,{...plan,...auth});
      expect(planAck).toEqual({data:{version:1,authorityEventId:plan.authorityEventId,payloadHash:plan.payloadHash,fence:plan.fence}});
      const workAck=await send(ALERTS_MEASUREMENT_PROJECTION_COMMANDS.planWork,{...work,...auth});
      expect(workAck).toEqual({data:{version:2,authorityEventId:work.authorityEventId,payloadHash:work.payloadHash,fence:work.fence,commercialAuthority:work.commercialAuthority}});
      expect((await model().findOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')}).lean().exec())?.data).toEqual(work);
      const {payloadHash:_hash,...old}=work;
      const foreignPayload={...old,authorityEventId:'tcp-unissued',fence:{...fence,tenantId:'foreign-tenant'}};
      await expect(send(ALERTS_MEASUREMENT_PROJECTION_COMMANDS.planWork,{...foreignPayload,payloadHash:hash(foreignPayload),...auth})).rejects.toMatchObject({statusCode:503});
      expect(await model().countDocuments({tenantId:'foreign-tenant'})).toBe(0);
    }finally{
      const cleanup=await Promise.allSettled([Promise.resolve().then(()=>client?.close()),Promise.resolve().then(()=>app?app.close():fixtureModule?.close())]);
      if(tokenBefore===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=tokenBefore;
      if(fileBefore===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=fileBefore;
      const failed=cleanup.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
    }
  });

  it('installs only exact owner-confirmed intent and never restores a historical head on replay',async()=>{
    await install();
    const plan=(await model().findOne({...scope(),kind:'i4.plan-head',key:'head'}).lean().exec())!.data;
    const work=(await model().findOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')}).lean().exec())!.data;
    await model().deleteMany({});
    const replies=new Map<string,unknown>([[plan.authorityEventId,{kind:'plan',install:plan,disposition:'current_pending'}],
      [work.authorityEventId,{kind:'work',install:work,disposition:'current_pending'}]]);
    const send=jest.fn((_pattern:unknown,request:{authorityEventId:string})=>of({data:replies.get(request.authorityEventId)??null}));
    Reflect.set(service,'client',{send,close:()=>undefined});
    await expect(service.installWork(work)).rejects.toThrow('notification_plan_unavailable');
    expect(await service.installPlanControl(plan)).toMatchObject({data:{authorityEventId:plan.authorityEventId,payloadHash:plan.payloadHash}});
    expect(await service.installWork(work)).toMatchObject({data:{authorityEventId:work.authorityEventId,payloadHash:work.payloadHash}});
    expect(send).toHaveBeenCalledWith({cmd:'device_identity.runtime-projection.intent.read.v1'},expect.objectContaining({kind:'work',tenantId:fence.tenantId,registryId:fence.registryId,assignmentId:fence.assignmentId,payloadHash:work.payloadHash}));
    const {payloadHash:_initialWork,...workBase}=work;
    const renewPayload={...workBase,authorityEventId:'work-renew',expectedGeneration:1,fence:{...workBase.fence,expiresAt:new Date(Date.parse(fence.expiresAt)+60000).toISOString()}};
    const renewal={...renewPayload,payloadHash:hash(renewPayload)};replies.set(renewal.authorityEventId,{kind:'work',install:renewal,disposition:'current_pending'});
    await service.installWork(renewal);
    replies.delete(work.authorityEventId);const callsBeforeWorkReplay=send.mock.calls.length;
    await service.installWork(work);expect(send).toHaveBeenCalledTimes(callsBeforeWorkReplay);
    expect((await model().findOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')}).lean().exec())?.data).toEqual(renewal);
    const wrongPayload={...workBase,authorityEventId:'wrong-renew',expectedGeneration:1,fence:{...workBase.fence,publisherId:'other-publisher',expiresAt:new Date(Date.parse(fence.expiresAt)+120000).toISOString()}};
    const wrong={...wrongPayload,payloadHash:hash(wrongPayload)};replies.set(wrong.authorityEventId,{kind:'work',install:wrong,disposition:'current_pending'});
    await expect(service.installWork(wrong)).rejects.toThrow('notification_work_renewal_conflict');
    const {payloadHash:_workHash,...oldWork}=work;
    // Keep the valid enabled plan so this mutation reaches the missing work-generation guard.
    const laterPayload={...oldWork,authorityEventId:'work-with-missing-baseline',expectedGeneration:4,fence:{...oldWork.fence,workGeneration:5,measurementBindingIds:['binding-b']}};
    const later={...laterPayload,payloadHash:hash(laterPayload)};replies.set(later.authorityEventId,{kind:'work',install:later,disposition:'current_acknowledged'});
    await expect(service.installWork(later)).rejects.toThrow('notification_work_generation_conflict');
    expect(await model().countDocuments({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-b')})).toBe(0);
    const {payloadHash:_prior,...prior}=plan;
    const nextPayload={...prior,authorityEventId:'plan-next',expectedGeneration:1,fence:{...prior.fence,planGeneration:2,state:'disabled',decision:{...prior.fence.decision,status:'ineligible',reason:'plan_excludes_ai'}}};
    const next={...nextPayload,payloadHash:hash(nextPayload)};replies.set(next.authorityEventId,{kind:'plan',install:next,disposition:'current_pending'});
    await service.installPlanControl(next);
    replies.delete(plan.authorityEventId);const callsBeforeReplay=send.mock.calls.length;
    await expect(service.installPlanControl(plan)).resolves.toMatchObject({data:{authorityEventId:plan.authorityEventId}});
    expect(send).toHaveBeenCalledTimes(callsBeforeReplay);
    expect((await model().findOne({...scope(),kind:'i4.plan-head',key:'head'}).lean().exec())?.data).toEqual(next);
    const planHead=await model().findOne({...scope(),kind:'i4.plan-head',key:'head'}).lean().exec();
    await model().deleteOne({...scope(),kind:'i4.plan-head',key:'head'});
    await expect(service.installPlanControl(plan)).rejects.toThrow('notification_replay_head_unavailable');
    expect(await model().countDocuments({...scope(),kind:'i4.plan-head',key:'head'})).toBe(0);
    await model().create(planHead!); // explicit fixture repair, never product replay
    const workHead=await model().findOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')}).lean().exec();
    await model().deleteOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')});
    await expect(service.installWork(work)).rejects.toThrow('notification_replay_head_unavailable');
    expect(await model().countDocuments({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')})).toBe(0);
    await model().create(workHead!);
    await connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).updateOne({tenantId:fence.tenantId},{$set:{purgedAt:new Date()}});
    await expect(service.installPlanControl(plan)).rejects.toThrow();
    expect((await model().findOne({...scope(),kind:'i4.plan-head',key:'head'}).lean().exec())?.data).toEqual(next);
  });

  it('rejects replay when a multi-binding current bundle has divergent renewed heads',async()=>{
    await install();const old=(await model().findOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')}).lean().exec())!.data;
    await model().deleteMany({...scope(),kind:'i4.work-head'});
    const {payloadHash:_old,...body}=old;const initialBody={...body,fence:{...body.fence,measurementBindingIds:['binding-a','binding-b']}};
    const initial={...initialBody,payloadHash:hash(initialBody)};
    Reflect.set(service,'client',{send:()=>of({data:{kind:'work',install:initial,disposition:'current_pending'}}),close:()=>undefined});
    await service.installWork(initial);
    const renewalBody={...initialBody,authorityEventId:'other-renewal',expectedGeneration:1,fence:{...initialBody.fence,expiresAt:new Date(Date.parse(fence.expiresAt)+60000).toISOString()}};
    const renewal={...renewalBody,payloadHash:hash(renewalBody)};
    await model().updateOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-b')},{$set:{data:renewal}});
    await expect(service.installWork(initial)).rejects.toThrow('notification_replay_head_unavailable');
    expect((await model().findOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-b')}).lean().exec())?.data).toEqual(renewal);
  });

  it('does not create any local head or tenant fence when the owner has no current intent',async()=>{
    await install();const plan=(await model().findOne({...scope(),kind:'i4.plan-head',key:'head'}).lean().exec())!.data;
    await model().deleteMany({});
    Reflect.set(service,'client',{send:()=>of({data:null}),close:()=>undefined});
    await expect(service.installPlanControl(plan)).rejects.toThrow('notification_owner_intent_unavailable');
    expect(await model().countDocuments({})).toBe(0);
    expect(await connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).countDocuments({})).toBe(0);
  });

  it('rejects a current-owner reply for another tenant before any local authority is admitted',async()=>{
    await expect(service.prepare({...fence,tenantId:'tenant-b'})).rejects.toThrow('notification_work_owner_unavailable');
    expect(await model().countDocuments({})).toBe(0);
  });

  it('holds old work before committing an exact new config and never restores an older head on replay',async()=>{
    await install();const oldProof=await service.prepare(fence);
    const intent={version:1 as const,tenantId:fence.tenantId,registryId:fence.registryId,projectionSeq:2,calibrationVersion:1,payloadHash:'b'.repeat(64),state:'enabled' as const};
    let ownerPhase:'staged'|'committed'='staged';
    const send=jest.fn(()=>of({data:{intent,phase:ownerPhase}}));Reflect.set(service,'analyticsClient',{send,close:()=>undefined});
    const priorToken=process.env.INTERNAL_SERVICE_TOKEN,priorFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='config-fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    try{
      await expect(service.installConfig({intent,phase:'final'})).rejects.toThrow('notification_config_owner_unavailable');
      await service.installConfig({intent,phase:'hold'});
      const held=await model().findOne({...scope(),kind:'i4.config-head',key:fence.registryId}).lean().exec();
      expect(held?.data).toMatchObject({projectionSeq:2,payloadHash:intent.payloadHash,state:'disabled',phase:'hold'});
      expect(await inTransaction(session=>service.assertWorkInSession(session,oldProof))).toBe(false);
      ownerPhase='committed';await service.installConfig({intent,phase:'final'});
      expect((await model().findOne({...scope(),kind:'i4.config-head',key:fence.registryId}).lean().exec())?.data)
        .toMatchObject({projectionSeq:2,payloadHash:intent.payloadHash,state:'enabled',phase:'final'});
      const count=send.mock.calls.length;await service.installConfig({intent,phase:'hold'});expect(send).toHaveBeenCalledTimes(count);
      expect((await model().findOne({...scope(),kind:'i4.config-head',key:fence.registryId}).lean().exec())?.data).toMatchObject({phase:'final'});
      await model().deleteOne({...scope(),kind:'i4.config-head',key:fence.registryId});
      await expect(service.installConfig({intent,phase:'final'})).rejects.toThrow('notification_config_replay_head_unavailable');
      expect(await model().countDocuments({...scope(),kind:'i4.config-head',key:fence.registryId})).toBe(0);
    }finally{if(priorToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=priorToken;
      if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;}
  });

  it('requires fixture owner preflight plus matching locally fenced plan, config and every binding',async()=>{
    const proof=await service.prepare(fence);
    expect(await inTransaction(session=>service.assertWorkInSession(session,proof))).toBe(false);
    await install();const fresh=await service.prepare(fence);expect(await inTransaction(session=>service.assertWorkInSession(session,fresh))).toBe(true);
    await expect(inTransaction(session=>service.assertWorkInSession(session,fresh))).rejects.toThrow('notification_fresh_work_preflight_required');
    await expect(inTransaction(session=>service.assertWorkInSession(session,{...fresh}))).rejects.toThrow('notification_fresh_work_preflight_required');
    await model().updateOne({...scope(),kind:'i4.config-head',key:fence.registryId},{$set:{'data.projectionSeq':2}});
    const changed=await service.prepare(fence);expect(await inTransaction(session=>service.assertWorkInSession(session,changed))).toBe(false);
  });
  it('denies an owner-disabled plan and disabled config independently',async()=>{
    await install();const proof=await service.prepare(fence);
    const planRow=await model().findOne({...scope(),kind:'i4.plan-head',key:'head'}).lean().exec();
    const {payloadHash:_old,...oldPlan}=planRow!.data;
    const disabledPayload={...oldPlan,fence:{...oldPlan.fence,state:'disabled'}};
    await model().updateOne({_id:planRow!._id},{$set:{data:{...disabledPayload,payloadHash:hash(disabledPayload)}}});
    expect(await inTransaction(session=>service.assertWorkInSession(session,proof))).toBe(false);
    await model().updateOne({_id:planRow!._id},{$set:{data:planRow!.data}});
    await model().updateOne({...scope(),kind:'i4.config-head',key:fence.registryId},{$set:{'data.state':'disabled'}});
    const changed=await service.prepare(fence);expect(await inTransaction(session=>service.assertWorkInSession(session,changed))).toBe(false);
  });

  it('rechecks a waiting admission after ordered local revocation commits',async()=>{
    await install();const proof=await service.prepare(fence),revoker=await connection.startSession();
    try {
      revoker.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await touchActiveAlertsTenant(connection,revoker,fence.tenantId);
      await model().updateOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')},
        {$set:{'data.fence.state':'revoked'},$inc:{fence:1}},{session:revoker}).exec();
      const attempt=inTransaction(session=>service.assertWorkInSession(session,proof)).catch(()=>false);
      await revoker.commitTransaction();await attempt;
      // A conflicted transaction is not itself a durable hold; require fresh replay/readback.
      const replay=await service.prepare(fence);expect(await inTransaction(session=>service.assertWorkInSession(session,replay))).toBe(false);
    } finally {if(revoker.inTransaction())await revoker.abortTransaction();await revoker.endSession();}
  });

  it('denies a revoked local binding or retained tenant tombstone despite an old preflight',async()=>{
    await install();const proof=await service.prepare(fence);
    await model().updateOne({...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')},{$set:{'data.fence.state':'revoked'}});
    expect(await inTransaction(session=>service.assertWorkInSession(session,proof))).toBe(false);
    await connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).updateOne({tenantId:fence.tenantId},{$set:{purgedAt:new Date()}},{upsert:true});
    const afterPurge=await service.prepare(fence);expect(await inTransaction(session=>service.assertWorkInSession(session,afterPurge))).toBe(false);
  });
  it('binds a retryable work preflight to one invocation and one actual Mongo session',async()=>{
    await install();const proof=await service.prepare(fence),identity={tenantId:fence.tenantId,operationId:'timer-fixture'};
    const holder=await connection.startSession(),consumer=await connection.startSession(),other=await connection.startSession();
    const target={...scope(),kind:'i4.work-head',key:workHeadKey(fence.registryId,'binding-a')};
    const original=model().updateOne.bind(model());let conflict=false,attempts=0,savedCheck:((session:typeof consumer)=>Promise<boolean>)|undefined;
    const spy=jest.spyOn(model(),'updateOne').mockImplementation(((...args:unknown[])=>{
      const query=Reflect.apply(original,model(),args),execute=query.exec.bind(query);
      query.exec=async(...rest:unknown[])=>{try{return await Reflect.apply(execute,query,rest);}catch(error){
        const failure=error as {code?:number;hasErrorLabel?:(name:string)=>boolean};
        if(!conflict&&failure.code===112&&failure.hasErrorLabel?.('TransientTransactionError')){conflict=true;await holder.commitTransaction();}
        throw error;
      }};return query;
    }) as never);
    try{
      holder.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await model().updateOne(target,{$inc:{fence:1}},{session:holder}).exec();
      await service.withPreparedWork(proof,identity,async check=>{
        savedCheck=check;
        await expect(service.withPreparedWork(proof,identity,async()=>undefined)).rejects.toThrow('notification_fresh_work_preflight_required');
        await expect(inTransaction(session=>service.assertWorkInSession(session,proof))).rejects.toThrow('notification_fresh_work_preflight_required');
        await consumer.withTransaction(async()=>{attempts++;expect(await check(consumer)).toBe(true);});
        other.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
        await expect(check(other)).rejects.toThrow('notification_fresh_work_preflight_required');
        await expect(service.withPreparedWork({...proof},identity,async()=>undefined)).rejects.toThrow('notification_fresh_work_preflight_required');
      });
      expect(conflict).toBe(true);expect(attempts).toBeGreaterThan(1);
      await expect(inTransaction(session=>savedCheck!(session))).rejects.toThrow('notification_fresh_work_preflight_required');
      await expect(inTransaction(session=>service.assertWorkInSession(session,proof))).rejects.toThrow('notification_fresh_work_preflight_required');
    }finally{spy.mockRestore();if(holder.inTransaction())await holder.abortTransaction();if(consumer.inTransaction())await consumer.abortTransaction();
      if(other.inTransaction())await other.abortTransaction();await holder.endSession();await consumer.endSession();await other.endSession();}
  });

});
