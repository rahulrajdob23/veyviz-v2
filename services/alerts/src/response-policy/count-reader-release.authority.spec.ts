import type {ClientSession,Connection} from 'mongoose';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {CountReaderReleaseController} from './count-reader-release.controller';
import {ConfiguredCountReaderReleaseAuthority} from './count-reader-release.authority';
import {CountReaderAdmissionSchema,type CountReaderAdmission,type CountReaderCompatibilityOwner} from './count-reader-compatibility.owner';

describe('count reader private release capability â€” synthetic installed-record fixture',()=>{
  const keys=['D4_COUNT_READER_PERMIT','D4_COUNT_READER_COHORT','D4_COUNT_READER_CAPABILITY_SCOPE','INTERNAL_SERVICE_TOKEN','INTERNAL_SERVICE_TOKEN_FILE'] as const;
  let before:Record<string,string|undefined>,admission:Extract<CountReaderAdmission,{mode:'canonical_detection_rows_v1'}>;
  const connection={model:()=>({})} as unknown as Connection,session={inTransaction:()=>true} as ClientSession,permitId='11111111-2222-4333-8444-555555555555';
  const request=()=>({version:1,tenantId:'tenant-a',admissionId:'admission-a',generation:1,permitId,action:'admit',internalToken:'fixture-token'});
  const continuity=()=>({version:1,cohortId:admission.cohort.cohortId,predecessor:{helmRevision:admission.cohort.helmRevision,sourceRevision:admission.cohort.sourceRevision},successor:{helmRevision:admission.cohort.helmRevision+1,sourceRevision:admission.cohort.sourceRevision},permitId,tenantId:admission.tenantId,admissionId:admission.admissionId,generation:admission.generation,qualification:admission.qualification,installedSmoke:admission.installedSmoke});
  const permit=()=>({version:1,permitId,expiresAt:Date.now()+60000,action:'admit',admission,continuity:continuity()});
  beforeEach(()=>{
    before=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const body={sourceRevision:'a'.repeat(40),helmRevision:263,images:Object.fromEntries(['alerts-service','analytics-service','topology-service','api-gateway','web','redis-publisher-lifecycle-service','device-identity-service','signaling','tenancy-service','iam-service'].map(key=>[key,`sha256:${'b'.repeat(64)}`])),chartDigest:`sha256:${'c'.repeat(64)}`,valuesHash:'d'.repeat(64)};
    const cohort={...body,cohortId:ruleEpisodeHash(body)},value={version:1 as const,tenantId:'tenant-a',admissionId:'admission-a',generation:1,mode:'canonical_detection_rows_v1' as const,cohort,
      qualification:{ref:'fixture-qualified',hash:'e'.repeat(64)},installedSmoke:{ref:'fixture-smoke',hash:'f'.repeat(64)},
      source:{prepareId:'prepare-a',writerGeneration:7,throughJournalRevision:1,drainReceiptHash:'1'.repeat(64)},issuedAt:Date.now()};
    admission={...value,bodyHash:ruleEpisodeHash(value)} as Extract<CountReaderAdmission,{mode:'canonical_detection_rows_v1'}>;
    process.env.D4_COUNT_READER_COHORT=JSON.stringify(cohort);process.env.D4_COUNT_READER_PERMIT=JSON.stringify(permit());
  });
  afterEach(()=>{for(const key of keys){if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}});
  async function valid(){
    const authority=new ConfiguredCountReaderReleaseAuthority(connection),{internalToken,...body}=request(),context={request:body,internalToken};
    const proof=await authority.prepare(admission,context);
    expect(authority.selected(context).input).toEqual(admission);
    const work=jest.fn(async()=> 'completed');expect(await authority.withPrepared(proof,work)).toBe('completed');expect(work).toHaveBeenCalledTimes(1);
    return {authority,context};
  }
  it('derives the exact admission from installed configuration and consumes its private capability',async()=>{
    const {authority,context}=await valid(),proof=await authority.prepare(admission,context);
    const owner={admit:jest.fn(async()=>({status:'admitted'})),revoke:jest.fn()},controller=new CountReaderReleaseController(authority,owner as unknown as CountReaderCompatibilityOwner);
    expect(await controller.execute(request())).toEqual({data:{status:'admitted'}});expect(owner.admit).toHaveBeenCalledWith(admission,context);expect(owner.revoke).not.toHaveBeenCalled();
    await expect(authority.assertInSession(session,{},admission)).rejects.toThrow('count_reader_release_permit_required');
    await authority.withPrepared(proof,async()=>expect(await authority.assertInSession(session,proof,{...admission,tenantId:'tenant-b'})).toBe(false));
    await expect(authority.withPrepared(proof,async()=>undefined)).rejects.toThrow('count_reader_release_permit_required');
  });
  it.each(['tenantId','admissionId','generation','permitId','internalToken'] as const)('rejects a changed %s after a valid example',async key=>{
    await valid();const authority=new ConfiguredCountReaderReleaseAuthority(connection),owner={admit:jest.fn(),revoke:jest.fn()},controller=new CountReaderReleaseController(authority,owner as unknown as CountReaderCompatibilityOwner);
    const changed={...request(),[key]:key==='generation'?2:key==='permitId'?'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee':'changed'};
    await expect(controller.execute(changed)).rejects.toThrow(key==='internalToken'?'invalid internal token for Count reader release owner':'count_reader_release_permit_required');expect(owner.admit).not.toHaveBeenCalled();expect(owner.revoke).not.toHaveBeenCalled();
  });
  it('rejects caller-supplied record facts and expired or changed release configuration',async()=>{
    const {authority,context}=await valid(),owner={admit:jest.fn(),revoke:jest.fn()},controller=new CountReaderReleaseController(authority,owner as unknown as CountReaderCompatibilityOwner);
    await expect(controller.execute({...request(),admission})).rejects.toMatchObject({name:'ZodError'});
    const proof=await authority.prepare(admission,context);process.env.D4_COUNT_READER_PERMIT=JSON.stringify({...permit(),expiresAt:Date.now()-1});
    await expect(authority.withPrepared(proof,async()=>undefined)).rejects.toThrow('count_reader_release_permit_required');
    delete process.env.D4_COUNT_READER_COHORT;expect(await authority.currentCohortInSession(session,admission.tenantId,admission.cohort)).toBe(false);
  });
  it.each(['cohortId','successorRevision','sourceRevision','permitId','tenantId','admissionId','generation','qualification','installedSmoke'] as const)('rejects altered continuity %s',async key=>{
    const authority=new ConfiguredCountReaderReleaseAuthority(connection),{internalToken,...body}=request(),installed=JSON.parse(process.env.D4_COUNT_READER_PERMIT!),continuity=installed.continuity;
    if(key==='successorRevision')continuity.successor.helmRevision++;else if(key==='sourceRevision')continuity.successor.sourceRevision='b'.repeat(40);else if(key==='qualification'||key==='installedSmoke')continuity[key].hash='a'.repeat(64);else if(key==='generation')continuity.generation++;else if(key==='cohortId')continuity.cohortId='b'.repeat(64);else if(key==='permitId')continuity.permitId='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';else continuity[key]='changed';
    process.env.D4_COUNT_READER_PERMIT=JSON.stringify({...installed,continuity});await expect(authority.prepare(admission,{request:body,internalToken})).rejects.toThrow('count_reader_release_permit_required');
  });

  it('binds controlled admission to the current static tenant and camera scope before issuing a capability',async()=>{
    const {bodyHash:_hash,installedSmoke:_smoke,...old}=admission,capabilityQualification={version:1 as const,kind:'installed_reader_capability_qualification' as const,reference:{ref:'probe',hash:'e'.repeat(64)},tenantId:'tenant-a',registryIds:['camera-a']},body={...old,mode:'controlled_detection_rows_v1' as const,capabilityQualification},controlled={...body,bodyHash:ruleEpisodeHash(body)},proof={...continuity(),version:2,capabilityQualification:capabilityQualification.reference} as Record<string,unknown>;delete proof.installedSmoke;
    process.env.D4_COUNT_READER_CAPABILITY_SCOPE=JSON.stringify({tenantId:'tenant-a',registryIds:['camera-a']});process.env.D4_COUNT_READER_PERMIT=JSON.stringify({...permit(),admission:controlled,continuity:proof});const authority=new ConfiguredCountReaderReleaseAuthority(connection),{internalToken,...requestBody}=request(),context={request:requestBody,internalToken};expect(await authority.prepare(controlled,context)).toBeDefined();
    process.env.D4_COUNT_READER_CAPABILITY_SCOPE=JSON.stringify({tenantId:'tenant-a',registryIds:['camera-b']});await expect(authority.prepare(controlled,context)).rejects.toThrow('count_reader_release_permit_required');
  });

  it('retains the original canonical admission bytes and hash without controlled fields',()=>{
    const parsed=CountReaderAdmissionSchema.parse(admission);expect(parsed).toEqual(admission);const {bodyHash,...body}=parsed;expect(ruleEpisodeHash(body)).toBe(bodyHash);expect('capabilityQualification' in parsed).toBe(false);
  });

});
