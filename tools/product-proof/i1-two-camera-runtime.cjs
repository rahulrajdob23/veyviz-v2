'use strict';
const fs=require('node:fs'),https=require('node:https'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const core=require('./i1-two-camera-core.cjs');
const ENDPOINT='https://ingest-staging.veyviz.com/ingest-api/api/topology/measurement-frames/v2';
const fail=code=>{const e=new Error(code);e.code=code;throw e;};
function protectedPath(file){return typeof file==='string'&&path.win32.isAbsolute(file)&&/^C:[\\/]secure[\\/]/i.test(file)&&!/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(file);}
function validateRuntime(c){
 if(!c||c.endpoint!==ENDPOINT||!protectedPath(c.manifestPath)||!protectedPath(c.statePath)||!protectedPath(c.commandPath)||!protectedPath(c.stopPath)||!protectedPath(c.certificatePath)||!protectedPath(c.encryptedKeyPath)||!protectedPath(c.passphraseDpapiPath))fail('runtime_scope_invalid');
 if(new Set([c.manifestPath,c.statePath,c.commandPath,c.stopPath,c.certificatePath,c.encryptedKeyPath,c.passphraseDpapiPath].map(p=>path.win32.normalize(p).toLowerCase())).size!==7)fail('runtime_paths_overlap');return c;
}
function writeState(file,state){
 const tmp=file+'.tmp';fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(tmp,JSON.stringify(state,null,2),{mode:0o600});
 for(let i=0;i<8;i++){try{fs.renameSync(tmp,file);return;}catch(e){if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(e.code)||i===7)fail('state_rename_failed');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Math.min(25*2**i,250));}}
}
function readDpapi(file){
 if(process.platform!=='win32')fail('windows_dpapi_required');const literal=file.replaceAll("'","''");
 const script=`$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[IO.File]::ReadAllBytes('${literal}');$c=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::OpenStandardOutput().Write($c,0,$c.Length)`;
 try{return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:10000});}catch{fail('protected_secret_unavailable');}
}
function acquireLock(file){
 try{const fd=fs.openSync(file,'wx',0o600);fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd);}catch(e){if(e.code!=='EEXIST')throw e;const pid=Number(fs.readFileSync(file,'utf8'));if(!Number.isInteger(pid)||pid<1)fail('lock_invalid');try{process.kill(pid,0);fail('sender_already_running');}catch(probe){if(probe.code!=='ESRCH')throw probe;}fs.unlinkSync(file);return acquireLock(file);}
 return ()=>{if(fs.existsSync(file)&&fs.readFileSync(file,'utf8')===String(process.pid))fs.unlinkSync(file);};
}
function requestFrame(endpoint,credentials,body,transport=https){
 if(endpoint!==ENDPOINT)fail('endpoint_invalid');const data=Buffer.from(body);
 return new Promise((resolve,reject)=>{
  const request=transport.request(endpoint,{method:'POST',cert:credentials.cert,key:credentials.key,passphrase:credentials.passphrase,rejectUnauthorized:true,minVersion:'TLSv1.2',headers:{'content-type':'application/json','content-length':data.length}},response=>{
   const chunks=[];let size=0;response.on('data',chunk=>{size+=chunk.length;if(size>65536){response.destroy();reject(Object.assign(new Error('response_invalid'),{code:'response_invalid'}));}else chunks.push(chunk);});response.on('error',reject);response.on('end',()=>{
    if(response.statusCode<200||response.statusCode>=300)return reject(Object.assign(new Error('owner_http_rejected'),{code:'owner_http_rejected'}));try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{reject(Object.assign(new Error('response_invalid'),{code:'response_invalid'}));}
   });
  });request.setTimeout(20000,()=>request.destroy(Object.assign(new Error('timeout'),{code:'ETIMEDOUT'})));request.on('error',reject);request.end(data);
 });
}
async function main(){
 const i=process.argv.indexOf('--config');if(i<0||!process.argv[i+1]||!protectedPath(process.argv[i+1]))fail('config_required');const cfg=validateRuntime(JSON.parse(fs.readFileSync(process.argv[i+1],'utf8'))),manifest=core.validateManifest(JSON.parse(fs.readFileSync(cfg.manifestPath,'utf8')));
 const cert=fs.readFileSync(cfg.certificatePath),key=fs.readFileSync(cfg.encryptedKeyPath);if(!key.toString('utf8').includes('BEGIN ENCRYPTED PRIVATE KEY'))fail('encrypted_key_required');const certificate=new crypto.X509Certificate(cert);if(Date.parse(certificate.validTo)<Date.parse(manifest.expiresAt))fail('certificate_window_invalid');
 const credentials={cert,key,passphrase:readDpapi(cfg.passphraseDpapiPath).toString('utf8')},unlock=acquireLock(cfg.statePath+'.lock');let stopped=false;process.on('SIGINT',()=>{stopped=true});process.on('SIGTERM',()=>{stopped=true});
 try{
  let state=fs.existsSync(cfg.statePath)?core.validateState(manifest,JSON.parse(fs.readFileSync(cfg.statePath,'utf8'))):core.initialState(manifest);writeState(cfg.statePath,state);
  console.log(JSON.stringify({kind:'i1-fixture-started',runId:manifest.runId,expiresAt:manifest.expiresAt,simulated:true}));
  while(!stopped&&Date.now()<Date.parse(manifest.expiresAt)){
   if(fs.existsSync(cfg.stopPath)){stopped=true;break;}
   if(!fs.existsSync(cfg.commandPath)){await new Promise(r=>setTimeout(r,250));continue;}
   const command=JSON.parse(fs.readFileSync(cfg.commandPath,'utf8'));if(!command||Object.keys(command).sort().join(',')!=='step'||typeof command.step!=='string')fail('command_invalid');
   if(state.completed[command.step]){fs.unlinkSync(cfg.commandPath);continue;}
   const pending=core.prepare(manifest,state,command.step,Date.now());writeState(cfg.statePath,state);
   const reply=await requestFrame(cfg.endpoint,credentials,pending.body);core.acknowledge(manifest,state,reply,Date.now());writeState(cfg.statePath,state);fs.unlinkSync(cfg.commandPath);
   console.log(JSON.stringify({kind:'i1-fixture-step-acknowledged',runId:manifest.runId,step:pending.step,eventId:state.completed[pending.step].eventId,result:state.completed[pending.step].ownerResult,simulated:true}));
  }
  console.log(JSON.stringify({kind:'i1-fixture-stopped',runId:manifest.runId,reason:stopped?'operator_stop':'window_expired',pendingRetained:!!state.pending,simulated:true}));
 }finally{unlock();credentials.passphrase='';}
}
module.exports={ENDPOINT,validateRuntime,protectedPath,requestFrame,writeState,acquireLock};
if(require.main===module)main().catch(e=>{console.error(JSON.stringify({kind:'i1-fixture-failed',reason:/^[a-z_]+$/.test(e?.code||'')?e.code:'transport_or_runtime_failed',pendingRetained:true,simulated:true}));process.exitCode=1});
