import {responsePolicyOccasion} from './policy-notification-occasions';
import {policy,T0} from '../response-policy/response-policy.test-fixtures';
import type {ActionableFact,CaseState} from '../response-policy/response-policy.contract';
describe('response notification occasion from retained stage order',()=>{
  const p=policy();p.stages=[...p.stages,{...p.stages[0],id:'critical',severity:'critical'},{...p.stages[0],id:'later-low',severity:'low'}];
  const state:CaseState={id:'case',tenantId:p.tenantId,policyId:p.policyId,revision:p.revision,locationKey:'fixture',openedAt:T0,updatedAt:T0,status:'active',version:3,facts:[],registryIds:[],stages:{medium:{at:T0,factIds:[]},critical:{at:T0,factIds:[]},'later-low':{at:T0+1,factIds:[]}},acknowledged:false,timerGeneration:1};
  const fact=(stageId:string,severity:ActionableFact['severity'],kind:ActionableFact['kind']='stage'):ActionableFact=>({id:'action',tenantId:p.tenantId,policyId:p.policyId,policyRevision:p.revision,caseId:'case',stageId,severity,occurredAt:T0,factIds:[],incidentIds:[],registryIds:[],routeRefs:[],reason:'fixture',kind});
  it('distinguishes first, strict increase, reminder, and later lower priority',()=>{
    expect(responsePolicyOccasion(p,state,fact('medium','medium'))).toBe('initial');
    expect(responsePolicyOccasion(p,state,fact('critical','critical'))).toBe('escalation');
    expect(responsePolicyOccasion(p,state,fact('later-low','low'))).toBeUndefined();
    expect(responsePolicyOccasion(p,state,fact('critical','critical','reminder'))).toBe('reminder');
  });
});
