import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import type {Connection,Model,ClientSession} from 'mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {CaptureClockReceiptSchema,CAPTURE_CLOCK_COMMANDS} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {MeasurementPlanWorkInstallV2Schema} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {RESPONSE_POLICY_MODEL,policyCatalogFenceScope,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {AlertsWorkCurrentProjection,workHeadKey} from '../notification-decisions/alerts-work-current-projection';
import {CountIntakeProofSchema,EffectPageSchema,countScope,ownerHash,verifiedMilestone,type CountAuthority,type CountEffectOwner,type CountIntakeProof,type CountTransaction} from './measurement-rule-counts.contract';
import type {RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
const unavailable=()=>new ServiceUnavailableException('count_owner_proof_unavailable');
const data=(raw:unknown)=>z.object({data:z.object({}).passthrough()}).passthrough().parse(raw).data;
const quality=(row:Record<string,unknown>)=>row.resetRequired!==true&&z.object({status:z.literal('complete')}).safeParse(row.quality).success;
type Work=Awaited<ReturnType<AlertsWorkCurrentProjection['prepare']>>;
type Lease={proof:CountIntakeProof;works:Work[];checks:Array<(session:ClientSession)=>Promise<boolean>>;active:boolean};
/** Owner-issued readback and local scoped-work fences. The historical readback is not a current lease. */
export class MeasurementRuleCountsAnalyticsOwner implements CountAuthority,CountEffectOwner,OnModuleDestroy{
  private client?:ClientProxy;private readonly rows:Model<ResponsePolicyRecord>;private readonly issued=new Map<string,Lease>();
  constructor(connection:Connection,private readonly work:AlertsWorkCurrentProjection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  onModuleDestroy(){this.client?.close();this.client=undefined;this.issued.clear();}
  private async read(cmd:string,body:object){
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!token)throw unavailable();
    this.client??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
    return firstValueFrom(this.client.send({cmd},{...body,internalToken:token}).pipe(timeout(5000)));
  }
  async verify(raw:RuleMilestoneV1,_context:unknown){
    const milestone=verifiedMilestone(raw),scope=countScope(milestone),cut={...scope,throughDecision:milestone.checkpoint.decisionThrough};
    const anchor=data(await this.read('analytics.rule-readback.checkpoint.v1',cut));
    if(!quality(anchor)||anchor.throughDecision!==cut.throughDecision||anchor.throughOperation!==milestone.operationSequence||
      typeof anchor.snapshotToken!=='string'||ownerHash(anchor.checkpoint)!==ownerHash(milestone.checkpoint))throw unavailable();
    const page=data(await this.read('analytics.rule-readback.milestones.v1',{...cut,snapshotToken:anchor.snapshotToken,after:milestone.operationSequence-1,limit:1}));
    if(!quality(page)||page.snapshotToken!==anchor.snapshotToken||page.throughOperation!==milestone.operationSequence||page.next!==null||
      !Array.isArray(page.items)||page.items.length!==1||ownerHash(verifiedMilestone(page.items[0]))!==ownerHash(milestone))throw unavailable();
    const original=data(await this.read('analytics.rule-readback.sources.v1',{...cut,checkpointId:milestone.checkpoint.checkpointId}));
    if(!quality(original)||original.checkpointId!==milestone.checkpoint.checkpointId||original.payloadHash!==milestone.checkpoint.payloadHash||
      !Array.isArray(original.sources)||original.sources.length!==milestone.checkpoint.sources.length)throw unavailable();
    const now=Date.now(),workFences=new Map<string,unknown>();let validUntil=now+5000;
    for(const source of milestone.checkpoint.sources){
      if(!original.sources.some(value=>ownerHash(z.object({reference:z.unknown()}).parse(value).reference)===ownerHash(source)))throw unavailable();
      const clock=CaptureClockReceiptSchema.parse(data(await this.read(CAPTURE_CLOCK_COMMANDS.read,{tenantId:scope.tenantId,registryId:scope.registryId,
        publisherId:source.publisherId,eventId:source.eventId,framePayloadHash:source.payloadHash})));
      if(clock.tenantId!==scope.tenantId||clock.registryId!==scope.registryId||clock.publisherId!==source.publisherId||clock.eventId!==source.eventId||
        clock.framePayloadHash!==source.payloadHash||clock.capturedAt!==Date.parse(source.occurredAt)||clock.projectionSeq!==milestone.checkpoint.geometry.projectionSeq||
        clock.calibrationVersion!==milestone.checkpoint.geometry.calibrationVersion||clock.upperAt>now)throw unavailable();
      const catalog=policyCatalogFenceScope(scope.tenantId),row=await this.rows.findOne({tenantId:scope.tenantId,policyId:catalog.policyId,kind:'i4.work-head',
        key:workHeadKey(scope.registryId,source.measurementBindingId)}).readConcern('majority').lean().exec();
      const install=MeasurementPlanWorkInstallV2Schema.parse(row?.data),fence=install.fence;
      if(install.authorityEventId!==source.workAuthorityEventId||fence.tenantId!==scope.tenantId||fence.registryId!==scope.registryId||
        fence.assignmentId!==source.assignmentId||fence.workGeneration!==source.workGeneration||fence.publisherId!==source.publisherId||
        fence.sourceInstanceId!==source.sourceInstanceId||fence.state!=='active'||!fence.measurementBindingIds.includes(source.measurementBindingId))throw unavailable();
      validUntil=Math.min(validUntil,Date.parse(fence.expiresAt));workFences.set(ownerHash(fence),fence);
    }
    if(!workFences.size||validUntil<=Date.now())throw unavailable();
    const works:Work[]=[];for(const fence of workFences.values())works.push(await this.work.prepare(fence));
    for(const [key,lease] of this.issued)if(lease.proof.validUntil<=Date.now()&&!lease.active)this.issued.delete(key);
    if(this.issued.size>=1024)throw unavailable();
    const proof=CountIntakeProofSchema.parse({version:1,...scope,milestoneId:milestone.milestoneId,payloadHash:milestone.payloadHash,
      authorityRef:`count-native:${randomUUID()}`,validUntil});
    this.issued.set(proof.authorityRef,{proof,works,checks:[],active:false});return proof;
  }
  async verifyMaterialization(milestone:RuleMilestoneV1){return this.verify(milestone,undefined);}
  async withCurrent<T>(proof:CountIntakeProof,work:()=>Promise<T>):Promise<T>{
    const lease=this.issued.get(proof.authorityRef);if(!lease||lease.active||ownerHash(lease.proof)!==ownerHash(proof)||proof.validUntil<=Date.now())throw unavailable();
    lease.active=true;const nest=async(index:number):Promise<T>=>index===lease.works.length?work():this.work.withPreparedWork(lease.works[index],proof,async check=>{
      lease.checks.push(check);try{return await nest(index+1);}finally{lease.checks.pop();}});
    try{return await nest(0);}finally{lease.active=false;this.issued.delete(proof.authorityRef);}
  }
  async assertInSession(tx:CountTransaction,proof:CountIntakeProof){
    const lease=this.issued.get(proof.authorityRef);if(!lease?.active||!tx.session?.inTransaction()||ownerHash(lease.proof)!==ownerHash(proof)||
      lease.checks.length!==lease.works.length||proof.validUntil<=Date.now())return false;
    for(const check of lease.checks)if(!await check(tx.session))return false;return true;
  }
  async page(request:Parameters<CountEffectOwner['page']>[0]){
    const page=EffectPageSchema.parse(data(await this.read('analytics.rule-readback.effects.v1',request)));
    for(const item of page.items){
      const cut=item.checkpoint,scope={...countScope({...cut,episodeId:cut.episodeId??''}),throughDecision:cut.decisionThrough};
      const original=data(await this.read('analytics.rule-readback.sources.v1',{...scope,checkpointId:cut.checkpointId}));
      if(!quality(original)||original.checkpointId!==cut.checkpointId||original.payloadHash!==cut.payloadHash||
        !Array.isArray(original.sources)||original.sources.length!==cut.sources.length)throw unavailable();
      for(const source of cut.sources){
        if(!original.sources.some(value=>ownerHash(z.object({reference:z.unknown()}).parse(value).reference)===ownerHash(source)))throw unavailable();
        const clock=CaptureClockReceiptSchema.parse(data(await this.read(CAPTURE_CLOCK_COMMANDS.read,{tenantId:scope.tenantId,registryId:scope.registryId,
          publisherId:source.publisherId,eventId:source.eventId,framePayloadHash:source.payloadHash})));
        if(clock.tenantId!==scope.tenantId||clock.registryId!==scope.registryId||clock.publisherId!==source.publisherId||clock.eventId!==source.eventId||
          clock.framePayloadHash!==source.payloadHash||clock.capturedAt!==Date.parse(source.occurredAt)||clock.projectionSeq!==cut.geometry.projectionSeq||
          clock.calibrationVersion!==cut.geometry.calibrationVersion||clock.upperAt>Date.now())throw unavailable();
      }
    }
    return page;
  }
}
