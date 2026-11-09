// Cloud Build only; these are custody/model checks, not a deployed mTLS or provider proof.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {createRequire} from 'node:module';
import {prepare,install,send,destroyCredentials} from './generic-alert-cloud-runtime.mjs';

assert.equal(process.platform,'linux');assert.match(process.env.BUILD_ID??'',/^[a-f0-9-]{36}$/);
const root='/run/veyviz-private',dir=`${root}/generic-${process.env.BUILD_ID}`;
fs.mkdirSync(root,{recursive:true,mode:0o700});assert.equal(fs.statSync(root).mode&0o077,0);fs.mkdirSync(dir,{mode:0o700});
const cfg={buildId:process.env.BUILD_ID,manifestPath:dir+'/manifest.json',statePath:dir+'/state.json',keyPath:dir+'/key.pem',passphrasePath:dir+'/passphrase',certificatePath:dir+'/certificate.pem',imagePath:dir+'/image.jpg'};
const image=Buffer.from([0xff,0xd8,0xff,0xd9]),manifest={version:1,buildId:cfg.buildId,tenantId:'tenant',clientId:'client',cameraId:'camera',floorId:'floor',zoneId:'zone',expiresAt:Date.now()+300000,
  imageSha256:crypto.createHash('sha256').update(image).digest('hex'),events:['a','b','c','d'].map((type,index)=>({id:`event-${index}`,type,timestamp:1000+index}))};
fs.writeFileSync(cfg.imagePath,image,{flag:'wx',mode:0o600});fs.writeFileSync(cfg.manifestPath,JSON.stringify(manifest),{flag:'wx',mode:0o600});
after(()=>{const allowed=new Set(['manifest.json','image.jpg','key.pem','passphrase','enrollment.public.json','certificate.pem','certificate.public-receipt.json','state.json','state-replay.json']);for(const name of fs.readdirSync(dir)){
  assert(allowed.has(name));const file=dir+'/'+name,stat=fs.lstatSync(file);assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1);fs.unlinkSync(file);}fs.rmdirSync(dir);});
test('creates a same-job private encrypted key and public CSR without replacing it',()=>{
  const enrolled=prepare(cfg);assert.match(enrolled.csr,/^-----BEGIN CERTIFICATE REQUEST-----/);assert.match(enrolled.publicKeySha256,/^[a-f0-9]{64}$/);
  const before=fs.readFileSync(cfg.keyPath),marker=Buffer.from('-----BEGIN ENCRYPTED PRIVATE KEY-----');assert.equal(before.subarray(0,marker.length).equals(marker),true,'encrypted private key required');
  const beforeHash=crypto.createHash('sha256').update(before).digest('hex');assert.throws(()=>prepare(cfg),/enrollment_already_started/);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(cfg.keyPath)).digest('hex'),beforeHash);
});
test('rejects a forged certificate envelope and cannot send without an installed certificate',async()=>{
  assert.throws(()=>install(cfg,{data:{}},'a'.repeat(64)),/certificate_unavailable/);
  await assert.rejects(send(cfg,0));assert.equal(fs.existsSync(cfg.statePath),false);assert.equal(fs.existsSync(cfg.statePath+'.lock'),false);
});
test('synthetic owner certificate, controlled upload and lost ingest preserve a non-replayed journal',async()=>{
  const forge=createRequire(path.resolve('services/device-identity/package.json'))('node-forge'),keys=forge.pki.rsa.generateKeyPair(2048),ca=forge.pki.createCertificate();
  ca.publicKey=keys.publicKey;ca.serialNumber='01';ca.validity.notBefore=new Date(Date.now()-5000);ca.validity.notAfter=new Date(Date.now()+3600000);
  ca.setSubject([{name:'commonName',value:'SYNTHETIC-CLOUD-TEST-CA'}]);ca.setIssuer(ca.subject.attributes);ca.setExtensions([{name:'basicConstraints',cA:true},{name:'keyUsage',keyCertSign:true}]);ca.sign(keys.privateKey,forge.md.sha256.create());
  const enrollment=JSON.parse(fs.readFileSync(dir+'/enrollment.public.json','utf8')),csr=forge.pki.certificationRequestFromPem(enrollment.csr);assert(csr.verify());
  const leaf=forge.pki.createCertificate();leaf.publicKey=csr.publicKey;leaf.serialNumber='02';leaf.validity.notBefore=new Date(Date.now()-2000);leaf.validity.notAfter=new Date(Date.now()+3600000);
  leaf.setSubject(csr.subject.attributes);leaf.setIssuer(ca.subject.attributes);leaf.setExtensions([{name:'basicConstraints',cA:false},{name:'keyUsage',digitalSignature:true,keyEncipherment:true},
    {name:'extKeyUsage',clientAuth:true},{name:'subjectAltName',altNames:[{type:6,value:'urn:veyviz:service-client:tenant:client'}]}]);leaf.sign(keys.privateKey,forge.md.sha256.create());
  const pem=forge.pki.certificateToPem(leaf),x509=new crypto.X509Certificate(pem),caPem=forge.pki.certificateToPem(ca),caHash=crypto.createHash('sha256').update(new crypto.X509Certificate(caPem).raw).digest('hex');
  // Mirror the owner: normalized PEM plus one newline, and forge DER SubjectPublicKeyInfo.
  const normalizedCsr=enrollment.csr.replace(/^\uFEFF/,'').replace(/\\r\\n|\\n|\\r/g,'\n').trim()+'\n';
  const ownerSpki=Buffer.from(forge.asn1.toDer(forge.pki.publicKeyToAsn1(csr.publicKey)).getBytes(),'binary');
  const packet={data:{serial:leaf.serialNumber,issuer:'SYNTHETIC-CLOUD-TEST-CA',tenantId:'tenant',clientId:'client',
    csrFingerprint:crypto.createHash('sha256').update(normalizedCsr).digest('hex'),publicKeyFingerprint:crypto.createHash('sha256').update(ownerSpki).digest('hex'),
    certificatePem:pem,certificateChainPem:[caPem],fingerprint:x509.fingerprint256.replaceAll(':','').toLowerCase(),
    validFrom:new Date(Date.parse(x509.validFrom)+123).toISOString(),validTo:new Date(Date.parse(x509.validTo)+456).toISOString()}};
  assert.throws(()=>install(cfg,{data:{...packet.data,csrFingerprint:'0'.repeat(64)}},caHash),/certificate_unavailable/);
  assert.throws(()=>install(cfg,{data:{...packet.data,publicKeyFingerprint:'0'.repeat(64)}},caHash),/certificate_unavailable/);
  assert.throws(()=>install(cfg,{data:{...packet.data,validFrom:new Date(Date.parse(packet.data.validFrom)+1000).toISOString()}},caHash),/certificate_unavailable/);
  const bff={data:{version:1,tenantId:'tenant',clientId:'client',csrSha256:enrollment.csrSha256,certificatePem:pem,certificateChainPem:[caPem],
    fingerprint:x509.fingerprint256.replaceAll(':','').toLowerCase(),validFrom:new Date(x509.validFrom).toISOString(),validTo:new Date(x509.validTo).toISOString()}};
  assert.throws(()=>install(cfg,{data:{...bff.data,csrSha256:'0'.repeat(64)}},caHash),/certificate_unavailable/);
  assert.throws(()=>install(cfg,{data:{...bff.data,validTo:new Date(Date.parse(bff.data.validTo)+1000).toISOString()}},caHash),/certificate_unavailable/);
  assert.throws(()=>install(cfg,bff,'f'.repeat(64)),/certificate_unavailable/);
  const altered=(change)=>{const cert=forge.pki.certificateFromPem(pem);change(cert);cert.sign(keys.privateKey,forge.md.sha256.create());const value=forge.pki.certificateToPem(cert);
    return {data:{...bff.data,certificatePem:value,fingerprint:crypto.createHash('sha256').update(new crypto.X509Certificate(value).raw).digest('hex')}};};
  assert.throws(()=>install(cfg,altered(cert=>{cert.publicKey=keys.publicKey;}),caHash),/certificate_unavailable/);
  assert.throws(()=>install(cfg,altered(cert=>{cert.setExtensions([{name:'basicConstraints',cA:false},{name:'keyUsage',digitalSignature:true,keyEncipherment:true},
    {name:'extKeyUsage',clientAuth:true},{name:'subjectAltName',altNames:[{type:6,value:'urn:veyviz:service-client:tenant:foreign'}]}]);}),caHash),/certificate_unavailable/);
  install(cfg,bff,caHash);assert.deepEqual(JSON.parse(fs.readFileSync(dir+'/certificate.public-receipt.json','utf8')).packet,bff);
  // Reset only the two synthetic public certificate artifacts to exercise the independent raw-owner branch.
  fs.unlinkSync(cfg.certificatePath);fs.unlinkSync(dir+'/certificate.public-receipt.json');
  assert.throws(()=>install(cfg,packet,'f'.repeat(64)),/certificate_unavailable/);install(cfg,packet,caHash);
  assert.deepEqual(JSON.parse(fs.readFileSync(dir+'/certificate.public-receipt.json','utf8')).packet,packet);
  let calls=0,failIngest=false,firstBody;const requestFn=async(url,options,body)=>{calls++;const text=String(url);
    if(text.endsWith('/upload-url')){const input=JSON.parse(body),md5=crypto.createHash('md5').update(image).digest('base64');assert.equal(input.sizeBytes,image.length);assert.equal(input.md5Base64,md5);return Buffer.from(JSON.stringify({uploadGrantId:'00000000-0000-4000-8000-000000000001',method:'PUT',uploadUrl:'https://storage.googleapis.com/test-object?upload_id=fixture',expiresAt:Date.now()+60000,headers:{'Content-Type':'image/jpeg','Content-Length':String(image.length),'Content-MD5':md5,'Content-Range':`bytes 0-${image.length-1}/${image.length}`}}));}
    if(text.startsWith('https://storage.googleapis.com/')){assert.equal(options.method,'PUT');return Buffer.alloc(0);}
    assert(text.endsWith('/api/media/alerts'));if(!firstBody)firstBody=Buffer.from(body);else if(JSON.parse(body).alertId==='event-0')assert.deepEqual(body,firstBody);if(failIngest)throw new Error('lost_response');return Buffer.from(JSON.stringify({id:JSON.parse(body).alertId}));};
  assert.equal((await send(cfg,0,{requestFn})).status,'acknowledged');assert.equal(calls,3);
  assert.equal((await send(cfg,0,{requestFn})).status,'already_acknowledged');assert.equal(calls,3);
  // Independent fixture scenarios start from the same acknowledged journal.
  const acknowledgedJournal=fs.readFileSync(cfg.statePath);failIngest=true;
  await assert.rejects(send(cfg,0,{requestFn,replayAcknowledged:true}),/lost_response/);assert.equal(calls,4);
  assert.equal(JSON.parse(fs.readFileSync(cfg.statePath,'utf8')).pending.phase,'replay_pending');
  await assert.rejects(send(cfg,0,{requestFn,replayAcknowledged:true}),/pending_outcome_requires_owner_review/);assert.equal(calls,4);
  fs.writeFileSync(cfg.statePath,acknowledgedJournal);failIngest=false;
  assert.equal((await send(cfg,0,{requestFn,replayAcknowledged:true})).status,'replay_acknowledged');assert.equal(calls,5);
  await assert.rejects(send(cfg,0,{requestFn,replayAcknowledged:true}),/acknowledged_replay_unavailable/);assert.equal(calls,5);
  failIngest=true;await assert.rejects(send(cfg,1,{requestFn}),/lost_response/);assert.equal(calls,8);
  await assert.rejects(send(cfg,1,{requestFn}),/pending_outcome_requires_owner_review/);assert.equal(calls,8);
  const pending=JSON.parse(fs.readFileSync(cfg.statePath,'utf8')).pending;assert.equal(pending.phase,'ingest_pending');
  assert.equal(pending.inputHash,crypto.createHash('sha256').update(JSON.stringify(pending.ingestBody)).digest('hex'));
  assert.equal(pending.ingestBody.snapshot.uploadGrantId,pending.grantId);
});
test('cannot change the enrolled journal path to bypass replay protection',async()=>{
  const alternate={...cfg,statePath:dir+'/state-replay.json'};let calls=0;
  await assert.rejects(send(alternate,2,{requestFn:async()=>{calls++;return Buffer.alloc(0);}}),/certificate_unavailable/);
  assert.equal(calls,0);assert.equal(fs.existsSync(alternate.statePath),false);
});
test('removes only private credential files and makes no revocation claim',()=>{
  assert.deepEqual(destroyCredentials(cfg),{credentialsDestroyed:true,certificateRevocation:'not_asserted'});
  assert.equal(fs.existsSync(cfg.keyPath),false);assert.equal(fs.existsSync(cfg.passphrasePath),false);assert.equal(fs.existsSync(cfg.manifestPath),true);
});
