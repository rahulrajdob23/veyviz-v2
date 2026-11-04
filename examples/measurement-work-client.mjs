// Example: provide atomic durable storage and credentials issued to this service client.
// An in-memory adapter is process-local only: buffered frames do not survive a restart.
// save and reserve must atomically fail if any frame or reservation already exists.
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {MeasurementAssignedOutcomeBaseSchema}=require('../libs/contracts/dist/measurement-assigned-outcome-v1.js');
const {CaptureClockChallengeSchema}=require('../libs/contracts/dist/measurement-capture-clock-v1.js');
const {MeasurementIngestOutcomeSchema,CanonicalCameraMeasurementFrameV2Schema}=require('../libs/shared/dist/domain/measurement-v2.js');

export function createMtlsTransport(baseUrl,{cert,key,ca}) {
  const base=new URL(baseUrl);
  if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash)throw new Error('a plain HTTPS origin is required');
  if(!cert||!key||!ca)throw new Error('client certificate, private key and CA are required');
  return (path,body,headers)=>new Promise((resolve,reject)=>{
    const target=new URL(path,base);
    if(target.origin!==base.origin) return reject(new Error('cross-origin transport refused'));
    const request=https.request(target,{method:'POST',cert,key,ca,timeout:10000,headers:{'content-type':'application/json',...headers}},response=>{
      let size=0;const chunks=[];
      response.on('data',chunk=>{size+=chunk.length;if(size>1024*1024){request.destroy(new Error('owner response too large'));return;}chunks.push(chunk);});
      response.on('error',reject);
      response.on('end',()=>{try{resolve({status:response.statusCode,body:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}catch{reject(new Error('invalid owner response'));}});
    });
    request.on('timeout',()=>request.destroy(new Error('owner response timed out')));
    request.on('error',reject);request.end(JSON.stringify(body));
  });
}

export class MeasurementWorkClient {
  constructor({storage,transport,tenantId,publisherId}) {
    if(!storage||!transport||!tenantId||!publisherId)throw new Error('storage, transport and authenticated scope are required');
    this.storage=storage;this.transport=transport;this.tenantId=tenantId;this.publisherId=publisherId;
  }
  async buffer(frame,claim) {
    if(await this.storage.load())throw new Error('a frame is already buffered');
    const keys=['version','assignmentId','workGeneration','installationRef','sessionEpoch','sourceInstanceId'];
    if(typeof frame?.eventId!=='string'||!frame.eventId.trim()||typeof frame.registryId!=='string'||!frame.registryId.trim()||frame.sourceInstanceId!==claim?.sourceInstanceId ||
      (frame.tenantId!==undefined&&frame.tenantId!==this.tenantId)||!claim||Object.keys(claim).sort().join(',')!==[...keys].sort().join(',')||claim.version!==1||
      !['assignmentId','installationRef','sourceInstanceId'].every(key=>typeof claim[key]==='string'&&claim[key].length>0&&claim[key].length<=200&&claim[key]===claim[key].trim())||
      !['workGeneration','sessionEpoch'].every(key=>Number.isSafeInteger(claim[key])&&claim[key]>0))throw new Error('frame and exact work claim required');
    await this.storage.save(structuredClone({frame,claim}));
    return {state:'buffered',eventId:frame.eventId};
  }
  // reserve and promote must be atomic against every pending frame, including legacy buffer().
  // A failed capture/promotion keeps its reservation: never silently recapture an uncertain frame.
  freshScope({registryId,measurementBindingIds,claim}) {
    if(typeof registryId!=='string'||!registryId.trim()||registryId!==registryId.trim()||registryId.length>200||!Array.isArray(measurementBindingIds)||!measurementBindingIds.length||measurementBindingIds.length>128||
      measurementBindingIds.some(id=>typeof id!=='string'||!id.trim()||id!==id.trim()||id.length>200)||new Set(measurementBindingIds).size!==measurementBindingIds.length)throw new Error('exact capture scope required');
    if(typeof this.storage.reserve!=='function'||typeof this.storage.promote!=='function')throw new Error('atomic fresh reservation storage required');
    const keys=['version','assignmentId','workGeneration','installationRef','sessionEpoch','sourceInstanceId'];
    if(!claim||Object.keys(claim).sort().join(',')!==[...keys].sort().join(',')||claim.version!==1||
      !['assignmentId','installationRef','sourceInstanceId'].every(key=>typeof claim[key]==='string'&&claim[key].length>0&&claim[key].length<=200&&claim[key]===claim[key].trim())||
      !['workGeneration','sessionEpoch'].every(key=>Number.isSafeInteger(claim[key])&&claim[key]>0))throw new Error('exact work claim required');
    return structuredClone({registryId,measurementBindingIds,claim});
  }
  async captureFresh({registryId,measurementBindingIds,claim,capture}) {
    if(typeof capture!=='function')throw new Error('trusted capture callback required');
    ({registryId,measurementBindingIds,claim}=this.freshScope({registryId,measurementBindingIds,claim}));
    const eventId=randomUUID(),reservation={kind:'fresh-reservation',version:1,phase:'awaiting-challenge',eventId,
      tenantId:this.tenantId,publisherId:this.publisherId,claim,request:{version:1,eventId,registryId,measurementBindingIds},abandonAfter:Date.now()+10000};
    if(await this.storage.reserve(structuredClone(reservation))!==true)throw new Error('a frame is already buffered');
    return this.captureReservation(reservation,capture);
  }
  async resumeFresh({capture}) {
    if(typeof capture!=='function')throw new Error('trusted capture callback required');
    const reservation=await this.storage.load();if(!reservation)return null;
    if(reservation.kind==='fresh')return this.retry();
    return this.captureReservation(reservation,capture);
  }
  async captureReservation(reservation,capture) {
    if(reservation?.kind!=='fresh-reservation'||reservation.version!==1||reservation.phase!=='awaiting-challenge'||
      reservation.tenantId!==this.tenantId||reservation.publisherId!==this.publisherId||reservation.request?.version!==1||
      typeof reservation.eventId!=='string'||!reservation.eventId.trim()||reservation.eventId.length>200||reservation.request.eventId!==reservation.eventId||
      !Number.isSafeInteger(reservation.abandonAfter)||reservation.abandonAfter<1)throw new Error('fresh capture reservation requires recovery');
    const {registryId,measurementBindingIds,claim}=this.freshScope({...reservation.request,claim:reservation.claim});
    const eventId=reservation.eventId;
    const retire=async()=>{
      const result={state:'uncaptured',eventId,reason:'capture_challenge_expired'};
      // commit must retain this local disposition and clear only this exact awaiting reservation.
      await this.storage.commit(reservation,result);return result;
    };
    if(Date.now()>=reservation.abandonAfter)return retire();
    const header=Buffer.from(JSON.stringify(Object.fromEntries(Object.keys(claim).sort().map(key=>[key,claim[key]]))),'utf8').toString('base64url');
    const reply=await this.transport('/api/topology/measurement-frames/v2/capture-challenge',structuredClone(reservation.request),{'x-veyviz-measurement-work':header});
    if(Date.now()>=reservation.abandonAfter)return retire();
    const parsed=CaptureClockChallengeSchema.safeParse(reply?.body?.data);
    if(![200,201].includes(reply?.status)||!parsed.success)throw new Error('capture challenge unavailable; reservation retained');
    const challenge=parsed.data,fence=challenge.fence;
    if(challenge.eventId!==eventId||challenge.tenantId!==this.tenantId||challenge.publisherId!==this.publisherId||challenge.registryId!==registryId||
      JSON.stringify([...challenge.measurementBindingIds].sort())!==JSON.stringify([...measurementBindingIds].sort())||
      Date.parse(challenge.expiresAt)<=Date.now()||Date.parse(fence.expiresAt)<=Date.now()||fence.state!=='active'||fence.tenantId!==this.tenantId||fence.registryId!==registryId||fence.publisherId!==this.publisherId||
      ['assignmentId','workGeneration','installationRef','sessionEpoch','sourceInstanceId'].some(key=>fence[key]!==claim[key])||
      measurementBindingIds.some(id=>!fence.measurementBindingIds.includes(id)))throw new Error('capture challenge scope mismatch; reservation retained');
    const started={...reservation,phase:'capture-started',challenge:structuredClone(challenge)};
    if(await this.storage.promote(reservation,started)!==true)throw new Error('fresh capture reservation changed; capture not started');
    if(Date.parse(challenge.expiresAt)<=Date.now()||Date.parse(fence.expiresAt)<=Date.now())throw new Error('capture challenge expired before capture; reservation retained');
    const captured=await capture(structuredClone(challenge));
    const frame=CanonicalCameraMeasurementFrameV2Schema.parse(captured);
    if(!isDeepStrictEqual(frame,captured))throw new Error('capture frame normalization refused; reservation retained');
    const observed=[...new Set((frame?.observations??[]).map(item=>item.measurementBindingId))].sort();
    if(frame.eventId!==eventId||frame.registryId!==registryId||frame.sourceInstanceId!==claim.sourceInstanceId||frame.projectionSeq!==challenge.projectionSeq||frame.calibrationVersion!==challenge.calibrationVersion||
      (frame.tenantId!==undefined&&frame.tenantId!==this.tenantId)||JSON.stringify(observed)!==JSON.stringify([...measurementBindingIds].sort()))throw new Error('captured frame scope mismatch; reservation retained');
    const pending=structuredClone({kind:'fresh',frame,claim,nonce:challenge.nonce});
    if(await this.storage.promote(started,pending)!==true)throw new Error('fresh capture persistence unconfirmed; reservation retained');
    return this.retry();
  }
  async retry() {
    const pending=await this.storage.load();if(!pending)return null;
    if(pending.kind==='fresh-reservation')throw new Error('fresh capture reservation requires recovery');
    const canonical=JSON.stringify(Object.fromEntries(Object.keys(pending.claim).sort().map(key=>[key,pending.claim[key]])));
    const header=Buffer.from(canonical,'utf8').toString('base64url');
    const fresh=pending.kind==='fresh';
    const response=await this.transport(fresh?'/api/topology/measurement-frames/v2/assigned/fresh':'/api/topology/measurement-frames/v2/assigned',fresh?{version:1,nonce:pending.nonce,frame:pending.frame}:pending.frame,{'x-veyviz-measurement-work':header});
    if(![200,201].includes(response?.status))throw new Error('owner commit unconfirmed; frame remains buffered');
    const parsed=MeasurementAssignedOutcomeBaseSchema.safeParse(response.body);
    if(!parsed.success)throw new Error('invalid owner response; frame remains buffered');
    const data=parsed.data.data,receiptResult=MeasurementIngestOutcomeSchema.safeParse(data.receipt);
    if(!receiptResult.success)throw new Error('invalid owner receipt; frame remains buffered');
    const receipt=receiptResult.data,bindings=data.bindings,scope=data.scope;
    const expectedScope={tenantId:this.tenantId,registryId:pending.frame.registryId,assignmentId:pending.claim.assignmentId,workGeneration:pending.claim.workGeneration,publisherId:this.publisherId};
    if(!scope||Object.keys(scope).length!==Object.keys(expectedScope).length||Object.entries(expectedScope).some(([k,v])=>scope[k]!==v)||
      !receipt||receipt.eventId!==pending.frame.eventId||!Array.isArray(bindings)||
      !['accepted','duplicate','conflict','rejected'].includes(receipt.result)||
      bindings.some(item=>!item||typeof item.measurementBindingId!=='string'||!['current_applied','history_only','not_applied'].includes(item.status))||
      new Set(bindings.map(item=>item.measurementBindingId)).size!==bindings.length)throw new Error('invalid owner response; frame remains buffered');
    if(receipt.result==='conflict'||receipt.result==='rejected')return {state:'buffered',eventId:receipt.eventId,receipt};
    const expected=[...new Set((pending.frame.observations??[]).map(item=>item.measurementBindingId))].sort();
    if(!expected.length||expected.some(id=>typeof id!=='string')||JSON.stringify(expected)!==JSON.stringify(bindings.map(item=>item.measurementBindingId).sort()))throw new Error('incomplete owner response; frame remains buffered');
    const newlyAppliedBindingIds=receipt.result==='accepted'?bindings.filter(item=>item.status==='current_applied').map(item=>item.measurementBindingId):[];
    const result={state:receipt.result==='duplicate'?'owner_committed_replay':'owner_committed',eventId:receipt.eventId,receipt,bindings,newlyAppliedBindingIds};
    // The storage adapter must atomically retain this receipt and remove precisely this pending frame.
    await this.storage.commit(pending,result);return result;
  }
}
