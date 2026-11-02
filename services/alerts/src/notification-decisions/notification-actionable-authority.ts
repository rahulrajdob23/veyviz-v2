import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type {ResponsePolicyService} from '../response-policy/response-policy.service';
import {ActionableFactSchema,SourceActionableV1Schema,ClosedOccurrenceSchema,actionableReference,reasonFact,ownerReferenceKey,type Trigger,type ActionableReference,type SourceActionableReference,
  type ClosedOccurrence,type OwnerActionableFact,type NotificationTransaction,type OccurrenceAuthority} from './notification-decisions.contract';

export interface CausalReasonCutOwner{current(trigger:Trigger,references:ActionableReference[],now:number):Promise<unknown>;}
export interface SourceActionableOwner{current(reference:SourceActionableReference,now:number):Promise<unknown>;}
export interface LocalNotificationAuthorityFence{
  assertTriggerInSession(tx:NotificationTransaction,fact:OwnerActionableFact,trigger:Trigger):Promise<boolean>;
  assertCutInSession(tx:NotificationTransaction,cut:ClosedOccurrence):Promise<boolean>;
}
/** Uses the existing actual I3 currentActionable API; a closed-cut body cannot replace this readback. */
export class NotificationActionableAuthority implements OccurrenceAuthority{
  constructor(private readonly policies?:Pick<ResponsePolicyService,'currentActionable'>,private readonly causalOwner?:CausalReasonCutOwner,
    private readonly localFence?:LocalNotificationAuthorityFence,private readonly sources?:SourceActionableOwner){}
  assertTriggerInSession(tx:NotificationTransaction,fact:OwnerActionableFact,trigger:Trigger){
    return this.localFence?.assertTriggerInSession(tx,fact,trigger)??Promise.resolve(false);
  }
  assertCutInSession(tx:NotificationTransaction,cut:ClosedOccurrence){return this.localFence?.assertCutInSession(tx,cut)??Promise.resolve(false);}
  async current(trigger:Trigger,references:ActionableReference[],now:number){
    if(!this.causalOwner||!this.localFence)return null;
    const cut=ClosedOccurrenceSchema.safeParse(await this.causalOwner.current(trigger,references,now));
    if(!cut.success||cut.data.validUntil<=Math.max(now,Date.now())||ruleEpisodeHash(cut.data.trigger)!==ruleEpisodeHash(trigger))return null;
    const expected=new Map(references.map(ref=>[ownerReferenceKey(ref),ref.hash]));
    const checked=new Map<string,string>();
    for(const reason of cut.data.reasons){
      const reference=actionableReference(reasonFact(reason)),key=ownerReferenceKey(reference);
      if(expected.get(key)!==reference.hash)return null;
      if(checked.has(key))continue;
      const current=reference.kind==='i3_actionable'?
        this.policies?ActionableFactSchema.safeParse(await this.policies.currentActionable(reference.tenantId,reference.policyId,reference.id,now)):null:
        this.sources?SourceActionableV1Schema.safeParse(await this.sources.current(reference,now)):null;
      if(!current?.success||current.data.tenantId!==trigger.tenantId||ruleEpisodeHash(current.data)!==reference.hash)return null;
      checked.set(key,reference.hash);
    }
    return checked.size===expected.size?cut.data:null;
  }
}
