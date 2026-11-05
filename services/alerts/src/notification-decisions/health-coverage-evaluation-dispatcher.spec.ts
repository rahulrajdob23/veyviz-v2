import {HealthCoverageEvaluationDispatcher} from './health-coverage-evaluation-dispatcher';
describe('historical coverage evaluation delivery',()=>{
 it('acknowledges only actual policy acceptance and retains held decisions for retry',async()=>{
  const row={tenantId:'tenant',aggregateId:'policy',payload:{tenantId:'tenant',policyId:'policy',key:'a'.repeat(64)}};
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn().mockResolvedValue([row]),markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn()};
  const policy={execute:jest.fn().mockResolvedValueOnce({status:'held'}).mockResolvedValueOnce({status:'accepted'})};
  const dispatcher=new HealthCoverageEvaluationDispatcher(outbox as never,policy as never);
  await dispatcher.tick();expect(outbox.markFailed).toHaveBeenCalledTimes(1);expect(outbox.markPublished).not.toHaveBeenCalled();
  await dispatcher.tick();expect(outbox.markPublished).toHaveBeenCalledTimes(1);
  expect(policy.execute).toHaveBeenCalledWith('tenant','policy','a'.repeat(64));
 });
});
