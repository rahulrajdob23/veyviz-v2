import {configuredHandoffOwnerFixture} from './__fixtures__/configured-handoff-owner.fixture';
import {createConnection,type Connection} from 'mongoose';
import {createHash,randomUUID} from 'node:crypto';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../models/measurement-v2.model';
import {MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {MeasurementV2Service} from './measurement-v2.service';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {CONFIGURED_EVALUATION_CONTRACT,type ConfiguredEvaluationAuthorityPort} from './measurement-v2-configured-authority';

const uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo D1 commercial writer fence',()=>{
 let handoff:Awaited<ReturnType<typeof configuredHandoffOwnerFixture>>;
 let connection:Connection,writer:MeasurementV2Service,projector:MeasurementConfigProjectionService,holderExpiry:string;
 const oldEnv={...process.env},dbName=`d1_commercial_${randomUUID().replaceAll('-','')}`;
 const model=(name:string)=>connection.model<Record<string,any>>(name);
 const hash=(value:unknown)=>createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
 const plan=(tenantId:string,generation:number,state:'enabled'|'disabled',event=`event-${tenantId}-${generation}`)=>{
  const payload={version:1 as const,authorityEventId:event,expectedGeneration:generation-1,fence:{tenantId,planGeneration:generation,state,actorId:'fixture-admin',sourceOperationId:`operation-${generation}`,
   decision:{version:1 as const,tenantId,planId:'synthetic-unit-plan',planRevision:1,entitlementRevision:0,status:state==='enabled'?'eligible':'ineligible',reason:state==='enabled'?'plan_includes_ai':'plan_excludes_ai'}}};
  return {...payload,payloadHash:hash(payload)};
 };
 const stamp=(x:ReturnType<typeof plan>)=>({version:1 as const,planGeneration:x.fence.planGeneration,authorityEventId:x.authorityEventId,payloadHash:x.payloadHash});
 const work=(tenantId='tenant-a'):MeasurementWorkFence=>({tenantId,registryId:'resource-a',assignmentId:'queue',measurementBindingIds:['queue'],publisherId:'worker-a',installationRef:'fixture-install',sessionEpoch:1,sourceInstanceId:'fixture-source',expiresAt:holderExpiry,workGeneration:1,state:'active'});
 const bundle=(value:MeasurementWorkFence,commercialAuthority:ReturnType<typeof stamp>)=>{const payload={version:2 as const,authorityEventId:'bundle-'+value.tenantId,expectedGeneration:0,fence:value,commercialAuthority};return {...payload,payloadHash:hash(payload)};};
 const frame=(eventId:string,sequence:number)=>{const p=projectionFixture(),b=p.bindings[0],at=new Date().toISOString();return {schemaVersion:2,eventId,sourceInstanceId:'fixture-source',sequence,occurredAt:at,emittedAt:at,registryId:'resource-a',calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],observations:[{geometryId:b.geometryId,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,measurementKind:'queue_depth',objectClass:'person',queueDepth:sequence}]};};
 beforeAll(async()=>{
  const u=new URL(uri!);expect(['localhost','127.0.0.1','[::1]']).toContain(u.hostname);expect(dbName).toMatch(/^d1_commercial_[a-f0-9]{32}$/);
  connection=await createConnection(uri!,{dbName}).asPromise();const config=connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
  await connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();
  for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)await connection.model(name,schema).createIndexes();
  writer=new MeasurementV2Service(connection);projector=new MeasurementConfigProjectionService(config);await projector.onModuleInit();
  handoff=await configuredHandoffOwnerFixture(uri!,projector);
 });
 beforeEach(async()=>{
  holderExpiry=new Date(Date.now()+120000).toISOString();
  for(const collection of Object.values(connection.collections))await collection.deleteMany({});
  await handoff.reset();
  process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a,tenant-b';delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
  await projector.project('tenant-a',projectionFixture());
 });
 afterAll(async()=>{await handoff?.close();process.env=oldEnv;if(connection){await connection.dropDatabase();await connection.close();}});
 it('retains pre-cutover legacy compatibility and closes absent/deleted controls after the strict marker',async()=>{
  expect((await writer.submit('tenant-a','legacy',frame('legacy-before',1))).data.result).toBe('accepted');
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';expect((await writer.submit('tenant-a','legacy',frame('missing',2))).data.reason).toBe('source_handover_required');
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='malformed';expect((await writer.submit('tenant-a','legacy',frame('invalid-marker',3))).data.reason).toBe('source_handover_required');
  const a=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(a);await model('MeasurementWorkFence').deleteOne({tenantId:'tenant-a',kind:'tenant_control'});
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';expect((await writer.submit('tenant-a','legacy',frame('deleted',4))).data.reason).toBe('source_handover_required');
 });
 it('installs exact idempotent tenant epochs and rejects stale, forged and cross-tenant commercial stamps',async()=>{
  const a=plan('tenant-a',1,'enabled'),b=plan('tenant-b',1,'enabled');const ack=await writer.installMeasurementPlanControl(a);expect(await writer.installMeasurementPlanControl(a)).toEqual(ack);await writer.installMeasurementPlanControl(b);
  expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:'tenant_control_receipt',authorityEventId:a.authorityEventId})).toBe(1);
  await expect(writer.installMeasurementPlanControl({...a,payloadHash:'0'.repeat(64)})).rejects.toThrow(/hash/);
  await expect(writer.installMeasurementPlanControl(plan('tenant-a',3,'disabled'))).rejects.toThrow(/CAS/);
  await expect(writer.installMeasurementWork(bundle(work(),stamp(b)))).rejects.toThrow();
  const legacyPayload={authorityEventId:'legacy-after-control',expectedGeneration:0,fence:work()};
  await expect(writer.installMeasurementWork({...legacyPayload,payloadHash:hash(legacyPayload)})).rejects.toThrow(/required/);
  await writer.installMeasurementWork(bundle(work(),stamp(a)));
  expect((await writer.submit('tenant-a','worker-a',frame('valid',1),work())).data).toMatchObject({result:'accepted'});
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='malformed';
  expect((await writer.submit('tenant-a','worker-a',frame('invalid-enabled-marker',2),work())).data.reason).toBe('source_handover_required');
  expect((await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean())?.sequence).toBe(1);
  expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a',eventId:'invalid-enabled-marker'})).toBe(0);
  delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
  expect((await writer.submit('tenant-a','worker-a',frame('unstamped',2))).data.reason).toBe('source_handover_required');
 });
 it('admits scoped synthetic work without plan changes and refuses other senders, cameras, bindings and leases',async()=>{
  const base=plan('tenant-a',1,'enabled'),at=Date.now();
  const commissioning={tenantId:'tenant-a',grantId:'fixture-commissioning',issuerRef:'fixture-operator',clientId:'worker-a',mode:'synthetic' as const,
   issuedAt:new Date(at-1000).toISOString(),expiresAt:new Date(at+300000).toISOString(),expectedPlanId:'synthetic-unit-plan',expectedPlanRevision:1,expectedEntitlementRevision:0,
   scopes:[{registryId:'resource-a',measurementBindingIds:['queue']}]};
  const payload={...base,fence:{...base.fence,decision:{...base.fence.decision,status:'eligible' as const,reason:'commissioning_grant' as const,commissioning}}};
  const {payloadHash:_old,...content}=payload;const issued={...content,payloadHash:hash(content)};
  await writer.installMeasurementPlanControl(issued);
  for(const changed of [{...work(),publisherId:'other-worker'},{...work(),registryId:'other-camera'},
   {...work(),measurementBindingIds:['other-binding']},{...work(),expiresAt:new Date(at+300001).toISOString()}])
   await expect(writer.installMeasurementWork(bundle(changed,stamp(issued)))).rejects.toThrow();
  expect(await model('MeasurementWorkFence').countDocuments({kind:'binding'})).toBe(0);
  await writer.installMeasurementWork(bundle(work(),stamp(issued)));
  expect((await writer.submit('tenant-a','worker-a',frame('synthetic-valid',1),work())).data.result).toBe('accepted');
  const clock=jest.spyOn(Date,'now').mockReturnValue(at+300001);
  try{expect((await writer.submit('tenant-a','worker-a',frame('synthetic-expired',2),work())).data.result).toBe('rejected');}finally{clock.mockRestore();}
  expect(await model('MeasurementInbox').countDocuments({eventId:'synthetic-expired'})).toBe(0);
 });
 it('serializes first plan installation against pre-cutover legacy writes',async()=>{
  const a=plan('tenant-a',1,'enabled'),[legacy,ack]=await Promise.all([writer.submit('tenant-a','legacy',frame('first-race',1)),writer.installMeasurementPlanControl(a)]);
  expect(['accepted','rejected']).toContain(legacy.data.result);expect(ack.data.fence.planGeneration).toBe(1);
  const before=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean();
  expect((await writer.submit('tenant-a','legacy',frame('legacy-after-enable',2))).data.reason).toBe('source_handover_required');
  const after=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean();expect(after?.sequence).toBe(before?.sequence);
 });
 it('does not accept unknown stored controls or a changed stamp disguised as a renewal',async()=>{
  const a=plan('tenant-a',1,'enabled'),off=plan('tenant-a',2,'disabled'),again=plan('tenant-a',3,'enabled');const first=await writer.installMeasurementPlanControl(a);await writer.installMeasurementWork(bundle(work(),stamp(a)));
  await writer.installMeasurementPlanControl(off);expect(await writer.installMeasurementPlanControl(a)).toEqual(first);await writer.installMeasurementPlanControl(again);
  const renewalPayload={version:2 as const,authorityEventId:'bad-renewal',expectedGeneration:1,fence:{...work(),expiresAt:new Date(Date.now()+180000).toISOString()},commercialAuthority:stamp(again)};
  await expect(writer.installMeasurementWork({...renewalPayload,payloadHash:hash(renewalPayload)})).rejects.toThrow(/CAS/);
  await model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'tenant_control'},{$set:{state:'unknown'}});
  expect((await writer.submit('tenant-a','worker-a',frame('unknown-control',1),work())).data.reason).toBe('source_handover_required');
  await expect(writer.installMeasurementPlanControl(plan('tenant-a',4,'disabled'))).rejects.toThrow(/invalid/);
 });
 it('serializes withdrawal against frame and durable receipt transactions and denies every old frame after ACK',async()=>{
  const a=plan('tenant-a',1,'enabled'),off=plan('tenant-a',2,'disabled');await writer.installMeasurementPlanControl(a);await writer.installMeasurementWork(bundle(work(),stamp(a)));
  expect((await writer.submit('tenant-a','worker-a',frame('before',1),work())).data).toMatchObject({result:'accepted'});
  const [racing,ack]=await Promise.all([writer.submit('tenant-a','worker-a',frame('race',2),work()),writer.installMeasurementPlanControl(off)]);
  expect(['accepted','rejected']).toContain(racing.data.result);expect(ack.data.fence.state).toBe('disabled');const before=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean();
  expect((await writer.submit('tenant-a','worker-a',frame('after',3),work())).data.reason).toBe('source_handover_required');
  expect((await writer.submitDurable('tenant-a','worker-a',frame('durable-after',4),work())).disposition).toBe('retry');
  const after=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean();expect(after?.sequence).toBe(before?.sequence);
  expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a',eventId:{$in:['after','durable-after']}})).toBe(0);
 });
 async function setupConfigured(schedule?:unknown){
  const now=Date.now(),base=projectionFixture(),p=MeasurementConfigProjectionV2Schema.parse({...base,projectionSeq:2,
   rules:[{...base.rules[0],ruleId:'combined',ruleRevisionId:'combined-revision',measurementBindingIds:['crowd','queue'],
    condition:{operator:'any',predicates:[{predicate:'occupancy_count',comparison:'gte',value:10},{predicate:'queue_depth',comparison:'gte',value:5}]},
    evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000},...(schedule?{schedule}:{})}],
   geometryRevisionIdByRuleId:{combined:base.geometryRevisionIdByRuleId['queue-rule']}});
  await projector.project('tenant-a',p);const enabled=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(enabled);
  const issued=new Map<string,{fence:MeasurementWorkFence;projectionSeq:number;calibrationVersion:number}>();
  const port:ConfiguredEvaluationAuthorityPort={resolveCurrent:async request=>{const value=issued.get(request.context.authorityRef);return value?{contractVersion:CONFIGURED_EVALUATION_CONTRACT,capabilityVersion:1,authorityRef:request.context.authorityRef,...value,expiresAt:value.fence.expiresAt}:undefined;}};
  const configured=new MeasurementV2Service(connection,port);process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED='true';
  for(const id of ['crowd','queue']){
   const holder:MeasurementWorkFence={...work(),assignmentId:`assignment-${id}`,measurementBindingIds:[id],publisherId:`worker-${id}`,sourceInstanceId:`source-${id}`};
   const payload={version:2 as const,authorityEventId:`bundle-${id}`,expectedGeneration:0,fence:holder,commercialAuthority:stamp(enabled)};
   await configured.installMeasurementWork({...payload,payloadHash:hash(payload)});
   await model('MeasurementWorkFence').updateOne({kind:'binding',tenantId:'tenant-a',registryId:p.registryId,measurementBindingId:id},{$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:`fixture-${id}`}});
   issued.set(`fixture-${id}`,{fence:holder,projectionSeq:p.projectionSeq,calibrationVersion:p.calibrationVersion});
  }
  for(const [id,offset] of [['crowd',0],['queue',2000]] as const){
   const binding=p.bindings.find(row=>row.measurementBindingId===id)!,holder=issued.get(`fixture-${id}`)!.fence,at=new Date(now-3000+offset).toISOString();
   const input={schemaVersion:2,registryId:p.registryId,eventId:`configured-${id}`,sequence:1,sourceInstanceId:holder.sourceInstanceId,occurredAt:at,emittedAt:at,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,deliveryMode:'live',ruleTargets:[],
    observations:[{geometryId:binding.geometryId,measurementBindingId:id,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:binding.objectClass,...(id==='queue'?{measurementKind:'queue_depth',queueDepth:6}:{measurementKind:'occupancy',occupancy:12})}]};
   expect((await configured.submitConfigured('tenant-a',holder.publisherId,input,holder,{contractVersion:CONFIGURED_EVALUATION_CONTRACT,authorityRef:`fixture-${id}`})).data.result).toBe('accepted');
  }
  expect(await model('RuleEpisode').countDocuments({tenantId:'tenant-a',active:true})).toBe(1);
  await configured.installMeasurementPlanControl(plan('tenant-a',2,'disabled'));return {configured,now};
 }
 it('after disabled ACK sweep records only nonqualifying evidence loss, with no new open, observe or supported-true evidence',async()=>{
  const {configured,now}=await setupConfigured();const beforeOpen=await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.open'}),beforeObserve=await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.observe'}),beforeEvidence=await model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1','payload.kind':'evidence'});
  await configured.sweepEpisodes(now+8000);
  expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.open'})).toBe(beforeOpen);expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.observe'})).toBe(beforeObserve);
  expect(await model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1','payload.kind':'evidence'})).toBe(beforeEvidence);
  const head=await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'combined'}).lean();expect(head?.checkpoint.condition.result).toBe('unknown');expect(head?.checkpoint.predicates.every((row:any)=>row.result==='unknown')).toBe(true);
  const decision=await model('MeasurementRuleDecision').findOne({tenantId:'tenant-a',ruleId:'combined',qualifying:false}).sort({decisionSequence:-1}).lean();expect(decision?.originalEffects.state).toBe('no_effect');
  expect(await model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1','payload.kind':'evidence_lost'})).toBeGreaterThan(0);
 });
 it('after disabled ACK schedule-end still closes the existing episode and emits its close',async()=>{
  const captured=Math.floor(Date.now()/60000)*60000+15000,start=Math.floor((captured%86400000)/60000),end=(start+1)%1440;
  const clock=jest.spyOn(Date,'now').mockReturnValue(captured+3000);
  try{
   const {configured}=await setupConfigured({mode:'windows',timezone:'UTC',windows:[{days:['mon','tue','wed','thu','fri','sat','sun'],startMinuteOfDay:start,endMinuteOfDay:end}]});
   const boundary=Math.floor(captured/60000)*60000+60000;await configured.sweepEpisodes(boundary+1);
   expect(await model('RuleEpisode').countDocuments({tenantId:'tenant-a',active:true})).toBe(0);expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.close'})).toBe(1);
   expect(await model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1','payload.kind':'closed'})).toBe(1);
  }finally{clock.mockRestore();}
 });

});
