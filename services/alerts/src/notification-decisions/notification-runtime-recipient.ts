import {hashDeliveryRecipient} from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import {normalizeRecipientContact} from '@veyviz/shared/dist/domain/notification-recipient';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type {NotificationRoutingService} from '../services/notification-routing.service';
import {actionableReference,occurrenceId,reasonFact,type ClosedOccurrence,type Recipient,type RecipientCut,type RecipientOwner,type NotificationTransaction,type SourceActionableReference} from './notification-decisions.contract';
import type {NotificationRecipientAuthority} from './notification-recipient-authority';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';

/** SOURCE-only. IAM is read before the local transaction; routing revisions are fenced in it. */
export class RuntimeSourceRecipients implements RecipientOwner {
  private readonly proofs=new Map<string,{until:number;selections:Array<{ref:SourceActionableReference;hash:string}>}>();
  constructor(private readonly routing:NotificationRoutingService,private readonly iam:NotificationRecipientAuthority,
    private readonly source:MongoNotificationSourceOwner){}
  async resolve(cut:ClosedOccurrence,now:number){
    if(cut.trigger.kind!=='source_event'||cut.reasons.some(reason=>!('sourceActionable' in reason)))throw new Error('notification_recipient_source_unavailable');
    const head=await this.routing.readVersioned(cut.trigger.tenantId);if(!head)throw new Error('notification_routing_unavailable');
    const refs=cut.reasons.map(reason=>actionableReference(reasonFact(reason)) as SourceActionableReference);
    const selections=await Promise.all(refs.map(ref=>this.source.currentNotificationSelection(ref)));
    const proof=()=>({until:validUntil,selections:refs.map((ref,index)=>({ref,hash:selections[index]!.selectionHash}))});
    if(selections.some(selection=>!selection))throw new Error('notification_source_selection_unavailable');
    const validUntil=Math.min(cut.validUntil,Math.max(now,Date.now())+5000),recipients:Recipient[]=[];
    for(const item of head.recipients){
      if(!item.i4Binding||item.i4Binding.consent!=='opted_in')continue;
      const selected=cut.reasons.filter((reason,index)=>{
        const selection=selections[index]!;const severity=reasonFact(reason).severity;
        if(selection.notifyOnSeverities&&!selection.notifyOnSeverities.includes(severity))return false;
        const fact=reasonFact(reason);
        if (!('contractVersion' in fact)) return false;
        if (fact.edge==='group_open') return item.i4Binding!.subscriptions?.groupOpen===true;
        // A canonical observe is an update to an existing episode, not a new requested event.
        if (selection.sourceOperation==='observe') return false;
        const subscriptions=item.i4Binding!.subscriptions;
        if (subscriptions && !subscriptions.eventTypes.includes(fact.typeKey)) return false;
        const target=normalizeRecipientContact(item.channel,item.contact);
        return selection[item.channel].some(contact=>normalizeRecipientContact(item.channel,contact)===target);
      }).map(reason=>reason.id);
      if(!selected.length)continue;
      const ref={version:1 as const,decisionKey:'0'.repeat(64),recipientId:item.id,principalId:item.i4Binding.principalId,
        routingRevision:head.routingRevision,registryIds:cut.trigger.registryIds};
      const scope=await this.iam.assess({tenantId:head.tenantId,channel:item.channel,recipientHash:hashDeliveryRecipient(item.channel==='whatsapp'?item.contact.replace(/^whatsapp:/i,'').replace(/^\+/,''):item.contact),i4Reference:ref});
      if(scope==='unavailable')throw new Error('notification_recipient_scope_unavailable');
      // Existing legacy SOURCE selection has no separate purpose/quiet-hours gate; Watchlist was excluded by the owner read.
      recipients.push({tenantId:head.tenantId,recipientKey:item.id,recipientRef:item.i4Binding.principalId,revision:head.routingRevision,
        channel:item.channel,eligibleReasonIds:selected,allowedRegistryIds:scope==='eligible'?cut.trigger.registryIds:[],validUntil,authorityRef:head.routingAuthorityRef,
        consent:'opted_in',optOut:false,typeEligible:true,severityEligible:true,purposeEligible:true,watchlistEligible:true,scopeEligible:scope==='eligible',quietHours:'open'});
    }
    const after=await this.routing.readVersioned(head.tenantId);
    if(!after||after.routingAuthorityRef!==head.routingAuthorityRef||after.routingRevision!==head.routingRevision)throw new Error('notification_routing_changed');
    const result={version:1 as const,tenantId:head.tenantId,occurrenceId:occurrenceId(cut.trigger),ownerRef:head.routingAuthorityRef,
      revision:head.routingRevision,expectedCount:recipients.length,digest:ruleEpisodeHash(recipients),validUntil,recipients};
    for(const [key,value] of this.proofs)if(value.until<=Date.now())this.proofs.delete(key);
    if(this.proofs.size+recipients.length+1>1024)throw new Error('notification_recipient_proof_capacity');
    this.proofs.set(ruleEpisodeHash(result),proof());for(const recipient of recipients)this.proofs.set(ruleEpisodeHash(recipient),proof());
    return result;
  }
  async current(cut:ClosedOccurrence,recipient:Recipient,now:number){
    const resolved=await this.resolve(cut,now);return resolved.recipients.find(item=>item.recipientKey===recipient.recipientKey&&item.channel===recipient.channel)??null;
  }
  async assertResolutionInSession(tx:NotificationTransaction,_cut:ClosedOccurrence,cut:RecipientCut){
    return await this.assertProof(tx,cut)&&await this.routing.assertVersionInSession(tx.session,{tenantId:cut.tenantId,routingAuthorityRef:cut.ownerRef,routingRevision:cut.revision});
  }
  async assertInSession(tx:NotificationTransaction,_cut:ClosedOccurrence,_recipientCut:RecipientCut|undefined,recipient:Recipient){
    return await this.assertProof(tx,recipient)&&await this.routing.assertVersionInSession(tx.session,{tenantId:recipient.tenantId,routingAuthorityRef:recipient.authorityRef,routingRevision:recipient.revision});
  }
  private async assertProof(tx:NotificationTransaction,value:Recipient|RecipientCut){
    const proof=this.proofs.get(ruleEpisodeHash(value));if(!proof||proof.until<=Date.now())return false;
    for(const selection of proof.selections)if(!await this.source.assertNotificationSelectionInSession(tx.session,selection.ref,selection.hash))return false;
    return true;
  }
}
