import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {MeasurementV2Service} from './measurement-v2.service';
import {MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MEASUREMENT_V2_DURABLE_MODELS} from '../models/measurement-v2.model';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {AnalyticsCoreController} from '../domains/analytics-core/analytics-core.controller';
import {MeasurementV2OutboxService} from './measurement-v2-outbox.service';
import {measurementPayloadHash} from './measurement-v2-episode';

const uri=process.env.ANALYTICS_V2_MONGO_URI;
async function collectHistory<T>(rows:AsyncIterable<T>){const result:T[]=[];for await(const row of rows)result.push(row);return result;}
(uri?describe:describe.skip)('REAL Mongo canonical frame acquisition and episodes',()=>{
  let connection:Connection,service:MeasurementV2Service,projection:MeasurementConfigProjectionService,base:number,scope:string;
  const oldEnv={...process.env};
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  const p=()=>{const value=projectionFixture();return {...value,registryId:scope,geometries:value.geometries.map(g=>({...g,registryId:scope})),bindings:value.bindings.map(b=>({...b,registryId:scope})),rules:value.rules.map(r=>({...r,registryId:scope}))};};
  const frame=(id:string,sequence:number,queue=12,crowd=20,offset=0,targets=['queue-rule','crowd-rule'])=>{
    const config=p();return {schemaVersion:2,eventId:id,sourceInstanceId:'source-a',sequence,occurredAt:new Date(base+offset).toISOString(),emittedAt:new Date(base+offset).toISOString(),registryId:scope,calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:config.rules.filter(r=>targets.includes(r.ruleId)).map(r=>({ruleId:r.ruleId,ruleRevisionId:r.ruleRevisionId,ruleHash:r.ruleHash})),observations:config.bindings.map(b=>({geometryId:b.geometryId,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,objectClass:'person',measurementKind:b.measurementKind,...(b.measurementKind==='queue_depth'?{queueDepth:queue}:{occupancy:crowd})}))};
  };
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName:`workflow_v2_ingest_${randomUUID().replaceAll('-','')}`}).asPromise();
    const configurationModel=connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema);
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)connection.model(name,schema);
    projection=new MeasurementConfigProjectionService(configurationModel);service=new MeasurementV2Service(connection);
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a,tenant-b';
    await projection.onModuleInit();await service.onModuleInit();service.onModuleDestroy();
  });
  beforeEach(async()=>{for(const m of Object.values(connection.models)) await m.deleteMany({});scope=`resource-${randomUUID()}`;base=Date.now()-30_000;await projection.project('tenant-a',p());});
  afterAll(async()=>{process.env=oldEnv;await connection?.close();});
  it('commits independent sibling values/flags and one episode per explicit rule; concurrent retry and changed payload differ',async()=>{
    const input=frame('concurrent-event',1);
    const results=await Promise.all([service.submit('tenant-a','publisher-a',input),service.submit('tenant-a','publisher-a',input)]);
    expect(results.map(x=>x.data.result).sort()).toEqual(['accepted','duplicate']);
    const rows=await model('MeasurementCurrentState').find({registryId:scope}).lean();
    expect(rows).toHaveLength(2);expect(rows.find(r=>r.measurementBindingId==='queue')?.observation.queueDepth).toBe(12);
    expect(rows.find(r=>r.measurementBindingId==='crowd')).not.toHaveProperty('observation');
    expect(await model('MeasurementHistory').countDocuments({registryId:scope,measurementBindingId:'crowd'})).toBe(1);
    expect(await model('MeasurementHistory').countDocuments({registryId:scope,measurementBindingId:'queue'})).toBe(0);
    expect(await model('RuleEpisode').countDocuments({registryId:scope,active:true})).toBe(2);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({registryId:scope,command:'alerts.rule-episode.open'})).toBe(2);
    expect((await service.submit('tenant-a','publisher-a',{...input,observations:frame('unused',2,13).observations})).data.result).toBe('conflict');
    expect(await model('MeasurementDeadLetter').countDocuments({eventId:'concurrent-event',reason:'conflict'})).toBe(1);
  });
  it('does not fan out sibling rules and measure-only acquisition creates no episode',async()=>{
    expect((await service.submit('tenant-a','publisher-a',frame(`one-${scope}`,1,12,20,0,['queue-rule']))).data.result).toBe('accepted');
    expect((await model('RuleEpisode').find({registryId:scope}).lean()).map(e=>e.ruleId)).toEqual(['queue-rule']);
    await service.submit('tenant-a','publisher-a',frame(`measure-${scope}`,2,12,20,5000,[]));
    expect(await model('RuleEpisode').countDocuments({registryId:scope})).toBe(1);
  });
  it('isolates same-rule cameras through clear, two active opens, restart/replay and configuration withdrawal',async()=>{
    const cameraA=scope,cameraB=`b-${scope}`;
    const config=p();
    const forCamera=(registryId:string)=>({...config,registryId,cameraId:`display-${registryId}`,
      geometries:config.geometries.map(g=>({...g,registryId,cameraId:`display-${registryId}`})),
      bindings:config.bindings.map(b=>({...b,registryId,cameraId:`display-${registryId}`})),
      rules:config.rules.map(r=>({...r,registryId,cameraId:`display-${registryId}`,episodePolicy:{...r.episodePolicy,cooldownSeconds:60}}))});
    await projection.project('tenant-a',{...forCamera(cameraA),projectionSeq:2});
    await projection.project('tenant-a',forCamera(cameraB));
    const make=(registryId:string,id:string,sequence:number,value:number,offset:number)=>({...frame(id,sequence,value,0,offset,['queue-rule']),registryId,projectionSeq:registryId===cameraA?2:1});
    const first=make(cameraA,`a-open-${scope}`,1,12,0);
    expect((await service.submit('tenant-a','publisher-a',first)).data.result).toBe('accepted');
    await service.submit('tenant-a','publisher-b',make(cameraB,`b-clear-${scope}`,1,0,1000));
    expect(await model('RuleEpisode').countDocuments({tenantId:'tenant-a',registryId:cameraA,active:true})).toBe(1);
    await service.submit('tenant-a','publisher-b',make(cameraB,`b-open-${scope}`,2,12,2000));
    const active=await model('RuleEpisode').find({tenantId:'tenant-a',ruleId:'queue-rule',active:true}).lean();
    expect(active).toHaveLength(2);expect(new Set(active.map(e=>e.episodeId)).size).toBe(2);
    expect((await new MeasurementV2Service(connection).submit('tenant-a','publisher-a',first)).data.result).toBe('duplicate');
    await service.submit('tenant-a','publisher-b',make(cameraB,`b-close-${scope}`,3,0,3000));
    expect((await model('RuleEpisode').findOne({registryId:cameraA}).lean())?.active).toBe(true);
    expect((await model('RuleEpisode').findOne({registryId:cameraB}).lean())?.active).toBe(false);
    await service.submit('tenant-a','publisher-a',make(cameraA,`a-observe-${scope}`,2,14,4000));
    expect((await model('AnalyticsBusinessOutbox').findOne({registryId:cameraA,command:'alerts.rule-episode.observe'}).lean())?.payload).toMatchObject({registryId:cameraA,sourceEventId:`a-observe-${scope}`});
    await projection.project('tenant-a',{...forCamera(cameraB),projectionSeq:2,rules:[],geometryRevisionIdByRuleId:{}});
    expect((await model('RuleEpisode').findOne({registryId:cameraA}).lean())?.active).toBe(true);
    const aIntents=await model('AnalyticsBusinessOutbox').find({registryId:cameraA}).lean();
    expect(aIntents.every(row=>row.payload.registryId===cameraA)).toBe(true);
    expect(aIntents.some(row=>row.command==='alerts.rule-episode.close')).toBe(false);
  });
  it('does not let one camera cooldown suppress the first incident on a sibling camera',async()=>{
    const cameraA=scope,cameraB=`cooldown-${scope}`,config=p();
    config.rules=config.rules.map(r=>({...r,episodePolicy:{...r.episodePolicy,cooldownSeconds:60}}));
    await projection.project('tenant-a',{...config,projectionSeq:2});
    await projection.project('tenant-a',{...config,registryId:cameraB,
      geometries:config.geometries.map(g=>({...g,registryId:cameraB})),bindings:config.bindings.map(b=>({...b,registryId:cameraB})),rules:config.rules.map(r=>({...r,registryId:cameraB}))});
    await service.submit('tenant-a','publisher-a',{...frame(`cool-open-${scope}`,1,12,0,0,['queue-rule']),projectionSeq:2});
    await service.submit('tenant-a','publisher-a',{...frame(`cool-close-${scope}`,2,0,0,1000,['queue-rule']),projectionSeq:2});
    await service.submit('tenant-a','publisher-b',{...frame(`cool-b-open-${scope}`,1,12,0,2000,['queue-rule']),registryId:cameraB});
    expect(await model('RuleEpisode').countDocuments({registryId:cameraA,active:false})).toBe(1);
    expect(await model('RuleEpisode').countDocuments({registryId:cameraB,active:true})).toBe(1);
  });
  it('updates repeated true in the same episode and clears only fresh false evidence; restart retry does not add effects',async()=>{
    const first=frame(`first-${scope}`,1,12,0,0,['queue-rule']);await service.submit('tenant-a','publisher-a',first);
    await service.submit('tenant-a','publisher-a',frame(`again-${scope}`,2,15,0,5000,['queue-rule']));
    const episode=await model('RuleEpisode').findOne({registryId:scope}).lean();
    expect(await model('RuleEpisode').countDocuments({registryId:scope})).toBe(1);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({registryId:scope,command:'alerts.rule-episode.observe'})).toBe(1);
    const restarted=new MeasurementV2Service(connection);
    expect((await restarted.submit('tenant-a','publisher-a',first)).data.result).toBe('duplicate');
    expect((await service.submit('tenant-a','publisher-a',{...frame(`late-${scope}`,1,0,0,-5000,['queue-rule']),deliveryMode:'replay'})).data.reason).toBe('stale_replay');
    expect((await model('RuleEpisode').findById(episode!._id).lean())?.active).toBe(true);
    await service.submit('tenant-a','publisher-a',frame(`clear-${scope}`,3,0,0,10000,['queue-rule']));
    expect((await model('RuleEpisode').findById(episode!._id).lean())?.closeReason).toBe('condition_cleared');
    expect(await model('AnalyticsBusinessOutbox').countDocuments({registryId:scope,command:'alerts.rule-episode.close'})).toBe(1);
  });
  it('persists loss through grace expiry without closing and resets clearing after a gap',async()=>{
    const config=p();config.bindings=config.bindings.map(b=>({...b,freshnessThresholdSeconds:5}));config.rules=config.rules.map(r=>({...r,episodePolicy:{clearDurationSeconds:10,cooldownSeconds:0,evidenceLossGraceSeconds:1}}));
    await projection.project('tenant-a',{...config,projectionSeq:2});
    base=Date.now()-4000;
    const make=(id:string,seq:number,value:number,offset=0)=>({...frame(id,seq,value,0,offset,['queue-rule']),projectionSeq:2});
    await service.submit('tenant-a','publisher-a',make(`loss-open-${scope}`,1,12));
    await service.sweepEpisodes(base+7000);
    let episode=await model('RuleEpisode').findOne({registryId:scope}).lean();expect(episode).toMatchObject({active:true,phase:'evidence_lost',evidenceLostAt:base+5000,evidenceLossDeadline:base+6000});
    await new MeasurementV2Service(connection).sweepEpisodes(base+80_000);
    expect((await model('RuleEpisode').findById(episode!._id).lean())?.active).toBe(true);
    await service.submit('tenant-a','publisher-a',make(`loss-clear-${scope}`,2,0,1000));
    episode=await model('RuleEpisode').findById(episode!._id).lean();expect(episode?.clearSince).toBe(base+1000);expect(episode?.active).toBe(true);
  });
  it('rejects correlation/unsupported predicates atomically and retains a dead letter',async()=>{
    const bad={...frame(`bad-${scope}`,1),projectionSeq:99};
    expect((await service.submit('tenant-a','publisher-a',bad)).data.reason).toBe('configuration_stale');
    expect(await model('MeasurementInbox').countDocuments({eventId:bad.eventId})).toBe(0);
    expect(await model('MeasurementCurrentState').countDocuments({registryId:scope})).toBe(0);
    expect(await model('MeasurementDeadLetter').countDocuments({eventId:bad.eventId})).toBe(1);
    const config=p();config.rules[0].condition={operator:'all',predicates:[{predicate:'individual_dwell',minimumDwellSeconds:30,minimumSubjects:1}]} as never;
    await projection.project('tenant-a',{...config,projectionSeq:2});
    expect((await service.submit('tenant-a','publisher-a',{...frame(`unsupported-${scope}`,1),projectionSeq:2})).data.reason).toBe('unsupported_evidence');
    expect(await model('MeasurementInbox').countDocuments({registryId:scope})).toBe(0);
  });
  it('pins authenticated publisher/source until explicit newer projection handover',async()=>{
    await service.submit('tenant-a','publisher-a',frame(`pin-${scope}`,1));
    const switched={...frame(`switch-${scope}`,0,0,0,5000),sourceInstanceId:'source-b'};
    expect((await service.submit('tenant-a','publisher-b',switched)).data.reason).toBe('source_handover_required');
    expect((await model('MeasurementCurrentState').findOne({registryId:scope,measurementBindingId:'queue'}).lean())?.publisherId).toBe('publisher-a');
    await projection.project('tenant-a',{...p(),projectionSeq:2});
    expect((await service.submit('tenant-a','publisher-b',{...switched,eventId:`handover-${scope}`,projectionSeq:2})).data.result).toBe('accepted');
    expect(await model('MeasurementCurrentState').findOne({registryId:scope,measurementBindingId:'queue'}).lean()).toMatchObject({publisherId:'publisher-b',sourceInstanceId:'source-b',sequence:0,discontinuous:true});
    expect((await service.submit('tenant-a','publisher-a',{...frame(`old-source-${scope}`,999,0,0,10000),projectionSeq:2})).data.reason).toBe('source_handover_required');
  });
  it('withdrawal atomically closes old episodes with immutable configuration evidence; old frame cannot reopen',async()=>{
    await service.submit('tenant-a','publisher-a',frame(`withdraw-open-${scope}`,1));
    const config={...p(),projectionSeq:2,projectedAt:new Date(base+5000).toISOString(),geometries:[],bindings:[],rules:[],geometryRevisionIdByRuleId:{},geometryRevisionIdByMeasurementBindingId:{}};
    expect((await projection.project('tenant-a',config)).data.status).toBe('accepted');
    const episodes=await model('RuleEpisode').find({registryId:scope}).lean();expect(episodes).toHaveLength(2);expect(episodes.every(e=>!e.active&&e.closeReason==='configuration_changed'&&e.ruleRevisionId.endsWith('-revision'))).toBe(true);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({registryId:scope,command:'alerts.rule-episode.close'})).toBe(2);
    expect((await service.submit('tenant-a','publisher-a',frame(`withdraw-late-${scope}`,2))).data.reason).toBe('configuration_stale');
    const cold=await model(MeasurementConfigProjectionEntity.name).findOne({registryId:scope}).lean();expect(cold?.projection.geometryRevisionIdByRuleId).toEqual({});
  });
  it('rolls back acquisition and configuration withdrawal when durable outbox persistence fails',async()=>{
    const outbox=model('AnalyticsBusinessOutbox'),original=outbox.create;
    outbox.create=jest.fn().mockRejectedValue(new Error('injected owner persistence failure'));
    const input=frame(`rollback-${scope}`,1,12,0,0,['queue-rule']);
    try{await expect(service.submit('tenant-a','publisher-a',input)).rejects.toThrow('injected owner persistence');}finally{outbox.create=original;}
    expect(await model('MeasurementInbox').countDocuments({eventId:input.eventId})).toBe(0);expect(await model('MeasurementCurrentState').countDocuments({registryId:scope})).toBe(0);expect(await model('RuleEpisode').countDocuments({registryId:scope})).toBe(0);
    expect((await service.submit('tenant-a','publisher-a',input)).data.result).toBe('accepted');
    outbox.create=jest.fn().mockRejectedValue(new Error('injected withdrawal persistence failure'));
    const withdrawal={...p(),projectionSeq:2,projectedAt:new Date(base+1000).toISOString(),geometries:[],bindings:[],rules:[],geometryRevisionIdByRuleId:{},geometryRevisionIdByMeasurementBindingId:{}};
    try{await expect(projection.project('tenant-a',withdrawal)).rejects.toThrow('injected withdrawal persistence');}finally{outbox.create=original;}
    expect((await projection.read('tenant-a',scope))?.projectionSeq).toBe(1);expect(await model('RuleEpisode').countDocuments({registryId:scope,active:true})).toBe(1);
    expect((await projection.project('tenant-a',withdrawal)).data.status).toBe('accepted');expect(await model('RuleEpisode').countDocuments({registryId:scope,active:true})).toBe(0);
  });
  it('retains cumulative counter control with both display flags off, rejects regression, and records epoch discontinuity',async()=>{
    const config=p();config.geometries=config.geometries.map(g=>({...g,geometryType:'line',points:g.points.slice(0,2)}));config.bindings=[{...config.bindings[0],measurementKind:'line_crossing',intent:'entry_line',currentAnalyticsEnabled:false,historyAnalyticsEnabled:false}];config.rules=[];config.geometryRevisionIdByMeasurementBindingId={queue:'geometry-rev1'} as never;config.geometryRevisionIdByRuleId={} as never;
    await projection.project('tenant-a',{...config,projectionSeq:2});
    const make=(id:string,seq:number,totalIn:number,epoch='epoch-a')=>({...frame(id,seq,0,0,(seq-1)*1000,[]),projectionSeq:2,observations:[{geometryId:'geometry-a',measurementBindingId:'queue',bindingRevisionId:'queue-revision',bindingHash:config.bindings[0].bindingHash,objectClass:'person',measurementKind:'line_crossing',counter:{counterEpoch:epoch,totalIn,totalOut:0}}]});
    expect((await service.submit('tenant-a','publisher-a',make(`counter-${scope}`,1,10))).data.result).toBe('accepted');
    const before=await model('MeasurementCurrentState').findOne({registryId:scope}).lean();expect(before?.counter.totalIn).toBe(10);expect(before).not.toHaveProperty('observation');expect(await model('MeasurementHistory').countDocuments({registryId:scope})).toBe(0);
    expect((await new MeasurementV2Service(connection).submit('tenant-a','publisher-a',make(`regress-${scope}`,2,9))).data.reason).toBe('counter_epoch_regressed');expect((await model('MeasurementCurrentState').findById(before!._id).lean())?.counter.totalIn).toBe(10);
    expect((await service.submit('tenant-a','publisher-a',make(`reset-${scope}`,3,0,'epoch-b'))).data.result).toBe('accepted');expect(await model('MeasurementCurrentState').findById(before!._id).lean()).toMatchObject({counter:{counterEpoch:'epoch-b',totalIn:0,totalOut:0},discontinuous:true});
  });
  it('uses authenticated controller and reports truthful default-off capabilities',async()=>{
    const controller=new AnalyticsCoreController({} as never,projection,service);
    const old=process.env.INTERNAL_SERVICE_TOKEN;process.env.INTERNAL_SERVICE_TOKEN='isolated-test-token';
    try{
      expect(()=>controller.readMeasurementCapabilities({tenantId:'tenant-a'})).toThrow();
      expect(controller.readMeasurementCapabilities({tenantId:'tenant-a',internalToken:'isolated-test-token'}).data.available).toBe(true);
      process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='off';
      expect(controller.readMeasurementCapabilities({tenantId:'tenant-a',internalToken:'isolated-test-token'}).data.available).toBe(false);
      expect((await controller.submitMeasurementFrame({tenantId:'tenant-a',publisherId:'publisher-a',body:frame(`off-${scope}`,1),internalToken:'isolated-test-token'})).data.reason).toBe('capability_disabled');
    }finally{process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;}
  });
  it('retains lost-ACK intent across restart, verifies exact receipt, and serializes open/observe/close',async()=>{
    await service.submit('tenant-a','publisher-a',frame(`outbox-open-${scope}`,1,12,0,0,['queue-rule']));
    await service.submit('tenant-a','publisher-a',frame(`outbox-observe-${scope}`,2,15,0,5000,['queue-rule']));
    await service.submit('tenant-a','publisher-a',frame(`outbox-close-${scope}`,3,0,0,10000,['queue-rule']));
    const sender=new MeasurementV2OutboxService(connection),calls:string[]=[];let now=Date.now();
    expect(await sender.drainOnce(async(command)=>{calls.push(command);throw new Error('owner committed; acknowledgement lost');},now)).toBe(false);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({registryId:scope,status:'delivered'})).toBe(0);
    const restarted=new MeasurementV2OutboxService(connection);
    const ack=(command:string,payload:any)=>({data:{status:'duplicate',tenantId:payload.tenantId,ruleId:payload.ruleId,episodeId:payload.episodeId,operation:command.split('.').at(-1),incidentId:'actual-owner-receipt-placeholder',...(payload.sourceEventId?{sourceEventId:payload.sourceEventId}:{})}});
    // The placeholder sender is only a receipt-validation fault seam, not owner delivery proof.
    now+=5000;
    await restarted.drainOnce(async(command,payload)=>({...ack(command,payload),data:{...ack(command,payload).data,tenantId:'wrong-tenant'}}),now);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({registryId:scope,status:'delivered'})).toBe(0);
    const delivered:string[]=[];
    for(let pass=0;pass<15;pass++)await restarted.drainOnce(async(command,payload)=>{delivered.push(command);return ack(command,payload);},now+=10_000);
    expect(delivered).toEqual(['alerts.rule-episode.open','alerts.rule-episode.observe','alerts.rule-episode.close']);
    const rows=await model('AnalyticsBusinessOutbox').find({registryId:scope}).sort({operationSequence:1}).lean();
    expect(rows.map(row=>row.operationSequence)).toEqual([1,2,3]);expect(rows.every(row=>row.status==='delivered')).toBe(true);
    sender.onModuleDestroy();restarted.onModuleDestroy();
  });
  it('delivers old persisted envelopes unchanged and does not order them behind another camera',async()=>{
    const payload={tenantId:'tenant-a',ruleId:'same-rule',episodeId:'legacy-child',sourceEventId:'legacy-observation',occurredAt:new Date(base).toISOString(),measuredEvidence:{occupancy:1}};
    const hash=measurementPayloadHash(payload);
    await model('AnalyticsBusinessOutbox').create([
      {tenantId:'tenant-a',registryId:scope,ruleId:payload.ruleId,episodeId:'legacy-predecessor',idempotencyKey:'other-camera-pending',command:'alerts.rule-episode.open',payload:{},payloadHash:measurementPayloadHash({}),operationSequence:1,status:'pending',nextAttemptAt:Date.now()+100_000},
      {tenantId:'tenant-a',registryId:`other-${scope}`,ruleId:payload.ruleId,episodeId:payload.episodeId,predecessorEpisodeId:'legacy-predecessor',idempotencyKey:'original-immutable-key',command:'alerts.rule-episode.observe',payload,payloadHash:hash,operationSequence:2,status:'pending',nextAttemptAt:0},
    ]);
    const sender=new MeasurementV2OutboxService(connection);
    const send=jest.fn(async(command:string,received:any)=>{
      expect(received).toEqual(payload);
      return {data:{status:'duplicate',tenantId:received.tenantId,ruleId:received.ruleId,episodeId:received.episodeId,operation:'observe',incidentId:'owner-fixture',sourceEventId:received.sourceEventId}};
    });
    expect(await sender.drainOnce(send,Date.now())).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await model('AnalyticsBusinessOutbox').findOne({idempotencyKey:'original-immutable-key'}).lean()).toMatchObject({payload,payloadHash:hash,status:'delivered'});
    sender.onModuleDestroy();
  });
  it('purges six actual active collections with tenant scoping and idempotence',async()=>{
    const otherScope=`other-${scope}`;const config=p();
    await projection.project('tenant-b',{...config,tenantId:'tenant-b',registryId:otherScope,geometries:config.geometries.map(g=>({...g,tenantId:'tenant-b',registryId:otherScope})),bindings:config.bindings.map(b=>({...b,tenantId:'tenant-b',registryId:otherScope})),rules:config.rules.map(r=>({...r,tenantId:'tenant-b',registryId:otherScope}))});
    await service.submit('tenant-a','publisher-a',frame(`purge-${scope}`,1));
    const other={...frame(`other-${scope}`,1),registryId:otherScope};await service.submit('tenant-b','publisher-b',other);
    await service.submit('tenant-b','publisher-b',{...other,eventId:`other-bad-${scope}`,projectionSeq:99});
    const counts=await service.purgeTenant('tenant-a');expect(counts.measurementInbox).toBeGreaterThan(0);expect(counts.ruleEpisodes).toBeGreaterThan(0);
    for(const {name} of MEASUREMENT_V2_DURABLE_MODELS){
      if(name==='MeasurementWorkFence') expect(await model(name).countDocuments({tenantId:'tenant-a',kind:'tenant_control',state:'purged'})).toBe(1);
      else expect(await model(name).countDocuments({tenantId:'tenant-a'})).toBe(0);
      // Legacy []/explicit targets cannot mint the negotiated configured-mode owner facts.
      if(name==='MeasurementRuleCheckpoint'||name==='MeasurementRuleDecision')expect(await model(name).countDocuments({tenantId:'tenant-b'})).toBe(0);
      else expect(await model(name).countDocuments({tenantId:'tenant-b'})).toBeGreaterThan(0);
    }
    expect(Object.values(await service.purgeTenant('tenant-a')).every(n=>n===0)).toBe(true);
    await expect(service.submit('tenant-a','publisher-a',frame(`late-${scope}`,2))).rejects.toThrow('measurement_tenant_purged');
    console.log(JSON.stringify({dbName:connection.name,proof:'real Mongo transactional inbox/state/history/episode/outbox, concurrency, retry, replay, source pin, configuration withdrawal and six-collection purge',status:'PASS'}));
  });
  it('cold-reads real persisted binding current/zero and retains historical revisions after class change, flags and withdrawal',async()=>{
    const config=p();
    config.projectionSeq=2;config.rules=[];config.geometryRevisionIdByRuleId={} as typeof config.geometryRevisionIdByRuleId;
    config.bindings=config.bindings.map(b=>({...b,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true}));
    expect((await projection.project('tenant-a',config)).data.status).toBe('accepted');
    const positive={...frame(`read-positive-${scope}`,1,7,4,0,[]),projectionSeq:2};
    const zero={...frame(`read-zero-${scope}`,2,0,0,6000,[]),projectionSeq:2};
    expect((await service.submit('tenant-a','publisher-a',positive)).data.result).toBe('accepted');
    expect((await service.submit('tenant-a','publisher-a',zero)).data.result).toBe('accepted');
    const retained=await model('MeasurementHistory').findOne({tenantId:'tenant-a',registryId:scope,eventId:positive.eventId,measurementBindingId:'crowd'}).lean();
    expect(retained).toMatchObject({siteId:config.siteId,calibrationVersion:config.calibrationVersion,projectionSeq:2,bindingRevisionId:'crowd-revision'});
    const cold=new MeasurementV2Service(connection);
    const current=await cold.readCurrentAnalytics('tenant-a',[scope]);
    expect(current.map(r=>[r.measurementBindingId,r.value])).toEqual([['queue',0],['crowd',0]]);
    expect(await model('RuleEpisode').countDocuments({registryId:scope})).toBe(0);
    const changed={...config,projectionSeq:3,bindings:config.bindings.map(b=>({...b,bindingRevisionId:`new-${b.bindingRevisionId}`,objectClass:'vehicle',currentAnalyticsEnabled:false,historyAnalyticsEnabled:false}))};
    expect((await projection.project('tenant-a',changed)).data.status).toBe('accepted');
    expect((await cold.readCurrentAnalytics('tenant-a',[scope])).every(r=>r.value===null)).toBe(true);
    const historical=await collectHistory(cold.readAnalyticsHistory('tenant-a',[scope],base-1,Date.now(),'crowd'));
    expect(historical.map(r=>r.value)).toEqual([4,0]);
    expect(historical.every(r=>r.objectClass==='person'&&r.bindingRevisionId==='crowd-revision')).toBe(true);
    const withdrawn={...changed,projectionSeq:4,bindings:[],geometryRevisionIdByMeasurementBindingId:{}};
    expect((await projection.project('tenant-a',withdrawn)).data.status).toBe('accepted');
    expect((await cold.readCurrentAnalytics('tenant-a',[scope])).every(r=>r.value===null&&!r.enabled)).toBe(true);
    process.env.MEASUREMENT_V2_INGEST_ENABLED='false';
    try{
      expect((await collectHistory(cold.readAnalyticsHistory('tenant-a',[scope],base-1,Date.now(),'crowd'))).map(r=>r.value)).toEqual([4,0]);
      expect(await collectHistory(cold.readAnalyticsHistory('tenant-b',[scope],base-1,Date.now(),'crowd'))).toEqual([]);
      expect(await collectHistory(cold.readAnalyticsHistory('tenant-a',[`foreign-${scope}`],base-1,Date.now(),'crowd'))).toEqual([]);
    }finally{process.env.MEASUREMENT_V2_INGEST_ENABLED='true';}
  });
});
