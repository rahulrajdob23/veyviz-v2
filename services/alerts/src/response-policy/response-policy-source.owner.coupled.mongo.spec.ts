import {bindVisitRuntime} from '../notification-decisions/visit-runtime-capability';
import {policyHash} from './response-policy.contract';
// Cloud-only real approval persistence/CAS/purge/type fences. Human envelope, Topology and qualification gate are explicit fixture boundaries.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,MongoResponsePolicyStore} from './response-policy.store';
import {ResponsePolicySourceOwner} from './response-policy-source.owner';
import {ResponsePolicyRuntimeAdmission} from './response-policy-runtime-admission';
import {SourceControlSchema,sourceControlPolicyId,SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {policy as policyFixture} from './response-policy.test-fixtures';
import {PolicyLocationV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
const uri=(()=>{const value=process.env.ALERTS_INTEGRATION_MONGO_URI;if(!value||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');return value;})();
describe('real explicit external-source approval and qualified native publication admission',()=>{
  let connection:Connection,owner:ResponsePolicySourceOwner,currentMembership=true;
  const dbName=`i3_source_approval_${randomUUID().replaceAll('-','')}`,oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldTokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const location={kind:'named_location' as const,id:'north-gate',siteId:'site-a',revision:'location-r1'};
  const definition=()=>({name:'Approved gate observation',enabled:true,siteId:'site-a',registryIds:['camera-a'],location,
    kind:'legacy_alert' as const,typeKey:'perimeter_breach',domainClass:'security' as const,maintenance:'none' as const});
  const body=()=>({approvalId:'gate-observer',expectedRevision:0,commandId:'approve-1',definition:definition()});
  const envelope=()=>({internalToken:'fixture-internal',tenantId:'tenant-a',actorId:'admin-a',actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:['camera-a','camera-b'],body:body()});
  const topology={publishedSourceLocationCurrent:async()=>currentMembership,currentCameraContext:async(tenantId:string,registryId:string)=>tenantId==='tenant-a'&&['camera-a','camera-b'].includes(registryId)?{tenantId,registryId,siteId:'site-a',cameraId:`short-${registryId}`,agentId:'connector-a'}:null,
    sourceLocationContext:async()=>PolicyLocationV1Schema.parse({version:1,tenantId:'tenant-a',locationId:'north-gate',siteId:'site-a',name:'North gate',enabled:true,
      revision:1,revisionId:'location-r1',payloadHash:'a'.repeat(64),createdBy:'admin-a',createdAt:'2026-11-05T08:00:00Z',
      members:['camera-a','camera-b'].map(registryId=>({registryId,geometryId:`area-${registryId}`,geometryRevisionId:'geometry-r1',geometryHash:'geometry-hash',calibrationVersion:1}))})};
  beforeAll(async()=>{
    connection=await createConnection(uri,{dbName}).asPromise();const hello=await connection.db!.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('replica required');
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).createIndexes();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).createIndexes();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).createIndexes();
    owner=new ResponsePolicySourceOwner(connection,topology);process.env.INTERNAL_SERVICE_TOKEN='fixture-internal';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  },30000);
  beforeEach(async()=>{currentMembership=true;for(const model of Object.values(connection.models))await model.deleteMany({});
    await connection.model(AlertTypeEntity.name).create({tenantId:'tenant-a',key:'perimeter_breach',label:'A label cannot grant source truth',category:'operational',enabled:true});});
  afterAll(async()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;
    if(oldTokenFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldTokenFile;
    if(connection){try{if(connection.name!==dbName||!/^i3_source_approval_[a-f0-9]{32}$/.test(dbName))throw new Error('foreign cleanup refused');await connection.dropDatabase();}finally{await connection.close();}}});
  it('allocates opaque revision identity, current owner cuts and idempotent receipt without deriving class from label/category',async()=>{
    const saved=await owner.save(envelope()),again=await owner.save(envelope());expect(again).toEqual(saved);expect(saved.data.sourceId).toMatch(/^approved-source:[a-f0-9]{64}$/);
    expect(saved.data.definition.domainClass).toBe('security');expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'source-revision'})).toBe(1);
    const choices=await owner.choices({...envelope(),permissionId:'alerts.response_policies.read',body:{registryId:'camera-a'}});expect(choices.data).toHaveLength(1);expect(choices.data[0].providerAvailable).toBe(false);
    const policy={...policyFixture(),tenantId:'tenant-a',location,selectors:[{id:'breach',kind:'external_alert' as const,sourceId:saved.data.sourceId,domainClass:'security' as const,registryIds:['camera-a']}]};
    expect(await owner.allows(policy,new Set(['camera-a']),false)).toBe(true);expect(await owner.allows(policy,new Set(['camera-a']),true)).toBe(false);
  });
  it.each(['actor','permission','camera','site'])('rejects %s authority mismatch without an approval',async changed=>{
    const request=envelope();if(changed==='actor')request.actorType='client';if(changed==='permission')request.permissionId='alerts.response_policies.configure';if(changed==='camera')request.allowedCameraIds=[];if(changed==='site')request.body.definition.siteId='foreign-site';
    await expect(owner.save(request)).rejects.toBeDefined();expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'source-revision'})).toBe(0);
  });
  it('manages current health approval even when disabled or under maintenance, with scoped types and camera authority',async()=>{
    const request={...envelope(),body:{...body(),definition:{...definition(),kind:'coverage_observation' as const,domainClass:'health' as const,enabled:false,maintenance:'suppress' as const}}};
    const saved=await owner.save(request),query={...envelope(),body:{registryId:'camera-a'}};
    const managed=await owner.manage(query);expect(managed.data.approvals).toEqual([saved.data]);
    expect(managed.data.types).toEqual([{key:'perimeter_breach',label:'A label cannot grant source truth'}]);expect(managed.data.providerAvailable).toBe(false);
    await connection.model(AlertTypeEntity.name).create({tenantId:'tenant-a',key:'perimeter_breach',label:'Disabled on second camera',category:'operational',enabled:false,scope:{cameraIds:['camera-b']}});
    expect((await owner.manage({...query,body:{registryId:'camera-a',registryIds:['camera-a','camera-b']}})).data.types).toEqual([]);
    await expect(owner.manage({...query,allowedCameraIds:['camera-a'],body:{registryId:'camera-a',registryIds:['camera-a','camera-b']}})).rejects.toBeDefined();
    await connection.model(AlertTypeEntity.name).updateOne({key:'perimeter_breach'},{$set:{enabled:false}});
    const held=await owner.manage(query);expect(held.data.approvals).toEqual([saved.data]);expect(held.data.types).toEqual([]);
    await expect(owner.manage({...query,allowedCameraIds:[]})).rejects.toBeDefined();
    await expect(owner.manage({...query,permissionId:'alerts.response_policies.read'})).rejects.toBeDefined();
    await expect(owner.manage({...query,tenantId:'foreign'})).rejects.toBeDefined();
  });
  it('admits a cross-camera Visit selector only with an issued current runtime capability and all contributor cameras',async()=>{
    const previous=process.env.I3_VISIT_PATH_QUALIFIED;
    try{
      process.env.I3_VISIT_PATH_QUALIFIED='true';
      const request={...envelope(),body:{...body(),definition:{...definition(),registryIds:['camera-b'],kind:'visit_state' as const,domainClass:'operational' as const}}};
      const saved=await owner.save(request);
      const selected={...policyFixture(),tenantId:'tenant-a',location,selectors:[...policyFixture().selectors,{id:'visit',kind:'external_alert' as const,sourceId:saved.data.sourceId,domainClass:'operational' as const,registryIds:['camera-b']}]};
      selected.stages[0].condition={kind:'expression',version:1,root:{kind:'all',children:[{kind:'occurrence',selectorId:'crowd'},{kind:'occurrence',selectorId:'visit'}]}};
      const allowed=new Set(['camera-a','camera-b']);
      expect(await owner.allows(selected,allowed,false)).toBe(true);
      expect(await owner.allows(selected,allowed,true)).toBe(false);
      const choiceRequest={...envelope(),permissionId:'alerts.response_policies.read',body:{registryId:'camera-b'}};
      expect((await owner.choices(choiceRequest)).data[0].providerAvailable).toBe(false);
      const forgedOwner=new ResponsePolicySourceOwner(connection,topology);forgedOwner.bindVisitRuntime({visitSourceCapability:()=>({supportsVisitSource:()=>true})} as never);
      expect(await forgedOwner.allows(selected,allowed,true)).toBe(false);
      const authority={},native={visitAuthorityInstalled:(value:unknown)=>value===authority,bindVisitOperation:()=>{},visitInputsFor:()=>{},refreshForVisitInSession:()=>{},assertVisitInSession:()=>{},predicateInputsFor:()=>{},predicateProofHashFor:()=>{},predicateProofsInSession:()=>{}},operations={nativeVisitOwner:native,nativeVisitOwnerIs(value:unknown){return this.nativeVisitOwner===value;},enrollVisit:()=>{},acquire:()=>{},consumeVisitInSession:()=>{},advanceVisitSlot:()=>{},clearUnenrolledVisitSlot:()=>{}};
      const capability=bindVisitRuntime(native as never,operations as never,authority as never);
      const runtime={visitSourceCapability:()=>capability};owner.bindVisitRuntime(runtime as never);
      expect(await owner.allows(selected,allowed,true)).toBe(true);
      expect((await owner.choices(choiceRequest)).data[0].providerAvailable).toBe(true);
      expect(await owner.allows(selected,new Set(['camera-b']),true)).toBe(false);
      const unsafe=structuredClone(selected);unsafe.stages[0].condition={kind:'expression',version:1,root:{kind:'any',children:[{kind:'occurrence',selectorId:'crowd'},{kind:'occurrence',selectorId:'visit'}]}};
      expect(await owner.allows(unsafe,allowed,false)).toBe(true);expect(await owner.allows(unsafe,allowed,true)).toBe(false);
      unsafe.stages[0].condition={kind:'occurrence',selectorId:'visit'};expect(await owner.allows(unsafe,allowed,false)).toBe(true);expect(await owner.allows(unsafe,allowed,true)).toBe(false);
      expect(await owner.allows({...selected,selectors:selected.selectors.filter(item=>item.kind!=='rule')},allowed,true)).toBe(false);
      process.env.I3_VISIT_PATH_QUALIFIED='false';expect(await owner.allows(selected,allowed,true)).toBe(false);
      process.env.I3_VISIT_PATH_QUALIFIED='true';
      const changed={...request,body:{...request.body,expectedRevision:1,commandId:'visit-revised'}};await owner.save(changed);
      expect(await owner.allows(selected,allowed,true)).toBe(false);
    }finally{if(previous===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=previous;}
  });
  it('saves a camera-B-only health source and admits it after maintenance clears with full policy scope',async()=>{
    const healthOwner=new ResponsePolicySourceOwner(connection,topology,{supports:kind=>kind==='coverage_observation'});
    const request={...envelope(),body:{...body(),definition:{...definition(),registryIds:['camera-b'],kind:'coverage_observation' as const,domainClass:'health' as const,maintenance:'suppress' as const}}};
    const held=await healthOwner.save(request),allowed=new Set(['camera-a','camera-b']);
    expect(await healthOwner.current('tenant-a',held.data.sourceId,allowed)).toBeNull();
    const enabled=await healthOwner.save({...request,body:{...request.body,expectedRevision:1,commandId:'health-active',definition:{...request.body.definition,maintenance:'none'}}});
    expect(enabled.data.definition.registryIds).toEqual(['camera-b']);expect(enabled.data.definition.location).toEqual(location);
    expect((await healthOwner.manage({...envelope(),body:{registryId:'camera-b',registryIds:['camera-b']}})).data.approvals).toEqual([enabled.data]);
    expect(await healthOwner.current('tenant-a',held.data.sourceId,allowed)).toBeNull();expect(await healthOwner.current('tenant-a',enabled.data.sourceId,allowed)).not.toBeNull();
    const selected={...policyFixture(),tenantId:'tenant-a',location,selectors:[...policyFixture().selectors,{id:'health',kind:'external_alert' as const,sourceId:enabled.data.sourceId,domainClass:'health' as const,registryIds:['camera-b']}]};
    expect(await healthOwner.allows(selected,allowed,true)).toBe(true);expect(await healthOwner.allows(selected,new Set(['camera-a']),true)).toBe(false);
  });
  it('requires all old and new members during revision changes',async()=>{
    await owner.save(envelope());const changed=envelope();changed.body.expectedRevision=1;changed.body.commandId='move-2';changed.body.definition.registryIds=['camera-b'];changed.allowedCameraIds=['camera-b'];
    await expect(owner.save(changed)).rejects.toBeDefined();expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'source-revision'})).toBe(1);
  });
  it('serializes competing revision updates and retains the old immutable source',async()=>{
    const first=await owner.save(envelope()),a=envelope(),b=envelope();a.body.expectedRevision=1;a.body.commandId='change-a';b.body.expectedRevision=1;b.body.commandId='change-b';
    const results=await Promise.allSettled([owner.save(a),owner.save(b)]);expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
    expect(await owner.current('tenant-a',first.data.sourceId,new Set(['camera-a','camera-b']))).toBeNull();expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'source-revision'})).toBe(2);
  });
  it('withdrawn taxonomy and stale revision hold, while a display rename grants nothing',async()=>{
    const saved=await owner.save(envelope());await connection.model(AlertTypeEntity.name).updateOne({key:'perimeter_breach'},{$set:{label:'Renamed'}});
    expect(await owner.current('tenant-a',saved.data.sourceId,new Set(['camera-a']))).not.toBeNull();
    await connection.model(AlertTypeEntity.name).updateOne({key:'perimeter_breach'},{$set:{enabled:false}});expect(await owner.current('tenant-a',saved.data.sourceId,new Set(['camera-a']))).toBeNull();
  });
  it('never reports native runtime admitted from the qualification flag alone',async()=>{
    expect(await new ResponsePolicyRuntimeAdmission(connection,false).current('tenant-a')).toBe(false);
    expect(await new ResponsePolicyRuntimeAdmission(connection,true).current('tenant-a')).toBe(false);
    const tenantId='tenant-a',policyId=sourceControlPolicyId(tenantId),drain={version:1,tenantId,prepareId:'test-install',writerGeneration:1,throughJournalRevision:0,quiescedAt:Date.now()};
    const control=SourceControlSchema.parse({version:2,writerGeneration:1,throughJournalRevision:0,prepareId:drain.prepareId,drainReceiptHash:ruleEpisodeHash(drain),status:'active'});
    await connection.model(RESPONSE_POLICY_MODEL).create([{tenantId,policyId,kind:SOURCE_DRAIN_KIND,key:drain.prepareId,data:drain},{tenantId,policyId,kind:SOURCE_CONTROL_KIND,key:'head',data:control}]);
    await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true,generation:0}},{upsert:true});
    const runtime=new ResponsePolicyRuntimeAdmission(connection,true);expect(await runtime.current(tenantId)).toBe(true);
    const selected={...policyFixture(),tenantId};expect(await runtime.current(tenantId,{...selected,followUp:{workflow:'operations_ledger',taskPolicyRevision:'current-owner-revision',ownerId:'staff-a',verificationRequired:true}})).toBe(false);
    expect(await runtime.current(tenantId,{...selected,notifications:{mode:'alert_type_defaults',responseTypeKey:'perimeter_breach',occasions:['resolution']}})).toBe(false);
    await new MongoResponsePolicyStore(connection).transaction(tenantId,'policy-a',async tx=>expect(await runtime.current(tenantId,undefined,tx)).toBe(true));
    const staffRuntime=new ResponsePolicyRuntimeAdmission(connection,true,undefined,true);
    const staffPolicy={...selected,followUp:{workflow:'operations_ledger' as const,workflowId:'workflow',taskPolicyRevision:'current-owner-revision',ownerId:'staff-a',verificationRequired:true}};
    expect(await staffRuntime.current(tenantId,staffPolicy)).toBe(true);
    await new MongoResponsePolicyStore(connection).transaction(tenantId,'policy-a',async tx=>{
      expect(await runtime.currentForStaffHandoff(tenantId,staffPolicy,tx,new Set(['camera-a']))).toBe(false);
      expect(await staffRuntime.currentForStaffHandoff(tenantId,staffPolicy,tx,new Set(['camera-a']))).toBe(true);
      expect(await new ResponsePolicyRuntimeAdmission(connection,false).currentForStaffHandoff(tenantId,staffPolicy,tx,new Set(['camera-a']))).toBe(false);
      expect(await staffRuntime.currentForStaffHandoff('other-tenant',staffPolicy,tx,new Set(['camera-a']))).toBe(false);
    });
    expect(await staffRuntime.currentForStaffHandoff(tenantId,staffPolicy,{} as never,new Set(['camera-a']))).toBe(false);
    await connection.model(RESPONSE_POLICY_MODEL).deleteOne({kind:SOURCE_DRAIN_KIND});expect(await runtime.current(tenantId)).toBe(false);
    await new MongoResponsePolicyStore(connection).transaction(tenantId,'policy-a',async tx=>expect(await staffRuntime.currentForStaffHandoff(tenantId,staffPolicy,tx,new Set(['camera-a']))).toBe(false));
  });
  it('enrolls only actual enabled published policy plus current approval and current owner membership',async()=>{
    const request={...envelope(),body:{...body(),definition:{...definition(),kind:'coverage_observation' as const,domainClass:'health' as const}}};
    const saved=await owner.save(request),p={...policyFixture(),tenantId:'tenant-a',location,selectors:[{id:'health',kind:'external_alert' as const,sourceId:saved.data.sourceId,domainClass:'health' as const,registryIds:['camera-a']}],
      stages:[{id:'health',severity:'high' as const,requires:[],condition:{kind:'occurrence' as const,selectorId:'health'},routeRefs:[]}]};
    // Publication installer/Topology snapshot are synthetic boundaries; actual immutable records/approval/current head queries are exercised.
    const rows=connection.model(RESPONSE_POLICY_MODEL);await rows.create([{tenantId:p.tenantId,policyId:p.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId:p.tenantId,policyId:p.policyId,kind:'revision',key:'1',data:p},
      {tenantId:p.tenantId,policyId:p.policyId,kind:'i3.location-membership',key:'1',data:{policyHash:policyHash(p),location:{fixture:true}}}]);
    expect((await owner.monitors({tenantId:p.tenantId,internalToken:'fixture-internal'})).data).toMatchObject([{sourceId:saved.data.sourceId,sourceRevision:1,registryId:'camera-a'}]);
    currentMembership=false;expect((await owner.monitors({tenantId:p.tenantId,internalToken:'fixture-internal'})).data).toEqual([]);currentMembership=true;
    await rows.updateOne({tenantId:p.tenantId,policyId:p.policyId,kind:'head'},{$set:{'data.enabled':false}});expect((await owner.monitors({tenantId:p.tenantId,internalToken:'fixture-internal'})).data).toEqual([]);
    await rows.updateOne({tenantId:p.tenantId,policyId:p.policyId,kind:'head'},{$set:{'data.enabled':true,'data.withdrawnThroughRevision':1}});expect((await owner.monitors({tenantId:p.tenantId,internalToken:'fixture-internal'})).data).toEqual([]);
  });

});
