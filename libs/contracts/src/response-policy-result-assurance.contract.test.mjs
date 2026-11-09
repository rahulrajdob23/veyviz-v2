import test from 'node:test';
import assert from 'node:assert/strict';
import {ResponsePolicyResultV1Schema} from '../dist/response-policy-result-v1.js';

test('retains explicitly labelled producer and owner decision times without changing legacy results',()=>{
  const fact={id:'fact',incidentId:'incident',eventId:'event',registryId:'camera',eventName:'Event',sourceAt:10,confirmedAt:12,originalSeverity:'low'};
  const value={version:1,decisionId:'decision',tenantId:'tenant',policyId:'policy',policyRevision:1,caseId:'case',stageId:'stage',
    state:'active',severity:'medium',occurredAt:15,policyName:'Policy',explanation:'Event occurred',registryIds:['camera'],incidentIds:['incident'],facts:[fact]};
  assert.deepEqual(ResponsePolicyResultV1Schema.parse(value),value);
  const generic={...value,occurredAtAuthority:'owner_decision',facts:[{...fact,sourceTimeAssurance:'producer_reported_unverified'}]};
  assert.deepEqual(ResponsePolicyResultV1Schema.parse(generic),generic);
  assert.equal(ResponsePolicyResultV1Schema.safeParse({...generic,facts:[{...fact,sourceTimeAssurance:'verified'}]}).success,false);
  assert.equal(ResponsePolicyResultV1Schema.safeParse({...generic,occurredAtAuthority:'source'}).success,false);
});
