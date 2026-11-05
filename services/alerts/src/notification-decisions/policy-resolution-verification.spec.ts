import {fixture,milestone,policy,T0} from '../response-policy/response-policy.test-fixtures';
import type {CaseState} from '../response-policy/response-policy.contract';

describe('resolution requiring task verification',()=>{
 it('holds an ordinary resolve before the case or response result changes',async()=>{
  const f=fixture(),p=policy();p.followUp={workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'operator',verificationRequired:true};
  f.authority.validateFollowUpChange=jest.fn(async()=>true);f.authority.validateFollowUpPublication=jest.fn(async()=>true);
  await f.service.savePolicy(p,0,'admin','publish');await f.service.acceptMilestone(p.policyId,milestone(),T0);
  const before=f.store.values<CaseState>('case')[0];if(!before)throw new Error('fixture_case_missing');
  await expect(f.service.humanAction('tenant',p.policyId,before.id,'admin','resolve',before.version,'resolve',T0+1)).rejects.toThrow('response_policy_task_verification_unavailable');
  expect(f.store.values<CaseState>('case')[0]).toEqual(before);expect(f.store.values('human-audit')).toHaveLength(0);
 });
});
