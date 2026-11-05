import {Injectable,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {Connection} from 'mongoose';
import {firstValueFrom,timeout} from 'rxjs';
import {readFileSync} from 'node:fs';
import {z} from 'zod';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {ruleEpisodeHash as hash} from '@veyviz/contracts/dist/rule-episode-v1';
import {PolicyCoverageMonitorSchema,PolicyCoverageMonitorsResultSchema} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {POLICY_COVERAGE_DELIVERY_MODEL} from '../models/policy-coverage-delivery.model';
import {POLICY_COVERAGE_JOURNAL_MODEL} from '../models/policy-coverage-observation.model';
import {StateSchema} from './policy-coverage-observer';
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const dataSchema=z.object({status:z.enum(['opening_pending','evidence_pending','watching','finished','held']),monitor:PolicyCoverageMonitorSchema,
 openingObservationId:z.string().uuid(),openingCutHash:digest,scopeHash:digest,sourceTs:z.number().int().nonnegative().safe(),transitionSequence:z.number().int().positive().safe().optional()}).strict();
const token=()=>{const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),value=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!value)throw new Error('coverage_delivery_token_missing');return value;};
type Delivery={tenantId:string;registryId:string;sourceId:string;episodeId:string;sequence:number;nextAttemptAt:Date;data:unknown};
/** Delivery is replayable from the owner journal and each remote write uses a deterministic identity. */
@Injectable()
export class PolicyCoverageDelivery implements OnModuleInit,OnModuleDestroy{
 private readonly alerts=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST','ALERTS_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT','ALERTS_PORT']});
 private poller?:AdaptivePoller;private draining=false;
 constructor(@InjectConnection() private readonly connection:Connection){}
 async tick(){
  if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')return false;
  if(this.draining)return false;this.draining=true;
  try{const deliveries=this.connection.model<Delivery>(POLICY_COVERAGE_DELIVERY_MODEL);
   const rows=await deliveries.find({'data.status':{$in:['opening_pending','evidence_pending','watching']},nextAttemptAt:{$lte:new Date(Date.now())}}).sort({nextAttemptAt:1,_id:1}).limit(32).lean().exec();
   for(const row of rows){try{await this.deliver(row);}catch{/* keep the durable row for retry */}
    finally{await deliveries.updateOne({_id:row._id,sequence:row.sequence,data:row.data},{$set:{nextAttemptAt:new Date(Date.now()+5000)}});}}
   return rows.length>0;
  }finally{this.draining=false;}
 }
 private async deliver(row:Delivery&{_id:unknown}){
  const parsed=dataSchema.safeParse(row.data);if(!parsed.success)return;const d=parsed.data,m=d.monitor;
  if(m.tenantId!==row.tenantId||m.registryId!==row.registryId||m.sourceId!==row.sourceId)return;
  const deliveries=this.connection.model<Delivery>(POLICY_COVERAGE_DELIVERY_MODEL),scope={_id:row._id,tenantId:row.tenantId,sequence:row.sequence,data:row.data};
  const eventId=`observed-coverage:${hash([row.tenantId,row.registryId,row.sourceId,row.episodeId])}`;
  const journal=this.connection.model<{tenantId:string;registryId:string;sequence:number;observationId:string;data:unknown}>(POLICY_COVERAGE_JOURNAL_MODEL);
  if(d.status==='opening_pending'){
   const current=PolicyCoverageMonitorsResultSchema.parse(await firstValueFrom(this.alerts.send({cmd:'alerts.response-policy.source-monitor.current.v1'},{tenantId:row.tenantId,internalToken:token()}).pipe(timeout(5000)))).data;
   if(!current.some(value=>hash(value)===hash(m)))return;
   const terminalRow=await journal.findOne({tenantId:row.tenantId,registryId:row.registryId,sequence:row.sequence}).readConcern('majority').lean().exec();
   const terminal=StateSchema.safeParse(terminalRow?.data);if(!terminalRow||!terminal.success||terminal.data.sequence!==terminalRow.sequence||terminal.data.observationId!==terminalRow.observationId||
     terminal.data.observation.state!=='not_ready'||terminal.data.episodeId!==row.episodeId||terminal.data.cutHash!==d.openingCutHash||hash({...terminal.data,cutHash:undefined})!==terminal.data.cutHash)return;
   const interval={tenantId:row.tenantId,registryId:row.registryId,episodeId:row.episodeId,openingObservationId:d.openingObservationId,openingCutHash:d.openingCutHash,
    terminalObservationId:terminal.data.observationId,terminalCutHash:terminal.data.cutHash,approvalEpoch:{sourceId:m.sourceId,sourceRevision:m.sourceRevision,monitorRevision:m.monitorRevision}};
   const reply:unknown=await firstValueFrom(this.alerts.send({cmd:'alerts.health.coverage.create.v1'},{monitor:m,interval,internalToken:token()}).pipe(timeout(5000)));
   if(!reply||typeof reply!=='object'||Reflect.get(reply,'id')!==eventId||Reflect.get(reply,'suppressed')===true)return;
   await deliveries.updateOne(scope,{$set:{sequence:terminal.data.sequence,'data.status':'evidence_pending'}});return;
  }
  const terminalRow=await journal.findOne({tenantId:row.tenantId,registryId:row.registryId,sequence:row.sequence}).readConcern('majority').lean().exec();
  const terminal=StateSchema.safeParse(terminalRow?.data);if(!terminalRow||!terminal.success||terminal.data.observationId!==terminalRow.observationId||terminal.data.sequence!==row.sequence||terminal.data.episodeId!==row.episodeId||hash({...terminal.data,cutHash:undefined})!==terminal.data.cutHash)return;
  const source={tenantId:row.tenantId,registryId:row.registryId,eventId},approvalEpoch={sourceId:m.sourceId,sourceRevision:m.sourceRevision,monitorRevision:m.monitorRevision};
  const interval={tenantId:row.tenantId,registryId:row.registryId,episodeId:row.episodeId,openingObservationId:d.openingObservationId,openingCutHash:d.openingCutHash,
   terminalObservationId:terminal.data.observationId,terminalCutHash:terminal.data.cutHash,approvalEpoch};
  if(d.status==='evidence_pending'){
   if(!terminal.data.firstBad||!terminal.data.confirmedThrough)return;
   if(terminal.data.confirmedThrough.lowerAt<terminal.data.firstBad.upperAt){await deliveries.updateOne(scope,{$set:{'data.status':'watching'}});return;}
   const reply:unknown=await firstValueFrom(this.alerts.send({cmd:'alerts.health.coverage.evidence.accept.v1'},{policyId:m.policyId,source,interval,internalToken:token()}).pipe(timeout(5000)));
   const ack=reply&&typeof reply==='object'?Reflect.get(reply,'data'):null;if(!ack||typeof ack!=='object'||!['applied','duplicate'].includes(String(Reflect.get(ack,'status'))))return;
   await deliveries.updateOne(scope,{$set:{'data.status':'watching'}});return;
  }
  const nextRow=await journal.findOne({tenantId:row.tenantId,registryId:row.registryId,sequence:(d.transitionSequence??row.sequence)+1}).readConcern('majority').lean().exec();
  const cursorRow=d.transitionSequence===undefined?terminalRow:await journal.findOne({tenantId:row.tenantId,registryId:row.registryId,sequence:d.transitionSequence}).readConcern('majority').lean().exec();
  const cursor=StateSchema.safeParse(cursorRow?.data),next=StateSchema.safeParse(nextRow?.data);
  if(!cursorRow||!cursor.success||cursor.data.sequence!==(d.transitionSequence??row.sequence)||cursor.data.observationId!==cursorRow.observationId||hash({...cursor.data,cutHash:undefined})!==cursor.data.cutHash||
    !nextRow||!next.success||next.data.sequence!==cursor.data.sequence+1||next.data.sequence!==nextRow.sequence||next.data.observationId!==nextRow.observationId||next.data.previousHash!==cursor.data.cutHash||hash({...next.data,cutHash:undefined})!==next.data.cutHash)return;
  if(next.data.observation.state==='not_ready'){
   if(d.transitionSequence!==undefined){await deliveries.updateOne(scope,{$set:{'data.status':'held'}});return;} // A different loss needs reconciliation, not extension of the original interval.
   if(next.data.episodeId!==row.episodeId||!next.data.approvalEpochs?.some(value=>hash(value)===hash(approvalEpoch)))return;
   await deliveries.updateOne(scope,{$set:{sequence:next.data.sequence,'data.status':'evidence_pending'}});return;
  }
  const reply:unknown=await firstValueFrom(this.alerts.send({cmd:'alerts.health.coverage.transition.accept.v1'},{policyId:m.policyId,source,transition:{...interval,transitionObservationId:next.data.observationId,transitionCutHash:next.data.cutHash},internalToken:token()}).pipe(timeout(5000)));
  const ack=reply&&typeof reply==='object'?Reflect.get(reply,'data'):null;if(!ack||typeof ack!=='object'||!['applied','duplicate'].includes(String(Reflect.get(ack,'status'))))return;
  await deliveries.updateOne(scope,{$set:next.data.observation.state==='ready'?{'data.status':'finished'}:{'data.status':'watching','data.transitionSequence':next.data.sequence}});
 }
 onModuleInit(){if(process.env.I3_HEALTH_PATH_QUALIFIED==='true')this.poller=startAdaptivePoller({activeIntervalMs:1000,maxIdleIntervalMs:10000},()=>this.tick());}
 onModuleDestroy(){this.poller?.stop();this.alerts.close();}
}
