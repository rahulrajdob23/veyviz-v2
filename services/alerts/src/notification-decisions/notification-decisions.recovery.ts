import {TriggerSchema,occurrenceId,type Trigger} from './notification-decisions.contract';
import {NotificationDecisionsService} from './notification-decisions.service';

export interface PendingNotificationOccurrences{
  /** Actual same-owner, current-authorized pending intent page. Root owns scheduling/index and per-tenant fairness. */
  page(after:string|null,limit:32):Promise<{triggers:Trigger[];next:string|null}>;
}
export interface PendingConfiguredJoins{
  page(after:string|null,limit:32):Promise<{items:Array<{tenantId:string;policyId:string;key:string}>;next:string|null}>;
  defer(item:{tenantId:string;policyId:string;key:string}):Promise<void>;
  reconcile(item:{tenantId:string;policyId:string;key:string}):Promise<'joined'|'held'>;
}
export interface PendingConfiguredPolicyDecisions{
  page(after:string|null,limit:32):Promise<{items:Array<{tenantId:string;policyId:string;key:string}>;next:string|null}>;
  defer(item:{tenantId:string;policyId:string;key:string}):Promise<void>;
  reconcile(item:{tenantId:string;policyId:string;key:string}):Promise<'advanced'|'held'>;
}
export class NotificationDecisionRecovery{
  constructor(private readonly decisions:NotificationDecisionsService,private readonly pending?:PendingNotificationOccurrences,private readonly joins?:PendingConfiguredJoins,private readonly policies?:PendingConfiguredPolicyDecisions){}
  async recoverJoins(after:string|null=null){
    if(!this.joins)return {status:'unavailable' as const,next:after};
    const page=await this.joins.page(after,32);if(!Array.isArray(page.items)||page.items.length>32||
      page.next!==null&&(typeof page.next!=='string'||page.next.length>2048))throw new Error('configured_join_page_invalid');
    let joined=0;
    for(const item of page.items){
      try{if(await this.joins.reconcile(item)==='joined'){joined++;continue;}}catch{/* leave pending and retry later */}
      try{await this.joins.defer(item);}catch{/* tombstone or owner failure remains held */}
    }
    return {status:'processed_batch' as const,hasMore:page.next!==null,next:page.next,joined};
  }
  async recoverPolicy(after:string|null=null){
    if(!this.policies)return {status:'unavailable' as const,next:after};
    const page=await this.policies.page(after,32);
    if(!Array.isArray(page.items)||page.items.length>32||page.next!==null&&(typeof page.next!=='string'||page.next.length>2048))throw new Error('configured_policy_page_invalid');
    let advanced=0;
    for(const item of page.items){
      try{if(await this.policies.reconcile(item)==='advanced'){advanced++;continue;}}catch{/* the retained obligation remains retryable */}
      try{await this.policies.defer(item);}catch{/* tombstone or owner failure remains held */}
    }
    return {status:'processed_batch' as const,hasMore:page.next!==null,next:page.next,advanced};
  }
  async recover(after:string|null=null){
    if(!this.pending)return {status:'unavailable' as const,reason:'notification_pending_owner_unavailable',next:after};
    const page=await this.pending.page(after,32);
    if(!Array.isArray(page.triggers)||page.triggers.length>32||page.next!==null&&(typeof page.next!=='string'||page.next.length>2048))
      throw new Error('notification_pending_page_invalid');
    const outcomes=[];
    for(const value of page.triggers){
      const parsed=TriggerSchema.safeParse(value);
      if(!parsed.success){outcomes.push({status:'held',reason:'notification_pending_trigger_invalid'});continue;}
      try{
        const resolution=await this.decisions.resolve(parsed.data),dispatch=await this.decisions.dispatch(parsed.data);
        outcomes.push({occurrenceId:occurrenceId(parsed.data),resolution,dispatch});
      }catch{outcomes.push({occurrenceId:occurrenceId(parsed.data),status:'held',reason:'notification_recovery_unconfirmed'});}
    }
    return {status:'processed_batch' as const,hasMore:page.next!==null,next:page.next,outcomes};
  }
}
