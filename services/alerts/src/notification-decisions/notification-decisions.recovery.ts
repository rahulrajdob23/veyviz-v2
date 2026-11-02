import {TriggerSchema,occurrenceId,type Trigger} from './notification-decisions.contract';
import {NotificationDecisionsService} from './notification-decisions.service';

export interface PendingNotificationOccurrences{
  /** Actual same-owner, current-authorized pending intent page. Root owns scheduling/index and per-tenant fairness. */
  page(after:string|null,limit:32):Promise<{triggers:Trigger[];next:string|null}>;
}
export class NotificationDecisionRecovery{
  constructor(private readonly decisions:NotificationDecisionsService,private readonly pending?:PendingNotificationOccurrences){}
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
