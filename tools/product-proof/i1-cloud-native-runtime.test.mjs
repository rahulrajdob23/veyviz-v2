// Cloud Build only. Issuer, admin/session transport and measurement replies below are synthetic.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {validateRuntime,prepareEnrollment,installCertificate,readPrivate,durableState,sendNext,acquireSenderLock} from './i1-cloud-native-runtime.mjs';
const require=createRequire(import.meta.url),forge=createRequire(path.resolve('services/device-identity/package.json'))('node-forge'),core=require('./i1-two-camera-core.cjs');
assert.equal(process.platform,'linux','Cloud Linux required');assert.match(process.env.BUILD_ID??'',/^[a-f0-9-]{36}$/,'Actual Cloud BUILD_ID required');
const root='/run/veyviz-private',directory=`${root}/i1-${process.env.BUILD_ID}`;
fs.mkdirSync(root,{recursive:true,mode:0o700});assert.equal(fs.statSync(root).mode&0o077,0);assert(!fs.existsSync(directory),'Unique job-owned fixture directory required');fs.mkdirSync(directory,{mode:0o700});
after(()=>{assert.equal(path.resolve(directory),`${root}/i1-${process.env.BUILD_ID}`);fs.rmSync(directory,{recursive:true});});
const cfg={buildId:process.env.BUILD_ID,endpoint:'https://ingest-staging.veyviz.com/ingest-api/api/topology/measurement-frames/v2',
  manifestPath:directory+'/manifest.json',statePath:directory+'/state.json',commandPath:directory+'/command.json',stopPath:directory+'/stop',certificatePath:directory+'/client.cert.pem',encryptedKeyPath:directory+'/client.encrypted.pem',passphrasePath:directory+'/passphrase.private'};
const projections={},hash='sha256:'+'a'.repeat(64);
for(const [name,camera]of Object.entries(core.CAMERAS)){
  const binding={tenantId:core.TENANT,siteId:core.SITE,...camera,calibrationVersion:1,geometryId:`geometry-${name}`,measurementBindingId:`binding-${name}`,bindingRevisionId:`binding-rev-${name}`,bindingHash:hash,measurementKind:'occupancy',objectClass:'person',enabled:true};
  const rule={tenantId:core.TENANT,...camera,ruleId:core.RULE,ruleRevisionId:`rule-rev-${name}`,ruleHash:hash,calibrationVersion:1,geometryId:binding.geometryId,measurementBindingIds:[binding.measurementBindingId],condition:{operator:'all',predicates:[{predicate:'occupancy_count',comparison:'gte',value:5}]},episodePolicy:{clearDurationSeconds:5},enabled:true,active:true,reviewStatus:'approved',alertTypeKey:'synthetic-suppressed'};
  projections[name]={tenantId:core.TENANT,siteId:core.SITE,...camera,calibrationVersion:1,projectionSeq:1,bindings:[binding],rules:[rule]};
}
const start=Date.now()-1000,manifest={tenantId:core.TENANT,siteId:core.SITE,ruleId:core.RULE,clientId:'gated-local-mock-20261029',runId:'cloud-source-test',fixtureAlertTypeKey:'synthetic-suppressed',startAt:new Date(start).toISOString(),expiresAt:new Date(start+1800000).toISOString(),clearDurationSeconds:5,projections};
durableState(cfg.manifestPath,manifest);
const enrollment=prepareEnrollment(cfg),keys=forge.pki.rsa.generateKeyPair(2048),ca=forge.pki.createCertificate();
ca.publicKey=keys.publicKey;ca.serialNumber='01';ca.validity.notBefore=new Date(Date.now()-5000);ca.validity.notAfter=new Date(Date.now()+3600000);ca.setSubject([{name:'commonName',value:'SYNTHETIC-CLOUD-TEST-CA'}]);ca.setIssuer(ca.subject.attributes);ca.setExtensions([{name:'basicConstraints',cA:true},{name:'keyUsage',keyCertSign:true},{name:'subjectKeyIdentifier'}]);ca.sign(keys.privateKey,forge.md.sha256.create());
function issue(csr=enrollment.csr,principal=`urn:veyviz:service-client:${manifest.tenantId}:${manifest.clientId}`){
  const parsed=forge.pki.certificationRequestFromPem(csr);assert(parsed.verify());const leaf=forge.pki.createCertificate();leaf.publicKey=parsed.publicKey;leaf.serialNumber='02';leaf.validity.notBefore=new Date(Date.now()-2000);leaf.validity.notAfter=new Date(Date.now()+3600000);leaf.setSubject(parsed.subject.attributes);leaf.setIssuer(ca.subject.attributes);
  leaf.setExtensions([{name:'basicConstraints',cA:false},{name:'keyUsage',digitalSignature:true,keyEncipherment:true},{name:'extKeyUsage',clientAuth:true},{name:'subjectAltName',altNames:[{type:6,value:principal}]}]);leaf.sign(keys.privateKey,forge.md.sha256.create());
  const certificatePem=forge.pki.certificateToPem(leaf),certificate=new crypto.X509Certificate(certificatePem);
  return {data:{version:1,tenantId:manifest.tenantId,clientId:manifest.clientId,csrSha256:crypto.createHash('sha256').update(csr).digest('hex'),certificatePem,certificateChainPem:[forge.pki.certificateToPem(ca)],fingerprint:certificate.fingerprint256.replaceAll(':','').toLowerCase(),validFrom:new Date(certificate.validFrom).toISOString(),validTo:new Date(certificate.validTo).toISOString()}};
}
const packet=issue(),caFingerprint=crypto.createHash('sha256').update(new crypto.X509Certificate(forge.pki.certificateToPem(ca)).raw).digest('hex');
test('real signed CSR, retained encrypted key and public-only enrollment survive prepare restart',()=>{
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(new URL('./i1-two-camera-core.cjs',import.meta.url))).digest('hex'),'71574fb48d19f1f42ea8982145e2c63161e0b640f67556d0d43d7a488b83ec2a');
  assert.deepEqual(prepareEnrollment(cfg),enrollment);assert(forge.pki.certificationRequestFromPem(enrollment.csr).verify());
  assert.match(readPrivate(cfg.encryptedKeyPath).toString(),/^-----BEGIN ENCRYPTED PRIVATE KEY-----/);assert(!JSON.stringify(enrollment).includes('PRIVATE KEY'));
  assert.equal(fs.statSync(cfg.passphrasePath).mode&0o077,0);assert.equal(fs.statSync(cfg.encryptedKeyPath).mode&0o077,0);
});
test('actual X509 key/SAN/issuer checks reject foreign, device, mismatched key, credential export and wrong CA',()=>{
  assert.throws(()=>installCertificate(cfg,issue(enrollment.csr,'urn:veyviz:service-client:foreign:client'),caFingerprint),/identity/);
  assert.throws(()=>installCertificate(cfg,issue(enrollment.csr,`urn:veyviz:device:${manifest.tenantId}:${manifest.clientId}`),caFingerprint),/identity/);
  assert.throws(()=>installCertificate(cfg,packet,'f'.repeat(64)),/issuer/);
  assert.throws(()=>installCertificate(cfg,{data:{...packet.data,bootstrapToken:'MUST-NOT-EXPORT'}},caFingerprint),/Strict public/);
  assert.throws(()=>installCertificate(cfg,{...packet,bootstrapToken:'MUST-NOT-EXPORT'},caFingerprint),/Public-only/);
  const other=crypto.generateKeyPairSync('rsa',{modulusLength:2048}),bad=forge.pki.certificateFromPem(packet.data.certificatePem);bad.publicKey=forge.pki.publicKeyFromPem(other.publicKey.export({type:'spki',format:'pem'}));bad.sign(keys.privateKey,forge.md.sha256.create());
  const changed=new crypto.X509Certificate(forge.pki.certificateToPem(bad)),badPacket={data:{...packet.data,certificatePem:forge.pki.certificateToPem(bad),fingerprint:crypto.createHash('sha256').update(changed.raw).digest('hex')}};
  assert.throws(()=>installCertificate(cfg,badPacket,caFingerprint),/private-key mismatch/);
  installCertificate(cfg,packet,caFingerprint);assert.deepEqual(installCertificate(cfg,packet,caFingerprint).packet,packet);
});
test('seven paths/job and actual private file link/mode guards hold',()=>{
  assert.throws(()=>validateRuntime({...cfg,commandPath:cfg.statePath}),/overlap/);assert.throws(()=>validateRuntime({...cfg,buildId:'foreign'}),/changed/);
  const linked=directory+'/linked';fs.symlinkSync(cfg.encryptedKeyPath,linked);assert.throws(()=>readPrivate(linked));fs.unlinkSync(linked);
  fs.linkSync(cfg.encryptedKeyPath,linked);assert.throws(()=>readPrivate(linked),/custody/);fs.unlinkSync(linked);
  fs.chmodSync(cfg.passphrasePath,0o644);assert.throws(()=>readPrivate(cfg.passphrasePath),/custody/);fs.chmodSync(cfg.passphrasePath,0o600);
  const unlock=acquireSenderLock(cfg.statePath+'.lock');assert.throws(()=>acquireSenderLock(cfg.statePath+'.lock'),/already running/);unlock();
});
test('stop and changed manifest hold before a measurement request',async()=>{
  durableState(cfg.stopPath,{});await assert.rejects(sendNext(cfg),/Operator stopped/);fs.unlinkSync(cfg.stopPath);
  durableState(cfg.manifestPath,{...manifest,runId:'changed'});await assert.rejects(sendNext(cfg),/context changed/);durableState(cfg.manifestPath,manifest);
});
const modulePath=fileURLToPath(new URL('./i1-cloud-native-runtime.mjs',import.meta.url)),configPath=directory+'/runtime.private.json';durableState(configPath,cfg);
function child(mode,journal){
  const source=`import fs from 'node:fs';import{pathToFileURL}from'node:url';const runtime=await import(pathToFileURL(process.argv[1]));const cfg=JSON.parse(fs.readFileSync(process.argv[2]));await runtime.sendNext(cfg,{request:async(endpoint,credentials,body)=>{runtime.durableState(process.argv[3],{body});if(process.argv[4]==='lost')process.exit(19);return{data:{eventId:JSON.parse(body).eventId,result:process.argv[4]}};}});`;
  return spawnSync(process.execPath,['--input-type=module','-e',source,modulePath,configPath,journal,mode],{encoding:'utf8',timeout:20000});
}
test('actual killed sender/restart retains pending bytes and original complete Core sequence',async()=>{
  const first=directory+'/attempt1.json',retry=directory+'/attempt2.json';durableState(cfg.commandPath,{step:'A6'});
  const lost=child('lost',first);assert.equal(lost.status,19);const pending=JSON.parse(readPrivate(cfg.statePath)).pending;assert(pending);
  const resumed=child('duplicate',retry);assert.equal(resumed.status,0,resumed.stderr);assert.equal(readPrivate(first).toString(),readPrivate(retry).toString());
  for(const step of core.STEPS.slice(1)){
    if(step.after){const before=JSON.parse(readPrivate(cfg.statePath)).completed[step.after];await new Promise(resolve=>setTimeout(resolve,Math.max(0,before.ackAt+5001-Date.now())));}
    durableState(cfg.commandPath,{step:step.id});const sent=child(step.replay?'duplicate':'accepted',directory+'/last-attempt.json');assert.equal(sent.status,0,sent.stderr);
  }
  const state=core.validateState(manifest,JSON.parse(readPrivate(cfg.statePath)));assert.equal(state.nextIndex,core.STEPS.length);assert.equal(state.pending,null);
  assert.equal(state.completed.A6.body,state.completed.A_REPLAY.body);assert.equal(state.completed.A6.body,pending.body);assert.equal(state.completed.A_REPLAY.ownerResult,'duplicate');assert.equal(fs.existsSync(cfg.statePath+'.lock'),false);
});
