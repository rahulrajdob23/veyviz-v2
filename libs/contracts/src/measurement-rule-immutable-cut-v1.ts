import {z} from 'zod';
import {RuleActionableHeadV1Schema} from './measurement-rule-actionable-pin-v1';
import {RuleMilestoneV1Schema} from './rule-milestone-v1';
import {ruleEpisodeHash} from './rule-episode-v1';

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
