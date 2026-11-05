import {RuleActionableHealthOperationV1Schema,RuleActionableStatusResultV1Schema,ruleActionableOperationHash,ruleActionableTerminalHash} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
const hash='a'.repeat(64);
const example=()=>{
 const body={version:1 as const,purpose:'health_source_evaluation' as const,tenantId:'tenant',operationId:'health-evaluation',inputHash:'0'.repeat(64),
  policyId:'policy',policyRevision:1,policyHash:hash,caseId:'case',caseVersion:1,factSnapshotHash:hash,attemptGeneration:0,
  sourceCausalActionId:'health-source-action',sourceReferenceId:'health-source',sourceReferenceHash:hash,sourceCompletionHash:hash,sourceApprovalHash:hash,
  sourceEventId:'health-event',registryId:'camera-b',healthFactId:'health-fact',healthFactHash:hash,healthProofHash:hash,
  heads:[{tenantId:'tenant',registryId:'camera-a',ruleId:'entry',episodeId:'entry-episode',streamGeneration:1,decisionThrough:1,checkpointId:'entry-cut',checkpointHash:hash}]};
 return RuleActionableHealthOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
};
describe('health source evaluation operation contract',()=>{
 it('binds genuine native evidence separately from immutable health and accepts only its evaluation terminal',()=>{
  const operation=example(),body={status:'committed' as const,evaluationHash:hash,terminalHash:hash};
  const terminal={...body,terminalHash:ruleActionableTerminalHash(operation,body)};
  expect(RuleActionableStatusResultV1Schema.parse({data:{operation,status:'committed',terminal}}).data?.operation).toEqual(operation);
  expect(RuleActionableStatusResultV1Schema.safeParse({data:{operation,status:'committed',terminal:{status:'committed',cutHash:hash,terminalHash:hash}}}).success).toBe(false);
 });
 it.each(['foreign-head','missing-native','fake-timer','missing-source'] as const)('rejects %s from an otherwise valid operation',variant=>{
  const operation=example();expect(RuleActionableHealthOperationV1Schema.safeParse(operation).success).toBe(true);
  const bad=variant==='foreign-head'?{...operation,heads:[{...operation.heads[0],tenantId:'other'}]}:
   variant==='missing-native'?{...operation,heads:[]}:
   variant==='fake-timer'?{...operation,dueAt:123}:{...operation,sourceReferenceHash:''};
  expect(RuleActionableHealthOperationV1Schema.safeParse(bad).success).toBe(false);
 });
 it('includes source, health evidence and case coordinates in the operation hash',()=>{
  const operation=example();for(const field of ['sourceReferenceHash','sourceApprovalHash','healthFactHash','healthProofHash','factSnapshotHash'] as const)
   expect(ruleActionableOperationHash({...operation,[field]:'b'.repeat(64)})).not.toBe(operation.inputHash);
 });
});
