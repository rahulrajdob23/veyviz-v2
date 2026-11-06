'use strict';
// Cloud-only caller for the single registered SOURCE release command. Token material stays in the Alerts pod.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const canon=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const hash=value=>crypto.createHash('sha256').update(canon(value)).digest('hex');
const REF=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,179}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const PHASES=new Set(['prepare','baseline','drain','complete','status']);
function validatePermit(permit,binding,now=Date.now()){
 assert(permit&&typeof permit==='object'&&!Array.isArray(permit),'SOURCE_PERMIT_REQUIRED');
 assert.deepEqual(Object.keys(permit).sort(),['baselineRevision','expiresAt','permitId','prepareId','sourceRevision','tenantId','version'].sort(),'SOURCE_PERMIT_FIELDS');
 assert(permit.version===1&&REF.test(permit.tenantId)&&REF.test(permit.prepareId)&&UUID.test(permit.permitId),'SOURCE_PERMIT_IDENTITY');
 assert(/^[a-f0-9]{40}$/.test(permit.sourceRevision)&&Number.isSafeInteger(permit.baselineRevision)&&permit.baselineRevision>0&&Number.isSafeInteger(permit.expiresAt)&&permit.expiresAt>now,'SOURCE_PERMIT_EXPIRED_OR_INVALID');
 assert.equal(permit.sourceRevision,binding.sourceRevision,'SOURCE_REVISION_CHANGED');assert.equal(permit.baselineRevision,binding.baselineRevision,'SOURCE_BASELINE_CHANGED');assert(permit.expiresAt<=binding.leaseExpiresAt&&binding.leaseExpiresAt>now,'SOURCE_LEASE_CHANGED');return permit;
}
function verifyPod(pod,binding,replicaSet){
 assert(replicaSet?.metadata?.uid===binding.replicaSetUid&&replicaSet.metadata.namespace==='veyviz-staging'&&replicaSet.metadata.ownerReferences?.some(o=>o.kind==='Deployment'&&o.uid===binding.controllerUid&&o.controller===true),'SOURCE_REPLICASET_OWNER');
 assert(pod?.metadata?.name===binding.podName&&pod.metadata.uid===binding.podUid&&pod.metadata.namespace==='veyviz-staging'&&!pod.metadata.deletionTimestamp,'SOURCE_POD_IDENTITY');
 assert(pod.metadata.ownerReferences?.some(o=>o.kind==='ReplicaSet'&&o.uid===binding.replicaSetUid&&o.controller===true),'SOURCE_POD_OWNER');
 const specs=pod.spec?.containers?.filter(c=>c.name==='alerts-service')||[],states=pod.status?.containerStatuses?.filter(c=>c.name==='alerts-service')||[];
 assert(specs.length===1&&states.length===1&&specs[0].image===binding.image&&/^.+@sha256:[a-f0-9]{64}$/.test(binding.image),'SOURCE_POD_IMAGE');
 assert(states[0].ready===true&&states[0].state?.running&&typeof states[0].imageID==='string'&&states[0].imageID.endsWith(binding.image.split('@')[1]),'SOURCE_POD_NOT_READY');return true;
}
// Fixed script, fixed command. TLS and CA are mandatory; never print token or RPC error.
const POD_SCRIPT=String.raw`const fs=require('node:fs'),{ClientProxyFactory,Transport}=require('@nestjs/microservices'),{firstValueFrom,timeout}=require('rxjs');
(async()=>{const {request:r,permit}=JSON.parse(process.argv[1]);const installed=JSON.parse(process.env.I4_SOURCE_CUTOVER_PERMIT||'null');if(!installed||Object.keys(permit).some(k=>installed[k]!==permit[k])||Object.keys(installed).length!==Object.keys(permit).length)throw Error();if(!['prepare','baseline','drain','complete','status'].includes(r.phase))throw Error();
if((process.env.ALERTS_SERVICE_TLS_ENABLED||process.env.ALERTS_TLS_ENABLED||process.env.INTERNAL_SERVICE_TLS_ENABLED||'').toLowerCase()!=='true')throw Error();
const token=process.env.INTERNAL_SERVICE_TOKEN_FILE?fs.readFileSync(process.env.INTERNAL_SERVICE_TOKEN_FILE,'utf8').trim():(process.env.INTERNAL_SERVICE_TOKEN||'').trim();if(!token)throw Error();
const ca=fs.readFileSync('/run/internal-http-pki/node-extra-ca-bundle.crt');const c=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:7001,tlsOptions:{ca,servername:'alerts-service',minVersion:'TLSv1.2',rejectUnauthorized:true}}});
try{const result=await firstValueFrom(c.send({cmd:'alerts.notification-source.release.v1'},{...r,internalToken:token}).pipe(timeout(20000)));process.stdout.write(JSON.stringify(result));}finally{c.close();}})().catch(()=>{process.stderr.write('SOURCE_RPC_FAILED');process.exitCode=1;});`;
function request(permit,phase){assert(PHASES.has(phase),'SOURCE_PHASE_REFUSED');return {version:1,tenantId:permit.tenantId,prepareId:permit.prepareId,permitId:permit.permitId,phase};}
function statusResult(result,permit){
 const data=result?.data;assert(data&&typeof data==='object'&&!Array.isArray(data),'SOURCE_STATUS_REQUIRED');
 const keys=expected=>assert.deepEqual(Object.keys(data).sort(),expected.slice().sort(),'SOURCE_STATUS_FIELDS');
 if(data.status==='legacy_available'){keys(['status']);return data;}
 if(data.status==='recovery_held'){keys(['status','reason']);assert(['workspace_unavailable','control_unavailable','scope_mismatch','pending_paused','pending_unpaused','receipt_unavailable','history_unavailable'].includes(data.reason),'SOURCE_STATUS_REASON');return data;}
 keys(['status','prepareId','writerGeneration','throughJournalRevision','drainReceiptHash']);assert(data.status==='active'&&data.prepareId===permit.prepareId&&Number.isSafeInteger(data.writerGeneration)&&data.writerGeneration>0&&Number.isSafeInteger(data.throughJournalRevision)&&data.throughJournalRevision>=0&&/^[a-f0-9]{64}$/.test(data.drainReceiptHash||''),'SOURCE_STATUS_ACTIVE_INVALID');return data;
}
async function observe({permit,binding,lease,readPod,readReplicaSet,rpc,now=Date.now}){
 validatePermit(permit,binding,now());assert(lease?.exclusive===true&&lease.owner==='Root'&&Date.parse(lease.expiresAt)===binding.leaseExpiresAt,'SOURCE_LEASE_CHANGED');verifyPod(await readPod(),binding,await readReplicaSet());
 return statusResult(await rpc(POD_SCRIPT,{request:request(permit,'status'),permit}),permit);
}
async function execute({permit,binding,lease,readPod,readReplicaSet,rpc,record,now=Date.now,maxPages=100}){
 validatePermit(permit,binding,now());assert(Number.isSafeInteger(maxPages)&&maxPages>0&&maxPages<=100,'SOURCE_PAGE_BOUND');assert(Number.isSafeInteger(binding.recoveryReserveMs)&&binding.recoveryReserveMs>=4290000,'SOURCE_RECOVERY_RESERVE_REQUIRED');assert(lease?.exclusive===true&&lease.owner==='Root'&&Date.parse(lease.expiresAt)===binding.leaseExpiresAt,'SOURCE_LEASE_CHANGED');
 const phaseResults=[];let prepare,drainHash;
 for(const phase of ['prepare','baseline','drain','complete']){
  for(let page=0;page<(phase==='baseline'?maxPages:1);page++){
   validatePermit(permit,binding,now());assert(binding.leaseExpiresAt-now()>=binding.recoveryReserveMs,'SOURCE_RECOVERY_RESERVE');verifyPod(await readPod(),binding,await readReplicaSet());
   const req=request(permit,phase),intent={phase,page,requestHash:hash(req),podUid:binding.podUid};await record({state:'intent',...intent});
   let result;try{result=await rpc(POD_SCRIPT,{request:req,permit});}catch(error){await record({state:'ambiguous',...intent});throw error;}
   await record({state:'result',...intent,resultHash:hash(result),result});const data=result?.data;assert(data&&typeof data==='object'&&!Array.isArray(data),'SOURCE_OWNER_RESULT_REQUIRED');
   if(phase==='prepare'){assert(['pending','active'].includes(data.status)&&data.prepareId===permit.prepareId&&Number.isSafeInteger(data.writerGeneration)&&data.writerGeneration>0&&Number.isSafeInteger(data.throughJournalRevision)&&data.throughJournalRevision>=0,'SOURCE_PREPARE_HELD');prepare=data;if(data.status==='active'){assert(typeof data.drainReceiptHash==='string'&&/^[a-f0-9]{64}$/.test(data.drainReceiptHash),'SOURCE_ACTIVE_RECEIPT_REQUIRED');return {status:'active',resultHash:hash(data),phaseResults};}break;}
   if(phase==='baseline'){assert(['more','complete'].includes(data.status),'SOURCE_BASELINE_HELD');if(data.status==='more'){assert(page+1<maxPages,'SOURCE_BASELINE_PAGE_LIMIT');continue;}break;}
   if(phase==='drain'){assert(data.status==='drained'&&/^[a-f0-9]{64}$/.test(data.receiptHash||''),'SOURCE_DRAIN_HELD');drainHash=data.receiptHash;phaseResults.push({phase,hash:hash(data)});break;}
   assert(data.status==='active'&&data.prepareId===permit.prepareId&&data.writerGeneration===prepare.writerGeneration&&data.throughJournalRevision===prepare.throughJournalRevision&&data.drainReceiptHash===drainHash,'SOURCE_COMPLETE_UNCONFIRMED');phaseResults.push({phase,hash:hash(data)});return {status:'active',resultHash:hash(data),phaseResults};
  }
 }
 throw new Error('SOURCE_COMPLETE_UNCONFIRMED');
}
module.exports={validatePermit,verifyPod,POD_SCRIPT,request,statusResult,observe,execute};
