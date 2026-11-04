import type {ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {Injectable,ServiceUnavailableException,ConflictException,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import type {Connection,Model} from 'mongoose';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {firstValueFrom,timeout} from 'rxjs';
import {ConfiguredActionReceiptSchema,ConfiguredActionAckSchema,ConfiguredActionReadSchema,ConfiguredActionReadResultSchema,CONFIGURED_ACTION_READ_COMMAND,ConfiguredActionEffectReadSchema,ConfiguredActionEffectReadResultSchema,CONFIGURED_ACTION_EFFECT_READ_COMMAND} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';

// Matches Analytics measurementPayloadHash: sorted object keys, ordered arrays, undefined represented as null.
function canonical(value:unknown):string{
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value)??'null';
}

export const configuredDetectionPolicyId=(tenantId:string,registryId:string,detectionId:string)=>
  `i4-configured-detection:${createHash('sha256').update(canonical([tenantId,registryId,detectionId])).digest('hex')}`;

/** Immutable Analytics owner receipt intake only; never claims policy completion or a SOURCE association. */
@Injectable()
export class ConfiguredActionIntake implements OnModuleDestroy{
  private client?:ClientProxy;private readonly records:Model<ResponsePolicyRecord>;
  constructor(@InjectConnection() private readonly connection:Connection){this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  async accept(raw:unknown){
    const receipt=ConfiguredActionReceiptSchema.parse(raw),{receiptHash,...body}=receipt;
    if(createHash('sha256').update(canonical(body)).digest('hex')!==receiptHash||Buffer.byteLength(JSON.stringify(receipt))>512*1024)
      throw new ConflictException('configured_action_receipt_hash_conflict');
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('configured_action_owner_unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
    const query=ConfiguredActionReadSchema.parse({tenantId:receipt.tenantId,registryId:receipt.registryId,actionId:receipt.actionId,receiptHash,internalToken:token});
    const owner=ConfiguredActionReadResultSchema.parse(await firstValueFrom(this.client.send({cmd:CONFIGURED_ACTION_READ_COMMAND},query).pipe(timeout(5000)))).data;
    if(canonical(owner)!==canonical(receipt))throw new ServiceUnavailableException('configured_action_owner_mismatch');
    // A summary does not claim materialization. Resolve each exact captured effect from its owner before making a candidate.
    const candidates:Array<{actionId:string;receiptHash:string;effectHash:string;decisionId:string;ruleId:string;detectionId:string;registryId:string;sourceEventId:string;legacyPayloadHash:string;operation:'open'|'observe'}>=[];
    for(let offset=0;offset<receipt.effects.length;offset+=8){
      const batch=await Promise.all(receipt.effects.slice(offset,offset+8).map(async summary=>{
        const request=ConfiguredActionEffectReadSchema.parse({...query,effectHash:summary.effectHash});
        const proof=ConfiguredActionEffectReadResultSchema.parse(await firstValueFrom(this.client!.send({cmd:CONFIGURED_ACTION_EFFECT_READ_COMMAND},request).pipe(timeout(5000)))).data;
        const effect=proof.effect;
        if(effect.tenantId!==receipt.tenantId||effect.registryId!==receipt.registryId||effect.ruleId!==summary.ruleId||effect.decisionId!==summary.decisionId||
          effect.effectHash!==summary.effectHash||effect.operation!==summary.operation)throw new ServiceUnavailableException('configured_action_effect_conflict');
        if(effect.operation==='close')return null;
        if(!effect.detectionId||!effect.legacyPayloadHash||!proof.sourceEventId||proof.sourceEventId!==receipt.frameEventId)
          throw new ServiceUnavailableException('configured_action_effect_unavailable');
        return {actionId:receipt.actionId,receiptHash,effectHash:effect.effectHash,decisionId:effect.decisionId,ruleId:effect.ruleId,
          detectionId:effect.detectionId,registryId:receipt.registryId,sourceEventId:proof.sourceEventId,legacyPayloadHash:effect.legacyPayloadHash,operation:effect.operation};
      }));
      for(const candidate of batch)if(candidate)candidates.push(candidate);
    }
    const policyId=`i4-configured-intake:${createHash('sha256').update(canonical([receipt.tenantId,receipt.registryId,receipt.actionId])).digest('hex')}`;
    for(let attempt=0;attempt<3;attempt++){
      const session=await this.connection.startSession();try{
        const result=await session.withTransaction(async()=>{
          await touchActiveAlertsTenant(this.connection,session,receipt.tenantId);
          const key={tenantId:receipt.tenantId,policyId,kind:'i4.configured-action-intake',key:'receipt'};
          const existing=await this.records.findOne(key).session(session).lean().exec();
          if(existing&&canonical(existing.data?.receipt)!==canonical(receipt))throw new ConflictException('configured_action_receipt_conflict');
          if(!existing)await this.records.create([{...key,data:{receipt,status:'awaiting_source_owner'}}],{session});
          for(const candidate of candidates){
            const reverse={tenantId:receipt.tenantId,policyId:configuredDetectionPolicyId(receipt.tenantId,receipt.registryId,candidate.detectionId),
              kind:'i4.configured-effect-pending',key:`${receipt.actionId}:${candidate.effectHash}`};
            const retained=await this.records.findOne(reverse).session(session).lean().exec();
            if(retained&&canonical(retained.data?.candidate)!==canonical(candidate))throw new ConflictException('configured_action_candidate_conflict');
            if(existing&&!retained)throw new ServiceUnavailableException('configured_action_candidate_unavailable');
            if(!retained)await this.records.create([{...reverse,data:{candidate,status:'awaiting_effect_and_source',nextAttemptAt:Date.now()+30000}}],{session});
          }
          return {status:existing?'duplicate' as const:'accepted' as const,completed:session.inTransaction()};
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if(!result?.completed)throw new ServiceUnavailableException('configured_action_commit_unconfirmed');
        return ConfiguredActionAckSchema.parse({data:{version:1,receiptId:receipt.actionId,payloadHash:receiptHash,status:result.status}});
      }catch(error){if((error as {code?:number}).code!==11000||attempt===2)throw error;}finally{await session.endSession();}
    }
    throw new ServiceUnavailableException('configured_action_commit_unconfirmed');
  }
  onModuleDestroy(){this.client?.close();}
}
