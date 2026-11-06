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
    let permitId=randomUUID();const makeContinuity=(a:ReturnType<typeof admission>,id:string)=>({version:1,cohortId:a.cohort.cohortId,predecessor:{helmRevision:a.cohort.helmRevision,sourceRevision:a.cohort.sourceRevision},successor:{helmRevision:a.cohort.helmRevision+1,sourceRevision:a.cohort.sourceRevision},permitId:id,tenantId,admissionId:a.admissionId,generation:a.generation,qualification:a.qualification,installedSmoke:a.installedSmoke});let continuity=makeContinuity(a1,permitId);process.env.D4_COUNT_READER_COHORT=JSON.stringify(c1);
    process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId,expiresAt:Date.now()+60000,action:'admit',admission:a1,continuity});
    expect(await owner.admit(a1,context('admit',permitId,a1.admissionId,1))).toEqual({status:'admitted'});expect(await check(owner)).toBe(true);const validPermit=process.env.D4_COUNT_READER_PERMIT!;const stale=JSON.parse(validPermit);delete stale.continuity;process.env.D4_COUNT_READER_PERMIT=JSON.stringify(stale);expect(await check(owner)).toBe(true);process.env.D4_COUNT_READER_PERMIT=validPermit;
    const revoke={version:1 as const,tenantId,commandId:'revoke-one',expectedGeneration:1,admissionId:a1.admissionId,admissionHash:a1.bodyHash};
    permitId=randomUUID();process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId,expiresAt:Date.now()+60000,action:'revoke',revocation:revoke,continuity:{...continuity,permitId,predecessor:{helmRevision:c1.helmRevision+1,sourceRevision:c1.sourceRevision},successor:{helmRevision:c1.helmRevision+2,sourceRevision:c1.sourceRevision}}});
    const ctx=context('revoke',permitId,a1.admissionId,1,revoke.commandId),proof=await authority.prepare(revoke,ctx),session=await connection.startSession();
    try{await expect(authority.withPrepared(proof,()=>session.withTransaction(async()=>{
      expect(await authority.assertInSession(session,proof,revoke)).toBe(true);throw new Error('fixture-rollback');}))).rejects.toThrow('fixture-rollback');}
    finally{await session.endSession();}
    expect(await check(owner)).toBe(true);expect(await owner.revoke(revoke,ctx)).toEqual({status:'revoked'});expect(await check(owner)).toBe(false);process.env.D4_COUNT_READER_PERMIT=validPermit;expect(await check(owner)).toBe(false);
    const a2=admission(c2,3,'admission-two');permitId=randomUUID();process.env.D4_COUNT_READER_COHORT=JSON.stringify(c2);continuity=makeContinuity(a2,permitId);
    process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId,expiresAt:Date.now()+60000,action:'admit',admission:a2,continuity});
    expect(await owner.admit(a2,context('admit',permitId,a2.admissionId,3))).toEqual({status:'admitted'});expect(await check(owner)).toBe(true);
    process.env.D4_COUNT_READER_COHORT=JSON.stringify(c1);process.env.D4_COUNT_READER_PERMIT=validPermit;expect(await check(owner)).toBe(false);
  });
  it('revokes an exact legacy head without granting successor authority or permitting old admission replay',async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='fixture-internal-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const tenant='tenant-legacy-reader',sourceDrain={...drain,tenantId:tenant,prepareId:'legacy-source'},partition={tenantId:tenant,policyId:sourceControlPolicyId(tenant)};
    await connection.model(RESPONSE_POLICY_MODEL).create([{...partition,kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:sourceDrain.writerGeneration,throughJournalRevision:sourceDrain.throughJournalRevision,prepareId:sourceDrain.prepareId,drainReceiptHash:ruleEpisodeHash(sourceDrain),status:'active'}},{...partition,kind:SOURCE_DRAIN_KIND,key:sourceDrain.prepareId,data:sourceDrain}]);
    const {bodyHash:_unused,...priorBody}=admission(c1,1,'legacy-admission');const body={...priorBody,tenantId:tenant,source:{prepareId:sourceDrain.prepareId,writerGeneration:sourceDrain.writerGeneration,throughJournalRevision:sourceDrain.throughJournalRevision,drainReceiptHash:ruleEpisodeHash(sourceDrain)}};const original=CountReaderAdmissionSchema.parse({...body,bodyHash:ruleEpisodeHash(body)});
    const authority=new ConfiguredCountReaderReleaseAuthority(connection),owner=new CountReaderCompatibilityOwner(connection,authority),id=randomUUID(),continuity={version:1,cohortId:c1.cohortId,predecessor:{helmRevision:c1.helmRevision,sourceRevision:c1.sourceRevision},successor:{helmRevision:c1.helmRevision+1,sourceRevision:c1.sourceRevision},permitId:id,tenantId:tenant,admissionId:original.admissionId,generation:1,qualification:original.qualification,installedSmoke:original.installedSmoke};
    const admitPermit={version:1,permitId:id,expiresAt:Date.now()+60000,action:'admit',admission:original,continuity};process.env.D4_COUNT_READER_COHORT=JSON.stringify(c1);process.env.D4_COUNT_READER_PERMIT=JSON.stringify(admitPermit);
    const call=(action:'admit'|'revoke',permitId:string,commandId?:string)=>({internalToken:'fixture-internal-token',request:{version:1,tenantId:tenant,permitId,admissionId:original.admissionId,generation:1,action,...(commandId?{commandId}:{})}});
    expect(await owner.admit(original,call('admit',id))).toEqual({status:'admitted'});
    const model=connection.model(RESPONSE_POLICY_MODEL),key={...partition,kind:'d4.reader-installed-cohort',key:'head'};
    // Reconstruct the persisted pre-continuity head as a migration fixture; owner transactions below are real.
    await model.updateOne(key,{$unset:{'data.continuityHash':1,'data.continuity':1}});const checkLegacy=async()=>{const session=await connection.startSession();try{return await session.withTransaction(()=>owner.assertInSession(session,{...scope,tenantId:tenant}));}finally{await session.endSession();}};
    expect(await checkLegacy()).toBe(false);
    const revoke={version:1 as const,tenantId:tenant,commandId:'legacy-revoke',expectedGeneration:1,admissionId:original.admissionId,admissionHash:original.bodyHash},revokeId=randomUUID();
    process.env.D4_COUNT_READER_PERMIT=JSON.stringify({version:1,permitId:revokeId,expiresAt:Date.now()+60000,action:'revoke',revocation:revoke});
    process.env.D4_COUNT_READER_COHORT=JSON.stringify(c2);await expect(owner.revoke(revoke,call('revoke',revokeId,revoke.commandId))).rejects.toThrow();process.env.D4_COUNT_READER_COHORT=JSON.stringify(c1);
    await model.updateOne(key,{$set:{'data.continuityHash':'f'.repeat(64)}});await expect(owner.revoke(revoke,call('revoke',revokeId,revoke.commandId))).rejects.toThrow();await model.updateOne(key,{$unset:{'data.continuityHash':1,'data.continuity':1}});
    expect(await owner.revoke(revoke,call('revoke',revokeId,revoke.commandId))).toEqual({status:'revoked'});expect(await owner.revoke(revoke,call('revoke',revokeId,revoke.commandId))).toEqual({status:'duplicate'});
    process.env.D4_COUNT_READER_PERMIT=JSON.stringify(admitPermit);expect(await checkLegacy()).toBe(false);await expect(owner.admit(original,call('admit',id))).rejects.toThrow();
  });

  it('keeps tenant A current through tenant B permit rotation and revokes each independently',async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='fixture-internal-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.D4_COUNT_READER_COHORT=JSON.stringify(c1);
    const authority=new ConfiguredCountReaderReleaseAuthority(connection),owner=new CountReaderCompatibilityOwner(connection,authority),model=connection.model(RESPONSE_POLICY_MODEL);
    const issue=async(tenant:string)=>{const receipt={...drain,tenantId:tenant,prepareId:`source-${tenant}`},partition={tenantId:tenant,policyId:sourceControlPolicyId(tenant)};
      await model.create([{...partition,kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:receipt.writerGeneration,throughJournalRevision:receipt.throughJournalRevision,prepareId:receipt.prepareId,drainReceiptHash:ruleEpisodeHash(receipt),status:'active'}},{...partition,kind:SOURCE_DRAIN_KIND,key:receipt.prepareId,data:receipt}]);
      const {bodyHash:_unused,...prior}=admission(c1,1,`admission-${tenant}`),body={...prior,tenantId:tenant,source:{prepareId:receipt.prepareId,writerGeneration:receipt.writerGeneration,throughJournalRevision:receipt.throughJournalRevision,drainReceiptHash:ruleEpisodeHash(receipt)}};return CountReaderAdmissionSchema.parse({...body,bodyHash:ruleEpisodeHash(body)});};
    const a=await issue('tenant-reader-a'),b=await issue('tenant-reader-b');
    const select=(input:typeof a,action:'admit'|'revoke',predecessor:number)=>{const permitId=randomUUID(),continuity={version:1,cohortId:c1.cohortId,predecessor:{helmRevision:predecessor,sourceRevision:c1.sourceRevision},successor:{helmRevision:predecessor+1,sourceRevision:c1.sourceRevision},permitId,tenantId:input.tenantId,admissionId:input.admissionId,generation:input.generation,qualification:input.qualification,installedSmoke:input.installedSmoke};
      const revocation={version:1 as const,tenantId:input.tenantId,commandId:`revoke-${input.tenantId}`,expectedGeneration:input.generation,admissionId:input.admissionId,admissionHash:input.bodyHash};process.env.D4_COUNT_READER_PERMIT=JSON.stringify(action==='admit'?{version:1,permitId,expiresAt:Date.now()+60000,action,admission:input,continuity}:{version:1,permitId,expiresAt:Date.now()+60000,action,revocation,continuity});return {revocation,ctx:{internalToken:'fixture-internal-token',request:{version:1,tenantId:input.tenantId,permitId,admissionId:input.admissionId,generation:input.generation,action,...(action==='revoke'?{commandId:revocation.commandId}:{})}}};};
    const current=async(tenant:string)=>{const session=await connection.startSession();try{return await session.withTransaction(()=>owner.assertInSession(session,{...scope,tenantId:tenant}));}finally{await session.endSession();}};
    const first=select(a,'admit',c1.helmRevision);expect(await owner.admit(a,first.ctx)).toEqual({status:'admitted'});const second=select(b,'admit',c1.helmRevision+1);expect(await owner.admit(b,second.ctx)).toEqual({status:'admitted'});expect(await current(a.tenantId)).toBe(true);expect(await current(b.tenantId)).toBe(true);
    const revokeA=select(a,'revoke',c1.helmRevision+2);expect(await owner.revoke(revokeA.revocation,revokeA.ctx)).toEqual({status:'revoked'});expect(await current(a.tenantId)).toBe(false);expect(await current(b.tenantId)).toBe(true);
    const revokeB=select(b,'revoke',c1.helmRevision+3);expect(await owner.revoke(revokeB.revocation,revokeB.ctx)).toEqual({status:'revoked'});expect(await current(b.tenantId)).toBe(false);const old=select(a,'admit',c1.helmRevision);await expect(owner.admit(a,old.ctx)).rejects.toThrow();expect(await current(a.tenantId)).toBe(false);
  });

});
