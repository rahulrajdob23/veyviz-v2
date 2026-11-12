import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {GenericObservationAuthorizationFence} from './generic-observation-authorization-fence.service';
const uri=process.env.IAM_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('IAM simulated observation authorization fence',()=>{
 let connection:Connection;const dbName=`iam_observation_${randomUUID().replaceAll('-','')}`;
 beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();});
 afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^iam_observation_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
 it('commits the block before the authorization mutation and fences enrollment while pending',async()=>{
  let enter!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>{enter=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const owner=new GenericObservationAuthorizationFence(connection,{block:async input=>{const retained=await owner.readCommand(input.commandId);expect(retained.phase).toBe('reserved');enter();await gate;return {...input,state:'blocked',currentGeneration:input.generation,result:'accepted'};}});
  await owner.onModuleInit();await owner.enroll('tenant','camera','client');let mutated=false;
  const mutation=owner.run({tenantId:'tenant'},'binding_deleted',async session=>{await connection.collection('iam_fixture_effects').insertOne({kind:'mutation'},{session});mutated=true;});
  await ready;expect(mutated).toBe(false);await expect(owner.enroll('tenant','camera2','client')).rejects.toThrow('generic_observation_authorization_unavailable');release();await mutation;
  expect(await connection.collection('iam_fixture_effects').findOne({kind:'mutation'})).not.toBeNull();
 });
 it('refuses a global catalog mutation while any tenant command is pending',async()=>{
  let enter!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>{enter=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const owner=new GenericObservationAuthorizationFence(connection,{block:async input=>{enter();await gate;return {...input,state:'blocked',currentGeneration:input.generation,result:'accepted'};}});await owner.onModuleInit();await owner.enroll('tenant-global-race','camera','client');
  const mutation=owner.run({tenantId:'tenant-global-race'},'binding_changed',async()=>undefined);await ready;let globalInvoked=false;
  await expect(owner.run({global:true},'permission_deleted',async()=>{globalInvoked=true;})).rejects.toThrow('generic_observation_authorization_unavailable');expect(globalInvoked).toBe(false);release();await mutation;
 });
 it('reuses one scoped ARM command after an unknown block and rejects a different camera',async()=>{
  let first=true;const commandIds:string[]=[];const owner=new GenericObservationAuthorizationFence(connection,{block:async input=>{commandIds.push(input.commandId);if(first){first=false;throw new Error('unknown block');}return {...input,state:'blocked',currentGeneration:input.generation,result:'duplicate'};},confirm:async input=>{const {enabled:_enabled,authorityHash:_hash,outcome:_outcome,...base}=input;return {...base,state:'confirmed',currentGeneration:input.generation,result:'accepted'};}});await owner.onModuleInit();
  await expect(owner.arm('tenant-arm','camera','client','request',async()=>true,'a'.repeat(64))).rejects.toThrow('unknown block');
  const retained=await owner.arm('tenant-arm','camera','client','request',async()=>true,'a'.repeat(64));expect(retained.registryId).toBe('camera');expect(new Set(commandIds).size).toBe(1);
  await expect(owner.arm('tenant-arm','camera','client','request',async()=>true,'b'.repeat(64))).rejects.toThrow();
  await expect(owner.arm('tenant-arm','foreign-camera','client','request',async()=>true,'a'.repeat(64))).rejects.toThrow();
  await expect(owner.arm('tenant-arm','camera','client','request',async()=>false,'a'.repeat(64))).rejects.toThrow();
 });
 it('does not call Alerts for a tenant without simulated cohorts',async()=>{
  let calls=0;const owner=new GenericObservationAuthorizationFence(connection,{block:async()=>{calls++;throw new Error('unexpected_block');}});
  await owner.onModuleInit();await owner.run({tenantId:'tenant-without-cohort'},'binding_changed',async session=>{await connection.collection('iam_fixture_effects').insertOne({kind:'no-cohort'},{session});});
  expect(calls).toBe(0);expect(await connection.collection('iam_fixture_effects').findOne({kind:'no-cohort'})).not.toBeNull();
 });
 it('blocks every enrolled tenant before a relevant global catalog mutation',async()=>{
  const seen:string[]=[];const owner=new GenericObservationAuthorizationFence(connection,{block:async input=>{seen.push(input.tenantId);return {...input,state:'blocked',currentGeneration:input.generation,result:'accepted'};}});
  await owner.onModuleInit();await owner.enroll('global-a','camera','client');await owner.enroll('global-b','camera','client');
  await owner.run({global:true},'permission_deleted',async session=>{expect(seen).toEqual(expect.arrayContaining(['global-a','global-b']));await connection.collection('iam_fixture_effects').insertOne({kind:'global'},{session});});
  expect(await connection.collection('iam_fixture_effects').findOne({kind:'global'})).not.toBeNull();
 });
 it('does not invoke a mutation or allow enrollment after an unknown block outcome',async()=>{
  let commandId='',fail=true;const owner=new GenericObservationAuthorizationFence(connection,{block:async input=>{commandId=input.commandId;if(fail)throw new Error('timeout');return {...input,state:'blocked',currentGeneration:input.generation,result:'duplicate'};}});await owner.onModuleInit();await owner.enroll('tenant-failed','camera','client');let invoked=false;
  await expect(owner.run({tenantId:'tenant-failed'},'role_deleted',async()=>{invoked=true;})).rejects.toThrow('timeout');expect(invoked).toBe(false);
  await expect(owner.enroll('tenant-failed','other','client')).rejects.toThrow('generic_observation_authorization_unavailable');
  fail=false;await owner.redeliverBlocks(commandId);expect((await owner.readCommand(commandId)).phase).toBe('blocked');expect(invoked).toBe(false);await owner.cancelPending(commandId);expect((await owner.readCommand(commandId)).phase).toBe('cancelled');
  await expect(owner.enroll('tenant-failed','other','client')).resolves.toBeDefined();
 });
 it('exposes only the matching current applied IAM arm and denies pending or completed revoke',async()=>{
  let enter!:()=>void,release!:()=>void;const ready=new Promise<void>(r=>{enter=r;}),gate=new Promise<void>(r=>{release=r;});
  const owner=new GenericObservationAuthorizationFence(connection,{block:async input=>{if(input.generation>1){enter();await gate;}return {...input,state:'blocked',currentGeneration:input.generation,result:'accepted'};},confirm:async input=>{const {enabled:_e,authorityHash:_a,outcome:_o,...base}=input;return {...base,state:'confirmed',currentGeneration:input.generation,result:'accepted'};}});await owner.onModuleInit();
  const request={version:1 as const,tenantId:'tenant-current-arm',registryId:'camera',clientId:'client',requestId:'request',payloadHash:'a'.repeat(64)};
  await expect(owner.readCurrentArm(request)).rejects.toThrow();await owner.arm(request.tenantId,request.registryId,request.clientId,request.requestId,async()=>true,request.payloadHash);
  expect((await owner.readCurrentArm(request)).generation).toBe(1);
  for(const field of ['tenantId','registryId','clientId'] as const){const original=request[field];await connection.collection('generic_observation_authorization_cohorts').updateOne({tenantId:request.tenantId,registryId:request.registryId,clientId:request.clientId},{$set:{[field]:'corrupt'}});await expect(owner.readCurrentArm(request)).rejects.toThrow();await connection.collection('generic_observation_authorization_cohorts').updateOne({[field]:'corrupt'},{$set:{[field]:original}});}
  await expect(owner.readCurrentArm({...request,payloadHash:'b'.repeat(64)})).rejects.toThrow();await expect(owner.readCurrentArm({...request,registryId:'foreign'})).rejects.toThrow();
  const revoke=owner.run({tenantId:request.tenantId},'binding_deleted',async()=>undefined);await ready;await expect(owner.readCurrentArm(request)).rejects.toThrow();release();await revoke;await expect(owner.readCurrentArm(request)).rejects.toThrow();
 });

});
