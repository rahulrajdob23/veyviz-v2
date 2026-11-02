import { z } from 'zod';

const ref = z.string().min(1).max(200), instant = z.string().max(64).datetime({ offset: true });
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), hash = z.string().regex(/^[a-f0-9]{64}$/);
export const RULE_MILESTONE_V1 = 'analytics.rule-milestone.v1' as const;
export const RULE_CHECKPOINT_V1 = 'analytics.rule-checkpoint.v1' as const;
export const RULE_MILESTONE_COMMAND = 'alerts.rule-milestone.accept.v1' as const;
export const RULE_EVIDENCE_GATE = 'capture_coverage_and_clock_authority_unavailable' as const;
export const RuleEvidenceSourceV1Schema = z.object({
  measurementBindingId: ref, bindingRevisionId: ref, bindingHash: ref, geometryId: ref, geometryRevisionId: ref,
  eventId: ref, payloadHash: hash, publisherId: ref, sourceInstanceId: ref, sequence: integer,
  occurredAt: instant, assignmentId: ref.optional(), workGeneration: integer.optional(),
  configuredEvaluationAuthorityRef: ref, configuredEvaluationExpiresAt: instant, workAuthorityEventId: ref,
}).strict();
export const RulePredicateCheckpointV1Schema = z.object({
  index: integer.max(15), predicate: ref, result: z.enum(['true', 'false', 'unknown']),
  bindingIds: z.array(ref).max(16), value: z.number().finite().min(0).optional(),
  evidence: z.discriminatedUnion('state', [
    z.object({ state: z.literal('unavailable'), reason: ref }).strict(),
    z.object({ state: z.literal('retained'), sourceRangeRef: ref, sourceSetDigest: hash,
      firstSourceEventId: ref, lastSourceEventId: ref, firstObservedAt: instant, lastObservedAt: instant,
      sampleCount: integer.positive(), minimum: z.number().finite().optional(), maximum: z.number().finite().optional() }).strict(),
  ]),
  run: z.object({ generation: integer.positive(), state: z.enum(['sampled_true', 'broken', 'unknown']),
    positiveSince: instant.optional(), confirmedThrough: instant.optional(), maxObservedGapMs: integer.optional(),
    basis: z.literal('sampled_points'), reason: ref.optional() }).strict(),
}).strict();
const scope = { tenantId: ref, siteId: ref, registryId: ref, ruleId: ref, ruleRevisionId: ref,
  ruleHash: ref, episodeId: ref.optional(), predecessorEpisodeId: ref.optional() };
export const RuleCheckpointV1Schema = z.object({
  contractVersion: z.literal(RULE_CHECKPOINT_V1), checkpointId: ref, payloadHash: hash, ...scope,
  streamGeneration: integer.positive(), decisionThrough: integer.positive(), milestoneThrough: integer,
  episodeState: z.enum(['none', 'active', 'closed']),
  occurredAt: instant, committedAt: instant,
  geometry: z.object({ id: ref, revisionId: ref, hash: ref, calibrationVersion: integer.positive(), projectionSeq: integer.positive() }).strict(),
  condition: z.object({ operator: z.enum(['all', 'any']), result: z.enum(['true', 'false', 'unknown']) }).strict(),
  predicates: z.array(RulePredicateCheckpointV1Schema).min(1).max(16),
  sources: z.array(RuleEvidenceSourceV1Schema).max(16),
  counts: z.object({ qualifyingDecisionThrough: integer, countCutId: ref, countCutDigest: hash }).strict(),
  externalCoverageGate: z.literal(RULE_EVIDENCE_GATE),
}).strict().superRefine((value,context)=>{
  if((value.episodeState==='none')!==!value.episodeId)context.addIssue({code:'custom',message:'episode state differs from source identity'});
  if(value.predicates.some((item,index)=>item.index!==index)||new Set(value.sources.map(item=>item.measurementBindingId)).size!==value.sources.length)
    context.addIssue({code:'custom',message:'predicate/source identities must be unique and ordered'});
  for(const predicate of value.predicates){
    if(new Set(predicate.bindingIds).size!==predicate.bindingIds.length||predicate.bindingIds.some(id=>!value.sources.some(source=>source.measurementBindingId===id)))
      context.addIssue({code:'custom',message:'predicate support differs from retained source set'});
    if((predicate.result==='true'&&predicate.run.state!=='sampled_true')||(predicate.result==='false'&&predicate.run.state!=='broken')||
      (predicate.result==='unknown'&&predicate.run.state!=='unknown'))context.addIssue({code:'custom',message:'predicate result differs from run state'});
    if(predicate.result!=='unknown'&&(predicate.evidence.state!=='retained'||!predicate.bindingIds.length||predicate.value===undefined))
      context.addIssue({code:'custom',message:'known predicate lacks actual retained support'});
    if(predicate.result==='true'?(!predicate.run.positiveSince||!predicate.run.confirmedThrough):(!!predicate.run.positiveSince||!!predicate.run.confirmedThrough))
      context.addIssue({code:'custom',message:'positive run timestamps differ from predicate support'});
  }
  if(new TextEncoder().encode(JSON.stringify(value)).length>65_536)context.addIssue({code:'custom',message:'checkpoint exceeds 64 KiB'});
});
export type RuleCheckpointV1 = z.infer<typeof RuleCheckpointV1Schema>;
export const RuleMilestoneV1Schema = z.object({
  contractVersion: z.literal(RULE_MILESTONE_V1), milestoneId: ref, payloadHash: hash,
  tenantId: ref, registryId: ref, ruleId: ref, episodeId: ref,
  streamGeneration: integer.positive(), operationSequence: integer.positive(), previousOperationSequence: integer,
  kind: z.enum(['opened', 'evidence', 'evidence_lost', 'closed', 'correction']),
  boundary: z.enum(['open', 'predicate_transition', 'run_break', 'coverage_restore', 'checkpoint', 'schedule_end', 'configuration_withdrawal', 'close', 'correction']),
  checkpoint: RuleCheckpointV1Schema,
  close: z.object({ closedAt: instant, reason: z.enum(['condition_cleared', 'schedule_ended', 'configuration_changed']) }).strict().optional(),
  correctionOf:ref.optional(),
}).strict().superRefine((value,context)=>{
  if(value.tenantId!==value.checkpoint.tenantId||value.registryId!==value.checkpoint.registryId||value.ruleId!==value.checkpoint.ruleId||
    value.episodeId!==value.checkpoint.episodeId||value.streamGeneration!==value.checkpoint.streamGeneration||
    value.operationSequence!==value.checkpoint.milestoneThrough||value.previousOperationSequence!==value.operationSequence-1)
    context.addIssue({code:'custom',message:'milestone scope/sequence differs from checkpoint'});
  if((value.kind==='closed')!==!!value.close||(value.kind==='correction'&&!value.correctionOf))context.addIssue({code:'custom',message:'milestone boundary lacks original cause'});
  if(new TextEncoder().encode(JSON.stringify(value)).length>65_536)context.addIssue({code:'custom',message:'milestone exceeds 64 KiB'});
});
export type RuleMilestoneV1 = z.infer<typeof RuleMilestoneV1Schema>;
export const RuleMilestoneReceiptV1Schema = z.object({ data: z.object({
  contractVersion: z.literal(RULE_MILESTONE_V1), status: z.enum(['accepted', 'duplicate', 'held']),
  tenantId: ref, registryId: ref, ruleId: ref, episodeId: ref, streamGeneration: integer.positive(),
  operationSequence: integer.positive(), milestoneId: ref, payloadHash: hash,
  receivedThrough: integer, appliedThrough: integer, reason: ref.optional(),
}).strict() }).strict();
