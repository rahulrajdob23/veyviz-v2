import {genericProviderOperationHash} from '../notification-decisions/generic-provider-operation';
import {policyHash} from './response-policy.contract';
import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from './response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {GenericObservationGrantProjection} from './response-policy-v2-generic-grant-projection';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('generic observation grant projection — real Mongo, no issuer transport',()=>{
 const dbName=`i3_grant_${randomUUID().replaceAll('-','')}`;let connection:Connection,owner:GenericObservationGrantProjection;
 beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord).init();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();owner=new GenericObservationGrantProjection(connection);});
 afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i3_grant_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
 const transact=async<T>(fn:(session:import('mongoose').ClientSession)=>Promise<T>)=>{const session=await connection.startSession();try{return await session.withTransaction(()=>fn(session));}finally{await session.endSession();}};
 it('requires both confirmed owners and refuses old or blocked generations',async()=>{
  const base={version:1 as const,tenantId:'tenant',registryId:'camera',clientId:'client',generation:1,commandId:'command',requestHash:'a'.repeat(64)};
  for(const issuer of ['iam','device_identity'] as const){const block={...base,issuer};await transact(session=>owner.blockInSession(session,block));
   await transact(session=>owner.confirmInSession(session,{...block,enabled:true,authorityHash:'b'.repeat(64),outcome:'applied'}));}
  const scope={tenantId:'tenant',registryId:'camera',clientId:'client',iamGeneration:1,deviceGeneration:1};
  await expect(transact(session=>owner.useInSession(session,scope))).resolves.toBeUndefined();
  await transact(session=>owner.blockInSession(session,{...base,issuer:'iam',generation:2,commandId:'revoke'}));
  const effects=connection.collection('grant_blocked_effects');
  await expect(transact(async session=>{await effects.insertOne({key:'must-roll-back'},{session});await owner.useInSession(session,scope);})).rejects.toThrow('generic_observation_grant_unavailable');
  expect(await effects.findOne({key:'must-roll-back'})).toBeNull();
  await expect(transact(session=>owner.confirmInSession(session,{...base,issuer:'iam',enabled:true,authorityHash:'b'.repeat(64),outcome:'applied'}))).rejects.toThrow();
 });
 it('withholds a block while a matching hash-bound provider attempt remains unresolved',async()=>{
  const base={version:1 as const,tenantId:'tenant-provider',registryId:'camera',clientId:'client',generation:1,commandId:'first',requestHash:'a'.repeat(64)};
  for(const issuer of ['iam','device_identity'] as const){const block={...base,issuer};await transact(session=>owner.blockInSession(session,block));await transact(session=>owner.confirmInSession(session,{...block,enabled:true,authorityHash:'b'.repeat(64),outcome:'applied'}));}
  const refs=[{tenantId:base.tenantId,registryId:base.registryId,clientId:base.clientId,iamGeneration:1,deviceGeneration:1,checkpointDigest:'c'.repeat(64)}],binding={tenantId:base.tenantId,claim:'fixture'};
  const operationBase={version:2 as const,kind:'generic_provider' as const,tenantId:base.tenantId,operationId:'operation',cutHash:'d'.repeat(64),registryIds:['camera'],simulatedGrantRefs:refs};
  const operation={...operationBase,inputHash:genericProviderOperationHash(operationBase,binding)};
  await transact(async session=>{await owner.useInSession(session,refs[0]);await connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).create([{tenantId:base.tenantId,policyId:'provider',kind:'i4.generic-provider-operation',key:operation.operationId,data:{operation,state:'open',status:'executing',providerExecution:{binding,bindingHash:policyHash(binding),cutHash:operation.cutHash}}}],{session});});
  await expect(transact(session=>owner.blockInSession(session,{...base,issuer:'iam',generation:2,commandId:'revoke'}))).rejects.toThrow('generic_observation_grant_unavailable');
  await connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).updateOne({tenantId:base.tenantId,kind:'i4.generic-provider-operation',key:operation.operationId},{$set:{'data.state':'committed','data.status':'complete'}}).exec();
  await expect(transact(session=>owner.blockInSession(session,{...base,issuer:'iam',generation:2,commandId:'revoke'}))).resolves.toMatchObject({state:'blocked'});
 });
 it('orders a provider admission paused before commit against the same grant BLOCK',async()=>{
  const base={version:1 as const,tenantId:'tenant-provider-race',registryId:'camera',clientId:'client',generation:1,commandId:'first',requestHash:'a'.repeat(64)};
  for(const issuer of ['iam','device_identity'] as const){const block={...base,issuer};await transact(session=>owner.blockInSession(session,block));await transact(session=>owner.confirmInSession(session,{...block,enabled:true,authorityHash:'b'.repeat(64),outcome:'applied'}));}
  const refs=[{tenantId:base.tenantId,registryId:base.registryId,clientId:base.clientId,iamGeneration:1,deviceGeneration:1,checkpointDigest:'c'.repeat(64)}],binding={tenantId:base.tenantId,claim:'race'};
  const identity={version:2 as const,kind:'generic_provider' as const,tenantId:base.tenantId,operationId:'provider-race',cutHash:'d'.repeat(64),registryIds:['camera'],simulatedGrantRefs:refs},operation={...identity,inputHash:genericProviderOperationHash(identity,binding)};
  let enter!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>{enter=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const admission=transact(async session=>{await owner.useInSession(session,refs[0]);await connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).create([{tenantId:base.tenantId,policyId:'provider',kind:'i4.generic-provider-operation',key:operation.operationId,data:{operation,state:'open',status:'executing',providerExecution:{binding,bindingHash:policyHash(binding),cutHash:operation.cutHash}}}],{session});enter();await gate;});
  await ready;const block=transact(session=>owner.blockInSession(session,{...base,issuer:'iam',generation:2,commandId:'revoke'}));release();await admission;await expect(block).rejects.toThrow('generic_observation_grant_unavailable');
 });
 it('orders a consuming transaction against a later block on the same grant row',async()=>{
  const base={version:1 as const,tenantId:'tenant-race',registryId:'camera',clientId:'client',generation:1,commandId:'command',requestHash:'a'.repeat(64)};
  for(const issuer of ['iam','device_identity'] as const){const block={...base,issuer};await transact(session=>owner.blockInSession(session,block));await transact(session=>owner.confirmInSession(session,{...block,enabled:true,authorityHash:'b'.repeat(64),outcome:'applied'}));}
  let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const marker=connection.collection('grant_race_markers');
  const operation=transact(async session=>{await owner.useInSession(session,{tenantId:'tenant-race',registryId:'camera',clientId:'client',iamGeneration:1,deviceGeneration:1});await marker.insertOne({key:'committed'},{session});entered();await gate;});
  await ready;const blocked=transact(session=>owner.blockInSession(session,{...base,issuer:'iam',generation:2,commandId:'revoke'}));
  release();await blocked;expect(await marker.findOne({key:'committed'})).not.toBeNull();await operation;
  await expect(transact(session=>owner.useInSession(session,{tenantId:'tenant-race',registryId:'camera',clientId:'client',iamGeneration:1,deviceGeneration:1}))).rejects.toThrow();
 },60000);

});
