import test from 'node:test';
import assert from 'node:assert/strict';
import {RuleActionableNativeSourceOperationV1Schema,RuleActionableOwnedOperationV1Schema,ruleActionableOperationHash} from '../dist/measurement-rule-actionable-pin-v1.js';

const hash='a'.repeat(64),head={tenantId:'tenant',registryId:'camera',ruleId:'rule',episodeId:'episode',streamGeneration:1,decisionThrough:1,checkpointId:'checkpoint',checkpointHash:hash};
const body={version:1,purpose:'native_source_evaluation',tenantId:'tenant',operationId:'operation',inputHash:hash,policyId:'policy',policyRevision:1,policyHash:hash,
  attemptGeneration:0,sourceCausalActionId:'causal',sourcePolicyId:'source-policy',sourceKey:'source-key',sourceActionId:'action',sourceReceiptHash:hash,
  sourceJoinHash:hash,sourceCompletionHash:hash,candidateSnapshotHash:hash,registryId:'camera',ruleId:'rule',episodeId:'episode',decisionId:'decision',decisionHash:hash,
  milestoneId:'milestone',milestoneHash:hash,associationKey:hash,priorCase:{state:'absent'},heads:[head]};

test('native SOURCE operation binds strict scope, source, prior case and current owner evidence',()=>{
  const operation=RuleActionableNativeSourceOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
  assert.deepEqual(RuleActionableOwnedOperationV1Schema.parse(operation),operation);
  assert.equal(RuleActionableNativeSourceOperationV1Schema.safeParse({...operation,heads:[]}).success,false);
  assert.equal(RuleActionableNativeSourceOperationV1Schema.safeParse({...operation,heads:[{...head,tenantId:'foreign'}]}).success,false);
  assert.equal(RuleActionableNativeSourceOperationV1Schema.safeParse({...operation,sourceReceiptHash:'bad'}).success,false);
  assert.equal(RuleActionableNativeSourceOperationV1Schema.safeParse({...operation,priorCase:{state:'absent',caseId:'forged'}}).success,false);
  assert.equal(RuleActionableNativeSourceOperationV1Schema.safeParse({...operation,unexpected:true}).success,false);
  assert.notEqual(ruleActionableOperationHash({...operation,sourceJoinHash:'b'.repeat(64)}),operation.inputHash);
});
