import {fixture,policy} from './response-policy.test-fixtures';
describe('explicit unadmitted execution metadata',()=>{
 it.each(['follow_up','resolution'] as const)('preserves %s drafts but refuses a publication that cannot execute it',async variant=>{
   const f=fixture(),p=policy();
   if(variant==='follow_up')p.followUp={workflow:'operations_ledger',taskPolicyRevision:'ledger-current',ownerId:'staff-a',verificationRequired:true};
   else p.notifications={mode:'alert_type_defaults',responseTypeKey:'health',occasions:['resolution']};
   await expect(f.service.savePolicy(p,0,'admin','publish')).rejects.toThrow(variant==='follow_up'?'response_policy_follow_up_execution_unavailable':'response_policy_resolution_execution_unavailable');
   expect(f.store.values('revision')).toEqual([]);await expect(f.service.savePolicy({...p,state:'draft'},0,'admin','save-draft')).resolves.toBeDefined();
 });
});
