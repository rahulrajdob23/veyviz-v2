import type { Connection, ClientSession } from 'mongoose';
import { type RuleMilestoneV1 } from '@veyviz/contracts/dist/rule-milestone-v1';
import { breakRuleCheckpoint, checkpointMilestone, milestoneOutboxRow,verifiedRuleCheckpoint } from './measurement-v2-rule-checkpoint';
import { buildRuleEffects, type OriginalRuleIntent } from './measurement-v2-rule-effects';
import {fenceWritableRuleCheckpoint} from './measurement-rule-actionable-pins';

export async function recordRuleBoundary(connection: Connection, session: ClientSession, head: Record<string, any>,
  input: { occurredAt: string; committedAt: string; reason: string; active: boolean;
    boundary: RuleMilestoneV1['boundary']; close?: RuleMilestoneV1['close'];affectedBindingIds?:ReadonlySet<string>;
    originalIntents?: OriginalRuleIntent[] }) {
  await fenceWritableRuleCheckpoint(connection,session,head);
  const previous = verifiedRuleCheckpoint(head.checkpoint);
  if (previous.tenantId !== head.tenantId || previous.registryId !== head.registryId || previous.ruleId !== head.ruleId ||
    previous.streamGeneration !== head.streamGeneration || previous.decisionThrough !== head.decisionThrough)
    throw new Error('Rule checkpoint owner scope is inconsistent');
  let checkpoint = breakRuleCheckpoint(previous, input.occurredAt, input.committedAt, input.reason, input.close,input.affectedBindingIds);
  if (checkpoint.episodeId) {
    const milestone = checkpointMilestone(checkpoint, input.close ? 'closed' : checkpoint.condition.result==='true'?'evidence':'evidence_lost', input.boundary, input.close);
    checkpoint = milestone.checkpoint;
    await connection.model('AnalyticsBusinessOutbox').create([milestoneOutboxRow(milestone)], { session });
  }
  await connection.model('MeasurementRuleDecision').create([{ tenantId: head.tenantId, registryId: head.registryId, ruleId: head.ruleId,
    streamGeneration: checkpoint.streamGeneration, decisionSequence: checkpoint.decisionThrough,
    decisionId: checkpoint.checkpointId, payloadHash: checkpoint.payloadHash,
    ...(input.originalIntents?.[0]?.payload.sourceEventId?{sourceEventId:input.originalIntents[0].payload.sourceEventId}:{}),
    ...(checkpoint.episodeId ? { episodeId: checkpoint.episodeId } : {}), occurredAt: Date.parse(input.occurredAt),
    qualifying: false, checkpoint,
    ...(!input.close || input.originalIntents ? { originalEffects: buildRuleEffects(checkpoint, input.originalIntents ?? [], false) } : {}),
    recordedAt: new Date(input.committedAt) }], { session });
  const held = await connection.model('MeasurementRuleCheckpoint').updateOne({ _id: head._id, tenantId: head.tenantId,
    registryId: head.registryId, ruleId: head.ruleId, streamGeneration: previous.streamGeneration, decisionThrough: previous.decisionThrough },
  { $set: { decisionThrough: checkpoint.decisionThrough, milestoneThrough: checkpoint.milestoneThrough,
    checkpoint, active: input.active, updatedAt: new Date(input.committedAt) } }, { session });
  if (held.matchedCount !== 1) throw new Error('Rule checkpoint changed during lifecycle commit');
  return checkpoint;
}
