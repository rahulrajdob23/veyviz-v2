import {z} from 'zod';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyResultV1Schema} from '@veyviz/contracts/dist/response-policy-result-v1';
import {StaffTaskAssignResultSchema,StaffTaskAssignV2BodySchema} from '@veyviz/contracts/dist/staff-follow-up-v1';
import {ActionableFactSchema} from '../notification-decisions/notification-decisions.contract';
import {sourceCausalActionId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {policyHash,policyWithdrawalCutoff,ref,type CaseState,type Head,type PolicyStore,type PolicyTransaction} from './response-policy.contract';
import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {ResponsePolicyFollowUpAuthorizer} from './response-policy-follow-up-authorizer';
import {ResponsePolicyRuntimeAdmission} from './response-policy-runtime-admission';
import {commitGenericStaffAnchor,readGenericStaffAnchor,reserveGenericStaffAnchor,type GenericStaffCaseAnchor} from './response-policy-generic-staff-anchor';

const hash=z.string().regex(/^[a-f0-9]{64}$/);
export const GenericStaffEventSchema=z.object({version:z.literal(2),tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),decisionId:ref,caseId:ref,
  factId:ref,incidentId:ref,registryId:ref,sourceFactHash:hash}).strict();
export type GenericStaffEvent=z.infer<typeof GenericStaffEventSchema>;
type Workspace={fence(tx:PolicyTransaction,event:GenericStaffEvent):Promise<void>;changed(tx:PolicyTransaction,event:GenericStaffEvent,incidentId:string,registryIds:string[]):Promise<void>};
const unavailable=()=>new Error('generic_staff_handoff_unavailable');

/** Receipt recovery is allowed after withdrawal, but it never authorizes a new effect. */
export async function readGenericStaffCase(store:PolicyStore,event:GenericStaffEvent,workspace:Workspace){
  return store.transaction(event.tenantId,event.policyId,async tx=>{await workspace.fence(tx,event);
    const state=await tx.get<CaseState>('case',event.caseId);
    if(!state||state.tenantId!==event.tenantId||state.policyId!==event.policyId||state.id!==event.caseId||state.revision!==event.policyRevision)throw unavailable();
    return readGenericStaffAnchor(tx,state);
  });
}

/** Rechecks the actual generic SOURCE, current projection, pinned policy and staff authority before reservation or a later link. */
export async function authorizeGenericStaffStage(store:PolicyStore,event:GenericStaffEvent,workspace:Workspace,openingOwner:ResponsePolicyV2GenericLedgerOpening,
  handoff:ResponsePolicyRuntimeAdmission,authority:ResponsePolicyFollowUpAuthorizer){
  return store.transaction(event.tenantId,event.policyId,tx=>authorizeGenericStaffStageInSession(tx,event,workspace,openingOwner,handoff,authority));
}
export async function authorizeGenericStaffStageInSession(tx:PolicyTransaction,event:GenericStaffEvent,workspace:Workspace,openingOwner:ResponsePolicyV2GenericLedgerOpening,
  handoff:ResponsePolicyRuntimeAdmission,authority:ResponsePolicyFollowUpAuthorizer){
    await workspace.fence(tx,event);if(!tx.session?.inTransaction())throw unavailable();
    const committed = await readCommittedGenericStaffStage(tx, event);
    if (!committed) throw unavailable();
    const { state, policy, origin, follow } = committed;
    const opening=await openingOwner.resolveLegacyStaffOpeningInSession(tx.session,{tenantId:event.tenantId,incidentId:event.incidentId,sourceActionableId:event.factId,allowedCameraIds:[event.registryId]});
    if(opening.opening.sourceActionableHash!==event.sourceFactHash||opening.opening.registryId!==event.registryId||
      origin.causalActionId!==sourceCausalActionId(event.tenantId,event.registryId,opening.opening.openingAlertId))throw unavailable();
    const allowed=new Set(policy.selectors.flatMap(selector=>selector.registryIds));
    if(!allowed.has(event.registryId)||!await handoff.currentForGenericStaffHandoff(event.tenantId,policy,tx,allowed)||!await authority.validate(policy))throw unavailable();
    const body=StaffTaskAssignV2BodySchema.parse({decisionId:event.decisionId,opening:opening.opening,
      workflowId:follow.workflowId,revision:follow.taskPolicyRevision,ownerId:follow.ownerId,...(follow.backupId?{backupId:follow.backupId}:{})});
    return reserveGenericStaffAnchor(tx,state,body);
}

export async function readCommittedGenericStaffStage(tx: PolicyTransaction, event: GenericStaffEvent) {
    const head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',event.caseId),policy=ResponsePolicyV2Schema.safeParse(await tx.get('revision',String(event.policyRevision)));
    const actionable=ActionableFactSchema.safeParse(await tx.get('actionable',event.decisionId)),decision=ResponsePolicyResultV1Schema.safeParse(await tx.get('response-result-decision',event.decisionId));
    const origin=await tx.get<{version:number;tenantId:string;policyId:string;policyRevision:number;policyHash:string;caseId:string;stageId:string;causalActionId:string;sourceFactId:string;sourceFactHash:string;actionableHash:string}>('i3.generic-actionable-origin',event.decisionId);
    if(!head?.enabled||event.policyRevision<=policyWithdrawalCutoff(head)||!state||state.status!=='active'||state.tenantId!==event.tenantId||state.policyId!==event.policyId||state.id!==event.caseId||state.revision!==event.policyRevision||
      !policy.success||policy.data.state!=='published'||policy.data.tenantId!==event.tenantId||policy.data.policyId!==event.policyId||policy.data.revision!==event.policyRevision||!policy.data.followUp||
      !actionable.success||actionable.data.kind!=='stage'||actionable.data.id!==event.decisionId||actionable.data.tenantId!==event.tenantId||actionable.data.policyId!==event.policyId||
      actionable.data.policyRevision!==event.policyRevision||actionable.data.caseId!==event.caseId||!actionable.data.factIds.includes(event.factId)||
      !decision.success||decision.data.state!=='active'||decision.data.tenantId!==event.tenantId||decision.data.policyId!==event.policyId||decision.data.policyRevision!==event.policyRevision||
      decision.data.decisionId!==event.decisionId||decision.data.caseId!==event.caseId||decision.data.stageId!==actionable.data.stageId||!decision.data.incidentIds.includes(event.incidentId)||
      !origin||origin.version!==1||origin.tenantId!==event.tenantId||origin.policyId!==event.policyId||origin.policyRevision!==event.policyRevision||origin.policyHash!==policyHash(policy.data)||
      origin.caseId!==event.caseId||origin.stageId!==actionable.data.stageId||origin.sourceFactId!==event.factId||origin.sourceFactHash!==event.sourceFactHash||origin.actionableHash!==policyHash(actionable.data))return null;
    const witness=state.v2?.committedStages[actionable.data.stageId];
    if(!witness||state.v2?.policyHash!==policyHash(policy.data)||state.v2?.contestedStages.includes(actionable.data.stageId)||!state.v2?.acceptedFacts.some(item=>item.id===event.factId&&item.payloadHash===event.sourceFactHash)||
      !witness.factIds.some((id,index)=>id===event.factId&&witness.factHashes[index]===event.sourceFactHash)||policyHash([...new Set(witness.factIds)].sort())!==policyHash([...actionable.data.factIds].sort()))return null;
    return { state, policy: policy.data, follow: policy.data.followUp, origin, decision: decision.data };
}

/** Projects only a committed original receipt, never a newly synthesized task. */
export async function recordGenericStaffStage(store:PolicyStore,event:GenericStaffEvent,workspace:Workspace,anchor:GenericStaffCaseAnchor,raw:unknown,rawCurrent?:unknown,
  recheck?:(tx:PolicyTransaction)=>Promise<GenericStaffCaseAnchor>){
  const original=StaffTaskAssignResultSchema.parse(raw),receipt=rawCurrent?StaffTaskAssignResultSchema.parse(rawCurrent):original;
  if(receipt.eventId!==original.eventId||receipt.taskCycleId!==original.taskCycleId||receipt.assigneeId!==original.assigneeId)throw unavailable();
  return store.transaction(event.tenantId,event.policyId,async tx=>{
    await workspace.fence(tx,event);const state=await tx.get<CaseState>('case',event.caseId);
    if(!state||state.tenantId!==event.tenantId||state.policyId!==event.policyId||state.id!==event.caseId||state.revision!==event.policyRevision)throw unavailable();
    if(event.decisionId!==anchor.firstDecisionId){if(!recheck)throw unavailable();const current=await recheck(tx);
      if(current.state!=='committed'||current.digest!==anchor.digest||current.firstDecisionId!==anchor.firstDecisionId)throw unavailable();}
    const saved=await commitGenericStaffAnchor(tx,state,anchor,original),decision=ResponsePolicyResultV1Schema.safeParse(await tx.get('response-result-decision',event.decisionId));
    if(!decision.success||decision.data.tenantId!==event.tenantId||decision.data.policyId!==event.policyId||decision.data.policyRevision!==event.policyRevision||decision.data.caseId!==event.caseId||
      !decision.data.incidentIds.includes(event.incidentId))throw unavailable();
    const receiptKey=event.decisionId,previous=await tx.get<unknown>('staff-follow-up-receipt',receiptKey),parsedPrevious=previous?StaffTaskAssignResultSchema.safeParse(previous):null;
    if(parsedPrevious&&(!parsedPrevious.success||parsedPrevious.data.eventId!==receipt.eventId||parsedPrevious.data.taskCycleId!==receipt.taskCycleId||parsedPrevious.data.assigneeId!==receipt.assigneeId))throw new Error('staff_receipt_conflict');
    const projected=parsedPrevious?.success?parsedPrevious.data:receipt;
    if(!previous)await tx.append('staff-follow-up-receipt',receiptKey,receipt);
    const task={id:projected.eventId,state:projected.state,assigneeId:projected.assigneeId,nextAction:'Recorded at task link; open staff response for current status.'};
    for(const incidentId of decision.data.incidentIds){
      const key=policyHash([incidentId,event.caseId,decision.data.stageId]),row=await tx.get<{incidentId:string;view:unknown}>('incident-response',key),parsed=ResponsePolicyResultV1Schema.safeParse(row?.view);
      if(!row||row.incidentId!==incidentId||!parsed.success)throw unavailable();
      const {task:old,...core}=parsed.data;if(policyHash({...core,state:'active'})!==policyHash(decision.data)||old&&policyHash(old)!==policyHash(task))throw unavailable();
      if(!old){const view=ResponsePolicyResultV1Schema.parse({...parsed.data,task});await tx.put('incident-response',key,{...row,view});await workspace.changed(tx,event,incidentId,view.registryIds);}
    }
    return saved;
  });
}
