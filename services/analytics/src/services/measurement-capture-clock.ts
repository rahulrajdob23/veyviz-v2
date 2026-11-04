import {randomBytes} from 'node:crypto';
import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection,ClientSession} from 'mongoose';
import {CaptureClockChallengeRequestSchema,CaptureClockChallengeSchema,CaptureClockReceiptSchema,
  type CaptureClockReceipt} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import type {MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import type {CanonicalCameraMeasurementFrameV2} from '@veyviz/shared/dist/domain/measurement-v2';
import {measurementPayloadHash} from './measurement-v2-episode';
import {captureClockBound,KernelClockSampleSchema,readKernelClockSample,type KernelClockSample} from './capture-clock-sample';

type Projection={projectionSeq:number;payloadHash:string;calibrationVersion:number};
export function captureWorkIdentity(fence:MeasurementWorkFence){
  // A renewed lease can read the original receipt; a new generation or publisher cannot.
  const {expiresAt:_renewableExpiry,...identity}=fence;
  return measurementPayloadHash(identity);
}
const unavailable=()=>new ServiceUnavailableException('capture_clock_authority_unavailable');
export class MeasurementCaptureClock {
  constructor(private readonly connection:Connection){}
  private model(){return this.connection.model<Record<string,any>>('MeasurementCaptureClock');}
  async issue(tenantId:string,publisherId:string,input:unknown,fence:MeasurementWorkFence,
    authorize:(session:ClientSession)=>Promise<Projection>){
    const request=CaptureClockChallengeRequestSchema.parse(input);
    if(fence.tenantId!==tenantId||fence.publisherId!==publisherId||fence.registryId!==request.registryId||
      request.measurementBindingIds.some(id=>!fence.measurementBindingIds.includes(id)))throw unavailable();
    const requestHash=measurementPayloadHash(request),workIdentityHash=captureWorkIdentity(fence);
    const filter={tenantId,eventId:request.eventId};
    const retained=await this.model().findOne(filter).readConcern('majority').lean();
    const sample=retained?null:await readKernelClockSample();
    if(!retained&&!sample)throw unavailable();
    const nonce=randomBytes(32).toString('hex');
    const session=await this.connection.startSession();
    try{return await session.withTransaction(async()=>{
      const projection=await authorize(session);
      const existing=await this.model().findOne(filter).session(session).lean();
      if(existing){
        const challenge=CaptureClockChallengeSchema.parse(existing.challenge);
        if(existing.requestHash!==requestHash||existing.workIdentityHash!==workIdentityHash||
          challenge.publisherId!==publisherId||challenge.registryId!==request.registryId||
          challenge.projectionSeq!==projection.projectionSeq||challenge.projectionHash!==projection.payloadHash||
          challenge.calibrationVersion!==projection.calibrationVersion)throw unavailable();
        return {data:challenge};
      }
      if(!sample||await this.connection.model('MeasurementInbox').exists(filter).session(session))throw unavailable();
      const expiresAt=new Date(Number(BigInt(sample.realtimeNs)/1000000n)+10000).toISOString();
      const challenge=CaptureClockChallengeSchema.parse({...request,nonce,tenantId,publisherId,fence,
        projectionSeq:projection.projectionSeq,projectionHash:projection.payloadHash,
        calibrationVersion:projection.calibrationVersion,expiresAt});
      await this.model().create([{...filter,requestHash,workIdentityHash,challenge,issueSample:sample,
        nonceHash:measurementPayloadHash(nonce),state:'issued'}],{session});
      return {data:challenge};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
  }
  /** Called only inside the frame/inbox transaction, after its current work and projection fences. */
  async consume(session:ClientSession,input:{tenantId:string;publisherId:string;frame:CanonicalCameraMeasurementFrameV2;
    fence:MeasurementWorkFence;projection:Projection;nonce:string;receiveSample:KernelClockSample|null;
    existingInbox?:Record<string,any>}){
    const {tenantId,publisherId,frame,fence,projection,nonce,receiveSample,existingInbox}=input;
    const row=await this.model().findOne({tenantId,eventId:frame.eventId}).session(session).lean();
    if(!row)throw unavailable();
    const challenge=CaptureClockChallengeSchema.parse(row.challenge);
    const framePayloadHash=measurementPayloadHash({tenantId,publisherId,body:frame});
    const nonceHash=measurementPayloadHash(nonce),workIdentityHash=captureWorkIdentity(fence);
    const ids=[...new Set(frame.observations.map(observation=>observation.measurementBindingId))].sort();
    if(row.nonceHash!==nonceHash||row.workIdentityHash!==workIdentityHash||challenge.nonce!==nonce||
      challenge.publisherId!==publisherId||challenge.registryId!==frame.registryId||
      challenge.tenantId!==tenantId||challenge.eventId!==frame.eventId||
      challenge.fence.sourceInstanceId!==frame.sourceInstanceId||
      measurementPayloadHash([...challenge.measurementBindingIds].sort())!==measurementPayloadHash(ids)||
      challenge.projectionSeq!==projection.projectionSeq||challenge.projectionHash!==projection.payloadHash||
      challenge.calibrationVersion!==projection.calibrationVersion)throw unavailable();
    if(existingInbox){
      if(row.state!=='consumed'||row.framePayloadHash!==framePayloadHash||
        existingInbox.payloadHash!==framePayloadHash||!existingInbox.captureClockReceipt)throw unavailable();
      const receipt=this.verify(row);
      if(measurementPayloadHash(receipt)!==measurementPayloadHash(existingInbox.captureClockReceipt))throw unavailable();
      return receipt;
    }
    if(row.state!=='issued'||!receiveSample)throw unavailable();
    const issue=KernelClockSampleSchema.parse(row.issueSample);
    const bound=captureClockBound(issue,receiveSample,frame.occurredAt);
    if(!bound)throw unavailable();
    const fields={version:1 as const,eventId:frame.eventId,tenantId,publisherId,registryId:frame.registryId,
      nonceHash,framePayloadHash,workIdentityHash,projectionSeq:projection.projectionSeq,
      projectionHash:projection.payloadHash,calibrationVersion:projection.calibrationVersion,...bound};
    const receipt=CaptureClockReceiptSchema.parse({...fields,
      receiptHash:measurementPayloadHash({fields,issueSample:issue,receiveSample})});
    const result=await this.model().updateOne({_id:row._id,tenantId,eventId:frame.eventId,state:'issued',nonceHash},
      {$set:{state:'consumed',framePayloadHash,receiveSample,receipt}},{session});
    if(result.matchedCount!==1)throw unavailable();
    return receipt;
  }
  verify(row:Record<string,any>):CaptureClockReceipt{
    const receipt=CaptureClockReceiptSchema.parse(row.receipt);
    const challenge=CaptureClockChallengeSchema.parse(row.challenge);
    const issueSample=KernelClockSampleSchema.parse(row.issueSample),receiveSample=KernelClockSampleSchema.parse(row.receiveSample);
    const bound=captureClockBound(issueSample,receiveSample,new Date(receipt.capturedAt).toISOString());
    const {receiptHash,...fields}=receipt;
    if(row.state!=='consumed'||row.tenantId!==receipt.tenantId||row.eventId!==receipt.eventId||
      row.nonceHash!==receipt.nonceHash||row.framePayloadHash!==receipt.framePayloadHash||
      row.workIdentityHash!==receipt.workIdentityHash||!bound||
      bound.lowerAt!==receipt.lowerAt||bound.upperAt!==receipt.upperAt||bound.errorMs!==receipt.errorMs||
      challenge.tenantId!==receipt.tenantId||challenge.eventId!==receipt.eventId||
      challenge.publisherId!==receipt.publisherId||challenge.registryId!==receipt.registryId||
      measurementPayloadHash(challenge.nonce)!==receipt.nonceHash||captureWorkIdentity(challenge.fence)!==receipt.workIdentityHash||
      challenge.projectionSeq!==receipt.projectionSeq||challenge.projectionHash!==receipt.projectionHash||
      challenge.calibrationVersion!==receipt.calibrationVersion||
      measurementPayloadHash({fields,issueSample,receiveSample})!==receiptHash)throw unavailable();
    return receipt;
  }
}
