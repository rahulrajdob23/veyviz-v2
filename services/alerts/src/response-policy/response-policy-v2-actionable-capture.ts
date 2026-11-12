import {GenericTimerOriginSchema} from './response-policy-v2-generic-timer-origin';
import {GenericObservationGrantProjection} from './response-policy-v2-generic-grant-projection';
import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection} from 'mongoose';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ActionableFactSchema,TriggerSchema,type SourceActionableReference} from '../notification-decisions/notification-decisions.contract';
import {NotificationDecisionsService} from '../notification-decisions/notification-decisions.service';
import {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {CatalogEventBindingSchema,CATALOG_EVENT_BINDING_KIND,validCatalogEventBinding} from '../notification-decisions/source-owner/catalog-event-binding';
import {SOURCE_FACT_KIND,SourceFactRecordSchema,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {AlertEntity} from '../models/alert.model';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {policyHash,type ActionableFact,type CaseState,type PolicyTransaction} from './response-policy.contract';
import type {ResponsePolicyV2EvidenceCut} from './response-policy-v2-evidence.owner';
import type {V2Operation} from './response-policy.service';
import {PolicyActionableCapture} from '../notification-decisions/policy-actionable-capture';
import {PolicyProgressIdentitySchema,type PolicyProgressIdentity} from '../notification-decisions/configured-policy-progress';
import {PolicyFactSchema} from './response-policy.contract';

const unavailable=()=>new ServiceUnavailableException('response_policy_v2_capture_unavailable');
type Enrollment={version:number;caseId:string;revision:number;incidentId:string;registryId:string;factId:string;factHash:string;catalogBindingHash:string;clockState:string};

/**
 * Reuses the original SOURCE occurrence and existing notification decision owner.
 * No new send is performed here. The runtime must wire a V2-aware notification
 * local fence; the existing V1 fence deliberately rejects this until that is done.
 */
export class ResponsePolicyV2ActionableCapture {
  constructor(private readonly connection:Connection,private readonly source:MongoNotificationSourceOwner,
    private readonly decisions?:NotificationDecisionsService){}
  /** Native configured openings retain the existing receipt/SOURCE origin and notification fence. */
  async captureNativeInSession(tx:PolicyTransaction,policy:ResponsePolicyV2,before:CaseState,after:CaseState,
    raw:ActionableFact,cut:ResponsePolicyV2EvidenceCut,operation:V2Operation,rawIdentity:PolicyProgressIdentity){
    const identity=PolicyProgressIdentitySchema.parse(rawIdentity),fact=ActionableFactSchema.parse(raw);
    if(!tx.session?.inTransaction()||Reflect.get(tx.session,'client')!==this.connection.getClient()||operation.kind!=='event'||
      identity.tenantId!==policy.tenantId||identity.policyId!==policy.policyId||fact.kind!=='stage'||fact.tenantId!==policy.tenantId||
      fact.policyId!==policy.policyId||fact.policyRevision!==policy.revision||fact.caseId!==before.id||after.id!==before.id||
      after.version!==before.version+1||policyHash(await tx.get('case',after.id))!==policyHash(after)||
      policyHash(await tx.get('actionable',fact.id))!==policyHash(fact)||!fact.factIds.includes(operation.eventRef))throw unavailable();
    for(const id of fact.factIds){
      const native=PolicyFactSchema.safeParse(await tx.get('verified-fact',id)),mapped=cut.facts.filter(value=>value.factId===id);
      if(!native.success||native.data.kind!=='rule'||!native.data.clockVerified||native.data.simulation||!native.data.qualifiedAtOpen||
        mapped.length!==1||mapped[0].payloadHash!==policyHash(native.data)||mapped[0].incidentId!==native.data.incidentId||
        mapped[0].registryId!==native.data.registryId||!cut.context.retainedFactHashes.has(mapped[0].payloadHash))throw unavailable();
    }
    return new PolicyActionableCapture(this.connection,this.source).capture(tx,identity,fact);
  }
  async captureInSession(tx:PolicyTransaction,policy:ResponsePolicyV2,before:CaseState,after:CaseState,
    raw:ActionableFact,cut:ResponsePolicyV2EvidenceCut,operation:V2Operation){
    if(!tx.session?.inTransaction()||Reflect.get(tx.session,'client')!==this.connection.getClient()||
      !(this.source instanceof MongoNotificationSourceOwner)||!(this.decisions instanceof NotificationDecisionsService))throw unavailable();
    const fact=ActionableFactSchema.parse(raw);
    if(fact.kind!=='stage'||fact.tenantId!==policy.tenantId||fact.policyId!==policy.policyId||fact.policyRevision!==policy.revision||
      fact.caseId!==before.id||after.id!==before.id||after.version!==before.version+1||policyHash(await tx.get('actionable',fact.id))!==policyHash(fact)||
      policyHash(await tx.get('case',after.id))!==policyHash(after))throw unavailable();
    const checked=new Map<string,Awaited<ReturnType<MongoNotificationSourceOwner['readCurrentInSession']>>>();
    const read=async(id:string)=>{
      if(checked.has(id))return checked.get(id)!;
      const mapped=cut.facts.filter(value=>value.factId===id);if(mapped.length!==1)throw unavailable();
      const enrollment=await tx.get<Enrollment>('v2.source-enrollment',id);
      if(!enrollment||enrollment.version!==1||enrollment.caseId!==fact.caseId||enrollment.revision!==policy.revision||
        enrollment.factId!==id||enrollment.factHash!==mapped[0].payloadHash||enrollment.registryId!==mapped[0].registryId||enrollment.incidentId!==mapped[0].incidentId)throw unavailable();
      const reference:SourceActionableReference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:policy.tenantId,
        registryId:enrollment.registryId,id,hash:enrollment.factHash};
      const source=operation.kind==='event'&&id===operation.eventRef?await this.source.readCurrentInSession(tx.session!,reference):
        await this.source.readRetainedGenericInSession(tx.session!,reference);
      if(!source||source.edge!=='exact_type'||source.origin||source.incidentId!==enrollment.incidentId)throw unavailable();
      const rows=this.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),scope={tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId)};
      const stored=await rows.findOne({...scope,kind:SOURCE_FACT_KIND,key:id}).session(tx.session!).lean().exec();
      const bound=await rows.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:id}).session(tx.session!).lean().exec();
      const actual=SourceFactRecordSchema.safeParse(stored?.data),binding=CatalogEventBindingSchema.safeParse(bound?.data);
      const alerts=await this.connection.model<AlertEntity>(AlertEntity.name).find({tenantId:policy.tenantId,id:source.eventId,incidentId:source.incidentId,cameraId:source.registryId}).limit(2).session(tx.session!).lean().exec();
      const alert=alerts[0];if(!actual.success||!binding.success||binding.data.digest!==enrollment.catalogBindingHash||alerts.length!==1||
        typeof alert.siteId!=='string'||typeof alert.category!=='string'||!Number.isSafeInteger(alert.incidentJournalRevision)||
        !validCatalogEventBinding(binding.data,actual.data,{tenantId:policy.tenantId,registryId:source.registryId,siteId:alert.siteId,eventId:source.eventId,
          incidentId:source.incidentId,typeKey:alert.type,category:alert.category,sourceRevision:alert.incidentJournalRevision!,occurredAt:alert.ts,severity:alert.severity,
          agentId:alert.agentId,floorId:alert.floorId,zoneId:alert.zoneId}))throw unavailable();
      checked.set(id,source);return source;
    };
    const contributors=[];for(const id of fact.factIds)contributors.push(await read(id));
    const unique=(values:string[])=>policyHash([...new Set(values)].sort());
    if(contributors.some(value=>!value)||unique(fact.registryIds)!==unique(contributors.map(value=>value!.registryId))||
      unique(fact.incidentIds)!==unique(contributors.map(value=>value!.incidentId)))throw unavailable();
    if(operation.kind==='timer'){
      const witness=after.v2?.committedStages[fact.stageId],refs=witness?.simulatedGrantRefs;
      if(before.version!==operation.expectedCaseVersion||before.timerGeneration!==operation.timerGeneration||before.dueAt!==operation.dueAt||
        witness?.coverageOrigin!=='simulated'||!refs?.length||refs.length>256||fact.registryIds.length!==1)throw unavailable();
      const grant=new GenericObservationGrantProjection(this.connection);
      for(const item of refs){if(item.tenantId!==policy.tenantId||item.registryId!==fact.registryIds[0]||
        !cut.context.completeness.some(proof=>proof.origin==='simulated'&&proof.proofRef===item.checkpointDigest&&policyHash(proof.simulatedGrantRef)===policyHash(item)))throw unavailable();
        await grant.useInSession(tx.session!,item);}
      const transitionId=`response-timer:${policyHash([policy.tenantId,policy.policyId,policy.revision,before.id,operation.expectedCaseVersion,operation.timerGeneration,operation.dueAt])}`;
      const body={version:1,tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),caseId:fact.caseId,
        stageId:fact.stageId,transitionId,timer:{caseVersion:operation.expectedCaseVersion,generation:operation.timerGeneration,dueAt:operation.dueAt},
        actionableId:fact.id,actionableHash:policyHash(fact),caseHash:policyHash(after),simulatedGrantRefs:refs};
      await tx.append('i3.generic-timer-actionable-origin',fact.id,GenericTimerOriginSchema.parse({...body,digest:policyHash(body)}));
      const trigger=TriggerSchema.parse({version:1,tenantId:policy.tenantId,causalActionId:transitionId,kind:'scheduled_transition',transitionId,registryIds:fact.registryIds});
      return this.decisions.captureInSession(tx.session!,fact,trigger);
    }
    const cause=await read(operation.eventRef);if(!cause)throw unavailable();
    await tx.append('i3.generic-actionable-origin',fact.id,{version:1,tenantId:policy.tenantId,policyId:policy.policyId,
      policyRevision:policy.revision,policyHash:policyHash(policy),caseId:fact.caseId,stageId:fact.stageId,
      causalActionId:cause.causalActionId,sourceEventId:cause.eventId,sourceFactId:cause.id,sourceFactHash:policyHash(cause),
      actionableHash:policyHash(fact),caseHash:policyHash(after)});
    const trigger=TriggerSchema.parse({version:1,tenantId:policy.tenantId,causalActionId:cause.causalActionId,
      kind:'source_event',triggerEventId:cause.eventId,registryIds:[cause.registryId]});
    return this.decisions.captureInSession(tx.session,fact,trigger);
  }
}
