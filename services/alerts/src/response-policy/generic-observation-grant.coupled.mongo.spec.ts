import {randomUUID,createHash,createSign,X509Certificate} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import * as ownerClient from '../../../iam/src/clients/generic-observation-arm-verifier.client';
import {verifyObservationArm} from '../../../device-identity/src/domain/generic-observation-arm-verifier';
import {createConnection,type Connection} from 'mongoose';
import {from} from 'rxjs';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from './response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {GenericObservationGrantProjection} from './response-policy-v2-generic-grant-projection';
import {GenericObservationGrantController} from './generic-observation-grant.controller';
import {GenericObservationAuthorizationFence} from '../../../iam/src/domain/generic-observation-authorization-fence.service';
import {GenericObservationAuthorizationController} from '../../../iam/src/domain/generic-observation-authorization.controller';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
const digest=(input:Buffer)=>createHash('sha256').update(input).digest('hex');
const openssl=(args:string[])=>execFileSync('openssl',args,{stdio:'ignore'});
(uri?describe:describe.skip)('IAM to Alerts observation grant BLOCK — actual owners and controlled RPC bridge',()=>{
 const suffix=randomUUID().replaceAll('-',''),iamName=`i3_grant_iam_${suffix}`,alertsName=`i3_grant_alerts_${suffix}`;
 let iamDb:Connection,alertsDb:Connection;const prior={...process.env};
 beforeAll(async()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-alerts-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.IAM_INTERNAL_SERVICE_TOKEN='fixture-iam-token';delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;process.env.IAM_SERVICE_TLS_ENABLED='true';process.env.GENERIC_OBSERVATION_ARM_ENABLED='true';process.env.GENERIC_OBSERVATION_AUTH_MAX_AGE_MS='60000';process.env.GENERIC_OBSERVATION_AUTH_FUTURE_SKEW_MS='1000';iamDb=await createConnection(uri!,{dbName:iamName}).asPromise();alertsDb=await createConnection(uri!,{dbName:alertsName}).asPromise();await alertsDb.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await alertsDb.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();});
 afterAll(async()=>{for(const [connection,name] of [[iamDb,iamName],[alertsDb,alertsName]] as const){if(connection){try{if(connection.name!==name||!/^i3_grant_(iam|alerts)_[a-f0-9]{32}$/.test(name))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}}for(const key of ['INTERNAL_SERVICE_TOKEN','INTERNAL_SERVICE_TOKEN_FILE','IAM_INTERNAL_SERVICE_TOKEN','IAM_INTERNAL_SERVICE_TOKEN_FILE','IAM_SERVICE_TLS_ENABLED','GENERIC_OBSERVATION_ARM_ENABLED','GENERIC_OBSERVATION_AUTH_MAX_AGE_MS','GENERIC_OBSERVATION_AUTH_FUTURE_SKEW_MS'] as const){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}});
 it('reads the retained IAM command before committing the exact Alerts block and IAM mutation',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'grant-signature-'));try{
  const caKey=join(dir,'ca.key'),caPem=join(dir,'ca.crt'),key=join(dir,'key'),csr=join(dir,'csr'),crt=join(dir,'crt'),ext=join(dir,'ext');
  openssl(['req','-x509','-newkey','rsa:2048','-nodes','-keyout',caKey,'-out',caPem,'-days','1','-subj','/CN=fixture-ca','-addext','basicConstraints=critical,CA:TRUE']);
  openssl(['req','-newkey','rsa:2048','-nodes','-keyout',key,'-out',csr,'-subj','/CN=client']);
  writeFileSync(ext,'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:urn:veyviz:service-client:tenant:client\n');
  openssl(['x509','-req','-in',csr,'-CA',caPem,'-CAkey',caKey,'-CAcreateserial','-out',crt,'-days','1','-sha256','-extfile',ext]);
  const certificatePem=readFileSync(crt,'utf8'),leaf=new X509Certificate(certificatePem),ca=new X509Certificate(readFileSync(caPem,'utf8')),now=Date.now();
  const payload={version:1 as const,audience:'alerts.generic-observation.v1' as const,tenantId:'tenant',clientId:'client',registryId:'camera',requestId:'request',issuedAt:now,expiresAt:now+30000,body:{kind:'arm' as const,requestId:'request',registryId:'camera',sourceId:'custom'},certificateFingerprint:digest(leaf.raw)};
  const signer=createSign('sha256');signer.update(Buffer.from(ruleEpisodeHash(payload),'hex'));const signed={...payload,certificatePem,signature:signer.sign(readFileSync(key)).toString('base64')};let active=true;
  const deviceStore={requireServiceClient:async()=>({tenantId:'tenant',clientId:'client',adminStatus:'active'}),getActiveCertificate:async()=>active?{fingerprint:digest(leaf.raw),publicKeyFingerprint:digest(leaf.publicKey.export({type:'spki',format:'der'})),serial:leaf.serialNumber,validFrom:new Date(leaf.validFrom).toISOString(),validTo:new Date(leaf.validTo).toISOString()}:null};
  const caOwner={existingPublicBundle:async()=>({caCertificatePem:readFileSync(caPem,'utf8'),caCertificateFingerprint:digest(ca.raw),issuer:'fixture-ca'})};
  const verifyHook=jest.spyOn(ownerClient,'verifyArmWithDeviceOwner').mockImplementation(value=>verifyObservationArm(deviceStore as never,caOwner as never,value));try{
  const projection=new GenericObservationGrantProjection(alertsDb),receiver=new GenericObservationGrantController(alertsDb,projection);let owner!:GenericObservationAuthorizationFence;
  let raced=false;const transport={block:async(input:import('@veyviz/contracts/dist/generic-observation-grant-v1').GenericObservationGrantBlock)=>{const ack=await receiver.block({...input,internalToken:'fixture-alerts-token'});if(!raced){raced=true;await expect(owner.run({tenantId:'tenant'},'binding_revoked',async session=>{await iamDb.collection('fixture_mutations').insertOne({kind:'raced_revoke'},{session});})).rejects.toThrow();expect(await iamDb.collection('fixture_mutations').findOne({kind:'raced_revoke'})).toBeNull();}return ack;},confirm:(input:import('@veyviz/contracts/dist/generic-observation-grant-v1').GenericObservationGrantConfirm)=>receiver.confirm({...input,internalToken:'fixture-alerts-token'})};
  owner=new GenericObservationAuthorizationFence(iamDb,transport);await owner.onModuleInit();const issuer=new GenericObservationAuthorizationController(owner,{resolvePrincipalPermissions:async()=>({data:['alerts.ingest.write']})} as never);
  Reflect.set(receiver,'iam',{send:(_pattern:unknown,body:unknown)=>from(issuer.read(body)),close:()=>undefined});
  await expect(issuer.arm({version:1,tenantId:'tenant',registryId:'camera',clientId:'client',requestId:'request',signed,internalToken:'wrong'})).rejects.toThrow();
  await issuer.arm({version:1,tenantId:'tenant',registryId:'camera',clientId:'client',requestId:'request',signed,internalToken:'fixture-iam-token'});expect(raced).toBe(true);
  await expect(issuer.arm({version:1,tenantId:'tenant',registryId:'camera',clientId:'client',requestId:'request',signed:{...signed,body:{...signed.body,sourceId:'changed'}},internalToken:'fixture-iam-token'})).rejects.toThrow();
  const changedPayload={...payload,body:{...payload.body,sourceId:'changed'}};const changedSigner=createSign('sha256');changedSigner.update(Buffer.from(ruleEpisodeHash(changedPayload),'hex'));const changedSigned={...changedPayload,certificatePem,signature:changedSigner.sign(readFileSync(key)).toString('base64')};
  await expect(issuer.arm({version:1,tenantId:'tenant',registryId:'camera',clientId:'client',requestId:'request',signed:changedSigned,internalToken:'fixture-iam-token'})).rejects.toThrow();
  active=false;await expect(issuer.arm({version:1,tenantId:'tenant',registryId:'camera',clientId:'client',requestId:'request',signed,internalToken:'fixture-iam-token'})).rejects.toThrow();active=true;
  const replay=await issuer.arm({version:1,tenantId:'tenant',registryId:'camera',clientId:'client',requestId:'request',signed,internalToken:'fixture-iam-token'});expect(replay.generation).toBe(1);let committed=false;
  await owner.run({tenantId:'tenant'},'binding_deleted',async session=>{await iamDb.collection('fixture_mutations').insertOne({kind:'binding_deleted'},{session});committed=true;});
  expect(committed).toBe(true);expect(await iamDb.collection('fixture_mutations').findOne({kind:'binding_deleted'})).not.toBeNull();
  const row=await alertsDb.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).findOne({tenantId:'tenant',kind:'i3.generic-observation-grant'}).lean().exec();expect(row?.data).toMatchObject({tenantId:'tenant',registryId:'camera',clientId:'client',issuer:'iam',generation:2,state:'blocked',enabled:false});
  await expect(issuer.arm({version:1,tenantId:'tenant',registryId:'camera',clientId:'client',requestId:'request',signed,internalToken:'fixture-iam-token'})).rejects.toThrow();
  const afterReplay=await alertsDb.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).findOne({tenantId:'tenant',kind:'i3.generic-observation-grant'}).lean().exec();expect(afterReplay?.data).toMatchObject({generation:2,state:'blocked',enabled:false});
  await expect(receiver.block({version:1,tenantId:'tenant',registryId:'other',clientId:'client',issuer:'iam',generation:1,commandId:'forged',requestHash:'a'.repeat(64),internalToken:'fixture-alerts-token'})).rejects.toThrow();
  }finally{verifyHook.mockRestore();}
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
});
