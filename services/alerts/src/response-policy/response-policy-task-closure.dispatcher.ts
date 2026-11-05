import {Injectable,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {z} from 'zod';
import {AlertsOutboxStore} from '../workflow/alerts-outbox.store';
import type {ResponsePolicyTaskClosureOwner} from './response-policy-task-closure.owner';
const EVENT='alerts.response-policy.ledger-verify.v1';
const input=z.object({tenantId:z.string().min(1).max(200),factId:z.string().min(1).max(200),bodyHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
/** Holds pending verified occurrences when the real closure owner is not mounted. */
@Injectable()
export class ResponsePolicyTaskClosureDispatcher implements OnModuleInit,OnModuleDestroy{
 private poller?:AdaptivePoller;private draining=false;
 constructor(private readonly outbox:AlertsOutboxStore,private readonly owner:ResponsePolicyTaskClosureOwner|undefined){}
 async tick(now=new Date()){
  const owner=this.owner;if(!owner||this.draining)return false;this.draining=true;
  try{await this.outbox.recoverStaleClaimsByEventType(EVENT,now,60000);const rows=await this.outbox.claimDueByEventType(EVENT,5,now);
   for(const row of rows)try{const value=input.parse(row.payload);if(value.tenantId!==row.tenantId)throw new Error('task_closure_scope_mismatch');
    await owner.resume(value.tenantId,value.factId,value.bodyHash);const done=await this.outbox.markPublished(row,new Date());
    if(Number(done.modifiedCount??0)!==1)throw new Error('task_closure_ack_unconfirmed');
   }catch(error){if(error instanceof Error&&error.message==='response_policy_task_assignment_pending')await this.outbox.deferClaim(row,new Date());
    else await this.outbox.markFailed(row,new Error('task_closure_unavailable'),new Date());}return rows.length>0;
  }finally{this.draining=false;}
 }
 onModuleInit(){if(this.owner)this.poller=startAdaptivePoller({activeIntervalMs:5000,maxIdleIntervalMs:30000},()=>this.tick());}
 onModuleDestroy(){this.poller?.stop();}
}
