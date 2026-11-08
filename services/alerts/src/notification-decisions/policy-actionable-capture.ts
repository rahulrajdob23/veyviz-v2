import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection,Model} from 'mongoose';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {ActionableFactSchema,TriggerSchema,actionableReference,occurrenceId,ownerReferenceKey,type NotificationTransaction} from './notification-decisions.contract';
import {NotificationDecisionsService} from './notification-decisions.service';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {PolicyProgressIdentitySchema,type PolicyProgressIdentity} from './configured-policy-progress';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyV1Schema,PolicyFactSchema,policyHash,type PolicyTransaction,type ActionableFact,type PolicyFact} from '../response-policy/response-policy.contract';
import {ResponsePolicySchema} from '@veyviz/contracts/dist/response-policy-v2';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {configuredDetectionPolicyId} from './configured-action-intake';

const unavailable=()=>new ServiceUnavailableException('policy_actionable_capture_unavailable');
export const policyFactLineage=(fact:PolicyFact)=>{const lineage=[fact.tenantId,fact.registryId,fact.sourceId,fact.kind,fact.episodeId,fact.incidentId,
  fact.openingSourceId,fact.firstSeenAt,fact.sourceRevision,fact.ruleRevisionId,fact.predicateIndex,fact.domainClass,fact.location,
  fact.originalSeverity,fact.qualifiedAtOpen,fact.predecessorEpisodeId??null];
  return policyHash(fact.kind==='ledger_overdue'&&fact.status==='observed_occurrence'?[...lineage,fact.taskPolicyRevision,fact.taskCycleId,fact.historicalOccurrence]:
    fact.kind==='rule'&&fact.status==='observed_occurrence'&&fact.predicateTransition?[...lineage,fact.predicateTransition]:
    fact.kind==='external_alert'&&fact.status==='observed_occurrence'&&fact.historicalVisitOccurrence?[...lineage,fact.historicalVisitOccurrence]:lineage);
};
/** New checkpoint fact IDs may advance; a reminder must retain exactly the original stage's real occurrences. */
export async function policyActionableLineageInSession(tx:PolicyTransaction,parent:ActionableFact,next:ActionableFact){
  if(!tx.session?.inTransaction()||parent.factIds.length!==next.factIds.length||new Set(next.factIds).size!==next.factIds.length)return false;
  const prior:PolicyFact[]=[],current:PolicyFact[]=[];
  for(const id of parent.factIds){const fact=PolicyFactSchema.safeParse(await tx.get('verified-fact',id));if(!fact.success||fact.data.tenantId!==parent.tenantId)return false;prior.push(fact.data);}
  for(const id of next.factIds){const fact=PolicyFactSchema.safeParse(await tx.get('verified-fact',id));if(!fact.success||fact.data.tenantId!==next.tenantId)return false;current.push(fact.data);}
  return policyHash(prior.map(policyFactLineage).sort())===policyHash(current.map(policyFactLineage).sort());
}

/** Reuses the original SOURCE occurrence; this does not resolve a reason cut or dispatch. */
export class PolicyActionableCapture{
  private readonly rows:Model<ResponsePolicyRecord>;private readonly store:MongoNotificationDecisionStore;
  constructor(connection:Connection,private readonly source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.store=new MongoNotificationDecisionStore(connection);
  }
  /** Recheck the retained SOURCE, enrollment and configured opening without capturing anything. */
  async verifyRetainedOpening(tx:PolicyTransaction,rawIdentity:PolicyProgressIdentity,rawFact:unknown){
    const identity=PolicyProgressIdentitySchema.parse(rawIdentity),fact=ActionableFactSchema.parse(rawFact),session=tx.session;
    if(!session?.inTransaction()||fact.kind!=='stage'||fact.tenantId!==identity.tenantId||fact.policyId!==identity.policyId||!fact.registryIds.includes(identity.registryId))throw unavailable();
    const sourceScope={tenantId:identity.tenantId,policyId:sourceControlPolicyId(identity.tenantId)};
    const snapshotRow=await this.rows.findOne({...sourceScope,kind:'i4.policy-candidates',key:identity.causalActionId}).session(session).lean().exec();
    const completionRow=await this.rows.findOne({...sourceScope,kind:SOURCE_COMPLETION_KIND,key:identity.causalActionId}).session(session).lean().exec();
    const persisted=await this.rows.findOne({tenantId:identity.tenantId,policyId:identity.policyId,kind:'actionable',key:fact.id}).session(session).lean().exec();
    const policyRow=await this.rows.findOne({tenantId:identity.tenantId,policyId:identity.policyId,kind:'revision',key:String(fact.policyRevision)}).session(session).lean().exec();
    const intakePolicy=`i4-configured-intake:${policyHash([identity.tenantId,identity.registryId,identity.actionId])}`;
    const intake=await this.rows.findOne({tenantId:identity.tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).session(session).lean().exec();
    const decision=await this.rows.findOne({tenantId:identity.tenantId,policyId:intakePolicy,kind:'i4.configured-policy-decision',
      key:policyHash([identity.decisionId,identity.causalActionId])}).session(session).lean().exec();
    const snapshot=PolicyCandidateSnapshotSchema.safeParse(snapshotRow?.data),completion=SourceProducerCompletionSchema.safeParse(completionRow?.data),policy=ResponsePolicySchema.safeParse(policyRow?.data),receipt=ConfiguredActionReceiptSchema.safeParse(intake?.data?.receipt);
    if(!snapshot.success||!completion.success||!policy.success||!receipt.success||ruleEpisodeHash(persisted?.data)!==ruleEpisodeHash(fact)||
      snapshot.data.tenantId!==identity.tenantId||snapshot.data.registryId!==identity.registryId||snapshot.data.causalActionId!==identity.causalActionId||
      completion.data.tenantId!==identity.tenantId||completion.data.causalActionId!==identity.causalActionId||
      policy.data.tenantId!==identity.tenantId||policy.data.policyId!==fact.policyId||policy.data.revision!==fact.policyRevision||
      receipt.data.tenantId!==identity.tenantId||receipt.data.registryId!==identity.registryId||receipt.data.actionId!==identity.actionId||receipt.data.receiptHash!==identity.receiptHash||
      !receipt.data.completions.some(row=>row.decisionId===identity.decisionId&&row.decisionHash===identity.decisionHash&&row.result==='true')||
      decision?.data?.actionId!==identity.actionId||decision.data.receiptHash!==identity.receiptHash||decision.data.decisionId!==identity.decisionId||
      decision.data.decisionHash!==identity.decisionHash||decision.data.result!=='true')throw unavailable();
    const enrollment=[...snapshot.data.candidates,...snapshot.data.pinnedCases].filter(row=>row.policyId===fact.policyId&&row.revision===fact.policyRevision&&row.policyHash===policyHash(policy.data));
    if(!enrollment.length||snapshot.data.pinnedCases.some(row=>row.policyId===fact.policyId)&&
      !snapshot.data.pinnedCases.some(row=>row.policyId===fact.policyId&&row.revision===fact.policyRevision&&row.caseId===fact.caseId))throw unavailable();
    const ref=completion.data.references.find(value=>value.kind==='source_actionable'&&value.registryId===identity.registryId);
    if(!ref||ref.kind!=='source_actionable')throw unavailable();
    const source=await this.source.readCurrentInSession(session,ref);
    if(!source||source.tenantId!==identity.tenantId||source.registryId!==identity.registryId||source.causalActionId!==identity.causalActionId)throw unavailable();
    for(const reference of completion.data.references){
      if(reference.kind!=='source_actionable')throw unavailable();
      const current=reference.id===ref.id?source:await this.source.readCurrentInSession(session,reference);
      if(!current||current.tenantId!==source.tenantId||current.registryId!==source.registryId||current.eventId!==source.eventId||
        current.incidentId!==source.incidentId||current.causalActionId!==source.causalActionId)throw unavailable();
    }
    const joins=await this.rows.find({tenantId:identity.tenantId,policyId:configuredDetectionPolicyId(identity.tenantId,identity.registryId,source.eventId),
      kind:'i4.configured-effect-pending','data.status':'joined','data.join.sourceCausalActionId':identity.causalActionId,
      'data.join.actionId':identity.actionId,'data.join.receiptHash':identity.receiptHash,'data.candidate.decisionId':identity.decisionId})
      .limit(2).session(session).lean().exec();
    if(joins.length!==1||joins[0].data?.join?.detectionId!==source.eventId||
      joins[0].data?.join?.sourceCompletionHash!==ruleEpisodeHash(completion.data)||
      joins[0].data?.candidate?.effectHash!==joins[0].data?.join?.effectHash||
      !receipt.data.effects.some(effect=>effect.effectHash===joins[0].data?.join?.effectHash&&effect.decisionId===identity.decisionId&&
        effect.ruleId===joins[0].data?.candidate?.ruleId&&effect.operation==='open'))throw unavailable();
    return {identity,source,completion:completion.data,snapshot:snapshot.data,join:joins[0]};
  }
  /** Timer path: recover the exact original stage, never invent a new SOURCE event. */
  async captureReminder(tx:PolicyTransaction,rawFact:unknown){
    const fact=ActionableFactSchema.parse(rawFact),session=tx.session;
    if(fact.kind!=='reminder'||!session?.inTransaction())throw unavailable();
    const parentId=`response-occurrence:${policyHash([fact.caseId,fact.stageId,null])}`;
    const parent=ActionableFactSchema.safeParse(await tx.get('actionable',parentId));
    const origin=await tx.get<{version:number;identity:PolicyProgressIdentity;parentId:string;parentHash:string}>('i4.policy-actionable-origin',parentId);
    const state=await tx.get<{id:string;status:string;revision:number;acknowledged:boolean;stages:Record<string,{at:number;lastReminderAt:number}>}>('case',fact.caseId);
    const policy=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(fact.policyRevision)));
    if(!policy.success||policy.data.tenantId!==fact.tenantId||policy.data.policyId!==fact.policyId||policy.data.revision!==fact.policyRevision)throw unavailable();
    if(!parent.success||parent.data.kind!=='stage'||!origin||origin.version!==1||origin.parentId!==parentId||
      origin.parentHash!==ruleEpisodeHash(parent.data)||parent.data.tenantId!==fact.tenantId||parent.data.policyId!==fact.policyId||
      parent.data.policyRevision!==fact.policyRevision||parent.data.caseId!==fact.caseId||parent.data.stageId!==fact.stageId||
      !await policyActionableLineageInSession(tx,parent.data,fact)||ruleEpisodeHash(parent.data.incidentIds)!==ruleEpisodeHash(fact.incidentIds)||
      ruleEpisodeHash(parent.data.registryIds)!==ruleEpisodeHash(fact.registryIds)||ruleEpisodeHash(parent.data.routeRefs)!==ruleEpisodeHash(fact.routeRefs)||
      !state||state.id!==fact.caseId||state.status!=='active'||(state.acknowledged&&policy.data.acknowledgement==='stop_reminders')||state.revision!==fact.policyRevision||
      !state.stages[fact.stageId]||fact.occurredAt!==state.stages[fact.stageId].lastReminderAt)throw unavailable();
    // Recheck the original immutable owner proof and enrollment in this same session.
    await this.capture(tx,PolicyProgressIdentitySchema.parse(origin.identity),parent.data);
    const transitionId=`policy-reminder:${ruleEpisodeHash([fact.tenantId,fact.id])}`;
    const trigger=TriggerSchema.parse({version:1,tenantId:fact.tenantId,causalActionId:transitionId,
      kind:'reminder',transitionId,registryIds:fact.registryIds});
    const authority={assertTriggerInSession:async(notificationTx:NotificationTransaction,checked:unknown,actual:unknown)=>
      notificationTx.session===session&&ruleEpisodeHash(checked)===ruleEpisodeHash(fact)&&ruleEpisodeHash(actual)===ruleEpisodeHash(trigger),
      assertCutInSession:async()=>false,current:async()=>null};
    return new NotificationDecisionsService(this.store,authority).captureInSession(session,fact,trigger);
  }
  async capture(tx:PolicyTransaction,rawIdentity:PolicyProgressIdentity,rawFact:unknown){
    return this.captureOriginal(tx,rawIdentity,rawFact,false);
  }
  /** A timer stage has its own causal occurrence and never reopens the sealed SOURCE cut. */
  async captureTransition(tx:PolicyTransaction,identity:PolicyProgressIdentity,fact:unknown){
    return this.captureOriginal(tx,identity,fact,true);
  }
  private async captureOriginal(tx:PolicyTransaction,rawIdentity:PolicyProgressIdentity,rawFact:unknown,transition:boolean){
    const identity=PolicyProgressIdentitySchema.parse(rawIdentity),fact=ActionableFactSchema.parse(rawFact),session=tx.session;
    if(!session?.inTransaction()||fact.kind!=='stage'||fact.tenantId!==identity.tenantId||fact.policyId!==identity.policyId||
      !fact.registryIds.includes(identity.registryId))throw unavailable();
    const current=await tx.get<{id:string;status:string;revision:number;stages:Record<string,{at:number}>}>('case',fact.caseId);
    if(!current||current.id!==fact.caseId||current.status!=='active'||current.revision!==fact.policyRevision||
      !current.stages[fact.stageId]||current.stages[fact.stageId].at!==fact.occurredAt)throw unavailable();
    const {source,completion,snapshot,join}=await this.verifyRetainedOpening(tx,identity,fact);
    const transitionId=`policy-stage:${ruleEpisodeHash([identity.tenantId,fact.id])}`;
    const trigger=TriggerSchema.parse(transition?{version:1,tenantId:identity.tenantId,causalActionId:transitionId,
      kind:'scheduled_transition',transitionId,registryIds:fact.registryIds}:{version:1,tenantId:identity.tenantId,causalActionId:identity.causalActionId,
      kind:'source_event',triggerEventId:source.eventId,registryIds:[source.registryId]});
    const authority={assertTriggerInSession:async(notificationTx:NotificationTransaction,checked:unknown,actual:unknown)=>{
      if(notificationTx.session!==session||ruleEpisodeHash(checked)!==ruleEpisodeHash(fact)||ruleEpisodeHash(actual)!==ruleEpisodeHash(trigger))return false;
      const head=await notificationTx.get<{trigger:unknown;references:unknown[]}>('i4.intent','head');
      if(transition)return !head||ruleEpisodeHash(head.trigger)===ruleEpisodeHash(trigger);
      if(!head||ruleEpisodeHash(head.trigger)!==ruleEpisodeHash(trigger)||!Array.isArray(head.references))return false;
      // The original SOURCE references must already be enrolled, with their exact immutable hashes.
      return completion.references.every(expected=>head.references.some(value=>ruleEpisodeHash(value)===ruleEpisodeHash(expected)));
    },assertCutInSession:async()=>false,current:async()=>null};
    const result=await new NotificationDecisionsService(this.store,authority).captureInSession(session,fact,trigger);
    if(result.occurrenceId!==occurrenceId(trigger))throw unavailable();
    await tx.append('i4.policy-actionable-origin',fact.id,{version:1,identity,parentId:fact.id,parentHash:ruleEpisodeHash(fact),
      source:{policyId:join.policyId,key:join.key,causalActionId:identity.causalActionId},
      sourceCompletionHash:ruleEpisodeHash(completion),joinHash:ruleEpisodeHash(join.data),snapshotHash:ruleEpisodeHash(snapshot)});
    return {occurrenceId:result.occurrenceId,reference:actionableReference(fact),referenceKey:ownerReferenceKey(actionableReference(fact))};
  }
}
