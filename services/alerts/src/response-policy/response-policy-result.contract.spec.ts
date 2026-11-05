import {ResponsePolicyV1Schema,policyHash} from './response-policy.contract';
import {policy} from './response-policy.test-fixtures';
import {ResponsePolicyResultV1Schema} from '@veyviz/contracts/dist/response-policy-result-v1';

describe('connected policy metadata and committed response scope',()=>{
  it('preserves legacy serialized values and hashes without inserting notification defaults',()=>{
    const legacy=policy(),parsed=ResponsePolicyV1Schema.parse(legacy);
    expect(parsed).toEqual(legacy);expect(policyHash(parsed)).toBe(policyHash(legacy));
    expect(parsed.notifications).toBeUndefined();expect(parsed.followUp).toBeUndefined();
    const followUp={workflow:'operations_ledger',taskPolicyRevision:'task-v1',ownerId:'staff-a',verificationRequired:true};
    expect(ResponsePolicyV1Schema.parse({...legacy,followUp}).followUp).toEqual(followUp);
    expect(ResponsePolicyV1Schema.parse({...legacy,followUp:{...followUp,workflowId:'rear-door-workflow'}}).followUp).toEqual({...followUp,workflowId:'rear-door-workflow'});
    expect(ResponsePolicyV1Schema.safeParse({...legacy,followUp:{...followUp,workflowId:''}}).success).toBe(false);

    expect(ResponsePolicyV1Schema.parse({...legacy,name:'Rear-door response',staffInstruction:'Inspect the entrance',
      notifications:{mode:'alert_type_defaults',responseTypeKey:'entry',occasions:['escalation']},
      followUp:{workflow:'operations_ledger',taskPolicyRevision:'task-v1',ownerId:'staff-a',backupId:'staff-b',acceptanceDueMs:60000,verificationRequired:true}})).toMatchObject({name:'Rear-door response'});
    for(const notifications of [{mode:'alert_type_defaults',responseTypeKey:'entry',occasions:['escalation','escalation']},
      {mode:'override',responseTypeKey:'entry',occasions:['initial'],allowedCameraIds:['foreign']}])
      expect(ResponsePolicyV1Schema.safeParse({...legacy,notifications}).success).toBe(false);
    expect(ResponsePolicyV1Schema.safeParse({...legacy,followUp:{workflow:'operations_ledger',taskPolicyRevision:'v1',ownerId:'a',backupId:'a',verificationRequired:true}}).success).toBe(false);
  });
  it('binds every committed explanation fact to its exact incident and camera membership',()=>{
    const value={version:1,decisionId:'decision',tenantId:'tenant',policyId:'policy',policyRevision:1,caseId:'case',stageId:'critical',state:'active',severity:'critical',
      occurredAt:600000,policyName:'Rear-door response',explanation:'Entry followed by observed coverage loss within four minutes.',registryIds:['camera-a'],incidentIds:['incident-a'],
      facts:[{id:'fact-a',incidentId:'incident-a',eventId:'event-a',registryId:'camera-a',eventName:'Unauthorized entry',sourceAt:0,confirmedAt:0,originalSeverity:'medium'}]};
    expect(ResponsePolicyResultV1Schema.parse(value)).toEqual(value);
    for(const change of [{registryId:'foreign-camera'},{incidentId:'foreign-incident'},{sourceAt:5,confirmedAt:4}])
      expect(ResponsePolicyResultV1Schema.safeParse({...value,facts:[{...value.facts[0],...change}]}).success).toBe(false);
    expect(ResponsePolicyResultV1Schema.safeParse({...value,registryIds:['camera-a','camera-a']}).success).toBe(false);
  });
});
