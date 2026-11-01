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

const receiptSchema=z.object({data:z.object({status:z.enum(['accepted','duplicate']),tenantId:z.string().min(1),ruleId:z.string().min(1),episodeId:z.string().min(1),operation:z.enum(['open','observe','close']),incidentId:z.string().min(1),sourceEventId:z.string().optional()}).strict()}).strict();
@Injectable()
export class MeasurementV2OutboxService implements OnModuleInit,OnModuleDestroy {
  private timer?:ReturnType<typeof setInterval>;
  private client?:ClientProxy;
  constructor(@InjectConnection() private readonly connection:Connection){}
  onModuleInit(){this.timer=setInterval(()=>{void this.drainOnce().catch(()=>{/* durable pending state retries */});},1000);this.timer.unref();}
  onModuleDestroy(){if(this.timer)clearInterval(this.timer);this.client?.close();}
  private async send(command:string,payload:Record<string,unknown>){
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=file?readFileSync(file,'utf8').trim():process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if(!internalToken)throw new Error('Internal service token is unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],defaultPort:7001,tlsServername:'alerts-service'});
    return firstValueFrom(this.client.send({cmd:command},{...payload,internalToken}).pipe(timeout(5000)));
  }
  /** Optional sender is a local integration seam; runtime always uses authenticated Alerts TCP. */
  async drainOnce(sender?:(command:string,payload:Record<string,unknown>)=>Promise<unknown>,now=Date.now()){
    const flags=readMeasurementV2Flags(process.env);if(flags.ruleEngineMode!=='active'||!flags.ingestEnabled)return false;
    const model=this.connection.model<Record<string,any>>('AnalyticsBusinessOutbox'),claimToken=randomUUID();
    const row=await model.findOneAndUpdate({tenantId:{$in:flags.tenantAllowlist},$or:[{status:'pending',nextAttemptAt:{$lte:now}},{status:'sending',claimExpiresAt:{$lte:now}}]},{$set:{status:'sending',claimToken,claimExpiresAt:now+30_000},$inc:{attempts:1}},{sort:{nextAttemptAt:1,_id:1},new:true}).lean();
    if(!row)return false;
    const claimed={_id:row._id,claimToken,status:'sending'};
    try{
      if(!isMeasurementV2EnabledForTenant(flags,row.tenantId))throw new Error('Capability disabled');
      const scope={tenantId:row.tenantId,registryId:row.registryId,ruleId:row.ruleId};
      const earlier=await model.exists({...scope,episodeId:row.episodeId,operationSequence:{$lt:row.operationSequence},status:{$ne:'delivered'}});
      const predecessor=row.predecessorEpisodeId&&await model.exists({...scope,episodeId:row.predecessorEpisodeId,status:{$ne:'delivered'}});
      if(earlier||predecessor){await model.updateOne(claimed,{$set:{status:'pending',nextAttemptAt:now+1000},$unset:{claimToken:1,claimExpiresAt:1}});return false;}
      if(measurementPayloadHash(row.payload)!==row.payloadHash)throw new Error('Persisted intent digest mismatch');
      const operation=row.command.split('.').at(-1);
      const response=receiptSchema.parse(await (sender??this.send.bind(this))(row.command,row.payload));
      const ack=response.data;
      if(ack.tenantId!==row.tenantId||ack.ruleId!==row.ruleId||ack.episodeId!==row.episodeId||ack.operation!==operation||((operation==='open'||operation==='observe'||row.payload.sourceEventId!==undefined)&&ack.sourceEventId!==row.payload.sourceEventId))throw new Error('Owner receipt identity mismatch');
      await model.updateOne(claimed,{$set:{status:'delivered',acknowledgedAt:new Date(now),ownerReceipt:ack},$unset:{claimToken:1,claimExpiresAt:1,lastError:1}});
      return true;
    }catch{
      // Store no transport exception text: it can contain credentials or confidential payloads.
      await model.updateOne(claimed,{$set:{status:'pending',nextAttemptAt:now+Math.min(60_000,1000*2**Math.min(row.attempts,6)),lastError:'delivery_or_receipt_unconfirmed'},$unset:{claimToken:1,claimExpiresAt:1}});
      return false;
    }
  }
}
