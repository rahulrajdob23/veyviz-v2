'use strict';
// INPUT is prepended by the Cloud control. Only maintained native owner commands.
require('reflect-metadata');
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {firstValueFrom,timeout}=require('rxjs');
const {createInternalTcpClient}=require('/app/dist/common/internal-tcp-client.js');
const {resolveSecretEnvValue}=require('@veyviz/shared/dist/config/secret-env');
const token=resolveSecretEnvValue({fileKeys:['INTERNAL_SERVICE_TOKEN_FILE'],valueKeys:['INTERNAL_SERVICE_TOKEN'],readFile:p=>fs.readFileSync(p,'utf8')});
const tenantId='gated-community',siteId='stg133-20261010-r01-a1',foreignSite='stg133-20261010-r01-a2';
const A=siteId+'-camera01',B=siteId+'-camera02',agent=siteId+'-agent',zone=siteId+'-zone01';
const hash=x=>crypto.createHash('sha256').update(typeof x==='string'||Buffer.isBuffer(x)?x:JSON.stringify(x)).digest('hex');
const clients=new Map(),records=[];
const emit=x=>console.log(JSON.stringify(x));
function client(service){if(!clients.has(service)){const prefix={lpr:'LPR',recordings:'RECORDINGS',topology:'TOPOLOGY',analytics:'ANALYTICS'}[service];clients.set(service,createInternalTcpClient({hostEnvKeys:[prefix+'_SERVICE_HOST',prefix+'_HOST'],portEnvKeys:[prefix+'_SERVICE_PORT',prefix+'_PORT'],defaultHost:service+'-service'}));}return clients.get(service);}
async function rpc(service,cmd,body){assert(token,'EXISTING_INTERNAL_TOKEN_REQUIRED');const request={tenantId,...body};try{const result=await firstValueFrom(client(service).send({cmd},{...request,internalToken:token}).pipe(timeout(20000)));emit({kind:'owner-command-receipt',cmd,requestSha256:hash(request),responseSha256:hash(result),success:true});return result;}catch(e){emit({kind:'owner-command-receipt',cmd,requestSha256:hash(request),success:false,statusCode:e.status??e.statusCode??e.getStatus?.()??null,errorClass:e.name??'RpcError'});throw e;}}
function data(v){return v?.data??v;}
function rows(v){const r=data(v);return Array.isArray(r)?r:Array.isArray(r?.items)?r.items:Array.isArray(r?.cameras)?r.cameras:[];}
const scope={tenantId,siteId,cameraIds:[A,B],allowedCameraIds:[A,B],from:INPUT.base,to:INPUT.base+100000};
function liveSafe(v){return rows(v).filter(x=>[A,B,INPUT.missingCameraId].includes(x.id??x.cameraId)).map(x=>({id:x.id??x.cameraId,siteId:x.siteId??x.site,status:x.status,healthState:x.healthState,updatedAt:x.updatedAt,lastFrameAt:x.lastFrameAt}));}
async function admission(){
 let prior;
 try{const value=data(await rpc('lpr','lpr.visit_session',{id:'http-lpr:6c4cddccd88ecf77ae072bd4806be32770c5db3a58f4be6ef082ccf7be6338d4',allowedCameraIds:['n100-edge-replay-lpr'],allowedWatchlistCameraIds:[],allowedVisitorLogCameraIds:[],allowedAlertCameraIds:[],allowedRecordingCameraIds:[]}));assert(value&&value.id,'UNCERTAIN_VISIT_REPLY_NOT_EXPLICIT');prior={state:'committed',id:value.id,cameraId:value.cameraId,siteId:value.siteId,detectionCount:value.detectionCount};}
 catch(e){const status=e.status??e.statusCode??e.getStatus?.();if(status!==404)throw e;prior={state:'explicit404_absent',resendAuthorized:false};}
 emit({kind:'prior-uncertain-ingest-reconciliation',...prior});
 const registry=rows(await rpc('topology','cameras.registry',{}));
 const owned=registry.filter(x=>[siteId,foreignSite].includes(x.siteId??x.site));
 emit({kind:'actual-owned-topology',cameras:owned.map(x=>({id:x.id,cameraId:x.cameraId,agentId:x.agentId,siteId:x.siteId??x.site,zoneId:x.zoneId}))});
 for(const id of [A,B])assert(owned.some(x=>x.id===id&&(x.siteId??x.site)===siteId),'OWNED_CAMERA_CANONICAL_SCOPE_NOT_PROVEN');
 if(INPUT.phase!=='admit')assert(owned.some(x=>x.id===INPUT.missingCameraId&&(x.siteId??x.site)===foreignSite),'ACTUAL_FOREIGN_SITE_CAMERA_REQUIRED');
 const candidates=rows(await rpc('lpr','lpr.visit_sessions',{siteId,allowedCameraIds:[A,B],page:1,limit:100})).filter(x=>String(x.plateText??'').startsWith('RPT20261020')||String(x.sourceEventId??'').startsWith('reports-source-20261020'));
 emit({kind:'owned-synthetic-visit-candidates',visits:candidates.map(x=>({id:x.id,cameraId:x.cameraId,siteId:x.siteId,entryAt:x.entryAt,disposition:x.disposition,operatorActions:x.operatorActions}))});
 const live=await rpc('analytics','live.cameras',{siteId});emit({kind:'actual-health-before',states:liveSafe(live),capturedAt:new Date().toISOString()});
 return {owned,live};
}
async function upload(id,camera,bytes){
 const reservation=await rpc('recordings','recordings.media_upload_url',{body:{recordingId:id,camera:{id:camera},fileName:id+'.mp4',contentType:'video/mp4',ttlSeconds:300}}),u=data(reservation);
 assert(u?.bucket&&u.objectKey?.startsWith('tenants/'+tenantId+'/recordings/'+camera+'/'+id+'/')&&u.method==='PUT','OWNER_UPLOAD_REFERENCE_SCOPE_INVALID');
 if(bytes){const response=await fetch(u.uploadUrl,{method:'PUT',headers:{'Content-Type':'video/mp4'},body:bytes,redirect:'error',signal:AbortSignal.timeout(25000)});assert(response.ok,'NORMAL_SIGNED_PUT_FAILED');emit({kind:'private-media-upload',recordingId:id,bytes:bytes.length,sha256:hash(bytes),status:response.status});}
 return {bucket:u.bucket,objectKey:u.objectKey,...(bytes?{sizeBytes:bytes.length}:{})};
}
async function ingest(label,camera,start,end,present,foreign=false){
 const id=INPUT.prefix+'-o2-'+label,bytes=present?Buffer.from(INPUT[end-start===40000?'media40Base64':'media20Base64'],'base64'):null;
 const media=await upload(id,camera,bytes),body={recordingId:id,camera:{id:camera},site:{id:foreign?foreignSite:siteId},floor:{id:foreign?foreignSite+'-agent':agent},zone:{id:foreign?foreignSite+'-zone01':zone},time:{start:INPUT.base+start,end:INPUT.base+end},media:{...media,durationSeconds:(end-start)/1000},metadata:{synthetic:true,fixturePrefix:INPUT.prefix,acceptanceOracle:'O2'}};
 const result=await rpc('recordings','recordings.ingest',{body});assert.equal(data(result)?.id,id,'RECORDING_OWNER_RETURNED_DIFFERENT_ID');
 records.push({id,cameraId:camera,siteId:body.site.id,start:body.time.start,end:body.time.end,present,requestSha256:hash(body)});emit({kind:'actual-recording-created',...records.at(-1)});return body;
}
async function summary(expected){const actual=await rpc('recordings','recordings.report_summary',scope);for(const [id,indexed,available]of expected){assert.equal(actual.indexed.cameras.find(x=>x.cameraId===id)?.durationMs,indexed,'INDEXED_UNION_DIFFERS_FROM_ORACLE');assert.equal(actual.mediaAvailable.cameras.find(x=>x.cameraId===id)?.durationMs,available,'MEDIA_UNION_DIFFERS_FROM_ORACLE');}emit({kind:'actual-o2-summary',scope,actual,independentExpected:expected});}
(async()=>{try{
 assert.equal(INPUT.tenantId??tenantId,tenantId);assert(['admit','initial','aged','gapfill','readback'].includes(INPUT.phase),'PHASE_REQUIRED');assert(Date.parse(INPUT.expiresAt)>Date.now(),'INPUT_EXPIRED');assert(/^reports-source-20261020-[a-z0-9-]+$/.test(INPUT.prefix),'OWNED_PREFIX_REQUIRED');assert(Number.isSafeInteger(INPUT.base)&&INPUT.base>0&&INPUT.base+120000<Date.now(),'PAST_FIXED_O2_BASE_REQUIRED');
 const before=await admission();
 if(['initial','gapfill'].includes(INPUT.phase)){
  assert.equal(INPUT.acknowledgeOrdinaryFixtureWrites,true,'ROOT_WRITE_ACK_REQUIRED');assert.deepEqual([...INPUT.quietCameraIds].sort(),[A,B].sort(),'EXACT_QUIET_CAMERA_ACK_REQUIRED');assert(INPUT.media40Base64&&INPUT.media20Base64,'PROBED_MEDIA_BYTES_REQUIRED');
  if(INPUT.phase==='initial'){
   const empty=await rpc('recordings','recordings.report_summary',scope);assert.equal(empty.indexed.segments,0,'O2_WINDOW_ALREADY_OCCUPIED');
   if(INPUT.seedLpr){assert.equal(INPUT.lprSeedNoSendApproved,true,'LPR_SEED_NO_SEND_ACK_REQUIRED');for(const [label,cameraId,delta]of [['a',A,1000],['b',B,2000]]){const sourceEventId=INPUT.prefix+'-lpr-'+label;const result=await rpc('lpr','lpr.recognitions.ingest',{body:{sourceEventId,timestamp:INPUT.base+delta,cameraId,agentId:agent,siteId,zoneId:zone,plateText:label==='a'?'RPT20261020C':'RPT20261020D',confidence:1,direction:'inbound',metadata:{synthetic:true,fixturePrefix:INPUT.prefix}}});emit({kind:'synthetic-recognition-owner-result',sourceEventId,result});}}
   await ingest('a1',A,0,40000,true);await ingest('a2',A,20000,60000,true);const missing=await ingest('a3-missing',A,80000,120000,false);await ingest('b1',B,10000,30000,true);await ingest('foreign-site',INPUT.missingCameraId,0,40000,true,true);
   let refused=false;try{await rpc('recordings','recordings.ingest',{body:{...missing,recordingId:INPUT.prefix+'-o2-wrong-site',site:{id:foreignSite}}});}catch(e){refused=[400,403,404,409].includes(e.status??e.statusCode??e.getStatus?.());}assert(refused,'FOREIGN_SITE_SCOPE_WAS_NOT_REFUSED');
   await summary([[A,80000,60000],[B,20000,20000]]);
   for(const [cameraId,status,dated]of [[A,'online',true],[B,'degraded',false]]){const body={tenantId,cameraId,agentId:agent,status,fps:dated?5:0,alertsInLastMin:0,streamRuntime:{sdRunning:dated,healthState:dated?'streaming':'stream_fault'},...(dated?{lastFrameAt:new Date().toISOString()}: {})};const result=await rpc('analytics','live_state.upsert',{body});emit({kind:'actual-health-write-readback',cameraId,result});}
  }else{assert(INPUT.initialFrozenReportId&&INPUT.initialFrozenReportSha256,'INITIAL_FROZEN_REPORT_EVIDENCE_REQUIRED');await summary([[A,80000,60000],[B,20000,20000]]);await ingest('a4-gapfill',A,60000,80000,true);await summary([[A,100000,80000],[B,20000,20000]]);}
 }
 const after=await rpc('analytics','live.cameras',{siteId});emit({kind:'actual-health-after',states:liveSafe(after),capturedAt:new Date().toISOString(),reportsFreshnessClaim:false});
 emit({kind:'source-remaining-phase-complete',phase:INPUT.phase,complete:true,reportsGenerated:0,humanDecisions:0,fixtureRecords:records});
}catch(e){emit({kind:'source-remaining-phase-complete',phase:INPUT.phase,complete:false,errorClass:e.name??'Error',failureCode:/^[A-Z0-9_]+$/.test(e.message??'')?e.message:'OWNER_REQUEST_FAILED_STOP_NO_RETRY',unknownCommitMustBeReadBeforeRetry:true});process.exitCode=1;}finally{for(const c of clients.values())await c.close();}})();
