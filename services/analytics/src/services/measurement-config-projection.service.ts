import { Injectable, BadRequestException, ForbiddenException, ServiceUnavailableException, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash } from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {RuntimeConfigIntentSchema,RuntimeConfigReadRequestSchema,RuntimeConfigReadResponseSchema,RuntimeConfigInstallSchema,RuntimeConfigAckSchema,RUNTIME_CONFIG_COMMANDS,type RuntimeConfigIntent} from '@veyviz/contracts/dist/runtime-config-projection-intent-v1';
import { MeasurementConfigProjectionV2Schema, DRAWING_INTENT_GEOMETRY, MEASUREMENT_V2_LIMITS,
  isCountOnlyCrossingSet, type MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { MeasurementConfigProjectionEntity,MeasurementConfigHandoffReceiptEntity } from '../models/measurement-v2.model';
import {episodeCloseIntent,episodeOutboxRow} from './measurement-v2-episode';
import {recordRuleBoundary} from './measurement-v2-rule-boundaries';
import {touchMeasurementTenant,markMeasurementTenantPurged} from './measurement-tenant-fence';

export function validateMeasurementProjection(tenantId:string,input:unknown):MeasurementConfigProjectionV2 {
  const p=MeasurementConfigProjectionV2Schema.parse(input);
  const invalid=()=>{throw new BadRequestException('Measurement projection has inconsistent owner identity');};
  if(p.tenantId!==tenantId || !Number.isSafeInteger(p.projectionSeq) || !Number.isSafeInteger(p.calibrationVersion))invalid();
  const scoped=(row:{tenantId:string;registryId:string;cameraId:string;calibrationVersion:number})=>
    row.tenantId===p.tenantId && row.registryId===p.registryId && row.cameraId===p.cameraId && row.calibrationVersion===p.calibrationVersion;
  const geometries=new Map(p.geometries.map(g=>[g.geometryRevisionId,g]));
  const bindings=new Map(p.bindings.map(b=>[b.measurementBindingId,b]));
  const rules=new Set(p.rules.map(r=>r.ruleId));
  if(geometries.size!==p.geometries.length || bindings.size!==p.bindings.length || rules.size!==p.rules.length)invalid();
  if(JSON.stringify(Object.keys(p.geometryRevisionIdByMeasurementBindingId).sort())!==JSON.stringify([...bindings.keys()].sort()) ||
    JSON.stringify(Object.keys(p.geometryRevisionIdByRuleId).sort())!==JSON.stringify([...rules].sort()))invalid();
  for(const g of p.geometries)if(!scoped(g)||g.siteId!==p.siteId)invalid();
  for(const b of p.bindings){
    const g=geometries.get(p.geometryRevisionIdByMeasurementBindingId[b.measurementBindingId]);
    if(!scoped(b)||b.siteId!==p.siteId||!g||g.geometryId!==b.geometryId||g.geometryType!==DRAWING_INTENT_GEOMETRY[b.intent])invalid();
  }
  for(const r of p.rules){
    try{new Intl.DateTimeFormat('en-US',{timeZone:r.schedule.timezone}).format(0);}catch{invalid();}
    const g=geometries.get(p.geometryRevisionIdByRuleId[r.ruleId]);
    if(!scoped(r)||!r.active||(r.enabled && r.reviewStatus!=='approved')||!g||g.geometryId!==r.geometryId||new Set(r.measurementBindingIds).size!==r.measurementBindingIds.length)invalid();
    for(const id of r.measurementBindingIds){
      const b=bindings.get(id);
      if(!b||b.geometryId!==r.geometryId||p.geometryRevisionIdByMeasurementBindingId[id]!==g!.geometryRevisionId)invalid();
    }
  }
  return p;
}
export function canonical(value:unknown):string {
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  if(value && typeof value==='object')return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical((value as Record<string,unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value)??'null';
}
export type MeasurementProjectionAck={data:{status:'accepted'|'duplicate'|'stale'|'conflict';registryId:string;calibrationVersion:number;projectionSeq:number;currentProjectionSeq?:number}};

@Injectable()
export class MeasurementConfigProjectionService implements OnModuleInit,OnModuleDestroy {
  private alertsClient?:ClientProxy;
  constructor(@InjectModel(MeasurementConfigProjectionEntity.name) private readonly model:Model<MeasurementConfigProjectionEntity>){}
  async onModuleInit(){await this.model.createIndexes();}
  private receipts(){const model=this.model.db.models[MeasurementConfigHandoffReceiptEntity.name];
    if(!model)throw new ServiceUnavailableException('Measurement handoff receipt owner unavailable');return model as Model<MeasurementConfigHandoffReceiptEntity>;}
  private intentFor(p:MeasurementConfigProjectionV2,payloadHash:string){return RuntimeConfigIntentSchema.parse({version:1,tenantId:p.tenantId,registryId:p.registryId,projectionSeq:p.projectionSeq,calibrationVersion:p.calibrationVersion,payloadHash,
    state:p.rules.some(rule=>rule.active&&rule.enabled&&rule.reviewStatus==='approved'&&!!rule.evaluationPolicy)?'enabled':'disabled'});}
  async project(tenantId:string,input:unknown,countOnlyBoundaryIds?:readonly string[]):Promise<MeasurementProjectionAck>{
    const p=validateMeasurementProjection(tenantId,input);
    if (countOnlyBoundaryIds && !isCountOnlyCrossingSet(p,countOnlyBoundaryIds))
      throw new ForbiddenException('Projection exceeds the commissioned count-only crossing scope');
    const payloadHash=createHash('sha256').update(canonical(p)).digest('hex');
    const hasConfigured=(projection:MeasurementConfigProjectionV2|undefined)=>!!projection?.rules.some(rule=>!!rule.evaluationPolicy);
    const session=await this.model.db.startSession();let current:MeasurementConfigProjectionEntity|null=null,requires=false;
    try{
      const result=await session.withTransaction(async()=>{await touchMeasurementTenant(this.model.db,session,tenantId);
        const row=await this.model.findOne({tenantId,registryId:p.registryId}).session(session).lean().exec();
        const requires=row?.handoffRequired===true||hasConfigured(row?.projection)||hasConfigured(p);
        const receipt=requires?await this.receipts().findOne({tenantId,registryId:p.registryId,projectionSeq:p.projectionSeq}).session(session).lean().exec():null;
        return {row,receipt,requires,completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('Measurement projection owner read unconfirmed');current=result.row;requires=result.requires;
      if(result.receipt){
        const expected=this.intentFor(p,payloadHash),ack=RuntimeConfigAckSchema.safeParse({data:result.receipt.finalAck});
        if(!ack.success||result.receipt.calibrationVersion!==p.calibrationVersion||result.receipt.payloadHash!==payloadHash||
          ack.data.data.phase!=='final'||canonical(ack.data.data.intent)!==canonical(expected))
          return {data:{status:'conflict',registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq}};
        return {data:{status:'duplicate',registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,...(current?.projectionSeq===undefined?{}:{currentProjectionSeq:current.projectionSeq})}};
      }
    }finally{await session.endSession();}
    if(!requires)return this.projectLegacy(tenantId,p);
    await this.assertReceiptIndex();
    return this.projectOrdered(tenantId,p,payloadHash);
  }
  private async projectLegacy(tenantId:string,input:unknown,orderedIntent?:RuntimeConfigIntent):Promise<MeasurementProjectionAck>{
    const p=validateMeasurementProjection(tenantId,input);
    const payloadHash=createHash('sha256').update(canonical(p)).digest('hex');
    const ack=(status:MeasurementProjectionAck['data']['status'],currentProjectionSeq?:number)=>({data:{status,registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,...(currentProjectionSeq===undefined?{}:{currentProjectionSeq})}});
    const session=await this.model.db.startSession();
    let accepted=false,reroute=false;
    try{
      await session.withTransaction(async()=>{
        await touchMeasurementTenant(this.model.db,session,tenantId);
        accepted=false;reroute=false;
        if(!orderedIntent){
          const current=await this.model.findOne({tenantId,registryId:p.registryId}).session(session).lean().exec();
          if(current?.handoffRequired===true||current?.projection?.rules.some(rule=>!!rule.evaluationPolicy)||p.rules.some(rule=>!!rule.evaluationPolicy)){reroute=true;return;}
        }
        const originalCloses=new Map<string,ReturnType<typeof episodeOutboxRow>>();
        const filter=orderedIntent?{tenantId,registryId:p.registryId,'configHandoff.phase':'staged','configHandoff.intent':orderedIntent}:
          {tenantId,registryId:p.registryId,projectionSeq:{$lt:p.projectionSeq},calibrationVersion:{$lte:p.calibrationVersion},handoffRequired:{$ne:true},
            'configHandoff.phase':{$nin:['staged','committed']}};
        const row=await this.model.findOneAndUpdate(filter,
          {$set:{tenantId,registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,payloadHash,projection:p,
            ...(orderedIntent?{activeAvailable:true,'configHandoff.phase':'committed','configHandoff.holdReceipt':{intent:orderedIntent,phase:'hold'}}:{})}},
          {upsert:!orderedIntent,new:true,session}).lean().exec();
        if(!row)return;
        // Registered runtime collections share this transaction with configuration publication.
        const episodes=this.model.db.models.RuleEpisode as Model<Record<string,any>>|undefined,outbox=this.model.db.models.AnalyticsBusinessOutbox as Model<Record<string,any>>|undefined;
        if(episodes&&outbox){
          const active=await episodes.find({tenantId,registryId:p.registryId,active:true}).session(session).lean();
          for(const episode of active){
            const rule=p.rules.find(r=>r.ruleId===episode.ruleId);
            const configuredCompatible=!episode.ruleSnapshot?.evaluationPolicy||(rule?.active&&rule.evaluationPolicy&&
              episode.openIntent?.geometryRevisionId===p.geometryRevisionIdByRuleId[episode.ruleId]);
            if(configuredCompatible&&rule?.enabled&&rule.reviewStatus==='approved'&&rule.ruleRevisionId===episode.ruleRevisionId&&rule.ruleHash===episode.ruleHash&&episode.openIntent?.calibrationVersion===p.calibrationVersion)continue;
            const closedAt=Date.parse(p.projectedAt);
            const payload=episodeCloseIntent(episode,closedAt,'configuration_changed');
            const closed=await episodes.findOneAndUpdate({_id:episode._id,active:true},{$set:{active:false,phase:'closed',closedAt,closeReason:'configuration_changed',cooldownUntil:closedAt+(episode.ruleSnapshot?.episodePolicy.cooldownSeconds??0)*1000},$inc:{outboxSequence:1},$unset:{clearSince:1}},{session,new:true}).lean();
            if(!closed)throw new Error('Active configuration episode changed during transaction');
            const intent=episodeOutboxRow('close',payload,p.registryId,closed.outboxSequence,closed.predecessorEpisodeId);
            await outbox.create([intent],{session});originalCloses.set(episode.episodeId,intent);
          }
        }
        const checkpoints=this.model.db.models.MeasurementRuleCheckpoint as Model<Record<string,any>>|undefined;
        if(checkpoints){
          const heads=await checkpoints.find({tenantId,registryId:p.registryId,active:true}).limit(MEASUREMENT_V2_LIMITS.maxProjectionSetSize+1).session(session).lean();
          if(heads.length>MEASUREMENT_V2_LIMITS.maxProjectionSetSize)throw new Error('Configured rule checkpoint scope exceeds the projection bound');
          for(const head of heads){
            const rule=p.rules.find(rule=>rule.ruleId===head.ruleId);
            if(rule?.enabled&&rule.active&&rule.evaluationPolicy&&rule.reviewStatus==='approved'&&rule.ruleRevisionId===head.ruleRevisionId&&
              rule.ruleHash===head.ruleHash&&head.checkpoint?.geometry?.calibrationVersion===p.calibrationVersion&&
              head.checkpoint?.geometry?.revisionId===p.geometryRevisionIdByRuleId[rule.ruleId])continue;
            const originalClose=originalCloses.get(head.checkpoint?.episodeId);
            if(head.checkpoint?.episodeState==='active'&&!originalClose)throw new Error('Original configuration close intent unavailable');
            await recordRuleBoundary(this.model.db,session,head,{occurredAt:p.projectedAt,committedAt:new Date().toISOString(),
              reason:'configuration_withdrawal',active:false,boundary:'configuration_withdrawal',
              ...(originalClose?{close:{closedAt:p.projectedAt,reason:'configuration_changed' as const},originalIntents:[originalClose]}:{})});
          }
        }
        accepted=true;
      });
      if(accepted)return ack('accepted');
    }catch(error){if((error as {code?:number}).code!==11000)throw error;}
    finally{await session.endSession();}
    if(reroute)return this.project(tenantId,p);
    const readSession=await this.model.db.startSession();
    try{
      const current=await readSession.withTransaction(async()=>{await touchMeasurementTenant(this.model.db,readSession,tenantId);
        return this.model.findOne({tenantId,registryId:p.registryId}).session(readSession).lean().exec();
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!current)throw new Error('Measurement projection disappeared during compare-and-set');
      if(!orderedIntent&&(current.handoffRequired===true||current.projection?.rules.some(rule=>!!rule.evaluationPolicy)))return this.project(tenantId,p);
      if(current.projectionSeq===p.projectionSeq && current.payloadHash===payloadHash)return ack('duplicate',current.projectionSeq);
      return ack(current.projectionSeq>p.projectionSeq?'stale':'conflict',current.projectionSeq);
    }finally{await readSession.endSession();}
  }
  private async assertReceiptIndex(){
    const indexes=await this.receipts().collection.indexes();
    if(!indexes.some(index=>index.name==='measurement_config_handoff_receipt_identity'&&index.unique===true&&
      canonical(index.key)===canonical({tenantId:1,registryId:1,projectionSeq:1})))
      throw new ServiceUnavailableException('Measurement handoff receipt index unavailable');
  }
  private async ownerPhase(tenantId:string,registryId:string){
    const session=await this.model.db.startSession();try{
      const result=await session.withTransaction(async()=>{await touchMeasurementTenant(this.model.db,session,tenantId);
        const row=await this.model.findOne({tenantId,registryId}).session(session).lean().exec();return {row,completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('Measurement projection owner read unconfirmed');return result.row;
    }finally{await session.endSession();}
  }
  async readHandoff(raw:unknown){
    const request=RuntimeConfigReadRequestSchema.parse(raw),row=await this.ownerPhase(request.tenantId,request.registryId);
    const saved=z.object({intent:RuntimeConfigIntentSchema,phase:z.enum(['staged','committed','complete']),projection:MeasurementConfigProjectionV2Schema,
      holdReceipt:RuntimeConfigInstallSchema.optional(),finalReceipt:RuntimeConfigInstallSchema.optional()}).strict().safeParse(row?.configHandoff);
    if(!saved.success||saved.data.phase==='complete'||saved.data.intent.tenantId!==request.tenantId||saved.data.intent.registryId!==request.registryId||
      saved.data.intent.projectionSeq!==request.projectionSeq||saved.data.intent.payloadHash!==request.payloadHash||
      saved.data.projection.tenantId!==request.tenantId||saved.data.projection.registryId!==request.registryId||
      saved.data.projection.projectionSeq!==request.projectionSeq||saved.data.projection.calibrationVersion!==saved.data.intent.calibrationVersion||
      createHash('sha256').update(canonical(saved.data.projection)).digest('hex')!==request.payloadHash)return RuntimeConfigReadResponseSchema.parse({data:null});
    const state=saved.data.projection.rules.some(rule=>rule.active&&rule.enabled&&rule.reviewStatus==='approved'&&!!rule.evaluationPolicy)?'enabled':'disabled';
    if(saved.data.intent.state!==state||saved.data.phase==='committed'&&(!row||row.activeAvailable===false||row.projectionSeq!==request.projectionSeq||
      row.payloadHash!==request.payloadHash||canonical(saved.data.holdReceipt)!==canonical({intent:saved.data.intent,phase:'hold'})||
      createHash('sha256').update(canonical(row.projection)).digest('hex')!==request.payloadHash))
      return RuntimeConfigReadResponseSchema.parse({data:null});
    return RuntimeConfigReadResponseSchema.parse({data:{intent:saved.data.intent,phase:saved.data.phase}});
  }
  private async sendAlerts(intent:RuntimeConfigIntent,phase:'hold'|'final'){
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();const token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('Alerts config owner unavailable');
    this.alertsClient??=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST','ALERTS_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT','ALERTS_PORT'],defaultHost:'alerts-service',defaultPort:7001});
    const ack=RuntimeConfigAckSchema.parse(await firstValueFrom(this.alertsClient.send({cmd:RUNTIME_CONFIG_COMMANDS.install},
      {intent,phase,internalToken:token}).pipe(timeout(5000)))).data;
    if(canonical(ack)!==canonical({intent,phase}))throw new ServiceUnavailableException('Alerts config receipt mismatch');
  }
  private async projectOrdered(tenantId:string,p:MeasurementConfigProjectionV2,payloadHash:string):Promise<MeasurementProjectionAck>{
    const intent=this.intentFor(p,payloadHash);
    const session=await this.model.db.startSession();try{
      const staged=await session.withTransaction(async()=>{await touchMeasurementTenant(this.model.db,session,tenantId);
        const row=await this.model.findOne({tenantId,registryId:p.registryId}).session(session).lean().exec();
        const handoff=row?.configHandoff as {intent?:unknown;phase?:unknown}|undefined;
        if(row&&row.activeAvailable!==false&&p.calibrationVersion<row.calibrationVersion)throw new ServiceUnavailableException('Configuration calibration is stale');
        if(row?.handoffRequired&&handoff?.phase!=='complete'){
          if(canonical(handoff?.intent)!==canonical(intent))throw new ServiceUnavailableException('Another configuration handoff is pending');
          return {completed:session.inTransaction()};
        }
        if(row&&row.activeAvailable!==false&&row.projectionSeq>=p.projectionSeq){
          const exact=row.projectionSeq===p.projectionSeq&&row.payloadHash===payloadHash;
          if(exact&&row.handoffRequired===true)return {completed:session.inTransaction()};
          // An older install may already have this configured projection but no barrier; enroll it now.
          if(!exact)throw new ServiceUnavailableException('Configuration sequence is stale or conflicting');
        }
        const update={$set:{handoffRequired:true,configHandoff:{intent,projection:p,phase:'staged'},
          ...(!row?{tenantId,registryId:p.registryId,projectionSeq:p.projectionSeq,calibrationVersion:p.calibrationVersion,payloadHash,projection:p,activeAvailable:false}:{})}};
        await this.model.updateOne({tenantId,registryId:p.registryId,...(row?{_id:row._id,projectionSeq:row.projectionSeq}: {})},update,{upsert:!row,session}).exec();
        return {completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!staged?.completed)throw new ServiceUnavailableException('Configuration handoff stage unconfirmed');
    }finally{await session.endSession();}
    let row=await this.ownerPhase(tenantId,p.registryId),handoff=row?.configHandoff as {intent?:unknown;phase?:unknown}|undefined;
    if(handoff?.phase==='complete'&&canonical(handoff.intent)===canonical(intent))return {data:{status:'duplicate',registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,currentProjectionSeq:p.projectionSeq}};
    if(!handoff||canonical(handoff.intent)!==canonical(intent))throw new ServiceUnavailableException('Configuration handoff changed');
    if(handoff.phase==='staged'){
      await this.sendAlerts(intent,'hold');
      await this.projectLegacy(tenantId,p,intent);
      row=await this.ownerPhase(tenantId,p.registryId);handoff=row?.configHandoff as typeof handoff;
    }
    if(handoff?.phase!=='committed'||canonical(handoff.intent)!==canonical(intent)||row?.payloadHash!==payloadHash||row.activeAvailable===false)
      throw new ServiceUnavailableException('Configuration commit not confirmed');
    await this.sendAlerts(intent,'final');
    const finish=await this.model.db.startSession();try{
      const result=await finish.withTransaction(async()=>{await touchMeasurementTenant(this.model.db,finish,tenantId);
        const changed=await this.model.updateOne({tenantId,registryId:p.registryId,projectionSeq:p.projectionSeq,payloadHash,
          'configHandoff.phase':'committed','configHandoff.intent':intent},{$set:{'configHandoff.phase':'complete','configHandoff.finalReceipt':{intent,phase:'final'}}},{session:finish}).exec();
        if(changed.matchedCount!==1){const saved=await this.model.findOne({tenantId,registryId:p.registryId}).session(finish).lean().exec();
          if(saved?.configHandoff?.phase!=='complete'||canonical(saved.configHandoff?.intent)!==canonical(intent))throw new ServiceUnavailableException('Configuration final receipt conflict');}
        const receiptKey={tenantId,registryId:p.registryId,projectionSeq:p.projectionSeq};
        const prior=await this.receipts().findOne(receiptKey).session(finish).lean().exec();
        const finalAck={intent,phase:'final'};
        if(prior){if(prior.payloadHash!==payloadHash||prior.calibrationVersion!==p.calibrationVersion||canonical(prior.finalAck)!==canonical(finalAck))
          throw new ServiceUnavailableException('Configuration final receipt conflict');}
        else await this.receipts().create([{...receiptKey,calibrationVersion:p.calibrationVersion,payloadHash,finalAck}],{session:finish});
        return {completed:finish.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('Configuration final receipt unconfirmed');
    }finally{await finish.endSession();}
    return {data:{status:'accepted',registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq}};
  }
  onModuleDestroy(){this.alertsClient?.close();}

  async read(tenantId:string,registryId:string){
    const session=await this.model.db.startSession();try{
      const result=await session.withTransaction(async()=>{await touchMeasurementTenant(this.model.db,session,tenantId);
        const row=await this.model.findOne({tenantId,registryId}).session(session).lean().exec();
        return {value:row&&row.activeAvailable!==false?validateMeasurementProjection(tenantId,row.projection):null,completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new Error('Measurement projection read unconfirmed');return result.value;
    }finally{await session.endSession();}
  }
  async purgeTenantDetailed(tenantId:string){
    await markMeasurementTenantPurged(this.model.db,tenantId);
    const [projections,receipts]=await Promise.all([this.model.deleteMany({tenantId}).exec(),this.receipts().deleteMany({tenantId}).exec()]);
    return {projections:projections.deletedCount,receipts:receipts.deletedCount};
  }
  async purgeTenant(tenantId:string){return (await this.purgeTenantDetailed(tenantId)).projections;}
}
