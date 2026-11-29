import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {DeviceIdentityPostgresService} from '../persistence/device-identity-postgres.service';
import {GenericObservationDeviceFence} from './generic-observation-device-fence.service';
const uri=process.env.DEVICE_IDENTITY_D1_PG_TEST_URI;
test('device grant BLOCK precedes mutation, pending survives unknown ACK and does not replay callback',{skip:!uri,timeout:60000},async()=>{
 const location=new URL(uri!);assert.ok(['postgres:','postgresql:'].includes(location.protocol));assert.ok(['127.0.0.1','localhost','[::1]'].includes(location.hostname));assert.match(location.pathname,/^\/veyviz_[a-z0-9_]+$/);
 const previous=process.env.DEVICE_IDENTITY_DB_URL;process.env.DEVICE_IDENTITY_DB_URL=uri!;const db=new DeviceIdentityPostgresService();const tenant=`tenant-${randomUUID()}`,client='client',camera='camera';let commandId='',fail=true,invoked=0;
 try{const owner: GenericObservationDeviceFence=new GenericObservationDeviceFence(db,{block:async input=>{commandId=input.commandId;const retained=await owner.readCommand(tenant,client,commandId);assert.equal(retained.phase,'reserved');if(fail)throw new Error('unknown block');return {...input,state:'blocked',currentGeneration:input.generation,result:'duplicate'};}});
  await owner.enroll(tenant,client,camera);await assert.rejects(owner.run(tenant,client,'certificate_revoked',async()=>{invoked++;}),/unknown block/);assert.equal(invoked,0);
  await assert.rejects(owner.enroll(tenant,client,'other'),/generic_observation_device_authority_unavailable/);fail=false;await owner.redeliverBlocks(tenant,client,commandId);assert.equal((await owner.readCommand(tenant,client,commandId)).phase,'blocked');assert.equal(invoked,0);
  await owner.cancelPending(tenant,client,commandId);assert.equal((await owner.readCommand(tenant,client,commandId)).phase,'cancelled');await owner.enroll(tenant,client,'other');
  let armCalls=0;const armOwner=new GenericObservationDeviceFence(db,{block:async input=>{armCalls++;if(armCalls===1)throw new Error('arm unknown');return {...input,state:'blocked',currentGeneration:input.generation,result:'duplicate'};},confirm:async input=>{const {enabled:_enabled,authorityHash:_hash,outcome:_outcome,...base}=input;return {...base,state:'confirmed',currentGeneration:input.generation,result:'accepted'};}});
  await assert.rejects(armOwner.arm(tenant,client,camera,'stable-request',async()=>true,'a'.repeat(64)),/arm unknown/);const confirmed=await armOwner.arm(tenant,client,camera,'stable-request',async()=>true,'a'.repeat(64));assert.equal(confirmed.registryId,camera);assert.equal(armCalls,2);await assert.rejects(armOwner.arm(tenant,client,camera,'stable-request',async()=>true,'b'.repeat(64)));
  await assert.rejects(armOwner.arm(tenant,client,'foreign','stable-request',async()=>true,'a'.repeat(64)));await assert.rejects(armOwner.arm(tenant,client,camera,'stable-request',async()=>false,'a'.repeat(64)));
  await owner.run(tenant,client,'client_disabled',async tx=>{const pending=await tx.query('select 1 from device_identity_observation_grant_guards where tenant_id=$1 and client_id=$2 and pending_command_id is not null',[tenant,client]);assert.equal(pending.rowCount,1);invoked++;});assert.equal(invoked,1);assert.equal((await owner.readCommand(tenant,client,commandId)).phase,'applied');
 }finally{await db.onModuleDestroy();if(previous===undefined)delete process.env.DEVICE_IDENTITY_DB_URL;else process.env.DEVICE_IDENTITY_DB_URL=previous;}
});
