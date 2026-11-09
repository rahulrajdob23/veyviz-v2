import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {policy} from './response-policy.test-fixtures';
import {isV2GenericPointInitialEffectShape,isV2GenericPointNoEffectShape} from './response-policy-v2-generic-shape';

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
