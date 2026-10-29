'use strict';

// One labelled replay through the external service-client contract; no admin or internal-token path.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const TARGET = Object.freeze({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',agentId:'kgf-studio',zoneId:'kgf-studio-entrance'});
const ID = 'gated-demo-floor-entrance-20261029-v1';
const SHA = 'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f';
const BASE = 'https://ingest-staging.veyviz.com/ingest-api/api/media/recordings';
const CLIP = path.resolve(__dirname,'../../../artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4');
let stage = 'configuration';
function requireCondition(ok,code) { if(!ok)throw Object.assign(new Error(code),{safeCode:code}); }
function privatePath(file) {
  requireCondition(typeof file==='string' && path.win32.isAbsolute(file) && /^C:[\\/]secure[\\/]/i.test(file) && !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(file),'protected_path_required');
  return file;
}
function validateConfig(config) {
  for(const [key,value] of Object.entries(TARGET))requireCondition(config?.[key]===value,'recording_scope_changed');
  requireCondition(config.clientId==='gated-local-mock-20261029','dedicated_client_changed');
  for(const key of ['certificatePath','encryptedKeyPath','keyPassphraseDpapiPath'])privatePath(config[key]);
  return config;
}
function readPassphrase(file) {
  requireCondition(process.platform==='win32','windows_dpapi_required');
  const literal=privatePath(file).replaceAll("'","''");
  const script=`$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[IO.File]::ReadAllBytes('${literal}');$c=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::OpenStandardOutput().Write($c,0,$c.Length)`;
  try{return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:10000});}
  catch{throw Object.assign(new Error('protected_secret_unavailable'),{safeCode:'protected_secret_unavailable'});}
}
function validateUpload(upload) {
  requireCondition(upload && upload.method==='PUT' && typeof upload.bucket==='string' && /^[a-z0-9][a-z0-9._-]+$/.test(upload.bucket),'upload_decision_invalid');
  requireCondition(typeof upload.objectKey==='string' && upload.objectKey.startsWith(`tenants/${TARGET.tenantId}/recordings/${TARGET.registryId}/${ID}/`) && !upload.objectKey.split('/').some(x=>x==='..'||x==='.'),'upload_scope_changed');
  let url;try{url=new URL(upload.uploadUrl);}catch{requireCondition(false,'upload_url_invalid');}
  requireCondition(url.protocol==='https:' && !url.port && !url.username && !url.password && !url.hash,'upload_url_invalid');
  const expected=url.hostname==='storage.googleapis.com'?`/${upload.bucket}/${upload.objectKey}`:url.hostname===`${upload.bucket}.storage.googleapis.com`?`/${upload.objectKey}`:null;
  requireCondition(expected && decodeURIComponent(url.pathname)===expected,'upload_destination_changed');
  requireCondition(upload.headers && Object.keys(upload.headers).length===1 && upload.headers['Content-Type']==='video/mp4','upload_headers_changed');
  return url;
}
function request(url,method,bytes,headers,credentials) {
  return new Promise((resolve,reject)=>{
    const options={method,minVersion:'TLSv1.2',rejectUnauthorized:true,headers:{...headers,'content-length':bytes.length},...(credentials||{})};
    const req=https.request(url,options,res=>{
      const chunks=[];let size=0;
      res.on('data',chunk=>{size+=chunk.length;if(size>65536)res.destroy(Object.assign(new Error('response_too_large'),{safeCode:'response_too_large'}));else chunks.push(chunk);});
      res.on('error',reject);
      res.on('end',()=>{
        if(res.statusCode<200||res.statusCode>=300)return reject(Object.assign(new Error('external_http_rejected'),{safeCode:'external_http_rejected',httpStatus:res.statusCode}));
        resolve({status:res.statusCode,bytes:Buffer.concat(chunks)});
      });
    });
    req.setTimeout(90000,()=>req.destroy(Object.assign(new Error('external_request_timeout'),{safeCode:'external_request_timeout'})));
    req.on('error',reject);req.end(bytes);
  });
}
async function postJson(url,body,credentials) {
  const response=await request(url,'POST',Buffer.from(JSON.stringify(body)),{'content-type':'application/json'},credentials);
  try{return {status:response.status,body:JSON.parse(response.bytes.toString('utf8'))};}
  catch{requireCondition(false,'owner_reply_invalid');}
}
function metadata(upload,recordingStart,size) {
  return {recordingId:ID,camera:{id:TARGET.registryId,name:'Floor Entrance'},site:{id:TARGET.siteId,name:'Aluva'},floor:{id:TARGET.agentId,name:'pi-box-floor'},zone:{id:TARGET.zoneId,name:'Entrance'},time:{start:recordingStart,end:recordingStart+16467},media:{bucket:upload.bucket,objectKey:upload.objectKey,sizeBytes:size,durationSeconds:16.466667},metadata:{label:'SIMULATED LOCAL FEED - Floor Entrance replay',synthetic:true,sourceClipSha256:SHA,physicalCameraEvidence:false}};
}
function selfCheck() {
  const config={...TARGET,clientId:'gated-local-mock-20261029',certificatePath:'C:/secure/mock/client.crt.pem',encryptedKeyPath:'C:/secure/mock/client.key.pem',keyPassphraseDpapiPath:'C:/secure/mock/passphrase.dpapi'};
  validateConfig(config);
  assert.throws(()=>validateConfig({...config,tenantId:'foreign'}));
  assert.throws(()=>validateConfig({...config,registryId:'cam-05'}));
  assert.throws(()=>validateConfig({...config,encryptedKeyPath:'C:/public/key.pem'}));
  const upload={method:'PUT',bucket:'test-bucket',objectKey:`tenants/gated-community/recordings/kgf-studio-cam-05/${ID}/clip.mp4`,headers:{'Content-Type':'video/mp4'}};
  upload.uploadUrl=`https://storage.googleapis.com/${upload.bucket}/${upload.objectKey}?signature=not-a-real-secret`;
  validateUpload(upload);
  assert.throws(()=>validateUpload({...upload,uploadUrl:'https://foreign.example/clip.mp4'}));
  assert.throws(()=>validateUpload({...upload,objectKey:upload.objectKey.replace('gated-community','foreign')}));
  assert.throws(()=>validateUpload({...upload,headers:{...upload.headers,Authorization:'forbidden'}}));
  assert.equal(metadata(upload,1000,4392489).time.end,17467);
  console.log(JSON.stringify({kind:'recording-uploader-contract-check',passed:true,networkRequests:0}));
}
async function main() {
  if(process.argv.length===3&&process.argv[2]==='--self-check')return selfCheck();
  requireCondition(process.argv.length===4,'usage_config_path_and_recording_start_ms_required');
  const config=validateConfig(JSON.parse(fs.readFileSync(privatePath(process.argv[2]),'utf8').replace(/^\uFEFF/,'')));
  const recordingStart=Number(process.argv[3]);
  requireCondition(Number.isSafeInteger(recordingStart)&&recordingStart>0&&recordingStart+16467<=Date.now(),'recording_time_invalid');
  stage='verify_existing_clip';
  const bytes=fs.readFileSync(CLIP);
  requireCondition(bytes.length===4392489 && crypto.createHash('sha256').update(bytes).digest('hex')===SHA,'clip_bytes_changed');
  stage='load_service_client_certificate';
  const cert=fs.readFileSync(config.certificatePath),key=fs.readFileSync(config.encryptedKeyPath),leaf=new crypto.X509Certificate(cert);
  requireCondition(leaf.subjectAltName?.split(',').map(x=>x.trim()).includes(`URI:urn:veyviz:service-client:${TARGET.tenantId}:${config.clientId}`),'certificate_identity_changed');
  requireCondition(Date.parse(leaf.validFrom)<=Date.now() && Date.parse(leaf.validTo)>Date.now()+300000,'certificate_expired_or_near_expiry');
  requireCondition(key.toString('utf8').includes('BEGIN ENCRYPTED PRIVATE KEY'),'encrypted_private_key_required');
  const passphrase=readPassphrase(config.keyPassphraseDpapiPath);
  const credentials={cert,key,passphrase:passphrase.toString('utf8')};
  try {
    stage='request_external_upload_url';
    const uploadReply=await postJson(`${BASE}/upload-url`,{recordingId:ID,camera:{id:TARGET.registryId},floor:{id:TARGET.agentId},fileName:'SIMULATED-LOCAL-Floor-Entrance',contentType:'video/mp4',ttlSeconds:300},credentials);
    const upload=uploadReply.body,url=validateUpload(upload);
    stage='upload_existing_clip';
    // The GCS request never receives the service-client certificate or private key.
    const uploaded=await request(url,'PUT',bytes,upload.headers);
    stage='ingest_external_recording_metadata';
    const receipt=await postJson(BASE,metadata(upload,recordingStart,bytes.length),credentials);
    requireCondition(receipt.body?.id===ID,'recording_receipt_changed');
    console.log(JSON.stringify({kind:'local-recording-indexed',...TARGET,clientId:config.clientId,recordingId:ID,recordingStart,bytes:bytes.length,sha256:SHA,uploadDecisionStatus:uploadReply.status,uploadStatus:uploaded.status,ingestStatus:receipt.status,playbackVerified:false,physicalCameraEvidence:false}));
  } finally {passphrase.fill(0);key.fill(0);credentials.passphrase=undefined;}
}
module.exports={TARGET,ID,SHA,validateConfig,validateUpload,metadata,selfCheck};
if(require.main===module)main().catch(error=>{console.error(JSON.stringify({kind:'local-recording-upload-failed',stage,reason:error.safeCode||'external_operation_failed',httpStatus:error.httpStatus??null,automaticRetry:false,requiresOperatorReview:true}));process.exitCode=1;});
