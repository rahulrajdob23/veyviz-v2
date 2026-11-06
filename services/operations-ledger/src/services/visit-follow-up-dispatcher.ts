import {Injectable,Logger,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {InjectModel} from '@nestjs/mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import type {ClientSession,Model} from 'mongoose';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {OperationsLedgerOutboxEventEntity} from '../models/operations-ledger-outbox-event.model';
import {OperationsAlertTriageTenantFenceEntity} from '../models/operations-alert-triage-tenant-fence.model';
const receipt=z.object({accepted:z.literal(true),tenantId:z.string().min(1),factId:z.string().min(1),eventId:z.string().min(1)}).strict();
/** Sends only retained bound visit misses; retries use the same owner fact identity. */
@Injectable()
export class VisitFollowUpDispatcher implements OnModuleInit,OnModuleDestroy{
  private client?:ClientProxy;private poller?:AdaptivePoller;private draining=false;
  private readonly logger=new Logger(VisitFollowUpDispatcher.name);
  constructor(@InjectModel(OperationsLedgerOutboxEventEntity.name) private readonly outbox:Model<OperationsLedgerOutboxEventEntity>){}
  onModuleInit(){
    if(process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED!=='true'||process.env.ALERTS_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')return;
    this.client=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],tlsEnabledEnvKeys:['ALERTS_SERVICE_TLS_ENABLED'],defaultHost:'alerts-service',defaultPort:7001});
    this.poller=startAdaptivePoller({activeIntervalMs:5000,maxIdleIntervalMs:15000},async()=>{try{return await this.dispatchOne();}catch{this.logger.warn('Visit follow-up remains pending');return false;}});
  }
  async onModuleDestroy(){this.poller?.stop();await this.client?.close();}
  async dispatchOne(now=new Date()){
    if(this.draining||!this.client||process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED!=='true')return false;
    this.draining=true;let row:OperationsLedgerOutboxEventEntity&{_id:unknown}|null=null;
    try{
      row=await this.outbox.findOneAndUpdate({direction:'outbound',eventType:'operations.visit.arrival-deadline-missed.v1','envelope.binding':{$exists:true},
        $or:[{status:'pending',availableAt:{$lte:now}},{status:'processing',processingStartedAt:{$lte:new Date(now.getTime()-60000)}}]},
        {$set:{status:'processing',processingStartedAt:now},$inc:{attempts:1}},{new:true,sort:{availableAt:1,id:1}}).lean().exec();
      if(!row)return false;
      const selected=row;
      if(selected.sourceService!=='operations-ledger'||!selected.tenantId||!selected.idempotencyKey)throw new Error('visit_follow_up_owner_row_invalid');
      const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),internalToken=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!internalToken)throw new Error('visit_follow_up_token_unavailable');
      await this.withFence(selected.tenantId,async session=>{
        const found=await this.outbox.findOne({_id:selected._id,tenantId:selected.tenantId,idempotencyKey:selected.idempotencyKey,status:'processing',processingStartedAt:now}).session(session).lean().exec();
        if(!found)throw new Error('visit_follow_up_claim_lost');
      });
      const raw=await firstValueFrom(this.client.send({cmd:'alerts.visit-follow-up.create.v1'},{tenantId:selected.tenantId,factId:selected.idempotencyKey,internalToken}).pipe(timeout(5000)));
      const ack=receipt.parse(raw);if(ack.tenantId!==selected.tenantId||ack.factId!==selected.idempotencyKey)throw new Error('visit_follow_up_receipt_invalid');
      await this.withFence(selected.tenantId,async session=>{
        const saved=await this.outbox.updateOne({_id:selected._id,tenantId:selected.tenantId,status:'processing',processingStartedAt:now},{$set:{status:'processed',processedAt:new Date()},$unset:{processingStartedAt:1}},{session});
        if(saved.modifiedCount!==1)throw new Error('visit_follow_up_claim_lost');
      });return true;
    }catch{
      if(row)await this.outbox.updateOne({_id:row._id,status:'processing',processingStartedAt:now},{$set:{status:'pending',availableAt:new Date(now.getTime()+60000),lastErrorCode:'VISIT_FOLLOW_UP_PENDING'},$unset:{processingStartedAt:1}});
      return false;
    }finally{this.draining=false;}
  }
  private async withFence<T>(tenantId:string,fn:(session:ClientSession)=>Promise<T>){
    const connection=this.outbox.db,fences=connection.model<OperationsAlertTriageTenantFenceEntity>(OperationsAlertTriageTenantFenceEntity.name),session=await connection.startSession();
    try{const result=await session.withTransaction(async()=>{const state=await fences.findOneAndUpdate({_id:tenantId},{$inc:{version:1}},{upsert:true,new:true,setDefaultsOnInsert:false,session}).lean().exec();
      if(!state||state.purgedAt)throw new Error('visit_follow_up_tenant_unavailable');return {value:await fn(session)};},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result)throw new Error('visit_follow_up_transaction_unavailable');return result.value;
    }finally{await session.endSession();}
  }
}
