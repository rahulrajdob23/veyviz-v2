import {z} from 'zod';
import {ruleEpisodeHash} from './rule-episode-v1';
import {RuleActionableHeadV1Schema} from './measurement-rule-actionable-head-v1';
import {RuleImmutableOccurrenceCutV1Schema} from './measurement-rule-immutable-cut-v1';
export {RuleActionableHeadV1Schema} from './measurement-rule-actionable-head-v1';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const positive=z.number().int().positive().safe();
const token=z.string().min(1).max(4096);

export const RULE_ACTIONABLE_PIN_COMMANDS={
  acquire:'analytics.measurements.rule-actionable.pin.acquire.v1',
  release:'analytics.measurements.rule-actionable.pin.release.v1',
  status:'alerts.rule-actionable.operation.status.v1',
} as const;
const immutableCuts=z.array(RuleImmutableOccurrenceCutV1Schema).min(1).max(16).optional();
const evidenceSet=(value:{tenantId:string;heads:z.infer<typeof RuleActionableHeadV1Schema>[];immutableCuts?:z.infer<typeof RuleImmutableOccurrenceCutV1Schema>[]},ctx:z.RefinementCtx)=>{
  const cuts=value.immutableCuts??[],headKeys=value.heads.map(head=>JSON.stringify([head.registryId,head.ruleId])),
    cutKeys=cuts.map(cut=>JSON.stringify([cut.tenantId,cut.registryId,cut.ruleId,cut.episodeId,cut.streamGeneration]));
  if(value.heads.length+cuts.length<1||value.heads.length+cuts.length>16||value.heads.some(head=>head.tenantId!==value.tenantId)||
    cuts.some(cut=>cut.tenantId!==value.tenantId)||new Set(headKeys).size!==headKeys.length||new Set(cutKeys).size!==cutKeys.length)
    ctx.addIssue({code:'custom',message:'evidence must be bounded, unique and tenant-bound'});
};
export const RuleActionableOperationV1Schema=z.object({version:z.literal(1),tenantId:ref,operationId:ref,inputHash:hash,
  sourceCausalActionId:ref,policyId:ref,caseId:ref,notificationAttemptHash:hash,
  heads:z.array(RuleActionableHeadV1Schema).min(1).max(16)}).strict().superRefine((value,ctx)=>{
  const keys=value.heads.map(head=>JSON.stringify([head.registryId,head.ruleId]));
  if(value.heads.some(head=>head.tenantId!==value.tenantId)||new Set(keys).size!==keys.length)
    ctx.addIssue({code:'custom',message:'heads must be unique and tenant-bound'});
});
export type RuleActionableOperationV1=z.infer<typeof RuleActionableOperationV1Schema>;
export const RuleActionableTimerOperationV1Schema=z.object({version:z.literal(1),purpose:z.literal('policy_timer'),
  tenantId:ref,operationId:ref,inputHash:hash,policyId:ref,policyRevision:positive,policyHash:hash,caseId:ref,
  caseVersion:z.number().int().nonnegative().safe(),timerGeneration:z.number().int().nonnegative().safe(),
  attemptGeneration:z.number().int().nonnegative().safe(),
  dueAt:z.number().int().nonnegative().safe(),factSnapshotHash:hash,auxiliaryProofHash:hash.optional(),predicateProofHash:hash.optional(),
  heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts}).strict().superRefine(evidenceSet);
export type RuleActionableTimerOperationV1=z.infer<typeof RuleActionableTimerOperationV1Schema>;
export const RuleActionableCutOperationV1Schema=z.object({version:z.literal(1),purpose:z.literal('configured_cut'),
  tenantId:ref,operationId:ref,inputHash:hash,occurrenceId:ref,sourceCausalActionId:ref,triggerHash:hash,
  sourceCompletionHash:hash,candidateSetHash:hash,progressSetHash:hash,actionableSetHash:hash,
  attemptGeneration:z.number().int().nonnegative().safe(),predicateProofHash:hash.optional(),
  heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts}).strict().superRefine(evidenceSet);
export type RuleActionableCutOperationV1=z.infer<typeof RuleActionableCutOperationV1Schema>;
export const RuleActionableHealthOperationV1Schema=z.object({version:z.literal(1),purpose:z.literal('health_source_evaluation'),
  tenantId:ref,operationId:ref,inputHash:hash,policyId:ref,policyRevision:positive,policyHash:hash,
  caseId:ref,caseVersion:z.number().int().nonnegative().safe(),factSnapshotHash:hash,
  attemptGeneration:z.number().int().nonnegative().safe(),sourceCausalActionId:ref,
  sourceReferenceId:ref,sourceReferenceHash:hash,sourceCompletionHash:hash,sourceApprovalHash:hash,
  sourceEventId:ref,registryId:ref,healthFactId:ref,healthFactHash:hash,healthProofHash:hash,auxiliaryLineageHash:hash.optional(),predicateProofHash:hash.optional(),
  heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts}).strict().superRefine(evidenceSet);
export type RuleActionableHealthOperationV1=z.infer<typeof RuleActionableHealthOperationV1Schema>;
export const RuleActionableLedgerOperationV1Schema=z.object({version:z.literal(1),purpose:z.literal('ledger_source_evaluation'),
  tenantId:ref,operationId:ref,inputHash:hash,policyId:ref,policyRevision:positive,policyHash:hash,
  caseId:ref,caseVersion:z.number().int().nonnegative().safe(),factSnapshotHash:hash,
  attemptGeneration:z.number().int().nonnegative().safe(),sourceCausalActionId:ref,sourceReferenceId:ref,sourceReferenceHash:hash,
  sourceCompletionHash:hash,sourceEventId:ref,registryId:ref,ledgerFactId:ref,ledgerFactHash:hash,
  ledgerReceiptKey:hash,ledgerReceiptHash:hash,nativeParentFactId:ref,nativeParentFactHash:hash,
  nativeCurrentParentFactId:ref,nativeCurrentParentFactHash:hash,lineageProofHash:hash,predicateProofHash:hash.optional(),
  heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts}).strict().superRefine(evidenceSet);
export type RuleActionableLedgerOperationV1=z.infer<typeof RuleActionableLedgerOperationV1Schema>;
/** A privately enrolled predicate point derived from an accepted native milestone and original SOURCE. */
export const RuleActionablePredicateTransitionOperationV1Schema=z.object({version:z.literal(1),purpose:z.literal('predicate_transition_evaluation'),
  tenantId:ref,operationId:ref,inputHash:hash,policyId:ref,policyRevision:positive,policyHash:hash,caseId:ref,
  caseVersion:z.number().int().nonnegative().safe(),factSnapshotHash:hash,attemptGeneration:z.number().int().nonnegative().safe(),
  sourceCausalActionId:ref,sourceReferenceId:ref,sourceReferenceHash:hash,sourceCompletionHash:hash,candidateSnapshotHash:hash,progressHash:hash,sourceEventId:ref,
  registryId:ref,ruleId:ref,episodeId:ref,milestoneId:ref,milestoneHash:hash,checkpointId:ref,checkpointHash:hash,
  predicateIndex:z.number().int().min(0).max(15),runGeneration:positive,captureEventId:ref,captureFrameHash:hash,captureReceiptHash:hash,pointFactId:ref,pointFactHash:hash,transitionReceiptHash:hash,predicateProofHash:hash.optional(),heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts}).strict().superRefine(evidenceSet);
export type RuleActionablePredicateTransitionOperationV1=z.infer<typeof RuleActionablePredicateTransitionOperationV1Schema>;
/** A visit miss is an operational occurrence; it never impersonates a health interval or task deadline. */
export const RuleActionableVisitOperationV1Schema=z.object({version:z.literal(1),purpose:z.literal('visit_source_evaluation'),
  tenantId:ref,operationId:ref,inputHash:hash,policyId:ref,policyRevision:positive,policyHash:hash,caseId:ref,
  caseVersion:z.number().int().nonnegative().safe(),factSnapshotHash:hash,attemptGeneration:z.number().int().nonnegative().safe(),
  sourceCausalActionId:ref,sourceReferenceId:ref,sourceReferenceHash:hash,sourceCompletionHash:hash,sourceApprovalHash:hash,sourceEventId:ref,
  registryId:ref,visitFactId:ref,visitFactHash:hash,visitReceiptKey:ref,visitReceiptHash:hash,visitBindingHash:hash,predicateProofHash:hash.optional(),
  heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts}).strict().superRefine(evidenceSet);
export type RuleActionableVisitOperationV1=z.infer<typeof RuleActionableVisitOperationV1Schema>;
/** Internal native SOURCE evaluation; original owner evidence and the previous case are immutable operation inputs. */
export const RuleActionableNativeSourceOperationV1Schema=z.object({version:z.literal(1),purpose:z.literal('native_source_evaluation'),
  tenantId:ref,operationId:ref,inputHash:hash,policyId:ref,policyRevision:positive,policyHash:hash,
  attemptGeneration:z.number().int().nonnegative().safe(),sourceCausalActionId:ref,sourcePolicyId:ref,sourceKey:ref,sourceActionId:ref,
  sourceReceiptHash:hash,sourceJoinHash:hash,sourceCompletionHash:hash,candidateSnapshotHash:hash,
  registryId:ref,ruleId:ref,episodeId:ref,decisionId:ref,decisionHash:hash,milestoneId:ref,milestoneHash:hash,
  associationKey:hash,priorCase:z.discriminatedUnion('state',[z.object({state:z.literal('absent')}).strict(),
    z.object({state:z.literal('present'),caseId:ref,caseVersion:z.number().int().nonnegative().safe(),caseHash:hash,associationHash:hash}).strict()]),
  heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts}).strict().superRefine((value,ctx)=>{
    evidenceSet(value,ctx);const sources=[...value.heads,...(value.immutableCuts??[])];
    if(sources.length!==1||sources[0].registryId!==value.registryId||sources[0].ruleId!==value.ruleId||sources[0].episodeId!==value.episodeId)
      ctx.addIssue({code:'custom',message:'native SOURCE evidence scope mismatch'});
  });
export type RuleActionableNativeSourceOperationV1=z.infer<typeof RuleActionableNativeSourceOperationV1Schema>;
export const RuleActionableOwnedOperationV1Schema=z.union([RuleActionableOperationV1Schema,RuleActionableTimerOperationV1Schema,RuleActionableCutOperationV1Schema,RuleActionableHealthOperationV1Schema,RuleActionableLedgerOperationV1Schema,RuleActionablePredicateTransitionOperationV1Schema,RuleActionableVisitOperationV1Schema,RuleActionableNativeSourceOperationV1Schema]);
export type RuleActionableOwnedOperationV1=z.infer<typeof RuleActionableOwnedOperationV1Schema>;
/** SHA-256 using the existing sorted-key ruleEpisodeHash codec; inputHash is omitted. */
export const ruleActionableOperationHash=(operation:RuleActionableOwnedOperationV1)=>{
  const {inputHash:_inputHash,...body}=operation;return ruleEpisodeHash(body);
};
export const RuleActionableAcquireV1Schema=z.object({tenantId:ref,internalToken:token,operation:RuleActionableOwnedOperationV1Schema,expectedExistingPinHash:hash.optional()}).strict()
  .refine(value=>value.tenantId===value.operation.tenantId,'tenant mismatch');
export const RuleActionablePinV1Schema=z.object({version:z.literal(1),tenantId:ref,operationId:ref,inputHash:hash,
  heads:z.array(RuleActionableHeadV1Schema).max(16),immutableCuts,issuedAt:z.number().int().nonnegative().safe(),
  validUntil:z.number().int().positive().safe(),pinHash:hash}).strict().superRefine((value,ctx)=>{
  evidenceSet(value,ctx);
  if(value.validUntil<=value.issuedAt)ctx.addIssue({code:'custom',message:'invalid owner proof interval'});
});
export type RuleActionablePinV1=z.infer<typeof RuleActionablePinV1Schema>;
export const ruleActionablePinHash=(pin:RuleActionablePinV1)=>{const {pinHash:_pinHash,...body}=pin;return ruleEpisodeHash(body);};
export const RuleActionableAcquireResultV1Schema=z.object({data:RuleActionablePinV1Schema}).strict();
export const RuleActionableReleaseV1Schema=z.object({tenantId:ref,internalToken:token,operationId:ref,inputHash:hash,
  terminal:z.enum(['committed','aborted'])}).strict();
export const RuleActionableReleaseResultV1Schema=z.object({data:z.object({version:z.literal(1),tenantId:ref,operationId:ref,
  inputHash:hash,terminal:z.enum(['committed','aborted'])}).strict()}).strict();
export const RuleActionableStatusV1Schema=z.object({tenantId:ref,internalToken:token,operationId:ref,inputHash:hash}).strict();
export const RuleActionableTerminalV1Schema=z.discriminatedUnion('status',[
  z.object({status:z.literal('committed'),decisionHash:hash,terminalHash:hash}).strict(),
  z.object({status:z.literal('aborted'),abortHash:hash,terminalHash:hash}).strict(),
]);
export type RuleActionableTerminalV1=z.infer<typeof RuleActionableTerminalV1Schema>;
export const RuleActionableOwnedTerminalV1Schema=z.union([RuleActionableTerminalV1Schema,
  z.object({status:z.literal('committed'),evaluationHash:hash,terminalHash:hash}).strict(),
  z.object({status:z.literal('committed'),cutHash:hash,terminalHash:hash}).strict()]);
export type RuleActionableOwnedTerminalV1=z.infer<typeof RuleActionableOwnedTerminalV1Schema>;
export const ruleActionableTerminalHash=(operation:RuleActionableOwnedOperationV1,terminal:RuleActionableOwnedTerminalV1)=>{
  const {terminalHash:_terminalHash,...body}=terminal;return ruleEpisodeHash({operation,terminal:body});
};
export const RuleActionableStatusResultV1Schema=z.object({data:z.object({operation:RuleActionableOwnedOperationV1Schema,
  status:z.enum(['open','committed','aborted']),terminal:RuleActionableOwnedTerminalV1Schema.optional()}).strict()
  .refine(value=>value.status==='open'?value.terminal===undefined:value.terminal?.status===value.status,'terminal state mismatch')
  .refine(value=>value.status!=='committed'||!value.terminal||
    ('purpose' in value.operation?value.operation.purpose!=='configured_cut'?'evaluationHash' in value.terminal:'cutHash' in value.terminal
      :'decisionHash' in value.terminal),'terminal purpose mismatch').nullable()}).strict();
