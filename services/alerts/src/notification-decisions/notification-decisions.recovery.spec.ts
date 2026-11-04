import {NotificationDecisionRecovery} from './notification-decisions.recovery';
import {NotificationDecisionsService} from './notification-decisions.service';
import {trigger} from './notification-decisions.test-fixtures';

it('has no guessed pending reader, and one poison occurrence cannot prevent another tenant scope from recovering',async()=>{
  const resolve=jest.fn().mockRejectedValueOnce(new Error('source unavailable')).mockResolvedValueOnce({status:'held'}),dispatch=jest.fn().mockResolvedValue({status:'held'});
  const service={resolve,dispatch} as unknown as NotificationDecisionsService;
  expect(await new NotificationDecisionRecovery(service).recover()).toMatchObject({status:'unavailable'});expect(resolve).not.toHaveBeenCalled();
  const recovery=new NotificationDecisionRecovery(service,{page:async()=>({triggers:[trigger(),{...trigger('independent-event'),tenantId:'tenant-b'}],next:null})});
  const result=await recovery.recover();expect(resolve).toHaveBeenCalledTimes(2);expect(dispatch).toHaveBeenCalledTimes(1);
  expect(result.status).toBe('processed_batch');
});

it('retries a failed policy obligation without starving another tenant and never calls it a completed policy',async()=>{
  const items=[{tenantId:'tenant-a',policyId:'i4-configured-detection:a',key:'a'},{tenantId:'tenant-b',policyId:'i4-configured-detection:b',key:'b'}];
  const reconcile=jest.fn().mockRejectedValueOnce(new Error('owner unavailable')).mockResolvedValueOnce('advanced');
  const defer=jest.fn().mockResolvedValue(undefined),page=jest.fn().mockResolvedValue({items,next:null});
  const recovery=new NotificationDecisionRecovery({} as NotificationDecisionsService,undefined,undefined,{page,defer,reconcile});
  expect(await recovery.recoverPolicy()).toEqual({status:'processed_batch',hasMore:false,next:null,advanced:1});
  expect(page).toHaveBeenCalledWith(null,32);expect(defer).toHaveBeenCalledWith(items[0]);expect(reconcile).toHaveBeenCalledTimes(2);
});
