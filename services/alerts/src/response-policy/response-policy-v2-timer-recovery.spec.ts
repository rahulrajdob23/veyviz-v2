import {ResponsePolicyV2TimerRecovery} from './response-policy-v2-timer-recovery';

describe('V2 timer recovery selection (model doubles)',()=>{
  const row=()=>({version:1,tenantId:'tenant',policyId:'policy',caseId:'case',caseVersion:2,timerGeneration:3,attemptGeneration:0,status:'pending',dueAt:100,nextAttemptAt:100});
  const fixture=(data:unknown)=>{const findOne=jest.fn(()=>({maxTimeMS:()=>({lean:()=>({exec:async()=>data===null?null:{data}})})}));
    const advanceV2Case=jest.fn(async()=>({status:'applied'}));const subject=new ResponsePolicyV2TimerRecovery({model:()=>({findOne})} as never,{advanceV2Case} as never,()=>100);
    return {subject,findOne,advanceV2Case};};
  it('passes the persisted due identity to the fenced case owner',async()=>{
    const f=fixture(row());await expect(f.subject.recover('tenant','policy','case')).resolves.toEqual({status:'applied'});
    expect(f.advanceV2Case).toHaveBeenCalledWith('tenant','policy','case',{kind:'timer',expectedCaseVersion:2,timerGeneration:3,dueAt:100},100);
  });
  it('does not advance absent, not-yet-due, foreign or malformed obligations',async()=>{
    const missing=fixture(null);await expect(missing.subject.recover('tenant','policy','case')).resolves.toEqual({status:'missing'});expect(missing.advanceV2Case).not.toHaveBeenCalled();
    const future=fixture({...row(),nextAttemptAt:101});await expect(future.subject.recover('tenant','policy','case')).resolves.toEqual({status:'not_due'});expect(future.advanceV2Case).not.toHaveBeenCalled();
    for(const value of [{...row(),tenantId:'foreign'},{...row(),timerGeneration:-1},{...row(),extra:'proof'}]){
      const f=fixture(value);await expect(f.subject.recover('tenant','policy','case')).rejects.toThrow();expect(f.advanceV2Case).not.toHaveBeenCalled();
    }
  });
});
