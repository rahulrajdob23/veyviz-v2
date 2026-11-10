import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {policy} from './response-policy.test-fixtures';
import {isV2GenericPointInitialEffectShape,isV2GenericPointNoEffectShape,isV2GenericOrderedInitialEffectShape,isV2GenericOrderedNoEffectShape} from './response-policy-v2-generic-shape';

function selected(){
  const {windowMs:unused,...base}=policy();void unused;
  return ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',state:'published',clear:'manual',location:{kind:'camera',id:'camera-a',siteId:'site',revision:'camera-rev'},
    selectors:[{id:'a',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']},
      {id:'b',kind:'alert_type',sourceId:'custom-b',sourceRevision:'b'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
    followUp:{workflow:'operations_ledger',workflowId:'workflow',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true},
    notifications:{mode:'alert_type_defaults',responseTypeKey:'selected-response',occasions:['initial']},
    stages:[{id:'medium',severity:'medium',requires:[],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'all',timing:{kind:'unrestricted'},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}]});
}
it('identifies the single-stage initial-effect shape without itself granting runtime authority',()=>{
  const value=selected();expect(isV2GenericPointInitialEffectShape(value)).toBe(true);expect(isV2GenericPointNoEffectShape(value)).toBe(false);
  expect(isV2GenericPointInitialEffectShape({...value,followUp:{...value.followUp!,verificationRequired:false}})).toBe(false);
  expect(isV2GenericPointInitialEffectShape({...value,notifications:{...value.notifications!,occasions:['initial','resolution']}})).toBe(false);
  expect(isV2GenericPointInitialEffectShape({...value,stages:[...value.stages,{...value.stages[0],id:'later'}]})).toBe(false);
  expect(isV2GenericPointInitialEffectShape({...value,stages:[{...value.stages[0],reminderMs:60000}]})).toBe(false);
  expect(isV2GenericPointNoEffectShape({...value,followUp:undefined,notifications:undefined})).toBe(true);
});

it('separates the supported two-point sequence timings from the point capability',()=>{
  const base=selected(),ordered=ResponsePolicyV2Schema.parse({...base,stages:[{...base.stages[0],condition:{kind:'expression',version:2,
    root:{kind:'sequence',timing:{kind:'unrestricted'},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}]});
  expect(isV2GenericOrderedInitialEffectShape(ordered)).toBe(true);expect(isV2GenericPointInitialEffectShape(ordered)).toBe(false);
  expect(isV2GenericOrderedNoEffectShape({...ordered,followUp:undefined,notifications:undefined})).toBe(true);
  const finite=ResponsePolicyV2Schema.parse({...ordered,stages:[{...ordered.stages[0],condition:{kind:'expression',version:2,
    root:{kind:'sequence',timing:{kind:'within',durationMs:60000},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}]});
  expect(isV2GenericOrderedInitialEffectShape(finite)).toBe(true);
  const delayed=ResponsePolicyV2Schema.parse({...finite,stages:[{...finite.stages[0],condition:{kind:'expression',version:2,
    root:{kind:'sequence',timing:{kind:'after_at_least',durationMs:60000},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}]});
  expect(isV2GenericOrderedInitialEffectShape(delayed)).toBe(true);
  expect(isV2GenericPointInitialEffectShape(delayed)).toBe(false);
  const unordered=ResponsePolicyV2Schema.parse({...finite,stages:[{...finite.stages[0],condition:{kind:'expression',version:2,
    root:{kind:'all',timing:{kind:'within',durationMs:60000},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}]});
  expect(isV2GenericOrderedInitialEffectShape(unordered)).toBe(false);
  expect(isV2GenericPointInitialEffectShape(unordered)).toBe(false);
});
