import type { Connection, ClientSession } from 'mongoose';
import { MeasurementWorkFenceSchema, measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { RuleEvidenceSourceV1Schema } from '@veyviz/contracts/dist/rule-milestone-v1';
import { MeasurementObservationV2Schema, type CanonicalCameraMeasurementFrameV2, type DrawingRuleRevisionV2,
  type MeasurementConfigProjectionV2, type MeasurementObservationV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { CONFIGURED_EVALUATION_CONTRACT } from './measurement-v2-configured-authority';
import { evaluateMeasurementRulePredicates, type MeasurementRuleEvidence } from './measurement-v2-evaluator';
import { buildRuleCheckpoint, checkpointMaterial, checkpointMilestone, milestoneOutboxRow, verifiedRuleCheckpoint, type RuleEvidenceSource } from './measurement-v2-rule-checkpoint';
import { buildRuleEffects, verifiedRuleEffects, type OriginalRuleIntent } from './measurement-v2-rule-effects';
import { recordRuleBoundary } from './measurement-v2-rule-boundaries';
import {fenceWritableRuleCheckpoint} from './measurement-rule-actionable-pins';

type Row = Record<string, any>;
export async function processConfiguredRules(input: { connection: Connection; session: ClientSession;
  projection: MeasurementConfigProjectionV2; frame: CanonicalCameraMeasurementFrameV2; currentStates: Row[];
  workRows: Row[]; freshBindings: ReadonlySet<string>; now: number;
  evaluate(rule: DrawingRuleRevisionV2, frame: CanonicalCameraMeasurementFrameV2, evidence: MeasurementRuleEvidence): Promise<OriginalRuleIntent[]>;
}) {
  const { connection, session, projection: p, frame, now } = input;
  const model = (name: string) => connection.model<Row>(name);
  const rules = p.rules.filter(rule => rule.evaluationPolicy && rule.active && rule.enabled && rule.reviewStatus === 'approved' &&
    rule.measurementBindingIds.some(id => input.freshBindings.has(id)));
  if (!rules.length) return {decisions:[],boundaryDecisions:[]};
  const heads = await model('MeasurementRuleCheckpoint').find({ tenantId: p.tenantId, registryId: p.registryId,
    ruleId: { $in: rules.map(rule => rule.ruleId) } }).session(session).lean();
  const decisions: Row[] = [], boundaryDecisions: Row[] = [], updates: any[] = [], milestones: Row[] = [];
  const fenced = new Set<string>(input.freshBindings);
  for (const rule of rules) {
    const writableHead=heads.find(row=>row.ruleId===rule.ruleId);
    if(writableHead)await fenceWritableRuleCheckpoint(connection,session,writableHead);
    const policy = rule.evaluationPolicy!;
    const joined: { observation: MeasurementObservationV2; source: RuleEvidenceSource }[] = [];
    for (const id of rule.measurementBindingIds) {
      const binding = p.bindings.find(row => row.measurementBindingId === id);
      const row = input.currentStates.find(row => row.measurementBindingId === id && row.geometryId === binding?.geometryId && row.measurementKind === binding?.measurementKind);
      const evidence = row?.evaluationEvidence, work = input.workRows.find(row => row.measurementBindingId === id);
      const source = RuleEvidenceSourceV1Schema.safeParse(evidence?.source), assigned = MeasurementWorkFenceSchema.safeParse(evidence?.workFence);
      const observation = MeasurementObservationV2Schema.safeParse(evidence?.observation);
      if (!binding?.enabled || !source.success || !assigned.success || !observation.success || !work ||
        evidence.configuredEvaluationContract !== CONFIGURED_EVALUATION_CONTRACT || evidence.calibrationVersion !== p.calibrationVersion ||
        source.data.measurementBindingId !== id || source.data.bindingRevisionId !== binding.bindingRevisionId || source.data.bindingHash !== binding.bindingHash ||
        source.data.geometryId !== binding.geometryId || source.data.geometryRevisionId !== p.geometryRevisionIdByMeasurementBindingId[id] ||
        source.data.publisherId !== row!.publisherId || source.data.sourceInstanceId !== row!.sourceInstanceId || source.data.sequence !== row!.sequence ||
        Date.parse(source.data.occurredAt) !== row!.occurredAt || source.data.assignmentId !== assigned.data.assignmentId || source.data.workGeneration !== assigned.data.workGeneration ||
        source.data.publisherId !== assigned.data.publisherId || source.data.sourceInstanceId !== assigned.data.sourceInstanceId ||
        assigned.data.tenantId !== p.tenantId || assigned.data.registryId !== p.registryId || !assigned.data.measurementBindingIds.includes(id) ||
        work.state !== 'active' || work.configuredEvaluationAuthorityRef !== source.data.configuredEvaluationAuthorityRef ||
        work.configuredEvaluationContract !== CONFIGURED_EVALUATION_CONTRACT ||
        measurementWorkCanonical(Object.fromEntries(Object.keys(assigned.data).map(key => [key, key === 'expiresAt' ? assigned.data.expiresAt : work[key]]))) !== measurementWorkCanonical(assigned.data) ||
        Date.parse(work.expiresAt) < Date.parse(assigned.data.expiresAt) || Date.parse(work.expiresAt) <= now || Date.parse(source.data.configuredEvaluationExpiresAt) <= now ||
        now - Date.parse(source.data.occurredAt) > Math.min(policy.maxAgeMs, binding.freshnessThresholdSeconds * 1000) ||
        Date.parse(source.data.occurredAt) < Date.parse(rule.updatedAt)) continue;
      const o = observation.data;
      if (o.measurementBindingId !== id || o.bindingRevisionId !== binding.bindingRevisionId || o.bindingHash !== binding.bindingHash ||
        o.geometryId !== binding.geometryId || o.measurementKind !== binding.measurementKind || o.objectClass !== binding.objectClass) continue;
      if (!fenced.has(id)) {
        const held = await model('MeasurementWorkFence').updateOne({ _id: work._id, kind: 'binding', tenantId: p.tenantId, registryId: p.registryId,
          measurementBindingId: id, workGeneration: assigned.data.workGeneration, state: 'active', expiresAt: work.expiresAt,
          configuredEvaluationAuthorityRef: source.data.configuredEvaluationAuthorityRef, configuredEvaluationContract: CONFIGURED_EVALUATION_CONTRACT,
          $expr: { $gt: [{ $toDate: '$expiresAt' }, '$$NOW'] } }, { $inc: { usageFence: 1 } }, { session });
        if (held.matchedCount !== 1) continue;
        fenced.add(id);
      }
      joined.push({ observation: o, source: source.data });
    }
    const newest = joined.length ? Math.max(...joined.map(row => Date.parse(row.source.occurredAt))) : undefined;
    const compatible = joined.filter(row => newest !== undefined && newest - Date.parse(row.source.occurredAt) <= policy.maxSkewMs);
    const result = evaluateMeasurementRulePredicates(rule, p.bindings, compatible.map(row => row.observation),{allowMissingAny:true});
    const originalIntents = await input.evaluate(rule, { ...frame, observations: compatible.map(row => row.observation) }, result);
    const scope = { tenantId: p.tenantId, registryId: p.registryId, ruleId: rule.ruleId };
    const episode = await model('RuleEpisode').findOne(scope).sort({ openedAt: -1, _id: -1 }).session(session).lean();
    const head = heads.find(row => row.ruleId === rule.ruleId);
    let previous = head ? verifiedRuleCheckpoint(head.checkpoint) : undefined;
    if(previous&&(previous.tenantId!==p.tenantId||previous.registryId!==p.registryId||previous.ruleId!==rule.ruleId||
      previous.streamGeneration!==head!.streamGeneration||previous.decisionThrough!==head!.decisionThrough))throw new Error('Checkpoint owner scope differs');
    // A schedule boundary can close an old episode and open its successor in one frame.
    const oldCloses = originalIntents.filter(row => row.command === 'alerts.rule-episode.close' &&
      (row.episodeId !== episode?.episodeId || Date.parse(row.payload.closedAt) !== Date.parse(frame.occurredAt)));
    if (oldCloses.length) {
      if (oldCloses.length !== 1 || !head || previous?.episodeId !== oldCloses[0].episodeId)
        throw new Error('Original closing checkpoint unavailable');
      const close = oldCloses[0].payload;
      previous = await recordRuleBoundary(connection, session, head, { occurredAt: close.closedAt,
        committedAt: new Date(now).toISOString(), reason: close.reason, active: true, boundary: 'schedule_end',
        close: { closedAt: close.closedAt, reason: close.reason }, originalIntents: oldCloses });
      const boundary=await model('MeasurementRuleDecision').findOne({tenantId:p.tenantId,registryId:p.registryId,decisionId:previous.checkpointId}).session(session).lean();
      if(!boundary?.originalEffects || boundary.payloadHash!==previous.payloadHash)throw new Error('Original boundary effect unavailable');
      const verifiedBoundary=verifiedRuleCheckpoint(boundary.checkpoint);
      if(verifiedBoundary.checkpointId!==boundary.decisionId || verifiedBoundary.payloadHash!==boundary.payloadHash)throw new Error('Original boundary checkpoint unavailable');
      verifiedRuleEffects(verifiedBoundary,boundary.originalEffects,boundary.qualifying);
      boundaryDecisions.push(boundary);
    }
    let checkpoint = buildRuleCheckpoint({ projection: p, rule, result, sources: compatible.map(row => row.source),
      occurredAt: frame.occurredAt, committedAt: new Date(now).toISOString(), maxGapMs: policy.maxAgeMs,
      previous, resetGeneration: !!head && !head.active, ...(episode ? { episodeId: episode.episodeId,
        episodeActive: episode.active, ...(episode.predecessorEpisodeId ? { predecessorEpisodeId: episode.predecessorEpisodeId } : {}) } : {}),
      qualifying: result.status === 'true' && episode?.active === true });
    if (checkpoint.episodeId && checkpointMaterial(previous, checkpoint) && (!oldCloses.length || episode?.active)) {
      const opened = checkpoint.episodeState === 'active' && previous?.episodeId !== checkpoint.episodeId;
      const closed = checkpoint.episodeState === 'closed' && previous?.episodeId === checkpoint.episodeId && previous.episodeState === 'active';
      const unknown = result.status === 'unavailable';
      const milestone = checkpointMilestone(checkpoint, opened ? 'opened' : closed ? 'closed' : unknown ? 'evidence_lost' : 'evidence',
        opened ? 'open' : closed ? 'close' : unknown ? 'run_break' : previous?.condition.result === 'unknown' ? 'coverage_restore' : 'predicate_transition',
        closed ? { closedAt: new Date(episode!.closedAt).toISOString(), reason: episode!.closeReason } : undefined);
      checkpoint = milestone.checkpoint; milestones.push(milestoneOutboxRow(milestone));
    }
    decisions.push({ ...scope, streamGeneration: checkpoint.streamGeneration, decisionSequence: checkpoint.decisionThrough,
      decisionId: checkpoint.checkpointId, payloadHash: checkpoint.payloadHash, sourceEventId: frame.eventId,
      ...(checkpoint.episodeId ? { episodeId: checkpoint.episodeId } : {}), occurredAt: Date.parse(frame.occurredAt),
      qualifying: result.status === 'true' && episode?.active === true, checkpoint,
      originalEffects: buildRuleEffects(checkpoint, originalIntents.filter(row => !oldCloses.includes(row)), result.status === 'true' && episode?.active === true),
      recordedAt: new Date(now) });
    updates.push({ updateOne: { filter: scope, update: { $set: { ...scope, ruleRevisionId: rule.ruleRevisionId, ruleHash: rule.ruleHash,
      streamGeneration: checkpoint.streamGeneration, decisionThrough: checkpoint.decisionThrough,
      milestoneThrough: checkpoint.milestoneThrough, checkpoint, active: true, updatedAt: new Date(now) } }, upsert: true } });
  }
  if (decisions.length) await model('MeasurementRuleDecision').create(decisions, { session, ordered: true });
  if (updates.length) {
    const written=await model('MeasurementRuleCheckpoint').bulkWrite(updates, { session, ordered: true });
    if(written.matchedCount+written.upsertedCount!==updates.length)throw new Error('Rule checkpoint write was not confirmed');
  }
  if (milestones.length) await model('AnalyticsBusinessOutbox').create(milestones, { session, ordered: true });
  return {decisions,boundaryDecisions};
}
