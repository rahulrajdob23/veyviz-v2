// Cloud Mongo ownership proof: real Topology models/transactions, no mocked owners or supplied current-membership flags.
// The final policy-evaluator example uses synthetic event facts; it does not claim detector/provider or staging acceptance.
import {randomUUID} from 'node:crypto';
import type {Connection} from 'mongoose';
import {Test,type TestingModule} from '@nestjs/testing';
import {MongooseModule,getConnectionToken} from '@nestjs/mongoose';
import {PolicyLocationService} from './policy-location.service';
import {PolicyLocationModule,PolicyLocationOwnerController} from '../modules/policy-location.module';
import {POLICY_LOCATION_HEAD,POLICY_LOCATION_REVISION} from '../models/policy-location.model';
import {CameraEntity} from '../models/camera.model';
import {CameraCalibrationEntity} from '../models/camera-calibration.model';
import {SiteEntity} from '../models/site.model';
import {DrawingGeometryRevisionEntity,MeasurementBindingRevisionEntity} from '../models/drawing-revisions.model';
import {policyLocationFactLocation} from '@veyviz/contracts/dist/policy-location-v1';
import {evaluateResponsePolicy} from '../../../alerts/src/response-policy/response-policy-evaluator';
import {externalFact,policy,T0} from '../../../alerts/src/response-policy/response-policy.test-fixtures';
import {locationKey,type CaseState} from '../../../alerts/src/response-policy/response-policy.contract';

const uri=process.env.TOPOLOGY_INTEGRATION_MONGO_URI??process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri?describe:describe.skip)('tenant-owned named policy locations — real Cloud Mongo',()=>{
  const dbName=`i3_policy_locations_${randomUUID().replaceAll('-','')}`,oldEnv={...process.env},hash=`sha256:${'a'.repeat(64)}`;
  let connection:Connection,owner:PolicyLocationService,controller:PolicyLocationOwnerController,module:TestingModule;
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  const member=(suffix:string)=>({registryId:`camera-${suffix}`,geometryId:`geometry-${suffix}`,geometryRevisionId:`geometry-${suffix}-r1`,geometryHash:hash,calibrationVersion:1});
  const context=(configure=false,allowedCameraIds=['camera-a','camera-b'])=>({tenantId:'tenant-a',actorId:'actor-a',actorType:'user',
    permissionId:configure?'alerts.response_policies.configure':'alerts.response_policies.read',allowedCameraIds,internalToken:'fixture-token'});
  const definition=(locationId='east-exit')=>({locationId,siteId:'site-a',name:'East Exit',enabled:true,members:[member('a'),member('b')]});
  const save=(locationId='east-exit')=>controller.save({...context(true),body:{definition:definition(locationId),expectedRevision:0,commandId:`save-${locationId}`}});
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID||!/^i3_policy_locations_[a-f0-9]{32}$/.test(dbName))throw new Error('owned_cloud_mongo_required');
    module=await Test.createTestingModule({imports:[MongooseModule.forRoot(uri,{dbName}),PolicyLocationModule]}).compile();await module.init();
    connection=module.get<Connection>(getConnectionToken());
    if(connection.name!==dbName)throw new Error('fixture_database_ownership');
    for(const native of Object.values(connection.models))await native.createIndexes();
  });
  beforeEach(async()=>{
    for(const collection of Object.values(connection.collections))await collection.deleteMany({});
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    owner=module.get(PolicyLocationService);controller=module.get(PolicyLocationOwnerController);
    await model(SiteEntity.name).create({tenantId:'tenant-a',id:'site-a',name:'Fixture site',status:'active'});
    for(const suffix of ['a','b']){
      const selected=member(suffix),scope={tenantId:'tenant-a',siteId:'site-a',registryId:selected.registryId,cameraId:`local-${suffix}`,calibrationVersion:1};
      await model(CameraEntity.name).create({tenantId:'tenant-a',id:selected.registryId,siteId:'site-a',cameraId:scope.cameraId,agentId:`connector-${suffix}`,
        name:`Fixture ${suffix}`,permitted:true,rtspUrl:'rtsp://fixture.invalid/owned-placeholder'});
      await model(CameraCalibrationEntity.name).create({id:`calibration-${suffix}`,tenantId:'tenant-a',registryId:selected.registryId,cameraId:scope.cameraId,siteId:'site-a',
        agentId:`connector-${suffix}`,status:'published',calibrationVersion:1,frame:{width:1280,height:720},createdAt:new Date(),updatedAt:new Date()});
      await model(DrawingGeometryRevisionEntity.name).create({...scope,...selected,geometryType:'polygon',points:[{x:0,y:0},{x:1,y:0},{x:1,y:1}],createdBy:'fixture-author',createdAt:new Date()});
      const binding={...scope,geometryId:selected.geometryId,measurementBindingId:`binding-${suffix}`,bindingRevisionId:`binding-${suffix}-r1`,bindingHash:hash,
        measurementKind:'occupancy',intent:'queue_zone',objectClass:'person',requiredCapabilities:[],currentAnalyticsEnabled:true,historyAnalyticsEnabled:false,siteOccupancyContribution:false,
        freshnessThresholdSeconds:60,enabled:true,createdBy:'fixture-author',createdAt:new Date().toISOString(),updatedBy:'fixture-author',updatedAt:new Date().toISOString()};
      await model(MeasurementBindingRevisionEntity.name).create({tenantId:'tenant-a',registryId:selected.registryId,calibrationVersion:1,
        measurementBindingId:binding.measurementBindingId,bindingRevisionId:binding.bindingRevisionId,geometryRevisionId:selected.geometryRevisionId,
        active:true,withdrawn:false,binding,createdAt:new Date(),createdBy:'fixture-author'});
    }
  });
  afterAll(async()=>{process.env=oldEnv;try{if(connection){if(connection.name!==dbName||!/^i3_policy_locations_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');
    await connection.dropDatabase();}}finally{if(module)await module.close();else await connection?.close();}});

  it('saves one explicit same-site camera relationship and reads its exact current revision after owner restart',async()=>{
    const saved=await save();expect(saved.data.members).toEqual([member('a'),member('b')]);expect(saved.data.revision).toBe(1);
    owner=new PolicyLocationService(connection);controller=new PolicyLocationOwnerController(owner);
    expect(await controller.read({...context(),locationId:'east-exit'})).toEqual(saved);
    const current=await controller.current({...context(),locationId:'east-exit',revisionId:saved.data.revisionId});
    expect(current.data).toEqual({location:saved.data,quality:'current_at_owner_snapshot'});
    const p=policy();p.tenantId='tenant-a';p.location={kind:'named_location',id:'east-exit',siteId:'site-a',revision:saved.data.revisionId};
    p.selectors=[{id:'crowd',kind:'external_alert',sourceId:'crowd',domainClass:'operational',registryIds:['camera-a']},
      {id:'obstruction',kind:'external_alert',sourceId:'obstruction',domainClass:'operational',registryIds:['camera-b']}];
    p.stages=[{id:'high',severity:'high',requires:[],routeRefs:[],condition:{kind:'corroboration',selectorIds:['crowd','obstruction'],ordered:true,independent:true,withinMs:120000}}];
    const relation=(suffix:string)=>policyLocationFactLocation(current.data.location,p.location,{tenantId:'tenant-a',siteId:'site-a',...member(suffix)});
    const first=externalFact({id:'crowd',tenantId:'tenant-a',registryId:'camera-a',sourceId:'crowd',location:relation('a')!,roots:['independent-a'],originalSeverity:'low'});
    const later=externalFact({id:'obstruction',tenantId:'tenant-a',registryId:'camera-b',sourceId:'obstruction',location:relation('b')!,roots:['independent-b'],
      occurredAt:T0+60000,firstSeenAt:T0+60000,originalSeverity:'low'});
    const state:CaseState={id:'case',policyId:p.policyId,revision:1,tenantId:p.tenantId,locationKey:locationKey(p.location),openedAt:T0,updatedAt:T0,
      status:'active',version:1,facts:[first],stages:{},registryIds:['camera-a','camera-b'],acknowledged:false,timerGeneration:1};
    expect(evaluateResponsePolicy(p,state,T0).decisions).toEqual([]);
    const result=evaluateResponsePolicy(p,{...state,facts:[first,later]},T0+60000);expect(result.decisions).toHaveLength(1);
    expect(result.state.facts.every(fact=>fact.originalSeverity==='low')).toBe(true);expect(evaluateResponsePolicy(p,result.state,T0+60000).decisions).toEqual([]);
    const source={tenantId:'tenant-a',siteId:'site-a',...member('b')};
    expect(policyLocationFactLocation(saved.data,{...p.location,id:'opposite-exit'},source)).toBeNull();
    expect(policyLocationFactLocation(saved.data,{...p.location,revision:'stale-revision'},source)).toBeNull();
    for(const changed of [{...source,tenantId:'tenant-b'},{...source,siteId:'other-site'},{...source,registryId:'camera-c'},
      {...source,geometryRevisionId:'other-revision'},{...source,geometryHash:'other-hash'},{...source,calibrationVersion:2}])expect(policyLocationFactLocation(saved.data,p.location,changed)).toBeNull();
    const request={purpose:'published_policy_membership',tenantId:'tenant-a',locationId:'east-exit',siteId:'site-a',revisionId:saved.data.revisionId,
      policyId:p.policyId,policyRevision:p.revision,policyHash:'b'.repeat(64),members:saved.data.members,internalToken:'fixture-token'};
    const proof=await controller.verify(request);expect(proof.data).toMatchObject({tenantId:'tenant-a',locationId:'east-exit',revisionId:saved.data.revisionId,
      policyHash:request.policyHash,quality:'current_at_owner_snapshot'});
    expect(Object.keys(proof.data).sort()).toEqual(['locationId','membersDigest','policyHash','policyId','policyRevision','proofHash','quality','revisionId','tenantId','version']);
    await expect(controller.verify({...request,members:[member('a')]})).rejects.toThrow('policy_location_unavailable');
    await expect(controller.verify({...request,revisionId:'stale'})).rejects.toThrow('policy_location_unavailable');
    await expect(controller.verify({...request,internalToken:'wrong'})).rejects.toThrow();
    await expect(controller.verify({...request,actorId:'invented-user'})).rejects.toThrow();
  });

  it('requires authorization for every member on reads, current proof and replacement of a previous location',async()=>{
    const saved=await save();const restricted=context(false,['camera-a']);
    await expect(controller.read({...restricted,locationId:'east-exit'})).rejects.toThrow('policy_location_unavailable');
    await expect(controller.current({...restricted,locationId:'east-exit',revisionId:saved.data.revisionId})).rejects.toThrow('policy_location_unavailable');
    await expect(controller.save({...context(true,['camera-a']),body:{definition:{...definition(),members:[member('a')]},expectedRevision:1,commandId:'remove-hidden'}})).rejects.toThrow('policy_location_unavailable');
    await expect(controller.read({...context(),tenantId:'tenant-b',locationId:'east-exit'})).rejects.toThrow('policy_location_unavailable');
    await expect(controller.read({...context(),actorType:'client',locationId:'east-exit'})).rejects.toThrow();
    await expect(controller.read({...context(),internalToken:'wrong',locationId:'east-exit'})).rejects.toThrow();
    expect(await model(POLICY_LOCATION_REVISION).countDocuments({tenantId:'tenant-a'})).toBe(1);
  });

  it('refuses camera aliases, cross-site members, changed geometry hashes and non-published current calibration',async()=>{
    const wrongHash={...definition(),members:[{...member('a'),geometryHash:'different'}]};
    await expect(controller.save({...context(true),body:{definition:wrongHash,expectedRevision:0,commandId:'wrong-hash'}})).rejects.toThrow('policy_location_unavailable');
    await expect(controller.save({...context(true,['local-a']),body:{definition:{...definition(),members:[{...member('a'),registryId:'local-a'}]},expectedRevision:0,commandId:'alias'}})).rejects.toThrow('policy_location_unavailable');
    await model(CameraEntity.name).updateOne({tenantId:'tenant-a',id:'camera-b'},{$set:{siteId:'other-site'}});
    await expect(save()).rejects.toThrow('policy_location_unavailable');
    expect(await model(POLICY_LOCATION_HEAD).countDocuments()).toBe(0);
  });

  it('holds stale location and native geometry/calibration revisions without restoring an older meaning',async()=>{
    const saved=await save();const updated=await controller.save({...context(true),body:{definition:{...definition(),name:'Selected exit'},expectedRevision:1,commandId:'rename'}});
    expect(updated.data.revision).toBe(2);expect((await save()).data).toEqual(saved.data);
    expect((await controller.read({...context(),locationId:'east-exit'})).data).toEqual(updated.data);
    await expect(controller.current({...context(),locationId:'east-exit',revisionId:saved.data.revisionId})).rejects.toThrow('policy_location_unavailable');
    await model(MeasurementBindingRevisionEntity.name).updateOne({tenantId:'tenant-a',registryId:'camera-b'},{$set:{active:false,withdrawn:true}});
    await expect(controller.current({...context(),locationId:'east-exit',revisionId:updated.data.revisionId})).rejects.toThrow('policy_location_unavailable');
    await model(MeasurementBindingRevisionEntity.name).updateOne({tenantId:'tenant-a',registryId:'camera-b'},{$set:{active:true,withdrawn:false}});
    await model(CameraCalibrationEntity.name).create({id:'disabled-next',tenantId:'tenant-a',registryId:'camera-b',cameraId:'local-b',siteId:'site-a',agentId:'connector-b',
      status:'disabled',calibrationVersion:2,frame:{width:1280,height:720},createdAt:new Date(),updatedAt:new Date()});
    await expect(controller.current({...context(),locationId:'east-exit',revisionId:updated.data.revisionId})).rejects.toThrow('policy_location_unavailable');
  });

  it('serializes competing revisions and refuses a missing durable identity index',async()=>{
    const input={...context(true),body:{definition:definition(),expectedRevision:0,commandId:'competing-a'}};
    const results=await Promise.allSettled([controller.save(input),controller.save({...input,body:{...input.body,commandId:'competing-b'}})]);
    expect(results.filter(value=>value.status==='fulfilled')).toHaveLength(1);expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(1);
    await model(POLICY_LOCATION_REVISION).collection.dropIndex('policy_location_command_v1');
    try{await expect(controller.read({...context(),locationId:'east-exit'})).rejects.toThrow('policy_location_unavailable');}
    finally{await model(POLICY_LOCATION_REVISION).createIndexes();}
  });

  it('deletes only this tenant location ownership and cannot recreate it after the actual site graph is removed',async()=>{
    await save();const before=await model(POLICY_LOCATION_HEAD).findOne({tenantId:'tenant-a'}).lean();
    await model(POLICY_LOCATION_HEAD).create({tenantId:'tenant-b',locationId:'foreign',revision:1,revisionId:'foreign-revision',payloadHash:'b'.repeat(64)});
    await owner.purgeTenant('tenant-a');expect(await model(POLICY_LOCATION_HEAD).countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await model(POLICY_LOCATION_REVISION).countDocuments({tenantId:'tenant-a'})).toBe(0);expect(await model(POLICY_LOCATION_HEAD).countDocuments({tenantId:'tenant-b'})).toBe(1);
    await expect(owner.purgeTenant('')).rejects.toThrow();
    await model(SiteEntity.name).deleteOne({tenantId:'tenant-a',id:'site-a'});
    await expect(controller.save({...context(true),body:{definition:definition(),expectedRevision:0,commandId:'late-save'}})).rejects.toThrow('policy_location_unavailable');
    expect(await model(POLICY_LOCATION_HEAD).countDocuments({tenantId:'tenant-a',locationId:before!.locationId})).toBe(0);
  });
});
