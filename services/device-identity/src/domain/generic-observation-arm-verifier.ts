import {createHash,verify,X509Certificate} from 'node:crypto';
import {GenericObservationSignedRequestSchema} from '@veyviz/contracts/dist/generic-observation-checkpoint-v1';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {CertificateAuthorityService} from './certificate-authority.service';
import {DeviceIdentityStore} from '../persistence/device-identity.store';
const deny=()=>new Error('generic_observation_arm_unavailable');
const sha=(v:Buffer)=>createHash('sha256').update(v).digest('hex');
const serial=(v:string)=>v.replace(/:/g,'').replace(/^0+/,'').toLowerCase()||'0';
/** Device Identity independently proves a current enrolled key, not physical coverage. */
export async function verifyObservationArm(store:DeviceIdentityStore,caOwner:CertificateAuthorityService,raw:unknown,now=Date.now()){
 const input=GenericObservationSignedRequestSchema.parse(raw);if(input.body.kind!=='arm')throw deny();
 const maxAge=Number(process.env.GENERIC_OBSERVATION_AUTH_MAX_AGE_MS),skew=Number(process.env.GENERIC_OBSERVATION_AUTH_FUTURE_SKEW_MS);
 if(!Number.isSafeInteger(maxAge)||maxAge<1||!Number.isSafeInteger(skew)||skew<0||input.expiresAt<=now||input.issuedAt>now+skew||now-input.issuedAt>maxAge||input.expiresAt-input.issuedAt>maxAge)throw deny();
 const client=await store.requireServiceClient(input.tenantId,input.clientId),owner=await store.getActiveCertificate(input.tenantId,'service_client',input.clientId),caRecord=await caOwner.existingPublicBundle(input.tenantId,'service_client');
 if(client.tenantId!==input.tenantId||client.clientId!==input.clientId||client.adminStatus!=='active'||!owner)throw deny();
 let leaf:X509Certificate,ca:X509Certificate;try{leaf=new X509Certificate(input.certificatePem);ca=new X509Certificate(caRecord.caCertificatePem);}catch{throw deny();}
 const from=Date.parse(leaf.validFrom),to=Date.parse(leaf.validTo),caFrom=Date.parse(ca.validFrom),caTo=Date.parse(ca.validTo),key=leaf.publicKey,spki=key.export({type:'spki',format:'der'});
 if(sha(ca.raw)!==caRecord.caCertificateFingerprint||!ca.subject.split('\n').includes(`CN=${caRecord.issuer}`)||!ca.ca||!Number.isFinite(caFrom)||!Number.isFinite(caTo)||caFrom>input.issuedAt||caTo<=input.issuedAt||caFrom>now||caTo<=now||!leaf.checkIssued(ca)||!leaf.verify(ca.publicKey)||key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength??0)<2048||!leaf.keyUsage?.includes('1.3.6.1.5.5.7.3.2')||leaf.subjectAltName!==`URI:urn:veyviz:service-client:${input.tenantId}:${input.clientId}`||!Number.isFinite(from)||!Number.isFinite(to)||from>input.issuedAt||to<=now||input.expiresAt>to||sha(leaf.raw)!==input.certificateFingerprint||owner.fingerprint!==sha(leaf.raw)||owner.publicKeyFingerprint!==sha(spki)||typeof owner.serial!=='string'||serial(owner.serial)!==serial(leaf.serialNumber)||typeof owner.validFrom!=='string'||typeof owner.validTo!=='string'||Math.floor(Date.parse(owner.validFrom)/1000)!==Math.floor(from/1000)||Math.floor(Date.parse(owner.validTo)/1000)!==Math.floor(to/1000))throw deny();
 const {certificatePem:_cert,signature,...signed}=input,payloadHash=ruleEpisodeHash(signed);if(!verify('sha256',Buffer.from(payloadHash,'hex'),key,Buffer.from(signature,'base64')))throw deny();
 return {version:1 as const,tenantId:input.tenantId,clientId:input.clientId,registryId:input.registryId,requestId:input.requestId,payloadHash};
}
