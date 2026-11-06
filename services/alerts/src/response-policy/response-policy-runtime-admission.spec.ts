import {needsPredicateOwner,ResponsePolicyRuntimeAdmission} from './response-policy-runtime-admission';
import {policy} from './response-policy.test-fixtures';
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
