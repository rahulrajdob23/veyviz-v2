import {z} from 'zod';
import type {ClientSession} from 'mongoose';
import type {ActionableFact} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const integer=z.number().int().nonnegative().safe(),hash=z.string().regex(/^[a-f0-9]{64}$/),refs=z.array(ref).max(64);
export const ActionableFactSchema:z.ZodType<ActionableFact>=z.object({id:ref,tenantId:ref,policyId:ref,policyRevision:integer.positive(),caseId:ref,stageId:ref,
  severity:z.enum(['low','medium','high','critical']),occurredAt:integer,factIds:refs.min(1),incidentIds:refs.min(1),registryIds:refs.min(1),routeRefs:z.array(ref).max(8),
  reason:ref,kind:z.enum(['stage','reminder','resolution']),resolution:z.object({beforeCaseVersion:integer.positive(),caseVersion:integer.positive(),resultCaseHash:hash,closedAt:integer,closureKind:z.enum(['human','automatic','ledger']),
    closureId:ref,closureHash:hash,parentActionableId:ref,parentActionableHash:hash}).strict().optional()}).strict().superRefine((value,ctx)=>{
  if((value.kind==='resolution')!==!!value.resolution||value.resolution&&value.occurredAt!==value.resolution.closedAt)
    ctx.addIssue({code:'custom',message:'resolution must bind its exact closure'});
});
export const WatchlistClassificationOriginSchema=z.object({kind:z.literal('watchlist_classification'),receiptHash:hash,classificationOccurrenceId:ref,
  classificationRecordedAt:z.string().datetime(),timeAuthority:z.literal('watchlist_server_wall_unverified'),parentAlertId:ref,parentAlertHash:hash,
  parentIncidentId:ref,parentJournalRevision:integer.positive()}).strict();
export const SourceActionableV1Schema=z.object({contractVersion:z.literal('alerts.source-actionable.v1'),id:ref,tenantId:ref,registryId:ref,eventId:ref,
  incidentId:ref,typeKey:ref,severity:z.enum(['low','medium','high','critical']),occurredAt:integer,edge:z.enum(['group_open','exact_type']),
  causalActionId:ref,sourceRevision:integer.positive(),routingAuthorityRef:ref,routingRevision:integer.positive(),origin:WatchlistClassificationOriginSchema.optional()}).strict().refine(value=>
  !value.origin||value.edge==='exact_type'&&value.eventId===value.origin.classificationOccurrenceId&&value.incidentId===value.origin.parentIncidentId&&
  value.sourceRevision===value.origin.parentJournalRevision&&value.occurredAt===Date.parse(value.origin.classificationRecordedAt),'classification occurrence must bind its actual parent and owner-recorded time');
export type SourceActionableFact=z.infer<typeof SourceActionableV1Schema>;
export const OwnerActionableSchema=z.union([ActionableFactSchema,SourceActionableV1Schema]);
export type OwnerActionableFact=ActionableFact|SourceActionableFact;
export const ActionableReferenceSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('i3_actionable'),tenantId:ref,policyId:ref,id:ref,hash}).strict(),
  z.object({kind:z.literal('source_actionable'),contractVersion:z.literal('alerts.source-actionable.v1'),tenantId:ref,registryId:ref,id:ref,hash,originKind:z.literal('watchlist_classification').optional()}).strict(),
]);
export type ActionableReference=z.infer<typeof ActionableReferenceSchema>;
export type SourceActionableReference=Extract<ActionableReference,{kind:'source_actionable'}>;
export const actionableReference=(fact:OwnerActionableFact):ActionableReference=>'contractVersion' in fact?
  {kind:'source_actionable',contractVersion:fact.contractVersion,tenantId:fact.tenantId,registryId:fact.registryId,id:fact.id,hash:ruleEpisodeHash(fact),...(fact.origin?{originKind:fact.origin.kind}:{})}:
  {kind:'i3_actionable',tenantId:fact.tenantId,policyId:fact.policyId,id:fact.id,hash:ruleEpisodeHash(fact)};
export const ownerReferenceKey=(value:ActionableReference)=>ruleEpisodeHash([value.kind,value.tenantId,
  value.kind==='i3_actionable'?value.policyId:value.registryId,value.id]);
export const TriggerSchema=z.object({version:z.literal(1),tenantId:ref,causalActionId:ref,kind:z.enum(['source_event','scheduled_transition','reminder']),
  triggerEventId:ref.optional(),transitionId:ref.optional(),registryIds:refs.min(1)}).strict().superRefine((value,ctx)=>{
  if(value.kind==='source_event'?(!value.triggerEventId||value.transitionId!==undefined):(!value.transitionId||value.triggerEventId!==undefined))
    ctx.addIssue({code:'custom',message:'missing persisted causal event/transition identity'});
  if(new Set(value.registryIds).size!==value.registryIds.length)ctx.addIssue({code:'custom',message:'duplicate trigger scope'});
});
export type Trigger=z.infer<typeof TriggerSchema>;
export const occurrenceId=(trigger:Trigger)=>`notification-occurrence:${ruleEpisodeHash([trigger.tenantId,trigger.causalActionId])}`;
export const occurrencePolicyId=(id:string)=>`i4-occurrence:${ruleEpisodeHash(id)}`;
export const decisionKey=(tenantId:string,id:string,recipientKey:string,channel:string)=>ruleEpisodeHash([tenantId,id,recipientKey,channel]);
export const ReasonSchema=z.union([z.object({id:ref,actionable:ActionableFactSchema}).strict(),z.object({id:ref,sourceActionable:SourceActionableV1Schema}).strict()]);
export type NotificationReason=z.infer<typeof ReasonSchema>;
export const reasonFact=(reason:NotificationReason):OwnerActionableFact=>'actionable' in reason?reason.actionable:reason.sourceActionable;
export const reasonRegistryIds=(reason:NotificationReason)=>'actionable' in reason?reason.actionable.registryIds:[reason.sourceActionable.registryId];
export const reasonDigest=(reasons:NotificationReason[])=>ruleEpisodeHash([...reasons].sort((a,b)=>a.id.localeCompare(b.id)).map(reason=>
  [reason.id,actionableReference(reasonFact(reason)),[...reasonRegistryIds(reason)].sort()]));
export const ClosedOccurrenceSchema=z.object({version:z.literal(1),trigger:TriggerSchema,authorityRef:ref,validUntil:integer.positive(),
  reasonCut:z.object({ownerRef:ref,version:integer.positive(),through:integer,expectedCount:integer.min(1).max(64),reasonDigest:hash}).strict(),
  reasons:z.array(ReasonSchema).min(1).max(64)}).strict().superRefine((value,ctx)=>{
  if(value.reasons.length!==value.reasonCut.expectedCount||reasonDigest(value.reasons)!==value.reasonCut.reasonDigest||
    new Set(value.reasons.map(reason=>reason.id)).size!==value.reasons.length||
    value.reasons.some(reason=>{
      const fact=reasonFact(reason);
      return fact.tenantId!==value.trigger.tenantId||('contractVersion' in fact?
        value.trigger.kind!=='source_event'||fact.causalActionId!==value.trigger.causalActionId||fact.eventId!==value.trigger.triggerEventId||
          value.trigger.registryIds.length!==1||value.trigger.registryIds[0]!==fact.registryId:
        (fact.kind==='reminder')!==(value.trigger.kind==='reminder'));
    }))
    ctx.addIssue({code:'custom',message:'closed reason cut differs from immutable owner facts'});
  if(Buffer.byteLength(JSON.stringify(value))>128*1024)ctx.addIssue({code:'custom',message:'closed reason cut exceeds bound'});
});
export type ClosedOccurrence=z.infer<typeof ClosedOccurrenceSchema>;
export type NotificationChannel='email'|'whatsapp';
export const RecipientSchema=z.object({tenantId:ref,recipientKey:ref,recipientRef:ref,revision:integer.positive(),channel:z.enum(['email','whatsapp']),
  eligibleReasonIds:refs,allowedRegistryIds:refs,validUntil:integer.positive(),authorityRef:ref,
  consent:z.enum(['opted_in','not_opted_in']),optOut:z.boolean(),typeEligible:z.boolean(),severityEligible:z.boolean(),purposeEligible:z.boolean(),
  watchlistEligible:z.boolean(),scopeEligible:z.boolean(),quietHours:z.enum(['open','approved_exception','blocked'])}).strict();
export type Recipient=z.infer<typeof RecipientSchema>;
export const RecipientCutSchema=z.object({version:z.literal(1),tenantId:ref,occurrenceId:ref,ownerRef:ref,revision:integer.positive(),
  expectedCount:integer.max(100),digest:hash,validUntil:integer.positive(),recipients:z.array(RecipientSchema).max(100)}).strict().refine(value=>
    value.expectedCount===value.recipients.length&&value.digest===ruleEpisodeHash(value.recipients)&&
    new Set(value.recipients.map(item=>`${item.recipientKey}:${item.channel}`)).size===value.recipients.length&&Buffer.byteLength(JSON.stringify(value))<=128*1024,
  'recipient cut incomplete or conflicting');
export type RecipientCut=z.infer<typeof RecipientCutSchema>;
export interface NotificationTransaction{
  readonly session:ClientSession;
  get<T>(kind:string,key:string):Promise<T|null>;
  put(kind:string,key:string,data:unknown):Promise<void>;
  append(kind:string,key:string,data:unknown):Promise<void>;
}
export interface NotificationStore{
  settleIfDispatched?(tenantId:string,id:string,version:number):Promise<void>;
  transaction<T>(tenantId:string,id:string,work:(tx:NotificationTransaction)=>Promise<T>):Promise<T>;
  inSession<T>(tenantId:string,id:string,session:ClientSession,work:(tx:NotificationTransaction)=>Promise<T>):Promise<T>;
}
export interface OccurrenceAuthority{
  /** Optional owner lookup; this does not itself authorize a notification. */
  isGeneric?(trigger:Trigger,references:ActionableReference[]):Promise<boolean>;
  /** Local same-owner reads/fences only. Root calls capture from the actual source-actionable or I3 actionable transaction. */
  assertTriggerInSession(tx:NotificationTransaction,fact:OwnerActionableFact,trigger:Trigger):Promise<boolean>;
  /** Must include currentActionable readback for EVERY exact reference and the genuine closed reason cut. */
  current(trigger:Trigger,references:ActionableReference[],now:number):Promise<unknown>;
  /** Local current owner-version/withdrawal fence; never a remote call inside the transaction. */
  assertCutInSession(tx:NotificationTransaction,cut:ClosedOccurrence):Promise<boolean>;
}
export interface RecipientOwner{
  resolve(cut:ClosedOccurrence,now:number):Promise<unknown>;
  current(cut:ClosedOccurrence,recipient:Recipient,now:number):Promise<unknown>;
  assertResolutionInSession(tx:NotificationTransaction,cut:ClosedOccurrence,recipientCut:RecipientCut):Promise<boolean>;
  assertInSession(tx:NotificationTransaction,cut:ClosedOccurrence,recipientCut:RecipientCut|undefined,recipient:Recipient):Promise<boolean>;
}
export type IntentPayload={version:1;tenantId:string;occurrenceId:string;reference:string;reasonIds:string[];actionableIds:string[];
  registryIds:string[];incidentIds:string[];severity:string;occurredAt:number};
export type NotificationDecision={version:1;tenantId:string;occurrenceId:string;key:string;recipientKey:string;channel:NotificationChannel;
  recipient:Recipient;cutHash:string;payload:IntentPayload;payloadHash:string;status:'pending'|'held'|'suppressed'|'admitting'|'queued'|'sending'|'submitted'|'delivered'|'read'|'retrying'|'test_only'|'failed'|'unknown';
  revision:number;reason?:string;lastCheckReason?:string;jobId?:string;providerAcceptance?:'not_started'|'pending'|'accepted'|'indeterminate'|'rejected';staffAcknowledgedAt?:number};
export type RoutingHead={trigger:Trigger;references:ActionableReference[];version:number;status:'collecting'|'held'|'resolved';reason?:string;
  cut?:ClosedOccurrence;cutHash?:string;decisionKeys:string[];recipientCut?:RecipientCut;dispatchOffset?:number};
export const DeliveryReceiptSchema=z.object({version:z.literal(1),tenantId:ref,decisionKey:hash,occurrenceId:ref,recipientKey:ref,
  channel:z.enum(['email','whatsapp']),payloadHash:hash,jobId:ref,dispatchAuthorizationVersion:z.literal(1),
  state:z.enum(['queued','sending','submitted','delivered','read','retrying','test_only','failed','unknown']),providerAcceptance:z.enum(['not_started','pending','accepted','indeterminate','rejected']),
  callbackProof:z.object({ownerRef:ref,callbackKeyId:ref,authenticated:z.literal(true),state:z.enum(['delivered','read']),occurredAt:integer}).strict().optional(),
}).strict().refine(value=>value.callbackProof?value.callbackProof.state===value.state:!['delivered','read'].includes(value.state),
  'delivery/read requires authenticated stored callback proof');
export type DeliveryReceipt=z.infer<typeof DeliveryReceiptSchema>;
export type DispatchAuthorityReference={version:1;occurrenceId:string;cutHash:string;ownerRef:string;cutVersion:number;through:number;reasonDigest:string;authorityRef:string;validUntil:number};
export interface NotificationDeliveryOutbox{
  /** Actual existing owner ENQUEUE-ONLY adapter, stable key, current permission guard on every provider attempt. No send here. */
  enqueueIntent(request:{decision:NotificationDecision;authority:DispatchAuthorityReference}):Promise<unknown>;
  prepareIntent?(request:{decision:NotificationDecision;cut:ClosedOccurrence}):Promise<unknown>;
  enqueueIntentInSession?(request:{decision:NotificationDecision;authority:DispatchAuthorityReference;cut:ClosedOccurrence;prepared:unknown},session:ClientSession):Promise<unknown>;
  lookupIntent(request:{tenantId:string;decisionKey:string}):Promise<unknown|null>;
  cancelIfQueued(request:{tenantId:string;decisionKey:string;reason:string}):Promise<'cancelled'|'already_started'|'unknown'>;
}
export function eligibleReasons(cut:ClosedOccurrence,recipient:Recipient,now:number){
  if(recipient.tenantId!==cut.trigger.tenantId||recipient.validUntil<=now||recipient.consent!=='opted_in'||recipient.optOut||
    !recipient.typeEligible||!recipient.severityEligible||!recipient.purposeEligible||!recipient.watchlistEligible||!recipient.scopeEligible||recipient.quietHours==='blocked')return [];
  return cut.reasons.filter(reason=>recipient.eligibleReasonIds.includes(reason.id)&&reasonRegistryIds(reason).every(id=>recipient.allowedRegistryIds.includes(id)));
}
export function intentPayload(cut:ClosedOccurrence,reasons:NotificationReason[]):IntentPayload{
  const severities=['low','medium','high','critical'],facts=reasons.map(reasonFact),id=occurrenceId(cut.trigger);
  return {version:1,tenantId:cut.trigger.tenantId,occurrenceId:id,reference:id,reasonIds:reasons.map(reason=>reason.id).sort(),
    actionableIds:[...new Set(facts.map(fact=>fact.id))].sort(),registryIds:[...new Set(reasons.flatMap(reasonRegistryIds))].sort(),
    incidentIds:[...new Set(facts.flatMap(fact=>'contractVersion' in fact?[fact.incidentId]:fact.incidentIds))].sort(),severity:severities[Math.max(0,...facts.map(fact=>severities.indexOf(fact.severity)))],
    occurredAt:Math.max(0,...facts.map(fact=>fact.occurredAt))};
}
