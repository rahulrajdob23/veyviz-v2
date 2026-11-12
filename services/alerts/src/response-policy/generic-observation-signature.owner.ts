import {createHash,verify,X509Certificate} from 'node:crypto';
import {GenericObservationSignedRequestSchema,type GenericObservationSignedRequest} from '@veyviz/contracts/dist/generic-observation-checkpoint-v1';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {GenericProducerTimeAccess} from './response-policy-v2-producer-time-access';
const deny=()=>new Error('generic_observation_signature_unavailable');
const sha=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
const serial=(value:string)=>value.replace(/:/g,'').replace(/^0+/,'').toLowerCase()||'0';
/** Proves possession of the current owner-verified client key, never physical coverage. */
export class GenericObservationSignatureOwner {
 constructor(private readonly access:GenericProducerTimeAccess,private readonly maxAgeMs:number,private readonly maxFutureSkewMs:number){}
 async verify(raw:unknown,now:number,mode:'current'|'historical'='current'):Promise<GenericObservationSignedRequest>{
  const input=GenericObservationSignedRequestSchema.parse(raw);
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(this.maxAgeMs)||this.maxAgeMs<1||!Number.isSafeInteger(this.maxFutureSkewMs)||this.maxFutureSkewMs<0||
    input.expiresAt-input.issuedAt>this.maxAgeMs||mode==='current'&&(input.expiresAt<=now||input.issuedAt>now+this.maxFutureSkewMs||now-input.issuedAt>this.maxAgeMs))throw deny();
  const owner=mode==='current'?await this.access.currentCertificate(input.tenantId,input.clientId):null;if(mode==='current'&&!owner)throw deny();
  const caRecord=await this.access.publicCa(input.tenantId);if(!caRecord)throw deny();
  let leaf:X509Certificate,ca:X509Certificate;try{leaf=new X509Certificate(input.certificatePem);ca=new X509Certificate(caRecord.caCertificatePem);}catch{throw deny();}
  if(sha(ca.raw)!==caRecord.caCertificateFingerprint||caRecord.revision!==caRecord.caCertificateFingerprint||!ca.subject.split('\n').includes(`CN=${caRecord.issuer}`))throw deny();
  const publicKey=leaf.publicKey,spki=publicKey.export({type:'spki',format:'der'}),from=Date.parse(leaf.validFrom),to=Date.parse(leaf.validTo),caFrom=Date.parse(ca.validFrom),caTo=Date.parse(ca.validTo);
  if(!ca.ca||!Number.isFinite(caFrom)||!Number.isFinite(caTo)||caFrom>input.issuedAt||caTo<=input.issuedAt||mode==='current'&&(caFrom>now||caTo<=now)||!leaf.checkIssued(ca)||!leaf.verify(ca.publicKey)||publicKey.asymmetricKeyType!=='rsa'||(publicKey.asymmetricKeyDetails?.modulusLength??0)<2048||
    !leaf.keyUsage?.includes('1.3.6.1.5.5.7.3.2')||leaf.subjectAltName!==`URI:urn:veyviz:service-client:${input.tenantId}:${input.clientId}`||
    !Number.isFinite(from)||!Number.isFinite(to)||from>input.issuedAt||to<=input.issuedAt||input.expiresAt>to||sha(leaf.raw)!==input.certificateFingerprint||
    mode==='current'&&(from>now||to<=now||!owner||Math.floor(Date.parse(owner.validFrom)/1000)!==Math.floor(from/1000)||Math.floor(Date.parse(owner.validTo)/1000)!==Math.floor(to/1000)||
      serial(leaf.serialNumber)!==serial(owner.serial)||sha(leaf.raw)!==owner.fingerprint||sha(spki)!==owner.publicKeyFingerprint))throw deny();
  const {certificatePem:_certificate,signature,...signed}=input,bytes=Buffer.from(ruleEpisodeHash(signed),'hex');
  if(!verify('sha256',bytes,publicKey,Buffer.from(signature,'base64')))throw deny();return input;
 }
}
