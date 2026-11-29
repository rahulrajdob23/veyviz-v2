import {createConnection,type Connection} from 'mongoose';
import {ok as assertPresent} from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema} from '../models/measurement-v2.model';
import {MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {MeasurementV2Service} from './measurement-v2.service';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {markMeasurementTenantPurged} from './measurement-tenant-fence';

const uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo D1 native commercial writer fence',()=>{
 let connection:Connection,writer:MeasurementV2Service,projector:MeasurementConfigProjectionService,holderExpiry:string;
 const oldEnv={...process.env},dbName=`d1_commercial_${randomUUID().replaceAll('-','')}`;
 const model=(name:string)=>connection.model<Record<string,any>>(name);
 const hash=(value:unknown)=>createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
 const plan=(tenantId:string,generation:number,state:'enabled'|'disabled',event=`event-${tenantId}-${generation}`)=>{
  const payload={version:1 as const,authorityEventId:event,expectedGeneration:generation-1,fence:{tenantId,planGeneration:generation,state,actorId:'fixture-admin',sourceOperationId:`operation-${generation}`,
   decision:{version:1 as const,tenantId,planId:'synthetic-unit-plan',planRevision:1,entitlementRevision:1,status:state==='enabled'?'eligible':'ineligible',reason:state==='enabled'?'plan_includes_ai':'plan_excludes_ai'}}};
  return {...payload,payloadHash:hash(payload)};
 };
 const stamp=(x:ReturnType<typeof plan>)=>({version:1 as const,planGeneration:x.fence.planGeneration,authorityEventId:x.authorityEventId,payloadHash:x.payloadHash});
 const work=(tenantId='tenant-a'):MeasurementWorkFence=>({tenantId,registryId:'resource-a',assignmentId:'queue',measurementBindingIds:['queue'],publisherId:'worker-a',installationRef:'fixture-install',sessionEpoch:1,sourceInstanceId:'fixture-source',expiresAt:holderExpiry,workGeneration:1,state:'active'});
 const bundle=(value:MeasurementWorkFence,commercialAuthority:ReturnType<typeof stamp>)=>{const payload={version:2 as const,authorityEventId:'bundle-'+value.tenantId,expectedGeneration:0,fence:value,commercialAuthority};return {...payload,payloadHash:hash(payload)};};
 const frame=(eventId:string,sequence:number)=>{const p=projectionFixture(),b=p.bindings[0],at=new Date().toISOString();return {schemaVersion:2,eventId,sourceInstanceId:'fixture-source',sequence,occurredAt:at,emittedAt:at,registryId:'resource-a',calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],observations:[{geometryId:b.geometryId,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,measurementKind:'queue_depth',objectClass:'person',queueDepth:sequence}]};};
 beforeAll(async()=>{
  const u=new URL(uri!);expect(['localhost','127.0.0.1','[::1]']).toContain(u.hostname);expect(dbName).toMatch(/^d1_commercial_[a-f0-9]{32}$/);
  connection=await createConnection(uri!,{dbName}).asPromise();const config=connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
  for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)await connection.model(name,schema).createIndexes();
  writer=new MeasurementV2Service(connection);projector=new MeasurementConfigProjectionService(config);await projector.onModuleInit();
 });
 beforeEach(async()=>{
  holderExpiry=new Date(Date.now()+120000).toISOString();
  for(const collection of Object.values(connection.collections))await collection.deleteMany({});
  process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a,tenant-b';delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
  await projector.project('tenant-a',projectionFixture());
 });
 afterAll(async()=>{process.env=oldEnv;if(connection){await connection.dropDatabase();await connection.close();}});
 it('retains pre-cutover legacy compatibility and closes absent/deleted controls after the strict marker',async()=>{
  expect((await writer.submit('tenant-a','legacy',frame('legacy-before',1))).data.result).toBe('accepted');
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';expect((await writer.submit('tenant-a','legacy',frame('missing',2))).data.reason).toBe('source_handover_required');
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='malformed';expect((await writer.submit('tenant-a','legacy',frame('invalid-marker',3))).data.reason).toBe('source_handover_required');
  const a=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(a);await model('MeasurementWorkFence').deleteOne({tenantId:'tenant-a',kind:'tenant_control'});
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';expect((await writer.submit('tenant-a','legacy',frame('deleted',4))).data.reason).toBe('source_handover_required');
  await expect(writer.installMeasurementPlanControl(a)).rejects.toThrow('MEASUREMENT_PLAN_CURRENT_PROJECTION_UNAVAILABLE');
  expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:'tenant_control_receipt',authorityEventId:a.authorityEventId})).toBe(1);
  expect((await model('MeasurementWorkFence').findOne({tenantId:'tenant-a',kind:'tenant_control'}).lean())?.planGeneration).toBe(0);
 });
 it('requires every current binding on exact receipt replay and preserves later renewal without restoring an old head',async()=>{
  const a=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(a);
  const fence={...work(),measurementBindingIds:['crowd','queue']},first=bundle(fence,stamp(a));
  const originalAck=await writer.installMeasurementWork(first);expect(await writer.installMeasurementWork(first)).toEqual(originalAck);
  const renewedPayload={version:2 as const,authorityEventId:'bundle-renewed',expectedGeneration:1,
    fence:{...fence,expiresAt:new Date(Date.parse(fence.expiresAt)+60000).toISOString()},commercialAuthority:stamp(a)};
  const renewed={...renewedPayload,payloadHash:hash(renewedPayload)};
  const renewedAck=await writer.installMeasurementWork(renewed);
  expect(await writer.installMeasurementWork(first)).toEqual(originalAck);
  expect((await model('MeasurementWorkFence').findOne({tenantId:'tenant-a',kind:'binding',measurementBindingId:'crowd'}).lean())?.authorityEventId).toBe(renewed.authorityEventId);
  const laterPayload={...renewedPayload,authorityEventId:'individually-valid-but-partial-renewal',
    fence:{...renewedPayload.fence,expiresAt:new Date(Date.parse(renewedPayload.fence.expiresAt)+60000).toISOString()}};
  await model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',measurementBindingId:'queue'},
    {$set:{...laterPayload.fence,authorityEventId:laterPayload.authorityEventId,payloadHash:hash(laterPayload)}});
  await expect(writer.installMeasurementWork(first)).rejects.toThrow('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
  await model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',measurementBindingId:'queue'},
    {$set:{...renewed.fence,authorityEventId:renewed.authorityEventId,payloadHash:renewed.payloadHash}});
  await model('MeasurementWorkFence').deleteOne({tenantId:'tenant-a',kind:'binding',measurementBindingId:'queue'});
  await expect(writer.installMeasurementWork(first)).rejects.toThrow('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
  await expect(writer.installMeasurementWork(renewed)).rejects.toThrow('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
  expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:'binding',measurementBindingId:'queue'})).toBe(0);
  expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:'install_receipt'})).toBe(2);
  expect(renewedAck.data.authorityEventId).toBe(renewed.authorityEventId);
 });
 it('never reconstructs plan or work authority from a retained receipt after permanent tenant purge',async()=>{
  const a=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(a);const install=bundle(work(),stamp(a));await writer.installMeasurementWork(install);
  await markMeasurementTenantPurged(connection,'tenant-a');
  await model('MeasurementWorkFence').deleteMany({tenantId:'tenant-a',kind:'binding'});
  expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:{$in:['install_receipt','tenant_control_receipt']}})).toBe(2);
  await expect(writer.installMeasurementPlanControl(a)).rejects.toThrow('measurement_tenant_purged');
  await expect(writer.installMeasurementWork(install)).rejects.toThrow('measurement_tenant_purged');
  await writer.purgeTenant('tenant-a');
  expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a'})).toBe(1);
  expect(await model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:'binding'})).toBe(0);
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
 it('retains the current committed source identity atomically and never refreshes it on duplicate or stale input',async()=>{
  const a=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(a);await writer.installMeasurementWork(bundle(work(),stamp(a)));
  const first=frame('source-first',1);first.observations[0].queueDepth=0;expect((await writer.submitAssigned('tenant-a','worker-a',first,work())).data.receipt.result).toBe('accepted');
  const current=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean();
  const inbox=await model('MeasurementInbox').findOne({tenantId:'tenant-a',eventId:'source-first'}).lean();
  assertPresent(current,'Expected persisted current measurement');
  assertPresent(inbox,'Expected the first accepted inbox receipt');
  expect(current).toMatchObject({sourceEventId:'source-first',sourcePayloadHash:inbox.payloadHash,assignmentId:'queue',workGeneration:1,observation:{queueDepth:0}});
  expect(inbox.bindingOutcomes).toContainEqual(expect.objectContaining({measurementBindingId:'queue',status:'current_applied',workGeneration:1}));
  const snapshot={data:{tenantId:'tenant-a',registryId:'resource-a',measurementBindingIds:['crowd','queue'],calibrationVersion:1,projectionSeq:1,complete:true,hasRetainedMembership:true,legacyEligible:false,assignments:[{assignmentId:null,measurementBindingIds:['crowd'],status:'missing',pendingWriterAck:false},{assignmentId:'queue',measurementBindingIds:['queue'],status:'active',pendingWriterAck:false,workGeneration:1,effectiveAuthorityEventId:'bundle-tenant-a',authority:{fence:work(),authorityEventId:'bundle-tenant-a',projectionSeq:1,calibrationVersion:1}}]}};
  const request={version:1,snapshot,projection:projectionFixture()};
  expect((await writer.readCurrentOutput(request))?.data.bindings).toEqual([{measurementBindingId:'crowd',status:'unavailable'},{measurementBindingId:'queue',status:'observed',observedAt:inbox.acceptedAt.toISOString()}]);
  expect((await new MeasurementV2Service(connection).readCurrentOutput(request))?.data.bindings[1].status).toBe('observed');
  const beforeReads=await Promise.all([model('MeasurementCurrentState').countDocuments(),model('MeasurementInbox').countDocuments(),model('MeasurementWorkFence').countDocuments()]);
  const fenceBefore=await model('MeasurementWorkFence').findOne({tenantId:'tenant-a',kind:'binding',measurementBindingId:'queue'}).lean();
  assertPresent(fenceBefore,'Expected the current measurement work fence');
  await model('MeasurementInbox').updateOne({_id:inbox._id},{$set:{'outcome.result':'rejected'}});
  expect((await writer.readCurrentOutput(request))?.data.bindings[1].status).toBe('unavailable');
  await model('MeasurementInbox').updateOne({_id:inbox._id},{$set:{'outcome.result':'accepted'}});
  await model('MeasurementInbox').updateOne({_id:inbox._id},{$push:{bindingOutcomes:{measurementBindingId:'queue',status:'not_applied',workGeneration:1}}});
  expect((await writer.readCurrentOutput(request))?.data.bindings[1].status).toBe('unavailable');
  await model('MeasurementInbox').updateOne({_id:inbox._id},{$pull:{bindingOutcomes:{measurementBindingId:'queue',status:'not_applied'}}});
  await expect(writer.readCurrentOutput({version:1,snapshot:{data:{...snapshot.data,projectionSeq:2}},projection:projectionFixture()})).rejects.toThrow();
  await expect(writer.readCurrentOutput({...request,projection:{...projectionFixture(),projectedAt:'2026-10-03T00:00:00.000Z'}})).rejects.toThrow('measurement_current_output_unavailable');
  const originalProjection=projectionFixture();
  await expect(writer.readCurrentOutput({...request,projection:{...originalProjection,bindings:originalProjection.bindings.map(binding=>({...binding,bindingHash:`sha256:${'b'.repeat(64)}`}))}})).rejects.toThrow('measurement_current_output_unavailable');
  expect(await Promise.all([model('MeasurementCurrentState').countDocuments(),model('MeasurementInbox').countDocuments(),model('MeasurementWorkFence').countDocuments()])).toEqual(beforeReads);
  expect(await model('MeasurementWorkFence').findOne({_id:fenceBefore._id}).lean()).toEqual(fenceBefore);
  const tenantFence=await model('MeasurementWorkFence').findOne({tenantId:'tenant-a',kind:'tenant_control'}).lean();
  assertPresent(tenantFence,'Expected the active tenant control');
  await model('MeasurementWorkFence').deleteOne({_id:tenantFence._id});
  await expect(writer.readCurrentOutput(request)).rejects.toThrow('measurement_current_output_unavailable');
  await model('MeasurementWorkFence').create(tenantFence);

  await model('MeasurementWorkFence').updateOne({kind:'binding',tenantId:'tenant-a',measurementBindingId:'queue'},{$set:{state:'revoked'}});
  expect((await writer.readCurrentOutput(request))?.data.bindings).toEqual([{measurementBindingId:'crowd',status:'unavailable'},{measurementBindingId:'queue',status:'unavailable'}]);
  await model('MeasurementWorkFence').updateOne({kind:'binding',tenantId:'tenant-a',measurementBindingId:'queue'},{$set:{state:'active'}});
  await model('MeasurementCurrentState').updateOne({_id:current._id},{$unset:{sourceEventId:1,sourcePayloadHash:1}});
  expect((await writer.readCurrentOutput(request))?.data.bindings).toEqual([{measurementBindingId:'crowd',status:'unavailable'},{measurementBindingId:'queue',status:'unavailable'}]);
  await model('MeasurementCurrentState').updateOne({_id:current._id},{$set:{sourceEventId:'source-first',sourcePayloadHash:inbox.payloadHash}});

  expect((await writer.submitAssigned('tenant-a','worker-a',first,work())).data.receipt.result).toBe('duplicate');
  await writer.submitAssigned('tenant-a','worker-a',frame('stale-second',1),work());
  expect(await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean()).toMatchObject({sourceEventId:'source-first',sourcePayloadHash:inbox.payloadHash});
  expect((await writer.submitAssigned('tenant-a','worker-a',frame('source-next',2),work())).data.receipt.result).toBe('accepted');
  const later=await model('MeasurementInbox').findOne({tenantId:'tenant-a',eventId:'source-next'}).lean();
  assertPresent(later,'Expected the later accepted inbox receipt');
  expect(await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean()).toMatchObject({sourceEventId:'source-next',sourcePayloadHash:later.payloadHash});
  const queue = async (historical: boolean) => (await (historical
    ? writer.readLastRecordedAnalytics('tenant-a',['resource-a'])
    : writer.readCurrentAnalytics('tenant-a',['resource-a']))).find(row=>row.measurementBindingId==='queue');
  expect(await queue(true)).toMatchObject({ value: frame('unused',2).observations[0].queueDepth, quality:'good' });
  const revoked={authorityEventId:'output-revoked',expectedGeneration:1,fence:{...work(),state:'revoked' as const,workGeneration:2}};
  await writer.installMeasurementWork({...revoked,payloadHash:hash(revoked)});
  expect((await writer.readCurrentOutput(request))?.data.bindings[1].status).toBe('unavailable');
  expect(await queue(false)).toMatchObject({ value: null });
  expect(await queue(true)).toMatchObject({ value: frame('unused',2).observations[0].queueDepth, quality:'stale' });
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

 it('serializes old commit against takeover, leaves sibling work active and isolates the same camera alias across tenants',async()=>{
  const enabled=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(enabled);const a=work();await writer.installMeasurementWork(bundle(a,stamp(enabled)));
  expect((await writer.submit('tenant-a',a.publisherId,frame('a-first',1),a)).data.result).toBe('accepted');
  const other:MeasurementWorkFence={...a,assignmentId:'crowd',measurementBindingIds:['crowd'],publisherId:'worker-c',sourceInstanceId:'fixture-c'};
  const cPayload={version:2 as const,authorityEventId:'bundle-crowd',expectedGeneration:0,fence:other,commercialAuthority:stamp(enabled)};await writer.installMeasurementWork({...cPayload,payloadHash:hash(cPayload)});
  const next:MeasurementWorkFence={...a,workGeneration:2,publisherId:'worker-b',sourceInstanceId:'fixture-b'};
  const nextPayload={version:2 as const,authorityEventId:'bundle-takeover',expectedGeneration:1,fence:next,commercialAuthority:stamp(enabled)};
  const [racing,ack]=await Promise.all([writer.submit('tenant-a',a.publisherId,frame('a-racing',2),a),writer.installMeasurementWork({...nextPayload,payloadHash:hash(nextPayload)})]);
  expect(['accepted','rejected']).toContain(racing.data.result);expect(ack.data.fence.workGeneration).toBe(2);
  expect((await writer.submit('tenant-a',a.publisherId,frame('a-late',3),a)).data.reason).toBe('source_handover_required');
  expect((await writer.submit('tenant-a',next.publisherId,{...frame('b-first',1),sourceInstanceId:next.sourceInstanceId},next)).data.result).toBe('accepted');
  const crowd=projectionFixture().bindings[1],at=new Date().toISOString(),crowdFrame={...frame('crowd-after',1),sourceInstanceId:other.sourceInstanceId,occurredAt:at,emittedAt:at,observations:[{geometryId:crowd.geometryId,measurementBindingId:crowd.measurementBindingId,bindingRevisionId:crowd.bindingRevisionId,bindingHash:crowd.bindingHash,measurementKind:'occupancy',objectClass:'person',occupancy:6}]};
  expect((await writer.submit('tenant-a',other.publisherId,crowdFrame,other)).data.result).toBe('accepted');
  const p2=JSON.parse(JSON.stringify(projectionFixture()).replaceAll('"tenant-a"','"tenant-b"'));await projector.project('tenant-b',p2);
  const enabledB=plan('tenant-b',1,'enabled');await writer.installMeasurementPlanControl(enabledB);const b=work('tenant-b');await writer.installMeasurementWork(bundle(b,stamp(enabledB)));
  expect((await writer.submit('tenant-b',b.publisherId,frame('tenant-b-first',1),b)).data.result).toBe('accepted');
  expect((await writer.submit('tenant-a',b.publisherId,frame('wrong-tenant',4),b)).data.reason).toBe('source_handover_required');
  expect(await model('MeasurementInbox').countDocuments({eventId:'a-late'})).toBe(0);
 });
 it('reports actual current, history-only and not-applied writes and replays stored binding outcomes',async()=>{
  const enabled=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(enabled);const a=work();await writer.installMeasurementWork(bundle(a,stamp(enabled)));
  const first=frame('outcome-current',1),applied=await writer.submitAssigned('tenant-a',a.publisherId,first,a);expect(applied.data.bindings).toMatchObject([{measurementBindingId:'queue',status:'current_applied'}]);
  expect(applied.data.scope).toEqual({tenantId:'tenant-a',registryId:'resource-a',assignmentId:'queue',workGeneration:1,publisherId:'worker-a'});
  await expect(writer.submitAssigned('tenant-b',a.publisherId,first,a)).rejects.toThrow('authority unavailable');
  await expect(writer.submitAssigned('tenant-a','other-worker',first,a)).rejects.toThrow('authority unavailable');
  await expect(writer.submitAssigned('tenant-a',a.publisherId,{...first,registryId:'other-camera'},a)).rejects.toThrow('authority unavailable');
  const duplicate=await writer.submitAssigned('tenant-a',a.publisherId,first,a);expect(duplicate.data.receipt.result).toBe('duplicate');expect(duplicate.data.scope).toEqual(applied.data.scope);expect(duplicate.data.bindings).toEqual(applied.data.bindings);
  const stale=await writer.submitAssigned('tenant-a',a.publisherId,frame('outcome-stale',1),a);expect(stale.data.bindings).toMatchObject([{measurementBindingId:'queue',status:'not_applied'}]);
  const c:MeasurementWorkFence={...a,assignmentId:'crowd',measurementBindingIds:['crowd'],publisherId:'worker-c',sourceInstanceId:'fixture-c'};
  const payload={version:2 as const,authorityEventId:'outcome-crowd',expectedGeneration:0,fence:c,commercialAuthority:stamp(enabled)};await writer.installMeasurementWork({...payload,payloadHash:hash(payload)});
  const b=projectionFixture().bindings[1],at=new Date().toISOString(),input={...frame('outcome-history',1),sourceInstanceId:c.sourceInstanceId,occurredAt:at,emittedAt:at,observations:[{geometryId:b.geometryId,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,measurementKind:'occupancy',objectClass:'person',occupancy:6}]};
  const history=await writer.submitAssigned('tenant-a',c.publisherId,input,c);expect(history.data.bindings).toMatchObject([{measurementBindingId:'crowd',status:'history_only'}]);
  expect(await model('MeasurementHistory').countDocuments({tenantId:'tenant-a',eventId:'outcome-history'})).toBe(1);
 });
 it('returns owner-derived scope even for a rejected receipt and refuses an invalid fence',async()=>{
  const a=work(),previous=process.env.MEASUREMENT_V2_INGEST_ENABLED;process.env.MEASUREMENT_V2_INGEST_ENABLED='false';
  try{const result=await writer.submitAssigned('tenant-a',a.publisherId,frame('scope-rejected',1),a);
   expect(result.data.scope).toEqual({tenantId:'tenant-a',registryId:'resource-a',assignmentId:'queue',workGeneration:1,publisherId:'worker-a'});
   expect(result.data.receipt.result).toBe('rejected');expect(result.data.bindings).toEqual([]);
   await expect(writer.submitAssigned('tenant-a',a.publisherId,frame('scope-invalid',1),{...a,workGeneration:0})).rejects.toThrow('authority unavailable');
  }finally{if(previous===undefined)delete process.env.MEASUREMENT_V2_INGEST_ENABLED;else process.env.MEASUREMENT_V2_INGEST_ENABLED=previous;}
 });
 it('does not manufacture assigned outcomes for a legacy receipt without binding evidence',async()=>{
  const enabled=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(enabled);const a=work();await writer.installMeasurementWork(bundle(a,stamp(enabled)));const input=frame('legacy-outcomes-missing',1);
  expect((await writer.submitAssigned('tenant-a',a.publisherId,input,a)).data.bindings).toHaveLength(1);
  await model('MeasurementInbox').updateOne({tenantId:'tenant-a',eventId:'legacy-outcomes-missing'},{$unset:{bindingOutcomes:1}});
  await expect(writer.submitAssigned('tenant-a',a.publisherId,input,a)).rejects.toThrow('Committed binding outcomes are unavailable');
 });
 it('commits the canonical assigned frame transaction with snapshot and majority guarantees',async()=>{
  const enabled=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(enabled);const a=work();await writer.installMeasurementWork(bundle(a,stamp(enabled)));
  const seen:unknown[]=[],start=connection.startSession.bind(connection),spy=jest.spyOn(connection,'startSession').mockImplementation(async()=>{
   const session=await start(),transact=session.withTransaction.bind(session);session.withTransaction=((callback:any,options:any)=>{seen.push(options);return transact(callback,options);}) as typeof session.withTransaction;return session;
  });
  try{expect((await writer.submitAssigned('tenant-a',a.publisherId,frame('majority-assigned',1),a)).data.receipt.result).toBe('accepted');expect(seen).toContainEqual({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{spy.mockRestore();}
 });
 it('does not return a retained duplicate when the current fence read fails',async()=>{
  const enabled=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(enabled);const a=work();await writer.installMeasurementWork(bundle(a,stamp(enabled)));const input=frame('fence-fault-existing',1);
  expect((await writer.submit('tenant-a',a.publisherId,input,a)).data.result).toBe('accepted');
  const fault=jest.spyOn(model('MeasurementWorkFence'),'findOne').mockImplementation(()=>{throw new Error('synthetic fence read fault');});
  try{await expect(writer.submit('tenant-a',a.publisherId,input,a)).rejects.toThrow('synthetic fence read fault');expect((await writer.submitDurable('tenant-a',a.publisherId,input,a)).disposition).toBe('retry');}finally{fault.mockRestore();}
 });
 it('refuses a lower or conflicting stored binding generation without advancing state',async()=>{
  const enabled=plan('tenant-a',1,'enabled');await writer.installMeasurementPlanControl(enabled);await writer.installMeasurementWork(bundle(work(),stamp(enabled)));
  expect((await writer.submit('tenant-a','worker-a',frame('first-generation',1),work())).data.result).toBe('accepted');
  await model('MeasurementCurrentState').updateOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'},{$set:{workGeneration:2}});
  const before=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean();
  const result=await writer.submit('tenant-a','worker-a',frame('regressed-generation',2),work());expect(result.data.reason).toBe('source_handover_required');
  const after=await model('MeasurementCurrentState').findOne({tenantId:'tenant-a',registryId:'resource-a',measurementBindingId:'queue'}).lean();expect(after?.sequence).toBe(before?.sequence);
  expect(await model('MeasurementInbox').countDocuments({tenantId:'tenant-a',eventId:'regressed-generation'})).toBe(0);
 });
 async function seedNativeEpisode(schedule?:unknown){
  const now=Date.now(),projection=projectionFixture(),rule={...projection.rules[0],...(schedule?{schedule}:{})};
  await writer.installMeasurementPlanControl(plan('tenant-a',1,'enabled'));await writer.installMeasurementPlanControl(plan('tenant-a',2,'disabled'));
  await model('RuleEpisode').create({tenantId:'tenant-a',registryId:projection.registryId,ruleId:rule.ruleId,ruleRevisionId:rule.ruleRevisionId,ruleHash:rule.ruleHash,
   episodeId:'native-fixture-episode',active:true,phase:'open',openedAt:schedule?now-3000:now-120000,lastEvidenceAt:schedule?now-3000:now-120000,projectionSeq:projection.projectionSeq,ruleSnapshot:rule,outboxSequence:0});
  return now;
 }
 it('after disabled ACK native sweep may mark evidence lost but emits no new open, observe or supported-true evidence',async()=>{
  const now=await seedNativeEpisode();const before=await model('AnalyticsBusinessOutbox').countDocuments({tenantId:'tenant-a'});await writer.sweepEpisodes(now);
  const episode=await model('RuleEpisode').findOne({tenantId:'tenant-a',episodeId:'native-fixture-episode'}).lean();expect(episode?.phase).toBe('evidence_lost');
  expect(await model('AnalyticsBusinessOutbox').countDocuments({tenantId:'tenant-a'})).toBe(before);
  expect(await model('AnalyticsBusinessOutbox').countDocuments({tenantId:'tenant-a',command:{$in:['alerts.rule-episode.open','alerts.rule-episode.observe']}})).toBe(0);
  expect(await model('AnalyticsBusinessOutbox').countDocuments({tenantId:'tenant-a',protocol:'rule_milestone_v1','payload.kind':'evidence'})).toBe(0);
 });
 it('after disabled ACK native sweep still closes an existing scheduled episode',async()=>{
  const captured=Math.floor(Date.now()/60000)*60000+15000,start=Math.floor((captured%86400000)/60000),end=(start+1)%1440;
  const clock=jest.spyOn(Date,'now').mockReturnValue(captured+3000);
  try{await seedNativeEpisode({mode:'windows',timezone:'UTC',windows:[{days:['mon','tue','wed','thu','fri','sat','sun'],startMinuteOfDay:start,endMinuteOfDay:end}]});
   const boundary=Math.floor(captured/60000)*60000+60000;await writer.sweepEpisodes(boundary+1);
   expect(await model('RuleEpisode').countDocuments({tenantId:'tenant-a',episodeId:'native-fixture-episode',active:true})).toBe(0);
   expect(await model('AnalyticsBusinessOutbox').countDocuments({tenantId:'tenant-a',command:'alerts.rule-episode.close'})).toBe(1);
  }finally{clock.mockRestore();}
 });
});
