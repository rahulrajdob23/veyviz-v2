import type {Connection,Model} from 'mongoose';
import {RESPONSE_POLICY_MODEL} from '../../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {ActionableReferenceSchema,ClosedOccurrenceSchema,TriggerSchema,reasonDigest,type ActionableReference,type NotificationTransaction,type Trigger,type OwnerActionableFact,type ClosedOccurrence} from '../notification-decisions.contract';
import type {CausalReasonCutOwner,LocalNotificationAuthorityFence} from '../notification-actionable-authority';
import type {MongoNotificationDecisionStore} from '../notification-decisions.store';
import {SourceProducerCompletionSchema,SourceCaptureRecordSchema,SOURCE_COMPLETION_KIND,SOURCE_CAPTURE_KIND,sourceControlPolicyId} from './notification-source-owner.contract';
import {PolicyCandidateSnapshotSchema,snapshotPolicyCandidatesInSession} from './notification-policy-manifest';
import type {MongoNotificationSourceOwner} from './notification-source-owner';

type Row={tenantId:string;policyId:string;kind:string;key:string;data:unknown;fence?:number};
/** The only closable branch here is an owner-fenced empty policy/case set. I3 candidates always hold. */
export class MongoSourceOnlyCut implements CausalReasonCutOwner,LocalNotificationAuthorityFence{
  private readonly records:Model<Row>;
  constructor(connection:Connection,private readonly store:MongoNotificationDecisionStore,private readonly source:MongoNotificationSourceOwner){
    this.records=connection.model<Row>(RESPONSE_POLICY_MODEL);
  }
  assertTriggerInSession(tx:NotificationTransaction,fact:OwnerActionableFact,trigger:Trigger){return this.source.assertTriggerInSession(tx,fact,trigger);}
  async current(raw:Trigger,references:ActionableReference[],now:number){
    const parsed=TriggerSchema.safeParse(raw);if(!parsed.success)return null;
    try{return await this.store.transaction(parsed.data.tenantId,`notification-occurrence:${ruleEpisodeHash([parsed.data.tenantId,parsed.data.causalActionId])}`,
      async tx=>this.reconstruct(tx,parsed.data,references,Math.max(now,Date.now()),true));}catch{return null;}
  }
  async assertCutInSession(tx:NotificationTransaction,raw:ClosedOccurrence){
    const cut=ClosedOccurrenceSchema.safeParse(raw);if(!cut.success||cut.data.validUntil<=Date.now())return false;
    try{
      const refs=cut.data.reasons.map(reason=>ActionableReferenceSchema.parse('sourceActionable' in reason?
        {kind:'source_actionable',contractVersion:reason.sourceActionable.contractVersion,tenantId:reason.sourceActionable.tenantId,
          registryId:reason.sourceActionable.registryId,id:reason.sourceActionable.id,hash:ruleEpisodeHash(reason.sourceActionable)}:null));
      const current=await this.reconstruct(tx,cut.data.trigger,refs,Date.now(),false);
      return !!current&&ruleEpisodeHash({trigger:current.trigger,reasonCut:current.reasonCut,reasons:current.reasons})===
        ruleEpisodeHash({trigger:cut.data.trigger,reasonCut:cut.data.reasonCut,reasons:cut.data.reasons});
    }catch{return false;}
  }
  private async reconstruct(tx:NotificationTransaction,trigger:Trigger,refs:ActionableReference[],now:number,seal:boolean){
    if(trigger.kind!=='source_event'||trigger.registryIds.length!==1||refs.length<1||refs.length>2)return null;
    const scope={tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId)};
    const snapshot=await this.records.findOne({...scope,kind:'i4.policy-candidates',key:trigger.causalActionId}).session(tx.session).lean().exec();
    const retained=PolicyCandidateSnapshotSchema.safeParse(snapshot?.data);
    const current=await snapshotPolicyCandidatesInSession(this.records,tx.session,trigger.tenantId,trigger.registryIds[0],trigger.causalActionId);
    if(!retained.success||ruleEpisodeHash(retained.data)!==ruleEpisodeHash(current)||current.candidates.length||current.pinnedCases.length)return null;
    const row=await this.records.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:trigger.causalActionId}).session(tx.session).lean().exec();
    const receipt=SourceProducerCompletionSchema.safeParse(row?.data);
    if(!receipt.success||receipt.data.tenantId!==trigger.tenantId||receipt.data.causalActionId!==trigger.causalActionId||
      ruleEpisodeHash(receipt.data.references)!==ruleEpisodeHash(refs))return null;
    const captureRow=await this.records.findOne({...scope,kind:SOURCE_CAPTURE_KIND,key:trigger.causalActionId}).session(tx.session).lean().exec();
    const capture=SourceCaptureRecordSchema.safeParse(captureRow?.data);
    if(!capture.success||ruleEpisodeHash(capture.data)!==receipt.data.captureHash||capture.data.sourceRevision!==receipt.data.sourceRevision||
      capture.data.cutover.controlHash!==receipt.data.controlHash||
      ruleEpisodeHash(capture.data.factIds)!==ruleEpisodeHash(refs.map(ref=>ref.id)))return null;
    const reasons=[];
    for(const ref of refs){
      if(ref.kind!=='source_actionable'||ref.registryId!==trigger.registryIds[0])return null;
      const fact=await this.source.readCurrentInSession(tx.session,ref);
      if(!fact||fact.causalActionId!==trigger.causalActionId||fact.eventId!==trigger.triggerEventId)return null;
      reasons.push({id:fact.id,sourceActionable:fact});
    }
    const identity={version:1,tenantId:trigger.tenantId,causalActionId:trigger.causalActionId,snapshotHash:ruleEpisodeHash(current),
      receiptHash:ruleEpisodeHash(receipt.data),reasonDigest:reasonDigest(reasons)};
    if(seal)await tx.append('i4.source-only-cut','original',identity);
    else if(ruleEpisodeHash(await tx.get('i4.source-only-cut','original'))!==ruleEpisodeHash(identity))return null;
    const ownerRef=`i4-source-cut:${ruleEpisodeHash(identity)}`;
    return ClosedOccurrenceSchema.parse({version:1,trigger,authorityRef:ownerRef,validUntil:now+5000,
      reasonCut:{ownerRef,version:1,through:receipt.data.sourceRevision,expectedCount:reasons.length,reasonDigest:identity.reasonDigest},reasons});
  }
}
