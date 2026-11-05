import {ConflictException,Inject,Injectable,Optional,ServiceUnavailableException} from '@nestjs/common';
import {InjectModel} from '@nestjs/mongoose';
import {createHash} from 'node:crypto';
import type {Model} from 'mongoose';
import {measurementWorkCanonical} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementPlanControlAckSchema,MeasurementPlanControlAcceptedReceiptSchema,MeasurementPlanControlReceiptReadResponseSchema,MeasurementPlanControlCurrentResponseSchema,MeasurementPlanControlInstallSchema,
  MeasurementPlanIntentReadResponseSchema,MeasurementPlanIntentReadSchema,type MeasurementPlanControlInstall} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {TenantEntity} from '../models/tenant.model';
import {TenantOperationEntity} from '../models/tenant-operation.model';
import {MeasurementAIPlanService} from './measurement-ai-plan.service';

export const MEASUREMENT_PLAN_CONTROL_PORT=Symbol('MEASUREMENT_PLAN_CONTROL_PORT');
export interface MeasurementPlanControlPort {
  accept(install:MeasurementPlanControlInstall):Promise<unknown>;
  receipt(install:MeasurementPlanControlInstall):Promise<unknown>;
  current(request:{tenantId:string}):Promise<unknown>;
}
type TenantRow=Pick<TenantEntity,'id'|'slug'|'lifecycleState'|'planId'|'planRevision'|'entitlementRevision'|'measurementPlanControl'|'measurementAIHold'>;
type OperationRow=Pick<TenantOperationEntity,'operationId'|'tenantId'|'actorId'|'operationType'|'measurementPlanIntents'|'measurementPlanReceipts'|'measurementExpectedHold'>;
type Current={desired:MeasurementPlanControlInstall;acceptedReceipt?:unknown;completedAck?:unknown};
type Hold={state:'held';withdrawOperationId:string}|{state:'release_pending';withdrawOperationId:string;releaseOperationId:string};
const canonical=measurementWorkCanonical;
const hash=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const unavailable=()=>new ServiceUnavailableException('Current measurement plan control is unavailable');

/** Durable current owner intent; this service does not grant a camera or manufacture plan eligibility. */
@Injectable()
export class MeasurementPlanIntentService {
 constructor(@InjectModel(TenantEntity.name) private readonly tenants:Model<TenantEntity>,
   @InjectModel(TenantOperationEntity.name) private readonly operations:Model<TenantOperationEntity>,
   private readonly plans:MeasurementAIPlanService,
   @Optional() @Inject(MEASUREMENT_PLAN_CONTROL_PORT) private readonly port?:MeasurementPlanControlPort){}

 private current(raw:unknown):Current|undefined {
  if(raw===undefined||raw===null)return undefined;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw unavailable();
  const row=raw as Record<string,unknown>,keys=Object.keys(row);
  if(keys.some(k=>k!=='desired'&&k!=='acceptedReceipt'&&k!=='completedAck'))throw unavailable();
  const desired=MeasurementPlanControlInstallSchema.safeParse(row.desired);
  if(!desired.success)throw unavailable();
  const {payloadHash,...payload}=desired.data;if(hash(payload)!==payloadHash)throw unavailable();
  if(row.acceptedReceipt!==undefined){
   const receipt=MeasurementPlanControlAcceptedReceiptSchema.safeParse(row.acceptedReceipt);
   if(!receipt.success||canonical(receipt.data.install)!==canonical(desired.data))throw unavailable();
  }
  if(row.completedAck!==undefined){
   const ack=MeasurementPlanControlAckSchema.safeParse(row.completedAck);
   const {expectedGeneration:_expected,...expected}=desired.data;
   if(!ack.success||canonical(ack.data.data)!==canonical(expected))throw unavailable();
  }
  return {desired:desired.data,...(row.acceptedReceipt!==undefined?{acceptedReceipt:row.acceptedReceipt}:{}),...(row.completedAck!==undefined?{completedAck:row.completedAck}:{})};
 }
 private markerRequired():boolean {
  const marker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
  if(marker===undefined||marker==='false')return false;
  if(marker==='true')return true;
  throw unavailable();
 }
 private hold(raw:unknown):Hold|undefined {
  if(raw===undefined)return undefined;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw unavailable();
  const h=raw as Record<string,unknown>,keys=Object.keys(h);
  if(typeof h.withdrawOperationId!=='string'||!h.withdrawOperationId||h.withdrawOperationId!==h.withdrawOperationId.trim()||h.withdrawOperationId.length>200||/[\u0000-\u001f\u007f]/.test(h.withdrawOperationId))throw unavailable();
  if(h.state==='held'&&keys.length===2)return h as Hold;
  if(h.state==='release_pending'&&keys.length===3&&typeof h.releaseOperationId==='string'&&h.releaseOperationId&&h.releaseOperationId===h.releaseOperationId.trim()&&h.releaseOperationId.length<=200&&!/[\u0000-\u001f\u007f]/.test(h.releaseOperationId))return h as Hold;
  throw unavailable();
 }
 private holdFilter(raw:unknown){return raw===undefined?{$exists:false}:raw;}
 private async verifyEnabled(row:TenantRow,desired:MeasurementPlanControlInstall){
  if(desired.fence.state!=='enabled')return;
  const hold=this.hold(row.measurementAIHold);
  if(hold&&(hold.state!=='release_pending'||hold.releaseOperationId!==desired.fence.sourceOperationId))throw unavailable();
  if(row.lifecycleState!=='ACTIVE')throw unavailable();
  let proof;
  if(hold?.state==='release_pending'){
   const operation=await this.operations.findOne({operationId:desired.fence.sourceOperationId,tenantId:row.id,actorId:desired.fence.actorId,operationType:'tenant.measurement-plan-release-hold'}).lean<OperationRow>().exec();
   const expected=operation?.measurementExpectedHold;
   if(!expected||expected.withdrawOperationId!==hold.withdrawOperationId||expected.disabledGeneration!==desired.expectedGeneration)throw unavailable();
   proof=await this.plans.readCurrentForRelease({tenantId:row.slug},{releaseOperationId:hold.releaseOperationId,...expected});
  }else proof=await this.plans.readCurrent({tenantId:row.slug});
  if(proof.status!=='eligible'||canonical(proof)!==canonical(desired.fence.decision)||proof.planId!==row.planId||proof.planRevision!==row.planRevision||proof.entitlementRevision!==row.entitlementRevision)throw unavailable();
 }
 private async tenant(tenantId:string):Promise<TenantRow> {
  const row=await this.tenants.findOne({slug:tenantId}).lean<TenantRow>().exec();
  if(!row||row.slug!==tenantId)throw unavailable();return row;
 }
 /** Only an operation already authenticated and durably opened by Tenancy may set or release a hold. */
 async setHold(tenantId:string,operationId:string,actorId:string){
  const row=await this.tenant(tenantId),existing=this.hold(row.measurementAIHold);
  const op=await this.operations.findOne({operationId,tenantId:row.id,actorId,operationType:'tenant.measurement-plan-withdraw'}).lean<OperationRow>().exec();
  if(!op)throw unavailable();
  if(existing?.state==='held'&&existing.withdrawOperationId===operationId)return;
  // Once this operation issued its disabled intent, it cannot reassert a superseded hold.
  if(Array.isArray(op.measurementPlanIntents)&&op.measurementPlanIntents.some((value:any)=>value?.fence?.sourceOperationId===operationId&&value?.fence?.state==='disabled'))throw unavailable();
  const hold:Hold={state:'held',withdrawOperationId:operationId};
  const result=await this.tenants.updateOne({id:row.id,slug:tenantId,measurementAIHold:this.holdFilter(row.measurementAIHold),measurementPlanControl:this.holdFilter(row.measurementPlanControl)},{$set:{measurementAIHold:hold}}).exec();
  if(result.matchedCount!==1)throw unavailable();
 }
 async beginRelease(tenantId:string,operationId:string,actorId:string){
  const row=await this.tenant(tenantId),hold=this.hold(row.measurementAIHold),current=this.current(row.measurementPlanControl);
  const op=await this.operations.findOne({operationId,tenantId:row.id,actorId,operationType:'tenant.measurement-plan-release-hold'}).lean<OperationRow>().exec();
  if(!op||!current)throw unavailable();
  const expected=op.measurementExpectedHold;
  if(!expected||typeof expected.withdrawOperationId!=='string'||!Number.isSafeInteger(expected.disabledGeneration)||expected.disabledGeneration<1)throw unavailable();
  if(!hold&&current.completedAck&&current.desired.fence.state==='enabled'&&current.desired.fence.sourceOperationId===operationId&&current.desired.expectedGeneration===expected.disabledGeneration){await this.verifyEnabled(row,current.desired);return;}
  if(!hold)throw unavailable();
  if(hold.withdrawOperationId!==expected.withdrawOperationId)throw unavailable();
  const withdrawn=await this.operations.findOne({operationId:hold.withdrawOperationId,tenantId:row.id,operationType:'tenant.measurement-plan-withdraw',state:'SUCCEEDED'}).lean<OperationRow>().exec();
  if(!withdrawn)throw unavailable();
  if(hold.state==='release_pending'){
   if(hold.releaseOperationId!==operationId||!(current.desired.fence.state==='disabled'&&current.desired.fence.sourceOperationId===hold.withdrawOperationId&&current.desired.fence.planGeneration===expected.disabledGeneration||current.desired.fence.state==='enabled'&&current.desired.fence.sourceOperationId===operationId&&current.desired.expectedGeneration===expected.disabledGeneration))throw unavailable();
   return;
  }
  if(current.desired.fence.state!=='disabled'||current.desired.fence.sourceOperationId!==hold.withdrawOperationId||current.desired.fence.planGeneration!==expected.disabledGeneration||!current.completedAck)throw unavailable();
  const proof=await this.plans.readCurrentForRelease({tenantId},{releaseOperationId:operationId,...expected});
  if(row.lifecycleState!=='ACTIVE'||proof.status!=='eligible'||proof.planId!==row.planId||proof.planRevision!==row.planRevision||proof.entitlementRevision!==row.entitlementRevision)throw unavailable();
  const next:Hold={state:'release_pending',withdrawOperationId:hold.withdrawOperationId,releaseOperationId:operationId};
  const result=await this.tenants.updateOne({id:row.id,slug:tenantId,lifecycleState:'ACTIVE',planId:row.planId,planRevision:row.planRevision,entitlementRevision:row.entitlementRevision,measurementAIHold:hold,
   'measurementPlanControl.desired':current.desired,'measurementPlanControl.completedAck':current.completedAck},{$set:{measurementAIHold:next}}).exec();
  if(result.matchedCount!==1)throw unavailable();
 }
 async finishRelease(tenantId:string,operationId:string,actorId:string){
  const row=await this.tenant(tenantId),hold=this.hold(row.measurementAIHold),current=this.current(row.measurementPlanControl);
  const op=await this.operations.findOne({operationId,tenantId:row.id,actorId,operationType:'tenant.measurement-plan-release-hold'}).lean<OperationRow>().exec();
  if(!op||!current||current.desired.fence.state!=='enabled'||current.desired.fence.sourceOperationId!==operationId||!current.completedAck)throw unavailable();
  const expected=op.measurementExpectedHold;
  if(!expected||!Number.isSafeInteger(expected.disabledGeneration)||current.desired.expectedGeneration!==expected.disabledGeneration)throw unavailable();
  if(!hold){await this.verifyEnabled(row,current.desired);return;}
  if(hold.state!=='release_pending'||hold.releaseOperationId!==operationId||hold.withdrawOperationId!==expected.withdrawOperationId)throw unavailable();
  await this.verifyEnabled(row,current.desired);
  const result=await this.tenants.updateOne({id:row.id,slug:tenantId,lifecycleState:'ACTIVE',planId:row.planId,planRevision:row.planRevision,entitlementRevision:row.entitlementRevision,measurementAIHold:hold,
   'measurementPlanControl.desired':current.desired,'measurementPlanControl.completedAck':current.completedAck},{$unset:{measurementAIHold:1}}).exec();
  if(result.matchedCount!==1)throw unavailable();
 }
 private async retainReceipt(row:TenantRow,desired:MeasurementPlanControlInstall,receipt:unknown){
  const parsed=MeasurementPlanControlAcceptedReceiptSchema.safeParse(receipt);
  if(!parsed.success||canonical(parsed.data.install)!==canonical(desired))throw unavailable();
  const key={operationId:desired.fence.sourceOperationId,tenantId:row.id,actorId:desired.fence.actorId};
  const operation=await this.operations.findOne(key).lean<OperationRow>().exec();
  if(!operation)throw unavailable();
  const matches=(operation.measurementPlanReceipts??[]).filter((v:any)=>v?.install?.authorityEventId===desired.authorityEventId);
  if(matches.length>1||matches.length===1&&canonical(matches[0])!==canonical(parsed.data))throw unavailable();
  if(matches.length===0){
   const saved=await this.operations.updateOne({...key,'measurementPlanReceipts.install.authorityEventId':{$ne:desired.authorityEventId}},{$push:{measurementPlanReceipts:parsed.data}}).exec();
   if(saved.matchedCount!==1)throw unavailable();
  }
 }
 /** Current only: an immutable older operation receipt is never a current owner authorization. */
 async readIntent(input:unknown):Promise<ReturnType<typeof MeasurementPlanIntentReadResponseSchema.parse>>{
  this.markerRequired();
  const request=MeasurementPlanIntentReadSchema.parse(input),row=await this.tenant(request.tenantId),state=this.current(row.measurementPlanControl);
  if(!state||state.desired.fence.tenantId!==request.tenantId||state.desired.authorityEventId!==request.authorityEventId)throw unavailable();
  const desired=state.desired;await this.verifyEnabled(row,desired);
  const operation=await this.operations.findOne({operationId:desired.fence.sourceOperationId,tenantId:row.id,actorId:desired.fence.actorId}).lean<OperationRow>().exec();
  const evidence=operation&&Array.isArray(operation.measurementPlanIntents)?operation.measurementPlanIntents.filter(value=>(value as any)?.authorityEventId===desired.authorityEventId):[];
  if(evidence.length!==1||canonical(evidence[0])!==canonical(desired))throw unavailable();
  return MeasurementPlanIntentReadResponseSchema.parse({data:desired});
 }
 /** Issue once and wait for the exact completed writer ACK. Ineligible enable leaves AI closed. */
 async ensure(tenantId:string,operationId:string,actorId:string,target:'enabled'|'disabled'):Promise<{state:'legacy'}|{state:'not_eligible'}|{state:'acknowledged';install:MeasurementPlanControlInstall;ack:unknown}>{
  const required=this.markerRequired(),row=await this.tenant(tenantId);let prior=this.current(row.measurementPlanControl);
  const held=this.hold(row.measurementAIHold);
  if(target==='enabled'&&held&&(held.state!=='release_pending'||held.releaseOperationId!==operationId))throw unavailable();
  if(prior&&(prior.desired.fence.tenantId!==tenantId||prior.desired.fence.sourceOperationId===operationId&&prior.desired.fence.actorId!==actorId))throw unavailable();
  if(!required&&!prior)return {state:'legacy' as const};
  const operation=await this.operations.findOne({operationId,tenantId:row.id,actorId}).lean<OperationRow>().exec();
  if(!operation)throw unavailable();
  if(target==='enabled'&&held?.state==='release_pending'){
   const expected=operation.measurementExpectedHold;
   if(operation.operationType!=='tenant.measurement-plan-release-hold'||!expected||expected.withdrawOperationId!==held.withdrawOperationId||!prior||!(prior.desired.fence.state==='disabled'&&prior.desired.fence.sourceOperationId===held.withdrawOperationId&&prior.desired.fence.planGeneration===expected.disabledGeneration||prior.desired.fence.state==='enabled'&&prior.desired.fence.sourceOperationId===operationId&&prior.desired.expectedGeneration===expected.disabledGeneration))throw unavailable();
  }
  if(prior){
   const priorDesired=prior.desired;
   const issued=prior.desired.fence.sourceOperationId===operationId?operation:await this.operations.findOne({operationId:prior.desired.fence.sourceOperationId,tenantId:row.id,actorId:prior.desired.fence.actorId}).lean<OperationRow>().exec();
   const evidence=issued&&Array.isArray(issued.measurementPlanIntents)?issued.measurementPlanIntents.filter(value=>(value as any)?.authorityEventId===priorDesired.authorityEventId):[];
   if(evidence.length!==1||canonical(evidence[0])!==canonical(prior.desired))throw unavailable();
  }
  let desired=prior?.desired;
  if(!desired||desired.fence.sourceOperationId!==operationId||desired.fence.state!==target){
   if(prior&&!prior.completedAck){
    // Only a committed exact acceptance allows a disabled successor to park behind it.
    if(target!=='disabled'||!this.port)throw unavailable();
    let receipt=prior.acceptedReceipt;
    if(!receipt){
     const recovered=MeasurementPlanControlReceiptReadResponseSchema.safeParse(await this.port.receipt(prior.desired));
     if(!recovered.success||!recovered.data.data||canonical(recovered.data.data.install)!==canonical(prior.desired))throw unavailable();
     receipt=recovered.data.data;
     const saved=await this.tenants.updateOne({id:row.id,slug:tenantId,lifecycleState:row.lifecycleState,planId:row.planId,planRevision:row.planRevision,entitlementRevision:row.entitlementRevision,
      'measurementPlanControl.desired':prior.desired,'measurementPlanControl.acceptedReceipt':{$exists:false},'measurementPlanControl.completedAck':{$exists:false}},{$set:{'measurementPlanControl.acceptedReceipt':receipt}}).exec();
     if(saved.matchedCount!==1)throw unavailable();
     prior={...prior,acceptedReceipt:receipt};
    }
   }
   if(prior?.acceptedReceipt)await this.retainReceipt(row,prior.desired,prior.acceptedReceipt);
   const decision=target==='enabled'&&held?.state==='release_pending'?await this.plans.readCurrentForRelease({tenantId},{releaseOperationId:operationId,...operation.measurementExpectedHold!}):await this.plans.readCurrent({tenantId});
   if(decision.tenantId!==tenantId)throw unavailable();
   if(target==='enabled'&&decision.status!=='eligible'){
    const disabled=await this.ensure(tenantId,operationId,actorId,'disabled');
    if(disabled.state!=='acknowledged')throw unavailable();
    return {state:'not_eligible' as const};
   }
   if(decision.planId!==null&&(decision.planId!==row.planId||decision.planRevision!==row.planRevision||decision.entitlementRevision!==row.entitlementRevision))throw unavailable();
   const expectedGeneration=prior?.desired.fence.planGeneration??0,generation=expectedGeneration+1;
   if(!Number.isSafeInteger(generation))throw unavailable();
   const identity=hash({tenantId,operationId,actorId,target,generation,decision});
   const payload={version:1 as const,authorityEventId:`measurement-plan-${identity}`,expectedGeneration,
    fence:{tenantId,planGeneration:generation,state:target,decision,sourceOperationId:operationId,actorId}};
   desired=MeasurementPlanControlInstallSchema.parse({...payload,payloadHash:hash(payload)});
   // First retain the exact immutable envelope in its originating durable operation.
   const existing=Array.isArray(operation.measurementPlanIntents)?operation.measurementPlanIntents:[];
   const same=existing.filter(value=>(value as any)?.authorityEventId===desired!.authorityEventId);
   if(same.length>1||same.length===1&&canonical(same[0])!==canonical(desired))throw new ConflictException('Measurement plan intent identity changed');
   if(!same.length){
    const saved=await this.operations.updateOne({operationId,tenantId:row.id,actorId,'measurementPlanIntents.authorityEventId':{$ne:desired.authorityEventId}},{$push:{measurementPlanIntents:desired}}).exec();
    if(saved.matchedCount!==1)throw unavailable();
   }
   const filter:Record<string,unknown>={id:row.id,slug:tenantId,lifecycleState:row.lifecycleState,planId:row.planId,planRevision:row.planRevision,entitlementRevision:row.entitlementRevision,measurementAIHold:this.holdFilter(row.measurementAIHold)};
   if(prior){filter['measurementPlanControl.desired']=prior.desired;filter['measurementPlanControl.acceptedReceipt']=prior.acceptedReceipt??{$exists:false};filter['measurementPlanControl.completedAck']=prior.completedAck??{$exists:false};}
   else filter.measurementPlanControl={$exists:false};
   const updated=await this.tenants.updateOne(filter,{$set:{measurementPlanControl:{desired}}}).exec();
   if(updated.matchedCount!==1)throw new ConflictException('Tenant plan changed while issuing measurement intent');
  }
  await this.verifyEnabled(row,desired);
  if(prior?.completedAck&&canonical(prior.desired)===canonical(desired))
   return {state:'acknowledged' as const,install:desired,ack:prior.completedAck};
  if(!this.port)throw unavailable();
  try{await this.port.accept(desired);}catch{/* A committed acceptance can have a lost response. */}
  const accepted=MeasurementPlanControlReceiptReadResponseSchema.safeParse(await this.port.receipt(desired));
  if(!accepted.success||!accepted.data.data||canonical(accepted.data.data.install)!==canonical(desired))throw unavailable();
  await this.retainReceipt(row,desired,accepted.data.data);
  const receiptSaved=await this.tenants.updateOne({id:row.id,slug:tenantId,lifecycleState:row.lifecycleState,planId:row.planId,planRevision:row.planRevision,entitlementRevision:row.entitlementRevision,
   'measurementPlanControl.desired':desired,'measurementPlanControl.acceptedReceipt':{$exists:false}},{$set:{'measurementPlanControl.acceptedReceipt':accepted.data.data}}).exec();
  if(receiptSaved.matchedCount!==1){
   const latest=this.current((await this.tenant(tenantId)).measurementPlanControl);
   if(!latest||canonical(latest.desired)!==canonical(desired)||canonical(latest.acceptedReceipt)!==canonical(accepted.data.data))throw unavailable();
  }
  const current=MeasurementPlanControlCurrentResponseSchema.safeParse(await this.port.current({tenantId}));
  const {expectedGeneration:_expected,...expected}=desired;
  if(!current.success||!current.data.data||canonical(current.data.data)!==canonical(expected))throw unavailable();
  const ack=MeasurementPlanControlAckSchema.parse({data:current.data.data});
  const updated=await this.tenants.updateOne({id:row.id,slug:tenantId,lifecycleState:row.lifecycleState,planId:row.planId,planRevision:row.planRevision,entitlementRevision:row.entitlementRevision,
   measurementAIHold:this.holdFilter(row.measurementAIHold),'measurementPlanControl.desired':desired},{$set:{'measurementPlanControl.completedAck':ack}}).exec();
  if(updated.matchedCount!==1)throw new ConflictException('Tenant plan changed before measurement acknowledgement');
  return {state:'acknowledged' as const,install:desired,ack};
 }
}
