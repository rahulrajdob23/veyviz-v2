// Protocol fixtures only. These ports are not genuine source authority, recipient policy or provider delivery.
import type {ClientSession} from 'mongoose';
import type {ActionableFact} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {reasonDigest,occurrenceId,occurrencePolicyId,type Trigger,type ClosedOccurrence,type NotificationReason,type Recipient,type SourceActionableFact,
  type NotificationStore,type NotificationTransaction,type OccurrenceAuthority,type RecipientOwner,type NotificationDeliveryOutbox,type NotificationDecision,type DeliveryReceipt} from './notification-decisions.contract';
export const T0=Date.now()-600000;
export const trigger=(eventId='opening',kind:Trigger['kind']='source_event'):Trigger=>({version:1,tenantId:'tenant-a',causalActionId:`persisted-cause-${eventId}`,kind,
  ...(kind==='source_event'?{triggerEventId:eventId}:{transitionId:`persisted-transition-${eventId}`}),registryIds:['camera-a']});
export const actionable=(id:string,kind:ActionableFact['kind']='stage',occurredAt=T0):ActionableFact=>({id,tenantId:'tenant-a',policyId:`policy-${id}`,
  policyRevision:1,caseId:'case-a',stageId:`stage-${id}`,severity:'high',occurredAt,factIds:[`fact-${id}`],incidentIds:['incident-a'],registryIds:['camera-a'],
  routeRefs:['route-a'],reason:'owner-qualifying-source',kind});
export const sourceActionable=(source:Trigger,edge:SourceActionableFact['edge'],occurredAt=T0,typeKey='person_down'):SourceActionableFact=>({
  contractVersion:'alerts.source-actionable.v1',id:`source-actionable:${ruleEpisodeHash([source.tenantId,source.registryIds[0],source.triggerEventId,edge])}`,
  tenantId:source.tenantId,registryId:source.registryIds[0],eventId:source.triggerEventId!,incidentId:'incident-a',typeKey,severity:'high',occurredAt,edge,
  causalActionId:source.causalActionId,sourceRevision:1,routingAuthorityRef:'fixture-versioned-routing-record',routingRevision:1});
export const closed=(source:Trigger,reasons:NotificationReason[]):ClosedOccurrence=>({version:1,trigger:source,authorityRef:'fixture-current-actionable',validUntil:Date.now()+600000,
  reasonCut:{ownerRef:'fixture-causal-owner',version:1,through:1,expectedCount:reasons.length,reasonDigest:reasonDigest(reasons)},reasons});
export const recipient=(ids=['group-start','person-down'],channel:Recipient['channel']='email',key='opaque-recipient-a'):Recipient=>({tenantId:'tenant-a',
  recipientKey:key,recipientRef:`opaque-contact-version-${key}`,revision:1,channel,eligibleReasonIds:ids,allowedRegistryIds:['camera-a'],validUntil:Date.now()+600000,
  authorityRef:'fixture-recipient-owner',consent:'opted_in',optOut:false,typeEligible:true,severityEligible:true,purposeEligible:true,watchlistEligible:true,scopeEligible:true,quietHours:'open'});
export class FixturePorts{
  cuts=new Map<string,ClosedOccurrence>();recipients:Recipient[]=[recipient()];revoked=false;sourceRevoked=false;incomplete=false;
  jobs=new Map<string,DeliveryReceipt>();created=0;enqueueCalls=0;
  authority:OccurrenceAuthority={assertTriggerInSession:async()=>!this.sourceRevoked,current:async source=>this.sourceRevoked?null:this.cuts.get(source.causalActionId),
    assertCutInSession:async()=>!this.sourceRevoked};
  recipientOwner:RecipientOwner={resolve:async cut=>{
    const candidates=this.recipients.map(value=>({...value,eligibleReasonIds:value.eligibleReasonIds.filter(id=>cut.reasons.some(reason=>reason.id===id))}));
    return {version:1,tenantId:cut.trigger.tenantId,occurrenceId:occurrenceId(cut.trigger),ownerRef:'fixture-recipient-cut',
      revision:1,expectedCount:candidates.length+(this.incomplete?1:0),digest:ruleEpisodeHash(candidates),validUntil:Date.now()+600000,recipients:candidates};},
    current:async(_cut,stored)=>({...stored,optOut:this.revoked}),assertResolutionInSession:async()=>true,assertInSession:async()=>!this.revoked};
  delivery:NotificationDeliveryOutbox={lookupIntent:async request=>this.jobs.get(request.decisionKey)??null,
    enqueueIntent:async({decision})=>{this.enqueueCalls++;let job=this.jobs.get(decision.key);if(!job){this.created++;
      job=this.receipt(decision);this.jobs.set(decision.key,job);}return job;},
    // In-memory protocol fake; actual transactional ownership is tested separately.
    prepareIntent:async()=>({fixture:'prepared'}),
    enqueueIntentInSession:async({decision,authority})=>this.delivery.enqueueIntent({decision,authority}),
    cancelIfQueued:async request=>{const job=this.jobs.get(request.decisionKey);if(!job||job.state==='queued'){if(job)job.state='failed';return 'cancelled';}return 'already_started';}};
  receipt(decision:NotificationDecision):DeliveryReceipt{return {version:1,tenantId:decision.tenantId,decisionKey:decision.key,occurrenceId:decision.occurrenceId,
    recipientKey:decision.recipientKey,channel:decision.channel,payloadHash:decision.payloadHash,jobId:`fixture-job-${decision.key}`,dispatchAuthorizationVersion:1,
    state:'queued',providerAcceptance:'not_started'};}
}
/** Atomic serialized memory transactions for protocol tests only; the real Mongo suite proves actual session boundaries. */
export class MemoryNotificationStore implements NotificationStore{
  rows=new Map<string,unknown>();failRoute=false;loseReply=false;private tail=Promise.resolve();
  async transaction<T>(tenant:string,id:string,work:(tx:NotificationTransaction)=>Promise<T>):Promise<T>{
    const before=this.tail;let release!:()=>void;this.tail=new Promise<void>(resolve=>{release=resolve;});await before;
    try{
      const next=new Map(structuredClone([...this.rows])),key=(kind:string,value:string)=>JSON.stringify([tenant,occurrencePolicyId(id),kind,value]);
      const tx:NotificationTransaction={session:{} as ClientSession,get:async<T>(kind:string,value:string)=>(next.get(key(kind,value))??null) as T|null,
        put:async(kind,value,data)=>{next.set(key(kind,value),structuredClone(data));},append:async(kind,value,data)=>{
          if(this.failRoute&&kind==='i4.route')throw new Error('fault before atomic route insert');
          const prior=next.get(key(kind,value));if(prior!==undefined&&ruleEpisodeHash(prior)!==ruleEpisodeHash(data))throw new Error('fixture immutable conflict');next.set(key(kind,value),structuredClone(data));}};
      const result=await work(tx);this.rows=next;if(this.loseReply){this.loseReply=false;throw new Error('lost fixture commit reply');}return result;
    }finally{release();}
  }
  inSession<T>(tenant:string,id:string,_session:ClientSession,work:(tx:NotificationTransaction)=>Promise<T>){return this.transaction(tenant,id,work);}
  values<T>(kind:string):T[]{return [...this.rows.entries()].filter(([key])=>JSON.parse(key)[2]===kind).map(([,value])=>structuredClone(value) as T);}
}
