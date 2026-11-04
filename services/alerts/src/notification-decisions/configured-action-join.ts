import type {ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import type {Connection,Model} from 'mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {ConfiguredActionEffectReadSchema,ConfiguredActionEffectReadResultSchema,CONFIGURED_ACTION_EFFECT_READ_COMMAND,ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {ruleEpisodeEventId} from '@veyviz/contracts/dist/rule-episode-v1';
import {AlertEntity} from '../models/alert.model';
import {AlertIncidentEntity} from '../models/alert-incident.model';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {sourceCausalActionId,sourceControlPolicyId,SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';

const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/);
const candidateSchema=z.object({actionId:ref,receiptHash:hash,effectHash:hash,decisionId:ref,ruleId:ref,detectionId:ref,registryId:ref,
  sourceEventId:ref,legacyPayloadHash:hash,operation:z.enum(['open','observe'])}).strict();
const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';

/** Joins only a re-read native effect to a separately materialized current Alerts SOURCE record. */
export class ConfiguredActionJoin implements OnModuleDestroy{
  private client?:ClientProxy;private readonly records:Model<ResponsePolicyRecord>;private readonly alerts:Model<AlertEntity>;private readonly incidents:Model<AlertIncidentEntity>;
  constructor(private readonly connection:Connection,private readonly source:MongoNotificationSourceOwner){
    this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.alerts=connection.model<AlertEntity>(AlertEntity.name);this.incidents=connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);
  }
  async reconcile(tenantId:string,policyId:string,key:string){
    const row=await this.records.findOne({tenantId,policyId,kind:'i4.configured-effect-pending',key}).lean().exec();
    if(!row)return 'held' as const;
    const candidate=candidateSchema.safeParse(row.data?.candidate);if(!candidate.success)return 'held' as const;
    const c=candidate.data;if(!['joined','awaiting_effect_and_source'].includes(row.data?.status))return 'held' as const;
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)return 'held' as const;
    this.client??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
    const request=ConfiguredActionEffectReadSchema.parse({tenantId,registryId:c.registryId,actionId:c.actionId,receiptHash:c.receiptHash,effectHash:c.effectHash,internalToken:token});
    const proof=ConfiguredActionEffectReadResultSchema.parse(await firstValueFrom(this.client.send({cmd:CONFIGURED_ACTION_EFFECT_READ_COMMAND},request).pipe(timeout(5000)))).data;
    const effect=proof.effect;
    if(effect.tenantId!==tenantId||effect.registryId!==c.registryId||effect.ruleId!==c.ruleId||effect.decisionId!==c.decisionId||
      effect.effectHash!==c.effectHash||effect.operation!==c.operation||effect.detectionId!==c.detectionId||effect.legacyPayloadHash!==c.legacyPayloadHash||proof.sourceEventId!==c.sourceEventId||
      ruleEpisodeEventId(effect,c.operation,c.sourceEventId)!==c.detectionId)return 'held' as const;
    const causalActionId=sourceCausalActionId(tenantId,c.registryId,c.detectionId),completion=await this.source.currentSourceCompletion(tenantId,causalActionId);
    if(!completion)return 'held' as const;
    const reference=completion.references.find(value=>value.kind==='source_actionable'&&value.registryId===c.registryId);
    if(!reference||reference.kind!=='source_actionable')return 'held' as const;
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,tenantId);
        const current=await this.records.findOne({_id:row._id,tenantId,policyId,kind:'i4.configured-effect-pending',key}).session(session).lean().exec();
        if(!current||canonical(current.data?.candidate)!==canonical(c))return 'held' as const;
        if(!['joined','awaiting_effect_and_source'].includes(current.data.status))return 'held' as const;
        const actionPolicy=`i4-configured-intake:${createHash('sha256').update(canonical([tenantId,c.registryId,c.actionId])).digest('hex')}`;
        const action=await this.records.findOne({tenantId,policyId:actionPolicy,kind:'i4.configured-action-intake',key:'receipt'}).session(session).lean().exec();
        const receipt=ConfiguredActionReceiptSchema.safeParse(action?.data?.receipt);
        if(!receipt.success||receipt.data.receiptHash!==c.receiptHash||receipt.data.actionId!==c.actionId||
          !receipt.data.effects.some(item=>item.effectHash===c.effectHash&&item.decisionId===c.decisionId&&item.ruleId===c.ruleId&&item.operation===c.operation))return 'held' as const;
        const {receiptHash:_hash,...receiptBody}=receipt.data;
        if(createHash('sha256').update(canonical(receiptBody)).digest('hex')!==c.receiptHash)return 'held' as const;
        const sourceRow=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_COMPLETION_KIND,key:causalActionId}).session(session).lean().exec();
        const retained=SourceProducerCompletionSchema.safeParse(sourceRow?.data);
        if(!retained.success||ruleEpisodeHash(retained.data)!==ruleEpisodeHash(completion))return 'held' as const;
        const fact=await this.source.readCurrentInSession(session,reference);if(!fact||fact.eventId!==c.detectionId)return 'held' as const;
        const incident=await this.incidents.findOne({tenantId,id:fact.incidentId,cameraId:c.registryId,ruleId:effect.ruleId,episodeId:effect.episodeId,
          lifecycle:'rule_episode'}).session(session).lean().exec();
        if(!incident)return 'held' as const;
        const alert=await this.alerts.findOne({tenantId,id:c.detectionId,cameraId:c.registryId,incidentId:fact.incidentId,
          incidentJournalRevision:fact.sourceRevision,ruleEpisodeOperation:c.operation,ruleEpisodePayloadHash:c.legacyPayloadHash,
          ruleEpisodeSourceEventId:c.sourceEventId,'payload.aiRule.ruleId':effect.ruleId,'payload.aiRule.episodeId':effect.episodeId}).session(session).lean().exec();
        if(!alert||(alert.payload&&typeof alert.payload==='object'&&!Array.isArray(alert.payload)&&Object.prototype.hasOwnProperty.call(alert.payload,'measurementRuleCounts')))return 'held' as const;
        const fenced=await this.alerts.updateOne({_id:alert._id,tenantId,id:c.detectionId,incidentJournalRevision:fact.sourceRevision,
          ruleEpisodePayloadHash:c.legacyPayloadHash,ruleEpisodeSourceEventId:c.sourceEventId},{$inc:{notificationSelectionUseFence:1}},{session}).exec();
        if(fenced.matchedCount!==1)return 'held' as const;
        const joined={version:1,actionId:c.actionId,receiptHash:c.receiptHash,effectHash:c.effectHash,detectionId:c.detectionId,
          sourceCausalActionId:causalActionId,sourceCompletionHash:ruleEpisodeHash(completion)};
        if(current.data.status==='joined'&&canonical(current.data.join)!==canonical(joined))return 'held' as const;
        const dueKey={tenantId,policyId,kind:'i4.configured-policy-pending',key};
        const due=await this.records.findOne(dueKey).session(session).lean().exec();
        if(due&&canonical(due.data?.join)!==canonical(joined))throw new ServiceUnavailableException('configured_policy_due_conflict');
        if(!due)await this.records.create([{...dueKey,data:{join:joined,status:'pending',nextIndex:0,sawUnknown:false,nextAttemptAt:Date.now()+30000}}],{session});
        if(current.data.status==='joined')return 'joined' as const;
        const changed=await this.records.updateOne({_id:row._id,'data.status':'awaiting_effect_and_source','data.candidate':current.data.candidate},
          {$set:{'data.status':'joined','data.join':joined},$unset:{'data.nextAttemptAt':1}},{session}).exec();
        if(changed.matchedCount!==1)throw new ServiceUnavailableException('configured_action_join_conflict');return 'joined' as const;
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result??'held';
    }finally{await session.endSession();}
  }
  onModuleDestroy(){this.client?.close();}
}
