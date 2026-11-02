import {MeasurementRuleCountsRecovery} from './measurement-rule-counts-recovery';
import {MeasurementRuleCountsService} from './measurement-rule-counts.service';
import {fixtureScope} from './measurement-rule-counts.test-fixtures';

it('does not invent a pending-scope reader and continues an independent scope after one source fails',async()=>{
  const reconcile=jest.fn().mockRejectedValueOnce(new Error('owner unavailable')).mockResolvedValueOnce({status:'idle'});
  const counts={reconcile} as unknown as MeasurementRuleCountsService;
  expect(await new MeasurementRuleCountsRecovery(counts).drain()).toMatchObject({status:'unavailable',reason:'count_pending_scope_owner_unavailable'});
  expect(reconcile).not.toHaveBeenCalled();
  const recovery=new MeasurementRuleCountsRecovery(counts,{page:async()=>({scopes:[fixtureScope,{...fixtureScope,tenantId:'tenant-b',registryId:'camera-b'}],next:'cursor-next'})});
  const result=await recovery.drain();expect(result.status).toBe('incomplete');expect(reconcile).toHaveBeenCalledTimes(2);
  if(result.outcomes===undefined)throw new Error('missing scoped recovery outcomes');
  expect(result.outcomes.map(item=>item.result)).toEqual([{status:'unavailable',reason:'count_source_recovery_unconfirmed'},{status:'idle'}]);
});
