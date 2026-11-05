import {AlertsOutboxStore} from './alerts-outbox.store';
describe('claim-token checked prerequisite defer',()=>{
 it('uses the exact claim and leaves stale tokens untouched',async()=>{
  const updateOne=jest.fn(async(filter:{claimToken:string})=>({matchedCount:filter.claimToken==='current'?1:0}));
  const store=new AlertsOutboxStore({updateOne} as never),event={_id:'row',tenantId:'tenant',attemptCount:1,maxAttempts:10,claimToken:'stale'};
  expect((await store.deferClaim(event,new Date(1000))).matchedCount).toBe(0);
  expect(updateOne).toHaveBeenCalledWith(expect.objectContaining({tenantId:'tenant',status:'claimed',claimToken:'stale',attemptCount:1}),
   expect.objectContaining({$set:expect.objectContaining({status:'pending',nextAttemptAt:new Date(31000)}),$inc:{attemptCount:-1}}));
  expect((await store.deferClaim({...event,claimToken:'current'},new Date(1000))).matchedCount).toBe(1);
 });
});
