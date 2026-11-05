import {ResponsePolicyChangeDispatcher} from './response-policy-change-dispatcher';
const notice={incidentId:'incident-a',revision:2,ts:100,registryIds:['camera-a','camera-b']};
function fixture(){const row={tenantId:'tenant-a',aggregateId:'incident-a',payload:notice,_id:'row',claimToken:'claim',attemptCount:1,maxAttempts:8};
 const outbox={recoverStaleClaimsByEventType:jest.fn().mockResolvedValue({}),claimDueByEventType:jest.fn().mockResolvedValue([row]),
  markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn().mockResolvedValue({modifiedCount:1})};
 const app={publishIncidentResponseChanged:jest.fn().mockResolvedValue(undefined)},exec=jest.fn().mockResolvedValue({generation:2}),generations={findOne:()=>({lean:()=>({exec})})};
 return{row,outbox,app,exec,dispatcher:new ResponsePolicyChangeDispatcher(outbox as never,app as never,generations as never)};}
describe('durable postcommit response invalidation',()=>{
 it('publishes the complete private scope before acknowledging the existing outbox row',async()=>{const f=fixture();
  expect(await f.dispatcher.dispatchDue()).toMatchObject({claimedCount:1,publishedCount:1,failedCount:0});
  expect(f.app.publishIncidentResponseChanged).toHaveBeenCalledWith({tenantId:'tenant-a',...notice});
  expect(f.app.publishIncidentResponseChanged.mock.invocationCallOrder[0]).toBeLessThan(f.outbox.markPublished.mock.invocationCallOrder[0]);
 });
 it('retains a failed publish or unconfirmed acknowledgement for existing recovery rather than claiming success',async()=>{const f=fixture();f.app.publishIncidentResponseChanged.mockRejectedValueOnce(new Error('private-transport-error'));
  expect(await f.dispatcher.dispatchDue()).toMatchObject({publishedCount:0,failedCount:1});expect(f.outbox.markPublished).not.toHaveBeenCalled();
  f.outbox.markPublished.mockResolvedValueOnce({modifiedCount:0});expect(await f.dispatcher.dispatchDue()).toMatchObject({publishedCount:0,failedCount:1});
  expect(f.outbox.markFailed).toHaveBeenCalledTimes(2);for(const call of f.outbox.markFailed.mock.calls)expect(call[1].message).toBe('response_change_publish_unconfirmed');
 });
 it('suppresses purged-owner notices and rejects incomplete scope before any external publication',async()=>{const f=fixture();f.exec.mockResolvedValueOnce({generation:3,purgedAt:new Date()});
  expect(await f.dispatcher.dispatchDue()).toMatchObject({publishedCount:1,failedCount:0});expect(f.app.publishIncidentResponseChanged).not.toHaveBeenCalled();
  f.row.payload={...notice,registryIds:[]};expect(await f.dispatcher.dispatchDue()).toMatchObject({publishedCount:0,failedCount:1});expect(f.app.publishIncidentResponseChanged).not.toHaveBeenCalled();
 });
});
