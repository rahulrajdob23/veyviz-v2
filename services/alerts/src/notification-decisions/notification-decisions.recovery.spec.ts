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
