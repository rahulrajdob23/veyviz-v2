import type {ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import type {ClientProxy} from '@nestjs/microservices';
import type {Connection,Model} from 'mongoose';
import {firstValueFrom,timeout} from 'rxjs';
import {ConfiguredActionReceiptSchema,ConfiguredActionReadSchema,ConfiguredActionReadResultSchema,
  ConfiguredActionDecisionReadSchema,ConfiguredActionDecisionReadResultSchema,ConfiguredActionEffectReadSchema,ConfiguredActionEffectReadResultSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {RESPONSE_POLICY_MODEL,policyCatalogFenceScope} from '../response-policy/response-policy.store';
import {AlertEntity} from '../models/alert.model';
import {ruleEpisodeEventId} from '@veyviz/contracts/dist/rule-episode-v1';
import {configuredDetectionPolicyId} from './configured-action-intake';
import {AlertsWorkCurrentProjection} from './alerts-work-current-projection';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {sourceControlPolicyId,sourceCausalActionId,SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema} from './source-owner/notification-source-owner.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');

/** Records an exact owner-verified rule decision; it does not claim a policy outcome or close an occurrence. */
export class ConfiguredPolicyDecision implements OnModuleDestroy {
  private client?:ClientProxy;
  private readonly records:Model<ResponsePolicyRecord>;private readonly alerts:Model<AlertEntity>;
  constructor(private readonly connection:Connection,private readonly work:AlertsWorkCurrentProjection,private readonly source:MongoNotificationSourceOwner){this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.alerts=connection.model<AlertEntity>(AlertEntity.name);}
  async retain(raw:unknown,decisionId:string,source:{policyId:string;key:string;causalActionId:string}){
    if(!source||[source.policyId,source.key,source.causalActionId].some(value=>typeof value!=='string'||!value||value.length>200))
      throw new ServiceUnavailableException('configured_policy_source_unavailable');
    const receipt=ConfiguredActionReceiptSchema.parse(raw),completion=receipt.completions.find(row=>row.decisionId===decisionId);
    if(!completion)throw new ServiceUnavailableException('configured_policy_decision_not_enrolled');
    const {receiptHash,...body}=receipt;
    if(digest(body)!==receiptHash)throw new ServiceUnavailableException('configured_policy_action_hash_conflict');
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('configured_policy_owner_unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
    const request=ConfiguredActionReadSchema.parse({tenantId:receipt.tenantId,registryId:receipt.registryId,actionId:receipt.actionId,receiptHash,internalToken:token});
    const owner=ConfiguredActionReadResultSchema.parse(await firstValueFrom(this.client.send({cmd:'analytics.measurements.configured-action.read.v1'},request).pipe(timeout(5000)))).data;
    if(canonical(owner)!==canonical(receipt))throw new ServiceUnavailableException('configured_policy_owner_mismatch');
    const decisionRequest=ConfiguredActionDecisionReadSchema.parse({...request,decisionId});
    const decision=ConfiguredActionDecisionReadResultSchema.parse(await firstValueFrom(this.client.send({cmd:'analytics.measurements.configured-action.decision.read.v1'},decisionRequest).pipe(timeout(5000)))).data;
    const checkpoint=decision.checkpoint,{payloadHash:checkpointHash,...checkpointBody}=checkpoint;
    if(digest(checkpointBody)!==checkpointHash)throw new ServiceUnavailableException('configured_policy_checkpoint_conflict');
    if(decision.decisionKind!=='current'||decision.decisionHash!==completion.decisionHash||
      decision.sourceEventId!==receipt.frameEventId||checkpoint.tenantId!==receipt.tenantId||
      checkpoint.registryId!==receipt.registryId||checkpoint.ruleId!==completion.ruleId||checkpoint.ruleRevisionId!==completion.ruleRevisionId||
      checkpoint.ruleHash!==completion.ruleHash||checkpoint.geometry.projectionSeq!==receipt.projectionSeq||
      checkpoint.geometry.calibrationVersion!==receipt.calibrationVersion||checkpoint.condition.result!==completion.result)
      throw new ServiceUnavailableException('configured_policy_decision_conflict');
    let positive:{effectHash:string;detectionId:string;sourceEventId:string;operation:'open'|'observe';legacyPayloadHash:string;causalActionId:string;policyId:string;key:string}|undefined;
    if(completion.result==='true'){
      const effects=receipt.effects.filter(value=>value.decisionId===decisionId&&value.ruleId===completion.ruleId&&(value.operation==='open'||value.operation==='observe'));
      if(effects.length!==1)throw new ServiceUnavailableException('configured_policy_positive_effect_unavailable');
      const summary=effects[0],effectRequest=ConfiguredActionEffectReadSchema.parse({...request,effectHash:summary.effectHash});
      const verified=ConfiguredActionEffectReadResultSchema.parse(await firstValueFrom(this.client.send({cmd:'analytics.measurements.configured-action.effect.read.v1'},effectRequest).pipe(timeout(5000)))).data;
      const effect=verified.effect,eventId=verified.sourceEventId;
      if(!eventId||(effect.operation!=='open'&&effect.operation!=='observe')||effect.operation!==summary.operation||effect.effectHash!==summary.effectHash||
        effect.tenantId!==receipt.tenantId||effect.registryId!==receipt.registryId||effect.ruleId!==completion.ruleId||effect.decisionId!==decisionId||
        effect.decisionHash!==completion.decisionHash||effect.episodeId!==checkpoint.episodeId||eventId!==receipt.frameEventId||
        !effect.detectionId||!effect.legacyPayloadHash||ruleEpisodeEventId(effect,effect.operation,eventId)!==effect.detectionId)
        throw new ServiceUnavailableException('configured_policy_positive_effect_conflict');
      positive={effectHash:effect.effectHash,detectionId:effect.detectionId,sourceEventId:eventId,operation:effect.operation,
        legacyPayloadHash:effect.legacyPayloadHash,causalActionId:sourceCausalActionId(receipt.tenantId,receipt.registryId,effect.detectionId),
        policyId:configuredDetectionPolicyId(receipt.tenantId,receipt.registryId,effect.detectionId),key:`${receipt.actionId}:${effect.effectHash}`};
    }
    const proof=await this.work.prepare(receipt.assignment);
    const policyId=`i4-configured-intake:${digest([receipt.tenantId,receipt.registryId,receipt.actionId])}`;
    const session=await this.connection.startSession();
    try{
      // No automatic transaction retry: an aborted attempt requires a fresh owner preflight.
      session.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await touchActiveAlertsTenant(this.connection,session,receipt.tenantId);
      if(!await this.work.assertWorkInSession(session,proof))throw new ServiceUnavailableException('configured_policy_current_authority_unavailable');
      const configScope=policyCatalogFenceScope(receipt.tenantId);
      const config=await this.records.findOne({tenantId:receipt.tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:receipt.registryId}).session(session).lean().exec();
      if(config?.data?.phase!=='final'||config.data.state!=='enabled'||config.data.projectionSeq!==receipt.projectionSeq||
        config.data.calibrationVersion!==receipt.calibrationVersion||config.data.payloadHash!==receipt.projectionHash)
        throw new ServiceUnavailableException('configured_policy_projection_changed');
      if(receipt.commercialAuthority){
        const plan=await this.records.findOne({tenantId:receipt.tenantId,policyId:configScope.policyId,kind:'i4.plan-head',key:'head'}).session(session).lean().exec();
        const current={version:1,planGeneration:plan?.data?.fence?.planGeneration,authorityEventId:plan?.data?.authorityEventId,payloadHash:plan?.data?.payloadHash};
        if(canonical(current)!==canonical(receipt.commercialAuthority))throw new ServiceUnavailableException('configured_policy_plan_changed');
      }
      const key={tenantId:receipt.tenantId,policyId,kind:'i4.configured-action-intake',key:'receipt'};
      const retained=await this.records.findOne(key).session(session).lean().exec();
      if(canonical(retained?.data?.receipt)!==canonical(receipt))throw new ServiceUnavailableException('configured_policy_action_unavailable');
      const joined=await this.records.findOne({tenantId:receipt.tenantId,policyId:source.policyId,kind:'i4.configured-effect-pending',key:source.key}).session(session).lean().exec();
      if(joined?.data?.status!=='joined'||joined.data.join?.actionId!==receipt.actionId||joined.data.join?.receiptHash!==receiptHash||
        joined.data.join?.sourceCausalActionId!==source.causalActionId)
        throw new ServiceUnavailableException('configured_policy_source_unavailable');
      const sourceRow=await this.records.findOne({tenantId:receipt.tenantId,policyId:sourceControlPolicyId(receipt.tenantId),
        kind:SOURCE_COMPLETION_KIND,key:source.causalActionId}).session(session).lean().exec();
      const completionReceipt=SourceProducerCompletionSchema.safeParse(sourceRow?.data);
      if(!completionReceipt.success||ruleEpisodeHash(completionReceipt.data)!==joined.data.join.sourceCompletionHash)
        throw new ServiceUnavailableException('configured_policy_source_unavailable');
      const ref=completionReceipt.data.references.find(value=>value.kind==='source_actionable'&&value.registryId===receipt.registryId);
      if(!ref||ref.kind!=='source_actionable')throw new ServiceUnavailableException('configured_policy_source_unavailable');
      const fact=await this.source.readCurrentInSession(session,ref);
      if(!fact||fact.eventId!==joined.data.join.detectionId||fact.causalActionId!==source.causalActionId)
        throw new ServiceUnavailableException('configured_policy_source_unavailable');
      const anchorFence=await this.alerts.updateOne({tenantId:receipt.tenantId,id:fact.eventId,cameraId:receipt.registryId,
        incidentId:fact.incidentId,incidentJournalRevision:fact.sourceRevision},{$inc:{notificationSelectionUseFence:1}},{session}).exec();
      if(anchorFence.matchedCount!==1)throw new ServiceUnavailableException('configured_policy_source_unavailable');
      if(positive){
        const sibling=await this.records.findOne({tenantId:receipt.tenantId,policyId:positive.policyId,kind:'i4.configured-effect-pending',key:positive.key}).session(session).lean().exec();
        const candidate=sibling?.data?.candidate,association=sibling?.data?.join;
        if(sibling?.data?.status!=='joined'||candidate?.actionId!==receipt.actionId||candidate.receiptHash!==receiptHash||candidate.effectHash!==positive.effectHash||
          candidate.decisionId!==decisionId||candidate.ruleId!==completion.ruleId||candidate.registryId!==receipt.registryId||candidate.detectionId!==positive.detectionId||
          candidate.sourceEventId!==positive.sourceEventId||candidate.operation!==positive.operation||candidate.legacyPayloadHash!==positive.legacyPayloadHash||
          association?.actionId!==receipt.actionId||association.receiptHash!==receiptHash||association.effectHash!==positive.effectHash||
          association.detectionId!==positive.detectionId||association.sourceCausalActionId!==positive.causalActionId)
          throw new ServiceUnavailableException('configured_policy_other_positive_unjoined');
        const siblingRow=await this.records.findOne({tenantId:receipt.tenantId,policyId:sourceControlPolicyId(receipt.tenantId),
          kind:SOURCE_COMPLETION_KIND,key:positive.causalActionId}).session(session).lean().exec();
        const siblingReceipt=SourceProducerCompletionSchema.safeParse(siblingRow?.data);
        if(!siblingReceipt.success||ruleEpisodeHash(siblingReceipt.data)!==association.sourceCompletionHash)
          throw new ServiceUnavailableException('configured_policy_other_positive_unjoined');
        const siblingRef=siblingReceipt.data.references.find(value=>value.kind==='source_actionable'&&value.registryId===receipt.registryId);
        if(!siblingRef||siblingRef.kind!=='source_actionable')throw new ServiceUnavailableException('configured_policy_other_positive_unjoined');
        const siblingFact=await this.source.readCurrentInSession(session,siblingRef);
        if(!siblingFact||siblingFact.eventId!==positive.detectionId||siblingFact.causalActionId!==positive.causalActionId)
          throw new ServiceUnavailableException('configured_policy_other_positive_unjoined');
        const alert=await this.alerts.findOne({tenantId:receipt.tenantId,id:siblingFact.eventId,cameraId:receipt.registryId,
          ruleEpisodeOperation:positive.operation,ruleEpisodePayloadHash:positive.legacyPayloadHash,ruleEpisodeSourceEventId:positive.sourceEventId,
          'payload.aiRule.ruleId':completion.ruleId,'payload.aiRule.episodeId':checkpoint.episodeId,
          'payload.aiRule.ruleRevisionId':checkpoint.ruleRevisionId,'payload.aiRule.ruleHash':checkpoint.ruleHash,
          'payload.aiRule.geometryId':checkpoint.geometry.id,'payload.aiRule.geometryRevisionId':checkpoint.geometry.revisionId,
          'payload.aiRule.geometryHash':checkpoint.geometry.hash,'payload.aiRule.calibrationVersion':checkpoint.geometry.calibrationVersion}).session(session).lean().exec();
        if(!alert)throw new ServiceUnavailableException('configured_policy_opening_identity_conflict');
        const siblingFence=await this.alerts.updateOne({_id:alert._id,tenantId:receipt.tenantId,id:siblingFact.eventId,
          cameraId:receipt.registryId,incidentId:siblingFact.incidentId,incidentJournalRevision:siblingFact.sourceRevision,
          ruleEpisodeOperation:positive.operation,ruleEpisodePayloadHash:positive.legacyPayloadHash,ruleEpisodeSourceEventId:positive.sourceEventId},
          {$inc:{notificationSelectionUseFence:1}},{session}).exec();
        if(siblingFence.matchedCount!==1)throw new ServiceUnavailableException('configured_policy_source_unavailable');
      }
      const siblingProof=positive&&positive.causalActionId!==source.causalActionId?{positiveSourceCausalActionId:positive.causalActionId,positiveEffectHash:positive.effectHash}:{};
      const result={version:1,actionId:receipt.actionId,receiptHash,causalActionId:source.causalActionId,decisionId,decisionHash:decision.decisionHash,
        result:completion.result,checkpointHash:checkpoint.payloadHash,sourceEventId:decision.sourceEventId??null,...siblingProof};
      const record={tenantId:receipt.tenantId,policyId,kind:'i4.configured-policy-decision',key:digest([decisionId,source.causalActionId])};
      const existing=await this.records.findOne(record).session(session).lean().exec();
      if(existing&&canonical(existing.data)!==canonical(result))throw new ServiceUnavailableException('configured_policy_decision_conflict');
      if(!existing)await this.records.create([{...record,data:result}],{session});
      await session.commitTransaction();
      return {status:completion.result==='unknown'?'held' as const:'retained' as const};
    }catch(error){if(session.inTransaction())await session.abortTransaction();throw error;}finally{await session.endSession();}
  }
  onModuleDestroy(){this.client?.close();}
}
