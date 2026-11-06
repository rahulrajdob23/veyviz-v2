// Cloud-only actual Mongo owners. Permit and installed-cohort values are explicit fixture inputs.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {CountReaderAdmissionSchema,CountReaderCompatibilityOwner} from './count-reader-compatibility.owner';
import {ConfiguredCountReaderReleaseAuthority} from './count-reader-release.authority';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('actual count reader release and shared cohort fence',()=>{
  let connection:Connection;const tenantId='tenant-real-reader',dbName=`d4_reader_real_${randomUUID().replaceAll('-','')}`;
  const prior={token:process.env.INTERNAL_SERVICE_TOKEN,tokenFile:process.env.INTERNAL_SERVICE_TOKEN_FILE,permit:process.env.D4_COUNT_READER_PERMIT,cohort:process.env.D4_COUNT_READER_COHORT};
  const drain={version:1,tenantId,prepareId:'source-prepare',writerGeneration:3,throughJournalRevision:7,quiescedAt:100};
  const hash='b'.repeat(64),scope={tenantId,registryId:'camera-a',ruleId:'rule-a',episodeId:'episode-a',streamGeneration:1};
  const cohort=(digit:string,revision:number)=>{const digest=`sha256:${digit.repeat(64)}`,body={sourceRevision:digit.repeat(40),helmRevision:revision,
    images:{'alerts-service':digest,'analytics-service':digest,'topology-service':digest,'api-gateway':digest,web:digest,
      'redis-publisher-lifecycle-service':digest,'device-identity-service':digest,signaling:digest,'tenancy-service':digest,'iam-service':digest},
    chartDigest:digest,valuesHash:hash};return {cohortId:ruleEpisodeHash(body),...body};};
  const c1=cohort('1',4),c2=cohort('2',5);
  const admission=(value:typeof c1,generation:number,id:string)=>{const body={version:1,tenantId,admissionId:id,generation,mode:'canonical_detection_rows_v1',cohort:value,
    qualification:{ref:'fixture-official-read',hash},installedSmoke:{ref:'fixture-installed-smoke',hash},
    source:{prepareId:drain.prepareId,writerGeneration:drain.writerGeneration,throughJournalRevision:drain.throughJournalRevision,drainReceiptHash:ruleEpisodeHash(drain)},issuedAt:100};
    return CountReaderAdmissionSchema.parse({...body,bodyHash:ruleEpisodeHash(body)});};
  const context=(action:'admit'|'revoke',permitId:string,admissionId:string,generation:number,commandId?:string)=>({internalToken:'fixture-internal-token',
    request:{version:1,tenantId,permitId,admissionId,generation,action,...(commandId?{commandId}:{})}});
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();const hello=await connection.db!.admin().command({hello:1});
    if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('transactional Mongo required');
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL).create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',
      data:{version:2,writerGeneration:drain.writerGeneration,throughJournalRevision:drain.throughJournalRevision,prepareId:drain.prepareId,drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},
      {tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:drain.prepareId,data:drain}]);},30000);
  afterAll(async()=>{for(const [name,value] of Object.entries({INTERNAL_SERVICE_TOKEN:prior.token,INTERNAL_SERVICE_TOKEN_FILE:prior.tokenFile,
    D4_COUNT_READER_PERMIT:prior.permit,D4_COUNT_READER_COHORT:prior.cohort})){if(value===undefined)delete process.env[name];else process.env[name]=value;}await connection?.close();});
  const check=async(owner:CountReaderCompatibilityOwner)=>{const session=await connection.startSession();try{return await session.withTransaction(()=>owner.assertInSession(session,scope));}finally{await session.endSession();}};
  it('binds admit and revoke to the same shared cohort head, rolls back together and rejects the old process after re-admission',async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='fixture-internal-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const authority=new ConfiguredCountReaderReleaseAuthority(connection),owner=new CountReaderCompatibilityOwner(connection,authority),a1=admission(c1,1,'admission-one');
    let permitId=randomUUID();process.env.D4_COUNT_READER_COHORT=JSON.stringify(c1);
    process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId,expiresAt:Date.now()+60000,action:'admit',admission:a1});
    expect(await owner.admit(a1,context('admit',permitId,a1.admissionId,1))).toEqual({status:'admitted'});expect(await check(owner)).toBe(true);
    const revoke={version:1 as const,tenantId,commandId:'revoke-one',expectedGeneration:1,admissionId:a1.admissionId,admissionHash:a1.bodyHash};
    permitId=randomUUID();process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId,expiresAt:Date.now()+60000,action:'revoke',revocation:revoke});
    const ctx=context('revoke',permitId,a1.admissionId,1,revoke.commandId),proof=await authority.prepare(revoke,ctx),session=await connection.startSession();
    try{await expect(authority.withPrepared(proof,()=>session.withTransaction(async()=>{
      expect(await authority.assertInSession(session,proof,revoke)).toBe(true);throw new Error('fixture-rollback');}))).rejects.toThrow('fixture-rollback');}
    finally{await session.endSession();}
    expect(await check(owner)).toBe(true);expect(await owner.revoke(revoke,ctx)).toEqual({status:'revoked'});expect(await check(owner)).toBe(false);
    const a2=admission(c2,3,'admission-two');permitId=randomUUID();process.env.D4_COUNT_READER_COHORT=JSON.stringify(c2);
    process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId,expiresAt:Date.now()+60000,action:'admit',admission:a2});
    expect(await owner.admit(a2,context('admit',permitId,a2.admissionId,3))).toEqual({status:'admitted'});expect(await check(owner)).toBe(true);
    process.env.D4_COUNT_READER_COHORT=JSON.stringify(c1);expect(await check(owner)).toBe(false);
  });
});
