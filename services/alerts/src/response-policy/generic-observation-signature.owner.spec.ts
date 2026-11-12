import {execFileSync} from 'node:child_process';
import {createHash,createSign,X509Certificate} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {GenericObservationSignatureOwner} from './generic-observation-signature.owner';
const digest=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
const openssl=(args:string[])=>execFileSync('openssl',args,{stdio:'ignore'});
it('verifies the current owner leaf and signed body, and denies changed scope or revoked owner',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'observation-signature-'));try{
  const caKey=join(dir,'ca.key'),caPem=join(dir,'ca.crt'),key=join(dir,'client.key'),csr=join(dir,'client.csr'),cert=join(dir,'client.crt'),ext=join(dir,'client.ext');
  openssl(['req','-x509','-newkey','rsa:2048','-nodes','-keyout',caKey,'-out',caPem,'-days','1','-subj','/CN=fixture-ca','-addext','basicConstraints=critical,CA:TRUE']);
  openssl(['req','-newkey','rsa:2048','-nodes','-keyout',key,'-out',csr,'-subj','/CN=client']);
  writeFileSync(ext,'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:urn:veyviz:service-client:tenant:client\n');
  openssl(['x509','-req','-in',csr,'-CA',caPem,'-CAkey',caKey,'-CAcreateserial','-out',cert,'-days','1','-sha256','-extfile',ext]);
  const certificatePem=readFileSync(cert,'utf8'),leaf=new X509Certificate(certificatePem),now=Date.now(),body={kind:'arm' as const,requestId:'request',registryId:'camera',sourceId:'custom'};
  const payload={version:1 as const,audience:'alerts.generic-observation.v1' as const,tenantId:'tenant',clientId:'client',registryId:'camera',requestId:'request',issuedAt:now,expiresAt:now+30000,body,certificateFingerprint:digest(leaf.raw)};
  const signer=createSign('sha256');signer.update(Buffer.from(ruleEpisodeHash(payload),'hex'));const signature=signer.sign(readFileSync(key)).toString('base64');
  let active=true,rotated=false;const access={currentCertificate:async()=>active?{status:'active',fingerprint:rotated?'0'.repeat(64):digest(leaf.raw),publicKeyFingerprint:digest(leaf.publicKey.export({type:'spki',format:'der'})),serial:leaf.serialNumber,validFrom:new Date(leaf.validFrom).toISOString(),validTo:new Date(leaf.validTo).toISOString()}:null};
  const ca=new X509Certificate(readFileSync(caPem,'utf8'));let caMode:'valid'|'missing'|'wrong'|'issuer'='valid';Object.assign(access,{publicCa:async()=>caMode==='missing'?null:({version:1,tenantId:'tenant',purpose:'service_client',issuer:caMode==='issuer'?'other':ca.subject.split('\n').find(value=>value.startsWith('CN='))!.slice(3),revision:caMode==='wrong'?'0'.repeat(64):digest(ca.raw),caCertificateFingerprint:caMode==='wrong'?'0'.repeat(64):digest(ca.raw),caCertificatePem:readFileSync(caPem,'utf8')})});
  const owner=new GenericObservationSignatureOwner(access as never,60000,1000),signed={...payload,certificatePem,signature};
  await expect(owner.verify(signed,now)).resolves.toMatchObject({requestId:'request'});
  for(const mode of ['missing','wrong','issuer'] as const){caMode=mode;await expect(owner.verify(signed,now)).rejects.toThrow('generic_observation_signature_unavailable');}caMode='valid';
  await expect(owner.verify({...signed,body:{...body,sourceId:'changed'}},now)).rejects.toThrow('generic_observation_signature_unavailable');
  await expect(owner.verify({...signed,clientId:'foreign'},now)).rejects.toThrow();
  await expect(owner.verify({...signed,requestId:'other'},now)).rejects.toThrow();
  await expect(owner.verify({...signed,registryId:'other'},now)).rejects.toThrow();
  await expect(owner.verify(signed,now+60001)).rejects.toThrow('generic_observation_signature_unavailable');
  const wrongSigner=createSign('sha256');wrongSigner.update(Buffer.from(ruleEpisodeHash(payload),'hex'));await expect(owner.verify({...signed,signature:wrongSigner.sign(readFileSync(caKey)).toString('base64')},now)).rejects.toThrow('generic_observation_signature_unavailable');
  rotated=true;await expect(owner.verify(signed,now)).rejects.toThrow('generic_observation_signature_unavailable');rotated=false;
  active=false;await expect(owner.verify(signed,now)).rejects.toThrow('generic_observation_signature_unavailable');
  await expect(owner.verify(signed,now+60001,'historical')).resolves.toMatchObject({requestId:'request'});
 }finally{rmSync(dir,{recursive:true,force:true});}
});
