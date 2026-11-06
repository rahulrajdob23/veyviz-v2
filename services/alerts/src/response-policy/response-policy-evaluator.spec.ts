import { RuleMilestoneV1Schema } from '@veyviz/contracts/dist/rule-milestone-v1';
import { CaseState, CoverageProofV1, PolicyFact, policyHash, ResponsePolicyV1Schema } from './response-policy.contract';
import { evaluateResponsePolicy } from './response-policy-evaluator';
import { T0, coverageProof, externalFact, fixture, milestone, milestoneFacts, policy } from './response-policy.test-fixtures';

function state(facts: PolicyFact[]): CaseState {
  return { id: 'case', tenantId: 'tenant', policyId: 'east-policy', revision: 1, locationKey: 'east', openedAt: T0, updatedAt: T0,
    status: 'active', version: 0, facts, registryIds: [...new Set(facts.map(fact => fact.registryId))], stages: {}, acknowledged: false, timerGeneration: 0 };
}

describe('I3 pure conditions and owner-proof fences', () => {

  function delayedEvents() {
    const p = policy(); p.freshnessMs = p.allowedLatenessMs = p.windowMs;
    p.selectors = ['entry', 'loss'].map(id => ({ id, kind: 'external_alert' as const, sourceId: id,
      domainClass: 'operational' as const, registryIds: ['camera-b'] }));
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'event_delay',
      firstSelectorId: 'entry', secondSelectorId: 'loss', minDelayMs: 120000, maxDelayMs: 240000 } };
    const fact = (id: string, at: number, patch: Partial<PolicyFact> = {}) => externalFact({
      id, sourceId: id, episodeId: `episode-${id}`, roots: [`root-${id}`], firstSeenAt: at, occurredAt: at, ...patch });
    return { p, fact };
  }
  it.each([[119999, false], [120000, true], [180000, true], [240000, true], [240001, false]] as const)(
    'checks the two-event original-opening delay at %i ms', (delay, qualifies) => {
      const { p, fact } = delayedEvents(); const input = state([fact('entry', T0), fact('loss', T0 + delay)]);
      const result = evaluateResponsePolicy(p, input, T0 + delay);
      expect(result.decisions).toHaveLength(qualifies ? 1 : 0);
      if (qualifies) {
        expect(result.decisions[0].factIds).toEqual(['entry', 'loss']);
        expect(evaluateResponsePolicy(p, result.state, T0 + delay).decisions).toEqual([]);
      } else expect(result.reasons[0].state).toBe('not_matched');
    });
  it.each([120000, 240000])('holds uncertain openings straddling the %i boundary', delay => {
    const { p, fact } = delayedEvents();
    const result = evaluateResponsePolicy(p, state([fact('entry', T0, { clockErrorMs: 1 }), fact('loss', T0 + delay)]), T0 + delay);
    expect(result.decisions).toEqual([]); expect(result.reasons[0]).toMatchObject({ state: 'unknown', code: 'event_delay_unproven' });
  });
  it('does not move an early opening into the delay window with a later update or foreign evidence', () => {
    const { p, fact } = delayedEvents(), entry = fact('entry', T0), loss = fact('loss', T0 + 30000, { occurredAt: T0 + 180000 });
    expect(evaluateResponsePolicy(p, state([entry, loss]), T0 + 180000).decisions).toEqual([]);
    const valid = fact('loss', T0 + 180000);
    for (const changed of [{ ...valid, tenantId: 'other' }, { ...valid, registryId: 'other' },
      { ...valid, simulation: true }, { ...valid, clockVerified: false }, { ...valid, episodeId: entry.episodeId, sourceId: entry.sourceId }])
      expect(evaluateResponsePolicy(p, state([entry, changed]), T0 + 180000).decisions).toEqual([]);
  });
  it('persists the exact delay expression through the existing save/read owner API', async () => {
    const { p } = delayedEvents(), f = fixture(); p.state = 'draft';
    await f.service.savePolicy(p, 0, 'admin', 'delay-draft');
    expect(await f.service.readPolicy(p.tenantId, p.policyId, 'admin')).toEqual(p);
    expect(f.store.values('actionable')).toHaveLength(0);
    await expect(f.service.savePolicy(p, 0, 'admin', 'delay-draft')).resolves.toMatchObject({ revision: 1 });
  });
  it('validates delay selectors and bounds without changing existing serialized policies', () => {
    const { p } = delayedEvents(), legacy = policy();
    expect(ResponsePolicyV1Schema.parse(legacy)).toEqual(legacy);
    expect(ResponsePolicyV1Schema.parse(p)).toEqual(p);
    for (const change of [{ minDelayMs: -1 }, { minDelayMs: 240001 }, { maxDelayMs: p.windowMs + 1 },
      { firstSelectorId: 'missing' }, { secondSelectorId: 'entry' }, { minDelayMs: 0.5 }, { extra: true }]) {
      const altered = structuredClone(p);
      if (altered.stages[0].condition.kind !== 'expression') throw new Error('fixture');
      Object.assign(altered.stages[0].condition.root, change);
      expect(ResponsePolicyV1Schema.safeParse(altered).success).toBe(false);
    }
  });

  it('evaluates nested all/any and ordered sequence using distinct scoped evidence', () => {
    const p = policy();
    p.selectors = ['a', 'b', 'c', 'd'].map(id => ({ id, kind: 'external_alert' as const, sourceId: id,
      domainClass: 'operational' as const, registryIds: ['camera-b'] }));
    const leaf = (selectorId: string) => ({ kind: 'occurrence' as const, selectorId });
    const evidence = (id: string, at: number, patch: Partial<PolicyFact> = {}) => externalFact({
      id, sourceId: id, episodeId: `episode-${id}`, roots: [`root-${id}`], occurredAt: at, firstSeenAt: at, ...patch,
    });
    const a = evidence('a', T0), c = evidence('c', T0 + 10_000);
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'all', children: [
      { kind: 'any', children: [leaf('a'), leaf('b')] }, { kind: 'any', children: [leaf('c'), leaf('d')] },
    ] } };
    expect(evaluateResponsePolicy(p, state([a, c]), T0 + 10_000).decisions[0].factIds).toEqual(['a', 'c']);
    for (const altered of [
      [a], [a, { ...c, tenantId: 'other' }], [a, { ...c, registryId: 'other' }],
      [a, { ...c, status: 'unknown' as const }],
      [a, { ...c, occurredAt: T0 - 200_000, firstSeenAt: T0 - 200_000 }],
      [a, { ...c, domainClass: 'security' as const }],
    ]) expect(evaluateResponsePolicy(p, state(altered), T0 + 10_000).decisions).toEqual([]);
    expect(evaluateResponsePolicy(p, state([a, { ...c, roots: a.roots }]), T0 + 10_000).decisions).toHaveLength(1);
    p.selectors[2].domainClass = 'security';
    const security = { ...c, domainClass: 'security' as const };
    expect(evaluateResponsePolicy(p, state([a, security]), T0 + 10_000).decisions).toEqual([]);
    p.crossClassReasons = [{ classes: ['operational', 'security'], reason: 'approved' }];
    expect(evaluateResponsePolicy(p, state([a, security]), T0 + 10_000).decisions).toHaveLength(1);
    p.selectors[2].domainClass = 'operational';
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'all', children: [leaf('a'), leaf('a')] } };
    expect(evaluateResponsePolicy(p, state([a, { ...a, id: 'a-update', occurredAt: T0 + 10_000 }]), T0 + 10_000).decisions).toEqual([]);
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'sequence', withinMs: 30_000,
      children: [leaf('a'), { kind: 'any', children: [leaf('b'), leaf('c')] }] } };
    expect(evaluateResponsePolicy(p, state([a, c]), T0 + 10_000).decisions[0].factIds).toEqual(['a', 'c']);
    const older = { ...a, id: 'a-old' }, newer = { ...a, id: 'a-new', episodeId: 'episode-a-new',
      occurredAt: T0 + 20_000, firstSeenAt: T0 + 20_000 };
    expect(evaluateResponsePolicy(p, state([older, newer, c]), T0 + 20_000).decisions[0].factIds).toEqual(['a-old', 'c']);
    expect(evaluateResponsePolicy(p, state([evidence('a', T0 + 10_000), evidence('c', T0)]), T0 + 10_000).decisions).toEqual([]);
    expect(evaluateResponsePolicy(p, state([a, evidence('c', T0 + 31_000)]), T0 + 31_000).decisions).toEqual([]);
    const equal = evaluateResponsePolicy(p, state([a, evidence('c', T0)]), T0);
    expect(equal.decisions).toEqual([]);
    expect(equal.reasons[0]).toMatchObject({ state: 'unknown', code: 'sequence_order_unproven' });
  });

  it('orders sequence by stable occurrence openings and rejects ambiguous clocks', () => {
    const p = policy();
    p.selectors = ['a', 'b'].map(id => ({ id, kind: 'external_alert' as const, sourceId: id,
      domainClass: 'operational' as const, registryIds: ['camera-b'] }));
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'sequence', withinMs: 60_000,
      children: [{ kind: 'occurrence', selectorId: 'a' }, { kind: 'occurrence', selectorId: 'b' }] } };
    const a = externalFact({ id: 'a', sourceId: 'a', episodeId: 'a-episode', roots: ['shared'],
      firstSeenAt: T0 + 20_000, occurredAt: T0 + 30_000 });
    const b = externalFact({ id: 'b', sourceId: 'b', episodeId: 'b-episode', roots: ['shared'],
      firstSeenAt: T0 + 5_000, occurredAt: T0 + 40_000 });
    expect(evaluateResponsePolicy(p, state([a, b]), T0 + 40_000).decisions).toEqual([]);
    const uncertainA = { ...a, firstSeenAt: T0, occurredAt: T0, clockErrorMs: 1000 };
    const uncertainB = { ...b, firstSeenAt: T0 + 1000, occurredAt: T0 + 1000, clockErrorMs: 1000 };
    const uncertain = evaluateResponsePolicy(p, state([uncertainA, uncertainB]), T0 + 1000);
    expect(uncertain.decisions).toEqual([]);
    expect(uncertain.reasons[0]).toMatchObject({ state: 'unknown', code: 'sequence_order_unproven' });
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'sequence', withinMs: 60_000,
      children: [{ kind: 'occurrence', selectorId: 'a' }, { kind: 'occurrence', selectorId: 'a' }] } };
    const closed = externalFact({ id: 'a-first', sourceId: 'a', episodeId: 'episode-first', roots: ['shared'],
      status: 'closed', closedAt: T0 + 5000, firstSeenAt: T0, occurredAt: T0 + 5000 });
    const reopened = externalFact({ id: 'a-second', sourceId: 'a', episodeId: 'episode-second', roots: ['shared'],
      predecessorEpisodeId: 'episode-first', predecessorClosedAt: T0 + 5000, firstSeenAt: T0 + 10_000, occurredAt: T0 + 10_000 });
    expect(evaluateResponsePolicy(p, state([closed, reopened]), T0 + 10_000).decisions[0].factIds).toEqual(['a-first', 'a-second']);
  });

  it('reports unknown missing, stale or unknown occurrence evidence but allows a valid any branch', () => {
    const p = policy();
    p.selectors = ['a', 'b'].map(id => ({ id, kind: 'external_alert' as const, sourceId: id,
      domainClass: 'operational' as const, registryIds: ['camera-b'] }));
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'all', children: [
      { kind: 'occurrence', selectorId: 'a' }, { kind: 'occurrence', selectorId: 'b' },
    ] } };
    const a = externalFact({ id: 'a', sourceId: 'a', episodeId: 'episode-a', roots: ['a'] });
    const b = externalFact({ id: 'b', sourceId: 'b', episodeId: 'episode-b', roots: ['b'] });
    for (const facts of [[a], [a, { ...b, status: 'unknown' as const }],
      [a, { ...b, occurredAt: T0 - 200_000, firstSeenAt: T0 - 200_000 }]]) {
      const result = evaluateResponsePolicy(p, state(facts), T0);
      expect(result.decisions).toEqual([]);
      expect(result.reasons[0]).toMatchObject({ state: 'unknown', code: 'source_unknown' });
    }
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'all', children: [
      { kind: 'occurrence', selectorId: 'a' }, { kind: 'recurrences', selectorId: 'b', minimum: 2 },
    ] } };
    expect(evaluateResponsePolicy(p, state([a, b]), T0).reasons[0]).toMatchObject({ state: 'unknown', code: 'source_unknown' });
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'any', children: [
      { kind: 'occurrence', selectorId: 'b' }, { kind: 'occurrence', selectorId: 'a' },
    ] } };
    const valid = evaluateResponsePolicy(p, state([a]), T0);
    expect(valid.decisions).toHaveLength(1);
    expect(valid.reasons[0]).toMatchObject({ state: 'qualified' });
  });

  it('schedules an opening-bound duration evidence attempt without treating unknown coverage as a match',()=>{
    const p=policy();p.stages[0].condition={kind:'duration',selectorId:'crowd',minimumMs:2000};p.freshnessMs=p.allowedLatenessMs=120000;
    const fact={...milestoneFacts(milestone(1,T0),p)[0].fact,firstSeenAt:T0,occurredAt:T0,clockErrorMs:10,qualifiedAtOpen:true,predicateTrue:true,status:'active' as const};
    const initial=evaluateResponsePolicy(p,state([fact]),T0);expect(initial.state.dueAt).toBe(T0+2010);expect(initial.decisions).toEqual([]);
    const unknown=evaluateResponsePolicy(p,state([fact]),T0+2010);expect(unknown.decisions).toEqual([]);expect(unknown.state.dueAt).toBeGreaterThan(T0+2011);
    expect(evaluateResponsePolicy(p,state([{...fact,registryId:'other'}]),T0).state.dueAt).not.toBe(T0+2010);
    expect(evaluateResponsePolicy(p,state([{...fact,qualifiedAtOpen:false}]),T0).state.dueAt).not.toBe(T0+2010);
    for(const patch of [{clockVerified:false},{status:'unknown' as const},{simulation:true}])
      expect(evaluateResponsePolicy(p,state([{...fact,...patch}]),T0).state.dueAt).not.toBe(T0+2010);
  });
  it('schedules the same bounded evidence attempt for a nested duration node',()=>{
    const p=policy();p.freshnessMs=p.allowedLatenessMs=120000;p.stages[0].condition={kind:'expression',version:1,root:{kind:'duration',selectorId:'crowd',minimumMs:2000}};
    const fact={...milestoneFacts(milestone(1,T0),p)[0].fact,firstSeenAt:T0,occurredAt:T0,clockErrorMs:10,qualifiedAtOpen:true,predicateTrue:true,status:'active' as const};
    const result=evaluateResponsePolicy(p,state([fact]),T0);expect(result.state.dueAt).toBe(T0+2010);expect(result.decisions).toEqual([]);
  });

  it('requires the same certified coverage for duration inside an expression', async () => {
    const p = policy(), fact = milestoneFacts(milestone(2, T0 + 300_000), p)[0].fact;
    p.selectors.push({ id: 'external', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] });
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'all', children: [
      { kind: 'duration', selectorId: 'crowd', minimumMs: 300_000 }, { kind: 'occurrence', selectorId: 'external' },
    ] } };
    const other = externalFact({ id: 'external', occurredAt: T0 + 300_000, firstSeenAt: T0 + 300_000, roots: ['separate'] });
    const proof = coverageProof(fact, T0 + 300_000);
    expect(evaluateResponsePolicy(p, state([fact, other]), T0 + 300_000).decisions).toEqual([]);
    expect(evaluateResponsePolicy(p, state([fact, other]), T0 + 300_000, new Map([[fact.id, proof]])).decisions).toHaveLength(1);
    expect(evaluateResponsePolicy(p, state([fact, other]), T0 + 300_000, new Map([[fact.id, { ...proof, registryId: 'other' }]])).decisions).toEqual([]);
    const f = fixture(true);
    const preview = await f.service.preview(p, [fact, other], T0 + 300_000);
    expect(f.coverageOwner!.current).toHaveBeenCalledWith(expect.objectContaining({ fact, now: T0 + 300_000 }));
    expect(preview.decisions).toHaveLength(1);
    expect(preview.externalEffects).toBe(0);
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'sequence', withinMs: 10_000, children: [
      { kind: 'duration', selectorId: 'crowd', minimumMs: 300_000 }, { kind: 'occurrence', selectorId: 'external' },
    ] } };
    const updatedEarlier = { ...other, firstSeenAt: T0 + 299_000, occurredAt: T0 + 301_000 };
    expect(evaluateResponsePolicy(p, state([fact, updatedEarlier]), T0 + 301_000, new Map([[fact.id, proof]])).decisions).toEqual([]);
    const openedLater = { ...other, firstSeenAt: T0 + 301_000, occurredAt: T0 + 301_000 };
    expect(evaluateResponsePolicy(p, state([fact, openedLater]), T0 + 301_000, new Map([[fact.id, proof]])).decisions).toHaveLength(1);
  });

  it('fails closed when a nested evidence search exceeds its bound', () => {
    const p = policy();
    p.selectors = ['a', 'b'].map(id => ({ id, kind: 'external_alert' as const, sourceId: id,
      domainClass: 'operational' as const, registryIds: ['camera-b'] }));
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'all', children: [
      { kind: 'occurrence', selectorId: 'a' }, { kind: 'occurrence', selectorId: 'b' },
    ] } };
    const facts = ['a', 'b'].flatMap(id => Array.from({ length: 32 }, (_, index) => externalFact({
      id: `${id}-${index}`, sourceId: id, episodeId: `episode-${id}-${index}`, roots: [`root-${id}-${index}`],
    })));
    const result = evaluateResponsePolicy(p, state(facts), T0);
    expect(result.decisions).toEqual([]);
    expect(result.reasons[0]).toMatchObject({ state: 'unknown', code: 'bounded_evidence_search_exhausted' });
  });

  it('uses the same nested result in preview and the owner transaction', async () => {
    const f = fixture(), p = policy();
    p.selectors = ['a', 'c'].map(id => ({ id, kind: 'external_alert' as const, sourceId: id,
      domainClass: 'operational' as const, registryIds: ['camera-b'] }));
    p.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'all', children: [
      { kind: 'occurrence', selectorId: 'a' }, { kind: 'occurrence', selectorId: 'c' },
    ] } };
    const a = externalFact({ id: 'a', sourceId: 'a', episodeId: 'episode-a', roots: ['same-camera-frame'] });
    const c = externalFact({ id: 'c', sourceId: 'c', episodeId: 'episode-c', roots: ['same-camera-frame'], occurredAt: T0 + 1000, firstSeenAt: T0 + 1000 });
    const preview = await f.service.preview(p, [a, c], T0 + 1000);
    expect(preview.externalEffects).toBe(0);
    expect(preview.decisions[0].factIds).toEqual(['a', 'c']);
    expect(f.store.rows.size).toBe(0);
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    f.external.set('a', a); f.external.set('c', c);
    await f.service.consumeExternalFact('tenant', p.policyId, 'a', T0);
    f.setClock(T0 + 1000);
    await f.service.consumeExternalFact('tenant', p.policyId, 'c', T0 + 1000);
    expect(f.store.values<{ factIds: string[] }>('actionable')).toHaveLength(1);
    expect(f.store.values<{ factIds: string[] }>('actionable')[0].factIds).toEqual(preview.decisions[0].factIds);
  });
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
