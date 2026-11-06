import {VisitFollowUpEvaluationDispatcher} from './visit-follow-up-evaluation.dispatcher';
it('completes only an owner-accepted evaluation and retains held work',async()=>{
 const old=process.env.I3_VISIT_PATH_QUALIFIED;process.env.I3_VISIT_PATH_QUALIFIED='true';
 try{
  const row={tenantId:'tenant',aggregateId:'policy',payload:{tenantId:'tenant',policyId:'policy',key:'a'.repeat(64)}};
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn().mockResolvedValue([row]),markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn().mockResolvedValue(undefined)};
  const policy={execute:jest.fn().mockResolvedValueOnce({status:'accepted'}).mockResolvedValueOnce({status:'held'})};
  const dispatcher=new VisitFollowUpEvaluationDispatcher(outbox as never,policy as never);
  expect(await dispatcher.tick(new Date(1000))).toBe(true);expect(outbox.markPublished).toHaveBeenCalledTimes(1);
  expect(await dispatcher.tick(new Date(2000))).toBe(true);expect(outbox.markPublished).toHaveBeenCalledTimes(1);expect(outbox.markFailed).toHaveBeenCalledTimes(1);
 }finally{if(old===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=old;}
});
