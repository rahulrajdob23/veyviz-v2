import {responsePolicyOccasion} from './policy-notification-occasions';
import {policy,T0} from '../response-policy/response-policy.test-fixtures';
import type {ActionableFact,CaseState} from '../response-policy/response-policy.contract';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
describe('response notification occasion from retained stage order',()=>{
  const p=policy();p.stages=[...p.stages,{...p.stages[0],id:'critical',severity:'critical'},{...p.stages[0],id:'later-low',severity:'low'}];
  const state:CaseState={id:'case',tenantId:p.tenantId,policyId:p.policyId,revision:p.revision,locationKey:'fixture',openedAt:T0,updatedAt:T0,status:'active',version:3,facts:[],registryIds:[],stages:{medium:{at:T0,factIds:[],lastReminderAt:T0},critical:{at:T0,factIds:[],lastReminderAt:T0},'later-low':{at:T0+1,factIds:[],lastReminderAt:T0+1}},acknowledged:false,timerGeneration:1};
  const fact=(stageId:string,severity:ActionableFact['severity'],kind:ActionableFact['kind']='stage'):ActionableFact=>({id:'action',tenantId:p.tenantId,policyId:p.policyId,policyRevision:p.revision,caseId:'case',stageId,severity,occurredAt:T0,factIds:[],incidentIds:[],registryIds:[],routeRefs:[],reason:'fixture',kind});
  it('distinguishes first, strict increase, reminder, and later lower priority',()=>{
    expect(responsePolicyOccasion(p,state,fact('medium','medium'))).toBe('initial');
    expect(responsePolicyOccasion(p,state,fact('critical','critical'))).toBe('escalation');
    expect(responsePolicyOccasion(p,state,fact('later-low','low'))).toBeUndefined();
    expect(responsePolicyOccasion(p,state,fact('critical','critical','reminder'))).toBe('reminder');
  });
  it('uses the same initial and escalation ordering for V2 without changing the policy response type',()=>{
    const {windowMs:unused,...base}=p;void unused;
    const v2=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',clear:'manual',
      selectors:[{id:'custom',kind:'alert_type',sourceId:'incoming-b',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
      notifications:{mode:'alert_type_defaults',responseTypeKey:'selected-response',occasions:['initial','escalation']},
      stages:base.stages.map(stage=>({...stage,condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'custom'}}}))});
    expect(responsePolicyOccasion(v2,state,fact('medium','medium'))).toBe('initial');
    expect(responsePolicyOccasion(v2,state,fact('critical','critical'))).toBe('escalation');
    expect(v2.notifications?.responseTypeKey).toBe('selected-response');
  });
});
