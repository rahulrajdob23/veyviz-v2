import {of} from 'rxjs';
import {VisitFollowUpDispatcher} from './visit-follow-up-dispatcher';
it('retries the same immutable visit fact and never accepts a foreign receipt',async()=>{
 const oldGate=process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED,oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
 process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED='true';process.env.INTERNAL_SERVICE_TOKEN='token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
 try{
  const row={_id:'row',tenantId:'tenant',idempotencyKey:'fact',sourceService:'operations-ledger'};
  const outbox={findOneAndUpdate:jest.fn(()=>({lean:()=>({exec:async()=>row})})),findOne:jest.fn(()=>({session:()=>({lean:()=>({exec:async()=>row})})})),updateOne:jest.fn().mockResolvedValue({modifiedCount:1})};
  const send=jest.fn().mockReturnValueOnce(of({accepted:true,tenantId:'tenant',factId:'fact',eventId:'event'})).mockReturnValueOnce(of({accepted:true,tenantId:'foreign',factId:'fact',eventId:'event'}));
  const dispatcher=Object.assign(Object.create(VisitFollowUpDispatcher.prototype),{outbox,client:{send},draining:false,withFence:async(_tenant:string,fn:(session:unknown)=>unknown)=>fn({})}) as VisitFollowUpDispatcher;
  expect(await dispatcher.dispatchOne(new Date(1000))).toBe(true);
  expect(send).toHaveBeenCalledWith({cmd:'alerts.visit-follow-up.create.v1'},{tenantId:'tenant',factId:'fact',internalToken:'token'});
  expect(await dispatcher.dispatchOne(new Date(2000))).toBe(false);
  expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
  expect(outbox.updateOne).toHaveBeenLastCalledWith(expect.objectContaining({status:'processing'}),expect.objectContaining({$set:expect.objectContaining({status:'pending'})}));
 }finally{if(oldGate===undefined)delete process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED;else process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED=oldGate;if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
});
