import test from 'node:test';
import assert from 'node:assert/strict';
import {GenericObservationCheckpointBodySchema as checkpoint,GenericObservationRequestSchema as request,GenericObservationSignedRequestSchema as signedRequest} from '../dist/generic-observation-checkpoint-v1.js';
const input={version:1,checkpointId:'checkpoint',registryId:'camera',sourceId:'custom',sourceRevision:'a'.repeat(64),capabilityId:'detector',capabilityRevision:'r1',correlationDomain:'camera',epoch:'epoch',previousCheckpointHash:'0'.repeat(64),firstSequence:1,lastSequence:2,lowerAt:10,upperAt:20,watermark:20,lowerInclusive:true,upperInclusive:true,clockErrorMs:1,dispositions:[{kind:'observed_no_match',sequence:1},{kind:'event',sequence:2,eventId:'event',inputHash:'b'.repeat(64)}]};
test('checkpoint is bounded and contiguous; schema is not producer authority',()=>{
 assert.equal(checkpoint.safeParse(input).success,true);
 for(const changed of [{...input,dispositions:[input.dispositions[0],{...input.dispositions[1],sequence:3}]},{...input,watermark:19},{...input,upperAt:9},{...input,tenantId:'forged'},{...input,dispositions:[input.dispositions[1],input.dispositions[1]]}])assert.equal(checkpoint.safeParse(changed).success,false);
});

test('arm requires an immutable request id and never accepts a claimed principal or revision',()=>{
 const arm={kind:'arm',requestId:'request-1',registryId:'camera',sourceId:'custom'};
 assert.equal(request.safeParse(arm).success,true);
 for(const bad of [{...arm,requestId:''},{...arm,requestId:undefined},{...arm,principalId:'forged'},{...arm,sourceRevision:'a'.repeat(64)}])assert.equal(request.safeParse(bad).success,false);
});
test('signed observation envelope binds tenant, client, camera, request and complete action body',()=>{
 const arm={kind:'arm',requestId:'request-1',registryId:'camera',sourceId:'custom'};
 const signed={version:1,audience:'alerts.generic-observation.v1',tenantId:'tenant',clientId:'client',registryId:'camera',requestId:'request-1',issuedAt:100,expiresAt:200,body:arm,certificateFingerprint:'a'.repeat(64),certificatePem:'public-certificate',signature:'YWJj'};
 assert.equal(signedRequest.safeParse(signed).success,true);
 for(const bad of [{...signed,registryId:'foreign'},{...signed,requestId:'other'},{...signed,audience:'other'},{...signed,expiresAt:100},{...signed,body:{...arm,principalId:'forged'}},{...signed,algorithm:'none'}])assert.equal(signedRequest.safeParse(bad).success,false);
});