import type {ClientSession,Model} from 'mongoose';
import {toCustomerDeliveryState} from '@veyviz/shared/dist/domain/delivery-outbox';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type {NotificationService} from '../notification.service';
import type {NotificationRoutingService} from '../services/notification-routing.service';
import type {DeliveryOutboxService,EnqueueDeliveryJobInput} from '../services/delivery-outbox.service';
import {actionableReference,reasonFact,type ClosedOccurrence,type DispatchAuthorityReference,type NotificationDecision,type NotificationDeliveryOutbox,type SourceActionableReference} from './notification-decisions.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import type { TicketEscalationAttemptTemplate, TicketTransitionOutboxOwner } from './ticket-transition-outbox.owner';

type Prepared={identity:string;input:EnqueueDeliveryJobInput;reference:unknown};
/** SOURCE-only durable admission; provider execution remains guarded separately. */
export class RuntimeSourceOutbox implements NotificationDeliveryOutbox {
  private readonly prepared=new WeakMap<object,Prepared>();
  constructor(private readonly jobs:Model<any>,private readonly outbox:DeliveryOutboxService,private readonly routing:NotificationRoutingService,
    private readonly source:MongoNotificationSourceOwner,private readonly notification:NotificationService,
    private readonly ticketTemplates?: TicketEscalationAttemptTemplate){}
  async prepareIntent({decision,cut}:{decision:NotificationDecision;cut:ClosedOccurrence}){
    return this.prepareSourceIntent({decision,cut});
  }
  protected async prepareSourceIntent({decision,cut}:{decision:NotificationDecision;cut:ClosedOccurrence},policyExecutionVersion?:1){
    if(cut.trigger.kind!=='source_event'||cut.reasons.some(reason=>!('sourceActionable' in reason)))throw new Error('notification_source_unavailable');
    const owner=await this.routing.readVersioned(decision.tenantId);
    const rows=owner?.recipients.filter(item=>item.id===decision.recipientKey&&item.channel===decision.channel)??[];
    const item=rows[0];if(!owner||owner.routingRevision!==decision.recipient.revision||owner.routingAuthorityRef!==decision.recipient.authorityRef||rows.length!==1||
      !item.i4Binding||item.i4Binding.consent!=='opted_in'||item.i4Binding.principalId!==decision.recipient.recipientRef)throw new Error('notification_recipient_changed');
    const ref=actionableReference(reasonFact(cut.reasons[0])) as SourceActionableReference;
    const view=await this.source.currentNotificationEvent(ref);if(!view)throw new Error('notification_source_unavailable');
    const rendered=decision.channel==='email'?this.notification.buildI4SourceEmail(view,item.contact,item.locale):this.notification.buildI4SourceWhatsapp(view,item.contact,item.locale);
    const payload=decision.channel==='email'?rendered:(rendered as ReturnType<NotificationService['buildI4SourceWhatsapp']>).payload;
    const recipient=decision.channel==='email'?item.contact:(rendered as ReturnType<NotificationService['buildI4SourceWhatsapp']>).recipient;
    const input:EnqueueDeliveryJobInput={tenantId:decision.tenantId,sourceDomain:'alerts',sourceId:decision.key,idempotencyKey:decision.key,
      channel:decision.channel,recipient,recipientLabel:item.label,provider:decision.channel==='email'?'smtp':'twilio',
      payload:{...payload,notificationDecision:{occurrenceId:decision.occurrenceId,recipientKey:decision.recipientKey,payloadHash:decision.payloadHash,...(policyExecutionVersion?{policyExecutionVersion}:{})}}};
    const reference={version:1,decisionKey:decision.key,recipientId:item.id,principalId:item.i4Binding.principalId,routingRevision:owner.routingRevision,registryIds:cut.trigger.registryIds};
    const token={};this.prepared.set(token,{identity:ruleEpisodeHash([decision.key,decision.payloadHash,cut]),input,reference});return token;
  }
  async enqueueIntentInSession(request:{decision:NotificationDecision;authority:DispatchAuthorityReference;cut:ClosedOccurrence;prepared:unknown},session:ClientSession){
    if(!request.prepared||typeof request.prepared!=='object'||!session.inTransaction())throw new Error('notification_preparation_unavailable');
    const prepared=this.prepared.get(request.prepared);if(!prepared||prepared.identity!==ruleEpisodeHash([request.decision.key,request.decision.payloadHash,request.cut]))throw new Error('notification_preparation_conflict');
    const job=await this.outbox.enqueueI4IntentInSession(prepared.input,prepared.reference,session);
    return this.receipt(job,request.decision.key);
  }
  async enqueueIntent():Promise<never>{throw new Error('notification_atomic_admission_required');}
  async adoptTicketEscalation(owner: TicketTransitionOutboxOwner, request: unknown, batchHash: unknown) {
    return owner.adoptEscalation(request, batchHash, this.routing);
  }
  async prepareTicketEscalationAttempt(owner: TicketTransitionOutboxOwner, request: unknown, target: unknown) {
    return owner.prepareEscalationAttempt(request, target, this.routing, this.ticketTemplates);
  }
  async dispatchTicketEscalation(owner: TicketTransitionOutboxOwner, request: unknown, target: unknown) {
    const claim = await owner.claimEscalationAttempt(request, target, this.routing, this.ticketTemplates, this.outbox);
    return claim.status === 'ticket_claimed' ? this.outbox.executeTicketEscalationClaim(claim) : claim;
  }
  async lookupIntent(request:{tenantId:string;decisionKey:string}){
    const job=await this.jobs.findOne({tenantId:request.tenantId,sourceDomain:'alerts',sourceId:request.decisionKey,'i4Reference.decisionKey':request.decisionKey}).lean().exec();
    return job?this.receipt(job,request.decisionKey):null;
  }
  async cancelIfQueued(request:{tenantId:string;decisionKey:string;reason:string}):Promise<'cancelled'|'already_started'|'unknown'>{
    const scope={tenantId:request.tenantId,sourceDomain:'alerts',sourceId:request.decisionKey,'i4Reference.decisionKey':request.decisionKey};
    const changed=await this.jobs.updateOne({...scope,status:{$in:['queued','retry_scheduled']},providerAcceptanceState:'not_started'},
      {$set:{status:'retry_dead',failureReason:request.reason}}).exec();
    if(changed.matchedCount)return 'cancelled';return await this.jobs.exists(scope)?'already_started':'cancelled';
  }
  protected receipt(job:any,decisionKey:string){
    const binding=job.payload?.notificationDecision;if(!binding||typeof binding!=='object')throw new Error('notification_job_binding_unavailable');
    const state=toCustomerDeliveryState(job),callback=state==='delivered'||state==='read'?
      {ownerRef:`delivery-callback:${decisionKey}`,callbackKeyId:job.providerCallbackKeyId,authenticated:true as const,state,occurredAt:new Date(job.providerCallbackAt).getTime()}:undefined;
    return {version:1,tenantId:job.tenantId,decisionKey,occurrenceId:binding.occurrenceId,recipientKey:binding.recipientKey,channel:job.channel,
      payloadHash:binding.payloadHash,jobId:String(job._id),dispatchAuthorizationVersion:1,state,providerAcceptance:job.providerAcceptanceState??'not_started',
      ...(callback?{callbackProof:callback}:{})};
  }
}
