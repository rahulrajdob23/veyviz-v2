import {Injectable,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {z} from 'zod';
import {AlertsOutboxStore} from '../workflow/alerts-outbox.store';
import type {HealthSourceEvaluation} from './health-source-evaluation';
const EVENT='alerts.health.coverage.evaluate.v1';
const inputSchema=z.object({tenantId:z.string().min(1).max(200),policyId:z.string().min(1).max(200),key:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
/** The existing Alerts outbox retains retry and terminal quarantine for historical evaluation. */
@Injectable()
export class HealthCoverageEvaluationDispatcher implements OnModuleInit,OnModuleDestroy{
 private poller?:AdaptivePoller;private draining=false;
 constructor(private readonly outbox:AlertsOutboxStore,private readonly policy:HealthSourceEvaluation|undefined){}
 async tick(now=new Date()){
  const policy=this.policy;if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true'||!policy)return false;
  if(this.draining)return false;this.draining=true;
  try{
   await this.outbox.recoverStaleClaimsByEventType(EVENT,now,60000);const rows=await this.outbox.claimDueByEventType(EVENT,5,now);
   for(const row of rows)try{
    const input=inputSchema.parse(row.payload);if(input.tenantId!==row.tenantId||input.policyId!==row.aggregateId)throw new Error('health_evaluation_scope_mismatch');
    const result=await policy.execute(input.tenantId,input.policyId,input.key);
    if(result.status!=='accepted'&&result.status!=='duplicate')throw new Error('health_evaluation_held');
    const updated=await this.outbox.markPublished(row,new Date());if(Number(updated.modifiedCount??0)!==1)throw new Error('health_evaluation_ack_unconfirmed');
   }catch{await this.outbox.markFailed(row,new Error('health_evaluation_unavailable'),new Date());}
   return rows.length>0;
  }finally{this.draining=false;}
 }
 onModuleInit(){if(process.env.I3_HEALTH_PATH_QUALIFIED==='true'&&this.policy)this.poller=startAdaptivePoller({activeIntervalMs:5000,maxIdleIntervalMs:15000},()=>this.tick());}
 onModuleDestroy(){this.poller?.stop();}
}
