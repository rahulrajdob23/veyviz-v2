import {ResponsePolicyService} from './response-policy.service';
import {policyHash,type CaseState,type ActionableFact,type PolicyTransaction,type ResponsePolicyV1} from './response-policy.contract';
import {fixture,policy,milestone,T0} from './response-policy.test-fixtures';

/** Policy-kernel fixture only; real Mongo projection/outbox has its own owner suite. */
describe('committed response result projection port',()=>{
  it('projects the stored case after actionable capture in the same transaction and never from preview',async()=>{
    const f=fixture(true),p=policy(),events:string[]=[];
    const capture=jest.fn(async(tx:PolicyTransaction,fact:ActionableFact)=>{expect(await tx.get('actionable',fact.id)).toEqual(fact);events.push('capture');});
    const project=jest.fn(async(tx:PolicyTransaction,actual:ResponsePolicyV1,state:CaseState,facts:ActionableFact[])=>{
      expect(policyHash(await tx.get('case',state.id))).toBe(policyHash(state));expect(actual).toEqual(p);
      for(const fact of facts)expect(await tx.get('actionable',fact.id)).toEqual(fact);events.push(facts.length?'project-stage':'project');
    });
    const service=new ResponsePolicyService(f.store,f.authority,f.coverageOwner,undefined,f.clock,capture,project);
    await service.savePolicy(p,0,'admin','publish');await service.acceptMilestone(p.policyId,milestone(),T0);
    events.length=0;await service.acceptMilestone(p.policyId,milestone(2,T0+300000),T0+300000);
    expect(events).toEqual(['capture','project-stage']);
    const calls=project.mock.calls.length,state=f.store.values<CaseState>('case')[0];
    await service.preview({...p,state:'preview'},state.facts,T0+300000);expect(project).toHaveBeenCalledTimes(calls);
    await service.humanAction('tenant',p.policyId,state.id,'admin','resolve',state.version,'resolve',T0+300001);
    expect(project.mock.calls[project.mock.calls.length-1][2].status).toBe('closed');
    expect(project.mock.calls[project.mock.calls.length-1][3]).toEqual([]);
  });
  it('rolls evaluator writes back if the projection owner rejects, and retries the same source once',async()=>{
    const f=fixture(true),p=policy();let reject=false;
    const service=new ResponsePolicyService(f.store,f.authority,f.coverageOwner,undefined,f.clock,undefined,async()=>{if(reject)throw new Error('projection_rejected');});
    await service.savePolicy(p,0,'admin','publish');await service.acceptMilestone(p.policyId,milestone(),T0);reject=true;
    await expect(service.acceptMilestone(p.policyId,milestone(2,T0+300000),T0+300000)).rejects.toThrow('projection_rejected');
    expect(f.store.values('actionable')).toHaveLength(0);expect(f.store.values<CaseState>('case')[0].stages).toEqual({});
    reject=false;await service.acceptMilestone(p.policyId,milestone(2,T0+300000),T0+300000);expect(f.store.values('actionable')).toHaveLength(1);
  });
});
