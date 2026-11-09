// Cloud fixture only. The configured issuer and synchronized kernel samples are explicit boundaries.
// Frames, capture receipts, configured receipts, effects, milestones and all readback pages use real owners.
import {createHash,randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {ConfiguredActionReceiptSchema,ConfiguredActionReadSchema,ConfiguredActionDecisionReadSchema,ConfiguredActionEffectReadSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {ConfiguredActionMilestoneReadSchema} from '@veyviz/contracts/dist/configured-action-milestone-v1';
import {requireInternalServiceToken} from '../../../../analytics/src/domains/internal-auth';
import {CAPTURE_CLOCK_COMMANDS,CaptureClockReceiptReadSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {MeasurementConfigProjectionV2Schema,type MeasurementConfigProjectionV2} from '@veyviz/shared/dist/domain/measurement-v2';
import {MeasurementV2Service} from '../../../../analytics/src/services/measurement-v2.service';
import {MeasurementConfigProjectionService} from '../../../../analytics/src/services/measurement-config-projection.service';
import {MeasurementRuleReadback} from '../../../../analytics/src/services/measurement-v2-rule-readback';
import {MeasurementRuleReadbackController} from '../../../../analytics/src/services/measurement-rule-readback.controller';
import {MeasurementRuleImmutableCutReader} from '../../../../analytics/src/services/measurement-rule-immutable-cut';
import {MeasurementRuleImmutableCutController} from '../../../../analytics/src/services/measurement-rule-immutable-cut.module';
import {RULE_IMMUTABLE_OCCURRENCE_READ} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../../../../analytics/src/models/measurement-v2.model';
import {configuredHandoffOwnerFixture} from '../../../../analytics/src/services/__fixtures__/configured-handoff-owner.fixture';
import {projectionFixture} from '../../../../analytics/src/services/__fixtures__/measurement-config.fixture';
import {CONFIGURED_EVALUATION_CONTRACT,type ConfiguredEvaluationAuthorityPort} from '../../../../analytics/src/services/measurement-v2-configured-authority';
import {readKernelClockSample} from '../../../../analytics/src/services/capture-clock-sample';
import {RuleEpisodeOpenSchema,RuleEpisodeCloseSchema} from '../../dto/rule-episode.dto';

export class NativePolicyRuntimeWriterFixture {
  readonly name=`i4_runtime_native_${randomUUID().replace(/-/g,'')}`;
  connection!:Connection;writer!:MeasurementV2Service;readback!:MeasurementRuleReadback;projector!:MeasurementConfigProjectionService;
  handoff!:Awaited<ReturnType<typeof configuredHandoffOwnerFixture>>;projection!:MeasurementConfigProjectionV2;fence!:MeasurementWorkFence;
  readonly projections=new Map<string,MeasurementConfigProjectionV2>();readonly fences=new Map<string,MeasurementWorkFence>();
  private readonly sequences=new Map<string,number>();
  private rpc!:MeasurementRuleReadbackController;private immutableRpc!:MeasurementRuleImmutableCutController;
  constructor(readonly start:number,private readonly setWall:(wall:number)=>void){}
  model(name:string){return this.connection.model<Record<string,any>>(name);}
  async initialize(uri:string,combinedAny=false,secondRule=false,initialGrantMs=1800000){
    if(!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
    this.connection=await createConnection(uri,{dbName:this.name}).asPromise();
    const config=this.connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    await this.connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)await this.connection.model(name,schema).createIndexes();
    this.projector=new MeasurementConfigProjectionService(config);await this.projector.onModuleInit();
    this.handoff=await configuredHandoffOwnerFixture(uri,this.projector);
    // The nested owner fixture must not replace the caller's shared RPC identity on reopen.
    const callerToken=process.env.INTERNAL_SERVICE_TOKEN,callerTokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    try{await this.handoff.reset();}finally{
      if(callerToken!==undefined||callerTokenFile!==undefined){
        if(callerToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=callerToken;
        if(callerTokenFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=callerTokenFile;
      }
    }
    const raw=projectionFixture(),rule=raw.rules[0];
    this.projection=MeasurementConfigProjectionV2Schema.parse({...raw,
      bindings:raw.bindings.map(binding=>({...binding,currentAnalyticsEnabled:false,historyAnalyticsEnabled:false})),
      rules:[{...rule,ruleId:'native-rule',ruleRevisionId:'native-rule-revision',measurementBindingIds:combinedAny?['crowd','queue']:['crowd'],alertTypeKey:'person_down',
        condition:{operator:combinedAny?'any':'all',predicates:[{predicate:'occupancy_count',purpose:'operational',comparison:'gte',value:10},
          ...(combinedAny?[{predicate:'queue_depth',purpose:'operational',comparison:'gte',value:5}]:[])]},
        evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000}},
        ...(secondRule?[{...rule,ruleId:'other-rule',ruleRevisionId:'other-rule-revision',measurementBindingIds:['crowd'],alertTypeKey:'person_down',
          condition:{operator:'all',predicates:[{predicate:'occupancy_count',purpose:'operational',comparison:'gte',value:20}]},
          evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000}}]:[])],
      geometryRevisionIdByRuleId:{'native-rule':'geometry-rev1',...(secondRule?{'other-rule':'geometry-rev1'}:{})}});
    await this.projector.project('tenant-a',this.projection);
    this.fence={tenantId:'tenant-a',registryId:'resource-a',assignmentId:'native-assignment',measurementBindingIds:combinedAny?['crowd','queue']:['crowd'],publisherId:'native-publisher',
      installationRef:'native-installation',sessionEpoch:1,sourceInstanceId:'native-source',workGeneration:1,state:'active',expiresAt:new Date(this.start+initialGrantMs).toISOString()};
    this.projections.set(this.fence.registryId,this.projection);this.fences.set(this.fence.registryId,this.fence);
    const proof=(registryId:string)=>{const fence=this.fences.get(registryId);if(!fence)throw new Error('fixture_unknown_work');
      return {contractVersion:CONFIGURED_EVALUATION_CONTRACT,capabilityVersion:1 as const,authorityRef:'fixture-issued',fence,
      calibrationVersion:1,projectionSeq:1,expiresAt:fence.expiresAt};};
    const issuer:ConfiguredEvaluationAuthorityPort={issueForAssignment:async request=>proof(request.registryId),resolveCurrent:async request=>proof(request.registryId)};
    this.writer=new MeasurementV2Service(this.connection,issuer);this.readback=new MeasurementRuleReadback(this.connection);
    this.rpc=new MeasurementRuleReadbackController(this.connection);this.immutableRpc=new MeasurementRuleImmutableCutController(new MeasurementRuleImmutableCutReader(this.connection));
    const grant={authorityEventId:'native-work-grant',expectedGeneration:0,fence:this.fence};
    await this.writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
    await this.model('MeasurementWorkFence').updateMany({tenantId:'tenant-a',kind:'binding',registryId:'resource-a',measurementBindingId:{$in:combinedAny?['crowd','queue']:['crowd']}},
      {$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:'fixture-issued'}});
  }
  /** Both registries share the genuine Analytics connection and native pin owner. */
  async addRegistry(registryId:string){
    if(this.fences.has(registryId))throw new Error('fixture_registry_exists');
    const cameraId=`local-${registryId}`,scope={registryId,cameraId};
    const projection=MeasurementConfigProjectionV2Schema.parse({...this.projection,...scope,
      geometries:this.projection.geometries.map(value=>({...value,...scope})),bindings:this.projection.bindings.map(value=>({...value,...scope})),
      rules:this.projection.rules.map(value=>({...value,...scope}))});
    await this.projector.project('tenant-a',projection);
    const fence={...this.fence,registryId,assignmentId:`assignment-${registryId}`,publisherId:`publisher-${registryId}`,
      installationRef:`installation-${registryId}`,sourceInstanceId:`source-${registryId}`};
    this.projections.set(registryId,projection);this.fences.set(registryId,fence);
    const grant={authorityEventId:`work-grant-${registryId}`,expectedGeneration:0,fence};
    await this.writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
    await this.model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',registryId,measurementBindingId:'crowd'},
      {$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:'fixture-issued'}});
    return {projection,fence};
  }
  private sample(offset:number){return {version:1 as const,state:'synchronized' as const,bootId:'11111111-2222-4333-8444-555555555555',
    realtimeNs:String(BigInt(this.start+offset)*1000000n),monotonicBeforeNs:String(BigInt(1000+offset)*1000000n),
    monotonicAfterNs:String(BigInt(1000+offset)*1000000n+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000 as const};}
  async fresh(offset:number,value=12,registryId=this.fence.registryId){return this.freshBinding('crowd',offset,value,registryId);}
  async rotateWork(expiresAt:number){
    const previous=this.fence,next={...previous,workGeneration:previous.workGeneration+1,expiresAt:new Date(expiresAt).toISOString()};
    const grant={authorityEventId:'native-work-grant-next',expectedGeneration:previous.workGeneration,fence:next};
    await this.writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
    this.fence=next;this.fences.set(next.registryId,next);
    await this.model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',registryId:next.registryId,measurementBindingId:'crowd'},
      {$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:'fixture-issued'}});
    return grant;
  }
  async freshBinding(bindingId:'crowd'|'queue',offset:number,value:number,registryId=this.fence.registryId){
    const fence=this.fences.get(registryId),projection=this.projections.get(registryId);if(!fence||!projection)throw new Error('fixture_registry_missing');
    this.setWall(this.start+offset+50);const binding=projection.bindings.find(row=>row.measurementBindingId===bindingId)!,eventId=`native-${randomUUID()}`;
    jest.mocked(readKernelClockSample).mockResolvedValueOnce(this.sample(offset-10)).mockResolvedValueOnce(this.sample(offset+10));
    const challenge=await this.writer.issueCaptureChallenge('tenant-a',fence.publisherId,{version:1,eventId,registryId,measurementBindingIds:[bindingId]},fence);
    const sequence=(this.sequences.get(registryId)??0)+1;this.sequences.set(registryId,sequence);
    const at=new Date(this.start+offset).toISOString(),frame={schemaVersion:2,eventId,sourceInstanceId:fence.sourceInstanceId,sequence,occurredAt:at,emittedAt:at,
      registryId,calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],observations:[{geometryId:binding.geometryId,
        measurementBindingId:bindingId,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',
        ...(bindingId==='crowd'?{measurementKind:'occupancy',occupancy:value}:{measurementKind:'queue_depth',queueDepth:value})}]};
    const result=await this.writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:challenge!.data.nonce,frame},fence);
    expect(result.data.receipt.result).toBe('accepted');return eventId;
  }
  async opening(eventId?:string,registryId=this.fence.registryId){
    const row=await this.model('MeasurementConfiguredAction').findOne({'receipt.effects.operation':'open','receipt.registryId':registryId,
      ...(eventId?{'receipt.frameEventId':eventId}:{})}).sort({_id:1}).lean().exec();
    const stored=ConfiguredActionReceiptSchema.parse(row?.receipt),receipt=ConfiguredActionReceiptSchema.parse((await this.writer.readConfiguredAction({
      tenantId:stored.tenantId,registryId:stored.registryId,actionId:stored.actionId,receiptHash:stored.receiptHash})).data);
    const effect=receipt.effects.find(value=>value.operation==='open')!;
    const request={tenantId:receipt.tenantId,registryId:receipt.registryId,actionId:receipt.actionId,receiptHash:receipt.receiptHash,decisionId:effect.decisionId};
    const milestone=(await this.writer.readConfiguredActionMilestone(request))!.data;
    const decision=await this.model('MeasurementRuleDecision').findOne({decisionId:effect.decisionId}).lean().exec();
    const original=decision?.originalEffects?.effects.find((value:any)=>value.operation==='open');
    return {receipt,milestone,open:RuleEpisodeOpenSchema.parse(original?.legacyPayload)};
  }
  async closeEpisode(offset:number,registryId=this.fence.registryId,ruleId='native-rule'){
    await this.fresh(offset,0,registryId);
    const clearMs=this.projections.get(registryId)!.rules[0].episodePolicy.clearDurationSeconds*1000;
    if(clearMs>0)await this.fresh(offset+clearMs+1,0,registryId);
    const row=await this.model('AnalyticsBusinessOutbox').findOne({protocol:'rule_milestone_v1',registryId,ruleId,'payload.kind':'closed'}).sort({_id:-1}).lean().exec();
    if(!row)throw new Error('fixture_native_close_missing');
    const decision=await this.model('MeasurementRuleDecision').findOne({decisionId:row.payload.checkpoint.checkpointId}).lean().exec();
    const effect=decision?.originalEffects?.effects.find((value:any)=>value.operation==='close');
    return {milestone:row.payload,close:RuleEpisodeCloseSchema.parse(effect?.legacyPayload)};
  }
  // Fail closed on unknown commands; no synthetic complete-page response is possible.
  async read(cmd:string,input:any):Promise<unknown>{
    switch(cmd){
      case 'analytics.measurements.configured-action.read.v1':{const parsed=ConfiguredActionReadSchema.parse(input);requireInternalServiceToken(parsed,'analytics configured action read');
        const {internalToken:_token,...scope}=parsed;return this.writer.readConfiguredAction(scope);}
      case 'analytics.measurements.configured-action.decision.read.v1':{const parsed=ConfiguredActionDecisionReadSchema.parse(input);requireInternalServiceToken(parsed,'analytics configured action decision read');
        const {internalToken:_token,...scope}=parsed;return this.writer.readConfiguredActionDecision(scope);}
      case 'analytics.measurements.configured-action.effect.read.v1':{const parsed=ConfiguredActionEffectReadSchema.parse(input);requireInternalServiceToken(parsed,'analytics configured action effect read');
        const {internalToken:_token,...scope}=parsed;return this.writer.readConfiguredActionEffect(scope);}
      case 'analytics.measurements.configured-action.milestone.read.v1':{const parsed=ConfiguredActionMilestoneReadSchema.parse(input);requireInternalServiceToken(parsed,'analytics configured action milestone read');
        const {internalToken:_token,...scope}=parsed;return this.writer.readConfiguredActionMilestone(scope);}
      case CAPTURE_CLOCK_COMMANDS.read:{const parsed=CaptureClockReceiptReadSchema.parse(input);requireInternalServiceToken(parsed,'analytics capture clock receipt');
        const {internalToken:_token,...scope}=parsed;return this.writer.readCaptureClockReceipt(scope);}
      case 'analytics.rule-readback.checkpoint.v1':return this.rpc.checkpoint(input);
      case 'analytics.rule-readback.evidence.v1':return this.rpc.evidence(input);
      case 'analytics.rule-readback.sources.v1':return this.rpc.sources(input);
      case 'analytics.rule-readback.count-cut.v1':return this.rpc.count(input);
      case 'analytics.rule-readback.milestones.v1':return this.rpc.milestones(input);
      case RULE_IMMUTABLE_OCCURRENCE_READ:return this.immutableRpc.read(input);
      default:throw new Error(`fixture_unknown_native_command:${cmd}`);
    }
  }
  async close(){
    await this.writer?.onModuleDestroy();await this.handoff?.close();
    if(this.connection){try{if(this.connection.name!==this.name||!/^i4_runtime_native_[a-f0-9]{32}$/.test(this.name))throw new Error('fixture_cleanup_scope');await this.connection.dropDatabase();}
      finally{await this.connection.close();}}
  }
}
