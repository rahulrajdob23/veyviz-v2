import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {privateDirectory,identity,sameBirth} from '../deploy/cloud-runtime/linux-custody.mjs';
const require=createRequire(import.meta.url),core=require('./i1-two-camera-core.cjs'),legacy=require('./i1-two-camera-runtime.cjs');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fields=['manifestPath','statePath','commandPath','stopPath','certificatePath','encryptedKeyPath','passphrasePath'];

export function validateRuntime(cfg){
  assert(process.platform==='linux'&&/^[a-f0-9-]{36}$/.test(process.env.BUILD_ID??''),'Cloud Linux build required');
  assert(cfg&&Object.keys(cfg).sort().join(',')===[...fields,'buildId','endpoint'].sort().join(','),'Exact runtime configuration required');
  assert(cfg.buildId===process.env.BUILD_ID&&cfg.endpoint===legacy.ENDPOINT,'Cloud job/endpoint changed');
  const directory=`/run/veyviz-private/i1-${cfg.buildId}`;privateDirectory(directory);
  assert(fields.every(key=>typeof cfg[key]==='string'&&path.dirname(cfg[key])===directory&&path.resolve(cfg[key])===cfg[key]),'Seven private Cloud paths required');
  assert(new Set(fields.map(key=>cfg[key])).size===7,'Runtime paths overlap');return directory;
}
export function readPrivate(file,max=1024*1024){
  privateDirectory(path.dirname(file));const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{const stat=fs.fstatSync(fd);assert(stat.isFile()&&stat.uid===process.getuid()&&stat.nlink===1&&(stat.mode&0o077)===0&&stat.size<=max,'Private file custody required');return fs.readFileSync(fd);}
  finally{fs.closeSync(fd);}
}
function createPrivate(file,bytes){
  privateDirectory(path.dirname(file));const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const directory=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(directory);}finally{fs.closeSync(directory);}
}
export function durableState(file,value){
  const temporary=file+'.'+crypto.randomUUID()+'.tmp';
  try{createPrivate(temporary,JSON.stringify(value));fs.renameSync(temporary,file);const directory=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(directory);}finally{fs.closeSync(directory);}}
  finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
const readJson=file=>JSON.parse(readPrivate(file).toString('utf8'));
function context(cfg){const directory=validateRuntime(cfg),manifest=core.validateManifest(readJson(cfg.manifestPath));assert(Date.parse(manifest.expiresAt)>Date.now(),'Original simulation window expired');return {directory,manifest,configSha256:hash(JSON.stringify(cfg)),manifestSha256:hash(JSON.stringify(manifest))};}

// Same PKCS10 construction as the existing V01 canonical enrollment source, signed by Node.
function csrFor(clientId,pair){
  const der=(tag,value)=>{const bytes=Buffer.from(value);let length;if(bytes.length<128)length=Buffer.from([bytes.length]);else{let hex=bytes.length.toString(16);if(hex.length%2)hex='0'+hex;const encoded=Buffer.from(hex,'hex');length=Buffer.concat([Buffer.from([0x80|encoded.length]),encoded]);}return Buffer.concat([Buffer.from([tag]),length,bytes]);};
  const seq=(...values)=>der(0x30,Buffer.concat(values));
  const info=seq(der(2,Buffer.from([0])),seq(der(0x31,seq(der(6,Buffer.from('550403','hex')),der(0x0c,Buffer.from(clientId))))),pair.publicKey.export({type:'spki',format:'der'}),der(0xa0,Buffer.alloc(0)));
  const signature=crypto.sign('sha256',info,pair.privateKey);assert(crypto.verify('sha256',info,pair.publicKey,signature),'CSR signature failed');
  const request=seq(info,seq(der(6,Buffer.from('2a864886f70d01010b','hex')),der(5,Buffer.alloc(0))),der(3,Buffer.concat([Buffer.from([0]),signature])));
  return `-----BEGIN CERTIFICATE REQUEST-----\n${request.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE REQUEST-----\n`;
}
export function prepareEnrollment(cfg){
  const ctx=context(cfg),file=path.join(ctx.directory,'enrollment.public.json');
  if(fs.existsSync(file)){const retained=readJson(file);assert(retained.configSha256===ctx.configSha256&&retained.manifestSha256===ctx.manifestSha256,'Enrollment context changed');
    const passphrase=readPrivate(cfg.passphrasePath);try{const key=crypto.createPrivateKey({key:readPrivate(cfg.encryptedKeyPath),passphrase});assert(hash(crypto.createPublicKey(key).export({type:'spki',format:'der'}))===retained.publicKeySha256,'Enrollment key changed');return retained;}finally{passphrase.fill(0);}}
  assert(!fs.existsSync(cfg.encryptedKeyPath)&&!fs.existsSync(cfg.passphrasePath),'Partial enrollment retained; never replace its key');
  const pair=crypto.generateKeyPairSync('rsa',{modulusLength:2048}),passphrase=Buffer.from(crypto.randomBytes(48).toString('base64'),'utf8');
  try{
    createPrivate(cfg.encryptedKeyPath,pair.privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase}));createPrivate(cfg.passphrasePath,passphrase);
    const csr=csrFor(ctx.manifest.clientId,pair),result={version:1,buildId:cfg.buildId,runId:ctx.manifest.runId,tenantId:ctx.manifest.tenantId,clientId:ctx.manifest.clientId,
      configSha256:ctx.configSha256,manifestSha256:ctx.manifestSha256,publicKeySha256:hash(pair.publicKey.export({type:'spki',format:'der'})),csrSha256:hash(csr),csr};
    createPrivate(file,JSON.stringify(result));return result;
  }finally{passphrase.fill(0);}
}
function verifiedCertificate(cfg,packet,expectedCaFingerprint){
  const ctx=context(cfg),enrollment=readJson(path.join(ctx.directory,'enrollment.public.json')),data=packet?.data;
  assert(packet&&Object.keys(packet).join(',')==='data','Public-only certificate envelope required');
  assert(enrollment.configSha256===ctx.configSha256&&enrollment.manifestSha256===ctx.manifestSha256,'Enrollment context changed');
  const publicFields=['version','tenantId','clientId','csrSha256','certificatePem','certificateChainPem','fingerprint','validFrom','validTo'];
  assert(data&&Object.keys(data).sort().join(',')===publicFields.sort().join(',')&&data.version===1,'Strict public certificate result required');
  assert(data.tenantId===ctx.manifest.tenantId&&data.clientId===ctx.manifest.clientId&&data.csrSha256===enrollment.csrSha256,'Certificate enrollment scope changed');
  assert(typeof expectedCaFingerprint==='string'&&/^[a-f0-9]{64}$/.test(expectedCaFingerprint),'Separately retained canonical bootstrap CA fingerprint required');
  assert(Array.isArray(data.certificateChainPem)&&data.certificateChainPem.length===1,'Canonical single-owner CA chain required');
  const publicPem=/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----$/;
  assert([data.certificatePem,...data.certificateChainPem].every(pem=>typeof pem==='string'&&pem.length<=65536&&publicPem.test(pem.trim())),'Public certificate PEM only');
  const leaf=new crypto.X509Certificate(data.certificatePem),ca=new crypto.X509Certificate(data.certificateChainPem[0]);
  assert(hash(ca.raw)===expectedCaFingerprint&&ca.ca&&leaf.checkIssued(ca)&&leaf.verify(ca.publicKey)&&!leaf.ca,'Certificate issuer mismatch');
  const sans=(leaf.subjectAltName??'').split(/,\s*/).filter(value=>/^URI:urn:veyviz:(device|service-client):/.test(value));
  assert(sans.length===1&&sans[0]===`URI:urn:veyviz:service-client:${data.tenantId}:${data.clientId}`&&leaf.keyUsage?.includes('1.3.6.1.5.5.7.3.2'),'Exclusive service-client identity/clientAuth required');
  assert(hash(leaf.raw)===data.fingerprint&&new Date(leaf.validFrom).toISOString()===data.validFrom&&new Date(leaf.validTo).toISOString()===data.validTo,'Certificate public metadata changed');
  assert(Date.parse(leaf.validFrom)<=Date.now()&&Date.parse(leaf.validTo)>=Date.parse(ctx.manifest.expiresAt)&&Date.parse(ca.validFrom)<=Date.now()&&Date.parse(ca.validTo)>=Date.parse(ctx.manifest.expiresAt),'Certificate window invalid');
  const passphrase=readPrivate(cfg.passphrasePath),key=readPrivate(cfg.encryptedKeyPath);
  try{assert(key.toString('utf8').startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'),'Encrypted private key required');
    const privateKey=crypto.createPrivateKey({key,passphrase}),spki=crypto.createPublicKey(privateKey).export({type:'spki',format:'der'});
    assert(hash(spki)===enrollment.publicKeySha256&&hash(leaf.publicKey.export({type:'spki',format:'der'}))===enrollment.publicKeySha256,'Certificate/private-key mismatch');
  }finally{key.fill(0);passphrase.fill(0);}
  return {ctx,enrollment,certificate:Buffer.from([data.certificatePem,...data.certificateChainPem].join('\n'))};
}
export function installCertificate(cfg,packet,expectedCaFingerprint){
  const verified=verifiedCertificate(cfg,packet,expectedCaFingerprint),receipt=path.join(verified.ctx.directory,'certificate.public-receipt.json');
  const result={version:1,enrollmentSha256:hash(JSON.stringify(verified.enrollment)),certificateSha256:hash(verified.certificate),expectedCaFingerprint,packet};
  if(fs.existsSync(receipt)){assert(JSON.stringify(readJson(receipt))===JSON.stringify(result)&&hash(readPrivate(cfg.certificatePath))===result.certificateSha256,'Installed certificate changed');return result;}
  createPrivate(cfg.certificatePath,verified.certificate);createPrivate(receipt,JSON.stringify(result));return result;
}
export function acquireSenderLock(file){
  const mine=identity(process.pid);assert(mine,'Kernel birth unavailable');
  const claim=()=>createPrivate(file,JSON.stringify(mine));
  try{claim();}catch(error){if(error.code!=='EEXIST')throw error;
    const recovery=file+'.recovery';fs.mkdirSync(recovery,{mode:0o700});
    try{privateDirectory(recovery);const previous=readJson(file);assert(!sameBirth(previous),'Sender already running');fs.unlinkSync(file);claim();}
    finally{fs.rmdirSync(recovery);}}
  return ()=>{assert(JSON.stringify(readJson(file))===JSON.stringify(mine),'Sender lock changed');fs.unlinkSync(file);};
}
export async function sendNext(cfg,{request=legacy.requestFrame}={}){
  const ctx=context(cfg),unlock=acquireSenderLock(cfg.statePath+'.lock');let passphrase,key;
  try{
    if(fs.existsSync(cfg.stopPath)){readPrivate(cfg.stopPath);throw new Error('Operator stopped source');}
    const receipt=readJson(path.join(ctx.directory,'certificate.public-receipt.json')),verified=verifiedCertificate(cfg,receipt.packet,receipt.expectedCaFingerprint);
    assert(receipt.enrollmentSha256===hash(JSON.stringify(verified.enrollment))&&receipt.certificateSha256===hash(verified.certificate)&&hash(readPrivate(cfg.certificatePath))===receipt.certificateSha256,'Installed certificate changed');
    let state=fs.existsSync(cfg.statePath)?core.validateState(ctx.manifest,readJson(cfg.statePath)):core.initialState(ctx.manifest);
    const command=readJson(cfg.commandPath);assert(command&&Object.keys(command).join(',')==='step'&&typeof command.step==='string','Exact source command required');
    if(state.completed[command.step]){fs.unlinkSync(cfg.commandPath);return {runId:ctx.manifest.runId,step:command.step,alreadyCompleted:true};}
    const pending=core.prepare(ctx.manifest,state,command.step);durableState(cfg.statePath,state);
    passphrase=readPrivate(cfg.passphrasePath);key=readPrivate(cfg.encryptedKeyPath);
    const credentials={cert:verified.certificate,key,passphrase:passphrase.toString('utf8')};let reply;
    try{reply=await request(cfg.endpoint,credentials,pending.body);}finally{credentials.passphrase='';}
    core.acknowledge(ctx.manifest,state,reply);durableState(cfg.statePath,state);fs.unlinkSync(cfg.commandPath);
    return {runId:ctx.manifest.runId,step:pending.step,eventId:state.completed[pending.step].eventId,result:state.completed[pending.step].ownerResult,simulated:true};
  }finally{key?.fill(0);passphrase?.fill(0);unlock();}
}
if(path.resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){
  try{
    assert(['prepare','install','send-next'].includes(process.argv[2]),'Exact source action required');
    const cfg=readJson(process.argv[3]);let result;
    if(process.argv[2]==='prepare'){assert(process.argv.length===4);result=prepareEnrollment(cfg);}
    if(process.argv[2]==='install'){assert(process.argv.length===6);result=installCertificate(cfg,readJson(process.argv[4]),process.argv[5]);result={installed:true,certificateSha256:result.certificateSha256};}
    if(process.argv[2]==='send-next'){assert(process.argv.length===4);result=await sendNext(cfg);}
    console.log(JSON.stringify(result));
  }catch{console.error('I1_CLOUD_SOURCE_REFUSED_PENDING_RETAINED');process.exitCode=1;}
}
