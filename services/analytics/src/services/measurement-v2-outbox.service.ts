import { ConfiguredActionAckSchema, CONFIGURED_ACTION_COMMAND } from '@veyviz/contracts/dist/measurement-configured-action-v1';
import { CONFIGURED_ACTION_PROTOCOL, verifyConfiguredAction } from './measurement-v2-configured-action';
import {Injectable,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {Connection} from 'mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {readMeasurementV2Flags,isMeasurementV2EnabledForTenant} from '@veyviz/shared/dist/domain/measurement-v2-flags';
import {measurementPayloadHash} from './measurement-v2-episode';
import {z} from 'zod';
import {RULE_MILESTONE_COMMAND,RuleMilestoneV1Schema,RuleMilestoneReceiptV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {CONFIGURED_EVALUATION_PROTOCOL} from './measurement-v2-rule-checkpoint';

const receiptSchema=z.object({data:z.object({status:z.enum(['accepted','duplicate']),tenantId:z.string().min(1),ruleId:z.string().min(1),episodeId:z.string().min(1),operation:z.enum(['open','observe','close']),incidentId:z.string().min(1),sourceEventId:z.string().optional()}).strict()}).strict();
type DeliveryResult='delivered'|'blocked'|'retry'|'quarantined';
@Injectable()
export class MeasurementV2OutboxService implements OnModuleInit,OnModuleDestroy {
  private stopped=false;
  private worker?:Promise<void>;
  private manual=false;
  private readonly deliveries=new Set<Promise<DeliveryResult>>();
  private nextTenant=0;
  private readonly maxDeliveries = [1, 2].find(
    (size) => String(size) === process.env.ANALYTICS_MEASUREMENT_OUTBOX_CONCURRENCY,
  ) ?? 4;
  private client?:ClientProxy;
  constructor(@InjectConnection() private readonly connection:Connection){}
  onModuleInit(){this.worker??=this.run();}
  async onModuleDestroy(){this.stopped=true;await this.worker;await Promise.allSettled([...this.deliveries]);this.client?.close();}
  health(){return {running:!!this.worker&&!this.stopped,inFlight:this.deliveries.size};}
  private pause(){return new Promise<void>(resolve=>setTimeout(resolve,1000));}
  /** One tracked scheduler, independent deliveries, bounded claim quanta; no Mongo session is shared. */
  private async run(){
    while(!this.stopped){
      try{
        let claims=0;
        while(!this.stopped&&this.deliveries.size<this.maxDeliveries&&claims<32){
          const row=await this.claimFair(Date.now());
          if(!row)break;
          claims++;
          const delivery=this.deliver(row,undefined,Date.now()).catch(()=>'retry' as const);
          this.deliveries.add(delivery);void delivery.finally(()=>this.deliveries.delete(delivery));
        }
        await Promise.race([...this.deliveries,this.pause()]);
      }catch{await this.pause();}
    }
  }
  private async send(command:string,payload:Record<string,unknown>){
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=file?readFileSync(file,'utf8').trim():process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if(!internalToken)throw new Error('Internal service token is unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],defaultPort:7001,tlsServername:'alerts-service'});
    return firstValueFrom(this.client.send({cmd:command},{...payload,internalToken}).pipe(timeout(5000)));
  }
  /** Optional sender is a local integration seam; runtime always uses authenticated Alerts TCP. */
  async drainOnce(sender?:(command:string,payload:Record<string,unknown>)=>Promise<unknown>,now=Date.now()){
    if(this.worker||this.manual)return false;
    this.manual=true;
    try{
      for(let attempt=0;attempt<32;attempt++){
        const row=await this.claimFair(now);if(!row)return false;
        const result=await this.deliver(row,sender,now);
        if(result!=='blocked')return result==='delivered';
      }
      return false;
    }
    finally{this.manual=false;}
  }
  private async claimFair(now:number){
    const flags=readMeasurementV2Flags(process.env);if(flags.ruleEngineMode!=='active'||!flags.ingestEnabled||!flags.tenantAllowlist.length)return null;
    const tenants=[...new Set(flags.tenantAllowlist)].sort(),model=this.connection.model<Record<string,any>>('AnalyticsBusinessOutbox');
    for(let checked=0;checked<Math.min(32,tenants.length);checked++){
      const tenantId=tenants[this.nextTenant++%tenants.length],claimToken=randomUUID();
      const pending = { tenantId, status: 'pending', nextAttemptAt: { $lte: now } };
      const expired = { tenantId, status: 'sending', claimExpiresAt: { $lte: now } };
      const urgent = { $in: ['alerts.rule-episode.open', 'alerts.rule-episode.close'] };
      const byAttempt = { nextAttemptAt: 1, _id: 1 } as const;
      const byExpiry = { claimExpiresAt: 1, _id: 1 } as const;
      const update = { $set: { status: 'sending', claimToken, claimExpiresAt: now + 30_000 }, $inc: { attempts: 1 } };
      const selections = [
        { filter: { ...expired, command: urgent }, sort: byExpiry, hint: 'analytics_outbox_tenant_expired_urgent' },
        { filter: { ...pending, command: urgent }, sort: byAttempt, hint: 'analytics_outbox_tenant_due_critical' },
        { filter: expired, sort: byExpiry, hint: 'analytics_outbox_tenant_expired_lease' },
        { filter: pending, sort: { priority: 1, ...byAttempt } as const, hint: 'analytics_outbox_tenant_pending_priority' },
      ];
      for (const { filter, sort, hint } of selections) {
        const row = await model.findOneAndUpdate(filter, update, { sort, hint, new: true }).lean();
        if (row) return row;
      }
    }
    return null;
  }
  private async deliver(row:Record<string,any>,sender:((command:string,payload:Record<string,unknown>)=>Promise<unknown>)|undefined,now:number):Promise<DeliveryResult>{
    const flags=readMeasurementV2Flags(process.env),model=this.connection.model<Record<string,any>>('AnalyticsBusinessOutbox');
    const claimed={_id:row._id,claimToken:row.claimToken,status:'sending'};
    const quarantine=async(reason:string):Promise<DeliveryResult>=>{await model.updateOne(claimed,{$set:{status:'quarantined',quarantinedAt:new Date(now),quarantineReason:reason,lastError:reason},$unset:{claimToken:1,claimExpiresAt:1}});return 'quarantined';};
    try{
      if(!isMeasurementV2EnabledForTenant(flags,row.tenantId))throw new Error('Capability disabled');
      if(row.protocol===CONFIGURED_ACTION_PROTOCOL){
        let receipt:ReturnType<typeof verifyConfiguredAction>;
        try { receipt=verifyConfiguredAction(row.payload?.body); } catch { return quarantine('configured_action_receipt_invalid'); }
        if(row.command!==CONFIGURED_ACTION_COMMAND || row.payload?.tenantId!==row.tenantId || receipt.tenantId!==row.tenantId ||
          receipt.registryId!==row.registryId || receipt.actionId!==row.idempotencyKey || measurementPayloadHash(row.payload)!==row.payloadHash)
          return quarantine('configured_action_scope_invalid');
        const response=ConfiguredActionAckSchema.parse(await (sender??this.send.bind(this))(row.command,row.payload)).data;
        if(response.receiptId!==receipt.actionId || response.payloadHash!==receipt.receiptHash)throw new Error('Configured action receipt identity unconfirmed');
        const saved=await model.updateOne(claimed,{$set:{status:'delivered',acknowledgedAt:new Date(now),ownerReceipt:response},$unset:{claimToken:1,claimExpiresAt:1,lastError:1}});
        return saved.matchedCount===1?'delivered':'retry';
      }
      if(!row.registryId||!row.ruleId||!row.episodeId||!Number.isSafeInteger(row.operationSequence)||row.operationSequence<1||
        row.payload?.tenantId!==row.tenantId||row.payload?.ruleId!==row.ruleId||row.payload?.episodeId!==row.episodeId||
        (row.payload.registryId!==undefined&&row.payload.registryId!==row.registryId))return quarantine('intent_scope_invalid');
      if(measurementPayloadHash(row.payload)!==row.payloadHash)return quarantine('intent_digest_conflict');
      const sibling=row.protocol===CONFIGURED_EVALUATION_PROTOCOL;
      if((row.protocol!==undefined&&!sibling)||(!sibling&&!['alerts.rule-episode.open','alerts.rule-episode.observe','alerts.rule-episode.close'].includes(row.command)))return quarantine('intent_protocol_invalid');
      const milestone=sibling?RuleMilestoneV1Schema.safeParse(row.payload):undefined;
      if(sibling&&(!milestone?.success||row.command!==RULE_MILESTONE_COMMAND||milestone.data.registryId!==row.registryId||
        milestone.data.operationSequence!==row.operationSequence))return quarantine('milestone_invalid');
      const scope={tenantId:row.tenantId,registryId:row.registryId,ruleId:row.ruleId};
      const protocol=sibling?{protocol:CONFIGURED_EVALUATION_PROTOCOL,'payload.streamGeneration':row.payload.streamGeneration}:{protocol:{$exists:false}};
      const earlier=await model.exists({...scope,...protocol,episodeId:row.episodeId,operationSequence:{$lt:row.operationSequence},status:{$ne:'delivered'}});
      const predecessor=row.predecessorEpisodeId&&await model.exists({...scope,protocol:sibling?CONFIGURED_EVALUATION_PROTOCOL:{$exists:false},episodeId:row.predecessorEpisodeId,status:{$ne:'delivered'}});
      const opening=sibling&&await model.exists({...scope,episodeId:row.episodeId,command:'alerts.rule-episode.open',status:{$ne:'delivered'}});
      if(earlier||predecessor||opening){await model.updateOne(claimed,{$set:{status:'pending',nextAttemptAt:now+1000},$unset:{claimToken:1,claimExpiresAt:1}});return 'blocked';}
      const operation=row.command.split('.').at(-1);
      const response=await (sender??this.send.bind(this))(row.command,row.payload);
      const ack=sibling?RuleMilestoneReceiptV1Schema.parse(response).data:receiptSchema.parse(response).data;
      if(sibling){
        const received=RuleMilestoneReceiptV1Schema.parse(response).data;
        if(received.tenantId!==row.tenantId||received.registryId!==row.registryId||received.ruleId!==row.ruleId||received.episodeId!==row.episodeId||
          received.streamGeneration!==row.payload.streamGeneration||received.operationSequence!==row.operationSequence||
          received.milestoneId!==row.payload.milestoneId||received.payloadHash!==row.payload.payloadHash||
          received.receivedThrough<row.operationSequence||received.appliedThrough>received.receivedThrough)throw new Error('Milestone receipt identity unconfirmed');
      }else{
        const legacy=receiptSchema.parse(response).data;
        if(legacy.tenantId!==row.tenantId||legacy.ruleId!==row.ruleId||legacy.episodeId!==row.episodeId||legacy.operation!==operation||
          ((operation==='open'||operation==='observe'||row.payload.sourceEventId!==undefined)&&legacy.sourceEventId!==row.payload.sourceEventId))throw new Error('Owner receipt identity mismatch');
      }
      const saved=await model.updateOne(claimed,{$set:{status:'delivered',acknowledgedAt:new Date(now),ownerReceipt:ack},$unset:{claimToken:1,claimExpiresAt:1,lastError:1}});
      return saved.matchedCount===1?'delivered':'retry';
    }catch{
      // Store no transport exception text: it can contain credentials or confidential payloads.
      await model.updateOne(claimed,{$set:{status:'pending',nextAttemptAt:now+Math.min(60_000,1000*2**Math.min(row.attempts,6)),lastError:'delivery_or_receipt_unconfirmed'},$unset:{claimToken:1,claimExpiresAt:1}});
      return 'retry';
    }
  }
}
