import {Injectable,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {InjectModel} from '@nestjs/mongoose';
import type {Model} from 'mongoose';
import {z} from 'zod';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {ref} from '@veyviz/contracts/dist/response-policy-v1';
import {RESPONSE_POLICY_CHANGED_EVENT} from '@veyviz/contracts/dist/response-policy-result-v1';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {AlertsOutboxStore} from '../workflow/alerts-outbox.store';
import {AppService} from '../app.service';
const notice=z.object({incidentId:ref,revision:z.number().int().positive().safe(),ts:z.number().int().nonnegative().safe(),
  registryIds:z.array(ref).min(1).max(64).refine(value=>new Set(value).size===value.length)}).strict();
/** Existing durable owner outbox is visible only after its evaluator transaction commits. */
@Injectable()
export class ResponsePolicyChangeDispatcher implements OnModuleInit,OnModuleDestroy{
  private poller?:AdaptivePoller;private draining=false;
  constructor(private readonly outbox:AlertsOutboxStore,private readonly app:AppService,
    @InjectModel(AlertTriageGenerationEntity.name) private readonly generations:Model<AlertTriageGenerationEntity>){}
  onModuleInit(){this.poller=startAdaptivePoller({activeIntervalMs:5000,maxIdleIntervalMs:15000},async()=>{
    try{return(await this.dispatchDue()).claimedCount>0;}catch{return false;}});}
  onModuleDestroy(){this.poller?.stop();}
  async dispatchDue(now=new Date()){
    if(this.draining)return{claimedCount:0,publishedCount:0,failedCount:0};this.draining=true;let publishedCount=0,failedCount=0;
    try{
      await this.outbox.recoverStaleClaimsByEventType(RESPONSE_POLICY_CHANGED_EVENT,now,60000);
      const rows=await this.outbox.claimDueByEventType(RESPONSE_POLICY_CHANGED_EVENT,10,now);
      for(const row of rows)try{
        const payload=notice.parse(row.payload);ref.parse(row.tenantId);if(payload.incidentId!==row.aggregateId)throw new Error('response_change_scope_mismatch');
        const generation=await this.generations.findOne({tenantId:row.tenantId}).lean().exec();
        if(!generation||generation.generation<payload.revision)throw new Error('response_change_generation_unavailable');
        if(!generation.purgedAt)await this.app.publishIncidentResponseChanged({tenantId:row.tenantId,...payload});
        const ack=await this.outbox.markPublished(row,new Date());if(Number(ack.modifiedCount??0)!==1)throw new Error('response_change_ack_unconfirmed');publishedCount++;
      }catch{failedCount++;await this.outbox.markFailed(row,new Error('response_change_publish_unconfirmed'),new Date());}
      return{claimedCount:rows.length,publishedCount,failedCount};
    }finally{this.draining=false;}
  }
}
