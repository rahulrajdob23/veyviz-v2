import {CountScopeSchema,type CountScope} from './measurement-rule-counts.contract';
import {MeasurementRuleCountsService} from './measurement-rule-counts.service';

export interface CountPendingScopes{
  /** Root scans the actual same-owner pending head index with current scoped scheduler authority. */
  page(after:string|null,limit:32):Promise<{scopes:CountScope[];next:string|null}>;
}
/** One bounded drain call, no timer, source sender, credential action or implicit global scan. */
export class MeasurementRuleCountsRecovery{
  constructor(private readonly counts:MeasurementRuleCountsService,private readonly pending?:CountPendingScopes){}
  async drain(after:string|null=null){
    if(!this.pending)return {status:'unavailable' as const,reason:'count_pending_scope_owner_unavailable',next:after};
    const page=await this.pending.page(after,32);
    if(!Array.isArray(page.scopes)||page.scopes.length>32||page.next!==null&&(typeof page.next!=='string'||page.next.length>2048))
      throw new Error('count_pending_scope_page_invalid');
    const outcomes=[];
    for(const value of page.scopes){
      const parsed=CountScopeSchema.safeParse(value);
      if(!parsed.success){outcomes.push({result:{status:'unavailable',reason:'count_pending_scope_invalid'}});continue;}
      const scope=parsed.data;
      try{outcomes.push({scope,result:await this.counts.reconcile(scope)});}
      catch{outcomes.push({scope,result:{status:'unavailable',reason:'count_source_recovery_unconfirmed'}});}
    }
    return {status:page.next===null?'complete' as const:'incomplete' as const,next:page.next,outcomes};
  }
}
