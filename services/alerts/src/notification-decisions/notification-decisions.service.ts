import {ConflictException,ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession} from 'mongoose';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {OwnerActionableSchema,TriggerSchema,ClosedOccurrenceSchema,RecipientCutSchema,RecipientSchema,DeliveryReceiptSchema,
  actionableReference,ownerReferenceKey,reasonFact,occurrenceId,decisionKey,eligibleReasons,intentPayload,type Trigger,type ClosedOccurrence,type RoutingHead,
  type NotificationStore,type OccurrenceAuthority,type RecipientOwner,type NotificationDeliveryOutbox,type NotificationDecision,
  type Recipient,type NotificationTransaction} from './notification-decisions.contract';

const cutHash=(cut:ClosedOccurrence)=>ruleEpisodeHash({trigger:cut.trigger,reasonCut:cut.reasonCut,reasons:cut.reasons});
const referenceKey=ownerReferenceKey;
const recipientBinding=(value:Recipient)=>ruleEpisodeHash([value.tenantId,value.recipientKey,value.channel,value.recipientRef,value.revision]);
/** Non-mobile owner module only; root mounts genuine source/current-permission/existing-outbox adapters. */
export class NotificationDecisionsService{
  constructor(private readonly store:NotificationStore,private readonly authority?:OccurrenceAuthority,
    private readonly recipients?:RecipientOwner,private readonly delivery?:NotificationDeliveryOutbox,
    private readonly configured?:{resolve(trigger:Trigger,now:number):Promise<{status:'resolved';occurrenceId:string;decisions:number}>}){}

  /** Called in the ORIGINAL source-actionable or I3 actionable Mongo transaction. No own/nested transaction or owner network read. */
  async captureInSession(session:ClientSession,rawFact:unknown,rawTrigger:unknown){
    const fact=OwnerActionableSchema.parse(rawFact),trigger=TriggerSchema.parse(rawTrigger),id=occurrenceId(trigger),reference=actionableReference(fact);
    if(!this.authority)throw new ServiceUnavailableException('notification_causal_authority_unavailable');
    if(fact.tenantId!==trigger.tenantId||('contractVersion' in fact?
      trigger.kind!=='source_event'||fact.causalActionId!==trigger.causalActionId||fact.eventId!==trigger.triggerEventId||
        trigger.registryIds.length!==1||trigger.registryIds[0]!==fact.registryId:
      (fact.kind==='reminder')!==(trigger.kind==='reminder')))throw new ConflictException('notification_trigger_scope_conflict');
    return this.store.inSession(trigger.tenantId,id,session,async tx=>{
      if(!await this.authority!.assertTriggerInSession(tx,fact,trigger))throw new ServiceUnavailableException('notification_current_trigger_unavailable');
      const head=await tx.get<RoutingHead>('i4.intent','head');
      if(head&&ruleEpisodeHash(head.trigger)!==ruleEpisodeHash(trigger))throw new ConflictException('notification_causal_identity_conflict');
      await tx.append('i4.trigger',referenceKey(reference),reference);
      const references=head?.references??[],existing=references.find(value=>referenceKey(value)===referenceKey(reference));
      if(existing&&existing.hash!==reference.hash)throw new ConflictException('notification_actionable_identity_conflict');
      if(existing)return {occurrenceId:id,version:head!.version};
      if(references.length>=64)throw new ServiceUnavailableException('notification_causal_reference_bound_exceeded');
      const updated:RoutingHead={trigger,references:[...references,reference],version:(head?.version??0)+1,
        status:head?.cut?'held':'collecting',...(head?.cut?{reason:'notification_sealed_reason_cut_changed',cut:head.cut,cutHash:head.cutHash}:{}),
        decisionKeys:head?.decisionKeys??[]};
      await tx.put('i4.intent','head',updated);return {occurrenceId:id,version:updated.version};
    });
  }

  async resolve(triggerInput:unknown,now=Date.now()){
    const trigger=TriggerSchema.parse(triggerInput),id=occurrenceId(trigger);
    const head=await this.store.transaction(trigger.tenantId,id,tx=>tx.get<RoutingHead>('i4.intent','head'));
    if(!head)return {status:'held' as const,reason:'notification_original_trigger_unavailable'};
    let generic=false;try{generic=head.references.some(ref=>ref.kind==='i3_actionable')&&this.authority?.isGeneric?await this.authority.isGeneric(trigger,head.references):false;}
    catch{return this.hold(trigger,'notification_authority_or_recipient_owner_unavailable');}
    if(this.configured&&head.references.some(ref=>ref.kind==='i3_actionable')&&!generic){
      if(head.status==='resolved'&&head.cut)return {status:'resolved' as const,occurrenceId:id,decisions:head.decisionKeys.length};
      try{return await this.configured.resolve(trigger,now);}catch{return this.hold(trigger,'notification_configured_cut_unavailable');}
    }
    if(!this.authority||!this.recipients)return this.hold(trigger,'notification_authority_or_recipient_owner_unavailable');
    let cut:ClosedOccurrence,recipientCut:ReturnType<typeof RecipientCutSchema.parse>;
    try{
      cut=ClosedOccurrenceSchema.parse(await this.authority.current(head.trigger,head.references,now));
      this.verifyCut(head,cut,now);
      recipientCut=RecipientCutSchema.parse(await this.recipients.resolve(cut,now));
      if(recipientCut.tenantId!==trigger.tenantId||recipientCut.occurrenceId!==id||recipientCut.validUntil<=now||
        recipientCut.recipients.some(recipient=>recipient.tenantId!==trigger.tenantId||recipient.eligibleReasonIds.some(id=>!cut.reasons.some(reason=>reason.id===id))))
        throw new Error('recipient cut scope');
    }catch{return this.hold(trigger,'notification_closed_reason_or_recipient_cut_unavailable');}
    try{
      return await this.store.transaction(trigger.tenantId,id,tx=>this.resolvePreparedCore(tx,head,cut,recipientCut,now));
    }catch(error){
      if(error instanceof ConflictException)throw error;
      return this.hold(trigger,'notification_routing_commit_unconfirmed');
    }
  }

  /** Resolution commit for an owner that already holds its exact same-session authority. */
  async resolvePreparedInSession(tx:NotificationTransaction,head:RoutingHead,cut:ClosedOccurrence,
    recipientCut:ReturnType<typeof RecipientCutSchema.parse>,now:number){
    if(!tx.session.inTransaction())throw new Error('notification_same_owner_session_required');
    return this.resolvePreparedCore(tx,head,ClosedOccurrenceSchema.parse(cut),RecipientCutSchema.parse(recipientCut),now);
  }
  private async resolvePreparedCore(tx:NotificationTransaction,head:RoutingHead,cut:ClosedOccurrence,
    recipientCut:ReturnType<typeof RecipientCutSchema.parse>,now:number){
    if(!this.authority||!this.recipients)throw new Error('notification_authority_unavailable');
    const trigger=TriggerSchema.parse(head.trigger),id=occurrenceId(trigger);
    this.verifyCut(head,cut,now);
    if(recipientCut.tenantId!==trigger.tenantId||recipientCut.occurrenceId!==id||recipientCut.validUntil<=now||
      recipientCut.recipients.some(recipient=>recipient.tenantId!==trigger.tenantId||recipient.eligibleReasonIds.some(id=>!cut.reasons.some(reason=>reason.id===id))))
      throw new Error('recipient cut scope');
        const current=await tx.get<RoutingHead>('i4.intent','head');if(!current||current.version!==head.version)return {status:'held' as const,reason:'notification_source_cut_changed'};
        const hash=cutHash(cut);
        if(current.cutHash&&current.cutHash!==hash)return this.holdInSession(tx,current,'notification_sealed_reason_cut_changed');
        const commitNow=Math.max(now,Date.now());
        if(cut.validUntil<=commitNow||recipientCut.validUntil<=commitNow)return this.holdInSession(tx,current,'notification_current_cut_expired');
        if(!await this.authority!.assertCutInSession(tx,cut))return this.holdInSession(tx,current,'notification_current_actionable_unavailable');
        if(!await this.recipients!.assertResolutionInSession(tx,cut,recipientCut))return this.holdInSession(tx,current,'notification_current_recipient_cut_unavailable');
        const keys:string[]=[];
        for(const recipient of recipientCut.recipients)
          if(!await this.recipients!.assertInSession(tx,cut,recipientCut,recipient))return this.holdInSession(tx,current,'notification_current_recipient_unavailable');
        for(const recipient of recipientCut.recipients){
          const key=decisionKey(trigger.tenantId,id,recipient.recipientKey,recipient.channel),reasons=eligibleReasons(cut,recipient,commitNow),payload=intentPayload(cut,reasons);
          const previous=await tx.get<NotificationDecision>('i4.decision',key);
          if(previous){
            if(previous.cutHash!==hash||recipientBinding(previous.recipient)!==recipientBinding(recipient)||previous.payloadHash!==ruleEpisodeHash(payload))
              throw new ConflictException('notification_decision_identity_conflict');
          }else{
            const decision:NotificationDecision={version:1,tenantId:trigger.tenantId,occurrenceId:id,key,recipientKey:recipient.recipientKey,channel:recipient.channel,
              recipient,cutHash:hash,payload,payloadHash:ruleEpisodeHash(payload),status:reasons.length?'pending':'suppressed',revision:1,
              ...(!reasons.length?{reason:'notification_no_visible_eligible_reason'}:{})};
            await tx.append('i4.decision',key,decision);
            if(reasons.length)await tx.append('i4.route',key,{version:1,decisionKey:key,payloadHash:decision.payloadHash,cutHash:hash,status:'pending'});
          }
          keys.push(key);
        }
        await tx.put('i4.intent','head',{...current,cut,cutHash:hash,recipientCut,status:'resolved',reason:undefined,decisionKeys:keys} satisfies RoutingHead);
        return {status:'resolved' as const,occurrenceId:id,decisions:keys.length};
  }

  async dispatch(triggerInput:unknown,limit=32,now=Date.now()){
    const trigger=TriggerSchema.parse(triggerInput),id=occurrenceId(trigger);
    if(!Number.isSafeInteger(limit)||limit<1||limit>32)throw new Error('notification_dispatch_bound_invalid');
    const head=await this.store.transaction(trigger.tenantId,id,tx=>tx.get<RoutingHead>('i4.intent','head'));
    if(!head||!head.cut)return {status:'held' as const,reason:head?.reason??'notification_routing_unavailable'};
    const decisions=await this.store.transaction(trigger.tenantId,id,async tx=>{
      const rows:NotificationDecision[]=[];
      for(const key of head.decisionKeys){const row=await tx.get<NotificationDecision>('i4.decision',key);if(row&&!['suppressed','failed','delivered','read','test_only'].includes(row.status))rows.push(row);}
      const current=await tx.get<RoutingHead>('i4.intent','head');
      const start=rows.length?(current?.dispatchOffset??0)%rows.length:0,selected=[...rows.slice(start),...rows.slice(0,start)].slice(0,limit);
      if(current)await tx.put('i4.intent','head',{...current,dispatchOffset:rows.length?(start+selected.length)%rows.length:0});
      return {selected,hasMore:rows.length>limit};
    });
    const results=[];for(const decision of decisions.selected)results.push(head.status==='resolved'?await this.dispatchDecision(head,decision,now):
      await this.revoke(decision,head.reason??'notification_source_intent_held'));
    if(!decisions.hasMore&&this.store.settleIfDispatched){
      try{await this.store.settleIfDispatched(trigger.tenantId,id,head.version);}catch{/* Due intent remains recoverable. */}
    }
    return {status:'processed_batch' as const,hasMore:decisions.hasMore,results};
  }

  private verifyCut(head:RoutingHead,cut:ClosedOccurrence,now:number){
    if(ruleEpisodeHash(head.trigger)!==ruleEpisodeHash(cut.trigger)||cut.validUntil<=now)throw new Error('notification_cut_scope_or_expiry');
    const expected=new Map(head.references.map(reference=>[referenceKey(reference),reference.hash]));
    const actual=new Map(cut.reasons.map(reason=>{const reference=actionableReference(reasonFact(reason));return [referenceKey(reference),reference.hash];}));
    if(expected.size!==actual.size||[...expected].some(([key,hash])=>actual.get(key)!==hash))throw new Error('notification_causal_reason_inputs_incomplete');
  }
  private async dispatchDecision(head:RoutingHead,decision:NotificationDecision,now:number){
    const trigger=head.trigger;
    if(!this.authority||!this.recipients||!this.delivery)return this.update(decision,'held','notification_dispatch_owner_unavailable');
    // Unknown provider acceptance is lookup/manual reconciliation only, never a new enqueue/send.
    if(decision.status==='unknown'||decision.providerAcceptance==='indeterminate')return this.lookup(decision);
    let cut:ClosedOccurrence,recipient:Recipient;
    try{
      cut=ClosedOccurrenceSchema.parse(await this.authority.current(trigger,head.references,now));this.verifyCut(head,cut,now);
      if(cutHash(cut)!==decision.cutHash)throw new Error('cut changed');
      recipient=RecipientSchema.parse(await this.recipients.current(cut,decision.recipient,now));
      if(recipientBinding(recipient)!==recipientBinding(decision.recipient)||ruleEpisodeHash(intentPayload(cut,eligibleReasons(cut,recipient,Math.max(now,Date.now()))))!==decision.payloadHash)
        return this.revoke(decision,'notification_current_eligibility_revoked');
    }catch{return this.revoke(decision,'notification_current_actionable_unavailable');}
    try{
      const existing=await this.delivery.lookupIntent({tenantId:decision.tenantId,decisionKey:decision.key});
      if(existing!==null)return await this.checkpoint(decision,existing);
      if(decision.status==='admitting'||decision.jobId)return this.update(decision,'unknown','notification_owner_admission_unconfirmed');
      if(!this.delivery.prepareIntent||!this.delivery.enqueueIntentInSession)return this.update(decision,'held','notification_atomic_admission_unavailable');
      let prepared:unknown;
      try{prepared=await this.delivery.prepareIntent({decision,cut});}
      catch{return this.update(decision,'held','notification_owner_preparation_unavailable');}
      const authority={version:1 as const,occurrenceId:decision.occurrenceId,cutHash:decision.cutHash,
        ownerRef:cut.reasonCut.ownerRef,cutVersion:cut.reasonCut.version,through:cut.reasonCut.through,reasonDigest:cut.reasonCut.reasonDigest,
        authorityRef:cut.authorityRef,validUntil:cut.validUntil};
      const admission=()=>this.store.transaction(decision.tenantId,decision.occurrenceId,async tx=>{
        const current=await tx.get<NotificationDecision>('i4.decision',decision.key),intent=await tx.get<RoutingHead>('i4.intent','head');
        if(!current||intent?.status!=='resolved'||intent.cutHash!==decision.cutHash||current.status==='suppressed'||current.status==='unknown')return null;
        if(cut.validUntil<=Math.max(now,Date.now())||recipient.validUntil<=Math.max(now,Date.now()))return null;
        if(!await this.authority!.assertCutInSession(tx,cut)||!await this.recipients!.assertInSession(tx,cut,undefined,recipient))return null;
        await tx.put('i4.decision',decision.key,{...current,status:'admitting',reason:'notification_owner_admission_pending',revision:current.revision+1});
        const receipt=await this.delivery!.enqueueIntentInSession!({decision:current,authority,cut,prepared},tx.session);
        return receipt;
      });
      const guarded=this.delivery as NotificationDeliveryOutbox&{withPreparedAdmission?<T>(prepared:unknown,work:()=>Promise<T>):Promise<T>};
      const admitted=await(guarded.withPreparedAdmission?guarded.withPreparedAdmission(prepared,admission):admission());
      if(admitted===null)return this.revoke(decision,'notification_current_dispatch_authority_unavailable');
      return await this.checkpoint(decision,admitted);
    }catch{
      // A failed local admission is reconciled by the durable owner before any retry.
      // Provider acceptance remains a distinct unknown state and is never blindly resent.
      try{
        const retained=await this.delivery.lookupIntent({tenantId:decision.tenantId,decisionKey:decision.key});
        if(retained!==null)return await this.checkpoint(decision,retained);
        return this.update(decision,'held','notification_owner_admission_retryable');
      }catch{return this.update(decision,'unknown','notification_owner_acceptance_unconfirmed');}
    }
  }

  private async lookup(decision:NotificationDecision){
    if(!this.delivery)return {key:decision.key,status:'unknown',reason:'notification_manual_reconciliation_required'};
    try{const receipt=await this.delivery.lookupIntent({tenantId:decision.tenantId,decisionKey:decision.key});
      if(receipt!==null)return await this.checkpoint(decision,receipt);}catch{/* Unknown remains unknown; no resend. */}
    return this.update(decision,'unknown','notification_manual_reconciliation_required');
  }
  private async revoke(decision:NotificationDecision,reason:string){
    if(!this.delivery)return this.update(decision,'held',reason);
    try{const result=await this.delivery.cancelIfQueued({tenantId:decision.tenantId,decisionKey:decision.key,reason});
      if(result==='cancelled')return this.update(decision,'suppressed',reason);
      if(result==='already_started')return this.lookup(decision);
    }catch{/* Unconfirmed cancellation never claims zero physical sends. */}
    return this.update(decision,'unknown','notification_revocation_outcome_unconfirmed');
  }
  private async checkpoint(decision:NotificationDecision,raw:unknown){
    const receipt=DeliveryReceiptSchema.parse(raw);
    if(receipt.tenantId!==decision.tenantId||receipt.decisionKey!==decision.key||receipt.occurrenceId!==decision.occurrenceId||
      receipt.recipientKey!==decision.recipientKey||receipt.channel!==decision.channel||receipt.payloadHash!==decision.payloadHash)
      throw new Error('notification_delivery_receipt_identity_conflict');
    const state=receipt.callbackProof?receipt.state:receipt.providerAcceptance==='indeterminate'?'unknown':receipt.state;
    const savedState=await this.store.transaction(decision.tenantId,decision.occurrenceId,async tx=>{
      const current=await tx.get<NotificationDecision>('i4.decision',decision.key);if(!current)throw new Error('notification_decision_unavailable');
      if(current.jobId&&current.jobId!==receipt.jobId)throw new Error('notification_owner_job_identity_conflict');
      await tx.append('i4.receipt',ruleEpisodeHash(receipt),receipt);
      // A stale lookup cannot demote authenticated delivered/read truth.
      if(current.status==='read'||current.status==='delivered'&&state!=='read')return current.status;
      if(current.status==='submitted'&&['queued','sending','retrying','unknown'].includes(state))return current.status;
      await tx.put('i4.decision',decision.key,{...current,status:state,jobId:receipt.jobId,providerAcceptance:receipt.providerAcceptance,
        reason:state==='unknown'?'notification_manual_reconciliation_required':undefined,revision:current.revision+1});
      await tx.put('i4.route',decision.key,{version:1,decisionKey:decision.key,payloadHash:decision.payloadHash,cutHash:decision.cutHash,status:'owner_durable',jobId:receipt.jobId});return state;
    });
    return {key:decision.key,status:savedState,jobId:receipt.jobId};
  }
  private async update(decision:NotificationDecision,status:NotificationDecision['status'],reason:string){
    const savedState=await this.store.transaction(decision.tenantId,decision.occurrenceId,async tx=>{
      const current=await tx.get<NotificationDecision>('i4.decision',decision.key);if(!current)throw new Error('notification_decision_unavailable');
      if(['submitted','delivered','read'].includes(current.status)){
        await tx.put('i4.decision',decision.key,{...current,lastCheckReason:reason,revision:current.revision+1});return current.status;
      }
      await tx.put('i4.decision',decision.key,{...current,status,reason,revision:current.revision+1});return status;
    });return {key:decision.key,status:savedState,reason};
  }
  private hold(trigger:Trigger,reason:string){return this.store.transaction(trigger.tenantId,occurrenceId(trigger),async tx=>{
    const head=await tx.get<RoutingHead>('i4.intent','head');if(head)await this.holdInSession(tx,head,reason);return {status:'held' as const,reason};
  });}
  private async holdInSession(tx:NotificationTransaction,head:RoutingHead,reason:string){
    await tx.put('i4.intent','head',{...head,status:'held',reason});return {status:'held' as const,reason};
  }
}
