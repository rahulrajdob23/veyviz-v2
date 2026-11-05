// Cloud-only HTTP Gateway -> transport fixture -> actual Topology module/Mongo owners.
// Authentication middleware and dynamic IAM camera resolution are explicit fixture boundaries.
// No owner replies, geometry completeness, revision quality or membership decisions are mocked.
import 'reflect-metadata';
import {randomUUID} from 'node:crypto';
import type {Connection} from 'mongoose';
import type {INestApplication} from '@nestjs/common';
import {Test,type TestingModule} from '@nestjs/testing';
import {MongooseModule,getConnectionToken} from '@nestjs/mongoose';
import {defer} from 'rxjs';
import request from 'supertest';
import {POLICY_LOCATION_COMMANDS,PolicyLocationReadResultV1Schema,PolicyLocationCurrentResultV1Schema,type PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import {PolicyLocationGatewayController} from './policy-location.controller';
import {PolicyLocationGatewayService} from './policy-location.service';
import {PermissionsResolverService} from '../../auth/permissions-resolver.service';
import type {RequestUser} from '../../auth/types';
import {createInternalTcpClient} from '../../common/internal-tcp-client';
import {ProblemDetailsFilter} from '../../common/problem.filter';
import {AppI18nService} from '../../i18n/app-i18n.service';
import {PolicyLocationModule,PolicyLocationOwnerController} from '../../../../topology/src/modules/policy-location.module';
import {PolicyLocationService} from '../../../../topology/src/services/policy-location.service';
import {POLICY_LOCATION_HEAD,POLICY_LOCATION_REVISION} from '../../../../topology/src/models/policy-location.model';
import {CameraEntity} from '../../../../topology/src/models/camera.model';
import {CameraCalibrationEntity} from '../../../../topology/src/models/camera-calibration.model';
import {SiteEntity} from '../../../../topology/src/models/site.model';
import {DrawingGeometryRevisionEntity,MeasurementBindingRevisionEntity} from '../../../../topology/src/models/drawing-revisions.model';

jest.mock('../../common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn()}));
const uri=process.env.TOPOLOGY_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('named location editor HTTP contract — real Gateway and native Topology, Cloud Mongo',()=>{
  const dbName=`i4_location_editor_${randomUUID().replace(/-/g,'')}`,previous={...process.env},hash=`sha256:${'a'.repeat(64)}`;
  const human:RequestUser={sub:'actor-a',tenantId:'tenant-a',principalType:'user',principalIds:['actor-a'],roles:['viewer'],permissions:[],raw:{}};
  let principal:RequestUser|undefined,allowed:string[],configure:boolean,afterOwner:(()=>void)|undefined;
  let connection:Connection,module:TestingModule,app:INestApplication,owner:PolicyLocationService,ownerController:PolicyLocationOwnerController;
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  const member=(suffix:string)=>({registryId:`camera-${suffix}`,geometryId:`geometry-${suffix}`,geometryRevisionId:`geometry-${suffix}-r1`,geometryHash:hash,calibrationVersion:1});
  const definition=()=>({locationId:'11111111-1111-4111-8111-111111111111',siteId:'site-a',name:'East Exit',enabled:true,members:[member('a'),member('b')]});
  const body=()=>({definition:definition(),expectedRevision:0,commandId:'22222222-2222-4222-8222-222222222222'});
  const resolveAllowedCameraIds=jest.fn(async(tenantId:string,_type:string,_principals:string[],permissionId:string)=>
    tenantId==='tenant-a'&&(permissionId!=='alerts.response_policies.configure'||configure)?[...allowed]:[]);
  const send=jest.fn(({cmd}:{cmd:string},input:unknown)=>defer(async()=>{
    let result:unknown;
    if(cmd===POLICY_LOCATION_COMMANDS.save)result=await ownerController.save(input);
    else if(cmd===POLICY_LOCATION_COMMANDS.read)result=await ownerController.read(input);
    else if(cmd===POLICY_LOCATION_COMMANDS.current)result=await ownerController.current(input);
    else throw new Error(`fixture_unknown_owner_command:${cmd}`);
    afterOwner?.();return result;
  }));
  const post=(path:string,value:unknown)=>request(app.getHttpServer()).post(`/api/alerts/response-policy-locations/${path}`).send(value);
  async function save(){const response=await post('save',body()).expect(201);return PolicyLocationReadResultV1Schema.parse(response.body).data;}
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID||!/^i4_location_editor_[a-f0-9]{32}$/.test(dbName))throw new Error('owned_cloud_mongo_required');
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    jest.mocked(createInternalTcpClient).mockReturnValue({send,close:jest.fn()} as never);
    module=await Test.createTestingModule({imports:[MongooseModule.forRoot(uri,{dbName}),PolicyLocationModule],controllers:[PolicyLocationGatewayController],
      providers:[PolicyLocationGatewayService,{provide:PermissionsResolverService,useValue:{resolveAllowedCameraIds}}]}).compile();
    connection=module.get<Connection>(getConnectionToken());if(connection.name!==dbName)throw new Error('fixture_database_ownership');
    for(const native of Object.values(connection.models))await native.createIndexes();
    owner=module.get(PolicyLocationService);ownerController=module.get(PolicyLocationOwnerController);
    app=module.createNestApplication();
    // Real Gateway error mapping; translation text is not part of the ownership oracle.
    app.useGlobalFilters(new ProblemDetailsFilter(new AppI18nService({translate:(key:string)=>key} as never)));
    // Verified principal injection substitutes authentication, never browser body fields or owner authorization.
    app.use((req:{user?:RequestUser},_res:unknown,next:()=>void)=>{req.user=principal;next();});await app.init();
  });
  beforeEach(async()=>{
    for(const collection of Object.values(connection.collections))await collection.deleteMany({});
    principal={...human};allowed=['camera-a','camera-b'];configure=true;afterOwner=undefined;send.mockClear();resolveAllowedCameraIds.mockClear();
    owner=module.get(PolicyLocationService);ownerController=module.get(PolicyLocationOwnerController);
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
  afterAll(async()=>{process.env=previous;
    try{if(connection){if(connection.name!==dbName||!/^i4_location_editor_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}}
    finally{if(app)await app.close();else if(module)await module.close();else await connection?.close();}
  });

  it('serves exact Web save/read/current bodies through real native owner writes and survives owner restart',async()=>{
    const saved=await save();expect(saved.members).toEqual([member('a'),member('b')]);expect(saved.revision).toBe(1);
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','user',['actor-a'],'alerts.response_policies.configure',expect.any(String));
    expect(send).toHaveBeenCalledWith({cmd:POLICY_LOCATION_COMMANDS.save},expect.objectContaining({tenantId:'tenant-a',actorId:'actor-a',actorType:'user',
      permissionId:'alerts.response_policies.configure',allowedCameraIds:['camera-a','camera-b'],body:body(),internalToken:'fixture-token'}));
    owner=new PolicyLocationService(connection);ownerController=new PolicyLocationOwnerController(owner);
    const read=await post('read',{locationId:saved.locationId}).expect(201);expect(read.body).toEqual({data:saved});
    const current=await post('current',{locationId:saved.locationId,revisionId:saved.revisionId}).expect(201);
    expect(PolicyLocationCurrentResultV1Schema.parse(current.body)).toEqual({data:{location:saved,quality:'current_at_owner_snapshot'}});
    expect(Object.keys(read.body)).toEqual(['data']);expect(JSON.stringify(current.body)).not.toMatch(/rtsp:|fixture.invalid|cameraId|allowedCameraIds|internalToken/);
    expect(await model(POLICY_LOCATION_HEAD).countDocuments()).toBe(1);expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(1);
  });
  it('denies an unauthorized new member before RPC and refuses removal of an old hidden member in the actual owner',async()=>{
    allowed=['camera-a'];await post('save',body()).expect(403);expect(send).not.toHaveBeenCalled();expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(0);
    allowed=['camera-a','camera-b'];await save();send.mockClear();allowed=['camera-a'];
    await post('save',{definition:{...definition(),members:[member('a')]},expectedRevision:1,commandId:'remove-hidden'}).expect(404);
    expect(send).toHaveBeenCalledTimes(1);expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(1);
    await post('read',{locationId:definition().locationId}).expect(404);
  });
  it('honors readonly configure denial while retaining authorized complete read/current choices',async()=>{
    const saved=await save();configure=false;send.mockClear();
    await post('save',{definition:{...definition(),name:'Denied update'},expectedRevision:1,commandId:'readonly-update'}).expect(403);expect(send).not.toHaveBeenCalled();
    await post('read',{locationId:saved.locationId}).expect(201);await post('current',{locationId:saved.locationId,revisionId:saved.revisionId}).expect(201);
    expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(1);
  });
  it('rejects raw actor/tenant envelopes and machine identities without borrowing human authority',async()=>{
    const saved=await save();send.mockClear();
    for(const field of ['tenantId','actorId','actorType','permissionId','allowedCameraIds','internalToken'])await post('read',{locationId:saved.locationId,[field]:'spoofed'}).expect(400);
    expect(send).not.toHaveBeenCalled();principal={...human,principalType:'client'};await post('read',{locationId:saved.locationId}).expect(401);expect(send).not.toHaveBeenCalled();
    principal={...human,tenantId:'tenant-b'};const foreign=await post('read',{locationId:saved.locationId}).expect(404);
    expect(foreign.body).not.toHaveProperty('data');expect(await model(POLICY_LOCATION_REVISION).countDocuments({tenantId:'tenant-b'})).toBe(0);
  });
  it.each(['read','current'] as const)('conceals an actual owner %s result if Gateway camera scope is revoked before HTTP readout',async command=>{
    const saved=await save();send.mockClear();afterOwner=()=>{allowed=['camera-a'];};
    const response=await post(command,{locationId:saved.locationId,...(command==='current'?{revisionId:saved.revisionId}:{})}).expect(403);
    expect(send).toHaveBeenCalledTimes(1);expect(response.body).not.toHaveProperty('data');expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(1);
  });
  it('keeps real immutable command replay separate from current revision CAS and rejects a changed retry body',async()=>{
    const first=await save(),update={definition:{...definition(),name:'East Exit updated'},expectedRevision:1,commandId:'rename'};
    const second=PolicyLocationReadResultV1Schema.parse((await post('save',update).expect(201)).body).data;expect(second.revision).toBe(2);
    expect((await post('save',body()).expect(201)).body).toEqual({data:first});expect((await post('read',{locationId:first.locationId}).expect(201)).body).toEqual({data:second});
    await post('save',{...update,definition:{...update.definition,name:'Changed retry'}}).expect(409);
    await post('save',{...body(),commandId:'stale-cas'}).expect(409);
    await post('current',{locationId:first.locationId,revisionId:first.revisionId}).expect(503);expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(2);
  });
  it.each(['geometry_hash','geometry_revision','calibration','withdrawn_binding'] as const)('holds current quality after real native %s drift while preserving historical read identity',async change=>{
    const saved=await save();
    if(change==='geometry_hash')await model(DrawingGeometryRevisionEntity.name).updateOne({tenantId:'tenant-a',registryId:'camera-b'},{$set:{geometryHash:'changed-owner-hash'}});
    if(change==='geometry_revision')await model(DrawingGeometryRevisionEntity.name).updateOne({tenantId:'tenant-a',registryId:'camera-b'},{$set:{geometryRevisionId:'changed-owner-revision'}});
    if(change==='calibration')await model(CameraCalibrationEntity.name).updateOne({tenantId:'tenant-a',registryId:'camera-b'},{$set:{calibrationVersion:2}});
    if(change==='withdrawn_binding')await model(MeasurementBindingRevisionEntity.name).updateOne({tenantId:'tenant-a',registryId:'camera-b'},{$set:{active:false,withdrawn:true}});
    expect((await post('read',{locationId:saved.locationId}).expect(201)).body).toEqual({data:saved});
    const current=await post('current',{locationId:saved.locationId,revisionId:saved.revisionId}).expect(503);expect(current.body).not.toHaveProperty('data');
    await post('save',{definition:definition(),expectedRevision:1,commandId:`stale-${change}`}).expect(503);expect(await model(POLICY_LOCATION_REVISION).countDocuments()).toBe(1);
  });
});
