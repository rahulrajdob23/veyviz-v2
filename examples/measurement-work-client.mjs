// Example: provide atomic durable storage and credentials issued to this service client.
// An in-memory adapter is process-local only: buffered frames do not survive a restart.
import https from 'node:https';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {MeasurementAssignedOutcomeBaseSchema}=require('../libs/contracts/dist/measurement-assigned-outcome-v1.js');
const {MeasurementIngestOutcomeSchema}=require('../libs/shared/dist/domain/measurement-v2.js');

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
  async retry() {
    const pending=await this.storage.load();if(!pending)return null;
    const canonical=JSON.stringify(Object.fromEntries(Object.keys(pending.claim).sort().map(key=>[key,pending.claim[key]])));
    const header=Buffer.from(canonical,'utf8').toString('base64url');
    const response=await this.transport('/api/topology/measurement-frames/v2/assigned',pending.frame,{'x-veyviz-measurement-work':header});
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
