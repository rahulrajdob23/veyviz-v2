import {commitGenericStaffAnchor,reserveGenericStaffAnchor} from './response-policy-generic-staff-anchor';
import type {CaseState,PolicyTransaction} from './response-policy.contract';

it('keeps the first SOURCE and command through pending, commit, replay and a later stage',async()=>{
  const rows=new Map<string,unknown>();const tx={get:async(kind:string,key:string)=>rows.get(kind+key),
    append:async(kind:string,key:string,value:unknown)=>{if(rows.has(kind+key))throw new Error('duplicate');rows.set(kind+key,value);},
    put:async(kind:string,key:string,value:unknown)=>{rows.set(kind+key,value);}} as unknown as PolicyTransaction;
  const state={id:'case',tenantId:'tenant',policyId:'policy',revision:1,status:'active',registryIds:['camera']} as CaseState;
  const opening={sourceKind:'generic_alert' as const,incidentId:'incident-b',siteId:'site',registryId:'camera',openingAlertId:'event-b',sourceEventId:'event-b',
    sourceActionableId:'source-b',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
  const first={decisionId:'decision-b',opening,workflowId:'workflow',revision:'revision',ownerId:'staff'};
  const later={...first,decisionId:'decision-c',opening:{...opening,incidentId:'incident-c',openingAlertId:'event-c',sourceEventId:'event-c',sourceActionableId:'source-c'}};
  const reserved=await reserveGenericStaffAnchor(tx,state,first);expect(reserved).toMatchObject({state:'pending',firstDecisionId:'decision-b',body:first});
  expect(await reserveGenericStaffAnchor(tx,state,later)).toEqual(reserved);
  const receipt={eventId:'ledger-event',taskCycleId:'cycle',version:2,state:'assigned',assigneeId:'staff'};
  const saved=await commitGenericStaffAnchor(tx,state,reserved,receipt);expect(saved).toMatchObject({state:'committed',firstDecisionId:'decision-b',body:first,outcome:receipt});
  expect(await reserveGenericStaffAnchor(tx,state,later)).toEqual(saved);
  expect(await commitGenericStaffAnchor(tx,state,reserved,receipt)).toEqual(saved);
  await expect(reserveGenericStaffAnchor(tx,state,{...later,workflowId:'other'})).rejects.toThrow('generic_staff_workflow_conflict');
  await expect(commitGenericStaffAnchor(tx,state,reserved,{...receipt,taskCycleId:'other'})).rejects.toThrow('generic_staff_receipt_conflict');
  const next={...state,id:'new-case'};expect(await reserveGenericStaffAnchor(tx,next,later)).toMatchObject({state:'pending',firstDecisionId:'decision-c'});
});
