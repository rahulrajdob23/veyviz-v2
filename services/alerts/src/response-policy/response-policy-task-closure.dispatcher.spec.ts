import {ResponsePolicyTaskClosureDispatcher} from './response-policy-task-closure.dispatcher';
describe('verified task closure retry',()=>{
 it('does not claim work while the actual closure owner is unavailable',async()=>{
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn()};
  expect(await new ResponsePolicyTaskClosureDispatcher(outbox as never,undefined).tick()).toBe(false);
  expect(outbox.claimDueByEventType).not.toHaveBeenCalled();
 });
 it('passes the retained identity to the owner and marks only a confirmed result',async()=>{
  const row={tenantId:'tenant',payload:{tenantId:'tenant',factId:'fact',bodyHash:'a'.repeat(64)}};
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn().mockResolvedValue([row]),markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn()};
  const owner={resume:jest.fn().mockResolvedValue(undefined)};
  expect(await new ResponsePolicyTaskClosureDispatcher(outbox as never,owner as never).tick()).toBe(true);
  expect(owner.resume).toHaveBeenCalledWith('tenant','fact','a'.repeat(64));expect(outbox.markPublished).toHaveBeenCalledTimes(1);expect(outbox.markFailed).not.toHaveBeenCalled();
 });
 it('defers an unavailable assignment beyond the ordinary error budget, then resumes',async()=>{
  const row={_id:'row',tenantId:'tenant',claimToken:'claim',attemptCount:1,maxAttempts:10,payload:{tenantId:'tenant',factId:'fact',bodyHash:'a'.repeat(64)}};
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn().mockResolvedValue([row]),deferClaim:jest.fn().mockResolvedValue({matchedCount:1}),
   markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn()};
  const owner={resume:jest.fn()};for(let n=0;n<12;n++)owner.resume.mockRejectedValueOnce(new Error('response_policy_task_assignment_pending'));
  owner.resume.mockResolvedValueOnce(undefined);const dispatcher=new ResponsePolicyTaskClosureDispatcher(outbox as never,owner as never);
  for(let n=0;n<13;n++)await dispatcher.tick(new Date(n*30000));
  expect(outbox.deferClaim).toHaveBeenCalledTimes(12);expect(outbox.markFailed).not.toHaveBeenCalled();expect(outbox.markPublished).toHaveBeenCalledTimes(1);
 });});
