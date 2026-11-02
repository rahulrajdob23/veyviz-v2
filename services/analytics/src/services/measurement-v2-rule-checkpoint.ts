import { RULE_CHECKPOINT_V1, RULE_EVIDENCE_GATE, RULE_MILESTONE_V1, RULE_MILESTONE_COMMAND,
  RuleCheckpointV1Schema, RuleMilestoneV1Schema, type RuleCheckpointV1, type RuleMilestoneV1 } from '@veyviz/contracts/dist/rule-milestone-v1';
import type { DrawingRuleRevisionV2, MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import type { MeasurementRuleEvidence } from './measurement-v2-evaluator';
import { measurementPayloadHash } from './measurement-v2-episode';

export type RuleEvidenceSource = RuleCheckpointV1['sources'][number];
type PredicateCheckpoint = RuleCheckpointV1['predicates'][number];
export const CONFIGURED_EVALUATION_PROTOCOL = 'rule_milestone_v1';
const withoutHash = <T extends { payloadHash: string }>(value: T) => { const { payloadHash: _hash, ...fields } = value; return fields; };
export function verifiedRuleCheckpoint(value:unknown):RuleCheckpointV1{
  const checkpoint=RuleCheckpointV1Schema.parse(value);
  if(measurementPayloadHash(withoutHash(checkpoint))!==checkpoint.payloadHash)throw new Error('Committed checkpoint digest differs');
  return checkpoint;
}

export function buildRuleCheckpoint(input: {
  projection: MeasurementConfigProjectionV2; rule: DrawingRuleRevisionV2; result: MeasurementRuleEvidence;
  sources: RuleEvidenceSource[]; occurredAt: string; committedAt: string; maxGapMs: number;
  previous?: RuleCheckpointV1; episodeId?: string; predecessorEpisodeId?: string;
  episodeActive?: boolean; qualifying: boolean; resetGeneration?: boolean;
}): RuleCheckpointV1 {
  const { projection: p, rule, result, sources, previous } = input;
  const geometry = p.geometries.find(row => row.geometryRevisionId === p.geometryRevisionIdByRuleId[rule.ruleId]);
  if (!geometry) throw new Error('Rule checkpoint has no committed geometry');
  const compatible = !input.resetGeneration && previous?.ruleRevisionId === rule.ruleRevisionId && previous.ruleHash === rule.ruleHash &&
    previous.geometry.revisionId === geometry.geometryRevisionId && previous.geometry.calibrationVersion === p.calibrationVersion;
  const prior = compatible ? previous : undefined;
  const generation = prior?.streamGeneration ?? (previous?.streamGeneration ?? 0) + 1;
  const decisionThrough = (prior?.decisionThrough ?? 0) + 1;
  const identity = [p.tenantId, p.registryId, rule.ruleId, generation, decisionThrough];
  const checkpointId = `rule-checkpoint:${measurementPayloadHash(identity)}`;
  const predicates = result.predicates.map((predicate): PredicateCheckpoint => {
    const old = prior?.predicates.find(row => row.index === predicate.index);
    const support = sources.filter(row => predicate.bindingIds.includes(row.measurementBindingId))
      .sort((a, b) => Date.parse(a.occurredAt)-Date.parse(b.occurredAt) || a.measurementBindingId.localeCompare(b.measurementBindingId));
    const digest = measurementPayloadHash(support);
    const oldSupport = prior?.sources.filter(row => old?.bindingIds.includes(row.measurementBindingId)) ?? [];
    const writer = (rows: RuleEvidenceSource[]) => [...rows].sort((a,b)=>a.measurementBindingId.localeCompare(b.measurementBindingId)).map(row => [row.measurementBindingId, row.publisherId, row.sourceInstanceId,
      row.assignmentId ?? null, row.workGeneration ?? null, row.configuredEvaluationAuthorityRef, row.bindingRevisionId, row.bindingHash, row.geometryRevisionId]);
    const changedWriter = !!old && measurementPayloadHash(writer(oldSupport)) !== measurementPayloadHash(writer(support));
    const at = support[0]?.occurredAt;
    const gap = at && old?.run.confirmedThrough ? Date.parse(at) - Date.parse(old.run.confirmedThrough) : undefined;
    const broken = !old || old.result !== predicate.result || changedWriter || (gap !== undefined && (gap < 0 || gap > input.maxGapMs));
    const runGeneration = old ? old.run.generation + Number(broken) : 1;
    const base = { index: predicate.index, predicate: predicate.predicate, result: predicate.result, bindingIds: predicate.bindingIds,
      ...(predicate.value !== undefined ? { value: predicate.value } : {}) };
    if (predicate.result === 'unknown' || !at || !support.length) return { ...base,
      evidence: { state: 'unavailable', reason: predicate.reason ?? 'input_unavailable' },
      run: { generation: runGeneration, state: 'unknown', basis: 'sampled_points', reason: predicate.reason ?? 'input_unavailable' } };
    const retained = !broken && old?.evidence.state === 'retained' ? old.evidence : undefined;
    const newSample = !retained || retained.sourceSetDigest !== digest;
    const evidence: Extract<PredicateCheckpoint['evidence'], { state: 'retained' }> = {
      state: 'retained', sourceRangeRef: checkpointId, sourceSetDigest: digest,
      firstSourceEventId: retained?.firstSourceEventId ?? support[0].eventId, lastSourceEventId: support[0].eventId,
      firstObservedAt: retained?.firstObservedAt ?? at, lastObservedAt: at, sampleCount: (retained?.sampleCount ?? 0) + Number(newSample),
      ...(predicate.value !== undefined ? { minimum: Math.min(retained?.minimum ?? predicate.value, predicate.value), maximum: Math.max(retained?.maximum ?? predicate.value, predicate.value) } : {}),
    };
    return { ...base, evidence, run: { generation: runGeneration,
      state: predicate.result === 'true' ? 'sampled_true' : 'broken', basis: 'sampled_points',
      ...(predicate.result === 'true' ? { positiveSince: !broken && old?.run.positiveSince ? old.run.positiveSince : at, confirmedThrough: at } : {}),
      ...(!broken && gap !== undefined && gap >= 0 ? { maxObservedGapMs: Math.max(old?.run.maxObservedGapMs ?? 0, gap) } : {}),
      ...(changedWriter ? { reason: 'source_discontinuity' } : gap !== undefined && (gap < 0 || gap > input.maxGapMs) ? { reason: 'sample_gap_or_reordered' } : {}),
    } };
  });
  const sameEpisode = input.episodeId !== undefined && prior?.episodeId === input.episodeId;
  const qualifyingDecisionThrough = (sameEpisode ? prior!.counts.qualifyingDecisionThrough : 0) + Number(input.qualifying);
  const fields = {
    contractVersion: RULE_CHECKPOINT_V1, checkpointId, tenantId: p.tenantId, siteId: p.siteId, registryId: p.registryId,
    ruleId: rule.ruleId, ruleRevisionId: rule.ruleRevisionId, ruleHash: rule.ruleHash,
    ...(input.episodeId ? { episodeId: input.episodeId } : {}), ...(input.predecessorEpisodeId ? { predecessorEpisodeId: input.predecessorEpisodeId } : {}),
    streamGeneration: generation, decisionThrough, milestoneThrough: sameEpisode ? prior!.milestoneThrough : 0,
    episodeState: !input.episodeId ? 'none' as const : input.episodeActive ? 'active' as const : 'closed' as const,
    occurredAt: input.occurredAt, committedAt: input.committedAt,
    geometry: { id: geometry.geometryId, revisionId: geometry.geometryRevisionId, hash: geometry.geometryHash, calibrationVersion: p.calibrationVersion, projectionSeq: p.projectionSeq },
    condition: { operator: rule.condition.operator, result: result.status === 'unavailable' ? 'unknown' as const : result.status },
    predicates, sources, counts: { qualifyingDecisionThrough, countCutId: `rule-count-cut:${measurementPayloadHash(identity)}`,
      countCutDigest: measurementPayloadHash([sameEpisode ? prior!.counts.countCutDigest : null, checkpointId, result.status, sources]) },
    externalCoverageGate: RULE_EVIDENCE_GATE,
  };
  return RuleCheckpointV1Schema.parse({ ...fields, payloadHash: measurementPayloadHash(fields) });
}

export function checkpointMaterial(previous: RuleCheckpointV1 | undefined, checkpoint: RuleCheckpointV1): boolean {
  const material = (value: RuleCheckpointV1) => [value.streamGeneration, value.episodeId ?? null, value.episodeState, value.condition,
    value.predicates.map(row => [row.index, row.result, row.value ?? null, row.run.generation, row.run.state, row.evidence.state])];
  return !previous || measurementPayloadHash(material(previous)) !== measurementPayloadHash(material(checkpoint));
}

export function checkpointMilestone(checkpoint: RuleCheckpointV1, kind: RuleMilestoneV1['kind'], boundary: RuleMilestoneV1['boundary'], close?: RuleMilestoneV1['close']): RuleMilestoneV1 {
  if (!checkpoint.episodeId) throw new Error('Milestone has no scoped source episode');
  const fields = { ...withoutHash(checkpoint), milestoneThrough: checkpoint.milestoneThrough + 1 };
  const state = RuleCheckpointV1Schema.parse({ ...fields, payloadHash: measurementPayloadHash(fields) });
  const payload = { contractVersion: RULE_MILESTONE_V1, milestoneId: `rule-milestone:${measurementPayloadHash([state.tenantId, state.registryId,
    state.ruleId, state.episodeId, state.streamGeneration, state.milestoneThrough])}`, tenantId: state.tenantId, registryId: state.registryId,
    ruleId: state.ruleId, episodeId: state.episodeId, streamGeneration: state.streamGeneration,
    operationSequence: state.milestoneThrough, previousOperationSequence: checkpoint.milestoneThrough, kind, boundary, checkpoint: state,
    ...(close ? { close } : {}) };
  return RuleMilestoneV1Schema.parse({ ...payload, payloadHash: measurementPayloadHash(payload) });
}

export function milestoneOutboxRow(milestone: RuleMilestoneV1) {
  return { tenantId: milestone.tenantId, registryId: milestone.registryId, ruleId: milestone.ruleId, episodeId: milestone.episodeId,
    protocol: CONFIGURED_EVALUATION_PROTOCOL, idempotencyKey: milestone.milestoneId, command: RULE_MILESTONE_COMMAND,
    payload: milestone, payloadHash: measurementPayloadHash(milestone), operationSequence: milestone.operationSequence,
    priority: milestone.kind === 'opened' || milestone.kind === 'closed' || milestone.kind === 'evidence_lost' ? 0 : 1,
    status: 'pending', nextAttemptAt: 0 };
}

/** A lifecycle/expiry boundary withdraws support; it is not a fabricated false reading. */
export function breakRuleCheckpoint(previous: RuleCheckpointV1, occurredAt: string, committedAt: string, reason: string,
  close?: RuleMilestoneV1['close'], affectedBindingIds?:ReadonlySet<string>): RuleCheckpointV1 {
  const decisionThrough = previous.decisionThrough + 1;
  const identity = [previous.tenantId, previous.registryId, previous.ruleId, previous.streamGeneration, decisionThrough];
  const predicates:RuleCheckpointV1['predicates']=previous.predicates.map(row=>affectedBindingIds&&!row.bindingIds.some(id=>affectedBindingIds.has(id))?row:({
    index:row.index,predicate:row.predicate,result:'unknown' as const,bindingIds:row.bindingIds,evidence:{state:'unavailable' as const,reason},
    run:{generation:row.run.generation+Number(row.run.state!=='unknown'||row.run.reason!==reason),state:'unknown' as const,basis:'sampled_points' as const,reason}}));
  const supportedAny=!close&&previous.condition.operator==='any'&&predicates.some(row=>row.result==='true')&&
    !predicates.some(row=>row.evidence.state==='unavailable'&&row.evidence.reason==='unsupported_evidence');
  const fields = { ...withoutHash(previous), checkpointId: `rule-checkpoint:${measurementPayloadHash(identity)}`,
    decisionThrough, occurredAt, committedAt, episodeState: close ? 'closed' as const : previous.episodeState,
    condition: { ...previous.condition, result: supportedAny?'true' as const:'unknown' as const },predicates,
    counts: { ...previous.counts, countCutId: `rule-count-cut:${measurementPayloadHash(identity)}`,
      countCutDigest: measurementPayloadHash([previous.counts.countCutDigest, identity, reason]) },
  };
  return RuleCheckpointV1Schema.parse({ ...fields, payloadHash: measurementPayloadHash(fields) });
}
