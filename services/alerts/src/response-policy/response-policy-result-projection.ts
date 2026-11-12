import {staffSourceAnchor} from '../notification-decisions/staff-source-anchor';
import type {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection,Model} from 'mongoose';
import {z} from 'zod';
import {ResponsePolicyResultV1Schema,RESPONSE_POLICY_CHANGED_EVENT,RESPONSE_POLICY_STAFF_EVENT,type ResponsePolicyResultV1} from '@veyviz/contracts/dist/response-policy-result-v1';
import {formatResponsePolicyExplanation,formatResponsePolicyV2Explanation,type ResponseExplanationFact} from '@veyviz/contracts/dist/response-policy-explanation-v1';
import {AlertIncidentEntity} from '../models/alert-incident.model';
import {AlertEntity} from '../models/alert.model';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {ALERTS_OUTBOX_MODEL,type AlertsWorkflowOutboxEntity} from '../workflow/alerts-outbox.store';
import {assertWorkspaceActive} from '../services/alerts-workspace.store';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {PolicyFactSchema,policyHash,type PolicyTransaction,type ResponsePolicyV1,type CaseState,type ActionableFact} from './response-policy.contract';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import type {ResponsePolicyV2EvidenceCut} from './response-policy-v2-evidence.owner';
import {GENERIC_EVENT_ADMISSION_KIND,GenericEventAdmissionReceiptSchema} from './response-policy-v2-generic-admission';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import type {SourceActionableReference} from '../notification-decisions/notification-decisions.contract';

const unavailable=()=>new ServiceUnavailableException('response_result_projection_unavailable');
const displaySchema=z.object({eventName:z.string().min(1).max(200),locationName:z.string().max(200).optional(),
  value:z.number().finite().optional(),unit:z.string().max(80).optional(),receivedAt:z.number().int().nonnegative().safe().optional()}).strict();
const nativeOpeningSchema=z.object({ruleId:z.string().min(1).max(200),episodeId:z.string().min(1).max(200)}).passthrough();
const severityRank=(value:string)=>['low','medium','high','critical'].indexOf(value)+1;
/** Only an existing same-owner evaluator transaction may project its retained committed decision. */
export class ResponsePolicyResultProjection{
  private readonly rows:Model<ResponsePolicyRecord>;private readonly incidents:Model<AlertIncidentEntity>;
  private readonly alerts:Model<AlertEntity>;private readonly generations:Model<AlertTriageGenerationEntity>;
  private readonly outbox:Model<AlertsWorkflowOutboxEntity>;
  constructor(private readonly connection:Connection,private readonly source?:Pick<MongoNotificationSourceOwner,'readCurrentInSession'> & Partial<Pick<MongoNotificationSourceOwner,'readRetainedGenericInSession'>>){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.incidents=connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);
    this.alerts=connection.model<AlertEntity>(AlertEntity.name);this.generations=connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);this.outbox=connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL);
    if([this.rows,this.incidents,this.alerts,this.generations,this.outbox].some(model=>model.db!==connection))throw unavailable();
  }
  async record(tx:PolicyTransaction,policy:ResponsePolicyV1,state:CaseState,actionables:ActionableFact[]){
    return this.recordCommitted(tx,policy,state,actionables);
  }
  /** V2 facts must be retained native owner facts; a catalog SOURCE alone is not a clock proof. */
  async recordV2(tx:PolicyTransaction,policy:ResponsePolicyV2,state:CaseState,actionables:ActionableFact[],cut:ResponsePolicyV2EvidenceCut){
    if(cut.context.policyHash!==policyHash(policy)||cut.context.tenantId!==policy.tenantId||cut.context.policyId!==policy.policyId||
      cut.context.policyRevision!==policy.revision||!state.v2)throw unavailable();
    return this.recordCommitted(tx,policy,state,actionables,cut);
  }
  /** A verified task closure updates retained results; it creates no notification action. */
  async recordV2TaskClosure(tx:PolicyTransaction,policy:ResponsePolicyV2,state:CaseState){
    if(state.status==='active'||!state.v2||state.v2.policyHash!==policyHash(policy)||state.v2.policyRevision!==policy.revision)throw unavailable();
    return this.recordCommitted(tx,policy,state,[]);
  }
  private async recordCommitted(tx:PolicyTransaction,policy:ResponsePolicyV1|ResponsePolicyV2,state:CaseState,actionables:ActionableFact[],cut?:ResponsePolicyV2EvidenceCut){
    const session=tx.session;if(!session?.inTransaction()||state.tenantId!==policy.tenantId||state.policyId!==policy.policyId||state.revision!==policy.revision||
      policyHash(await tx.get('case',state.id))!==policyHash(state)||policyHash(await tx.get('revision',String(policy.revision)))!==policyHash(policy))throw unavailable();
    const fence=await this.generations.findOneAndUpdate({tenantId:policy.tenantId},{$inc:{concurrencyVersion:1},$setOnInsert:{generation:0}},
      {upsert:true,new:true,session,setDefaultsOnInsert:false}).lean().exec();assertWorkspaceActive(fence);
    const changes=new Map<string,Set<string>>();
    const changed=(incidentId:string,registryIds:string[])=>{const all=changes.get(incidentId)??new Set<string>();registryIds.forEach(id=>all.add(id));changes.set(incidentId,all);};
    if(state.status!=='active'){
      const prior=await this.rows.find({tenantId:policy.tenantId,policyId:policy.policyId,kind:'incident-response','data.view.caseId':state.id,'data.view.state':'active'}).session(session).lean().exec();
      for(const row of prior){const view=ResponsePolicyResultV1Schema.parse(row.data.view),next={...view,state:state.status==='withdrawn'?'withdrawn' as const:'resolved' as const};
        await this.rows.updateOne({_id:row._id,tenantId:policy.tenantId},{$set:{'data.view':next}},{session}).exec();
        await tx.append('response-result-history',policyHash([view.decisionId,state.version,state.status]),next);changed(row.data.incidentId as string,view.registryIds);}
    }else for(const actionable of actionables){
      if(actionable.kind==='resolution')throw unavailable();
      if(actionable.tenantId!==policy.tenantId||actionable.policyId!==policy.policyId||actionable.policyRevision!==policy.revision||actionable.caseId!==state.id||
        policyHash(await tx.get('actionable',actionable.id))!==policyHash(actionable)||!actionable.factIds.length||new Set(actionable.factIds).size!==actionable.factIds.length)throw unavailable();
      if(policy.schemaVersion==='responsePolicyV2'){
        const witness=state.v2?.committedStages[actionable.stageId];
        if(!witness||policyHash([...new Set(witness.factIds)].sort())!==policyHash([...actionable.factIds].sort()))throw unavailable();
      }
      const already=await tx.get<ResponsePolicyResultV1>('response-result-decision',actionable.id);if(already){const old=ResponsePolicyResultV1Schema.parse(already);if(old.decisionId!==actionable.id||old.tenantId!==policy.tenantId||old.policyId!==policy.policyId||old.policyRevision!==policy.revision||old.caseId!==state.id||old.stageId!==actionable.stageId)throw unavailable();continue;}
      const selected:ResponseExplanationFact[]=[];
      const staffAnchors:Array<{fact:ReturnType<typeof PolicyFactSchema.parse>;source:AlertEntity;incident:AlertIncidentEntity}>=[];
      const genericStaffAnchors:Array<{factId:string;factHash:string;incidentId:string;registryId:string;causalActionId:string}>=[];
      for(const id of actionable.factIds){
        const generic=policy.schemaVersion==='responsePolicyV2'?cut?.context.facts.find(value=>value.id===id&&value.sourceKind==='alert_type'):undefined;
        if(generic){
          const mapped=cut!.facts.filter(value=>value.factId===id),accepted=state.v2?.acceptedFacts.filter(value=>value.id===id&&value.payloadHash===generic.payloadHash);
          const row=await this.rows.findOne({tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId),kind:GENERIC_EVENT_ADMISSION_KIND,key:id}).session(session).lean().exec();
          const receipt=GenericEventAdmissionReceiptSchema.safeParse(row?.data);
          if(!this.source?.readRetainedGenericInSession||!receipt.success||receipt.data.reference.kind!=='source_actionable'||mapped.length!==1||accepted?.length!==1||
            receipt.data.reference.id!==id||receipt.data.reference.hash!==generic.payloadHash||!cut!.context.retainedFactHashes.has(generic.payloadHash)||
            mapped[0].payloadHash!==generic.payloadHash||mapped[0].registryId!==generic.registryId||mapped[0].incidentId!==receipt.data.incidentId)throw unavailable();
          const sourceFact=await this.source.readRetainedGenericInSession(session,receipt.data.reference as SourceActionableReference),admission=receipt.data.admission;
          if(!sourceFact||sourceFact.origin||sourceFact.edge!=='exact_type'||sourceFact.eventId!==admission.eventId||
            sourceFact.occurredAt!==admission.occurredAtMs||sourceFact.incidentId!==receipt.data.incidentId||sourceFact.registryId!==generic.registryId)throw unavailable();
          const source=await this.alerts.findOne({tenantId:policy.tenantId,id:sourceFact.eventId,incidentId:sourceFact.incidentId,cameraId:sourceFact.registryId}).session(session).lean().exec();
          const incident=await this.incidents.findOne({tenantId:policy.tenantId,id:sourceFact.incidentId,cameraId:sourceFact.registryId}).session(session).lean().exec();
          if(!source||!incident||source.severity!==sourceFact.severity||admission.receivedAtMs<admission.occurredAtMs)throw unavailable();
          genericStaffAnchors.push({factId:id,factHash:generic.payloadHash,incidentId:sourceFact.incidentId,registryId:sourceFact.registryId,causalActionId:sourceFact.causalActionId});
          const label=source.typeLabel?.trim()||source.type||incident.type;if(!label)throw unavailable();
          selected.push({id,incidentId:sourceFact.incidentId,eventId:sourceFact.eventId,registryId:sourceFact.registryId,sourceId:generic.sourceId,
            eventName:label,sourceAt:admission.occurredAtMs,confirmedAt:admission.receivedAtMs,receivedAt:admission.receivedAtMs,
            sourceTimeAssurance:admission.assurance==='bounded'?'producer_reported_bounded':'producer_reported_unverified',originalSeverity:sourceFact.severity});
          continue;
        }
        const fact=PolicyFactSchema.parse(await tx.get('verified-fact',id));
        const retained=policy.schemaVersion==='responsePolicyV2'
          ? !!cut&&state.v2?.acceptedFacts.some(value=>value.id===id&&value.payloadHash===policyHash(fact))&&
            cut.context.facts.some(value=>value.id===id&&value.payloadHash===policyHash(fact))&&cut.context.retainedFactHashes.has(policyHash(fact))&&
            cut.facts.some(value=>value.factId===id&&value.payloadHash===policyHash(fact)&&value.incidentId===fact.incidentId&&value.registryId===fact.registryId)
          : state.facts.some(value=>value.id===id&&policyHash(value)===policyHash(fact));
        if(fact.tenantId!==policy.tenantId||!retained||policy.schemaVersion==='responsePolicyV2'&&
          (fact.kind!=='rule'||!fact.clockVerified||fact.simulation||!fact.qualifiedAtOpen))throw unavailable();
        const incident=await this.incidents.findOne({tenantId:policy.tenantId,id:fact.incidentId,cameraId:fact.registryId}).session(session).lean().exec();if(!incident)throw unavailable();
        const source=await this.alerts.findOne({tenantId:policy.tenantId,cameraId:fact.registryId,incidentId:fact.incidentId,$or:[{id:fact.openingSourceId},{ruleEpisodeSourceEventId:fact.openingSourceId}]}).session(session).lean().exec();
        if(!source?.id||source.severity!==fact.originalSeverity)throw unavailable();
        if(fact.kind==='rule')staffAnchors.push({fact,source,incident});
        const display=displaySchema.safeParse(Reflect.get(fact,'display'));
        const label=display.success?display.data.eventName:source?.typeLabel?.trim()||incident.ruleName?.trim()||source?.type||incident.type;
        if(!label)throw unavailable();
        selected.push({id:fact.id,incidentId:fact.incidentId,eventId:source.id,registryId:fact.registryId,sourceId:fact.sourceId,episodeId:fact.episodeId,
          ...(fact.predicateIndex===undefined?{}:{predicateIndex:fact.predicateIndex}),eventName:label,sourceAt:fact.firstSeenAt,confirmedAt:fact.occurredAt,
          originalSeverity:fact.originalSeverity,...(display.success?{...(display.data.value===undefined?{}:{value:display.data.value}),...(display.data.unit?{unit:display.data.unit}:{}),
            ...(display.data.locationName?{locationName:display.data.locationName}:{}),...(display.data.receivedAt===undefined?{}:{receivedAt:display.data.receivedAt})}:{}),
          ...(!display.success&&source?.receivedAt!==undefined?{receivedAt:source.receivedAt}:{})});
      }
      const registryIds=[...new Set(selected.map(fact=>fact.registryId))].sort(),incidentIds=[...new Set(selected.map(fact=>fact.incidentId))].sort();
      if(policyHash(registryIds)!==policyHash([...actionable.registryIds].sort())||policyHash(incidentIds)!==policyHash([...actionable.incidentIds].sort()))throw unavailable();
      const severity=[actionable.severity,...selected.map(fact=>fact.originalSeverity)].sort((a,b)=>severityRank(b)-severityRank(a))[0];
      const view=ResponsePolicyResultV1Schema.parse({version:1,decisionId:actionable.id,tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,
        caseId:state.id,stageId:actionable.stageId,state:'active',severity,occurredAt:actionable.occurredAt,
        ...(policy.schemaVersion==='responsePolicyV2'&&state.v2?.committedStages[actionable.stageId]?.timeKind==='unknown'?{occurredAtAuthority:'owner_decision' as const}:{}),
        ...(policy.schemaVersion==='responsePolicyV2'&&state.v2?.committedStages[actionable.stageId]?.coverageOrigin==='simulated'?{coverageOrigin:'simulated' as const}:{}),policyName:policy.name??'Response policy',
        ...(policy.staffInstruction?{staffInstruction:policy.staffInstruction}:{}),explanation:policy.schemaVersion==='responsePolicyV2'
          ? formatResponsePolicyV2Explanation(policy,actionable.stageId,selected,actionable.kind)
          : formatResponsePolicyExplanation(policy,actionable.stageId,selected,actionable.kind),registryIds,incidentIds,
        facts:selected.map(({sourceId:_source,episodeId:_episode,predicateIndex:_predicate,...fact})=>fact)});
      await tx.append('response-result-decision',actionable.id,view);await tx.append('response-result-history',actionable.id,view);
      if(policy.followUp&&actionable.kind==='stage'){
        if(policy.schemaVersion==='responsePolicyV2'&&genericStaffAnchors.length){
          if(staffAnchors.length||policy.selectors.some(selector=>selector.kind!=='alert_type'))throw new ServiceUnavailableException('response_policy_follow_up_source_unavailable');
          const origin=await tx.get<{version:number;tenantId:string;policyId:string;policyRevision:number;policyHash:string;caseId:string;stageId:string;causalActionId:string;sourceFactId:string;sourceFactHash:string;actionableHash:string}>('i3.generic-actionable-origin',actionable.id);
          const matches=genericStaffAnchors.filter(value=>value.factId===origin?.sourceFactId&&value.factHash===origin?.sourceFactHash);
          if(!origin||origin.version!==1||origin.tenantId!==policy.tenantId||origin.policyId!==policy.policyId||origin.policyRevision!==policy.revision||
            origin.policyHash!==policyHash(policy)||origin.caseId!==state.id||origin.stageId!==actionable.stageId||origin.actionableHash!==policyHash(actionable)||matches.length!==1||matches[0].causalActionId!==origin.causalActionId)
            throw new ServiceUnavailableException('response_policy_follow_up_source_unavailable');
          const selected=matches[0],payload={version:2,tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,decisionId:actionable.id,
            caseId:state.id,factId:selected.factId,incidentId:selected.incidentId,registryId:selected.registryId,sourceFactHash:selected.factHash};
          await this.outbox.create([{tenantId:policy.tenantId,eventType:RESPONSE_POLICY_STAFF_EVENT,aggregateId:actionable.id,
            idempotencyKey:`staff-follow-up:${policyHash([policy.tenantId,policy.policyId,actionable.id])}`,payload,status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session});
        }else{
        const anchor=await staffSourceAnchor(this.connection,this.source,tx,actionable),matches=staffAnchors.filter(item=>item.fact.id===anchor.factId);
        if(matches.length!==1)throw new ServiceUnavailableException('response_policy_follow_up_source_unavailable');
        await tx.append('i4.staff-source-anchor',actionable.id,anchor);
        const {fact,source,incident}=matches[0],native=nativeOpeningSchema.safeParse(source.payload instanceof Map?source.payload.get('aiRule'):source.payload?.aiRule);
        if(fact.simulation||!fact.qualifiedAtOpen||incident.lifecycle!=='rule_episode'||incident.ruleId!==fact.sourceId||incident.episodeId!==fact.episodeId||
          source.ruleEpisodeOperation!=='open'||!native.success||native.data.ruleId!==fact.sourceId||native.data.episodeId!==fact.episodeId||
          !source.ruleEpisodeSourceEventId||![source.id,source.ruleEpisodeSourceEventId].includes(fact.openingSourceId))
          throw new ServiceUnavailableException('response_policy_follow_up_source_unavailable');
        const payload={version:1,tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,decisionId:actionable.id,caseId:state.id,
          factId:fact.id,incidentId:fact.incidentId,registryId:fact.registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,
          sourceEventId:source.ruleEpisodeSourceEventId,openingAlertId:source.id};
        await this.outbox.create([{tenantId:policy.tenantId,eventType:RESPONSE_POLICY_STAFF_EVENT,aggregateId:actionable.id,
          idempotencyKey:`staff-follow-up:${policyHash([policy.tenantId,policy.policyId,actionable.id])}`,payload,status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session});
        }
      }
      for(const incidentId of incidentIds){const key=policyHash([incidentId,state.id,actionable.stageId]);
        await this.rows.updateOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'incident-response',key},{$set:{data:{incidentId,view}}},{upsert:true,session}).exec();changed(incidentId,registryIds);}
    }
    if(!changes.size)return;
    const generation=await this.generations.findOneAndUpdate({tenantId:policy.tenantId},{$inc:{generation:1}},{new:true,session}).lean().exec();
    if(!generation)throw unavailable();assertWorkspaceActive(generation);
    for(const [incidentId,cameras]of changes){const payload={incidentId,registryIds:[...cameras].sort(),revision:generation.generation,ts:Date.now()};
      await this.outbox.create([{tenantId:policy.tenantId,eventType:RESPONSE_POLICY_CHANGED_EVENT,aggregateId:incidentId,
        idempotencyKey:`response-result-change:${policyHash([state.id,state.version,incidentId,generation.generation])}`,payload,status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session});}
  }
}
