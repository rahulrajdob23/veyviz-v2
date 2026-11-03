/* eslint-disable @typescript-eslint/no-explicit-any -- Trusted/forged boundary fixtures. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DeviceIdentityAuthorityService} from './device-identity-authority.service';
test('existing registry update binds human actor and route tenant/client outside credential save transactions',async()=>{
 const calls:any[]=[];
 const owner=Object.create(DeviceIdentityAuthorityService.prototype) as DeviceIdentityAuthorityService;
 Object.assign(owner,{store:{requireServiceClient:async()=>({clientId:'worker'}),getMeasurementWork:async()=>({desired:{tenantId:'tenant',registryId:'registry',assignmentId:'queue',measurementBindingIds:['queue'],publisherId:'another-worker',installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',expiresAt:new Date(Date.now()+60_000).toISOString(),workGeneration:1,state:'active'}})},
  measurementWorkAuthority:{transitionMeasurementWork:async(...args:any[])=>{calls.push(args);return {data:{result:'pending_writer_ack'}};}}});
 const change={registryId:'registry',assignmentId:'queue',measurementBindingIds:['queue'],commandId:'grant',action:'grant',expectedGeneration:0,reason:'approved',
  holder:{installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',expiresAt:new Date(Date.now()+60_000).toISOString()}};
 const authority={actorId:'admin',principalType:'user',permissionId:'topology.service_identity.configure',reason:'approved',allowedRegistryIds:['registry'],measurementEntitled:true};
 for(const trusted of [undefined,{...authority,principalType:'client'},{...authority,actorId:'forged'}])
  await assert.rejects(owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:change},'admin',trusted));
 await assert.rejects(owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:{...change,tenantId:'forged'}},'admin',authority));
 await assert.rejects(owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:{...change,holder:{...change.holder,publisherId:'forged'}}},'admin',authority));
 await assert.rejects(owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:change,requestedPurposes:['ai_jobs']},'admin',authority));
 assert.equal(calls.length,0);
 await owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:change},'admin',authority);
 assert.equal(calls[0][0].tenantId,'tenant');assert.equal(calls[0][0].holder.publisherId,'worker');assert.equal(calls[0][1].actorId,'admin');
 const {measurementEntitled:_entitled,...scoped}=authority;
 const revokeAuthority={...scoped,version:2,action:'revoke'};
 await assert.rejects(owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:change},'admin',revokeAuthority),/authority/);
 await assert.rejects(owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:{...change,action:'revoke',expectedGeneration:1,holder:undefined}},'admin',authority),/authority/);
 await assert.rejects(owner.serviceClientUpdate('tenant','worker',{measurementWorkAssignment:{...change,action:'revoke',expectedGeneration:1,holder:undefined}},'admin',revokeAuthority),/another registry client/);
 assert.equal(calls.length,1);
});
