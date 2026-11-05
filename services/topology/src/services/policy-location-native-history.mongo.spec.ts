// Cloud only: real Gateway sender, Topology ownership, D4 capture/history and policy evaluator.
// IAM/human and RPC transport, configured issuer/kernel samples and the separate Alerts SOURCE join remain fixtures.
jest.mock('../../../api-gateway/src/common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn()}));
jest.mock('../../../analytics/src/services/capture-clock-sample',()=>({...jest.requireActual('../../../analytics/src/services/capture-clock-sample'),readKernelClockSample:jest.fn()}));
import {randomUUID,createHash} from 'node:crypto';
import {Test,type TestingModule} from '@nestjs/testing';
import {MongooseModule,getConnectionToken} from '@nestjs/mongoose';
import {ClientProxy,type ReadPacket,type WritePacket} from '@nestjs/microservices';
import type {Connection} from 'mongoose';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementConfigProjectionV2Schema,type MeasurementConfigProjectionV2} from '@veyviz/shared/dist/domain/measurement-v2';
import {RuleEpisodeOpenSchema,ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {POLICY_LOCATION_COMMANDS,policyLocationFactLocation,type PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import {PolicyLocationModule,PolicyLocationOwnerController} from '../modules/policy-location.module';
import {CameraEntity} from '../models/camera.model';
import {CameraCalibrationEntity} from '../models/camera-calibration.model';
import {SiteEntity} from '../models/site.model';
import {DrawingGeometryRevisionEntity,DrawingRuleRevisionEntity,MeasurementBindingRevisionEntity} from '../models/drawing-revisions.model';
import {PolicyLocationGatewayService} from '../../../api-gateway/src/api/topology/policy-location.service';
import {PermissionsResolverService} from '../../../api-gateway/src/auth/permissions-resolver.service';
import {createInternalTcpClient} from '../../../api-gateway/src/common/internal-tcp-client';
import type {RequestUser} from '../../../api-gateway/src/auth/types';
import {NativePolicyRuntimeWriterFixture} from '../../../alerts/src/notification-decisions/__fixtures__/native-policy-runtime.fixture';
import {NativePolicyEvidenceAdapter,type NativePolicyOpening,type NativePolicyEvidencePorts} from '../../../alerts/src/notification-decisions/native-policy-evidence';
import {policy} from '../../../alerts/src/response-policy/response-policy.test-fixtures';
import {locationKey,policyHash,type CaseState,type ResponsePolicyV1} from '../../../alerts/src/response-policy/response-policy.contract';
import {evaluateResponsePolicy} from '../../../alerts/src/response-policy/response-policy-evaluator';
import {MeasurementRuleImmutableCutReader} from '../../../analytics/src/services/measurement-rule-immutable-cut';
import {readKernelClockSample} from '../../../analytics/src/services/capture-clock-sample';
import {CONFIGURED_EVALUATION_CONTRACT} from '../../../analytics/src/services/measurement-v2-configured-authority';

class LocationTransport extends ClientProxy{
  constructor(private readonly owner:PolicyLocationOwnerController){super();}
  async connect(){return undefined;}
  close(){}
  protected publish(packet:ReadPacket,callback:(packet:WritePacket)=>void){
    const command=packet.pattern.cmd;
    const response:()=>Promise<unknown>=command===POLICY_LOCATION_COMMANDS.save?()=>this.owner.save(packet.data):command===POLICY_LOCATION_COMMANDS.read?()=>this.owner.read(packet.data):
      command===POLICY_LOCATION_COMMANDS.current?()=>this.owner.current(packet.data):()=>Promise.reject(new Error('fixture_unknown_location_command'));
    void Promise.resolve().then(response).then(value=>callback({response:value,isDisposed:true}),error=>callback({err:error}));return ()=>undefined;
  }
  protected async dispatchEvent<T>(_packet:ReadPacket):Promise<T>{throw new Error('fixture_location_events_not_supported');}
}

const uri=process.env.TOPOLOGY_INTEGRATION_MONGO_URI??process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri?describe:describe.skip)('named multi-camera location and authentic closed native history — coupled Cloud Mongo',()=>{
  const dbName=`i3_location_history_${randomUUID().replaceAll('-','')}`,previous={...process.env};
  let topology:Connection,module:TestingModule,gatewayModule:TestingModule,owner:PolicyLocationOwnerController,gateway:PolicyLocationGatewayService;
  let native:NativePolicyRuntimeWriterFixture,projectionA:MeasurementConfigProjectionV2,projectionB:MeasurementConfigProjectionV2,start:number,wall:number,dateClock:jest.SpyInstance;
  let allowedCameraIds=['resource-a','resource-b'];
  const user:RequestUser={sub:'fixture-actor',tenantId:'tenant-a',principalType:'user',principalIds:['fixture-actor'],roles:['viewer'],permissions:[],raw:{}};
  const model=(name:string)=>topology.model<Record<string,any>>(name);
  const member=(projection:MeasurementConfigProjectionV2)=>{const geometry=projection.geometries[0];return {registryId:projection.registryId,geometryId:geometry.geometryId,
    geometryRevisionId:geometry.geometryRevisionId,geometryHash:geometry.geometryHash,calibrationVersion:projection.calibrationVersion};};
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
    start=Date.now()-1000;wall=start+50;dateClock=jest.spyOn(Date,'now').mockImplementation(()=>wall);
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED='true';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    native=new NativePolicyRuntimeWriterFixture(start,value=>{wall=value;});await native.initialize(process.env.ANALYTICS_V2_MONGO_URI??uri);projectionA=native.projection;
    module=await Test.createTestingModule({imports:[MongooseModule.forRoot(uri,{dbName}),PolicyLocationModule]}).compile();await module.init();
    topology=module.get<Connection>(getConnectionToken());if(topology.name!==dbName)throw new Error('fixture_database_ownership');
    for(const value of Object.values(topology.models))await value.createIndexes();owner=module.get(PolicyLocationOwnerController);
    jest.mocked(createInternalTcpClient).mockReturnValue(new LocationTransport(owner));
    gatewayModule=await Test.createTestingModule({providers:[PolicyLocationGatewayService,{provide:PermissionsResolverService,
      useValue:{resolveAllowedCameraIds:async()=>[...allowedCameraIds]}}]}).compile();await gatewayModule.init();gateway=gatewayModule.get(PolicyLocationGatewayService);
  });
  afterAll(async()=>{
    const results=await Promise.allSettled([native?.close(),(async()=>{try{if(topology){if(topology.name!==dbName||!/^i3_location_history_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');
      await topology.dropDatabase();}}finally{if(module)await module.close();else await topology?.close();}})(),gatewayModule?.close()]);
    dateClock?.mockRestore();process.env=previous;
    const failed=results.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
  });
  async function installSecondCamera(){
    const scope={registryId:'resource-b',cameraId:'local-b'},geometry={...projectionA.geometries[0],...scope,geometryId:'geometry-b',geometryRevisionId:'geometry-b-r1'};
    const binding={...projectionA.bindings.find(value=>value.measurementBindingId==='crowd')!,...scope,geometryId:geometry.geometryId,
      measurementBindingId:'crowd-b',bindingRevisionId:'crowd-b-r1'};
    const rule={...projectionA.rules[0],...scope,geometryId:geometry.geometryId,ruleId:'native-rule-b',ruleRevisionId:'native-rule-b-r1',measurementBindingIds:[binding.measurementBindingId]};
    projectionB=MeasurementConfigProjectionV2Schema.parse({...projectionA,...scope,geometries:[geometry],bindings:[binding],rules:[rule],
      geometryRevisionIdByMeasurementBindingId:{'crowd-b':geometry.geometryRevisionId},geometryRevisionIdByRuleId:{'native-rule-b':geometry.geometryRevisionId}});
    await native.projector.project('tenant-a',projectionB);
    native.fence={...native.fence,registryId:scope.registryId,assignmentId:'native-assignment-b',measurementBindingIds:['crowd-b'],publisherId:'native-publisher-b',
      installationRef:'native-installation-b',sourceInstanceId:'native-source-b'};
    const grant={authorityEventId:'native-grant-b',expectedGeneration:0,fence:native.fence};
    await native.writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
    await native.model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',registryId:'resource-b',measurementBindingId:'crowd-b'},
      {$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:'fixture-issued'}});
  }
  async function freshSecond(offset:number,value:number){
    wall=start+offset+50;const fence:MeasurementWorkFence=native.fence,eventId=`second-${randomUUID()}`,binding=projectionB.bindings[0];
    const sample=(at:number)=>({version:1 as const,state:'synchronized' as const,bootId:'11111111-2222-4333-8444-555555555555',realtimeNs:String(BigInt(start+at)*1000000n),
      monotonicBeforeNs:String(BigInt(1000+at)*1000000n),monotonicAfterNs:String(BigInt(1000+at)*1000000n+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000 as const});
    jest.mocked(readKernelClockSample).mockResolvedValueOnce(sample(offset-10)).mockResolvedValueOnce(sample(offset+10));
    const challenge=await native.writer.issueCaptureChallenge('tenant-a',fence.publisherId,{version:1,eventId,registryId:'resource-b',measurementBindingIds:['crowd-b']},fence);
    const at=new Date(start+offset).toISOString(),frame={schemaVersion:2,eventId,sourceInstanceId:fence.sourceInstanceId,sequence:offset,occurredAt:at,emittedAt:at,registryId:'resource-b',
      calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],observations:[{geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,
        bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',measurementKind:'occupancy',occupancy:value}]};
    expect((await native.writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:challenge!.data.nonce,frame},fence)).data.receipt.result).toBe('accepted');
  }
  async function seedTopology(){
    await model(SiteEntity.name).create({tenantId:'tenant-a',id:'site-a',name:'Owned fixture site',status:'active'});
    for(const projection of [projectionA,projectionB]){
      await model(CameraEntity.name).create({tenantId:'tenant-a',id:projection.registryId,siteId:projection.siteId,cameraId:projection.cameraId,agentId:`connector-${projection.registryId}`,
        name:projection.registryId,permitted:true,rtspUrl:'rtsp://fixture.invalid/owned-placeholder'});
      await model(CameraCalibrationEntity.name).create({id:`calibration-${projection.registryId}`,tenantId:'tenant-a',registryId:projection.registryId,siteId:projection.siteId,
        cameraId:projection.cameraId,agentId:`connector-${projection.registryId}`,calibrationVersion:1,status:'published',frame:{width:1280,height:720},
        measurementConfigProjection:projection,createdAt:new Date(wall),updatedAt:new Date(wall)});
      await model(DrawingGeometryRevisionEntity.name).create(projection.geometries[0]);
      for(const binding of projection.bindings)await model(MeasurementBindingRevisionEntity.name).create({tenantId:'tenant-a',registryId:projection.registryId,calibrationVersion:1,
        measurementBindingId:binding.measurementBindingId,bindingRevisionId:binding.bindingRevisionId,geometryRevisionId:member(projection).geometryRevisionId,
        active:true,withdrawn:false,binding,createdBy:'fixture-author',createdAt:new Date(wall)});
      const rule=projection.rules[0];await model(DrawingRuleRevisionEntity.name).create({tenantId:'tenant-a',registryId:projection.registryId,calibrationVersion:1,
        ruleId:rule.ruleId,ruleRevisionId:rule.ruleRevisionId,geometryRevisionId:member(projection).geometryRevisionId,active:true,withdrawn:false,rule,createdBy:'fixture-author',createdAt:new Date(wall)});
    }
  }
  async function opening(projection:MeasurementConfigProjectionV2):Promise<NativePolicyOpening>{
    const row=await native.model('AnalyticsBusinessOutbox').findOne({tenantId:'tenant-a',registryId:projection.registryId,protocol:'rule_milestone_v1','payload.kind':'opened'}).lean();
    if(!row)throw new Error('fixture_native_opening_missing');
    const decision=await native.model('MeasurementRuleDecision').findOne({decisionId:row?.payload.checkpoint.checkpointId}).lean();
    const payload=RuleEpisodeOpenSchema.parse(decision?.originalEffects.effects.find((value:{operation:string})=>value.operation==='open')?.legacyPayload);
    return {milestone:row!.payload,payload,payloadHash:ruleEpisodeHash(payload),incidentId:`fixture-alerts-incident:${payload.episodeId}`,severity:'low',sourceRevision:1};
  }
  function ports(location:PolicyLocationV1):NativePolicyEvidencePorts{
    const historical=new MeasurementRuleImmutableCutReader(native.connection);
    return {readCheckpoint:value=>native.readback.readCheckpoint(value),readEvidencePage:value=>native.readback.readEvidencePage(value),readCountCut:value=>native.readback.readCountCut(value),
      readMilestones:value=>native.readback.readMilestones(value),readSources:value=>native.readback.readSources(value),readCaptureClockReceipt:value=>native.writer.readCaptureClockReceipt(value),
      readImmutableOccurrence:value=>historical.read(value),resolveNamedLocation:async({policy,checkpoint})=>{
        const result=await owner.verify({purpose:'published_policy_membership',tenantId:policy.tenantId,locationId:policy.location.id,siteId:policy.location.siteId,revisionId:policy.location.revision,
          policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),members:location.members,internalToken:process.env.INTERNAL_SERVICE_TOKEN});
        const {proofHash,...proof}=result.data;expect(ruleEpisodeHash(proof)).toBe(proofHash);
        expect(proof.policyHash).toBe(policyHash(policy));expect(proof.revisionId).toBe(policy.location.revision);
        expect(proof.membersDigest).toBe(ruleEpisodeHash([...location.members].sort((a,b)=>a.registryId.localeCompare(b.registryId)||a.geometryId.localeCompare(b.geometryId))));
        return policyLocationFactLocation(location,policy.location,{tenantId:checkpoint.tenantId,siteId:checkpoint.siteId,registryId:checkpoint.registryId,
          geometryId:checkpoint.geometry.id,geometryRevisionId:checkpoint.geometry.revisionId,geometryHash:checkpoint.geometry.hash,calibrationVersion:checkpoint.geometry.calibrationVersion});
      }};
  }
  it('binds two authentic closed sources through the real public sender and owner, then holds removal, foreign scope and current revocation',async()=>{
    await native.fresh(20);await native.fresh(2020,0);await installSecondCamera();await freshSecond(6020,12);await freshSecond(8020,0);await seedTopology();
    const definition={locationId:'east-exit',siteId:'site-a',name:'East Exit',enabled:true,members:[member(projectionA),member(projectionB)]};
    const saved=(await gateway.save({definition,expectedRevision:0,commandId:'joint-location'},'tenant-a',user)).data;
    const current=(await gateway.current({locationId:saved.locationId,revisionId:saved.revisionId},'tenant-a',user)).data.location;expect(current).toEqual(saved);
    const p=policy();p.tenantId='tenant-a';p.effectiveFrom=start-1000;p.location={kind:'named_location',id:saved.locationId,siteId:saved.siteId,revision:saved.revisionId};
    p.selectors=[projectionA,projectionB].map((projection,index)=>({id:`source-${index}`,kind:'rule' as const,sourceId:projection.rules[0].ruleId,domainClass:'operational' as const,registryIds:[projection.registryId],
      ruleRevisions:[projection.rules[0].ruleRevisionId],predicateIndex:0}));
    p.stages=[{id:'high',severity:'high',requires:[],routeRefs:[],condition:{kind:'corroboration',selectorIds:['source-0','source-1'],ordered:true,independent:true,withinMs:120000}}];
    const originalA=await opening(projectionA),originalB=await opening(projectionB),prepare=(location:PolicyLocationV1,selected:ResponsePolicyV1=p)=>
      Promise.all([new NativePolicyEvidenceAdapter(ports(location),()=>wall).prepare(selected,projectionA,originalA),
        new NativePolicyEvidenceAdapter(ports(location),()=>wall).prepare(selected,projectionB,originalB)]);
    const verified=await prepare(saved),facts=verified.flatMap(value=>value.inputs.map(input=>input.fact));
    expect(verified.every(value=>value.closedCuts.length===1&&value.currentHeads.length===0&&value.coverage.size===0)).toBe(true);
    expect(new Set(facts.map(fact=>fact.registryId)).size).toBe(2);expect(facts.every(fact=>fact.status==='closed'&&fact.originalSeverity==='low')).toBe(true);
    const state:CaseState={id:'fixture-location-case',tenantId:p.tenantId,policyId:p.policyId,revision:p.revision,locationKey:locationKey(p.location),openedAt:start,updatedAt:wall,
      status:'active',version:1,facts:[facts[0]],stages:{},registryIds:['resource-a','resource-b'],acknowledged:false,timerGeneration:1};
    expect(evaluateResponsePolicy(p,state,wall).decisions).toEqual([]);
    const strengthened=evaluateResponsePolicy(p,{...state,facts},wall);expect(strengthened.decisions).toHaveLength(1);expect(strengthened.decisions[0].factIds).toHaveLength(2);
    expect(strengthened.state.facts.every(fact=>fact.originalSeverity==='low')).toBe(true);expect(evaluateResponsePolicy(p,strengthened.state,wall).decisions).toEqual([]);
    allowedCameraIds=['resource-a'];
    await expect(gateway.read({locationId:saved.locationId},'tenant-a',user)).rejects.toThrow('policy_location_unavailable');
    await expect(gateway.save({definition:{...definition,members:[member(projectionA)]},expectedRevision:1,commandId:'hidden-member-removal'},'tenant-a',user))
      .rejects.toThrow('policy_location_unavailable');
    allowedCameraIds=['resource-a','resource-b'];
    expect((await gateway.current({locationId:saved.locationId,revisionId:saved.revisionId},'tenant-a',user)).data.location).toEqual(saved);
    await expect(prepare(saved,{...p,tenantId:'foreign'})).rejects.toThrow();
    const membership={purpose:'published_policy_membership',tenantId:'tenant-a',locationId:saved.locationId,siteId:saved.siteId,revisionId:saved.revisionId,
      policyId:p.policyId,policyRevision:p.revision,policyHash:policyHash(p),members:saved.members,internalToken:process.env.INTERNAL_SERVICE_TOKEN};
    await expect(owner.verify({...membership,members:[saved.members[0],{...saved.members[1],registryId:'foreign-camera'}]})).rejects.toThrow('policy_location_unavailable');
    await model(CameraEntity.name).updateOne({tenantId:'tenant-a',id:'resource-b'},{$set:{permitted:false}});
    await expect(prepare(saved)).rejects.toThrow('policy_location_unavailable');
    expect((await new MeasurementRuleImmutableCutReader(native.connection).read({tenantId:'tenant-a',registryId:'resource-b',ruleId:originalB.milestone.ruleId,
      episodeId:originalB.milestone.episodeId,streamGeneration:originalB.milestone.streamGeneration,openingCheckpointHash:originalB.milestone.checkpoint.payloadHash})).data.cut)
      .toEqual(verified[1].closedCuts[0]);
    await model(CameraEntity.name).updateOne({tenantId:'tenant-a',id:'resource-b'},{$set:{permitted:true}});expect(await prepare(saved)).toHaveLength(2);
    await model(DrawingGeometryRevisionEntity.name).updateOne({tenantId:'tenant-a',registryId:'resource-b'},{$set:{geometryHash:'changed-current-geometry'}});
    await expect(prepare(saved)).rejects.toThrow('policy_location_unavailable');
    await model(DrawingGeometryRevisionEntity.name).updateOne({tenantId:'tenant-a',registryId:'resource-b'},{$set:{geometryHash:member(projectionB).geometryHash}});
    const removed=(await gateway.save({definition:{...definition,members:[member(projectionA)]},expectedRevision:1,commandId:'remove-second'},'tenant-a',user)).data;
    expect(removed.revision).toBe(2);await expect(prepare(saved)).rejects.toThrow('policy_location_unavailable');
    const latest=(await gateway.save({definition,expectedRevision:2,commandId:'restore-for-other-guards'},'tenant-a',user)).data;
    const revised={...p,revision:2,location:{...p.location,revision:latest.revisionId}};expect(await prepare(latest,revised)).toHaveLength(2);
    await model(CameraCalibrationEntity.name).create({id:'disabled-successor',tenantId:'tenant-a',registryId:'resource-b',siteId:'site-a',cameraId:'local-b',agentId:'connector-resource-b',
      calibrationVersion:2,status:'disabled',frame:{width:1280,height:720},createdAt:new Date(wall),updatedAt:new Date(wall)});
    await expect(prepare(latest,revised)).rejects.toThrow('policy_location_unavailable');
  },180000);
});
