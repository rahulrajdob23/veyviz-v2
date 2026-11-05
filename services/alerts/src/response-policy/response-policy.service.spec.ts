import { RuleMilestoneV1Schema } from '@veyviz/contracts/dist/rule-milestone-v1';
import { ActionableFact, CaseState, PolicyFact, ResponsePolicyV1Schema, policyHash } from './response-policy.contract';
import {ResponsePolicyService} from './response-policy.service';
import { evaluateResponsePolicy, visibleCase } from './response-policy-evaluator';
import { T0, coverageProof, externalFact, fixture, milestone, milestoneFacts, policy } from './response-policy.test-fixtures';

describe('I3 temporal response policy — policy-layer fixtures only', () => {
  it('requires the staff-specific publication owner and the original general publication checks',async()=>{
    const p={...policy(),followUp:{workflow:'operations_ledger' as const,workflowId:'workflow',taskPolicyRevision:'1',ownerId:'staff',verificationRequired:true}};
    const good=fixture();good.authority.validateFollowUpChange=jest.fn(async()=>true);good.authority.validateFollowUpPublication=jest.fn(async()=>true);
    await expect(good.service.savePolicy(p,0,'admin','qualified-staff')).resolves.toBeDefined();
    const absent=fixture();absent.authority.validateFollowUpChange=jest.fn(async()=>true);
    await expect(absent.service.savePolicy(p,0,'admin','absent-staff')).rejects.toThrow('response_policy_follow_up_execution_unavailable');
    const denied=fixture();denied.authority.validateFollowUpChange=jest.fn(async()=>true);denied.authority.validateFollowUpPublication=jest.fn(async()=>true);
    jest.mocked(denied.authority.validatePublication!).mockResolvedValue(false);
    await expect(denied.service.savePolicy(p,0,'admin','denied-common')).rejects.toThrow('response_policy_unavailable');
    expect(denied.store.values('revision')).toHaveLength(0);
  });
  it('validates new and changed staff follow-up without blocking replay or legacy removal', async () => {
    const f=fixture(), p={...policy(),state:'draft' as const,followUp:{workflow:'operations_ledger' as const,workflowId:'workflow',taskPolicyRevision:'1',ownerId:'staff',verificationRequired:true}};
    const validate=jest.fn(async()=>true);f.authority.validateFollowUpChange=validate;
    const saved=await f.service.savePolicy(p,0,'admin','staff-draft');expect(validate).toHaveBeenCalledTimes(1);
    validate.mockResolvedValue(false);
    await expect(f.service.savePolicy(p,0,'admin','staff-draft')).resolves.toEqual(saved);
    const unchanged={...p,revision:2};await expect(f.service.savePolicy(unchanged,1,'admin','unchanged')).resolves.toBeDefined();
    expect(validate).toHaveBeenCalledTimes(1);
    await expect(f.service.savePolicy({...unchanged,revision:3,followUp:{...p.followUp,ownerId:'other'}},2,'admin','changed')).rejects.toThrow('response_policy_follow_up_unavailable');
    expect(f.store.values('revision')).toHaveLength(2);
    const {followUp,...removed}=unchanged;await expect(f.service.savePolicy({...removed,revision:3},2,'admin','removed')).resolves.toBeDefined();
  });
  it.each(['missing','denied'] as const)('fails closed for a new staff setting with %s current owner validation',async variant=>{
    const f=fixture(),p={...policy(),state:'draft' as const,followUp:{workflow:'operations_ledger' as const,workflowId:'workflow',taskPolicyRevision:'1',ownerId:'staff',verificationRequired:true}};
    if(variant==='denied')f.authority.validateFollowUpChange=jest.fn(async()=>false);
    await expect(f.service.savePolicy(p,0,'admin','new-follow-up')).rejects.toThrow('response_policy_follow_up_unavailable');
    expect(f.store.values('revision')).toHaveLength(0);expect(f.store.values('command')).toHaveLength(0);
  });
  it('validates new publications but permits legacy drafts and matching command replay', async () => {
    const f = fixture(), published = policy();
    jest.mocked(f.authority.validatePublication!).mockResolvedValue(false);
    await expect(f.service.savePolicy(published, 0, 'admin', 'blocked')).rejects.toThrow('response_policy_unavailable');
    expect(f.store.values('revision')).toHaveLength(0);
    await expect(f.service.savePolicy({ ...published, state: 'draft' }, 0, 'admin', 'draft')).resolves.toBeDefined();

    const g = fixture();
    const result = await g.service.savePolicy(published, 0, 'admin', 'same-command');
    jest.mocked(g.authority.validatePublication!).mockResolvedValue(false);
    await expect(g.service.savePolicy(published, 0, 'admin', 'same-command')).resolves.toEqual(result);
    expect(g.authority.validatePublication).toHaveBeenCalledTimes(1);

    const missingVerifier = fixture();
    Reflect.deleteProperty(missingVerifier.authority, 'validatePublication');
    await expect(missingVerifier.service.savePolicy(published, 0, 'admin', 'missing-verifier'))
      .rejects.toThrow('response_policy_unavailable');
    expect(missingVerifier.store.values('revision')).toHaveLength(0);
  });
  it.each(['d4-source:owned-intake','i4-occurrence:owned-intent','i4-tenant:owned-source','i3-ledger-deadline:owned-receipt'])('reserves owner namespaces before any policy authorization or write: %s',async policyId=>{
    const f=fixture();
    await expect(f.service.savePolicy({...policy(),policyId},0,'admin','create')).rejects.toThrow('reserved_identifier');
    expect(f.authority.authorizePolicy).not.toHaveBeenCalled();expect(f.store.values('revision')).toHaveLength(0);
  });
  it('rejects cyclic/unknown selectors, excessive sources and invented continuous D4 states', () => {
    const cyclic = policy(); cyclic.stages[0].requires = ['medium'];
    expect(() => ResponsePolicyV1Schema.parse(cyclic)).toThrow();
    expect(() => ResponsePolicyV1Schema.parse({ ...policy(), maxSources: 65 })).toThrow();
    const input = milestone();
    (input.checkpoint.predicates[0].run as { state: string }).state = 'continuous';
    expect(() => RuleMilestoneV1Schema.parse(input)).toThrow();
  });

  it('keeps one source relationship for 300 observations across eight minutes without minting duration', async () => {
    const f = fixture(); await f.service.savePolicy(policy(), 0, 'admin', 'publish');
    for (let index = 0; index < 300; index++) {
      const at = T0 + Math.round(index * 480_000 / 299);
      expect((await f.service.acceptMilestone('east-policy', milestone(index + 1, at), at)).data.status).toBe('accepted');
    }
    const cases = f.store.values<CaseState>('case');
    expect(cases).toHaveLength(1); expect(cases[0].facts).toHaveLength(1);
    expect(cases[0].facts[0].incidentId).toBe('crowd-incident');
    expect(cases[0].facts[0].originalSeverity).toBe('low');
    expect(cases[0].stages).toEqual({});
    expect(f.store.values('actionable')).toHaveLength(0);
    const traces = f.store.values<{ reasons: Array<{ code: string }> }>('trace');
    expect(traces[traces.length - 1].reasons[0].code).toBe('certified_coverage_unavailable');
  }, 30_000);

  it('qualifies East Exit Medium/High/Critical with exact independent causes, preserving source identities and severities', async () => {
    const f = fixture(true), p = policy();
    p.selectors.push({ id: 'obstruction', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] },
      { id: 'person-down', kind: 'external_alert', sourceId: 'person_down', domainClass: 'security', registryIds: ['camera-c'] });
    p.crossClassReasons = [{ classes: ['operational', 'security'], reason: 'approved_exit_safety_corroboration' }];
    p.stages.push({ id: 'high', severity: 'high', requires: ['medium'],
      condition: { kind: 'corroboration', selectorIds: ['crowd', 'obstruction'], ordered: true, independent: true, withinMs: 180_000 }, routeRefs: ['controlled-sink'] },
    { id: 'critical', severity: 'critical', requires: ['high'],
      condition: { kind: 'corroboration', selectorIds: ['obstruction', 'person-down'], ordered: true, independent: true, withinMs: 120_000 }, routeRefs: ['controlled-sink'] });
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    await f.service.acceptMilestone(p.policyId, milestone(1, T0), T0);
    expect(f.store.values('actionable')).toHaveLength(0);
    await f.service.acceptMilestone(p.policyId, milestone(2, T0 + 300_000), T0 + 300_000);
    const obstruction = externalFact({ id: 'obstruction-fact', occurredAt: T0 + 360_000, firstSeenAt: T0 + 360_000, originalSeverity: 'medium' });
    f.external.set(obstruction.id, obstruction);
    await f.service.consumeExternalFact('tenant', p.policyId, obstruction.id, T0 + 360_000);
    const emergency = externalFact({ id: 'person-down-fact', sourceId: 'person_down', registryId: 'camera-c', domainClass: 'security',
      occurredAt: T0 + 480_000, firstSeenAt: T0 + 480_000, episodeId: 'fall-episode', incidentId: 'fall-incident', originalSeverity: 'critical', roots: ['independent-person-down-source'] });
    f.external.set(emergency.id, emergency);
    await f.service.acceptMilestone(p.policyId, milestone(3, T0 + 480_000), T0 + 480_000);
    await f.service.consumeExternalFact('tenant', p.policyId, emergency.id, T0 + 480_000);
    const actions = f.store.values<ActionableFact>('actionable');
    expect(actions.map(action => [action.severity, action.occurredAt])).toEqual([
      ['medium', T0 + 300_000], ['high', T0 + 360_000], ['critical', T0 + 480_000],
    ]);
    expect(new Set(actions.map(action => action.id)).size).toBe(3);
    const state = f.store.values<CaseState>('case')[0];
    expect(state.facts.map(fact => [fact.incidentId, fact.originalSeverity])).toEqual([
      ['crowd-incident', 'low'], ['obstruction-incident', 'medium'], ['fall-incident', 'critical'],
    ]);
    expect(f.store.values('case')).toHaveLength(1);
    expect(await f.service.readCase('tenant', p.policyId, state.id, new Set(['camera-a']))).toBeNull();
  });

  it.each(['wrong-tenant', 'opposite-exit', 'simulation', 'unknown-clock', 'old', 'future', 'withdrawn-authority'])('holds %s without escalation', async variant => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'obstruction', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0].condition = { kind: 'occurrence', selectorId: 'obstruction' };
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    const fact = externalFact();
    if (variant === 'wrong-tenant') fact.tenantId = 'foreign';
    if (variant === 'opposite-exit') fact.location = { ...fact.location, id: 'west-exit' };
    if (variant === 'simulation') fact.simulation = true;
    if (variant === 'unknown-clock') fact.clockVerified = false;
    if (variant === 'old') { fact.occurredAt = T0 - 180_001; fact.firstSeenAt = fact.occurredAt; }
    if (variant === 'future') { fact.occurredAt = T0 + 1; fact.firstSeenAt = fact.occurredAt; }
    if (variant === 'withdrawn-authority') jest.mocked(f.authority.assertCurrent).mockResolvedValue(false);
    f.external.set(fact.id, fact);
    expect((await f.service.consumeExternalFact('tenant', p.policyId, fact.id, T0)).status).toBe('held');
    expect(f.store.values('actionable')).toHaveLength(0);
    expect(f.store.values('case')).toHaveLength(0);
  });

  it('counts four distinct resolved recurrences and never counts repeated samples as recurrences', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'repeats', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0].condition = { kind: 'recurrences', selectorId: 'repeats', minimum: 4 };
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    for (let index = 0; index < 4; index++) {
      const at = T0 + index * 10_000;
      const fact = externalFact({ id: `closed-${index}`, episodeId: `episode-${index}`, occurredAt: at + 1_000, firstSeenAt: at,
        status: 'closed', closedAt: at + 1_000, ...(index ? { predecessorEpisodeId: `episode-${index - 1}`, predecessorClosedAt: at - 9_000 } : {}) });
      f.external.set(fact.id, fact);
      await f.service.consumeExternalFact('tenant', p.policyId, fact.id, at + 1_000);
      expect(f.store.values('actionable')).toHaveLength(index === 3 ? 1 : 0);
    }
    const state = f.store.values<CaseState>('case')[0];
    expect(state.facts).toHaveLength(4);
    const repeated = structuredClone(state);
    repeated.stages = {};
    repeated.facts = Array.from({ length: 20 }, (_, index) => ({ ...state.facts[0], id: `sample-${index}`, occurredAt: T0 + index }));
    expect(evaluateResponsePolicy(p, repeated, T0 + 30_000).decisions).toEqual([]);
  });

  it('recovers a held checkpoint gap, deduplicates exact replay and conflicts on changed immutable input', async () => {
    const f = fixture(); await f.service.savePolicy(policy(), 0, 'admin', 'publish');
    const second = milestone(2, T0 + 1_000);
    expect((await f.service.acceptMilestone('east-policy', second, T0 + 1_000)).data.status).toBe('held');
    const first = milestone();
    expect((await f.service.acceptMilestone('east-policy', first, T0)).data.status).toBe('accepted');
    expect((await f.service.acceptMilestone('east-policy', first, T0)).data.status).toBe('duplicate');
    expect((await f.service.reconcile('tenant', 'east-policy', '', 100, T0 + 1_000)).applied).toBe(1);
    const changed = structuredClone(first);
    changed.boundary = 'checkpoint'; const { payloadHash: _hash, ...fields } = changed; changed.payloadHash = policyHash(fields);
    await expect(f.service.acceptMilestone('east-policy', changed, T0)).rejects.toThrow('input_conflict');
    expect(f.store.values('case')).toHaveLength(1);
  });

  it('keeps drafts and published edits from migrating an active case or duplicating its stage', async () => {
    const f = fixture(true), p = policy();
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    await f.service.acceptMilestone(p.policyId, milestone(), T0);
    await f.service.savePolicy({ ...p, revision: 2, state: 'draft' }, 1, 'admin', 'draft');
    await f.service.acceptMilestone(p.policyId, milestone(2, T0 + 300_000), T0 + 300_000);
    await f.service.savePolicy({ ...p, revision: 3, stages: [{ ...p.stages[0], severity: 'critical' }] }, 2, 'admin', 'new-publish');
    await f.service.acceptMilestone(p.policyId, milestone(3, T0 + 301_000), T0 + 301_000);
    expect(f.store.values<ActionableFact>('actionable').map(action => [action.policyRevision, action.severity])).toEqual([[1, 'medium']]);
    expect(f.store.values<CaseState>('case')[0].revision).toBe(1);
    await f.service.withdraw('tenant', p.policyId, 'admin', 3);
    expect((await f.service.runDue('tenant', p.policyId, T0 + 600_000)).reason).toBe('policy_disabled');
    expect(await f.service.currentActionable('tenant', p.policyId, f.store.values<ActionableFact>('actionable')[0].id, T0 + 301_000)).toBeNull();
    expect((await f.service.acceptMilestone(p.policyId, milestone(4, T0 + 302_000), T0 + 302_000)).data.status).toBe('held');
  });

  it('does not reactivate a withdrawn actionable fact when a later policy revision is published', async () => {
    const f=fixture(true),p=policy(),now=T0+300_000,current=milestone(2,now);
    f.authority.verifyCheckpoint=jest.fn(async()=>milestoneFacts(current,p));
    const service=new ResponsePolicyService(f.store,f.authority,f.coverageOwner,{current:async()=>current.checkpoint},f.clock);
    await service.savePolicy(p,0,'admin','publish');
    await service.acceptMilestone(p.policyId,milestone(),T0);
    await service.acceptMilestone(p.policyId,milestone(2,now),now);
    const original=f.store.values<ActionableFact>('actionable')[0];
    expect(original).toBeDefined();
    expect(await service.currentActionable('tenant',p.policyId,original.id,now)).toEqual(original);
    await service.withdraw('tenant',p.policyId,'admin',1);
    expect(await service.currentActionable('tenant',p.policyId,original.id,now)).toBeNull();
    await service.savePolicy({...p,revision:2},1,'admin','republish');
    expect(await service.currentActionable('tenant',p.policyId,original.id,now)).toBeNull();
    expect(f.store.values<ActionableFact>('actionable')).toEqual([original]);
    expect(f.store.values<CaseState>('case')[0].revision).toBe(1);
    expect((await service.readCase('tenant',p.policyId,original.caseId,new Set(['camera-a'])))?.status).toBe('withdrawn');
  });

  it('rolls receipt/checkpoint/case/actionable fact back together on commit failure, then retries once', async () => {
    const f = fixture(true); await f.service.savePolicy(policy(), 0, 'admin', 'publish');
    await f.service.acceptMilestone('east-policy', milestone(), T0);
    f.store.failKind = 'actionable';
    await expect(f.service.acceptMilestone('east-policy', milestone(2, T0 + 300_000), T0 + 300_000)).rejects.toThrow('injected_commit_failure');
    expect(f.store.values<CaseState>('case')[0].stages).toEqual({});
    expect(f.store.values('receipt')).toHaveLength(1);
    f.store.failKind = undefined;
    await f.service.acceptMilestone('east-policy', milestone(2, T0 + 300_000), T0 + 300_000);
    expect(f.store.values('actionable')).toHaveLength(1);
  });

  it('uses one evaluator for preview/backfill with zero durable or external effects', async () => {
    const f = fixture(true), p = policy();
    const first = milestoneFactsForPreview();
    const preview = await f.service.preview({ ...p, state: 'preview' }, [first], T0 + 300_000);
    const backfill = await f.service.backfillPreview({ ...p, state: 'preview' }, [first], T0 + 300_000);
    expect(preview.decisions).toEqual(backfill.decisions);
    expect(preview.decisions).toHaveLength(1);
    expect(preview.externalEffects).toBe(0);
    expect(preview.recipientCounts.state).toBe('unavailable');
    expect(f.store.rows.size).toBe(0);
    expect(f.authority.assertCurrent).not.toHaveBeenCalled();
    function milestoneFactsForPreview(): PolicyFact {
      const input = milestone(2, T0 + 300_000);
      return externalFact({ id: 'preview-crowd', kind: 'rule', sourceId: 'crowd-rule', registryId: 'camera-a', ruleRevisionId: 'rule-rev',
        occurredAt: T0 + 300_000, predicateIndex: 0, predicateTrue: true, simulation: true,
        checkpoint: { id: input.checkpoint.checkpointId, hash: input.checkpoint.payloadHash, streamGeneration: 1, decisionThrough: 2, runGeneration: 1 } });
    }
  });

  it('does not leak a hidden stage cause after the rolling header prunes its old source row', () => {
    const state: CaseState = { id: 'case', tenantId: 'tenant', policyId: 'policy', revision: 1, locationKey: 'east',
      openedAt: T0, updatedAt: T0, status: 'active', version: 1, facts: [externalFact()], registryIds: ['camera-a', 'camera-b'],
      stages: { critical: { at: T0, factIds: ['hidden-source'], lastReminderAt: T0 } }, acknowledged: false, timerGeneration: 1 };
    expect(visibleCase(state, new Set(['camera-b']))).toBeNull();
  });

  it('fences duplicate due work and stops reminders on acknowledgement without closing the case', async () => {
    const f = fixture(), p = policy();
    p.selectors = [{ id: 'source', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
    p.stages[0] = { ...p.stages[0], condition: { kind: 'occurrence', selectorId: 'source' }, reminderMs: 1_000 };
    const fact = externalFact(); f.external.set(fact.id, fact);
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    await f.service.consumeExternalFact('tenant', p.policyId, fact.id, T0);
    await Promise.all([f.service.runDue('tenant', p.policyId, T0 + 1_000), f.service.runDue('tenant', p.policyId, T0 + 1_000)]);
    expect(f.store.values<ActionableFact>('actionable').map(item => item.kind)).toEqual(['stage', 'reminder']);
    const state = f.store.values<CaseState>('case')[0];
    await f.service.humanAction('tenant', p.policyId, state.id, 'admin', 'acknowledge', state.version, 'ack', T0 + 1_001);
    await f.service.runDue('tenant', p.policyId, T0 + 2_001);
    expect(f.store.values('actionable')).toHaveLength(2);
    expect(f.store.values<CaseState>('case')[0].status).toBe('active');
  });

  it('rechecks retained causes and the actor on replay instead of treating a receipt as a grant', async () => {
    const f = fixture(true), p = policy();
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    const input = milestone();
    await f.service.acceptMilestone(p.policyId, input, T0);
    jest.mocked(f.authority.assertCurrent).mockResolvedValue(false);
    expect((await f.service.acceptMilestone(p.policyId, input, T0)).data.status).toBe('held');
    expect(f.store.values('actionable')).toEqual([]);
    jest.mocked(f.authority.authorizePolicy).mockResolvedValue(false);
    await expect(f.service.savePolicy(p, 0, 'admin', 'publish')).rejects.toThrow('denied');
  });

  it('bounds an unresolved coverage read without treating the timeout as evidence or extending duration', async () => {
    jest.useFakeTimers();
    try {
      const f = fixture(true);
      await f.service.savePolicy(policy(), 0, 'admin', 'publish');
      await f.service.acceptMilestone('east-policy', milestone(), T0);
      f.coverageOwner!.current.mockImplementation(() => new Promise<never>(() => undefined));
      const pending = f.service.acceptMilestone('east-policy', milestone(2, T0 + 300_000), T0 + 300_000);
      await jest.advanceTimersByTimeAsync(5_001);
      expect((await pending).data.status).toBe('accepted');
      expect(f.store.values('actionable')).toEqual([]);
      expect(f.store.values<CaseState>('case')[0].stages).toEqual({});
    } finally { jest.useRealTimers(); }
  });

  it('refuses a source lease that expires during an asynchronous coverage read', async () => {
    const f = fixture(true);
    await f.service.savePolicy(policy(), 0, 'admin', 'publish');
    await f.service.acceptMilestone('east-policy', milestone(), T0);
    f.coverageOwner!.current.mockImplementation(async ({ fact, now }) => {
      const proof = coverageProof(fact, now);
      f.setClock(T0 + 3_600_001);
      return proof;
    });
    await expect(f.service.acceptMilestone('east-policy', milestone(2, T0 + 300_000), T0 + 300_000)).rejects.toThrow('authority_changed');
    expect(f.store.values('actionable')).toEqual([]);
    expect(f.store.values('receipt')).toHaveLength(1);
  });
});
