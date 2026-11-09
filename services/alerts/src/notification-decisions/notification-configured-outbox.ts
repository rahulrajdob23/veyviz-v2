import type {ClientSession,Model} from 'mongoose';
import type {NotificationRoutingService} from '../services/notification-routing.service';
import type {DeliveryOutboxService,EnqueueDeliveryJobInput} from '../services/delivery-outbox.service';
import type {NotificationService} from '../notification.service';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import type {ConfiguredCurrentAuthority} from './configured-current-authority';
import {RuntimeSourceOutbox} from './notification-runtime-outbox';
import {ClosedOccurrenceSchema,RecipientSchema,eligibleReasons,intentPayload,reasonDigest,actionableReference,type ClosedOccurrence,type NotificationDecision,type DispatchAuthorityReference,type RecipientOwner} from './notification-decisions.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';

type Prepared={native:object;identity:string;input?:EnqueueDeliveryJobInput;reference?:unknown;source?:{cut:ClosedOccurrence;prepared:unknown}};
/** Existing guarded enqueue only. This adapter has no provider/send API. */
export class RuntimeConfiguredOutbox extends RuntimeSourceOutbox{
  private readonly configured=new WeakMap<object,Prepared>();
  constructor(jobs:Model<any>,private readonly guardedOutbox:DeliveryOutboxService,private readonly routeBook:NotificationRoutingService,
    source:MongoNotificationSourceOwner,private readonly renderer:NotificationService,private readonly current:ConfiguredCurrentAuthority,private readonly recipients:RecipientOwner){
    super(jobs,guardedOutbox,routeBook,source,renderer);
  }
  async prepareIntent(request:{decision:NotificationDecision;cut:ClosedOccurrence}){
    const {decision,cut}=request;if(!cut.reasons.some(reason=>'actionable' in reason))return super.prepareIntent(request);
    const parsedRecipient=RecipientSchema.safeParse(await this.recipients.current(cut,decision.recipient,Date.now())),recipient=parsedRecipient.success?parsedRecipient.data:null;
    if(!recipient||ruleEpisodeHash([recipient.tenantId,recipient.recipientKey,recipient.recipientRef,recipient.channel,recipient.revision])!==
      ruleEpisodeHash([decision.recipient.tenantId,decision.recipientKey,decision.recipient.recipientRef,decision.channel,decision.recipient.revision])||
      ruleEpisodeHash(intentPayload(cut,eligibleReasons(cut,recipient,Date.now())))!==decision.payloadHash)throw new Error('notification_policy_recipient_changed');
    const selected=eligibleReasons(cut,recipient,Date.now()),policy=selected.filter(reason=>'actionable' in reason);
    if(!selected.length)throw new Error('notification_policy_recipient_unavailable');
    let source:Prepared['source'],input:EnqueueDeliveryJobInput|undefined,reference:unknown;
    if(!policy.length){
      const branch=ClosedOccurrenceSchema.parse({...cut,reasons:selected,reasonCut:{...cut.reasonCut,expectedCount:selected.length,reasonDigest:reasonDigest(selected)}});
      const refs=cut.reasons.map(reason=>actionableReference('sourceActionable' in reason?reason.sourceActionable:reason.actionable));
      const generic=cut.reasonCut.ownerRef.startsWith('i3-generic-source-cut:')&&await this.current.isGeneric(cut.trigger,refs);
      source={cut:branch,prepared:await this.prepareSourceIntent({decision,cut:branch},generic?undefined:1)};
    }else{
      const refs=cut.reasons.map(reason=>actionableReference('sourceActionable' in reason?reason.sourceActionable:reason.actionable));
      const generic=cut.reasonCut.ownerRef.startsWith('i3-generic-source-cut:')&&await this.current.isGeneric(cut.trigger,refs);
      if(cut.reasonCut.ownerRef.startsWith('i3-generic-source-cut:')&&!generic)throw new Error('notification_policy_current_unavailable');
      const book=await this.routeBook.readVersioned(decision.tenantId),items=book?.recipients.filter(item=>item.id===decision.recipientKey&&item.channel===decision.channel)??[];
      const item=items[0];if(!book||items.length!==1||book.routingRevision!==recipient.revision||book.routingAuthorityRef!==recipient.authorityRef||
        item.i4Binding?.consent!=='opted_in'||item.i4Binding.principalId!==recipient.recipientRef)throw new Error('notification_policy_recipient_changed');
      const view={reference:decision.occurrenceId,kind:cut.trigger.kind==='reminder'?'reminder':'stage',severity:decision.payload.severity,
        occurredAt:decision.payload.occurredAt,reasonCount:selected.length};
      const rendered=decision.channel==='email'?this.renderer.buildI4PolicyEmail(view,item.contact,item.locale):this.renderer.buildI4PolicyWhatsapp(view,item.contact,item.locale);
      const payload=decision.channel==='email'?rendered:(rendered as ReturnType<NotificationService['buildI4PolicyWhatsapp']>).payload;
      const destination=decision.channel==='email'?item.contact:(rendered as ReturnType<NotificationService['buildI4PolicyWhatsapp']>).recipient;
      input={tenantId:decision.tenantId,sourceDomain:'alerts',sourceId:decision.key,idempotencyKey:decision.key,channel:decision.channel,recipient:destination,
        recipientLabel:item.label,provider:decision.channel==='email'?'smtp':'twilio',payload:{...payload,notificationDecision:{occurrenceId:decision.occurrenceId,recipientKey:decision.recipientKey,payloadHash:decision.payloadHash,policyExecutionVersion:generic?2:1}}};
      reference={version:1,decisionKey:decision.key,recipientId:item.id,principalId:item.i4Binding.principalId,routingRevision:book.routingRevision,registryIds:decision.payload.registryIds};
    }
    const native=await this.current.prepareDispatch(decision,cut),token={};
    this.configured.set(token,{native,identity:ruleEpisodeHash([decision.key,decision.payloadHash,cut]),input,reference,source});return token;
  }
  async withPreparedAdmission<T>(raw:unknown,work:()=>Promise<T>){
    const value=raw&&typeof raw==='object'?this.configured.get(raw):null;
    if(!value)return work();return this.current.withAdmission(value.native,work);
  }
  async enqueueIntentInSession(request:{decision:NotificationDecision;authority:DispatchAuthorityReference;cut:ClosedOccurrence;prepared:unknown},session:ClientSession){
    const value=request.prepared&&typeof request.prepared==='object'?this.configured.get(request.prepared):null;
    if(!value)return super.enqueueIntentInSession(request,session);
    if(value.identity!==ruleEpisodeHash([request.decision.key,request.decision.payloadHash,request.cut]))throw new Error('notification_policy_preparation_conflict');
    return this.current.consumeAdmission(value.native,session,request.decision.key,async()=>{
      if(value.source)return super.enqueueIntentInSession({...request,cut:value.source.cut,prepared:value.source.prepared},session);
      if(!value.input||!value.reference)throw new Error('notification_policy_preparation_unavailable');
      return this.receipt(await this.guardedOutbox.enqueueI4IntentInSession(value.input,value.reference,session),request.decision.key);
    });
  }
}
