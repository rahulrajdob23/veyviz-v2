import { RuleCheckpointV1Schema, RuleMilestoneV1Schema, type RuleMilestoneV1 } from '@veyviz/contracts/dist/rule-milestone-v1';
import { CaseState, CoverageProofV1, PolicyAuthority, PolicyFact, PolicyStore, PolicyTransaction, ResponsePolicyV1, policyHash } from './response-policy.contract';
import { ResponsePolicyService } from './response-policy.service';

export const T0 = Date.parse('2026-11-02T10:00:00Z');
export function policy(): ResponsePolicyV1 {
  return { schemaVersion: 'responsePolicyV1', tenantId: 'tenant', policyId: 'east-policy', revision: 1,
    state: 'published', effectiveFrom: T0, location: { kind: 'named_location', id: 'east-exit', siteId: 'site', revision: 'topology-1' },
    selectors: [{ id: 'crowd', kind: 'rule', sourceId: 'crowd-rule', domainClass: 'operational', registryIds: ['camera-a'], predicateIndex: 0 }],
    stages: [{ id: 'medium', severity: 'medium', requires: [], condition: { kind: 'duration', selectorId: 'crowd', minimumMs: 300_000 }, routeRefs: ['controlled-sink'] }],
    windowMs: 600_000, freshnessMs: 180_000, maxGapMs: 2_000, maxClockErrorMs: 1_000, allowedLatenessMs: 180_000,
    maxSources: 64, crossClassReasons: [], clear: 'manual', acknowledgement: 'stop_reminders', cooldownMs: 0,
    inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' };
}
export function externalFact(change: Partial<PolicyFact> = {}): PolicyFact {
  return { id: 'external-1', sourceId: 'obstruction', kind: 'external_alert', tenantId: 'tenant', registryId: 'camera-b',
    incidentId: 'obstruction-incident', episodeId: 'obstruction-episode', domainClass: 'operational',
    location: policy().location, occurredAt: T0, firstSeenAt: T0, status: 'active', originalSeverity: 'low',
    roots: ['provider-source-1'], sourceRevision: 'provider-revision', clockErrorMs: 0, clockVerified: true,
    simulation: false, qualifiedAtOpen: true, ...change, openingSourceId: change.openingSourceId ?? `opening:${change.episodeId ?? 'obstruction-episode'}` };
}
export function milestone(sequence = 1, at = T0, result: 'true' | 'false' | 'unknown' = 'true', episodeId = 'episode'): RuleMilestoneV1 {
  const iso = (value: number) => new Date(value).toISOString();
  const source = { measurementBindingId: 'binding', bindingRevisionId: 'binding-rev', bindingHash: 'binding-hash',
    geometryId: 'geometry', geometryRevisionId: 'geometry-rev', eventId: `event-${sequence}`, payloadHash: 'a'.repeat(64),
    publisherId: 'publisher', sourceInstanceId: 'source', sequence, occurredAt: iso(at), assignmentId: 'assignment', workGeneration: 1,
    configuredEvaluationAuthorityRef: 'issued-authority', configuredEvaluationExpiresAt: iso(T0 + 3_600_000), workAuthorityEventId: 'authority-event' };
  const checkpointFields = { contractVersion: 'analytics.rule-checkpoint.v1', checkpointId: `checkpoint-${sequence}`,
    tenantId: 'tenant', siteId: 'site', registryId: 'camera-a', ruleId: 'crowd-rule', ruleRevisionId: 'rule-rev', ruleHash: 'rule-hash', episodeId,
    streamGeneration: 1, decisionThrough: sequence, milestoneThrough: sequence, episodeState: 'active', occurredAt: iso(at), committedAt: iso(at),
    geometry: { id: 'geometry', revisionId: 'geometry-rev', hash: 'geometry-hash', calibrationVersion: 1, projectionSeq: 1 },
    condition: { operator: 'any', result }, sources: [source],
    predicates: [{ index: 0, predicate: 'occupancy_count', result, bindingIds: ['binding'],
      ...(result === 'unknown' ? {} : { value: 12 }), evidence: result === 'unknown' ? { state: 'unavailable', reason: 'source_lost' } :
        { state: 'retained', sourceRangeRef: `checkpoint-${sequence}`, sourceSetDigest: 'b'.repeat(64), firstSourceEventId: 'event-1', lastSourceEventId: source.eventId,
          firstObservedAt: iso(T0), lastObservedAt: iso(at), sampleCount: sequence, minimum: 12, maximum: 12 },
      run: { generation: 1, state: result === 'true' ? 'sampled_true' : result === 'false' ? 'broken' : 'unknown', basis: 'sampled_points',
        ...(result === 'true' ? { positiveSince: iso(T0), confirmedThrough: iso(at), maxObservedGapMs: 2_000 } : {}) } }],
    counts: { qualifyingDecisionThrough: sequence, countCutId: `count-${sequence}`, countCutDigest: 'c'.repeat(64) },
    externalCoverageGate: 'capture_coverage_and_clock_authority_unavailable' };
  const checkpoint = RuleCheckpointV1Schema.parse({ ...checkpointFields, payloadHash: policyHash(checkpointFields) });
  const fields = { contractVersion: 'analytics.rule-milestone.v1', milestoneId: `milestone-${sequence}`, tenantId: 'tenant', registryId: 'camera-a',
    ruleId: 'crowd-rule', episodeId, streamGeneration: 1, operationSequence: sequence, previousOperationSequence: sequence - 1,
    kind: sequence === 1 ? 'opened' : result === 'unknown' ? 'evidence_lost' : 'evidence', boundary: sequence === 1 ? 'open' : 'checkpoint', checkpoint };
  return RuleMilestoneV1Schema.parse({ ...fields, payloadHash: policyHash(fields) });
}
export function milestoneFacts(input: RuleMilestoneV1, selected: ResponsePolicyV1) {
  return selected.selectors.filter(selector => selector.kind === 'rule' && selector.sourceId === input.ruleId).map(selector => {
    const predicate = input.checkpoint.predicates[selector.predicateIndex ?? 0];
    return { fact: externalFact({ id: `${input.milestoneId}:${predicate.index}`, sourceId: input.ruleId, kind: 'rule', registryId: input.registryId,
      incidentId: 'crowd-incident', episodeId: input.episodeId, ruleRevisionId: input.checkpoint.ruleRevisionId,
      occurredAt: Date.parse(input.checkpoint.occurredAt), roots: input.checkpoint.sources.map(source => source.eventId),
      predicateIndex: predicate.index, predicateTrue: predicate.result === 'true', status: predicate.result === 'unknown' ? 'unknown' : 'active',
      openingSourceId: 'event-1',
      qualifiedAtOpen: input.kind === 'opened' ? predicate.result === 'true' : true,
      checkpoint: { id: input.checkpoint.checkpointId, hash: input.checkpoint.payloadHash, streamGeneration: input.streamGeneration,
        decisionThrough: input.checkpoint.decisionThrough, runGeneration: predicate.run.generation } }),
    authorityRef: 'owner-fenced-source', validUntil: T0 + 3_600_000 };
  });
}
export function coverageProof(fact: PolicyFact, now: number): CoverageProofV1 {
  return { contractVersion: 'alerts.response.coverage-proof.v1', issuerRef: 'unit-test-only-coverage-owner', tenantId: fact.tenantId,
    registryId: fact.registryId, ruleId: fact.sourceId, ruleRevisionId: fact.ruleRevisionId!, episodeId: fact.episodeId,
    checkpointId: fact.checkpoint!.id, checkpointHash: fact.checkpoint!.hash, streamGeneration: fact.checkpoint!.streamGeneration,
    decisionThrough: fact.checkpoint!.decisionThrough, predicateIndex: fact.predicateIndex!, runGeneration: fact.checkpoint!.runGeneration,
    positiveSince: T0, confirmedThrough: fact.occurredAt, maxGapMs: 2_000, clockErrorMs: 0, verifiedAt: now, validUntil: now + 180_000 };
}

export class MemoryPolicyStore implements PolicyStore {
  rows = new Map<string, { kind: string; key: string; data: unknown; scope: string }>();
  private chain: Promise<void> = Promise.resolve();
  failKind?: string;
  async transaction<T>(tenantId: string, policyId: string, work: (tx: PolicyTransaction) => Promise<T>) {
    const previous = this.chain; let release!: () => void;
    this.chain = new Promise(resolve => { release = resolve; });
    await previous;
    const before = structuredClone(this.rows), scope = JSON.stringify([tenantId, policyId]);
    const keyFor = (kind: string, key: string) => JSON.stringify([scope, kind, key]);
    const cases = () => this.values<CaseState>('case', scope);
    const tx: PolicyTransaction = {
      get: async <V>(kind: string, key: string) => structuredClone(this.rows.get(keyFor(kind, key))?.data as V ?? null),
      put: async (kind, key, data) => {
        if (this.failKind === kind) throw new Error('injected_commit_failure');
        this.rows.set(keyFor(kind, key), { kind, key, data: structuredClone(data), scope });
      },
      append: async (kind, key, data) => {
        const old = await tx.get<unknown>(kind, key);
        if (old !== null && policyHash(old) !== policyHash(data)) throw new Error('immutable_conflict');
        if (old === null) await tx.put(kind, key, data);
      },
      latestCase: async location => cases().filter(state => state.locationKey === location).sort((a, b) => b.openedAt - a.openedAt)[0] ?? null,
      activeCases: async limit => cases().filter(state => state.status === 'active').slice(0, limit),
      dueCases: async (now, limit) => cases().filter(state => state.status === 'active' && state.dueAt !== undefined && state.dueAt <= now)
        .sort((a, b) => a.dueAt! - b.dueAt!).slice(0, limit),
      heldInputs: async (afterId, limit) => {
        const rows = [...this.rows.values()].filter(row => row.scope === scope && row.kind === 'receipt' &&
          (row.data as { status: string }).status === 'held' && row.key > afterId).sort((a, b) => a.key.localeCompare(b.key)).slice(0, limit);
        const inputs: RuleMilestoneV1[] = [];
        for (const row of rows) { const value = await tx.get<RuleMilestoneV1>('evidence', row.key); if (value) inputs.push(value); }
        return inputs;
      },
    };
    try { return await work(tx); } catch (error) { this.rows = before; throw error; } finally { release(); }
  }
  values<T>(kind: string, scope?: string): T[] { return [...this.rows.values()].filter(row => row.kind === kind && (!scope || row.scope === scope)).map(row => structuredClone(row.data as T)); }
}
export function fixture(certifiedCoverage = false) {
  const store = new MemoryPolicyStore(), external = new Map<string, PolicyFact>();
  const authority: PolicyAuthority = { verifyMilestone: jest.fn(async (input: RuleMilestoneV1, selected: ResponsePolicyV1) => milestoneFacts(input, selected)),
    verifyExternal: jest.fn(async (reference: string) => { const fact = external.get(reference); return fact ? { fact, authorityRef: 'provider-owner', validUntil: T0 + 3_600_000 } : null; }),
    verifyRetainedFact: jest.fn(async (fact: PolicyFact) => ({ fact, authorityRef: 'unit-test-current-owner', validUntil: T0 + 3_600_000 })),
    assertCurrent: jest.fn(async () => true), authorizePolicy: jest.fn(async () => true), validatePublication: jest.fn(async () => true) };
  const coverageOwner = certifiedCoverage ? { current: jest.fn(async ({ fact, now }: { fact: PolicyFact; now: number }) => coverageProof(fact, now)) } : undefined;
  let wall = T0;
  const clock = () => wall;
  const service = new ResponsePolicyService(store, authority, coverageOwner, undefined, clock);
  return { store, authority, external, coverageOwner, service, clock, setClock: (now: number) => { wall = now; } };
}
