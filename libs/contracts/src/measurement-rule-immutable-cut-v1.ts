import {z} from 'zod';
import {RuleActionableHeadV1Schema} from './measurement-rule-actionable-head-v1';
import {RuleMilestoneV1Schema,RuleEvidenceSourceV1Schema} from './rule-milestone-v1';
import {ruleEpisodeHash,RuleEpisodeOpenSchema} from './rule-episode-v1';
import {CaptureClockReceiptSchema} from './measurement-capture-clock-v1';

/** A retained closed occurrence is an immutable historical cut, never a current active head. */
export const RuleImmutableOccurrenceCutV1Schema=RuleActionableHeadV1Schema.extend({
  openingCheckpointHash:z.string().regex(/^[a-f0-9]{64}$/),
  closingMilestoneHash:z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type RuleImmutableOccurrenceCutV1=z.infer<typeof RuleImmutableOccurrenceCutV1Schema>;

/** Membership and retained source/clock proofs still belong to the native owner. */
export function verifyImmutableOccurrenceCut(raw:unknown,openingRaw:unknown,closingRaw:unknown){
  const cut=RuleImmutableOccurrenceCutV1Schema.parse(raw),opening=RuleMilestoneV1Schema.parse(openingRaw),closing=RuleMilestoneV1Schema.parse(closingRaw);
  for(const item of [opening,closing]){
    const {payloadHash,...body}=item,{payloadHash:checkpointHash,...checkpoint}=item.checkpoint;
    if(ruleEpisodeHash(body)!==payloadHash||ruleEpisodeHash(checkpoint)!==checkpointHash)throw new Error('immutable_occurrence_cut_unavailable');
    if(item.tenantId!==cut.tenantId||item.registryId!==cut.registryId||item.ruleId!==cut.ruleId||item.episodeId!==cut.episodeId||item.streamGeneration!==cut.streamGeneration)
      throw new Error('immutable_occurrence_cut_unavailable');
  }
  if(opening.kind!=='opened'||opening.operationSequence!==1||opening.checkpoint.episodeState!=='active'||opening.checkpoint.condition.result!=='true'||
    closing.kind!=='closed'||closing.checkpoint.episodeState!=='closed'||!closing.close||
    opening.checkpoint.ruleRevisionId!==closing.checkpoint.ruleRevisionId||opening.checkpoint.ruleHash!==closing.checkpoint.ruleHash||
    ruleEpisodeHash(opening.checkpoint.geometry)!==ruleEpisodeHash(closing.checkpoint.geometry)||
    opening.checkpoint.payloadHash!==cut.openingCheckpointHash||closing.payloadHash!==cut.closingMilestoneHash||
    closing.checkpoint.payloadHash!==cut.checkpointHash||closing.checkpoint.checkpointId!==cut.checkpointId||closing.checkpoint.decisionThrough!==cut.decisionThrough||
    closing.checkpoint.decisionThrough<=opening.checkpoint.decisionThrough||Date.parse(closing.close.closedAt)<Date.parse(opening.checkpoint.occurredAt))
    throw new Error('immutable_occurrence_cut_unavailable');
  return cut;
}

const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/),positive=z.number().int().positive().safe();
export const RULE_IMMUTABLE_OCCURRENCE_READ='analytics.measurements.rule-immutable-occurrence.read.v1';
export const RuleImmutableOccurrenceReadV1Schema=z.object({tenantId:ref,registryId:ref,ruleId:ref,episodeId:ref,
  streamGeneration:positive,openingCheckpointHash:hash,expectedCut:RuleImmutableOccurrenceCutV1Schema.optional(),internalToken:z.string().optional()}).strict();
export type RuleImmutableOccurrenceReadV1=z.infer<typeof RuleImmutableOccurrenceReadV1Schema>;
/** This is historical evidence only. Current policy, SOURCE and deletion leases are separate owner checks. */
export const RuleImmutableOccurrenceEvidenceV1Schema=z.object({version:z.literal(1),cut:RuleImmutableOccurrenceCutV1Schema,
  opening:RuleMilestoneV1Schema,closing:RuleMilestoneV1Schema,openingPayload:RuleEpisodeOpenSchema,ruleSnapshot:z.unknown(),
  openingEffectsHash:hash,closingEffectsHash:hash,retainedDecisions:positive,qualifyingDecisions:positive,
  captures:z.array(z.object({reference:RuleEvidenceSourceV1Schema,receipt:CaptureClockReceiptSchema}).strict()).min(1).max(32),
  sourceEvidence:z.literal('verified_retained'),clockEvidence:z.literal('accepted_capture_receipts'),continuity:z.literal('closed_occurrence_only'),
  evidenceHash:hash,
}).strict().superRefine((value,ctx)=>{
  if(new TextEncoder().encode(JSON.stringify(value)).length>262144)ctx.addIssue({code:'custom',message:'immutable occurrence exceeds 256 KiB'});
});
export type RuleImmutableOccurrenceEvidenceV1=z.infer<typeof RuleImmutableOccurrenceEvidenceV1Schema>;
export const RuleImmutableOccurrenceReadResultV1Schema=z.object({data:RuleImmutableOccurrenceEvidenceV1Schema}).strict();
