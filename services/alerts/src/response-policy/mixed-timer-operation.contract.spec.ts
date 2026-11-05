import { RuleActionableTimerOperationV1Schema, ruleActionableOperationHash } from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
const hash='a'.repeat(64);
const body={version:1 as const,purpose:'policy_timer' as const,tenantId:'tenant',operationId:'timer',inputHash:'0'.repeat(64),policyId:'policy',policyRevision:1,
 policyHash:hash,caseId:'case',caseVersion:1,timerGeneration:1,attemptGeneration:0,dueAt:10,factSnapshotHash:hash,
 heads:[{tenantId:'tenant',registryId:'camera',ruleId:'rule',episodeId:'episode',streamGeneration:1,decisionThrough:1,checkpointId:'checkpoint',checkpointHash:hash}]};
it('retains the legacy native operation hash and binds an auxiliary proof only when present',()=>{
 const native=RuleActionableTimerOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
 const mixedBody={...body,auxiliaryProofHash:'b'.repeat(64)},mixed=RuleActionableTimerOperationV1Schema.parse({...mixedBody,inputHash:ruleActionableOperationHash(mixedBody)});
 expect(native).not.toHaveProperty('auxiliaryProofHash');expect(mixed.inputHash).not.toBe(native.inputHash);
 expect(ruleActionableOperationHash({...mixed,auxiliaryProofHash:'c'.repeat(64)})).not.toBe(mixed.inputHash);
 expect(RuleActionableTimerOperationV1Schema.safeParse({...mixed,auxiliaryProofHash:'fake'}).success).toBe(false);
});
