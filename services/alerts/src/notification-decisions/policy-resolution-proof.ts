import {z} from 'zod';
import {policyHash,type ActionableFact,type CaseState} from '../response-policy/response-policy.contract';
import {ActionableFactSchema} from './notification-decisions.contract';

const auditSchema=z.object({caseId:z.string().min(1).max(200),actorRef:z.string().min(1).max(200),action:z.literal('resolve'),
  at:z.number().int().nonnegative().safe(),version:z.number().int().positive().safe()}).strict();
export type ResolutionLineage={sourceCausalActionId:string;originHash:string;sourceCompletionHash:string;beforeCaseSetHash?:string;afterCaseSetHash?:string};
export function humanResolutionRecord(before:CaseState,state:CaseState,audit:unknown,lineage:ResolutionLineage){
 return {version:1,tenantId:state.tenantId,policyId:state.policyId,caseId:state.id,before:structuredClone(before),beforeCaseHash:policyHash(before),resultCaseHash:policyHash(state),...lineage,audit};
}
/** Formats an already committed human closure. The caller must read and fence all records in the same owner transaction. */
export function resolutionFromHumanClosure(before:CaseState,state:CaseState,parent:ActionableFact,commandId:string,rawAudit:unknown,lineage:ResolutionLineage):ActionableFact|null{
  const checked=ActionableFactSchema.safeParse(parent),audit=auditSchema.safeParse(rawAudit);
  if(!checked.success||checked.data.kind!=='stage'||!audit.success||!commandId||commandId!==commandId.trim()||commandId.length>200||
    before.status!=='active'||before.id!==state.id||before.tenantId!==state.tenantId||before.policyId!==state.policyId||before.revision!==state.revision||before.version+1!==state.version||
    state.status!=='closed'||state.closedAt===undefined||state.id!==audit.data.caseId||state.version!==audit.data.version||state.closedAt!==audit.data.at||
    parent.tenantId!==state.tenantId||parent.policyId!==state.policyId||parent.policyRevision!==state.revision||parent.caseId!==state.id||
    !state.stages[parent.stageId]||state.stages[parent.stageId].at!==parent.occurredAt)return null;
  const resolution={beforeCaseVersion:before.version,caseVersion:state.version,resultCaseHash:policyHash(state),closedAt:state.closedAt,closureKind:'human' as const,closureId:commandId,
    closureHash:policyHash(humanResolutionRecord(before,state,audit.data,lineage)),parentActionableId:parent.id,parentActionableHash:policyHash(parent)};
  return ActionableFactSchema.parse({...parent,id:`response-resolution:${policyHash([state.tenantId,state.policyId,state.id,commandId])}`,
    occurredAt:state.closedAt,reason:'case_resolved',kind:'resolution',resolution});
}

/** Formats only the actual closed-after-window evaluator result and its retained trace. */
export function resolutionFromAutomaticClosure(policy:import('../response-policy/response-policy.contract').ResponsePolicyV1,before:CaseState,state:CaseState,parent:ActionableFact,traceId:string,rawTrace:unknown,lineage:ResolutionLineage):ActionableFact|null{
 const trace=z.object({at:z.number().int().nonnegative().safe(),reasons:z.array(z.unknown())}).strict().safeParse(rawTrace);
 const checked=ActionableFactSchema.safeParse(parent);
 if(!trace.success||!checked.success||checked.data.kind!=='stage'||policy.clear!=='all_closed_after_window'||policy.followUp?.verificationRequired||
   before.status!=='active'||state.status!=='closed'||before.id!==state.id||before.tenantId!==state.tenantId||before.policyId!==state.policyId||
   before.revision!==state.revision||before.version+1!==state.version||state.closedAt!==trace.data.at||traceId!==`${state.id}:${state.version}`||
   !before.facts.length||before.facts.some(f=>f.status!=='closed'||f.closedAt===undefined)||
   state.closedAt<Math.max(...before.facts.map(f=>f.closedAt!))+policy.windowMs||parent.tenantId!==state.tenantId||parent.policyId!==state.policyId||
   parent.policyRevision!==state.revision||parent.caseId!==state.id||!state.stages[parent.stageId]||state.stages[parent.stageId].at!==parent.occurredAt)return null;
 const resolution={beforeCaseVersion:before.version,caseVersion:state.version,resultCaseHash:policyHash(state),closedAt:state.closedAt,
   closureKind:'automatic' as const,closureId:traceId,closureHash:policyHash(humanResolutionRecord(before,state,trace.data,lineage)),
   parentActionableId:parent.id,parentActionableHash:policyHash(parent)};
 return ActionableFactSchema.parse({...parent,id:`response-resolution:${policyHash([state.tenantId,state.policyId,state.id,traceId])}`,
   occurredAt:state.closedAt,reason:'case_resolved',kind:'resolution',resolution});
}
const verifiedSchema=z.object({version:z.literal(1),factId:z.string().min(1).max(200),bodyHash:z.string().regex(/^[a-f0-9]{64}$/),eventId:z.string().min(1).max(200),
 taskCycleId:z.string().min(1).max(200),commandId:z.string().min(1).max(200),taskVersion:z.number().int().nonnegative().safe(),verifiedAt:z.number().int().nonnegative().safe(),
 assignmentHash:z.string().regex(/^[a-f0-9]{64}$/),decisionId:z.string().min(1).max(200),caseId:z.string().min(1).max(200)}).strict();
/** Uses the authenticated Ledger occurrence already joined to this exact assignment. */
export function resolutionFromLedgerClosure(before:CaseState,state:CaseState,parent:ActionableFact,raw:unknown,lineage:ResolutionLineage):ActionableFact|null{
 const verified=verifiedSchema.safeParse(raw),checked=ActionableFactSchema.safeParse(parent);
 if(!verified.success||!checked.success||checked.data.kind!=='stage'||before.status!=='active'||state.status!=='closed'||
   before.id!==state.id||before.tenantId!==state.tenantId||before.policyId!==state.policyId||before.revision!==state.revision||before.version+1!==state.version||
   verified.data.caseId!==state.id||verified.data.decisionId!==parent.id||state.closedAt!==verified.data.verifiedAt||parent.tenantId!==state.tenantId||
   parent.policyId!==state.policyId||parent.policyRevision!==state.revision||parent.caseId!==state.id||!state.stages[parent.stageId]||state.stages[parent.stageId].at!==parent.occurredAt)return null;
 const resolution={beforeCaseVersion:before.version,caseVersion:state.version,resultCaseHash:policyHash(state),closedAt:verified.data.verifiedAt,closureKind:'ledger' as const,
   closureId:verified.data.factId,closureHash:policyHash(humanResolutionRecord(before,state,verified.data,lineage)),parentActionableId:parent.id,parentActionableHash:policyHash(parent)};
 return ActionableFactSchema.parse({...parent,id:`response-resolution:${policyHash([state.tenantId,state.policyId,state.id,verified.data.factId])}`,
   occurredAt:verified.data.verifiedAt,reason:'case_resolved',kind:'resolution',resolution});
}
