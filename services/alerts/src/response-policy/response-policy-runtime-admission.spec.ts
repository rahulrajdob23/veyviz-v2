import {needsPredicateOwner,ResponsePolicyRuntimeAdmission} from './response-policy-runtime-admission';
import {policy} from './response-policy.test-fixtures';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
describe('actual predicate runtime admission',()=>{
 it('preserves duration and aggregate recurrence paths but requires the owner for selected rule point conditions',()=>{
  const p=policy();expect(needsPredicateOwner(p)).toBe(false);p.stages[0].condition={kind:'recurrences',selectorId:'crowd',minimum:2};expect(needsPredicateOwner(p)).toBe(false);
  p.stages[0].condition={kind:'occurrence',selectorId:'crowd'};expect(needsPredicateOwner(p)).toBe(true);
  p.stages[0].condition={kind:'expression',version:1,root:{kind:'sequence',withinMs:300000,children:[{kind:'occurrence',selectorId:'crowd'},{kind:'duration',selectorId:'crowd',minimumMs:1000}]}};expect(needsPredicateOwner(p)).toBe(true);
  p.selectors[0]={...p.selectors[0],kind:'external_alert'};expect(needsPredicateOwner(p)).toBe(false);
 });
 it('holds occurrence publication before database access when the real mounted predicate owner is absent',async()=>{
  const p=policy();p.stages[0].condition={kind:'occurrence',selectorId:'crowd'};const connection={model:jest.fn()};
  expect(await new ResponsePolicyRuntimeAdmission(connection as never,true).current(p.tenantId,p)).toBe(false);expect(connection.model).not.toHaveBeenCalled();
 });
});
it('keeps generic Initial effects unavailable without the separately bound effect owner',async()=>{
 const {windowMs:unused,...base}=policy();void unused;
 const configured=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',state:'published',clear:'manual',location:{kind:'camera',id:'camera-a',siteId:'site',revision:'camera-rev'},
  selectors:[{id:'a',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
  followUp:{workflow:'operations_ledger',workflowId:'workflow',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true},
  notifications:{mode:'alert_type_defaults',responseTypeKey:'response',occasions:['initial']},
  stages:[{id:'medium',severity:'medium',requires:[],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'a'}}}]});
 const connection={model:jest.fn()},admission=new ResponsePolicyRuntimeAdmission(connection as never,true,undefined,true);
 expect(await admission.currentV2(configured.tenantId,configured,undefined,new Set(['camera-a']))).toBe(false);expect(connection.model).not.toHaveBeenCalled();
});

it('does not publish an ordered generic policy with only the existing point and effects gates',async()=>{
 const {windowMs:unused,...base}=policy();void unused;
 const configured=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',state:'published',clear:'manual',location:{kind:'camera',id:'camera-a',siteId:'site',revision:'camera-rev'},
  selectors:[{id:'a',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']},
    {id:'b',kind:'alert_type',sourceId:'custom-b',sourceRevision:'b'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
  stages:[{id:'medium',severity:'medium',requires:[],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'sequence',timing:{kind:'unrestricted'},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}]});
 const connection={model:jest.fn()},admission=new ResponsePolicyRuntimeAdmission(connection as never,true,undefined,true,undefined,undefined,()=>false,()=>null,()=>({}),()=>({}));
 expect(await admission.currentV2(configured.tenantId,configured,undefined,new Set(['camera-a']))).toBe(false);expect(connection.model).not.toHaveBeenCalled();
});
