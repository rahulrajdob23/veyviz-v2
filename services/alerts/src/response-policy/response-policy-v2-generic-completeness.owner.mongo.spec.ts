import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {GenericObservationCompletenessOwner,guardUncertifiedObservationEventInSession,type GenericObservationCapabilityOwner} from './response-policy-v2-generic-completeness.owner';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {GenericObservationGrantProjection} from './response-policy-v2-generic-grant-projection';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('generic checkpoint candidate — real Mongo, qualification owner double',()=>{
 const dbName=`i3_observation_${randomUUID().replaceAll('-','')}`;let connection:Connection;
 beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();});
 afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i3_observation_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
 it('persists only a candidate, preserves exact replay, and refuses a gap or conflicting reuse',async()=>{
  const authorize=jest.fn(async(_session:unknown,_scope:unknown,now:number)=>({origin:'simulated' as const,iamGeneration:1,deviceGeneration:1,qualificationHash:'a'.repeat(64),maxClockErrorMs:10,maxPrecisionMs:1,maxLatenessMs:10,clockLowerAt:now,clockUpperAt:now,validUntil:10000}));
  const capability:GenericObservationCapabilityOwner={usesConnection:value=>value===connection,assertCurrentInSession:authorize,assertEpochActivationInSession:async()=>({qualificationHash:'a'.repeat(64),activationHash:'e'.repeat(64),epochStartUpperAt:100,validUntil:10000})};
  const source={usesObservationConnection:(value:Connection)=>value===connection,assertObservationWriterInSession:async()=>({controlHash:'c'.repeat(64),writerGeneration:1}),readRetainedGenericInSession:async()=>null};
  const grant=new GenericObservationGrantProjection(connection),owner=new GenericObservationCompletenessOwner(connection,capability,grant,source),identity={tenantId:'tenant',principalId:'client'};
  const body={version:1,checkpointId:'cp',registryId:'camera',sourceId:'custom',sourceRevision:'b'.repeat(64),capabilityId:'detector',capabilityRevision:'r1',correlationDomain:'camera',epoch:'epoch',previousCheckpointHash:'0'.repeat(64),firstSequence:1,lastSequence:1,lowerAt:100,upperAt:200,watermark:200,lowerInclusive:true,upperInclusive:true,clockErrorMs:1,dispositions:[{kind:'observed_no_match',sequence:1}]};
  const run=async(raw:unknown)=>{const session=await connection.startSession();try{return await session.withTransaction(()=>owner.commitInSession(session,identity,raw,1000));}finally{await session.endSession();}};
  for(const issuer of ['iam','device_identity'] as const){const command={version:1 as const,tenantId:identity.tenantId,registryId:'camera',clientId:'client',issuer,generation:1,commandId:'grant',requestHash:'f'.repeat(64)};
    const session=await connection.startSession();try{await session.withTransaction(async()=>{await grant.blockInSession(session,command);await grant.confirmInSession(session,{...command,enabled:true,authorityHash:'e'.repeat(64),outcome:'applied'});});}finally{await session.endSession();}}
  const initial=await connection.startSession();try{await initial.withTransaction(()=>owner.startEpochInSession(initial,identity,{registryId:'camera',sourceId:'custom',sourceRevision:'b'.repeat(64),capabilityId:'detector',capabilityRevision:'r1',correlationDomain:'camera',epoch:'epoch'},1000));}finally{await initial.endSession();}
  const activation=await connection.startSession();try{await activation.withTransaction(()=>owner.activateEpochInSession(activation,identity,{registryId:'camera',sourceId:'custom',sourceRevision:'b'.repeat(64),capabilityId:'detector',capabilityRevision:'r1',correlationDomain:'camera',epoch:'epoch'},1000));}finally{await activation.endSession();}
  const first=await run(body);expect(first).toMatchObject({status:'candidate'});authorize.mockClear();expect(await run(body)).toEqual({status:'duplicate',digest:first!.digest});expect(authorize).not.toHaveBeenCalled();
  await expect(run({...body,upperAt:199})).rejects.toThrow();
  await expect(run({...body,checkpointId:'gap',firstSequence:3,lastSequence:3,previousCheckpointHash:first!.digest,dispositions:[{kind:'observed_no_match',sequence:3}]})).rejects.toThrow();
  expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({tenantId:'tenant',kind:'i3.generic-observation-checkpoint'})).toBe(1);
  const reader=async()=>{const session=await connection.startSession();try{return await session.withTransaction(()=>owner.readCurrentInSession(session,identity,body,{selectorId:'missing',scopeHash:'d'.repeat(64),acceptedFactIds:[]},1000));}finally{await session.endSession();}};
  expect(await reader()).toMatchObject({proof:{gapFree:true,sourceId:'custom'},validUntil:10000});
  // A retained unsequenced source event cannot be hidden by a no-match checkpoint.
  await connection.model(RESPONSE_POLICY_MODEL).create({tenantId:'tenant',policyId:sourceControlPolicyId('tenant'),kind:'i4.source-actionable',key:'unsequenced',data:{fact:{registryId:'camera',typeKey:'custom',occurredAt:150,edge:'exact_type'}}});
  expect(await reader()).toBeNull();
  const session=await connection.startSession();try{
    await expect(session.withTransaction(()=>guardUncertifiedObservationEventInSession(connection,session,{tenantId:'tenant',registryId:'camera',sourceId:'custom'}))).rejects.toThrow('generic_observation_completeness_unavailable');
    await expect(session.withTransaction(()=>guardUncertifiedObservationEventInSession(connection,session,{tenantId:'tenant',registryId:'camera',sourceId:'unrelated'}))).resolves.toBeUndefined();
  }finally{await session.endSession();}
 });
 it.each([2,5,7,10,15])('keeps %i-minute simulated interval unavailable before watermark, then reads exact bounded coverage',async minutes=>{
  const upper=100+minutes*60000,now=upper+1000,identity={tenantId:`tenant-${minutes}`,principalId:'client'};
  const capability:GenericObservationCapabilityOwner={usesConnection:value=>value===connection,assertCurrentInSession:async(_session,_scope,observed)=>({origin:'simulated',iamGeneration:1,deviceGeneration:1,qualificationHash:'a'.repeat(64),maxClockErrorMs:10,maxPrecisionMs:1,maxLatenessMs:10,clockLowerAt:observed,clockUpperAt:observed,validUntil:now+10000}),
    assertEpochActivationInSession:async()=>({qualificationHash:'a'.repeat(64),activationHash:'e'.repeat(64),epochStartUpperAt:100,validUntil:now+10000})};
  const source={usesObservationConnection:(value:Connection)=>value===connection,assertObservationWriterInSession:async()=>({controlHash:'c'.repeat(64),writerGeneration:1}),readRetainedGenericInSession:async()=>null};
  const grant=new GenericObservationGrantProjection(connection),owner=new GenericObservationCompletenessOwner(connection,capability,grant,source),scope={registryId:'camera',sourceId:'custom',sourceRevision:'b'.repeat(64),capabilityId:'detector',capabilityRevision:'r1',correlationDomain:'camera',epoch:'epoch'};
  const body={version:1,checkpointId:'cp',...scope,previousCheckpointHash:'0'.repeat(64),firstSequence:1,lastSequence:1,lowerAt:100,upperAt:upper,watermark:upper,lowerInclusive:true,upperInclusive:true,clockErrorMs:1,dispositions:[{kind:'observed_no_match',sequence:1}]};
  const transaction=async<T>(work:(session:import('mongoose').ClientSession)=>Promise<T>)=>{const session=await connection.startSession();try{return await session.withTransaction(()=>work(session));}finally{await session.endSession();}};
  for(const issuer of ['iam','device_identity'] as const){const command={version:1 as const,tenantId:identity.tenantId,registryId:'camera',clientId:'client',issuer,generation:1,commandId:'grant',requestHash:'f'.repeat(64)};
    await transaction(async session=>{await grant.blockInSession(session,command);await grant.confirmInSession(session,{...command,enabled:true,authorityHash:'e'.repeat(64),outcome:'applied'});});}
  await transaction(session=>owner.startEpochInSession(session,identity,scope,now));
  await transaction(session=>owner.activateEpochInSession(session,identity,scope,now));
  await expect(transaction(session=>owner.commitInSession(session,identity,body,upper-1))).rejects.toThrow();
  await transaction(session=>owner.commitInSession(session,identity,body,now));
  expect(await transaction(session=>owner.readCurrentInSession(session,identity,body,{selectorId:'b',scopeHash:'d'.repeat(64),acceptedFactIds:[]},upper-1))).toBeNull();
  expect(await transaction(session=>owner.readCurrentInSession(session,identity,body,{selectorId:'b',scopeHash:'d'.repeat(64),acceptedFactIds:[]},now))).toMatchObject({proof:{origin:'simulated',upper,watermark:upper}});
 });

});
