import { RuleMilestoneV1Schema } from '@veyviz/contracts/dist/rule-milestone-v1';
import { CaseState, CoverageProofV1, PolicyFact, policyHash } from './response-policy.contract';
import { evaluateResponsePolicy } from './response-policy-evaluator';
import { T0, coverageProof, externalFact, fixture, milestone, milestoneFacts, policy } from './response-policy.test-fixtures';

function state(facts: PolicyFact[]): CaseState {
  return { id: 'case', tenantId: 'tenant', policyId: 'east-policy', revision: 1, locationKey: 'east', openedAt: T0, updatedAt: T0,
    status: 'active', version: 0, facts, registryIds: [...new Set(facts.map(fact => fact.registryId))], stages: {}, acknowledged: false, timerGeneration: 0 };
}

describe('I3 pure conditions and owner-proof fences', () => {
  it.each(['tenant', 'camera', 'predicate', 'checkpoint', 'generation', 'clock', 'gap', 'expired', 'future-coverage', 'wrong-run'] as const)
  ('cannot qualify duration from a mismatched %s proof', field => {
    const p = policy(), fact = milestoneFacts(milestone(2, T0 + 300_000), p)[0].fact;
    const proof = coverageProof(fact, T0 + 300_000);
    if (field === 'tenant') proof.tenantId = 'other';
    if (field === 'camera') proof.registryId = 'other';
    if (field === 'predicate') proof.predicateIndex = 1;
    if (field === 'checkpoint') proof.checkpointHash = 'd'.repeat(64);
    if (field === 'generation') proof.streamGeneration++;
    if (field === 'clock') proof.clockErrorMs = p.maxClockErrorMs + 1;
    if (field === 'gap') proof.maxGapMs = p.maxGapMs + 1;
    if (field === 'expired') proof.validUntil = T0 + 300_000;
    if (field === 'future-coverage') proof.confirmedThrough++;
    if (field === 'wrong-run') proof.runGeneration++;
    expect(evaluateResponsePolicy(p, state([fact]), T0 + 300_000, new Map([[fact.id, proof]])).decisions).toEqual([]);
  });

  it('does not extend evidence into silence, join separated runs, or invent clear from missing readings', () => {
    const p = policy(), fact = milestoneFacts(milestone(2, T0 + 299_000), p)[0].fact;
    const proof = coverageProof(fact, T0 + 299_000);
    expect(evaluateResponsePolicy(p, state([fact]), T0 + 300_000, new Map([[fact.id, proof]])).decisions).toEqual([]);
    const late = evaluateResponsePolicy(p, state([fact]), T0 + 600_000, new Map([[fact.id, proof]]));
    expect(late.decisions).toEqual([]); expect(late.state.status).toBe('active');
    const restarted: CoverageProofV1 = { ...proof, runGeneration: 2, positiveSince: T0 + 250_000, confirmedThrough: T0 + 300_000 };
    const newFact = { ...fact, occurredAt: T0 + 300_000, checkpoint: { ...fact.checkpoint!, runGeneration: 2 } };
    expect(evaluateResponsePolicy(p, state([newFact]), T0 + 300_000, new Map([[fact.id, restarted]])).decisions).toEqual([]);
  });

  it('does not classify the false queue branch of a true ANY sibling', async () => {
    const f = fixture(), p = policy();
    p.selectors[0].predicateIndex = 1;
    p.stages[0].condition = { kind: 'occurrence', selectorId: 'crowd' };
    const input = milestone();
    input.checkpoint.predicates.push({ ...input.checkpoint.predicates[0], index: 1, predicate: 'queue_depth', result: 'false', value: 0,
      run: { generation: 1, state: 'broken', basis: 'sampled_points' } });
    const { payloadHash: _checkpointHash, ...checkpointFields } = input.checkpoint;
    input.checkpoint.payloadHash = policyHash(checkpointFields);
    const { payloadHash: _milestoneHash, ...fields } = input; input.payloadHash = policyHash(fields);
    RuleMilestoneV1Schema.parse(input);
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    expect((await f.service.acceptMilestone(p.policyId, input, T0)).data.status).toBe('accepted');
    expect(f.store.values('case')).toEqual([]); expect(f.store.values('actionable')).toEqual([]);
  });

  it('allows a standalone person-down occurrence with its own policy', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'person-down', kind: 'external_alert', sourceId: 'person_down', domainClass: 'security', registryIds: ['camera-c'] }];
    p.stages = [{ id: 'emergency', severity: 'critical', requires: [], condition: { kind: 'occurrence', selectorId: 'person-down' }, routeRefs: ['controlled-sink'] }];
    const fact = externalFact({ sourceId: 'person_down', domainClass: 'security', registryId: 'camera-c', originalSeverity: 'critical' });
    f.external.set(fact.id, fact);
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    await f.service.consumeExternalFact('tenant', p.policyId, fact.id, T0);
    expect(f.store.values('actionable')).toHaveLength(1);
  });

  it.each(['same-camera', 'same-root', 'wrong-order', 'outside-window', 'cross-class-without-reason'])('denies corroboration from %s', variant => {
    const p = policy();
    p.selectors = [{ id: 'one', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] },
      { id: 'two', kind: 'external_alert', sourceId: 'person_down', domainClass: 'security', registryIds: ['camera-c', 'camera-b'] }];
    p.crossClassReasons = variant === 'cross-class-without-reason' ? [] : [{ classes: ['operational', 'security'], reason: 'approved_safety_relation' }];
    p.stages = [{ id: 'high', severity: 'high', requires: [], condition: { kind: 'corroboration', selectorIds: ['one', 'two'], ordered: true, independent: true, withinMs: 60_000 }, routeRefs: [] }];
    const one = externalFact(), two = externalFact({ id: 'two', sourceId: 'person_down', registryId: 'camera-c', domainClass: 'security', roots: ['independent'], occurredAt: T0 + 30_000 });
    if (variant === 'same-camera') two.registryId = one.registryId;
    if (variant === 'same-root') two.roots = one.roots;
    if (variant === 'wrong-order') one.occurredAt = T0 + 40_000;
    if (variant === 'outside-window') two.occurredAt = T0 + 90_000;
    expect(evaluateResponsePolicy(p, state([one, two]), T0 + 90_000).decisions).toEqual([]);
  });

  it('cannot count replayed opening source identity as four recurrences', () => {
    const p = policy(); p.selectors = [{ id: 'repeat', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0].condition = { kind: 'recurrences', selectorId: 'repeat', minimum: 4 };
    const facts = Array.from({ length: 4 }, (_, index) => externalFact({ id: `copy-${index}`, episodeId: `forged-episode-${index}`, openingSourceId: 'one-real-source' }));
    expect(evaluateResponsePolicy(p, state(facts), T0).decisions).toEqual([]);
  });

  it('stops new decisions/timers at policy expiry and keeps ack separate from resolve', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'source', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0] = { ...p.stages[0], condition: { kind: 'occurrence', selectorId: 'source' }, reminderMs: 1_000 };
    p.effectiveUntil = T0 + 10_000;
    f.external.set('external-1', externalFact());
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    await f.service.consumeExternalFact('tenant', p.policyId, 'external-1', T0);
    let current = f.store.values<CaseState>('case')[0];
    await f.service.humanAction('tenant', p.policyId, current.id, 'admin', 'acknowledge', current.version, 'ack', T0 + 1);
    current = f.store.values<CaseState>('case')[0];
    expect(current.status).toBe('active');
    const expired = evaluateResponsePolicy(p, current, T0 + 10_001);
    expect(expired.decisions).toEqual([]); expect(expired.state.dueAt).toBeUndefined();
    await f.service.humanAction('tenant', p.policyId, current.id, 'admin', 'resolve', current.version, 'resolve', T0 + 2);
    expect(f.store.values<CaseState>('case')[0].status).toBe('closed');
  });
});
