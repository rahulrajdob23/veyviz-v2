import type {Connection} from 'mongoose';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import type {OnModuleDestroy,OnModuleInit} from '@nestjs/common';
import type {AppService} from '../app.service';
import type {PredicateSourceEvaluation} from '../notification-decisions/predicate-source-evaluation';
import {PredicateCountTrigger} from './predicate-count-trigger';
import type {NotificationRuntime} from '../notification-decisions/notification-runtime';
import type {CountReaderCompatibilityOwner} from '../response-policy/count-reader-compatibility.owner';
import {MongoResponsePolicyStore} from '../response-policy/response-policy.store';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import type {CountStore} from './measurement-rule-counts.contract';
import {MeasurementRuleCountsAnalyticsOwner} from './measurement-rule-counts-analytics.owner';
import {MeasurementRuleCountsPolicyChild} from './measurement-rule-counts-policy-child';
import {MeasurementRuleCountsService} from './measurement-rule-counts.service';
import {MeasurementRuleCountsRecovery} from './measurement-rule-counts-recovery';
import {MongoCountPendingScopes} from './measurement-rule-counts-pending-scopes';
const mountedPredicates=new WeakMap<NotificationRuntime,PredicateSourceEvaluation>();
export const hasMountedPredicateOwner=(runtime:NotificationRuntime)=>mountedPredicates.get(runtime)!==undefined&&mountedPredicates.get(runtime)===runtime.predicateEvaluationOwner();
export type MountedCountOwners={counts:MeasurementRuleCountsService;recovery:MeasurementRuleCountsRecovery;analytics:MeasurementRuleCountsAnalyticsOwner};
/** Build no service or poller when the real configured owners, admission or qualified index are absent. */
export async function createMountedCountOwners(connection:Connection,app:AppService,runtime:NotificationRuntime,
  readiness:CountReaderCompatibilityOwner|undefined,qualified:boolean,predicate?:PredicateSourceEvaluation):Promise<MountedCountOwners|undefined>{
  const ports=qualified&&readiness?runtime.countOwnerPorts():undefined;if(!ports||!readiness)return undefined;
  const scanner=new MongoCountPendingScopes(connection);try{await scanner.assertReady();}catch{return undefined;}
  const base=new MongoResponsePolicyStore(connection);
  const store:CountStore={transaction:(tenantId,policyId,work)=>base.transaction(tenantId,policyId,async tx=>{
    if(!tx.session?.inTransaction())throw new Error('count_tenant_fence_unavailable');
    await touchActiveAlertsTenant(connection,tx.session,tenantId);return work(tx);
  })};
  const analytics=new MeasurementRuleCountsAnalyticsOwner(connection,ports.work);
  const child=new MeasurementRuleCountsPolicyChild(connection,store,ports.recovery,predicate?new PredicateCountTrigger(connection,store,predicate):undefined);
  const counts=new MeasurementRuleCountsService(store,analytics,analytics,app.measurementRuleCountMaterializer(readiness),child);
  if(predicate&&predicate===runtime.predicateEvaluationOwner())mountedPredicates.set(runtime,predicate);
  return {counts,recovery:new MeasurementRuleCountsRecovery(counts,scanner),analytics};
}
/** The scoped recovery is the only count poller; each discovered scope still rechecks its owner fences. */
export class MountedCountRecovery implements OnModuleInit,OnModuleDestroy{
  private poller?:AdaptivePoller;private cursor:string|null=null;private draining=false;
  constructor(private readonly owners:MountedCountOwners|undefined){}
  async tick(){if(!this.owners||this.draining)return false;this.draining=true;
    try{const result=await this.owners.recovery.drain(this.cursor);this.cursor=result.next;return result.status==='incomplete';}
    catch{this.cursor=null;return false;}finally{this.draining=false;}}
  onModuleInit(){if(this.owners)this.poller=startAdaptivePoller({activeIntervalMs:5000,maxIdleIntervalMs:30000},()=>this.tick());}
  onModuleDestroy(){this.poller?.stop();this.poller=undefined;this.owners?.analytics.onModuleDestroy();}
}
