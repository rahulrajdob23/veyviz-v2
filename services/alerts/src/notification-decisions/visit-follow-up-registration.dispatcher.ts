import {Injectable,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {z} from 'zod';
import {AlertsOutboxStore} from '../workflow/alerts-outbox.store';
import {VisitHistoricalOwner} from './visit-historical.owner';
const EVENT='alerts.visit.follow-up.register.v1',ref=z.string().min(1).max(200);
const inputSchema=z.object({tenantId:ref,policyId:ref,factId:ref}).strict();
@Injectable()
export class VisitFollowUpRegistrationDispatcher implements OnModuleInit,OnModuleDestroy{
 private poller?:AdaptivePoller;private draining=false;
 constructor(private readonly outbox:AlertsOutboxStore,private readonly owner:Pick<VisitHistoricalOwner,'register'>|undefined){}
 async tick(now=new Date()){
  if(process.env.I3_VISIT_PATH_QUALIFIED!=='true'||!this.owner||this.draining)return false;this.draining=true;
  try{await this.outbox.recoverStaleClaimsByEventType(EVENT,now,60000);const rows=await this.outbox.claimDueByEventType(EVENT,5,now);
   for(const row of rows)try{
    const input=inputSchema.parse(row.payload);if(input.tenantId!==row.tenantId||input.policyId!==row.aggregateId)throw new Error('visit_registration_scope_mismatch');
    const result=await this.owner.register(input);if(!result||!['registered','duplicate'].includes(result.status))throw new Error('visit_registration_held');
    const updated=await this.outbox.markPublished(row,new Date());if(Number(updated.modifiedCount??0)!==1)throw new Error('visit_registration_ack_unconfirmed');
   }catch{await this.outbox.markFailed(row,new Error('visit_registration_unavailable'),new Date());}
   return rows.length>0;
  }finally{this.draining=false;}
 }
 onModuleInit(){if(process.env.I3_VISIT_PATH_QUALIFIED==='true'&&this.owner)this.poller=startAdaptivePoller({activeIntervalMs:5000,maxIdleIntervalMs:15000},()=>this.tick());}
 onModuleDestroy(){this.poller?.stop();}
}
