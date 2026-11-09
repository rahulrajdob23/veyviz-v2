import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {privateDirectory} from '../deploy/cloud-runtime/linux-custody.mjs';
import {readPrivate,durableState,acquireSenderLock} from './i1-cloud-native-runtime.mjs';

const ORIGIN='https://ingest-staging.veyviz.com',UPLOAD='/ingest-api/api/media/alerts/upload-url',INGEST='/ingest-api/api/media/alerts';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const ref=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(value)&&!['__proto__','prototype','constructor'].includes(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(',');
const privateWrite=(file,bytes)=>{privateDirectory(path.dirname(file));const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}};
const load=file=>JSON.parse(readPrivate(file).toString('utf8'));
function context(cfg,{allowExpired=false}={}){
  assert(process.platform==='linux'&&/^[a-f0-9-]{36}$/.test(process.env.BUILD_ID??'')&&exact(cfg,['buildId','manifestPath','statePath','keyPath','passphrasePath','certificatePath','imagePath']),'runtime_unavailable');
  assert(cfg.buildId===process.env.BUILD_ID,'runtime_unavailable');const directory=`/run/veyviz-private/generic-${cfg.buildId}`;privateDirectory(directory);
  const paths=['manifestPath','statePath','keyPath','passphrasePath','certificatePath','imagePath'].map(key=>cfg[key]);
  assert(paths.every(p=>typeof p==='string'&&path.dirname(p)===directory&&path.resolve(p)===p)&&new Set(paths).size===paths.length,'runtime_unavailable');
  const manifest=load(cfg.manifestPath);assert(exact(manifest,['version','buildId','tenantId','clientId','cameraId','floorId','zoneId','expiresAt','imageSha256','events'])&&manifest.version===1&&manifest.buildId===cfg.buildId&&
    ['tenantId','clientId','cameraId','floorId','zoneId'].every(k=>ref(manifest[k]))&&Number.isSafeInteger(manifest.expiresAt)&&(allowExpired||manifest.expiresAt>Date.now())&&/^[a-f0-9]{64}$/.test(manifest.imageSha256)&&
    Array.isArray(manifest.events)&&manifest.events.length===4&&manifest.events.every(e=>exact(e,['id','type','timestamp'])&&ref(e.id)&&ref(e.type)&&Number.isSafeInteger(e.timestamp)&&e.timestamp>=0&&e.timestamp<=8640000000000000)&&
    new Set(manifest.events.map(e=>e.id)).size===4&&new Set(manifest.events.map(e=>e.type)).size===4,'manifest_unavailable');
  return {directory,manifest,manifestHash:hash(JSON.stringify(manifest)),configHash:hash(JSON.stringify(cfg))};
}
function csrFor(clientId,pair){
  const der=(tag,value)=>{const bytes=Buffer.from(value);let length;if(bytes.length<128)length=Buffer.from([bytes.length]);else{let hex=bytes.length.toString(16);if(hex.length%2)hex='0'+hex;const encoded=Buffer.from(hex,'hex');length=Buffer.concat([Buffer.from([0x80|encoded.length]),encoded]);}return Buffer.concat([Buffer.from([tag]),length,bytes]);};
  const seq=(...v)=>der(0x30,Buffer.concat(v));const info=seq(der(2,Buffer.from([0])),seq(der(0x31,seq(der(6,Buffer.from('550403','hex')),der(0x0c,Buffer.from(clientId))))),pair.publicKey.export({type:'spki',format:'der'}),der(0xa0,Buffer.alloc(0)));
  const signature=crypto.sign('sha256',info,pair.privateKey);assert(crypto.verify('sha256',info,pair.publicKey,signature));const request=seq(info,seq(der(6,Buffer.from('2a864886f70d01010b','hex')),der(5,Buffer.alloc(0))),der(3,Buffer.concat([Buffer.from([0]),signature])));
  return `-----BEGIN CERTIFICATE REQUEST-----\n${request.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE REQUEST-----\n`;
}
export function prepare(cfg){
  const c=context(cfg),enrollment=path.join(c.directory,'enrollment.public.json');assert(!fs.existsSync(enrollment)&&!fs.existsSync(cfg.keyPath)&&!fs.existsSync(cfg.passphrasePath),'enrollment_already_started');
  const pair=crypto.generateKeyPairSync('rsa',{modulusLength:2048}),passphrase=Buffer.from(crypto.randomBytes(48).toString('base64'));
  try{privateWrite(cfg.keyPath,pair.privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase}));privateWrite(cfg.passphrasePath,passphrase);
    const csr=csrFor(c.manifest.clientId,pair),result={version:1,buildId:cfg.buildId,tenantId:c.manifest.tenantId,clientId:c.manifest.clientId,manifestHash:c.manifestHash,configHash:c.configHash,
      publicKeySha256:hash(pair.publicKey.export({type:'spki',format:'der'})),csrSha256:hash(csr),csr};privateWrite(enrollment,JSON.stringify(result));return result;
  }finally{passphrase.fill(0);}
}
export function install(cfg,packet,caFingerprint){
  const c=context(cfg),e=load(path.join(c.directory,'enrollment.public.json')),d=packet?.data;
  const ownerPacket=exact(d,['serial','issuer','tenantId','clientId','csrFingerprint','publicKeyFingerprint','certificatePem','certificateChainPem','fingerprint','validFrom','validTo']);
  const bffPacket=exact(d,['version','tenantId','clientId','csrSha256','certificatePem','certificateChainPem','fingerprint','validFrom','validTo']);
  assert(exact(packet,['data'])&&(ownerPacket||bffPacket)&&
    (ownerPacket?typeof d.serial==='string'&&d.serial.length>0&&typeof d.issuer==='string'&&d.issuer.length>0&&d.csrFingerprint===e.csrSha256&&d.publicKeyFingerprint===e.publicKeySha256:
      d.version===1&&d.csrSha256===e.csrSha256)&&
    e.manifestHash===c.manifestHash&&e.configHash===c.configHash&&d.tenantId===c.manifest.tenantId&&d.clientId===c.manifest.clientId&&
    /^[a-f0-9]{64}$/.test(caFingerprint)&&Array.isArray(d.certificateChainPem)&&d.certificateChainPem.length===1,'certificate_unavailable');
  const leaf=new crypto.X509Certificate(d.certificatePem),ca=new crypto.X509Certificate(d.certificateChainPem[0]);
  const sans=(leaf.subjectAltName??'').split(/,\s*/).filter(x=>/^URI:urn:veyviz:(device|service-client):/.test(x));
  const ownerFrom=Date.parse(d.validFrom),ownerTo=Date.parse(d.validTo);
  assert(Number.isFinite(ownerFrom)&&Number.isFinite(ownerTo)&&Math.floor(ownerFrom/1000)*1000===Date.parse(leaf.validFrom)&&Math.floor(ownerTo/1000)*1000===Date.parse(leaf.validTo)&&
    hash(ca.raw)===caFingerprint&&ca.ca&&!leaf.ca&&leaf.checkIssued(ca)&&leaf.verify(ca.publicKey)&&sans.length===1&&sans[0]===`URI:urn:veyviz:service-client:${d.tenantId}:${d.clientId}`&&
    leaf.keyUsage?.includes('1.3.6.1.5.5.7.3.2')&&hash(leaf.raw)===d.fingerprint&&
    Date.parse(leaf.validFrom)<=Date.now()&&Date.parse(leaf.validTo)>=c.manifest.expiresAt&&Date.parse(ca.validFrom)<=Date.now()&&Date.parse(ca.validTo)>=c.manifest.expiresAt,'certificate_unavailable');
  const key=readPrivate(cfg.keyPath),pass=readPrivate(cfg.passphrasePath);try{const spki=crypto.createPublicKey(crypto.createPrivateKey({key,passphrase:pass})).export({type:'spki',format:'der'});
    assert(hash(spki)===e.publicKeySha256&&hash(leaf.publicKey.export({type:'spki',format:'der'}))===e.publicKeySha256,'certificate_unavailable');
  }finally{key.fill(0);pass.fill(0);}
  const certificate=Buffer.from([d.certificatePem,...d.certificateChainPem].join('\n'));privateWrite(cfg.certificatePath,certificate);
  privateWrite(path.join(c.directory,'certificate.public-receipt.json'),JSON.stringify({version:1,manifestHash:c.manifestHash,configHash:c.configHash,certificateSha256:hash(certificate),caFingerprint,packet}));
}
function request(url,options,body){return new Promise((resolve,reject)=>{const req=https.request(url,options,res=>{const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>65536){res.destroy();reject(new Error('response_unavailable'));}else chunks.push(chunk);});res.on('error',reject);res.on('end',()=>{if(!res.statusCode||res.statusCode<200||res.statusCode>=300)return reject(new Error('owner_not_acknowledged'));resolve(Buffer.concat(chunks));});});req.setTimeout(20000,()=>req.destroy(new Error('request_timeout')));req.on('error',reject);req.end(body);});}
/** Exactly one non-replayable mock event per invocation; any interrupted step remains held. */
async function sendUnlocked(cfg,index,requestFn,replayAcknowledged=false){
  const c=context(cfg);assert(Number.isInteger(index)&&index>=0&&index<c.manifest.events.length,'event_unavailable');const event=c.manifest.events[index];
  const state=fs.existsSync(cfg.statePath)?load(cfg.statePath):{version:1,manifestHash:c.manifestHash,completed:{}};
  assert(state.version===1&&state.manifestHash===c.manifestHash&&!state.pending&&state.completed&&typeof state.completed==='object','pending_outcome_requires_owner_review');
  const completed=Object.hasOwn(state.completed,event.id)?state.completed[event.id]:undefined;
  if(completed&&!replayAcknowledged)return {eventId:event.id,status:'already_acknowledged',simulated:true};
  if(replayAcknowledged){
    assert(completed&&typeof completed==='object'&&!completed.replay&&typeof completed.ackHash==='string'&&/^[a-f0-9]{64}$/.test(completed.ackHash)&&
      typeof completed.grantId==='string'&&/^[0-9a-f-]{36}$/.test(completed.grantId),'acknowledged_replay_unavailable');
    const expected={alertId:event.id,type:event.type,timestamp:event.timestamp,camera:{id:c.manifest.cameraId},floor:{id:c.manifest.floorId},zone:{id:c.manifest.zoneId},snapshot:{uploadGrantId:completed.grantId}};
    assert(completed.inputHash===hash(JSON.stringify(expected))&&JSON.stringify(completed.ingestBody)===JSON.stringify(expected),'acknowledged_replay_unavailable');
  }
  let image,key,pass,tls;
  try{
    image=readPrivate(cfg.imagePath,1024*1024);assert(image.length>=4&&image[0]===0xff&&image[1]===0xd8&&image.at(-2)===0xff&&image.at(-1)===0xd9&&hash(image)===c.manifest.imageSha256,'image_unavailable');
    key=readPrivate(cfg.keyPath);pass=readPrivate(cfg.passphrasePath);const cert=readPrivate(cfg.certificatePath),receipt=load(path.join(c.directory,'certificate.public-receipt.json'));
    assert(receipt.manifestHash===c.manifestHash&&receipt.configHash===c.configHash&&receipt.certificateSha256===hash(cert),'certificate_unavailable');
    tls={cert,key,passphrase:pass.toString('utf8'),rejectUnauthorized:true,minVersion:'TLSv1.2'};
    const post=async(route,value)=>{const data=Buffer.from(JSON.stringify(value));return JSON.parse((await requestFn(ORIGIN+route,{...tls,method:'POST',headers:{'content-type':'application/json','content-length':data.length}},data)).toString('utf8'));};
    if(replayAcknowledged){
      state.pending={eventId:event.id,phase:'replay_pending',inputHash:completed.inputHash};durableState(cfg.statePath,state);
      const replayAck=await post(INGEST,completed.ingestBody);assert(replayAck&&replayAck.id===event.id,'replay_ack_unavailable');
      completed.replay={inputHash:completed.inputHash,ackHash:hash(JSON.stringify(replayAck))};delete state.pending;durableState(cfg.statePath,state);
      return {eventId:event.id,status:'replay_acknowledged',simulated:true};
    }
    state.pending={eventId:event.id,phase:'grant_pending'};durableState(cfg.statePath,state);
    const md5Base64=crypto.createHash('md5').update(image).digest('base64');
    const grant=await post(UPLOAD,{alertId:event.id,camera:{id:c.manifest.cameraId},kind:'snapshot',contentType:'image/jpeg',sizeBytes:image.length,md5Base64});
    assert(typeof grant.uploadGrantId==='string'&&/^[0-9a-f-]{36}$/.test(grant.uploadGrantId)&&grant.method==='PUT'&&typeof grant.uploadUrl==='string','grant_unavailable');
    const target=new URL(grant.uploadUrl);assert(target.protocol==='https:'&&target.hostname==='storage.googleapis.com'&&(!target.port||target.port==='443')&&!target.username&&!target.password&&!target.hash&&target.searchParams.get('upload_id')&&
      Number.isSafeInteger(grant.expiresAt)&&grant.expiresAt>Date.now()&&grant.headers&&typeof grant.headers==='object'&&!Array.isArray(grant.headers),'native_gcs_grant_unavailable');
    const headers=Object.fromEntries(Object.entries(grant.headers).map(([k,v])=>[k.toLowerCase(),v]));
    assert(Object.keys(headers).length===Object.keys(grant.headers).length&&exact(headers,['content-type','content-length','content-md5','content-range'])&&
      headers['content-type']==='image/jpeg'&&headers['content-length']===String(image.length)&&headers['content-md5']===md5Base64&&
      headers['content-range']===`bytes 0-${image.length-1}/${image.length}`,'native_gcs_grant_unavailable');
    state.pending={eventId:event.id,phase:'upload_pending',grantId:grant.uploadGrantId};durableState(cfg.statePath,state);
    await requestFn(target,{method:'PUT',rejectUnauthorized:true,minVersion:'TLSv1.2',headers:grant.headers},image);
    const ingestBody={alertId:event.id,type:event.type,timestamp:event.timestamp,camera:{id:c.manifest.cameraId},floor:{id:c.manifest.floorId},zone:{id:c.manifest.zoneId},snapshot:{uploadGrantId:grant.uploadGrantId}};
    const inputHash=hash(JSON.stringify(ingestBody));
    state.pending={eventId:event.id,phase:'ingest_pending',grantId:grant.uploadGrantId,inputHash,ingestBody};durableState(cfg.statePath,state);
    const ack=await post(INGEST,ingestBody);
    assert(ack&&ack.id===event.id,'ingest_ack_unavailable');state.completed[event.id]={eventId:event.id,grantId:grant.uploadGrantId,inputHash,ingestBody,ackHash:hash(JSON.stringify(ack))};delete state.pending;durableState(cfg.statePath,state);
    return {eventId:event.id,status:'acknowledged',simulated:true};
  }finally{if(tls)tls.passphrase='';key?.fill(0);pass?.fill(0);image?.fill(0);}
}
export async function send(cfg,index,{requestFn=request,replayAcknowledged=false}={}){context(cfg);assert(typeof replayAcknowledged==='boolean','event_unavailable');const unlock=acquireSenderLock(cfg.statePath+'.lock');try{return await sendUnlocked(cfg,index,requestFn,replayAcknowledged);}finally{unlock();}}
/** Removes only the same-job credential files; owner revocation and retained journal are separate obligations. */
export function destroyCredentials(cfg){
  context(cfg,{allowExpired:true});const unlock=acquireSenderLock(cfg.statePath+'.lock');try{
    const stat=file=>{try{return fs.lstatSync(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}};
    const files=[cfg.keyPath,cfg.passphrasePath,cfg.certificatePath],initial=files.map(stat);
    for(const value of initial)if(value)assert(value.isFile()&&!value.isSymbolicLink()&&value.uid===process.getuid()&&value.nlink===1&&(value.mode&0o077)===0,'credential_cleanup_refused');
    for(let i=0;i<files.length;i++)if(initial[i]){const current=stat(files[i]);assert(current&&current.dev===initial[i].dev&&current.ino===initial[i].ino,'credential_cleanup_refused');fs.unlinkSync(files[i]);}
    assert(files.every(file=>stat(file)===null),'credential_cleanup_refused');
    return {credentialsDestroyed:true,certificateRevocation:'not_asserted'};
  }finally{unlock();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const action=process.argv[2],cfg=load(process.argv[3]);let result;
    if(action==='prepare'&&process.argv.length===4)result=prepare(cfg);
    else if(action==='install'&&process.argv.length===6)result=install(cfg,load(process.argv[4]),process.argv[5]);
    else if(action==='destroy-credentials'&&process.argv.length===4)result=destroyCredentials(cfg);
    else if(action==='send'&&process.argv.length===5)result=await send(cfg,Number(process.argv[4]));
    else if(action==='replay-acknowledged'&&process.argv.length===5)result=await send(cfg,Number(process.argv[4]),{replayAcknowledged:true});else throw new Error('action_unavailable');
    if(result!==undefined)process.stdout.write(JSON.stringify(result)+'\n');
  }catch{process.stderr.write('generic_mock_owner_or_transport_unavailable\n');process.exitCode=1;}
}
