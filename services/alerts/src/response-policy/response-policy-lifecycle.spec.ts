import { ActionableFact, CaseState, Head, OccurrenceCase, PolicyFact } from './response-policy.contract';
import { T0, externalFact, fixture, policy } from './response-policy.test-fixtures';

function occurrencePolicy() {
  const value = policy();
  value.selectors = [{ id: 'source', kind: 'external_alert', sourceId: 'obstruction', domainClass: 'operational', registryIds: ['camera-b'] }];
  value.stages[0] = { ...value.stages[0], condition: { kind: 'occurrence', selectorId: 'source' }, reminderMs: 1_000 };
  return value;
}
function input(episode: string, at: number, id = episode): PolicyFact {
  return externalFact({ id, episodeId: episode, incidentId: `incident:${episode}`, firstSeenAt: at, occurredAt: at,
    openingSourceId: `opening:${episode}`, roots: [`source:${id}`] });
}

describe('I3 withdrawal fence and durable occurrence ownership', () => {
  it('keeps old timers/actionables cancelled across draft and republish while admitting a genuine new occurrence', async () => {
    const f = fixture(), p = occurrencePolicy();
    await f.service.savePolicy(p, 0, 'admin', 'publish-1');
    const original = input('original', T0); f.external.set(original.id, original);
    await f.service.consumeExternalFact('tenant', p.policyId, original.id, T0);
    const oldCase = f.store.values<CaseState>('case')[0];
    const oldAction = f.store.values<ActionableFact>('actionable')[0];
    f.setClock(T0 + 100);
    await f.service.withdraw('tenant', p.policyId, 'admin', 1);
    await f.service.savePolicy({ ...p, revision: 2, state: 'draft' }, 1, 'admin', 'draft-2');
    expect(f.store.values<Head>('head')[0].withdrawnThroughRevision).toBe(1);
    await f.service.savePolicy({ ...p, revision: 3 }, 2, 'admin', 'publish-3');
    expect(f.store.values<Head>('head')[0]).toMatchObject({ enabled: true, publishedRevision: 3, withdrawnThroughRevision: 1 });
    expect(await f.service.currentActionable('tenant', p.policyId, oldAction.id, T0 + 200)).toBeNull();
    expect((await f.service.runDue('tenant', p.policyId, T0 + 1_000)).cancelled).toBe(1);
    let stored = f.store.values<CaseState>('case').find(state => state.id === oldCase.id)!;
    expect(stored.status).toBe('withdrawn'); expect(stored.dueAt).toBeUndefined();
    expect(stored.timerGeneration).toBeGreaterThan(oldCase.timerGeneration);
    expect(stored.stages).toEqual(oldCase.stages);
    const repeated = { ...original, id: 'original-new-sample', occurredAt: T0 + 2_000 };
    f.external.set(repeated.id, repeated);
    expect((await f.service.consumeExternalFact('tenant', p.policyId, repeated.id, T0 + 2_000)).status).toBe('accepted');
    expect(f.store.values<CaseState>('case')).toHaveLength(1);
    expect(f.store.values('occurrence_disposition')).toHaveLength(1);
    const fresh = input('fresh', T0 + 3_000); f.external.set(fresh.id, fresh);
    await f.service.consumeExternalFact('tenant', p.policyId, fresh.id, T0 + 3_000);
    expect(f.store.values<CaseState>('case')).toHaveLength(2);
    expect(f.store.values<ActionableFact>('actionable').map(fact => fact.policyRevision)).toEqual([1, 3]);
    stored = f.store.values<CaseState>('case').find(state => state.id === oldCase.id)!;
    expect(stored.status).toBe('withdrawn'); expect(stored.stages).toEqual(oldCase.stages);
    expect(await f.service.currentActionable('tenant', p.policyId, oldAction.id, T0 + 3_000)).toBeNull();
  });

  it('lazily cancels only the touched old case when new intake arrives before any due sweep', async () => {
    const f = fixture(), p = occurrencePolicy();
    await f.service.savePolicy(p, 0, 'admin', 'publish-1');
    const old = input('old', T0); f.external.set(old.id, old);
    await f.service.consumeExternalFact('tenant', p.policyId, old.id, T0);
    const previous = f.store.values<CaseState>('case')[0];
    f.setClock(T0 + 100);
    await f.service.withdraw('tenant', p.policyId, 'admin', 1);
    await f.service.savePolicy({ ...p, revision: 2 }, 1, 'admin', 'publish-2');
    const fresh = input('new', T0 + 200); f.external.set(fresh.id, fresh);
    await f.service.consumeExternalFact('tenant', p.policyId, fresh.id, T0 + 200);
    const states = f.store.values<CaseState>('case');
    expect(states.find(state => state.id === previous.id)!.status).toBe('withdrawn');
    expect(states.find(state => state.id !== previous.id)!.revision).toBe(2);
    expect(f.store.values('case_withdrawal')).toHaveLength(1);
    expect(f.store.values('withdrawal')).toHaveLength(1);
  });

  it('never reopens a resolved occurrence on a new sample ID, even after newer cases', async () => {
    const f = fixture(), p = occurrencePolicy();
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    const originals: PolicyFact[] = [];
    const owners = new Map<string, string>();
    for (let index = 0; index < 3; index++) {
      const fact = input(`episode-${index}`, T0 + index * 1_000); originals.push(fact); f.external.set(fact.id, fact);
      await f.service.consumeExternalFact('tenant', p.policyId, fact.id, fact.occurredAt);
      const active = f.store.values<CaseState>('case').find(state => state.status === 'active')!;
      owners.set(fact.episodeId, active.id);
      if (index < 2) await f.service.humanAction('tenant', p.policyId, active.id, 'admin', 'resolve', active.version, `resolve-${index}`, fact.occurredAt + 100);
    }
    for (let index = 0; index < 2; index++) {
      const repeated = { ...originals[index], id: `late-sample-${index}`, occurredAt: T0 + 3_000 + index };
      f.external.set(repeated.id, repeated);
      expect((await f.service.consumeExternalFact('tenant', p.policyId, repeated.id, repeated.occurredAt)).status).toBe('accepted');
    }
    const states = f.store.values<CaseState>('case');
    expect(states).toHaveLength(3); expect(f.store.values('actionable')).toHaveLength(3);
    expect(states.filter(state => state.status === 'active')).toHaveLength(1);
    expect(states.find(state => state.status === 'active')!.facts.map(fact => fact.episodeId)).toEqual(['episode-2']);
    expect(f.store.values<OccurrenceCase>('occurrence_case').map(value => value.caseId).sort()).toEqual([...owners.values()].sort());
    for (const fact of originals.slice(0, 2)) expect(states.find(state => state.id === owners.get(fact.episodeId))!.status).toBe('closed');
  });

  it('rejects a changed opening identity or capture scope for the same owner episode', async () => {
    const f = fixture(), p = occurrencePolicy();
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    const original = input('episode', T0); f.external.set(original.id, original);
    await f.service.consumeExternalFact('tenant', p.policyId, original.id, T0);
    const changed = { ...original, id: 'forged-opening', openingSourceId: 'another-opening', occurredAt: T0 + 10 };
    f.external.set(changed.id, changed);
    expect(await f.service.consumeExternalFact('tenant', p.policyId, changed.id, T0 + 10)).toMatchObject({ status: 'held', reason: 'occurrence_identity_conflict' });
    expect(f.store.values('case')).toHaveLength(1); expect(f.store.values('actionable')).toHaveLength(1);
    const moved = { ...original, id: 'forged-scope', sourceRevision: 'different-immutable-owner-revision', occurredAt: T0 + 20 };
    f.external.set(moved.id, moved);
    expect(await f.service.consumeExternalFact('tenant', p.policyId, moved.id, T0 + 20)).toMatchObject({ status: 'held', reason: 'occurrence_identity_conflict' });
  });

  it('commits the persistent occurrence owner only with its case and actionable fact', async () => {
    const f = fixture(), p = occurrencePolicy();
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    const fact = input('episode', T0); f.external.set(fact.id, fact);
    f.store.failKind = 'actionable';
    await expect(f.service.consumeExternalFact('tenant', p.policyId, fact.id, T0)).rejects.toThrow('injected_commit_failure');
    expect(f.store.values('occurrence_case')).toEqual([]); expect(f.store.values('case')).toEqual([]);
    f.store.failKind = undefined;
    await f.service.consumeExternalFact('tenant', p.policyId, fact.id, T0);
    expect(f.store.values('occurrence_case')).toHaveLength(1); expect(f.store.values('case')).toHaveLength(1); expect(f.store.values('actionable')).toHaveLength(1);
  });

  it('derives the same case identity from the owner opening rather than the first delivered sample ID', async () => {
    const p = occurrencePolicy(), cases: string[] = [];
    for (let index = 0; index < 2; index++) {
      const f = fixture(); await f.service.savePolicy(p, 0, 'admin', 'publish');
      const fact = { ...input('one-opening', T0), id: `first-delivered-sample-${index}`, occurredAt: T0 + index * 100 };
      f.external.set(fact.id, fact);
      await f.service.consumeExternalFact('tenant', p.policyId, fact.id, fact.occurredAt);
      cases.push(f.store.values<CaseState>('case')[0].id);
    }
    expect(cases[0]).toBe(cases[1]);
  });

  it('retains cooldown for a genuinely new episode without allowing a resolved source to bypass it', async () => {
    const f = fixture(), p = occurrencePolicy(); p.cooldownMs = 1_000;
    await f.service.savePolicy(p, 0, 'admin', 'publish');
    const original = input('old', T0); f.external.set(original.id, original);
    await f.service.consumeExternalFact('tenant', p.policyId, original.id, T0);
    const active = f.store.values<CaseState>('case')[0];
    await f.service.humanAction('tenant', p.policyId, active.id, 'admin', 'resolve', active.version, 'resolve', T0 + 100);
    const early = input('too-early', T0 + 500); f.external.set(early.id, early);
    expect(await f.service.consumeExternalFact('tenant', p.policyId, early.id, T0 + 500)).toMatchObject({ status: 'held', reason: 'case_closed_or_cooldown' });
    const fresh = input('after-cooldown', T0 + 1_100); f.external.set(fresh.id, fresh);
    expect((await f.service.consumeExternalFact('tenant', p.policyId, fresh.id, T0 + 1_100)).status).toBe('accepted');
    expect(f.store.values('case')).toHaveLength(2);
  });
});
