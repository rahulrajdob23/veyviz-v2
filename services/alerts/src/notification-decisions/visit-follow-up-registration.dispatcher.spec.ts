import {VisitFollowUpRegistrationDispatcher} from './visit-follow-up-registration.dispatcher';
it('registers a retained visit fact once and holds a foreign or unavailable receipt',async()=>{
 const old=process.env.I3_VISIT_PATH_QUALIFIED;process.env.I3_VISIT_PATH_QUALIFIED='true';
 try{
  const row={tenantId:'tenant',aggregateId:'policy',payload:{tenantId:'tenant',policyId:'policy',factId:'fact'}};
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([{...row,payload:{...row.payload,tenantId:'foreign'}}]),markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn().mockResolvedValue(undefined)};
  const owner={register:jest.fn().mockResolvedValue({status:'registered',key:'a'.repeat(64)})};
  const dispatcher=new VisitFollowUpRegistrationDispatcher(outbox as never,owner as never);
  expect(await dispatcher.tick(new Date(1000))).toBe(true);expect(owner.register).toHaveBeenCalledWith(row.payload);expect(outbox.markPublished).toHaveBeenCalledTimes(1);
  expect(await dispatcher.tick(new Date(2000))).toBe(true);expect(owner.register).toHaveBeenCalledTimes(1);expect(outbox.markFailed).toHaveBeenCalledTimes(1);
 }finally{if(old===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=old;}
});
