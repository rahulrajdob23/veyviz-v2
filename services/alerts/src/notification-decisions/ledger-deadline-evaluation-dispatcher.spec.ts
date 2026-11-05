import {LedgerDeadlineEvaluationDispatcher} from './ledger-deadline-evaluation-dispatcher';
describe('historical ledger deadline evaluation delivery',()=>{
 const previous=process.env.I3_LEDGER_PATH_QUALIFIED;
 beforeEach(()=>{process.env.I3_LEDGER_PATH_QUALIFIED='true';});
 afterAll(()=>{if(previous===undefined)delete process.env.I3_LEDGER_PATH_QUALIFIED;else process.env.I3_LEDGER_PATH_QUALIFIED=previous;});
 it('leaves queued work untouched while the qualification gate is off',async()=>{
  process.env.I3_LEDGER_PATH_QUALIFIED='false';const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn()},policy={execute:jest.fn()};
  const dispatcher=new LedgerDeadlineEvaluationDispatcher(outbox as never,policy as never);dispatcher.onModuleInit();expect(await dispatcher.tick()).toBe(false);
  expect(outbox.recoverStaleClaimsByEventType).not.toHaveBeenCalled();expect(outbox.claimDueByEventType).not.toHaveBeenCalled();expect(policy.execute).not.toHaveBeenCalled();dispatcher.onModuleDestroy();
 });
 it('does not claim work when the qualified runtime supplies no real executor',async()=>{
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn()},dispatcher=new LedgerDeadlineEvaluationDispatcher(outbox as never,undefined);
  dispatcher.onModuleInit();expect(await dispatcher.tick()).toBe(false);expect(outbox.recoverStaleClaimsByEventType).not.toHaveBeenCalled();expect(outbox.claimDueByEventType).not.toHaveBeenCalled();dispatcher.onModuleDestroy();
 });
 it('acknowledges only actual policy acceptance and retains held decisions for retry',async()=>{
  const row={tenantId:'tenant',aggregateId:'policy',payload:{tenantId:'tenant',policyId:'policy',key:'a'.repeat(64)}};
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn().mockResolvedValue([row]),markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn()};
  const policy={execute:jest.fn().mockResolvedValueOnce({status:'held'}).mockResolvedValueOnce({status:'accepted'})};
  const dispatcher=new LedgerDeadlineEvaluationDispatcher(outbox as never,policy as never);
  await dispatcher.tick();expect(outbox.markFailed).toHaveBeenCalledTimes(1);expect(outbox.markPublished).not.toHaveBeenCalled();
  await dispatcher.tick();expect(outbox.markPublished).toHaveBeenCalledTimes(1);
  expect(policy.execute).toHaveBeenCalledWith('tenant','policy','a'.repeat(64));
 });
});
