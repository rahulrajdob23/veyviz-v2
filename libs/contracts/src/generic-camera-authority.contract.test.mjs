import test from 'node:test';
import assert from 'node:assert/strict';
import {GenericCameraAuthorityBlockV1Schema as Block,GenericCameraAuthorityConfirmV1Schema as Confirm,
  GenericCameraAuthorityAckV1Schema as Ack,GenericCameraAuthorityReadResultV1Schema as Read,
  GenericCameraAuthorityPurgeStateV1Schema as Purge,GenericCameraAuthorityEnrollV1Schema as Enroll,genericCameraSemanticState} from '../dist/generic-camera-authority-v1.js';
const identity={version:1,tenantId:'tenant',commandId:'command',requestHash:'a'.repeat(64),cohortDigest:'b'.repeat(64)};
const block={...identity,members:[{registryId:'camera',generation:1}]};
const confirmation={...identity,outcome:'applied',members:[{...block.members[0],canonicalScope:{tenantId:'tenant',registryId:'camera',siteId:'site'},semanticHash:'c'.repeat(64),enabled:true}]};
test('requires unique ordered bounded safe-generation cohorts',()=>{
  assert.deepEqual(Block.parse(block),block);
  for(const members of [[block.members[0],block.members[0]],[{registryId:'z',generation:1},{registryId:'a',generation:1}],
    [{registryId:'camera',generation:0}],[{registryId:'camera',generation:Number.MAX_SAFE_INTEGER+1}]])assert.equal(Block.safeParse({...block,members}).success,false);
  assert.equal(Block.safeParse({...block,tenantId:' tenant'}).success,false);
});
test('requires the full canonical identity for enabled confirmation and matches committed reserved members',()=>{
  assert.deepEqual(Read.parse({block,confirmation}),{block,confirmation});
  assert.equal(Confirm.safeParse({...confirmation,members:[{...confirmation.members[0],canonicalScope:null}]}).success,false);
  assert.equal(Confirm.safeParse({...confirmation,members:[{...confirmation.members[0],canonicalScope:{...confirmation.members[0].canonicalScope,tenantId:'other'}}]}).success,false);
  assert.equal(Read.safeParse({block,confirmation:{...confirmation,members:[{...confirmation.members[0],generation:2}]}}).success,false);
  assert.equal(Read.safeParse({block,confirmation:{...confirmation,commandId:'other'}}).success,false);
  assert.deepEqual(genericCameraSemanticState('tenant','deleted',null,false),{tenantId:'tenant',registryId:'deleted',enabled:false});
});
test('distinguishes exact and stale acknowledgements without accepting a future request as committed',()=>{
  const member={registryId:'camera',requestedGeneration:1,generation:1,state:'confirmed',result:'duplicate'};
  assert.equal(Ack.safeParse({...identity,members:[member]}).success,true);
  assert.equal(Ack.safeParse({...identity,members:[{...member,result:'stale'}]}).success,false);
  assert.equal(Ack.safeParse({...identity,members:[{...member,generation:2,result:'stale'}]}).success,true);
  assert.equal(Ack.safeParse({...identity,members:[{...member,generation:2}]}).success,false);
});
test('a missing purge proof stays explicit and malformed timestamps never authorize deletion',()=>{
  assert.equal(Purge.safeParse({version:1,tenantId:'tenant',generation:0,purgedAt:null}).success,true);
  assert.equal(Purge.safeParse({version:1,tenantId:'tenant',generation:1,purgedAt:0}).success,true);
  for(const purgedAt of [-1,NaN,Infinity,'now'])assert.equal(Purge.safeParse({version:1,tenantId:'tenant',generation:1,purgedAt}).success,false);
  assert.equal(Purge.safeParse({version:1,tenantId:'tenant',generation:1}).success,false);
});
test('canonical enrollment carries the actual authorized configuration scope',()=>{
  const input={version:1,tenantId:'tenant',registryId:'camera',actorType:'user',actorId:'admin',permissionId:'alerts.response_policies.configure',allowedCameraIds:['camera']};
  assert.deepEqual(Enroll.parse(input),input);
  for(const override of [{actorType:'client'},{permissionId:'camera.registry.read'},{allowedCameraIds:['foreign']},{allowedCameraIds:['camera','camera']},{actorId:''}])
    assert.equal(Enroll.safeParse({...input,...override}).success,false);
});
