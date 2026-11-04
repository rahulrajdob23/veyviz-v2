import { Injectable, BadRequestException, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash } from 'node:crypto';
import { MeasurementConfigProjectionV2Schema, DRAWING_INTENT_GEOMETRY, MEASUREMENT_V2_LIMITS,
  type MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { MeasurementConfigProjectionEntity } from '../models/measurement-v2.model';
import {episodeCloseIntent,episodeOutboxRow} from './measurement-v2-episode';
import {recordRuleBoundary} from './measurement-v2-rule-boundaries';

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
export class MeasurementConfigProjectionService implements OnModuleInit {
  constructor(@InjectModel(MeasurementConfigProjectionEntity.name) private readonly model:Model<MeasurementConfigProjectionEntity>){}
  async onModuleInit(){await this.model.createIndexes();}
  async project(tenantId:string,input:unknown):Promise<MeasurementProjectionAck>{
    const p=validateMeasurementProjection(tenantId,input);
    const payloadHash=createHash('sha256').update(canonical(p)).digest('hex');
    const ack=(status:MeasurementProjectionAck['data']['status'],currentProjectionSeq?:number)=>({data:{status,registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,...(currentProjectionSeq===undefined?{}:{currentProjectionSeq})}});
    const session=await this.model.db.startSession();
    let accepted=false;
    try{
      await session.withTransaction(async()=>{
        accepted=false;
        const originalCloses=new Map<string,ReturnType<typeof episodeOutboxRow>>();
        const row=await this.model.findOneAndUpdate({tenantId,registryId:p.registryId,projectionSeq:{$lt:p.projectionSeq},calibrationVersion:{$lte:p.calibrationVersion}},
          {$set:{tenantId,registryId:p.registryId,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq,payloadHash,projection:p}},
          {upsert:true,new:true,session}).lean().exec();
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
    const current=await this.model.findOne({tenantId,registryId:p.registryId}).lean().exec();
    if(!current)throw new Error('Measurement projection disappeared during compare-and-set');
    if(current.projectionSeq===p.projectionSeq && current.payloadHash===payloadHash)return ack('duplicate',current.projectionSeq);
    return ack(current.projectionSeq>p.projectionSeq?'stale':'conflict',current.projectionSeq);
  }
  async read(tenantId:string,registryId:string){
    const row=await this.model.findOne({tenantId,registryId}).lean().exec();
    return row?validateMeasurementProjection(tenantId,row.projection):null;
  }
  async purgeTenant(tenantId:string){return (await this.model.deleteMany({tenantId}).exec()).deletedCount;}
}
