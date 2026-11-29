import {RuleMilestoneV1Schema,RULE_MILESTONE_COMMAND} from '@veyviz/contracts/dist/rule-milestone-v1';
import {MeasurementCurrentOutputRequestSchema,MeasurementCurrentOutputResultSchema} from '@veyviz/contracts/dist/measurement-current-output-v1';
import { verifiedRuleCheckpoint } from './measurement-v2-rule-checkpoint';
import { verifiedRuleEffects } from './measurement-v2-rule-effects';
import { enrollConfiguredAction, sealConfiguredAction, configuredRuleBindingAdmitted, verifyConfiguredAction, verifyRetainedConfiguredAction } from './measurement-v2-configured-action';
import {Inject,Injectable,Logger,Optional,ServiceUnavailableException,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {Connection,ClientSession} from 'mongoose';
import {Types} from 'mongoose';
import {createHash,randomUUID} from 'node:crypto';
import {MeasurementWorkInstallSchema,MeasurementWorkFenceSchema,measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementPlanControlInstallSchema,MeasurementPlanControlFenceSchema,MeasurementPlanWorkInstallV2Schema,MeasurementCommercialAuthoritySchema,type MeasurementCommercialAuthority} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {measurementCommissioningAllows,type MeasurementAIPlanCurrentProof} from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import {readFileSync} from 'node:fs';
import Redis from 'ioredis';
import {resolveSecretEnvValue} from '@veyviz/shared/dist/config/secret-env';
import {CanonicalCameraMeasurementFrameV2Schema,MeasurementConfigProjectionV2Schema,MeasurementIngestOutcomeSchema,MEASUREMENT_V2_LIMITS,type CanonicalCameraMeasurementFrameV2,type MeasurementIngestOutcome,type MeasurementRejectReason,type MeasurementConfigProjectionV2,type DrawingRuleRevisionV2,type DrawingRuntimeCommissioningV2} from '@veyviz/shared/dist/domain/measurement-v2';
import {readMeasurementV2Flags,isMeasurementV2EnabledForTenant} from '@veyviz/shared/dist/domain/measurement-v2-flags';
import {MEASUREMENT_V2_DURABLE_MODELS,MEASUREMENT_V2_PURGE_KEYS,MeasurementConfigProjectionEntity} from '../models/measurement-v2.model';
import {evaluateMeasurementRuleCondition,type MeasurementRuleEvidence} from './measurement-v2-evaluator';
import {episodeCloseIntent,episodeOutboxRow,measurementPayloadHash,ruleScheduleActive,firstScheduleEnd} from './measurement-v2-episode';
import {DurableMeasurementOutcomeSchema,MEASUREMENT_STREAM_RETRY_REASONS,MeasurementDeliveryIdentitySchema,type MeasurementDeliveryIdentity,type DurableMeasurementOutcome} from '../measurement-stream/measurement-transport';
import type {BrokerSource} from '../measurement-stream/measurement-stream-authority';
import {CONFIGURED_EVALUATION_AUTHORITY,CONFIGURED_EVALUATION_CONTRACT,resolveConfiguredEvaluation,
  type ConfiguredEvaluationProof,type ConfiguredEvaluationAuthorityPort} from './measurement-v2-configured-authority';
import {processConfiguredRules} from './measurement-v2-rule-processor';
import {MeasurementRuleReadback} from './measurement-v2-rule-readback';
import {recordRuleBoundary} from './measurement-v2-rule-boundaries';
import {materialHistoryBoundary} from './measurement-v2-history-boundary';
import {touchMeasurementTenant,markMeasurementTenantPurged} from './measurement-tenant-fence';
import {validateMeasurementProjection,canonical as canonicalProjection} from './measurement-config-projection.service';
import {CaptureClockChallengeRequestSchema,CaptureClockChallengeSchema,FreshAssignedFrameSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {MeasurementCaptureClock} from './measurement-capture-clock';
import {readKernelClockSample,type KernelClockSample} from './capture-clock-sample';
import {MeasurementRuleActionablePins} from './measurement-rule-actionable-pins';
import {RULE_ACTIONABLE_PIN_COMMANDS,RuleActionableStatusV1Schema,type RuleActionableOwnedOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import type {RuleCheckpointV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import type {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {createInternalTcpClient} from '../common/internal-tcp-client';

class FrameRejection extends Error {constructor(readonly reason:MeasurementRejectReason){super(reason);}}
class FrameConflict extends Error {}
type CaptureContext={nonce:string;receiveSample:KernelClockSample|null};
type FrameAuthorityScope={registryId:string;sourceInstanceId:string;observations:readonly {measurementBindingId?:string}[]};
export type MeasurementAnalyticsReading = {
  id:string; registryId:string; siteId:string; cameraId:string; geometryId:string;
  measurementBindingId:string; measurementKind:string; objectClass:string; intent:string;
  bindingRevisionId?:string; bindingHash?:string; projectionSeq?:number; calibrationVersion?:number;
  enabled:boolean; currentAnalyticsEnabled:boolean; historyAnalyticsEnabled:boolean;
  value:number|null; occurredAt?:number; observation?:Record<string,unknown>; eventId?:string; freshnessThresholdSeconds?:number;
  quality?:'good'|'stale';
};
export type MeasurementAnalyticsHistoryReading = Pick<MeasurementAnalyticsReading,
  'id'|'registryId'|'geometryId'|'measurementBindingId'|'measurementKind'|'objectClass'|'bindingRevisionId'|'bindingHash'|'eventId'> & {
  value:number;occurredAt:number;observation:Record<string,unknown>;
  historyId?:string;siteId?:string;calibrationVersion?:number;projectionSeq?:number;
};
export type MeasurementAnalyticsHistoryPage = {siteId:string;limit:number;after?:{occurredAt:number;id:string}};

function analyticsValue(observation:Record<string,unknown>|undefined):number|null {
  const value=observation?.measurementKind==='occupancy'?observation.occupancy:
    observation?.measurementKind==='queue_depth'?observation.queueDepth:undefined;
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
}
/** Canonical V2 has its own ingress. Legacy AiRuleMeasurementEvent and threshold processing stay intact. */
@Injectable()
export class MeasurementV2Service implements OnModuleInit,OnModuleDestroy {
  private timer?:ReturnType<typeof setInterval>;
  private readonly logger=new Logger(MeasurementV2Service.name);
  private sweepRedis?:Redis;
  private scheduledSweep?:Promise<void>;
  private sweepInFlight?:Promise<void>;
  private sweepCursor?:unknown;
  private lastSweepCompletedAt:number|null=null;
  private lastSweepFailedAt:number|null=null;
  private lastSweepWarningAt=0;
  private rulePinOwner?:MeasurementRuleActionablePins;
  private rulePinAlerts?:ClientProxy;
  constructor(@InjectConnection() private readonly connection:Connection,
    @Optional() @Inject(CONFIGURED_EVALUATION_AUTHORITY) private readonly configuredAuthority?:ConfiguredEvaluationAuthorityPort){}
  private model(name:string){return this.connection.model<Record<string,any>>(name);}
  private actionablePins(){
    return this.rulePinOwner??=new MeasurementRuleActionablePins(this.connection,async scope=>{
      const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
      if(!token)throw new ServiceUnavailableException('measurement_rule_actionable_status_unavailable');
      this.rulePinAlerts??=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST','ALERTS_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT','ALERTS_PORT'],defaultHost:'alerts-service',defaultPort:7001});
      return firstValueFrom(this.rulePinAlerts.send({cmd:RULE_ACTIONABLE_PIN_COMMANDS.status},
        RuleActionableStatusV1Schema.parse({...scope,internalToken:token})).pipe(timeout(5000)));
    });
  }
  acquireRuleActionablePin(operation:RuleActionableOwnedOperationV1,expectedExistingPinHash?:string){
    return this.actionablePins().acquire(operation,(session,owned,heads,history)=>this.authorizeRuleActionablePin(session,owned,heads,history),expectedExistingPinHash);
  }
  releaseRuleActionablePin(input:{tenantId:string;operationId:string;inputHash:string;terminal:'committed'|'aborted'}){
    return this.actionablePins().release(input);
  }
  private async authorizeRuleActionablePin(session:ClientSession,operation:RuleActionableOwnedOperationV1,heads:RuleCheckpointV1[],
    history:import('@veyviz/contracts/dist/measurement-rule-immutable-cut-v1').RuleImmutableOccurrenceEvidenceV1[]=[]){
      const authorizationTime=Date.now();
      let horizon=authorizationTime+5000;
    for(const checkpoint of heads){
      const row=await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId:operation.tenantId,registryId:checkpoint.registryId}).session(session).lean();
      if(!row)throw new ServiceUnavailableException('measurement_rule_actionable_configuration_unavailable');
      const projection=validateMeasurementProjection(operation.tenantId,row.projection);
      const rules=projection.rules.filter(rule=>rule.ruleId===checkpoint.ruleId&&rule.ruleRevisionId===checkpoint.ruleRevisionId&&
        rule.ruleHash===checkpoint.ruleHash&&rule.active&&rule.enabled&&rule.reviewStatus==='approved');
      const rule=rules[0];
        if(rules.length!==1||!rule.evaluationPolicy||!ruleScheduleActive(rule,authorizationTime)||!checkpoint.sources.length||
        projection.siteId!==checkpoint.siteId||projection.projectionSeq!==checkpoint.geometry.projectionSeq||
        projection.calibrationVersion!==checkpoint.geometry.calibrationVersion)
        throw new ServiceUnavailableException('measurement_rule_actionable_configuration_unavailable');
        horizon=Math.min(horizon,firstScheduleEnd(rule,authorizationTime,horizon)??horizon);
      const geometry=projection.geometries.find(value=>value.geometryId===rule.geometryId);
      if(!geometry||geometry.geometryId!==checkpoint.geometry.id||geometry.geometryRevisionId!==checkpoint.geometry.revisionId||
        geometry.geometryHash!==checkpoint.geometry.hash||projection.geometryRevisionIdByRuleId[rule.ruleId]!==geometry.geometryRevisionId)
        throw new ServiceUnavailableException('measurement_rule_actionable_configuration_unavailable');
      for(const source of checkpoint.sources){
        const inbox=await this.model('MeasurementInbox').findOne({tenantId:operation.tenantId,eventId:source.eventId,
          publisherId:source.publisherId,payloadHash:source.payloadHash}).session(session).lean();
        const clock=await this.model('MeasurementCaptureClock').findOne({tenantId:operation.tenantId,eventId:source.eventId}).session(session).lean();
        const action=typeof inbox?.configuredActionId==='string'&&typeof inbox?.configuredActionHash==='string'&&await this.model('MeasurementConfiguredAction').findOne({tenantId:operation.tenantId,registryId:checkpoint.registryId,
          actionId:inbox.configuredActionId,receiptHash:inbox.configuredActionHash}).session(session).lean();
        const accepted=action?verifyConfiguredAction(action.receipt):null;
        if(!inbox?.captureClockReceipt||inbox.outcome?.result!=='accepted'||!clock||!accepted||
          accepted.actionId!==inbox.configuredActionId||accepted.receiptHash!==inbox.configuredActionHash||
          accepted.configuredAuthority.authorityRef!==source.configuredEvaluationAuthorityRef||accepted.configuredAuthority.expiresAt!==source.configuredEvaluationExpiresAt||
          !configuredRuleBindingAdmitted(accepted,inbox.bindingOutcomes,{tenantId:operation.tenantId,registryId:checkpoint.registryId},source))
          throw new ServiceUnavailableException('measurement_rule_actionable_source_unavailable');
        const frame=CanonicalCameraMeasurementFrameV2Schema.parse(inbox.frame),challenge=CaptureClockChallengeSchema.parse(clock.challenge);
        if(frame.registryId!==checkpoint.registryId||challenge.registryId!==checkpoint.registryId||
          frame.sourceInstanceId!==source.sourceInstanceId||frame.sequence!==source.sequence||frame.occurredAt!==source.occurredAt||
          !frame.observations.some(value=>value.measurementBindingId===source.measurementBindingId&&value.bindingRevisionId===source.bindingRevisionId&&
            value.bindingHash===source.bindingHash&&value.geometryId===source.geometryId))
          throw new ServiceUnavailableException('measurement_rule_actionable_source_unavailable');
        const current=await this.model('MeasurementWorkFence').findOne({kind:'binding',tenantId:operation.tenantId,
          registryId:checkpoint.registryId,measurementBindingId:source.measurementBindingId}).session(session).lean();
        const assignment=MeasurementWorkFenceSchema.parse(Object.fromEntries(Object.keys(challenge.fence).map(key=>[key,current?.[key]])));
        if(measurementWorkCanonical(accepted.assignment)!==measurementWorkCanonical(challenge.fence))throw new ServiceUnavailableException('measurement_rule_actionable_source_unavailable');
        await this.fenceMeasurementFrame(operation.tenantId,source.publisherId,frame,assignment,session);
        const currentProjection=await this.currentCaptureProjection(operation.tenantId,checkpoint.registryId,session,frame);
        const receipt=await new MeasurementCaptureClock(this.connection).consume(session,{tenantId:operation.tenantId,
          publisherId:source.publisherId,frame,fence:assignment,projection:currentProjection,nonce:challenge.nonce,receiveSample:null,existingInbox:inbox});
        if(receipt.capturedAt!==Date.parse(source.occurredAt)||receipt.framePayloadHash!==source.payloadHash||
          source.assignmentId!==assignment.assignmentId||source.workGeneration!==assignment.workGeneration||
          source.configuredEvaluationAuthorityRef!==current?.configuredEvaluationAuthorityRef||source.workAuthorityEventId!==current?.authorityEventId)
          throw new ServiceUnavailableException('measurement_rule_actionable_source_unavailable');
        const binding=projection.bindings.find(value=>value.measurementBindingId===source.measurementBindingId&&value.enabled);
        if(!binding||!rule.measurementBindingIds.includes(source.measurementBindingId)||binding.bindingHash!==source.bindingHash||
          binding.bindingRevisionId!==source.bindingRevisionId||projection.geometryRevisionIdByMeasurementBindingId[source.measurementBindingId]!==source.geometryRevisionId)
          throw new ServiceUnavailableException('measurement_rule_actionable_source_unavailable');
        horizon=Math.min(horizon,Date.parse(assignment.expiresAt),Date.parse(source.configuredEvaluationExpiresAt),
          receipt.capturedAt+Math.min(rule.evaluationPolicy.maxAgeMs,binding.freshnessThresholdSeconds*1000));
      }
    }
    for(const evidence of history){
      // Historical captures were authenticated from retained nonce/kernel/source records in this transaction.
      // Requiring their old work assignment to remain active would erase genuine closed occurrences after restart.
      const checkpoint=evidence.closing.checkpoint;
      await this.touchMeasurementPlan(operation.tenantId,session);
      const row=await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId:operation.tenantId,registryId:checkpoint.registryId}).session(session).lean();
      if(!row)throw new ServiceUnavailableException('measurement_rule_actionable_configuration_unavailable');
      const projection=validateMeasurementProjection(operation.tenantId,row.projection),rules=projection.rules.filter(rule=>rule.ruleId===checkpoint.ruleId&&
        rule.ruleRevisionId===checkpoint.ruleRevisionId&&rule.ruleHash===checkpoint.ruleHash&&rule.active&&rule.enabled&&rule.reviewStatus==='approved'),rule=rules[0];
      if(rules.length!==1||!rule.evaluationPolicy||!ruleScheduleActive(rule,authorizationTime)||projection.siteId!==checkpoint.siteId||
        projection.projectionSeq!==checkpoint.geometry.projectionSeq||projection.calibrationVersion!==checkpoint.geometry.calibrationVersion)
        throw new ServiceUnavailableException('measurement_rule_actionable_configuration_unavailable');
      const geometry=projection.geometries.find(value=>value.geometryId===rule.geometryId);
      if(!geometry||geometry.geometryId!==checkpoint.geometry.id||geometry.geometryRevisionId!==checkpoint.geometry.revisionId||
        geometry.geometryHash!==checkpoint.geometry.hash||projection.geometryRevisionIdByRuleId[rule.ruleId]!==geometry.geometryRevisionId||
        rule.measurementBindingIds.some(id=>!projection.bindings.some(binding=>binding.measurementBindingId===id&&binding.enabled&&
          binding.geometryId===geometry.geometryId&&projection.geometryRevisionIdByMeasurementBindingId[id]===geometry.geometryRevisionId)))
        throw new ServiceUnavailableException('measurement_rule_actionable_configuration_unavailable');
      horizon=Math.min(horizon,firstScheduleEnd(rule,authorizationTime,horizon)??horizon);
    }
    return horizon;
  }
  readCommittedRuleCheckpoint(request:unknown){return new MeasurementRuleReadback(this.connection).readCheckpoint(request);}
  readRuleMilestones(request:unknown){return new MeasurementRuleReadback(this.connection).readMilestones(request);}
  readRuleEvidence(request:unknown){return new MeasurementRuleReadback(this.connection).readEvidencePage(request);}
  readRuleSources(request:unknown){return new MeasurementRuleReadback(this.connection).readSources(request);}
  readRuleCountCut(request:unknown){return new MeasurementRuleReadback(this.connection).readCountCut(request);}
  readRuleEffects(request:unknown){return new MeasurementRuleReadback(this.connection).readEffectsPage(request);}
  /** Install the exact tenant-owned commercial generation before acknowledging it. */
  async installMeasurementPlanControl(input:unknown){
    const install=MeasurementPlanControlInstallSchema.parse(input),{payloadHash,...payload}=install,fence=install.fence;
    if(createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')!==payloadHash)throw new Error('Measurement plan authority payload hash mismatch');
    const session=await this.connection.startSession();
    try{
      for(let attempt=0;attempt<4;attempt++){
        try{await session.withTransaction(async()=>{
          await touchMeasurementTenant(this.connection,session,fence.tenantId);
          const model=this.model('MeasurementWorkFence'),filter={kind:'tenant_control',tenantId:fence.tenantId};
          const receiptFilter={kind:'tenant_control_receipt',tenantId:fence.tenantId,authorityEventId:install.authorityEventId};
          const receipt=await model.findOne(receiptFilter).session(session).lean();
          if(receipt&&(receipt.payloadHash!==payloadHash||measurementWorkCanonical(receipt.fence)!==measurementWorkCanonical(fence)))throw new Error('Measurement plan authority event conflict');
          const current=await model.findOne(filter).session(session).lean();
          if(current){
            if(current.planGeneration===0&&current.state==='legacy'){
              if(current.fence!==undefined||current.authorityEventId!==undefined||current.payloadHash!==undefined)throw new Error('Stored measurement plan control invalid');
            }else{
              const previous=MeasurementPlanControlFenceSchema.safeParse(current.fence),stamp=MeasurementCommercialAuthoritySchema.safeParse({version:1,planGeneration:current.planGeneration,authorityEventId:current.authorityEventId,payloadHash:current.payloadHash});
              if(!previous.success||!stamp.success||previous.data.tenantId!==fence.tenantId||previous.data.planGeneration!==stamp.data.planGeneration||previous.data.state!==current.state||
                createHash('sha256').update(measurementWorkCanonical({version:1,authorityEventId:stamp.data.authorityEventId,expectedGeneration:stamp.data.planGeneration-1,fence:previous.data})).digest('hex')!==stamp.data.payloadHash)throw new Error('Stored measurement plan control invalid');
            }
          }
          if(receipt){
            if(!current||current.planGeneration<fence.planGeneration||current.planGeneration===fence.planGeneration&&
              (current.authorityEventId!==install.authorityEventId||current.payloadHash!==payloadHash||measurementWorkCanonical(current.fence)!==measurementWorkCanonical(fence)))
              throw new ServiceUnavailableException('MEASUREMENT_PLAN_CURRENT_PROJECTION_UNAVAILABLE');
            return;
          }
          if((current?.planGeneration??0)!==install.expectedGeneration)throw new Error('Measurement plan generation CAS failed');
          const result=await model.updateOne({...filter,...(current?{_id:current._id,planGeneration:install.expectedGeneration}:{})},
            {$set:{planGeneration:fence.planGeneration,state:fence.state,authorityEventId:install.authorityEventId,payloadHash,fence},$inc:{usageFence:1}},{session,upsert:!current});
          if(current&&result.matchedCount!==1)throw new Error('Measurement plan generation CAS failed');
          await model.create([{...receiptFilter,payloadHash,fence,recordedAt:new Date()}],{session});
        });break;}catch(error){if((error as any).code===11000&&attempt<3)continue;throw error;}
      }
      return {data:{version:1 as const,authorityEventId:install.authorityEventId,payloadHash,fence}};
    }finally{await session.endSession();}
  }
  private validateMeasurementPlan(tenantId:string,current:Record<string,any>|null,expected?:MeasurementCommercialAuthority):MeasurementCommercialAuthority|undefined{
    const marker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    if(marker!==undefined&&marker!=='false'&&marker!=='true')throw new FrameRejection('source_handover_required');
    if(!current||current.planGeneration===0&&current.state==='legacy'){
      if(expected||marker!==undefined&&marker!=='false'||current&&(current.fence!==undefined||current.authorityEventId!==undefined||current.payloadHash!==undefined))throw new FrameRejection('source_handover_required');
      return undefined;
    }
    const stamp=MeasurementCommercialAuthoritySchema.safeParse({version:1,planGeneration:current.planGeneration,authorityEventId:current.authorityEventId,payloadHash:current.payloadHash});
    const fence=MeasurementPlanControlFenceSchema.safeParse(current.fence);
    if(current.state!=='enabled'||!stamp.success||!fence.success||fence.data.tenantId!==tenantId||fence.data.state!=='enabled'||fence.data.planGeneration!==stamp.data.planGeneration||
      createHash('sha256').update(measurementWorkCanonical({version:1,authorityEventId:stamp.data.authorityEventId,expectedGeneration:stamp.data.planGeneration-1,fence:fence.data})).digest('hex')!==stamp.data.payloadHash||
      expected&&measurementWorkCanonical(stamp.data)!==measurementWorkCanonical(expected))throw new FrameRejection('source_handover_required');
    return stamp.data;
  }
  /** This write serializes each frame or active bundle against the tenant control transaction. */
  private async touchMeasurementPlan(tenantId:string,session:ClientSession,expected?:MeasurementCommercialAuthority){
    await touchMeasurementTenant(this.connection,session,tenantId);
    const model=this.model('MeasurementWorkFence'),filter={kind:'tenant_control',tenantId};
    const current=await model.findOne(filter).session(session).lean(),stamp=this.validateMeasurementPlan(tenantId,current,expected);
    if(!stamp){
      // Retained generation-zero tenant row serializes legacy writes with the first plan install.
      const legacy=await model.updateOne({...filter,planGeneration:0,state:'legacy',...(current?{_id:current._id}:{})},
        {$setOnInsert:{...filter,planGeneration:0,state:'legacy'},$inc:{usageFence:1}},{session,upsert:!current});
      if(current&&legacy.matchedCount!==1)throw new FrameRejection('source_handover_required');
      return { stamp: undefined, decision: undefined };
    }
    const result=await model.updateOne({...filter,_id:current!._id,planGeneration:stamp.planGeneration,state:'enabled',authorityEventId:stamp.authorityEventId,payloadHash:stamp.payloadHash},{$inc:{usageFence:1}},{session});
    if(result.matchedCount!==1)throw new FrameRejection('source_handover_required');
    return { stamp, decision: MeasurementPlanControlFenceSchema.parse(current!.fence).decision };
  }

  private commissioningAllows(decision: MeasurementAIPlanCurrentProof | undefined,
    fence: Pick<MeasurementWorkFence,'tenantId'|'registryId'|'publisherId'|'measurementBindingIds'|'expiresAt'>, admission?: string) {
    return admission === 'camera_counting_v1' || !decision || measurementCommissioningAllows(decision, {
      tenantId: fence.tenantId, clientId: fence.publisherId, registryId: fence.registryId,
      measurementBindingIds: fence.measurementBindingIds, expiresAt: fence.expiresAt,
    });
  }

  /** Maintenance can close or mark evidence lost while serializing with tenant withdrawal. */
  private async touchMeasurementMaintenancePlan(tenantId:string,session:ClientSession):Promise<boolean>{
    await touchMeasurementTenant(this.connection,session,tenantId);
    const model=this.model('MeasurementWorkFence'),filter={kind:'tenant_control',tenantId},current=await model.findOne(filter).session(session).lean();
    const marker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    if(marker!==undefined&&marker!=='false'&&marker!=='true')throw new FrameRejection('source_handover_required');
    if(!current||current.planGeneration===0&&current.state==='legacy'){
      await this.touchMeasurementPlan(tenantId,session);return false;
    }
    const stamp=MeasurementCommercialAuthoritySchema.safeParse({version:1,planGeneration:current.planGeneration,authorityEventId:current.authorityEventId,payloadHash:current.payloadHash});
    const fence=MeasurementPlanControlFenceSchema.safeParse(current.fence);
    if(!stamp.success||!fence.success||fence.data.tenantId!==tenantId||fence.data.planGeneration!==stamp.data.planGeneration||fence.data.state!==current.state||
      createHash('sha256').update(measurementWorkCanonical({version:1,authorityEventId:stamp.data.authorityEventId,expectedGeneration:stamp.data.planGeneration-1,fence:fence.data})).digest('hex')!==stamp.data.payloadHash)throw new FrameRejection('source_handover_required');
    const result=await model.updateOne({...filter,_id:current._id,planGeneration:stamp.data.planGeneration,state:fence.data.state,authorityEventId:stamp.data.authorityEventId,payloadHash:stamp.data.payloadHash},{$inc:{usageFence:1}},{session});
    if(result.matchedCount!==1)throw new FrameRejection('source_handover_required');
    return fence.data.state==='disabled';
  }
  /** Private token-authenticated owner projection. One transaction installs the entire immutable bundle. */
  async installMeasurementWork(input:unknown){
    const v2=MeasurementPlanWorkInstallV2Schema.safeParse(input),install=v2.success?v2.data:MeasurementWorkInstallSchema.parse(input),fence=install.fence;
    const {payloadHash,...payload}=install;
    if(createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')!==payloadHash)throw new Error('Measurement authority payload hash mismatch');
    const session=await this.connection.startSession();
    try{
      for(let attempt=0;attempt<4;attempt++){
        try{await session.withTransaction(async()=>{
          await touchMeasurementTenant(this.connection,session,fence.tenantId);
          const model=this.model('MeasurementWorkFence');
          const plan=fence.state==='active'?await this.touchMeasurementPlan(fence.tenantId,session,v2.success?v2.data.commercialAuthority:undefined):undefined;
          const admission = v2.success ? v2.data.admission : undefined;
          if (plan?.stamp && !v2.success) throw new Error('Commercial measurement authority is required');
          if (!this.commissioningAllows(plan?.decision, fence, admission)) throw new FrameRejection('source_handover_required');
          const receiptFilter={kind:'install_receipt',tenantId:fence.tenantId,authorityEventId:install.authorityEventId};
          const receipt=await model.findOne(receiptFilter).session(session).lean();
          if(receipt){
            if(receipt.payloadHash!==payloadHash||measurementWorkCanonical(receipt.fence)!==measurementWorkCanonical(fence))throw new Error('Measurement authority event conflict');
            let bundleIdentity:string|undefined;
            for(const measurementBindingId of fence.measurementBindingIds){
              const current=await model.findOne({kind:'binding',tenantId:fence.tenantId,registryId:fence.registryId,measurementBindingId}).session(session).lean();
              const parsed=MeasurementWorkFenceSchema.safeParse(current&&Object.fromEntries(Object.keys(fence).map(key=>[key,current[key]])));
              if(!current||!parsed.success||parsed.data.workGeneration<fence.workGeneration||parsed.data.assignmentId!==fence.assignmentId||
                measurementWorkCanonical(parsed.data.measurementBindingIds)!==measurementWorkCanonical(fence.measurementBindingIds)||
                typeof current.authorityEventId!=='string'||!/^[a-f0-9]{64}$/.test(current.payloadHash??''))
                throw new ServiceUnavailableException('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
              if(current.commercialAuthority!==undefined&&!MeasurementCommercialAuthoritySchema.safeParse(current.commercialAuthority).success)
                throw new ServiceUnavailableException('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
              const identity=measurementWorkCanonical({fence:parsed.data,authorityEventId:current.authorityEventId,
                payloadHash:current.payloadHash,commercialAuthority:current.commercialAuthority??null,admission:current.admission??null});
              if(bundleIdentity!==undefined&&bundleIdentity!==identity)
                throw new ServiceUnavailableException('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
              bundleIdentity=identity;
              if(parsed.data.workGeneration===fence.workGeneration){
                const exact=current.authorityEventId===install.authorityEventId&&current.payloadHash===payloadHash&&measurementWorkCanonical(parsed.data)===measurementWorkCanonical(fence);
                const renewed=current.authorityEventId!==install.authorityEventId&&parsed.data.state==='active'&&fence.state==='active'&&
                  ['publisherId','installationRef','sessionEpoch','sourceInstanceId'].every(key=>current[key]===(fence as any)[key])&&Date.parse(parsed.data.expiresAt)>Date.parse(fence.expiresAt);
                if((!exact&&!renewed)||v2.success&&measurementWorkCanonical(current.commercialAuthority??null)!==measurementWorkCanonical(v2.data.commercialAuthority)||
                  !v2.success&&current.commercialAuthority!==undefined)
                  throw new ServiceUnavailableException('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
              }
              const touched=await model.updateOne({_id:current._id,workGeneration:current.workGeneration,authorityEventId:current.authorityEventId,payloadHash:current.payloadHash},{$inc:{usageFence:1}},{session});
              if(touched.matchedCount!==1)throw new ServiceUnavailableException('MEASUREMENT_WORK_CURRENT_PROJECTION_UNAVAILABLE');
            }
            return;
          }
          for(const measurementBindingId of fence.measurementBindingIds){
            const filter={kind:'binding',tenantId:fence.tenantId,registryId:fence.registryId,measurementBindingId};
            const current=await model.findOne(filter).session(session).lean();
            const generation=current?.workGeneration??0;
            if(generation!==install.expectedGeneration||
              (generation>0&&fence.workGeneration===generation&&v2.success&&measurementWorkCanonical(current!.commercialAuthority??null)!==measurementWorkCanonical(v2.data.commercialAuthority))||
              (generation>0&&(current!.assignmentId!==fence.assignmentId||measurementWorkCanonical(current!.measurementBindingIds)!==measurementWorkCanonical(fence.measurementBindingIds)))||
              (fence.workGeneration!==generation+1&&!(generation>0&&fence.workGeneration===generation&&fence.state==='active'&&current!.state==='active'&&
                ['publisherId','installationRef','sessionEpoch','sourceInstanceId'].every(key=>current![key]===(fence as any)[key])&&Date.parse(fence.expiresAt)>Date.parse(current!.expiresAt))))throw new Error('Measurement writer generation CAS failed');
            const result=await model.updateOne({...filter,...(current?{_id:current._id,workGeneration:generation}:{})},
              {$set:{...fence,authorityEventId:install.authorityEventId,payloadHash,...(v2.success?{commercialAuthority:v2.data.commercialAuthority}:{}),...(admission?{admission}:{})},$inc:{usageFence:1},
                $unset:{configuredEvaluationAuthorityRef:1,configuredEvaluationContract:1,configuredEvaluationProjectionHash:1,
                  configuredEvaluationProjectionSeq:1,configuredEvaluationExpiresAt:1,...(!v2.success?{commercialAuthority:1}:{}),...(!admission?{admission:1}:{})}},{session,upsert:!current});
            if(current&&result.matchedCount!==1)throw new Error('Measurement writer fence changed');
          }
          if(this.connection.models.MeasurementRuleCheckpoint){
            const heads=await this.model('MeasurementRuleCheckpoint').find({tenantId:fence.tenantId,registryId:fence.registryId,active:true,
              'checkpoint.sources.measurementBindingId':{$in:fence.measurementBindingIds}}).limit(MEASUREMENT_V2_LIMITS.maxProjectionSetSize+1).session(session).lean();
            if(heads.length>MEASUREMENT_V2_LIMITS.maxProjectionSetSize)throw new Error('Configured assignment checkpoint scope exceeds its bound');
            const at=new Date().toISOString();
            for(const head of heads){
              const affected=head.checkpoint?.predicates?.filter((row:any)=>row.bindingIds.some((id:string)=>fence.measurementBindingIds.includes(id)))??[];
              if(affected.length&&affected.every((row:any)=>row.result==='unknown'&&row.run?.reason==='assignment_changed'))continue;
              const checkpoint=await recordRuleBoundary(this.connection,session,head,{occurredAt:at,committedAt:at,reason:'assignment_changed',active:true,boundary:'run_break',
                affectedBindingIds:new Set(fence.measurementBindingIds)});
              if(checkpoint.episodeId)await this.model('RuleEpisode').updateOne({tenantId:fence.tenantId,registryId:fence.registryId,
                ruleId:head.ruleId,episodeId:checkpoint.episodeId,active:true},checkpoint.condition.result==='true'?
                {$set:{phase:'open'},$unset:{clearSince:1,evidenceLostAt:1,evidenceLossDeadline:1}}:
                {$set:{phase:'evidence_lost',evidenceLostAt:Date.parse(at)},$unset:{clearSince:1}},{session});
            }
          }
          await model.create([{...receiptFilter,payloadHash,fence,recordedAt:new Date()}],{session});
        });break;}catch(error){if((error as any).code===11000&&attempt<3)continue;throw error;}
      }
      return {data:{...(v2.success?{version:2 as const,commercialAuthority:v2.data.commercialAuthority,...(v2.data.admission?{admission:v2.data.admission}:{})}:{}),authorityEventId:install.authorityEventId,payloadHash,fence}};
    }finally{await session.endSession();}
  }

  private validateFrameAssignment(tenantId:string,publisherId:string,frame:FrameAuthorityScope,assignment:MeasurementWorkFence|undefined){
    if(assignment&&(assignment.tenantId!==tenantId||assignment.registryId!==frame.registryId||assignment.publisherId!==publisherId||
      assignment.sourceInstanceId!==frame.sourceInstanceId||assignment.state!=='active'||Date.parse(assignment.expiresAt)<=Date.now()))throw new FrameRejection('source_handover_required');
  }
  private validateMeasurementBinding(current:Record<string,any>|null,measurementBindingId:string,assignment:MeasurementWorkFence,commercial?:MeasurementCommercialAuthority,configured?:ConfiguredEvaluationProof){
    if(commercial&&measurementWorkCanonical(current?.commercialAuthority??null)!==measurementWorkCanonical(commercial))throw new FrameRejection('source_handover_required');
    if(configured&&(!current||current.configuredEvaluationAuthorityRef!==configured.authorityRef||
      current.configuredEvaluationContract!==CONFIGURED_EVALUATION_CONTRACT||Date.parse(configured.expiresAt)<=Date.now()))throw new FrameRejection('capability_disabled');
    if(!assignment.measurementBindingIds.includes(measurementBindingId)||!current||current.state!=='active'||Date.parse(current.expiresAt)<=Date.now()||
      measurementWorkCanonical(Object.fromEntries(Object.keys(assignment).map(key=>[key,current[key]])))!==measurementWorkCanonical(assignment))throw new FrameRejection('source_handover_required');
  }
  /** The fence write shares the measurement transaction, including duplicate receipts and legacy bootstrap. */
  private async fenceMeasurementFrame(tenantId:string,publisherId:string,frame:FrameAuthorityScope,assignment:MeasurementWorkFence|undefined,session:ClientSession,configured?:ConfiguredEvaluationProof){
    this.validateFrameAssignment(tenantId,publisherId,frame,assignment);
    const model=this.model('MeasurementWorkFence');
    const { stamp: commercial, decision }=await this.touchMeasurementPlan(tenantId,session);
    if(commercial&&!assignment)throw new FrameRejection('source_handover_required');
    for(const measurementBindingId of [...new Set(frame.observations.map(o=>o.measurementBindingId!))].sort()){
      const filter={kind:'binding',tenantId,registryId:frame.registryId,measurementBindingId};
      const current=await model.findOne(filter).session(session).lean();
      if(assignment){
        if (!this.commissioningAllows(decision, assignment, current?.admission)) throw new FrameRejection('source_handover_required');
        this.validateMeasurementBinding(current,measurementBindingId,assignment,commercial,configured);
        const result=await model.updateOne({...filter,_id:current!._id,workGeneration:assignment.workGeneration,state:'active',expiresAt:current!.expiresAt,
          $expr:{$gt:[{$toDate:'$expiresAt'},'$$NOW']}},{$inc:{usageFence:1}},{session});
        if(result.matchedCount!==1)throw new FrameRejection('source_handover_required');
      }else{
        if(current&&(current.workGeneration??0)>0)throw new FrameRejection('source_handover_required');
        // A retained generation-zero control row fences an initial grant against an in-flight legacy write.
        await model.updateOne({...filter,...(current?{_id:current._id,workGeneration:0}:{})},{$inc:{usageFence:1},$setOnInsert:{...filter,workGeneration:0,state:'legacy'}},{session,upsert:!current});
      }
    }
  }
  async onModuleInit(){
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS){
      const model=this.connection.models[name]??this.connection.model(name,schema);
      if(name!=='MeasurementConfiguredAction') await model.createIndexes();
    }
    const redisUrl=resolveSecretEnvValue({fileKeys:['REDIS_URL_FILE'],valueKeys:['REDIS_URL'],readFile:path=>readFileSync(path,'utf8')});
    if(redisUrl){
      const transportUrl=new URL(redisUrl);transportUrl.pathname='/0';
      this.sweepRedis=new Redis(transportUrl.toString(),{lazyConnect:true,maxRetriesPerRequest:1,commandTimeout:5000});
      this.sweepRedis.on('error',()=>this.sweepFailed());
    }
    this.timer=setInterval(()=>{
      if(this.scheduledSweep)return;
      this.scheduledSweep=this.runScheduledSweep().catch(()=>this.sweepFailed()).finally(()=>{this.scheduledSweep=undefined;});
    },1000);
    this.timer.unref();
  }
  async onModuleDestroy(){if(this.timer)clearInterval(this.timer);await this.scheduledSweep;await this.sweepInFlight;this.sweepRedis?.disconnect();this.rulePinAlerts?.close();}
  /** Internal diagnostics only; customer facts never include transport failure details. */
  episodeSweepHealth(){return {configured:!!this.sweepRedis,lastCompletedAt:this.lastSweepCompletedAt,lastFailedAt:this.lastSweepFailedAt};}
  private sweepFailed(){
    this.lastSweepFailedAt=Date.now();
    if(this.lastSweepFailedAt-this.lastSweepWarningAt>=60_000){
      this.lastSweepWarningAt=this.lastSweepFailedAt;
      this.logger.warn('measurement_episode_sweep_delayed: persisted episodes will retry; check internal Redis health');
    }
  }
  private async runScheduledSweep(){
    if(!this.sweepRedis){this.sweepFailed();return;}
    const key='analytics:measurement-v2:episode-sweep-lease:v1',cursorKey='analytics:measurement-v2:episode-sweep-cursor:v1',token=randomUUID();
    if(await this.sweepRedis.set(key,token,'PX',30_000,'NX')!=='OK')return;
    const renew=async()=>Number(await this.sweepRedis!.eval(
      "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE',KEYS[1],30000) end return 0",1,key,token))===1;
    let leaseValid=true,renewing=false;
    const heartbeat=setInterval(()=>{
      if(renewing)return;renewing=true;
      void renew().then(ok=>{leaseValid=leaseValid&&ok;}).catch(()=>{leaseValid=false;this.sweepFailed();}).finally(()=>{renewing=false;});
    },10000);
    heartbeat.unref();
    try{
      const cursor=await this.sweepRedis.get(cursorKey);
      if(cursor&&!Types.ObjectId.isValid(cursor))throw new Error('Invalid episode sweep cursor');
      this.sweepCursor=cursor?new Types.ObjectId(cursor):undefined;
      await this.sweepEpisodes(Date.now(),async()=>{leaseValid=leaseValid&&await renew();return leaseValid;});
      if(leaseValid){
        const saved=await this.sweepRedis.eval("if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end if ARGV[2] == '' then redis.call('DEL',KEYS[2]) else redis.call('SET',KEYS[2],ARGV[2]) end return 1",2,key,cursorKey,token,this.sweepCursor?String(this.sweepCursor):'');
        if(Number(saved)===1)this.lastSweepCompletedAt=Date.now();
      }
    }
    finally{clearInterval(heartbeat);await this.sweepRedis.eval("if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",1,key,token);}
  }
  capabilities(tenantId:string,exactCrossingConfigured=false,exactCrossingScope?:DrawingRuntimeCommissioningV2['exactCrossingScope']):{data:DrawingRuntimeCommissioningV2}{
    const flags=readMeasurementV2Flags(process.env);
    const admitted=isMeasurementV2EnabledForTenant(flags,tenantId);
    const ruleEvaluationAvailable=admitted&&flags.ruleEngineMode==='active';
    const globalAcquisition=admitted&&(ruleEvaluationAvailable||flags.countOnlyEnabled);
    const scopedCrossing=!globalAcquisition && exactCrossingScope?.boundaryIds.length ? exactCrossingScope : undefined;
    const acquisitionAvailable=globalAcquisition||!!scopedCrossing;
    return {data:{schemaVersion:2,tenantId,evaluatorVersion:'scalar-v2-1',available:ruleEvaluationAvailable,
      acquisitionAvailable,ruleEvaluationAvailable,
      warnings:acquisitionAvailable&&!ruleEvaluationAvailable?['count_only_evaluation_disabled']:[],
      configuredEvaluationGate:this.configuredAuthority?'requires_current_issued_camera_proof':'issued_configured_evaluation_authority_unavailable',
      supportedPredicates:scopedCrossing ? [] : ['queue_depth','occupancy_count'],
      supportedMeasurementKinds:scopedCrossing ? ['line_crossing'] : ['queue_depth','occupancy',...(globalAcquisition&&exactCrossingConfigured?['line_crossing' as const]:[])],
      ...(scopedCrossing ? {exactCrossingScope:scopedCrossing} : {})}};
  }
  /** Read-only snapshot of an owner-committed current output under the supplied current work snapshot. */
  async readCurrentOutput(input:unknown){
    const request=MeasurementCurrentOutputRequestSchema.parse(input),snapshot=request.snapshot,scope=snapshot.data,session=await this.connection.startSession();
    try{return await session.withTransaction(async()=>{
      const tenant=await this.model('MeasurementWorkFence').findOne({kind:'tenant_control',tenantId:scope.tenantId}).session(session).lean();
      const marker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
      if(!tenant||tenant.purgedAt||tenant.state==='disabled'||tenant.state==='purged'||marker!==undefined&&marker!=='true'&&marker!=='false'||
        marker==='true'&&(!tenant||tenant.state!=='enabled')||tenant&&tenant.state!=='enabled'&&tenant.state!=='legacy')throw new ServiceUnavailableException('measurement_current_output_unavailable');
      if(tenant?.state==='legacy'&&(tenant.fence!==undefined||tenant.authorityEventId!==undefined||tenant.payloadHash!==undefined))throw new ServiceUnavailableException('measurement_current_output_unavailable');
      let currentCommercial:MeasurementCommercialAuthority|undefined;
      let decision:MeasurementAIPlanCurrentProof|undefined;
      if(tenant?.state==='enabled'){
        const control=MeasurementPlanControlFenceSchema.safeParse(tenant.fence),stamp=MeasurementCommercialAuthoritySchema.safeParse({version:1,planGeneration:tenant.planGeneration,authorityEventId:tenant.authorityEventId,payloadHash:tenant.payloadHash});
        if(!control.success||!stamp.success||control.data.tenantId!==scope.tenantId||control.data.state!=='enabled'||control.data.planGeneration!==stamp.data.planGeneration||createHash('sha256').update(measurementWorkCanonical({version:1,authorityEventId:stamp.data.authorityEventId,expectedGeneration:stamp.data.planGeneration-1,fence:control.data})).digest('hex')!==stamp.data.payloadHash)throw new ServiceUnavailableException('measurement_current_output_unavailable');
        currentCommercial=stamp.data;
        decision=control.data.decision;
      }
      const flags=readMeasurementV2Flags(process.env);
      if(!isMeasurementV2EnabledForTenant(flags,scope.tenantId)||!(flags.ruleEngineMode==='active'||flags.countOnlyEnabled))throw new ServiceUnavailableException('measurement_current_output_unavailable');
      const row=await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId:scope.tenantId,registryId:scope.registryId}).session(session).lean();
      if(!row||row.activeAvailable===false||row.handoffRequired===true&&row.configHandoff?.phase!=='complete'||row.projectionSeq!==scope.projectionSeq||row.calibrationVersion!==scope.calibrationVersion)throw new ServiceUnavailableException('measurement_current_output_unavailable');
      const projected=MeasurementConfigProjectionV2Schema.safeParse(row.projection);
      if(!projected.success)throw new ServiceUnavailableException('measurement_current_output_unavailable');
      const projection=projected.data,issued=MeasurementConfigProjectionV2Schema.safeParse(request.projection);
      if(!issued.success||canonicalProjection(issued.data)!==canonicalProjection(projection))throw new ServiceUnavailableException('measurement_current_output_unavailable');
      if(createHash('sha256').update(canonicalProjection(projection)).digest('hex')!==row.payloadHash)throw new ServiceUnavailableException('measurement_current_output_unavailable');
      if(projection.tenantId!==scope.tenantId||projection.registryId!==scope.registryId||projection.projectionSeq!==scope.projectionSeq||projection.calibrationVersion!==scope.calibrationVersion)throw new ServiceUnavailableException('measurement_current_output_unavailable');
      const enabled=projection.bindings.filter(binding=>binding.enabled).map(binding=>binding.measurementBindingId).sort();
      if(measurementWorkCanonical(enabled)!==measurementWorkCanonical(scope.measurementBindingIds))throw new ServiceUnavailableException('measurement_current_output_unavailable');
      const workRows=await this.model('MeasurementWorkFence').find({kind:'binding',tenantId:scope.tenantId,registryId:scope.registryId,measurementBindingId:{$in:scope.measurementBindingIds}}).limit(257).maxTimeMS(3000).session(session).lean();
      const currentFilters=projection.bindings.filter(binding=>binding.enabled).map(binding=>({measurementBindingId:binding.measurementBindingId,geometryId:binding.geometryId,measurementKind:binding.measurementKind}));
      const currentRows=currentFilters.length?await this.model('MeasurementCurrentState').find({tenantId:scope.tenantId,registryId:scope.registryId,$or:currentFilters}).limit(257).maxTimeMS(3000).session(session).lean():[];
      if(workRows.length>256||currentRows.length>256)throw new ServiceUnavailableException('measurement_current_output_unavailable');
      const eventIds=[...new Set(currentRows.flatMap(current=>typeof current.sourceEventId==='string'?[current.sourceEventId]:[]))];
      const inboxRows=eventIds.length?await this.model('MeasurementInbox').find({tenantId:scope.tenantId,eventId:{$in:eventIds}}).limit(257).maxTimeMS(3000).session(session).lean():[];
      if(inboxRows.length>256)throw new ServiceUnavailableException('measurement_current_output_unavailable');
      const bindings: Array<{measurementBindingId:string;status:'observed';observedAt:string}|{measurementBindingId:string;status:'unavailable'}>=[];
      for(const id of scope.measurementBindingIds){
        const unavailable={measurementBindingId:id,status:'unavailable' as const};
        const member=scope.assignments.find(a=>a.measurementBindingIds.includes(id));
        const binding=projection.bindings.find(b=>b.measurementBindingId===id&&b.enabled&&b.currentAnalyticsEnabled);
        if(!binding||member?.status!=='active'||member.pendingWriterAck||!member.authority||Date.parse(member.authority.fence.expiresAt)<=Date.now()){bindings.push(unavailable);continue;}
        const authority=member.authority,works=workRows.filter(row=>row.measurementBindingId===id),work=works.length===1?works[0]:undefined;
        if (!this.commissioningAllows(decision, authority.fence, work?.admission)){bindings.push(unavailable);continue;}
        const parsed=MeasurementWorkFenceSchema.safeParse(work&&Object.fromEntries(Object.keys(authority.fence).map(key=>[key,work[key]])));
        if(!work||!parsed.success||work.authorityEventId!==authority.authorityEventId||measurementWorkCanonical(parsed.data)!==measurementWorkCanonical(authority.fence)||measurementWorkCanonical(work.commercialAuthority??null)!==measurementWorkCanonical(currentCommercial??null)){bindings.push(unavailable);continue;}
        const matches=currentRows.filter(row=>row.measurementBindingId===id&&row.geometryId===binding.geometryId&&row.measurementKind===binding.measurementKind),current=matches.length===1?matches[0]:undefined;
        if(!current||current.projectionSeq!==scope.projectionSeq||current.bindingRevisionId!==binding.bindingRevisionId||current.bindingHash!==binding.bindingHash||current.assignmentId!==authority.fence.assignmentId||current.workGeneration!==authority.fence.workGeneration||current.publisherId!==authority.fence.publisherId||current.sourceInstanceId!==authority.fence.sourceInstanceId||current.analyticsEnabled!==true||typeof current.sourceEventId!=='string'||typeof current.sourcePayloadHash!=='string'){bindings.push(unavailable);continue;}
        const receipts=inboxRows.filter(row=>row.eventId===current.sourceEventId&&row.payloadHash===current.sourcePayloadHash&&row.publisherId===authority.fence.publisherId),inbox=receipts.length===1?receipts[0]:undefined;
        const frame=CanonicalCameraMeasurementFrameV2Schema.safeParse(inbox?.frame);
        const outcomes=Array.isArray(inbox?.bindingOutcomes)?inbox.bindingOutcomes.filter((o:{measurementBindingId?:string})=>o.measurementBindingId===id):[];
        if(!inbox||inbox.outcome?.result!=='accepted'||!frame.success||frame.data.eventId!==current.sourceEventId||inbox.outcome.eventId!==current.sourceEventId||frame.data.registryId!==scope.registryId||frame.data.calibrationVersion!==scope.calibrationVersion||frame.data.projectionSeq!==scope.projectionSeq||frame.data.sourceInstanceId!==authority.fence.sourceInstanceId||frame.data.sequence!==current.sequence||Date.parse(frame.data.occurredAt)!==current.occurredAt||!frame.data.observations.some(observation=>observation.measurementBindingId===id&&observation.geometryId===binding.geometryId&&observation.measurementKind===binding.measurementKind&&observation.bindingRevisionId===binding.bindingRevisionId&&observation.bindingHash===binding.bindingHash)||measurementPayloadHash({tenantId:scope.tenantId,publisherId:authority.fence.publisherId,body:frame.data})!==current.sourcePayloadHash||outcomes.length!==1||outcomes[0].status!=='current_applied'||outcomes[0].workGeneration!==authority.fence.workGeneration||!(inbox.acceptedAt instanceof Date)||!Number.isFinite(inbox.acceptedAt.getTime())){bindings.push(unavailable);continue;}
        bindings.push({measurementBindingId:id,status:'observed',observedAt:inbox.acceptedAt.toISOString()});
      }
      return MeasurementCurrentOutputResultSchema.parse({data:{version:1,tenantId:scope.tenantId,registryId:scope.registryId,calibrationVersion:scope.calibrationVersion,projectionSeq:scope.projectionSeq,bindings}});
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});}finally{await session.endSession();}
  }
  /** Read only explicit camera scopes; alert-rule switches never suppress measurement bindings. */
  async readCurrentAnalytics(tenantId:string,registryIds:readonly string[],now=Date.now()):Promise<MeasurementAnalyticsReading[]> {
    return this.readAnalytics(tenantId,registryIds,now,false);
  }
  /** An explicit owner read of the last valid observation, never a promise that it is current. */
  async readLastRecordedAnalytics(tenantId:string,registryIds:readonly string[],now=Date.now()):Promise<MeasurementAnalyticsReading[]> {
    return this.readAnalytics(tenantId,registryIds,now,true);
  }
  private async readAnalytics(tenantId:string,registryIds:readonly string[],now:number,includeLastRecorded:boolean):Promise<MeasurementAnalyticsReading[]> {
    if(!registryIds.length)return [];
    const configurations=await this.model(MeasurementConfigProjectionEntity.name).find({tenantId,registryId:{$in:registryIds}}).lean();
    const states=await this.model('MeasurementCurrentState').find({tenantId,registryId:{$in:registryIds}}).lean();
    const hasAssignedReadings=states.some(row=>row.assignmentId);
    const workModel=this.model('MeasurementWorkFence');
    const [workRows,tenantControl]=hasAssignedReadings?await Promise.all([
      workModel.find({kind:'binding',tenantId,registryId:{$in:registryIds}}).lean(),
      workModel.findOne({kind:'tenant_control',tenantId}).lean(),
    ]):[[],null];
    const workByBinding=new Map(workRows.map(row=>[measurementWorkCanonical([row.registryId,row.measurementBindingId]),row]));
    let planCurrent=true,commercial:MeasurementCommercialAuthority|undefined,decision:MeasurementAIPlanCurrentProof|undefined;
    try {
      commercial=this.validateMeasurementPlan(tenantId,tenantControl);
      if(commercial)decision=MeasurementPlanControlFenceSchema.parse(tenantControl!.fence).decision;
    } catch {planCurrent=false;}
    const flags=readMeasurementV2Flags(process.env);
    const available=isMeasurementV2EnabledForTenant(flags,tenantId)&&(flags.ruleEngineMode==='active'||flags.countOnlyEnabled);
    const readings:MeasurementAnalyticsReading[]=[];
    for(const configuration of configurations){
      if(configuration.activeAvailable===false)continue;
      const p=configuration.projection as MeasurementConfigProjectionV2;
      if(p.tenantId!==tenantId||p.registryId!==configuration.registryId||!registryIds.includes(p.registryId))continue;
      const owned=states.filter(s=>s.tenantId===tenantId&&s.registryId===p.registryId);
      for(const binding of p.bindings){
        if(binding.tenantId!==tenantId||binding.registryId!==p.registryId||binding.siteId!==p.siteId||binding.cameraId!==p.cameraId||binding.calibrationVersion!==p.calibrationVersion)continue;
        if(binding.measurementKind!=='occupancy'&&binding.measurementKind!=='queue_depth')continue;
        const current=owned.find(s=>s.measurementBindingId===binding.measurementBindingId&&s.geometryId===binding.geometryId&&s.measurementKind===binding.measurementKind);
        const exact=current?.projectionSeq===p.projectionSeq&&current.bindingRevisionId===binding.bindingRevisionId&&current.bindingHash===binding.bindingHash;
        const fresh=typeof current?.occurredAt==='number'&&current.occurredAt<=now+120_000&&now-current.occurredAt<=binding.freshnessThresholdSeconds*1000;
        const recorded=typeof current?.occurredAt==='number'&&Number.isFinite(current.occurredAt)&&current.occurredAt<=now;
        const holder=workByBinding.get(measurementWorkCanonical([p.registryId,binding.measurementBindingId]));
        const workCurrent=!current?.assignmentId||!!holder&&planCurrent&&holder.state==='active'&&Date.parse(holder.expiresAt)>now&&
          holder.assignmentId===current.assignmentId&&holder.workGeneration===current.workGeneration&&
          holder.publisherId===current.publisherId&&holder.sourceInstanceId===current.sourceInstanceId&&
          measurementWorkCanonical(holder.commercialAuthority??null)===measurementWorkCanonical(commercial??null)&&
          this.commissioningAllows(decision,{
            tenantId,registryId:p.registryId,publisherId:holder.publisherId,
            measurementBindingIds:holder.measurementBindingIds,expiresAt:holder.expiresAt,
          },holder.admission);
        const visible=available&&binding.enabled&&binding.currentAnalyticsEnabled&&current?.analyticsEnabled===true&&exact&&
          (includeLastRecorded?recorded:fresh&&workCurrent);
        const stored=current?.observation;
        const observation=visible&&stored?.geometryId===binding.geometryId&&stored?.measurementKind===binding.measurementKind&&stored?.objectClass===binding.objectClass&&stored?.measurementBindingId===binding.measurementBindingId&&stored?.bindingRevisionId===binding.bindingRevisionId&&stored?.bindingHash===binding.bindingHash?stored as Record<string,unknown>:undefined;
        readings.push({
          id:`measurement-v2:${encodeURIComponent(p.registryId)}:${encodeURIComponent(binding.measurementBindingId)}`,
          registryId:p.registryId,siteId:p.siteId,cameraId:p.cameraId,geometryId:binding.geometryId,
          measurementBindingId:binding.measurementBindingId,measurementKind:binding.measurementKind,
          objectClass:binding.objectClass,intent:binding.intent,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,
          projectionSeq:p.projectionSeq,calibrationVersion:p.calibrationVersion,enabled:available&&binding.enabled,
          freshnessThresholdSeconds:binding.freshnessThresholdSeconds,
          currentAnalyticsEnabled:binding.currentAnalyticsEnabled,historyAnalyticsEnabled:binding.historyAnalyticsEnabled,
          value:analyticsValue(observation),...(typeof current?.occurredAt==='number'?{occurredAt:current.occurredAt}:{}),...(observation?{observation}:{}),
          ...(includeLastRecorded?{quality:fresh&&workCurrent?'good' as const:'stale' as const}:{}),
        });
      }
      // Withdrawn bindings retain an unavailable identity, never fall back to a legacy current value.
      for(const old of owned){
        if(old.measurementKind!=='occupancy'&&old.measurementKind!=='queue_depth')continue;
        if(p.bindings.some(b=>b.measurementBindingId===old.measurementBindingId)||readings.some(r=>r.registryId===p.registryId&&r.measurementBindingId===old.measurementBindingId))continue;
        readings.push({id:`measurement-v2:${encodeURIComponent(p.registryId)}:${encodeURIComponent(old.measurementBindingId)}`,
          registryId:p.registryId,siteId:p.siteId,cameraId:p.cameraId,geometryId:old.geometryId,
          measurementBindingId:old.measurementBindingId,measurementKind:old.measurementKind,objectClass:old.observation?.objectClass??'',intent:'',
          bindingRevisionId:old.bindingRevisionId,bindingHash:old.bindingHash,enabled:false,currentAnalyticsEnabled:false,historyAnalyticsEnabled:false,value:null});
      }
    }
    return readings;
  }
  async *readAnalyticsHistory(tenantId:string,registryIds:readonly string[],from:number,to:number,unitId?:string,page?:MeasurementAnalyticsHistoryPage):AsyncGenerator<MeasurementAnalyticsHistoryReading> {
    if(!registryIds.length)return;
    const filter:Record<string,unknown>={tenantId,registryId:{$in:registryIds},occurredAt:{$gte:from,$lte:to}};
    if(unitId?.startsWith('measurement-v2:')){
      const parts=unitId.split(':');
      if(parts.length!==3)return;
      try{
        const registryId=decodeURIComponent(parts[1]);
        if(!registryIds.includes(registryId))return;
        filter.registryId=registryId;filter.measurementBindingId=decodeURIComponent(parts[2]);
      }catch{return;}
    }else if(unitId)filter.measurementBindingId=unitId;
    if(page){
      if(!page.siteId||page.siteId!==page.siteId.trim()||Buffer.byteLength(page.siteId)>256||!Number.isSafeInteger(page.limit)||page.limit<1||page.limit>501||
        (page.after&&(!Number.isSafeInteger(page.after.occurredAt)||page.after.occurredAt<from||page.after.occurredAt>to||!/^[a-f0-9]{24}$/i.test(page.after.id))))throw new Error('Invalid analytics history page');
      filter.siteId=page.siteId;filter.measurementKind='occupancy';filter['observation.objectClass']='person';
      filter.$expr={$and:['geometryId','measurementKind','measurementBindingId','bindingRevisionId','bindingHash'].map(key=>({$eq:[`$${key}`,`$observation.${key}`]}))};
      if(page.after)filter.$or=[{occurredAt:{$lt:page.after.occurredAt}},{occurredAt:page.after.occurredAt,_id:{$lt:new Types.ObjectId(page.after.id)}}];
    }
    let query=this.model('MeasurementHistory').find(filter).sort(page?{occurredAt:-1,_id:-1}:{occurredAt:1});
    if(page)query=query.limit(page.limit).maxTimeMS(3000).readConcern('majority');
    const cursor=query.lean().cursor();
    try{for await(const row of cursor){
      const value=analyticsValue(row.observation);
      const id=`measurement-v2:${encodeURIComponent(row.registryId)}:${encodeURIComponent(row.measurementBindingId)}`;
      if(row.tenantId!==tenantId||!registryIds.includes(row.registryId)||(unitId&&id!==unitId&&row.measurementBindingId!==unitId)||value===null||typeof row.occurredAt!=='number'||row.occurredAt<from||row.occurredAt>to||!row.bindingRevisionId||!row.bindingHash||row.observation?.geometryId!==row.geometryId||row.observation?.measurementKind!==row.measurementKind||row.observation?.measurementBindingId!==row.measurementBindingId||row.observation?.bindingRevisionId!==row.bindingRevisionId||row.observation?.bindingHash!==row.bindingHash)continue;
      if(page&&(row.siteId!==page.siteId||row.measurementKind!=='occupancy'||row.observation.objectClass!=='person'||!Types.ObjectId.isValid(String(row._id))))continue;
      // History keeps its original revision/hash, never labels an old sample with today's projection.
      yield {id,registryId:row.registryId,geometryId:row.geometryId,measurementBindingId:row.measurementBindingId,
        measurementKind:row.measurementKind,objectClass:row.observation.objectClass,bindingRevisionId:row.bindingRevisionId,bindingHash:row.bindingHash,
        value,occurredAt:row.occurredAt,observation:row.observation,eventId:row.eventId,
        ...(page?{historyId:String(row._id),siteId:row.siteId,calibrationVersion:row.calibrationVersion,projectionSeq:row.projectionSeq}:{})};
    }}finally{await cursor.close();}
  }
  private async deadLetter(tenantId:string,eventId:string,payloadHash:string,reason:string,delivery?:MeasurementDeliveryIdentity,publisherId?:string,configured?:ConfiguredEvaluationProof,authority?:{frame:CanonicalCameraMeasurementFrameV2;assignment:MeasurementWorkFence}){
    const session=await this.connection.startSession();try{
      await session.withTransaction(async()=>{
        if(authority&&publisherId)await this.fenceMeasurementFrame(tenantId,publisherId,authority.frame,authority.assignment,session,configured);
        else await touchMeasurementTenant(this.connection,session,tenantId);
        await this.model('MeasurementDeadLetter').updateOne({tenantId,eventId,payloadHash,reason},{$setOnInsert:{tenantId,eventId,payloadHash,reason,
          body:{version:1,redacted:true},recordedAt:new Date()}},{upsert:true,session});
        if(delivery&&publisherId){const outcome=reason==='conflict'?{eventId,result:'conflict' as const}:{eventId,result:'rejected' as const,reason:reason as MeasurementRejectReason};
          await this.sealDelivery(session,delivery,tenantId,publisherId,eventId,payloadHash,outcome,configured);}
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
    }finally{await session.endSession();}
  }
  async recordTransportRejection(tenantId:string,publisherId:string,source:BrokerSource,payloadHash:string,
    reason:'schema_invalid'|'frame_too_large',delivery?:MeasurementDeliveryIdentity):Promise<DurableMeasurementOutcome>{
    if(source.tenantId!==tenantId||!publisherId||publisherId.length>200||!/^[a-f0-9]{64}$/.test(payloadHash))
      return {version:1,disposition:'retry',code:'transport_identity_unavailable'};
    if(delivery&&(!MeasurementDeliveryIdentitySchema.safeParse(delivery).success||measurementPayloadHash(delivery.source)!==measurementPayloadHash(source)))
      return {version:1,disposition:'retry',code:'transport_identity_unavailable'};
    const eventId=`transport:${measurementPayloadHash({tenantId,publisherId,source})}`;
    try{await this.deadLetter(tenantId,eventId,payloadHash,reason,delivery,publisherId);}catch{/* Readback is required after an unknown write outcome. */}
    try{
      const session=await this.connection.startSession();
      try{
        const saved=await session.withTransaction(async()=>{await touchMeasurementTenant(this.connection,session,tenantId);
          const saved=!!await this.model('MeasurementDeadLetter').findOne({tenantId,eventId,payloadHash,reason}).session(session).lean();
          if(!saved||!delivery)return saved;
          const row=await this.model('MeasurementDeliveryReceipt').findOne({stream:delivery.stream,cut:delivery.cut,deliveryId:delivery.deliveryId}).session(session).lean();
          return this.deliveryMatches(row,delivery,tenantId,publisherId,eventId,payloadHash,{eventId,result:'rejected',reason});
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if(saved)return {version:1,disposition:'rejection-recorded',receipt:{eventId,result:'rejected',reason}};
      }finally{await session.endSession();}
    }catch{/* The source remains pending. */}
    return {version:1,disposition:'retry',code:'rejection_commit_unconfirmed'};
  }
  private deliveryMatches(row:Record<string,any>|null,identity:MeasurementDeliveryIdentity,tenantId:string,publisherId:string,eventId:string,payloadHash:string,canonicalOutcome?:MeasurementIngestOutcome){
    const parsed=MeasurementIngestOutcomeSchema.safeParse(row?.outcome);
    return !!row&&parsed.success&&row.tenantId===tenantId&&row.publisherId===publisherId&&row.eventId===eventId&&row.payloadHash===payloadHash&&
      measurementPayloadHash(row.identity)===measurementPayloadHash(identity)&&['accepted','duplicate','rejected','conflict'].includes(row.outcome?.result)&&row.outcome?.eventId===eventId&&
      (!canonicalOutcome||measurementPayloadHash({...row.outcome,result:row.outcome.result==='duplicate'?'accepted':row.outcome.result})===measurementPayloadHash({...canonicalOutcome,result:canonicalOutcome.result==='duplicate'?'accepted':canonicalOutcome.result}));
  }
  private async sealDelivery(session:ClientSession,identity:MeasurementDeliveryIdentity,tenantId:string,publisherId:string,eventId:string,payloadHash:string,outcome:MeasurementIngestOutcome,configured?:ConfiguredEvaluationProof){
    const parsed=MeasurementDeliveryIdentitySchema.parse(identity);
    if(parsed.source.tenantId!==tenantId)throw new Error('measurement_delivery_identity_conflict');
    const model=this.model('MeasurementDeliveryReceipt'),key={stream:parsed.stream,cut:parsed.cut,deliveryId:parsed.deliveryId};
    const existing=await model.findOne(key).session(session).lean();
    if(existing){if(!this.deliveryMatches(existing,parsed,tenantId,publisherId,eventId,payloadHash,outcome)||existing.configuredAuthorityRef!==configured?.authorityRef)throw new Error('measurement_delivery_identity_conflict');return;}
    await model.create([{...key,tenantId,identity:parsed,publisherId,eventId,payloadHash,outcome,...(configured?{configuredAuthorityRef:configured.authorityRef}:{}),recordedAt:new Date()}],{session});
  }
  /** Snapshot-only proof for cleanup; never invokes the writer or changes a fence. */
  async verifyDelivery(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown,identity:MeasurementDeliveryIdentity):Promise<boolean>{
    try{
      const frame=CanonicalCameraMeasurementFrameV2Schema.parse(input),assignment=MeasurementWorkFenceSchema.parse(trustedAssignment),delivery=MeasurementDeliveryIdentitySchema.parse(identity);
      if(delivery.source.tenantId!==tenantId)return false;
      const flags=readMeasurementV2Flags(process.env);
      if(!isMeasurementV2EnabledForTenant(flags,tenantId)||(flags.ruleEngineMode!=='active'&&!flags.countOnlyEnabled))return false;
      const key={stream:delivery.stream,cut:delivery.cut,deliveryId:delivery.deliveryId};
      const retainedDelivery=await this.model('MeasurementDeliveryReceipt').findOne(key).readConcern('majority').lean();
      if(!retainedDelivery)return false;
      let configured:ConfiguredEvaluationProof|undefined;
      if(flags.ruleEngineMode==='active'){
        const row=await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId,registryId:frame.registryId}).readConcern('majority').lean();
        if(row){
          if(row.activeAvailable===false||row.handoffRequired===true&&row.configHandoff?.phase!=='complete')return false;
          const projection=validateMeasurementProjection(tenantId,row.projection);
          if(row.payloadHash!==createHash('sha256').update(canonicalProjection(projection)).digest('hex')||row.projectionSeq!==projection.projectionSeq||projection.registryId!==frame.registryId)return false;
          const eligible=projection.projectionSeq===frame.projectionSeq&&projection.calibrationVersion===frame.calibrationVersion&&projection.rules.some(rule=>rule.active&&rule.enabled&&rule.reviewStatus==='approved'&&!!rule.evaluationPolicy&&rule.measurementBindingIds.some(id=>assignment.measurementBindingIds.includes(id)));
          if(eligible){
            if(!retainedDelivery.configuredAuthorityRef||!this.configuredAuthority?.inspectForAssignment)return false;
            configured=await this.configuredAuthority.inspectForAssignment({tenantId,registryId:frame.registryId,publisherId,fence:assignment,calibrationVersion:frame.calibrationVersion,projectionSeq:frame.projectionSeq!},retainedDelivery.configuredAuthorityRef);
          }
        }
      }
      if((configured?.authorityRef??undefined)!==(retainedDelivery.configuredAuthorityRef??undefined))return false;
      const session=await this.connection.startSession();
      try{
        const result=await session.withTransaction(async()=>{
          this.validateFrameAssignment(tenantId,publisherId,frame,assignment);
          const model=this.model('MeasurementWorkFence'),control=await model.findOne({kind:'tenant_control',tenantId}).session(session).lean();
          if(!control||control.purgedAt)return false;
          const commercial=this.validateMeasurementPlan(tenantId,control);
          const decision=commercial ? MeasurementPlanControlFenceSchema.parse(control.fence).decision : undefined;
          const configRow=configured?await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId,registryId:frame.registryId}).session(session).lean():undefined;
          if(configured&&(!configRow||configRow.activeAvailable===false||configRow.handoffRequired===true&&configRow.configHandoff?.phase!=='complete'||
            configRow.projectionSeq!==frame.projectionSeq||configRow.payloadHash!==createHash('sha256').update(canonicalProjection(validateMeasurementProjection(tenantId,configRow.projection))).digest('hex')))return false;
          for(const measurementBindingId of [...new Set(frame.observations.map(o=>o.measurementBindingId!))].sort()){
            const current=await model.findOne({kind:'binding',tenantId,registryId:frame.registryId,measurementBindingId}).session(session).lean();
            if (!this.commissioningAllows(decision, assignment, current?.admission)) return false;
            this.validateMeasurementBinding(current,measurementBindingId,assignment,commercial,configured);
            if(configured&&(current?.configuredEvaluationProjectionHash!==configRow?.payloadHash||current?.configuredEvaluationProjectionSeq!==frame.projectionSeq||current?.configuredEvaluationExpiresAt!==assignment.expiresAt))return false;
          }
          const payloadHash=measurementPayloadHash({tenantId,publisherId,body:frame});
          const inbox=await this.model('MeasurementInbox').findOne({tenantId,eventId:frame.eventId,publisherId,payloadHash}).session(session).lean();
          const row=await this.model('MeasurementDeliveryReceipt').findOne({stream:delivery.stream,cut:delivery.cut,deliveryId:delivery.deliveryId}).session(session).lean();
          if(!row||row.configuredAuthorityRef!==retainedDelivery.configuredAuthorityRef)return false;
          if(row.outcome?.result==='rejected'||row.outcome?.result==='conflict'){
            const reason=row.outcome.result==='conflict'?'conflict':row.outcome.reason;
            if(typeof reason!=='string'||MEASUREMENT_STREAM_RETRY_REASONS.has(reason)||!this.deliveryMatches(row,delivery,tenantId,publisherId,frame.eventId,payloadHash,row.outcome))return false;
            return !!await this.model('MeasurementDeadLetter').findOne({tenantId,eventId:frame.eventId,payloadHash,reason}).session(session).lean();
          }
          const canonical=MeasurementIngestOutcomeSchema.safeParse(inbox?.outcome);
          if(!inbox?.frame||!canonical.success||canonical.data.result!=='accepted'||canonical.data.eventId!==frame.eventId||
            measurementPayloadHash({tenantId,publisherId,body:inbox.frame})!==payloadHash||
            !this.deliveryMatches(row,delivery,tenantId,publisherId,frame.eventId,payloadHash,canonical.data))return false;
          if(inbox.configuredActionId||inbox.configuredActionHash){
            if(!inbox.configuredActionId||!inbox.configuredActionHash)return false;
            const action=await this.model('MeasurementConfiguredAction').findOne({tenantId,registryId:frame.registryId,actionId:inbox.configuredActionId,receiptHash:inbox.configuredActionHash}).session(session).lean();
            if(!action)return false;const sealed=verifyConfiguredAction(action.receipt);
            if(sealed.framePayloadHash!==payloadHash)return false;await verifyRetainedConfiguredAction(this.connection,session,sealed);
          }
          return true;
        },{readConcern:{level:'snapshot'}});
        return result===true;
      }finally{await session.endSession();}
    }catch{return false;}
  }
  /** Broker completion is separate from the unchanged public V2 receipt. */
  async submitDurable(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown,delivery?:MeasurementDeliveryIdentity):Promise<DurableMeasurementOutcome>{
    const frame=CanonicalCameraMeasurementFrameV2Schema.safeParse(input),assignment=MeasurementWorkFenceSchema.safeParse(trustedAssignment);
    if(!frame.success||!assignment.success)return this.readDurable(tenantId,publisherId,input,trustedAssignment);
    try{
      if(delivery){
        if(!MeasurementDeliveryIdentitySchema.safeParse(delivery).success||delivery.source.tenantId!==tenantId)return {version:1,disposition:'retry',code:'transport_authority_unavailable'};
        if(await this.verifyDelivery(tenantId,publisherId,frame.data,assignment.data,delivery)){
          const row=await this.model('MeasurementDeliveryReceipt').findOne({stream:delivery.stream,cut:delivery.cut,deliveryId:delivery.deliveryId}).readConcern('majority').lean();
          const payloadHash=measurementPayloadHash({tenantId,publisherId,body:frame.data});
          if(!this.deliveryMatches(row,delivery,tenantId,publisherId,frame.data.eventId,payloadHash))return {version:1,disposition:'retry',code:'delivery_receipt_unconfirmed'};
          const original=MeasurementIngestOutcomeSchema.parse(row!.outcome);
          if(original.result==='accepted'||original.result==='duplicate')return DurableMeasurementOutcomeSchema.parse({version:1,disposition:'duplicate-committed',receipt:{...original,result:'duplicate'}});
          return DurableMeasurementOutcomeSchema.parse({version:1,disposition:original.result==='conflict'?'conflict-recorded':'rejection-recorded',receipt:original});
        }
      }
      const configured=await this.selectConfiguredAssignment(tenantId,publisherId,frame.data,assignment.data);
      return this.readDurable(tenantId,publisherId,frame.data,assignment.data,configured,delivery);
    }catch{return {version:1,disposition:'retry',code:'configured_authority_unavailable'};}
  }
  private async readDurable(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown,configured?:ConfiguredEvaluationProof,delivery?:MeasurementDeliveryIdentity):Promise<DurableMeasurementOutcome>{
    const parsed=CanonicalCameraMeasurementFrameV2Schema.safeParse(input),assigned=MeasurementWorkFenceSchema.safeParse(trustedAssignment);
    if(!parsed.success||!assigned.success)return {version:1,disposition:'retry',code:'transport_authority_unavailable'};
    const frame=parsed.data,assignment=assigned.data,payloadHash=measurementPayloadHash({tenantId,publisherId,body:frame});
    let receipt:MeasurementIngestOutcome|undefined;
    try{receipt=(await this.writeFrame(tenantId,publisherId,frame,assignment,configured,undefined,delivery)).data;}catch{/* The committed receipt below decides an unknown outcome. */}
    if(receipt?.result==='rejected'&&MEASUREMENT_STREAM_RETRY_REASONS.has(receipt.reason!))return {version:1,disposition:'retry',code:receipt.reason!};
    let session:ClientSession|undefined;
    try{
      session=await this.connection.startSession();
      const result=await session.withTransaction(async()=>{
        await this.fenceMeasurementFrame(tenantId,publisherId,frame,assignment,session!,configured);
        const retained=await this.model('MeasurementInbox').findOne({tenantId,eventId:frame.eventId,payloadHash,publisherId}).session(session!).lean();
        if(retained){
          if(delivery){const row=await this.model('MeasurementDeliveryReceipt').findOne({stream:delivery.stream,cut:delivery.cut,deliveryId:delivery.deliveryId}).session(session!).lean();
            if(row?.configuredAuthorityRef!==configured?.authorityRef||!this.deliveryMatches(row,delivery,tenantId,publisherId,frame.eventId,payloadHash,retained.outcome))return {version:1 as const,disposition:'retry' as const,code:'delivery_receipt_unconfirmed' as const};}
          if(configured){
            if(!retained.configuredActionId||!retained.configuredActionHash)return {version:1 as const,disposition:'retry' as const,code:'owner_commit_unconfirmed' as const};
            const action=await this.model('MeasurementConfiguredAction').findOne({tenantId,registryId:frame.registryId,actionId:retained.configuredActionId,receiptHash:retained.configuredActionHash}).session(session!).lean();
            if(!action)return {version:1 as const,disposition:'retry' as const,code:'owner_commit_unconfirmed' as const};
            const sealed=verifyConfiguredAction(action.receipt);
            if(sealed.framePayloadHash!==payloadHash)return {version:1 as const,disposition:'retry' as const,code:'owner_commit_unconfirmed' as const};
            await verifyRetainedConfiguredAction(this.connection,session!,sealed);
          }
          const duplicate=receipt?.result==='duplicate';
          return DurableMeasurementOutcomeSchema.parse({version:1,disposition:duplicate?'duplicate-committed':'committed',
            receipt:{...retained.outcome,result:duplicate?'duplicate':'accepted'}});
        }
        if(receipt?.result==='conflict'||receipt?.result==='rejected'){
          const reason=receipt.result==='conflict'?'conflict':receipt.reason!;
          const rejected=await this.model('MeasurementDeadLetter').findOne({tenantId,eventId:frame.eventId,payloadHash,reason}).session(session!).lean();
          if(rejected){if(delivery){const row=await this.model('MeasurementDeliveryReceipt').findOne({stream:delivery.stream,cut:delivery.cut,deliveryId:delivery.deliveryId}).session(session!).lean();
            if(row?.configuredAuthorityRef!==configured?.authorityRef||!this.deliveryMatches(row,delivery,tenantId,publisherId,frame.eventId,payloadHash,receipt))return {version:1 as const,disposition:'retry' as const,code:'delivery_receipt_unconfirmed' as const};}
            return DurableMeasurementOutcomeSchema.parse({version:1,
            disposition:receipt.result==='conflict'?'conflict-recorded':'rejection-recorded',receipt});
          }
        }
        return {version:1 as const,disposition:'retry' as const,code:'owner_commit_unconfirmed'};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      return result??{version:1,disposition:'retry',code:'owner_commit_unconfirmed'};
    }catch(error){return {version:1,disposition:'retry',code:error instanceof FrameRejection?error.reason:'owner_commit_unconfirmed'};}
    finally{await session?.endSession();}
  }
  private async currentCaptureProjection(tenantId:string,registryId:string,session:ClientSession,
    expected?:CanonicalCameraMeasurementFrameV2,bindingIds?:readonly string[]){
    const row=await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId,registryId}).session(session).lean();
    if(!row||row.activeAvailable===false||row.handoffRequired===true&&row.configHandoff?.phase!=='complete')
      throw new ServiceUnavailableException('capture_clock_configuration_unavailable');
    const projection=validateMeasurementProjection(tenantId,row.projection);
    const ids=bindingIds??expected?.observations.map(value=>value.measurementBindingId!)??[];
    if(projection.registryId!==registryId||row.projectionSeq!==projection.projectionSeq||
      row.calibrationVersion!==projection.calibrationVersion||
      row.payloadHash!==createHash('sha256').update(canonicalProjection(projection)).digest('hex')||
      expected&&(projection.projectionSeq!==expected.projectionSeq||projection.calibrationVersion!==expected.calibrationVersion)||
      !ids.length||ids.some(id=>!projection.bindings.some(binding=>binding.measurementBindingId===id&&binding.enabled)))
      throw new ServiceUnavailableException('capture_clock_configuration_unavailable');
    const result=await this.model(MeasurementConfigProjectionEntity.name).updateOne({_id:row._id,tenantId,registryId,
      projectionSeq:projection.projectionSeq,payloadHash:row.payloadHash},{$inc:{executionFence:1}},{session});
    if(result.matchedCount!==1)throw new ServiceUnavailableException('capture_clock_configuration_unavailable');
    return {projectionSeq:projection.projectionSeq,payloadHash:row.payloadHash as string,calibrationVersion:projection.calibrationVersion};
  }
  async issueCaptureChallenge(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown){
    const request=CaptureClockChallengeRequestSchema.parse(input),fence=MeasurementWorkFenceSchema.parse(trustedAssignment);
    return new MeasurementCaptureClock(this.connection).issue(tenantId,publisherId,request,fence,async session=>{
      await this.fenceMeasurementFrame(tenantId,publisherId,{registryId:request.registryId,sourceInstanceId:fence.sourceInstanceId,
        observations:request.measurementBindingIds.map(measurementBindingId=>({measurementBindingId}))},fence,session);
      return this.currentCaptureProjection(tenantId,request.registryId,session,undefined,request.measurementBindingIds);
    });
  }
  async submitFreshAssigned(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown){
    const request=FreshAssignedFrameSchema.parse(input),frame=CanonicalCameraMeasurementFrameV2Schema.parse(request.frame);
    const assignment=MeasurementWorkFenceSchema.parse(trustedAssignment);
    const existing=await this.model('MeasurementInbox').findOne({tenantId,eventId:frame.eventId}).readConcern('majority').lean();
    // Lost-ACK readback uses the immutable original receipt, even when this host cannot sample its clock.
    const receiveSample=existing?null:await readKernelClockSample();
    return this.submitAssigned(tenantId,publisherId,frame,assignment,{nonce:request.nonce,receiveSample});
  }
  async readCaptureClockReceipt(input:{tenantId:string;publisherId:string;registryId:string;eventId:string;framePayloadHash:string}){
    const session=await this.connection.startSession();
    try{return await session.withTransaction(async()=>{
      const inbox=await this.model('MeasurementInbox').findOne({tenantId:input.tenantId,eventId:input.eventId,
        publisherId:input.publisherId,payloadHash:input.framePayloadHash}).session(session).lean();
      const nonce=await this.model('MeasurementCaptureClock').findOne({tenantId:input.tenantId,eventId:input.eventId}).session(session).lean();
      if(!inbox?.captureClockReceipt||!nonce)throw new ServiceUnavailableException('capture_clock_receipt_unavailable');
      const frame=CanonicalCameraMeasurementFrameV2Schema.parse(inbox.frame),challenge=CaptureClockChallengeSchema.parse(nonce.challenge);
      if(frame.registryId!==input.registryId||challenge.registryId!==input.registryId)
        throw new ServiceUnavailableException('capture_clock_receipt_unavailable');
      const current=await this.model('MeasurementWorkFence').findOne({kind:'binding',tenantId:input.tenantId,
        registryId:input.registryId,measurementBindingId:frame.observations[0].measurementBindingId}).session(session).lean();
      const assignment=MeasurementWorkFenceSchema.parse(Object.fromEntries(Object.keys(challenge.fence).map(key=>[key,current?.[key]])));
      await this.fenceMeasurementFrame(input.tenantId,input.publisherId,frame,assignment,session);
      const receipt=await new MeasurementCaptureClock(this.connection).consume(session,{tenantId:input.tenantId,
        publisherId:input.publisherId,frame,fence:assignment,projection:await this.currentCaptureProjection(input.tenantId,input.registryId,session,frame),
        nonce:challenge.nonce,receiveSample:null,existingInbox:inbox});
      return {data:receipt};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
  }
  /** Negotiated internal response; the legacy V2 receipt and frame hash remain byte-shape compatible. */
  async submitAssigned(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown,capture?:CaptureContext){
    const checked=MeasurementWorkFenceSchema.safeParse(trustedAssignment);
    if(!checked.success || checked.data.tenantId!==tenantId || checked.data.publisherId!==publisherId ||
      checked.data.state!=='active' || Date.parse(checked.data.expiresAt)<=Date.now() ||
      (input && typeof input==='object' && 'registryId' in input && input.registryId!==checked.data.registryId))
      throw new ServiceUnavailableException('Current assignment authority unavailable');
    const assignment=checked.data;
    const scope={tenantId:assignment.tenantId,registryId:assignment.registryId,assignmentId:assignment.assignmentId,
      workGeneration:assignment.workGeneration,publisherId:assignment.publisherId};
    const frame=CanonicalCameraMeasurementFrameV2Schema.safeParse(input);
    const configured=frame.success?await this.selectConfiguredAssignment(tenantId,publisherId,frame.data,assignment):undefined;
    const receipt=capture||configured&&frame.success?await this.writeFrame(tenantId,publisherId,input,assignment,configured,capture):await this.submit(tenantId,publisherId,input,assignment);
    let bindings:unknown[]=[];
    if(receipt.data.result==='accepted'||receipt.data.result==='duplicate'){
      const parsed=CanonicalCameraMeasurementFrameV2Schema.parse(input),payloadHash=measurementPayloadHash({tenantId,publisherId,body:parsed});
      const retained=await this.model('MeasurementInbox').findOne({tenantId,eventId:receipt.data.eventId,publisherId,payloadHash}).lean();
      if(!retained||!Array.isArray(retained.bindingOutcomes))throw new Error('Committed binding outcomes are unavailable');
      bindings=retained.bindingOutcomes;
    }
    return {data:{scope,receipt:receipt.data,bindings}};
  }
  async submit(tenantId:string,publisherId:string,input:unknown,trustedAssignment?:unknown):Promise<{data:MeasurementIngestOutcome}>{
    return this.writeFrame(tenantId,publisherId,input,trustedAssignment);
  }
  /** Selection uses current owner projection and assignment, never caller frame metadata. */
  private async selectConfiguredAssignment(tenantId:string,publisherId:string,frame:CanonicalCameraMeasurementFrameV2,assignment:MeasurementWorkFence):Promise<ConfiguredEvaluationProof|undefined>{
    // Preserve the original rejection path without issuing authority for a mismatched frame.
    if((frame.tenantId!==undefined&&frame.tenantId!==tenantId)||frame.sourceInstanceId!==assignment.sourceInstanceId)return undefined;
    if(assignment.tenantId!==tenantId||assignment.publisherId!==publisherId||assignment.registryId!==frame.registryId||
      assignment.state!=='active'||Date.parse(assignment.expiresAt)<=Date.now())throw new ServiceUnavailableException('Current assignment authority unavailable');
    const flags=readMeasurementV2Flags(process.env);
    if(!isMeasurementV2EnabledForTenant(flags,tenantId)||flags.ruleEngineMode!=='active')return undefined;
    const row=await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId,registryId:assignment.registryId}).readConcern('majority').lean();
    // The existing write path owns missing/stale configuration rejection; do not fabricate a configured grant.
    if(!row)return undefined;
    if(row.activeAvailable===false||row.handoffRequired===true&&row.configHandoff?.phase!=='complete')
      throw new ServiceUnavailableException('Current measurement projection handoff unavailable');
    const projection=validateMeasurementProjection(tenantId,row.projection);
    if(row.payloadHash!==createHash('sha256').update(canonicalProjection(projection)).digest('hex')||
      row.projectionSeq!==projection.projectionSeq||projection.registryId!==assignment.registryId)
      throw new ServiceUnavailableException('Current measurement projection unavailable');
    if(projection.projectionSeq!==frame.projectionSeq||projection.calibrationVersion!==frame.calibrationVersion)return undefined;
    const enabled=projection.rules.some(rule=>rule.active&&rule.enabled&&rule.reviewStatus==='approved'&&!!rule.evaluationPolicy&&
      rule.measurementBindingIds.some(id=>assignment.measurementBindingIds.includes(id)));
    if(!enabled)return undefined;
    const issuer=this.configuredAuthority;
    if(!issuer?.issueForAssignment)throw new ServiceUnavailableException('configured_evaluation_issued_authority_unavailable');
    const issued=await issuer.issueForAssignment({tenantId,registryId:assignment.registryId,publisherId,fence:assignment,
      calibrationVersion:projection.calibrationVersion,projectionSeq:projection.projectionSeq});
    return resolveConfiguredEvaluation(issuer,tenantId,publisherId,frame,assignment,
      {contractVersion:CONFIGURED_EVALUATION_CONTRACT,authorityRef:issued.authorityRef});
  }

  /** New owner-only seam; old HTTP/broker adapters never select this through body metadata. */
  async submitConfigured(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown,context:unknown):Promise<{data:MeasurementIngestOutcome}>{
    const frame=CanonicalCameraMeasurementFrameV2Schema.parse(input),assignment=MeasurementWorkFenceSchema.parse(trustedAssignment);
    let proof:ConfiguredEvaluationProof;
    try{proof=await resolveConfiguredEvaluation(this.configuredAuthority,tenantId,publisherId,frame,assignment,context);}
    catch{throw new ServiceUnavailableException('configured_evaluation_issued_authority_unavailable');}
    return this.writeFrame(tenantId,publisherId,frame,assignment,proof);
  }
  async submitConfiguredDurable(tenantId:string,publisherId:string,input:unknown,trustedAssignment:unknown,context:unknown):Promise<DurableMeasurementOutcome>{
    const frame=CanonicalCameraMeasurementFrameV2Schema.safeParse(input),assignment=MeasurementWorkFenceSchema.safeParse(trustedAssignment);
    if(!frame.success||!assignment.success)return {version:1,disposition:'retry',code:'configured_evaluation_issued_authority_unavailable'};
    try{
      const proof=await resolveConfiguredEvaluation(this.configuredAuthority,tenantId,publisherId,frame.data,assignment.data,context);
      return this.readDurable(tenantId,publisherId,frame.data,assignment.data,proof);
    }catch{return {version:1,disposition:'retry',code:'configured_evaluation_issued_authority_unavailable'};}
  }
  private async writeFrame(tenantId:string,publisherId:string,input:unknown,trustedAssignment?:unknown,configured?:ConfiguredEvaluationProof,capture?:CaptureContext,delivery?:MeasurementDeliveryIdentity):Promise<{data:MeasurementIngestOutcome}>{
    const assignment=trustedAssignment===undefined?undefined:MeasurementWorkFenceSchema.parse(trustedAssignment);
    const parsed=CanonicalCameraMeasurementFrameV2Schema.safeParse(input);
    const eventId=parsed.success?parsed.data.eventId:typeof (input as any)?.eventId==='string'?(input as any).eventId.slice(0,200):'invalid-frame';
    const payloadHash=measurementPayloadHash({tenantId,publisherId,body:parsed.success?parsed.data:input});
    const rejected=async(reason:MeasurementRejectReason)=>{const proof=delivery&&!MEASUREMENT_STREAM_RETRY_REASONS.has(reason)?delivery:undefined;
      await this.deadLetter(tenantId,eventId,payloadHash,reason,proof,publisherId,configured,proof&&parsed.success&&assignment?{frame:parsed.data,assignment}:undefined);return {data:{eventId,result:'rejected' as const,reason}};};
    if(!parsed.success)return rejected('schema_invalid');
    const frame=parsed.data;
    if(Buffer.byteLength(JSON.stringify(frame))>MEASUREMENT_V2_LIMITS.maxFrameBytes)return rejected('frame_too_large');
    const flags=readMeasurementV2Flags(process.env);
    if(frame.tenantId!==undefined&&frame.tenantId!==tenantId)return rejected('tenant_mismatch');
    const at=Date.parse(frame.occurredAt),now=Date.now();
    if(at>now+120_000||Date.parse(frame.emittedAt)>now+120_000)return rejected('clock_skew_too_large');
    if(!Number.isSafeInteger(frame.sequence)||!frame.projectionSeq||!frame.ruleTargets||frame.observations.some(o=>!o.measurementBindingId||!o.bindingRevisionId||!o.bindingHash))return rejected('execution_correlation_missing');
    if(frame.observations.some(o=>Object.entries(o).some(([key,value])=>['occupancy','queueDepth','subjectCount','qualifyingSubjectCount'].includes(key)&&typeof value==='number'&&!Number.isSafeInteger(value))||(o.measurementKind==='line_crossing'&&(!Number.isSafeInteger(o.counter.totalIn)||!Number.isSafeInteger(o.counter.totalOut)))))return rejected('schema_invalid');
    const session=await this.connection.startSession();
    let outcome:MeasurementIngestOutcome={eventId,result:'accepted'};
    try{
      // Mongo retries transient transaction conflicts; a unique bootstrap collision needs a fresh transaction.
      for(let attempt=0;attempt<4;attempt++){
        try{
          await session.withTransaction(async()=>{
            await this.fenceMeasurementFrame(tenantId,publisherId,frame,assignment,session,configured);
            const existing=await this.model('MeasurementInbox').findOne({tenantId,eventId}).session(session).lean();
            if(existing&&existing.payloadHash!==payloadHash)throw new FrameConflict();
            // Fresh-path replay reuses its original receipt while still fencing current work/configuration.
            const captureClockReceipt=capture&&assignment?await new MeasurementCaptureClock(this.connection).consume(session,{
              tenantId,publisherId,frame,fence:assignment,nonce:capture.nonce,receiveSample:capture.receiveSample,
              projection:await this.currentCaptureProjection(tenantId,frame.registryId,session,frame),
              ...(existing?{existingInbox:existing}:{}),
            }):undefined;
            if(existing){
              if(configured){
                if(!existing.configuredActionId || !existing.configuredActionHash)throw new ServiceUnavailableException('configured_action_receipt_unavailable');
                const retained=await this.model('MeasurementConfiguredAction').findOne({tenantId,registryId:frame.registryId,actionId:existing.configuredActionId,receiptHash:existing.configuredActionHash}).session(session).lean();
                if(!retained)throw new ServiceUnavailableException('configured_action_receipt_unavailable');
                const action=verifyConfiguredAction(retained.receipt);
                if(action.framePayloadHash!==payloadHash)throw new ServiceUnavailableException('configured_action_receipt_unavailable');
                await verifyRetainedConfiguredAction(this.connection,session,action);
              }
              outcome={...existing.outcome,result:'duplicate'};
              if(delivery)await this.sealDelivery(session,delivery,tenantId,publisherId,eventId,payloadHash,outcome,configured);
              return;
            }
            if(!isMeasurementV2EnabledForTenant(flags,tenantId)||(flags.ruleEngineMode!=='active'&&!flags.countOnlyEnabled))throw new FrameRejection('capability_disabled');
            if(now-at>86_400_000)throw new FrameRejection('replay_too_old');
            const configModel=this.model(MeasurementConfigProjectionEntity.name);
            const row=await configModel.findOne({tenantId,registryId:frame.registryId}).session(session).lean();
            if(!row||row.activeAvailable===false||row.handoffRequired===true&&row.configHandoff?.phase!=='complete')
              throw new FrameRejection('configuration_unavailable');
            const p=row.projection as MeasurementConfigProjectionV2;
            if(p.calibrationVersion!==frame.calibrationVersion)throw new FrameRejection('calibration_unknown');
            if(p.projectionSeq!==frame.projectionSeq)throw new FrameRejection('configuration_stale');
            this.validateExecution(frame,p,!!configured);
            // Serialize execution against publication/withdrawal, preventing snapshot-isolation write skew.
            await configModel.updateOne({_id:row._id,projectionSeq:frame.projectionSeq},{$inc:{executionFence:1}},{session});
            const freshBindings=new Set<string>();
            const discontinuousBindings=new Set<string>();
            const bindingOutcomes:{measurementBindingId:string;status:'current_applied'|'history_only'|'not_applied';reason?:string;workGeneration?:number}[]=[];
            const currentStates:Record<string,any>[]=await this.model('MeasurementCurrentState').find({tenantId,registryId:p.registryId,
              measurementBindingId:{$in:p.bindings.map(binding=>binding.measurementBindingId)}}).session(session).lean();
            const workRows:Record<string,any>[]=configured?await this.model('MeasurementWorkFence').find({kind:'binding',tenantId,registryId:p.registryId,
              measurementBindingId:{$in:p.bindings.map(binding=>binding.measurementBindingId)}}).session(session).lean():[];
            const historyInputs=frame.observations.filter(observation=>p.bindings.find(binding=>binding.measurementBindingId===observation.measurementBindingId)?.historyAnalyticsEnabled);
            // Return at most one neighbour on either side per binding, even during a material-change burst.
            const nearbyHistory:Record<string,any>[]=historyInputs.length?await this.model('MeasurementHistory').aggregate<Record<string,any>>([
              {$match:{tenantId,registryId:p.registryId,
                $or:historyInputs.map(observation=>({measurementBindingId:observation.measurementBindingId,geometryId:observation.geometryId,measurementKind:observation.measurementKind})),
                occurredAt:{$gt:at-5000,$lt:at+5000}}},
              {$addFields:{neighbourBefore:{$lte:['$occurredAt',at]},neighbourDistance:{$abs:{$subtract:['$occurredAt',at]}}}},
              {$sort:{neighbourDistance:1,_id:1}},
              {$group:{_id:{binding:'$measurementBindingId',geometry:'$geometryId',kind:'$measurementKind',before:'$neighbourBefore'},row:{$first:'$$ROOT'}}},
              {$replaceRoot:{newRoot:'$row'}},{$project:{neighbourBefore:0,neighbourDistance:0}},
            ]).session(session).option({maxTimeMS:3000}):[];
            const currentWrites:any[]=[],historyWrites:Record<string,unknown>[]=[],appliedBindingChanges:Record<string,unknown>[]=[];
            let reason:MeasurementRejectReason|undefined;
            for(const observation of frame.observations){
              const binding=p.bindings.find(b=>b.measurementBindingId===observation.measurementBindingId)!;
              const filter={tenantId,registryId:p.registryId,geometryId:observation.geometryId,measurementKind:observation.measurementKind,measurementBindingId:binding.measurementBindingId};
              const current=currentStates.find(state=>state.measurementBindingId===binding.measurementBindingId&&state.geometryId===observation.geometryId&&state.measurementKind===observation.measurementKind);
              const sourceChanged=current?.publisherId!==undefined&&(current.publisherId!==publisherId||current.sourceInstanceId!==frame.sourceInstanceId);
              const previousGeneration=current?.workGeneration??0;
              const generationChanged=!!assignment&&!!current?.publisherId&&assignment.workGeneration>previousGeneration;
              const generationConflict=!!assignment&&!!current?.publisherId&&(assignment.workGeneration<previousGeneration||assignment.workGeneration===previousGeneration&&current.assignmentId!==assignment.assignmentId);
              if(generationConflict)throw new FrameRejection('source_handover_required');
              const handover=assignment?generationChanged:sourceChanged&&p.projectionSeq>(current.projectionSeq??0);
              const ordered=!generationConflict&&(!current?.publisherId||handover||(!sourceChanged&&frame.sequence>current.sequence&&at>=current.occurredAt));
              const fresh=now-at<=binding.freshnessThresholdSeconds*1000&&ordered;
              const blockedSource=generationConflict||sourceChanged&&!handover;
              if(blockedSource)reason='source_handover_required';else if(!fresh)reason=reason??'stale_replay';
              const counter=observation.measurementKind==='line_crossing'?observation.counter:undefined;
              if(fresh&&counter&&!handover&&current?.counter?.counterEpoch===counter.counterEpoch&&(counter.totalIn<current.counter.totalIn||counter.totalOut<current.counter.totalOut))throw new FrameRejection('counter_epoch_regressed');
              const discontinuous=handover||Boolean(counter&&current?.counter&&current.counter.counterEpoch!==counter.counterEpoch);
              if(discontinuous)discontinuousBindings.add(binding.measurementBindingId);
              // The row's control plane is retained even with display-current disabled; no gauge is stored then.
              const update:any={$inc:{historyFence:1},$setOnInsert:filter};
              if(fresh){
                freshBindings.add(binding.measurementBindingId);
                update.$set={bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,projectionSeq:p.projectionSeq,publisherId,sourceInstanceId:frame.sourceInstanceId,sequence:frame.sequence,occurredAt:at,...(assignment?{sourceEventId:eventId,sourcePayloadHash:payloadHash}:{}),analyticsEnabled:binding.currentAnalyticsEnabled,discontinuous,...(assignment?{assignmentId:assignment.assignmentId,workGeneration:assignment.workGeneration}:{}),...(counter?{counter}:{})};
                if(binding.currentAnalyticsEnabled)update.$set.observation=observation;else update.$unset={observation:1};
                if(!assignment)update.$unset={...update.$unset,sourceEventId:1,sourcePayloadHash:1};
                if(configured&&assignment){
                  const work=workRows.find(row=>row.measurementBindingId===binding.measurementBindingId);
                  update.$set.evaluationEvidence={observation,calibrationVersion:p.calibrationVersion,workFence:assignment,
                    configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,source:{measurementBindingId:binding.measurementBindingId,
                      bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,geometryId:binding.geometryId,
                      geometryRevisionId:p.geometryRevisionIdByMeasurementBindingId[binding.measurementBindingId],eventId,payloadHash,
                      publisherId,sourceInstanceId:frame.sourceInstanceId,sequence:frame.sequence,occurredAt:frame.occurredAt,
                      assignmentId:assignment.assignmentId,workGeneration:assignment.workGeneration,
                      configuredEvaluationAuthorityRef:configured.authorityRef,configuredEvaluationExpiresAt:configured.expiresAt,workAuthorityEventId:work?.authorityEventId}};
                }else update.$unset={...update.$unset,evaluationEvidence:1};
              }
              currentWrites.push({updateOne:{filter,update,upsert:true}});
              const next={...current,...filter,...update.$set};
              for(const key of Object.keys(update.$unset??{}))delete next[key];
              if(current){for(const key of Object.keys(update.$unset??{}))delete current[key];Object.assign(current,next);}else currentStates.push(next);
              const nearby=nearbyHistory.filter(row=>row.measurementBindingId===binding.measurementBindingId&&row.geometryId===observation.geometryId&&row.measurementKind===observation.measurementKind)
                .sort((a,b)=>b.occurredAt-a.occurredAt);
              const before=nearby.find(row=>row.occurredAt<=at)??nearby[nearby.length-1];
              const historyRecorded=binding.historyAnalyticsEnabled&&(!nearby.length||materialHistoryBoundary(before,{observation,binding,occurredAt:at,
                calibrationVersion:p.calibrationVersion,publisherId,sourceInstanceId:frame.sourceInstanceId,discontinuous},p.rules));
              if(historyRecorded){
                // The control-row write serializes sampling independently of current-state visibility.
                historyWrites.push({...filter,siteId:p.siteId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,eventId,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,publisherId,sourceInstanceId:frame.sourceInstanceId,sequence:frame.sequence,occurredAt:at,retainedAt:new Date(now),observation,discontinuous});
              }
              const status=fresh&&binding.currentAnalyticsEnabled?'current_applied':historyRecorded?'history_only':'not_applied';
              bindingOutcomes.push({measurementBindingId:binding.measurementBindingId,status,
                ...(!fresh?{reason:blockedSource?'source_handover_required':'stale_replay'}:{}),...(assignment?{workGeneration:assignment.workGeneration}:{})});
              appliedBindingChanges.push({version:1,tenantId,registryId:p.registryId,siteId:p.siteId,cameraId:p.cameraId,
                geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,measurementKind:binding.measurementKind,
                bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,calibrationVersion:p.calibrationVersion,
                projectionSeq:p.projectionSeq,eventId,payloadHash,occurredAt:at,result:fresh?'advanced':'stale',
                currentAdvanced:fresh&&binding.currentAnalyticsEnabled,historyRecorded,evaluationAdvanced:fresh&&!!configured,observation});
            }
            if(currentWrites.length)await this.model('MeasurementCurrentState').bulkWrite(currentWrites,{session,ordered:true});
            if(historyWrites.length)await this.model('MeasurementHistory').create(historyWrites,{session,ordered:true});
            for(const target of flags.ruleEngineMode==='active'?frame.ruleTargets!:[]){
              const rule=p.rules.find(r=>r.ruleId===target.ruleId)!;
              if(configured&&rule.evaluationPolicy)continue;
              const allFresh=rule.measurementBindingIds.every(id=>freshBindings.has(id));
              if(allFresh)await this.evaluateEpisode(tenantId,frame,p,rule,at,session,rule.measurementBindingIds.some(id=>discontinuousBindings.has(id)));
              // A replay never rewrites an active episode; absent/stale evidence is marked by the durable sweep.
            }
            let sealedAction:Awaited<ReturnType<typeof sealConfiguredAction>>|undefined;
            if(configured&&flags.ruleEngineMode==='active'){
              if(!assignment)throw new FrameRejection('source_handover_required');
              const enrollment=await enrollConfiguredAction({connection:this.connection,session,projection:p,frame,payloadHash,assignment,configured,workRows,freshBindings,bindingOutcomes});
              const evaluated=await processConfiguredRules({connection:this.connection,session,
                projection:p,frame,currentStates,workRows,freshBindings,now,
                evaluate:(rule,joined,evidence)=>this.evaluateEpisode(tenantId,joined,p,rule,at,session,
                  rule.measurementBindingIds.some(id=>discontinuousBindings.has(id)),evidence)});
              sealedAction=await sealConfiguredAction({connection:this.connection,session,enrollment,...evaluated,now});
            }
            outcome={eventId,result:'accepted',...(reason?{reason}:{})};
            await this.model('MeasurementInbox').create([{tenantId,eventId,payloadHash,frame,publisherId,acceptedAt:new Date(now),outcome,appliedBindingChanges,...(captureClockReceipt?{captureClockReceipt}:{}),...(assignment?{bindingOutcomes}:{}),...(sealedAction?{configuredActionId:sealedAction.actionId,configuredActionHash:sealedAction.receiptHash}:{})}],{session});
            if(delivery)await this.sealDelivery(session,delivery,tenantId,publisherId,eventId,payloadHash,outcome,configured);
           },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});break;
        }catch(error){if((error as any).code===11000&&attempt<3)continue;throw error;}
      }
      return {data:outcome};
    }catch(error){
      if(error instanceof FrameRejection)return rejected(error.reason);
      if(error instanceof FrameConflict){await this.deadLetter(tenantId,eventId,payloadHash,'conflict',delivery,publisherId,configured,delivery&&assignment?{frame,assignment}:undefined);return {data:{eventId,result:'conflict'}};}
      throw error;
    }finally{await session.endSession();}
  }
  private validateExecution(frame:CanonicalCameraMeasurementFrameV2,p:MeasurementConfigProjectionV2,configured=false){
    for(const o of frame.observations){
      const b=p.bindings.find(b=>b.measurementBindingId===o.measurementBindingId);
      if(!b)throw new FrameRejection('binding_unknown');
      if(!b.enabled)throw new FrameRejection('binding_disabled');
      if(b.bindingRevisionId!==o.bindingRevisionId||b.bindingHash!==o.bindingHash)throw new FrameRejection('binding_revision_mismatch');
      if(b.geometryId!==o.geometryId)throw new FrameRejection('geometry_unknown');
      if(b.measurementKind!==o.measurementKind||b.objectClass!==o.objectClass)throw new FrameRejection('incompatible_measurement_kind');
    }
    for(const target of frame.ruleTargets!){
      const rule=p.rules.find(r=>r.ruleId===target.ruleId);
      if(!rule)throw new FrameRejection('rule_unknown');
      if(!rule.enabled||!rule.active||rule.reviewStatus!=='approved')throw new FrameRejection('rule_disabled');
      if(rule.ruleRevisionId!==target.ruleRevisionId||rule.ruleHash!==target.ruleHash)throw new FrameRejection('rule_revision_mismatch');
      if(!(configured&&rule.evaluationPolicy)&&evaluateMeasurementRuleCondition(rule,p.bindings,frame.observations).status==='unavailable')throw new FrameRejection('unsupported_evidence');
    }
  }
  private async enqueue(operation:'open'|'observe'|'close',payload:any,registryId:string,session:ClientSession){
    const episode=await this.model('RuleEpisode').findOneAndUpdate({tenantId:payload.tenantId,registryId,ruleId:payload.ruleId,episodeId:payload.episodeId},{$inc:{outboxSequence:1}},{session,new:true}).lean();
    if(!episode)throw new Error('Outbox intent has no durable rule episode');
    const intent=episodeOutboxRow(operation,payload,registryId,episode.outboxSequence,episode.predecessorEpisodeId);
    await this.model('AnalyticsBusinessOutbox').create([intent],{session});
    return intent;
  }
  private async closeEpisode(episode:any,at:number,reason:string,eventId:string|undefined,session:ClientSession){
    await this.model('RuleEpisode').updateOne({_id:episode._id,active:true},{$set:{active:false,phase:'closed',closedAt:at,closeReason:reason,cooldownUntil:at+episode.ruleSnapshot.episodePolicy.cooldownSeconds*1000},$unset:{clearSince:1}},{session});
    return this.enqueue('close',episodeCloseIntent(episode,at,reason,eventId),episode.registryId,session);
  }
  private async evaluateEpisode(tenantId:string,frame:CanonicalCameraMeasurementFrameV2,p:MeasurementConfigProjectionV2,rule:DrawingRuleRevisionV2,at:number,session:ClientSession,discontinuous=false,evidence?:MeasurementRuleEvidence){
    const originalIntents:ReturnType<typeof episodeOutboxRow>[]=[];
    if(!rule.alertTypeKey)return originalIntents;
    const episodes=this.model('RuleEpisode');
    const scope={tenantId,registryId:p.registryId,ruleId:rule.ruleId};
    let active=await episodes.findOne({...scope,active:true}).session(session).lean();
    const scheduleEnd=active?firstScheduleEnd(rule,active.lastEvidenceAt,at):undefined;
    if(scheduleEnd!==undefined){originalIntents.push(await this.closeEpisode(active,scheduleEnd,'schedule_ended',frame.eventId,session));active=null;}
    if(!ruleScheduleActive(rule,at)){if(active)originalIntents.push(await this.closeEpisode(active,at,'schedule_ended',frame.eventId,session));return originalIntents;}
    const condition=evidence??evaluateMeasurementRuleCondition(rule,p.bindings,frame.observations);
    const freshness=Math.min(...rule.measurementBindingIds.map(id=>p.bindings.find(b=>b.measurementBindingId===id)!.freshnessThresholdSeconds))*1000;
    const measuredEvidence={occurredAt:frame.occurredAt,observations:frame.observations.filter(o=>rule.measurementBindingIds.includes(o.measurementBindingId!))};
    if(condition.status==='unavailable'){
      if(active)await episodes.updateOne({_id:active._id},{$set:{phase:'evidence_lost',evidenceLostAt:at,evidenceLossDeadline:at+rule.episodePolicy.evidenceLossGraceSeconds*1000},$unset:{clearSince:1}},{session});
      return originalIntents;
    }
    if(condition.status==='true'){
      if(active){
        await episodes.updateOne({_id:active._id},{$set:{phase:'open',lastEvidenceAt:at,lastSourceEventId:frame.eventId},$unset:{clearSince:1,evidenceLostAt:1,evidenceLossDeadline:1}},{session});
        originalIntents.push(await this.enqueue('observe',{...scope,episodeId:active.episodeId,sourceEventId:frame.eventId,occurredAt:frame.occurredAt,measuredEvidence},p.registryId,session));return originalIntents;
      }
      const previous=await episodes.findOne({...scope,active:false}).sort({closedAt:-1}).session(session).lean();
      if(previous?.cooldownUntil>at)return originalIntents;
      const episodeId=`ep-camera-${measurementPayloadHash({...scope,eventId:frame.eventId}).slice(0,40)}`;
      const geometry=p.geometries.find(g=>g.geometryRevisionId===p.geometryRevisionIdByRuleId[rule.ruleId])!;
      const payload={tenantId,ruleId:rule.ruleId,episodeId,ruleRevisionId:rule.ruleRevisionId,ruleHash:rule.ruleHash,registryId:p.registryId,cameraId:p.cameraId,siteId:p.siteId,calibrationVersion:p.calibrationVersion,geometryId:rule.geometryId,geometryRevisionId:geometry.geometryRevisionId,geometryHash:geometry.geometryHash,alertTypeKey:rule.alertTypeKey,...(rule.severityOverride?{severityOverride:rule.severityOverride}:{}),openedAt:frame.occurredAt,sourceEventId:frame.eventId,measurementBindingIds:rule.measurementBindingIds,measuredEvidence};
      await episodes.create([{tenantId,ruleId:rule.ruleId,ruleRevisionId:rule.ruleRevisionId,ruleHash:rule.ruleHash,registryId:p.registryId,episodeId,active:true,phase:'open',openedAt:at,lastEvidenceAt:at,lastSourceEventId:frame.eventId,projectionSeq:p.projectionSeq,ruleSnapshot:rule,openIntent:payload,...(previous?{predecessorEpisodeId:previous.episodeId}:{})}],{session});
      originalIntents.push(await this.enqueue('open',payload,p.registryId,session));return originalIntents;
    }
    if(!active)return originalIntents;
    const continuous=!discontinuous&&active.phase!=='evidence_lost'&&at-active.lastEvidenceAt<=freshness;
    const clearSince=continuous&&active.clearSince!==undefined?active.clearSince:at;
    if(at-clearSince>=rule.episodePolicy.clearDurationSeconds*1000){originalIntents.push(await this.closeEpisode(active,at,'condition_cleared',frame.eventId,session));return originalIntents;}
    await episodes.updateOne({_id:active._id},{$set:{phase:'clearing',clearSince,lastEvidenceAt:at,lastSourceEventId:frame.eventId},$unset:{evidenceLostAt:1,evidenceLossDeadline:1}},{session});
    return originalIntents;
  }
  async sweepEpisodes(now=Date.now(),stillOwner:()=>Promise<boolean>=async()=>true){
    if(this.sweepInFlight)return this.sweepInFlight;
    this.sweepInFlight=this.sweepEpisodeBatch(now,stillOwner).finally(()=>{this.sweepInFlight=undefined;});
    return this.sweepInFlight;
  }
  private async sweepEpisodeBatch(now:number,stillOwner:()=>Promise<boolean>){
    const active=await this.model('RuleEpisode').find({active:true,...(this.sweepCursor?{_id:{$gt:this.sweepCursor}}:{})})
      .select({_id:1}).sort({_id:1}).limit(100).lean();
    for(const episode of active){
      if(!await stillOwner())return;
      const session=await this.connection.startSession();
      try{await session.withTransaction(async()=>{
        const current=await this.model('RuleEpisode').findOne({_id:episode._id,active:true}).session(session).lean();if(!current)return;
        const commercialDisabled=await this.touchMeasurementMaintenancePlan(current.tenantId,session);
        const config=await this.model(MeasurementConfigProjectionEntity.name).findOne({tenantId:current.tenantId,registryId:current.registryId}).session(session).lean();
        if(!config||config.activeAvailable===false||config.handoffRequired===true&&config.configHandoff?.phase!=='complete')return;
        const p=config.projection as MeasurementConfigProjectionV2,rule=current.ruleSnapshot as DrawingRuleRevisionV2;
        const head=rule.evaluationPolicy&&this.connection.models.MeasurementRuleCheckpoint?
          await this.model('MeasurementRuleCheckpoint').findOne({tenantId:current.tenantId,registryId:current.registryId,ruleId:current.ruleId,
            active:true,'checkpoint.episodeId':current.episodeId}).session(session).lean():null;
        const scheduleEnd=firstScheduleEnd(rule,current.lastEvidenceAt,now);
        if(scheduleEnd!==undefined){
          const originalIntent=await this.closeEpisode(current,scheduleEnd,'schedule_ended',undefined,session);
          if(head)await recordRuleBoundary(this.connection,session,head,{occurredAt:new Date(scheduleEnd).toISOString(),
            committedAt:new Date(now).toISOString(),reason:'schedule_ended',active:true,boundary:'schedule_end',
            close:{closedAt:new Date(scheduleEnd).toISOString(),reason:'schedule_ended'},originalIntents:[originalIntent]});
          return;
        }
        const thresholds=rule.measurementBindingIds.map(id=>p.bindings.find(b=>b.measurementBindingId===id)?.freshnessThresholdSeconds).filter((x):x is number=>x!==undefined);
        let lostAt=current.lastEvidenceAt+(thresholds.length?Math.min(...thresholds):0)*1000;
        const sourceExpiry=head?(head.checkpoint?.sources??[]).map((source:any)=>({id:source.measurementBindingId,at:Math.min(Date.parse(source.occurredAt)+Math.min(rule.evaluationPolicy!.maxAgeMs,
          (p.bindings.find(binding=>binding.measurementBindingId===source.measurementBindingId)?.freshnessThresholdSeconds??0)*1000),Date.parse(source.configuredEvaluationExpiresAt))})):[];
        if(sourceExpiry.length)lostAt=Math.min(lostAt,...sourceExpiry.map((source:any)=>source.at));
        if(!head&&now>lostAt&&current.phase!=='evidence_lost')await this.model('RuleEpisode').updateOne({_id:current._id,active:true},{$set:{phase:'evidence_lost',evidenceLostAt:lostAt,evidenceLossDeadline:lostAt+rule.episodePolicy.evidenceLossGraceSeconds*1000},$unset:{clearSince:1}},{session});
        if(head){
          const expired=sourceExpiry.filter((source:any)=>Number.isFinite(source.at)&&now>source.at&&
            (head.checkpoint.predicates.some((predicate:any)=>predicate.result!=='unknown'&&predicate.bindingIds.includes(source.id))||
              (head.checkpoint.condition.operator==='all'&&head.checkpoint.condition.result!=='unknown'&&!head.checkpoint.predicates.some((predicate:any)=>predicate.bindingIds.includes(source.id)))));
          if(expired.length){
            const boundaryAt=Math.min(...expired.map((source:any)=>source.at));
            const checkpoint=await recordRuleBoundary(this.connection,session,head,{occurredAt:new Date(boundaryAt).toISOString(),
              committedAt:new Date(now).toISOString(),reason:'evidence_expired',active:true,boundary:'run_break',...(commercialDisabled?{}:{affectedBindingIds:new Set(expired.map((source:any)=>source.id))})});
            if(checkpoint.condition.result!=='true')await this.model('RuleEpisode').updateOne({_id:current._id,active:true},{$set:{phase:'evidence_lost',
              evidenceLostAt:boundaryAt,evidenceLossDeadline:boundaryAt+rule.episodePolicy.evidenceLossGraceSeconds*1000},$unset:{clearSince:1}},{session});
          }
        }
        // Grace expiry never closes. Only fresh sustained clearing, schedule/configuration end or owner resolution may close.
      });this.sweepCursor=episode._id;}finally{await session.endSession();}
    }
    if(active.length<100)this.sweepCursor=undefined;
  }
  async readConfiguredAction(input:{tenantId:string;registryId:string;actionId:string;receiptHash:string}) {
    const session=await this.connection.startSession();
    try {
      return await session.withTransaction(async()=>{
        await touchMeasurementTenant(this.connection,session,input.tenantId);
        const row=await this.model('MeasurementConfiguredAction').findOne(input).session(session).lean();
        if(!row)throw new ServiceUnavailableException('configured_action_receipt_unavailable');
        const receipt=verifyConfiguredAction(row.receipt);
        if(receipt.tenantId!==input.tenantId||receipt.registryId!==input.registryId||receipt.actionId!==input.actionId||receipt.receiptHash!==input.receiptHash)
          throw new ServiceUnavailableException('configured_action_receipt_unavailable');
        await verifyRetainedConfiguredAction(this.connection,session,receipt);
        return {data:receipt};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    } finally { await session.endSession(); }
  }
  /** Historical verified checkpoint; this read does not grant current execution authority. */
  async readConfiguredActionDecision(input:{tenantId:string;registryId:string;actionId:string;receiptHash:string;decisionId:string}) {
    const session=await this.connection.startSession();
    try {
      return await session.withTransaction(async()=>{
        await touchMeasurementTenant(this.connection,session,input.tenantId);
        const stored=await this.model('MeasurementConfiguredAction').findOne({tenantId:input.tenantId,registryId:input.registryId,actionId:input.actionId,receiptHash:input.receiptHash}).session(session).maxTimeMS(3000).lean();
        if(!stored)throw new ServiceUnavailableException('configured_action_decision_unavailable');
        const receipt=verifyConfiguredAction(stored.receipt);
        if(receipt.tenantId!==input.tenantId||receipt.registryId!==input.registryId||receipt.actionId!==input.actionId||receipt.receiptHash!==input.receiptHash)
          throw new ServiceUnavailableException('configured_action_decision_unavailable');
        await verifyRetainedConfiguredAction(this.connection,session,receipt);
        const current=receipt.completions.filter(item=>item.decisionId===input.decisionId);
        const boundary=receipt.boundaryCompletions.filter(item=>item.decisionId===input.decisionId);
        if(current.length+boundary.length!==1)throw new ServiceUnavailableException('configured_action_decision_unavailable');
        const member=current[0]??boundary[0];
        const rows=await this.model('MeasurementRuleDecision').find({tenantId:input.tenantId,registryId:input.registryId,decisionId:input.decisionId}).limit(2).session(session).maxTimeMS(3000).lean();
        if(rows.length!==1)throw new ServiceUnavailableException('configured_action_decision_unavailable');
        const row=rows[0],checkpoint=verifiedRuleCheckpoint(row.checkpoint);
        if(checkpoint.tenantId!==receipt.tenantId||checkpoint.registryId!==receipt.registryId||checkpoint.ruleId!==member.ruleId||
          checkpoint.ruleRevisionId!==member.ruleRevisionId||checkpoint.ruleHash!==member.ruleHash||checkpoint.checkpointId!==member.decisionId||
          checkpoint.payloadHash!==member.decisionHash||row.payloadHash!==member.decisionHash||
          (current.length===1&&(checkpoint.condition.result!==current[0].result||checkpoint.geometry.projectionSeq!==receipt.projectionSeq||
            checkpoint.geometry.calibrationVersion!==receipt.calibrationVersion||row.sourceEventId!==receipt.frameEventId)))
          throw new ServiceUnavailableException('configured_action_decision_unavailable');
        return {data:{decisionKind:current.length?'current' as const:'boundary' as const,decisionId:member.decisionId,decisionHash:member.decisionHash,
          ...(row.sourceEventId?{sourceEventId:row.sourceEventId}:{}),checkpoint,sourceEvidence:'verified_retained' as const}};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    } finally { await session.endSession(); }
  }
  /** Exact retained owner milestone only; current execution authority is checked by the Alerts consumer. */
  async readConfiguredActionMilestone(input:{tenantId:string;registryId:string;actionId:string;receiptHash:string;decisionId:string}) {
    const session=await this.connection.startSession();
    try{return await session.withTransaction(async()=>{
      await touchMeasurementTenant(this.connection,session,input.tenantId);
      const stored=await this.model('MeasurementConfiguredAction').findOne({tenantId:input.tenantId,registryId:input.registryId,actionId:input.actionId,receiptHash:input.receiptHash}).session(session).maxTimeMS(3000).lean();
      if(!stored)throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      const receipt=verifyConfiguredAction(stored.receipt);
      if(receipt.tenantId!==input.tenantId||receipt.registryId!==input.registryId||receipt.actionId!==input.actionId||receipt.receiptHash!==input.receiptHash)
        throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      await verifyRetainedConfiguredAction(this.connection,session,receipt);
      const members=receipt.completions.filter(item=>item.decisionId===input.decisionId);
      if(members.length!==1)throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      const rows=await this.model('MeasurementRuleDecision').find({tenantId:input.tenantId,registryId:input.registryId,decisionId:input.decisionId}).limit(2).session(session).maxTimeMS(3000).lean();
      if(rows.length!==1)throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      const checkpoint=verifiedRuleCheckpoint(rows[0].checkpoint),member=members[0];
      if(checkpoint.tenantId!==receipt.tenantId||checkpoint.registryId!==receipt.registryId||checkpoint.ruleId!==member.ruleId||
        checkpoint.ruleRevisionId!==member.ruleRevisionId||checkpoint.ruleHash!==member.ruleHash||checkpoint.checkpointId!==member.decisionId||
        checkpoint.payloadHash!==member.decisionHash||rows[0].payloadHash!==member.decisionHash||rows[0].sourceEventId!==receipt.frameEventId||
        checkpoint.condition.result!==member.result||checkpoint.geometry.projectionSeq!==receipt.projectionSeq||
        checkpoint.geometry.calibrationVersion!==receipt.calibrationVersion||!checkpoint.episodeId||checkpoint.milestoneThrough<1)
        throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      const idempotencyKey=`rule-milestone:${measurementPayloadHash([checkpoint.tenantId,checkpoint.registryId,checkpoint.ruleId,
        checkpoint.episodeId,checkpoint.streamGeneration,checkpoint.milestoneThrough])}`;
      const row=await this.model('AnalyticsBusinessOutbox').findOne({tenantId:receipt.tenantId,idempotencyKey})
        .hint('analytics_business_outbox_identity').session(session).maxTimeMS(3000).lean();
      if(!row||row.protocol!=='rule_milestone_v1'||row.command!==RULE_MILESTONE_COMMAND||row.status==='quarantined'||
        row.registryId!==receipt.registryId||row.ruleId!==checkpoint.ruleId||row.episodeId!==checkpoint.episodeId||
        row.operationSequence!==checkpoint.milestoneThrough)throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      const parsed=RuleMilestoneV1Schema.safeParse(row.payload);
      if(!parsed.success)throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      const milestone=parsed.data,{payloadHash,...body}=milestone;
      if(milestone.milestoneId!==idempotencyKey||measurementPayloadHash(body)!==payloadHash||measurementPayloadHash(milestone)!==row.payloadHash||
        milestone.tenantId!==receipt.tenantId||milestone.registryId!==receipt.registryId||milestone.ruleId!==checkpoint.ruleId||
        milestone.episodeId!==checkpoint.episodeId||milestone.streamGeneration!==checkpoint.streamGeneration||
        milestone.operationSequence!==checkpoint.milestoneThrough||milestone.checkpoint.checkpointId!==checkpoint.checkpointId||
        milestone.checkpoint.payloadHash!==checkpoint.payloadHash||measurementPayloadHash(milestone.checkpoint)!==measurementPayloadHash(checkpoint))
        throw new ServiceUnavailableException('configured_action_milestone_unavailable');
      return {data:milestone};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
  }

  async readConfiguredActionEffect(input:{tenantId:string;registryId:string;actionId:string;receiptHash:string;effectHash:string}) {
    const session=await this.connection.startSession();
    try {
      return await session.withTransaction(async()=>{
        await touchMeasurementTenant(this.connection,session,input.tenantId);
        const stored=await this.model('MeasurementConfiguredAction').findOne({tenantId:input.tenantId,registryId:input.registryId,actionId:input.actionId,receiptHash:input.receiptHash}).session(session).lean();
        if(!stored)throw new ServiceUnavailableException('configured_action_effect_unavailable');
        const receipt=verifyConfiguredAction(stored.receipt);
        if(receipt.tenantId!==input.tenantId||receipt.registryId!==input.registryId||receipt.actionId!==input.actionId||receipt.receiptHash!==input.receiptHash)throw new ServiceUnavailableException('configured_action_effect_unavailable');
        await verifyRetainedConfiguredAction(this.connection,session,receipt);
        const references=receipt.effects.filter(effect=>effect.effectHash===input.effectHash);
        if(references.length!==1)throw new ServiceUnavailableException('configured_action_effect_unavailable');
        const reference=references[0], completions=[...receipt.completions,...receipt.boundaryCompletions].filter(item=>item.decisionId===reference.decisionId&&item.ruleId===reference.ruleId);
        if(completions.length!==1)throw new ServiceUnavailableException('configured_action_effect_unavailable');
        const decisions=await this.model('MeasurementRuleDecision').find({tenantId:input.tenantId,registryId:input.registryId,decisionId:reference.decisionId}).limit(2).session(session).lean();
        if(decisions.length!==1)throw new ServiceUnavailableException('configured_action_effect_unavailable');
        const decision=decisions[0],checkpoint=verifiedRuleCheckpoint(decision.checkpoint);
        if(checkpoint.tenantId!==input.tenantId||checkpoint.registryId!==input.registryId||checkpoint.ruleId!==reference.ruleId||checkpoint.checkpointId!==reference.decisionId||checkpoint.payloadHash!==completions[0].decisionHash||decision.payloadHash!==checkpoint.payloadHash)
          throw new ServiceUnavailableException('configured_action_effect_unavailable');
        const effects=verifiedRuleEffects(checkpoint,decision.originalEffects,decision.qualifying);
        const matches=effects.effects.filter(effect=>effect.effectHash===input.effectHash);
        if(effects.bundleHash!==completions[0].effectsHash||matches.length!==1||matches[0].operation!==reference.operation)
          throw new ServiceUnavailableException('configured_action_effect_unavailable');
        const legacy=matches[0].legacyPayload as {sourceEventId?:unknown}|undefined;
        if(reference.operation!=='close' && (typeof decision.sourceEventId!=='string'||decision.sourceEventId!==receipt.frameEventId||legacy?.sourceEventId!==decision.sourceEventId))
          throw new ServiceUnavailableException('configured_action_effect_unavailable');
        const {legacyPayload:_privateEvidence,...effect}=matches[0];
        if(!effect.legacyPayloadHash)throw new ServiceUnavailableException('configured_action_effect_unavailable');
        return {data:{effect,...(decision.sourceEventId?{sourceEventId:decision.sourceEventId}:{})}};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    } finally { await session.endSession(); }
  }
  async markTenantPurged(tenantId:string){await markMeasurementTenantPurged(this.connection,tenantId);}
  async purgeTenant(tenantId:string){
    await this.markTenantPurged(tenantId);
    const result:Record<string,number>={};
    for(const {name} of MEASUREMENT_V2_DURABLE_MODELS)result[MEASUREMENT_V2_PURGE_KEYS[name]]=(await this.model(name).deleteMany(
      name==='MeasurementWorkFence'?{tenantId,kind:{$ne:'tenant_control'}}:{tenantId}).exec()).deletedCount;
    return result;
  }
}
