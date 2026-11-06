// Cloud-only Mongo owner test. Release permit/provider evidence is an explicit fixture boundary.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {CountReaderAdmissionSchema,CountReaderCompatibilityOwner,type CountReaderReleaseAuthority} from './count-reader-compatibility.owner';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('count reader compatibility real transaction owner',()=>{
  let connection:Connection;const tenantId='tenant-reader',dbName=`d4_reader_${randomUUID().replaceAll('-','')}`;
  const image=`sha256:${'a'.repeat(64)}`,hash='b'.repeat(64),scope={tenantId,registryId:'camera-a',ruleId:'rule-a',episodeId:'episode-a',streamGeneration:1};
  const body={sourceRevision:'1'.repeat(40),helmRevision:4,images:{'alerts-service':image,'analytics-service':image,'topology-service':image,'api-gateway':image,
    web:image,'redis-publisher-lifecycle-service':image,'device-identity-service':image,signaling:image,'tenancy-service':image,'iam-service':image},chartDigest:image,valuesHash:hash};
  const cohort={cohortId:ruleEpisodeHash(body),...body},drain={version:1,tenantId,prepareId:'prepare',writerGeneration:3,throughJournalRevision:7,quiescedAt:100};
  const admissionBody={version:1,tenantId,admissionId:'admission-a',generation:1,mode:'canonical_detection_rows_v1',cohort,
    qualification:{ref:'official-read-qualification',hash},installedSmoke:{ref:'official-installed-smoke',hash},
    source:{prepareId:drain.prepareId,writerGeneration:drain.writerGeneration,throughJournalRevision:drain.throughJournalRevision,drainReceiptHash:ruleEpisodeHash(drain)},issuedAt:100};
  const admission=CountReaderAdmissionSchema.parse({...admissionBody,bodyHash:ruleEpisodeHash(admissionBody)});
  let current=true;
  const issued=new WeakSet<object>();
  const release:CountReaderReleaseAuthority={prepare:async()=>{const proof={};issued.add(proof);return proof;},
    withPrepared:async(proof,work)=>{if(!proof||typeof proof!=='object'||!issued.has(proof))throw new Error('fixture_capability_missing');return work();},
    assertInSession:async(session,proof)=>session.inTransaction()&&!!proof&&typeof proof==='object'&&issued.has(proof),
    currentCohortInSession:async(session,_tenant,actual)=>session.inTransaction()&&current&&ruleEpisodeHash(actual)===ruleEpisodeHash(cohort)};
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();const hello=await connection.db!.admin().command({hello:1});
    if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('transactional Mongo required');
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL).create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',
      data:{version:2,writerGeneration:drain.writerGeneration,throughJournalRevision:drain.throughJournalRevision,prepareId:drain.prepareId,drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},
      {tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:drain.prepareId,data:drain}]);},30000);
  afterAll(async()=>{await connection?.close();});
  const check=async(owner:CountReaderCompatibilityOwner)=>{const session=await connection.startSession();try{return await session.withTransaction(()=>owner.assertInSession(session,scope));}finally{await session.endSession();}};
  it('requires an issued release capability, exact installed cohort and SOURCE; revocation prevents subsequent reads',async()=>{
    await expect(new CountReaderCompatibilityOwner(connection).admit(admission,{})).rejects.toThrow('count_reader_compatibility_unavailable');
    const owner=new CountReaderCompatibilityOwner(connection,release);expect(await owner.admit(admission,{})).toEqual({status:'admitted'});
    expect(await owner.admit(admission,{})).toEqual({status:'duplicate'});expect(await check(owner)).toBe(true);
    current=false;expect(await check(owner)).toBe(false);current=true;
    const sourceKey={tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'};
    await connection.model(RESPONSE_POLICY_MODEL).updateOne(sourceKey,{$set:{'data.writerGeneration':4}});
    await expect(check(owner)).rejects.toThrow('count_reader_compatibility_unavailable');
    await connection.model(RESPONSE_POLICY_MODEL).updateOne(sourceKey,{$set:{'data.writerGeneration':drain.writerGeneration}});
    await connection.model(RESPONSE_POLICY_MODEL).updateOne(sourceKey,{$set:{'data.status':'inactive'}});
    await expect(check(owner)).rejects.toThrow('count_reader_compatibility_unavailable');
    await connection.model(RESPONSE_POLICY_MODEL).updateOne(sourceKey,{$set:{'data.status':'active'}});
    const revoke={version:1,tenantId,commandId:'revoke-a',expectedGeneration:1,admissionId:admission.admissionId,admissionHash:admission.bodyHash};
    expect(await owner.revoke(revoke,{})).toEqual({status:'revoked'});expect(await check(owner)).toBe(false);
    expect(await owner.revoke(revoke,{})).toEqual({status:'duplicate'});
    await expect(owner.admit(admission,{})).rejects.toThrow('count_reader_compatibility_unavailable');
  });
});
