import {ResponsePolicyStaffOutboxDispatcher,RESPONSE_POLICY_STAFF_EVENT} from './response-policy-staff-outbox-dispatcher';
import * as generic from './response-policy-generic-staff-dispatch';
import {createHash} from 'node:crypto';

// Orchestration doubles; real Mongo, owner RPC, revocation and restart remain separate qualification.
it('does not assign a second task when a different SOURCE triggers a later stage in the same case',async()=>{
  const opening={sourceKind:'generic_alert' as const,incidentId:'incident-b',siteId:'site',registryId:'camera',openingAlertId:'event-b',sourceEventId:'event-b',sourceActionableId:'source-b',
    sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
  const body={decisionId:'decision-b',opening,workflowId:'workflow',revision:'revision',ownerId:'staff'},digest='d'.repeat(64);
  const outcome={eventId:'ledger-event',taskCycleId:'cycle',version:2,state:'assigned' as const,assigneeId:'staff'};
  const pending={version:1 as const,tenantId:'tenant',policyId:'policy',policyRevision:1,caseId:'case',firstDecisionId:'decision-b',body,digest,state:'pending' as const};
  const committed={...pending,state:'committed' as const,outcome};
  const b={version:2,tenantId:'tenant',policyId:'policy',policyRevision:1,caseId:'case',decisionId:'decision-b',factId:'source-b',incidentId:'incident-b',registryId:'camera',sourceFactHash:'a'.repeat(64)};
  const c={...b,decisionId:'decision-c',factId:'source-c',incidentId:'incident-c',sourceFactHash:'e'.repeat(64)};
  const pendingRows=[[{tenantId:'tenant',aggregateId:b.decisionId,payload:b}],[{tenantId:'tenant',aggregateId:c.decisionId,payload:c}],[{tenantId:'tenant',aggregateId:c.decisionId,payload:c}]];
  const outbox={recoverStaleClaimsByEventType:jest.fn(),claimDueByEventType:jest.fn(async(type:string)=>type===RESPONSE_POLICY_STAFF_EVENT?pendingRows.shift()??[]:[]),
    markPublished:jest.fn().mockResolvedValue({modifiedCount:1}),markFailed:jest.fn()};
  const owner=new ResponsePolicyStaffOutboxDispatcher(outbox as never,{} as never,{model:()=>({})} as never,{} as never,undefined,{} as never);
  const read=jest.spyOn(generic,'readGenericStaffCase').mockResolvedValueOnce(null).mockResolvedValueOnce(committed).mockResolvedValueOnce(committed);
  const authorize=jest.spyOn(generic,'authorizeGenericStaffStage').mockResolvedValueOnce(pending).mockResolvedValueOnce(pending).mockResolvedValueOnce(committed).mockResolvedValueOnce(committed);
  const project=jest.spyOn(generic,'recordGenericStaffStage').mockResolvedValue(committed);
  const assign=jest.fn().mockResolvedValue(outcome),current=jest.fn().mockResolvedValue({available:true,tenantId:'tenant',registryId:'camera',eventId:'ledger-event',taskCycleId:'cycle',taskVersion:3,state:'accepted',assigneeId:'staff',workflowId:'workflow',revision:'revision'});
  const lookup=jest.fn().mockResolvedValue({status:'absent',tenantId:'tenant',decisionId:'decision-b',assignmentVersion:2,digest,
    commandId:`staff-task:${createHash('sha256').update(JSON.stringify(['tenant','decision-b'])).digest('hex')}`});
  Object.assign(owner,{dispatcher:{readAssignment:lookup,assignV2:assign,readCurrentTask:current}});
  try{
    expect(await owner.dispatchDue()).toMatchObject({publishedCount:1});expect(await owner.dispatchDue()).toMatchObject({publishedCount:1});
    expect(assign).toHaveBeenCalledTimes(1);expect(assign).toHaveBeenCalledWith('tenant',body);expect(current).toHaveBeenCalledWith('tenant','ledger-event','cycle','camera');
    expect(project).toHaveBeenCalledTimes(2);expect(outbox.markPublished).toHaveBeenCalledTimes(2);expect(outbox.markFailed).not.toHaveBeenCalled();
    current.mockResolvedValueOnce({available:false});expect(await owner.dispatchDue()).toMatchObject({publishedCount:0,failedCount:1});
    expect(assign).toHaveBeenCalledTimes(1);expect(project).toHaveBeenCalledTimes(2);expect(outbox.markPublished).toHaveBeenCalledTimes(2);
  }finally{read.mockRestore();authorize.mockRestore();project.mockRestore();}
});
