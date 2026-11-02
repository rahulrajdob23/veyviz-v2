import { RuleCheckpointV1Schema, RuleMilestoneV1Schema } from '@veyviz/contracts/dist/rule-milestone-v1';
import { projectionFixture } from './__fixtures__/measurement-config.fixture';
import { validateMeasurementProjection } from './measurement-config-projection.service';
import { evaluateMeasurementRulePredicates } from './measurement-v2-evaluator';
import { buildRuleCheckpoint, breakRuleCheckpoint, checkpointMaterial, checkpointMilestone, verifiedRuleCheckpoint,type RuleEvidenceSource } from './measurement-v2-rule-checkpoint';
import {buildRuleEffects,verifiedRuleEffects} from './measurement-v2-rule-effects';
import {episodeOutboxRow,measurementPayloadHash} from './measurement-v2-episode';
import {ruleEpisodeHash,ruleEpisodeEventId,RuleEpisodeOpenSchema} from '@veyviz/contracts/dist/rule-episode-v1';

const p = validateMeasurementProjection('tenant-a', projectionFixture());
const rule = { ...p.rules[0], measurementBindingIds: ['queue', 'crowd'], condition: { operator: 'any' as const,
  predicates: [...p.rules[0].condition.predicates, ...p.rules[1].condition.predicates] } };
const at = (seconds: number) => new Date(Date.UTC(2026, 10, 2, 10, 0, seconds)).toISOString();
const source = (id: string, seconds: number): RuleEvidenceSource => {
  const binding = p.bindings.find(row => row.measurementBindingId === id)!;
  return { measurementBindingId: id, bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash,
    geometryId: binding.geometryId, geometryRevisionId: p.geometryRevisionIdByMeasurementBindingId[id],
    eventId: `${id}-${seconds}`, payloadHash: 'a'.repeat(64), publisherId: `worker-${id}`, sourceInstanceId: `source-${id}`,
    sequence: seconds + 1, occurredAt: at(seconds), assignmentId: `assignment-${id}`, workGeneration: 1,
    configuredEvaluationAuthorityRef: `issued-test-${id}`, configuredEvaluationExpiresAt: at(600), workAuthorityEventId: `grant-${id}` };
};
const observation = (id: string, value: number) => {
  const binding = p.bindings.find(row => row.measurementBindingId === id)!;
  return { geometryId: binding.geometryId, measurementBindingId: id, bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash,
    objectClass: 'person' as const, ...(id === 'queue' ? { measurementKind: 'queue_depth' as const, queueDepth: value } : { measurementKind: 'occupancy' as const, occupancy: value }) };
};
function build(queue: number, seconds: number, previous?: ReturnType<typeof buildRuleCheckpoint>) {
  return buildRuleCheckpoint({ projection: p, rule, result: evaluateMeasurementRulePredicates(rule, p.bindings,
    [observation('queue', queue), observation('crowd', 18)]), sources: [source('queue', seconds), source('crowd', 0)],
    occurredAt: at(seconds), committedAt: at(seconds), maxGapMs: 10_000, previous, episodeId: 'episode-a', episodeActive: true, qualifying: true });
}

it('retains original transport bytes, normalized legacy receipt and detection identity independently for a committed decision',()=>{
  const checkpoint=checkpointMilestone(build(12,0),'opened','open').checkpoint;
  const payload={tenantId:checkpoint.tenantId,registryId:checkpoint.registryId,ruleId:checkpoint.ruleId,episodeId:checkpoint.episodeId!,
    ruleRevisionId:checkpoint.ruleRevisionId,ruleHash:checkpoint.ruleHash,cameraId:p.cameraId,siteId:p.siteId,
    calibrationVersion:checkpoint.geometry.calibrationVersion,geometryId:checkpoint.geometry.id,geometryRevisionId:checkpoint.geometry.revisionId,
    geometryHash:checkpoint.geometry.hash,alertTypeKey:rule.alertTypeKey!,openedAt:'2026-11-02T15:30:00+05:30',
    sourceEventId:'queue-0',measurementBindingIds:rule.measurementBindingIds,measuredEvidence:{queueDepth:12}};
  const row=episodeOutboxRow('open',payload,p.registryId,1),raw=JSON.stringify(row);
  const bundle=buildRuleEffects(checkpoint,[row],true),effect=bundle.effects[0];
  expect(effect.transportPayloadHash).toBe(measurementPayloadHash(payload));
  expect(effect.legacyPayloadHash).toBe(ruleEpisodeHash(RuleEpisodeOpenSchema.parse(payload)));
  expect(effect.legacyPayloadHash).not.toBe(effect.transportPayloadHash);
  expect(effect.detectionId).toBe(ruleEpisodeEventId(payload,'open'));
  expect(JSON.stringify(row)).toBe(raw);expect(verifiedRuleEffects(checkpoint,bundle,true)).toEqual(bundle);
  for(const bad of [{...row,payloadHash:'0'.repeat(64)},{...row,episodeId:'other-episode'},
    {...row,payload:{...payload,registryId:'other-camera'}},{...row,payload:{...payload,openedAt:at(1)}}])
    expect(()=>buildRuleEffects(checkpoint,[bad],true)).toThrow();
  expect(()=>verifiedRuleEffects(checkpoint,{...bundle,bundleHash:'0'.repeat(64)},true)).toThrow();
  expect(()=>buildRuleEffects(checkpoint,[],true)).toThrow();
  expect(buildRuleEffects(checkpoint,[],false)).toMatchObject({state:'no_effect',effects:[]});
  expect(()=>verifiedRuleEffects(checkpoint,undefined,false)).toThrow();
});

it('ANY branch alternation preserves false/unknown boundaries and cannot borrow the other branch run or count its reused support twice', () => {
  const first = build(0, 0), second = build(12, 1, first), third = build(0, 2, second);
  expect([first.condition.result, second.condition.result, third.condition.result]).toEqual(['true', 'true', 'true']);
  expect(third.predicates[0].run.generation).toBe(3); expect(third.predicates[0].result).toBe('false');
  expect(third.predicates[1].run.positiveSince).toBe(at(0)); expect(third.predicates[1].run.confirmedThrough).toBe(at(0));
  expect(third.predicates[1].evidence).toMatchObject({ sampleCount: 1 });
  expect(checkpointMaterial(first, second)).toBe(true); expect(checkpointMaterial(second, third)).toBe(true);
  const broken = breakRuleCheckpoint(third, at(3), at(3), 'assignment_changed', undefined, new Set(['queue']));
  expect(broken.predicates[0].result).toBe('unknown'); expect(broken.predicates[0].run).not.toHaveProperty('positiveSince');
  expect(broken.predicates[1]).toEqual(third.predicates[1]); expect(broken.counts.qualifyingDecisionThrough).toBe(3);
});

it('constant confirmations update an immutable decision cut without mutating the prior milestone; gap and source takeover reset sampled runs', () => {
  const opening = checkpointMilestone(build(12, 0), 'opened', 'open'), original = JSON.stringify(opening);
  const next = build(12, 1, opening.checkpoint);
  expect(checkpointMaterial(opening.checkpoint, next)).toBe(false);
  expect(next.counts.qualifyingDecisionThrough).toBe(2); expect(next.checkpointId).not.toBe(opening.checkpoint.checkpointId);
  expect(next.milestoneThrough).toBe(1); expect(JSON.stringify(opening)).toBe(original);
  const gap = build(12, 20, next);
  expect(gap.predicates[0].run).toMatchObject({ state: 'sampled_true', positiveSince: at(20) });
  expect(gap.predicates[0].run.generation).toBeGreaterThan(next.predicates[0].run.generation);
  const changed = { ...source('queue', 21), workGeneration: 2, publisherId: 'worker-new' };
  const takeover = buildRuleCheckpoint({ projection: p, rule, result: evaluateMeasurementRulePredicates(rule, p.bindings,
    [observation('queue', 12), observation('crowd', 18)]), sources: [changed, source('crowd', 0)], occurredAt: at(21), committedAt: at(21),
    maxGapMs: 10_000, previous: gap, episodeId: 'episode-a', episodeActive: true, qualifying: true });
  expect(takeover.predicates[0].run).toMatchObject({ positiveSince: at(21), reason: 'source_discontinuity' });
  expect(RuleCheckpointV1Schema.safeParse({ ...takeover, predicates: takeover.predicates.map(row => ({ ...row, run: { ...row.run, state: 'continuous' } })) }).success).toBe(false);
  expect(RuleMilestoneV1Schema.safeParse({ ...opening, registryId: 'foreign-camera' }).success).toBe(false);
  expect(()=>verifiedRuleCheckpoint({...opening.checkpoint,counts:{...opening.checkpoint.counts,qualifyingDecisionThrough:99}})).toThrow('digest differs');
});

it('reopening has an independent milestone sequence and one qualifying source decision rather than another recurrence for each sample', () => {
  const opening = checkpointMilestone(build(12, 0), 'opened', 'open');
  const closed = checkpointMilestone(breakRuleCheckpoint(opening.checkpoint, at(1), at(1), 'configuration_withdrawal',
    { closedAt: at(1), reason: 'configuration_changed' }), 'closed', 'configuration_withdrawal', { closedAt: at(1), reason: 'configuration_changed' });
  const next = buildRuleCheckpoint({ projection: p, rule, result: evaluateMeasurementRulePredicates(rule, p.bindings,
    [observation('queue', 12), observation('crowd', 18)]), sources: [source('queue', 2), source('crowd', 2)], occurredAt: at(2), committedAt: at(2),
    maxGapMs: 10_000, previous: closed.checkpoint, episodeId: 'episode-b', predecessorEpisodeId: 'episode-a', episodeActive: true, qualifying: true });
  const reopened = checkpointMilestone(next, 'opened', 'open');
  expect(reopened.operationSequence).toBe(1); expect(reopened.previousOperationSequence).toBe(0);
  expect(reopened.checkpoint.counts.qualifyingDecisionThrough).toBe(1); expect(reopened.milestoneId).not.toBe(opening.milestoneId);
});
