import { ResponsePolicySimulationV2Schema } from '@veyviz/contracts/dist/response-policy-simulation-v2';
import type { ResponsePolicyV2 } from '@veyviz/contracts/dist/response-policy-v2';
import { locationKey, policyHash } from './response-policy.contract';
import type { ResponseV2OwnerContext, ResponseV2OwnerFact } from './response-policy-evaluator';

// This context is for a throwaway evaluator invocation only. It is not owner evidence.
export function makeSimulationContext(policy: ResponsePolicyV2, input: unknown, now: number): ResponseV2OwnerContext {
  const simulation = ResponsePolicySimulationV2Schema.parse(input), locationHash = locationKey(policy.location);
  const sources = Object.fromEntries(policy.selectors.map(selector => {
    if (selector.kind !== 'alert_type' || !selector.sourceRevision) throw new Error('simulation_source_revision_unavailable');
    return [selector.id, selector.sourceRevision];
  }));
  const selected = (id: string, registryId: string) => {
    const selector = policy.selectors.find(item => item.id === id);
    if (!selector || !selector.registryIds.includes(registryId)) throw new Error('simulation_scope_unavailable');
    return selector;
  };
  const facts: ResponseV2OwnerFact[] = simulation.samples.map(sample => {
    const selector = selected(sample.selectorId, sample.registryId);
    if (sample.onsetMs !== null && sample.onsetMs > now || sample.stateThroughMs !== undefined && sample.stateThroughMs > now) throw new Error('simulation_future_sample');
    return { id: sample.id, occurrenceId: sample.id, payloadHash: policyHash(['simulation', sample]), selectorId: selector.id,
      tenantId: policy.tenantId, registryId: sample.registryId, locationHash, sourceId: selector.sourceId, sourceKind: selector.kind,
      sourceRevision: sources[selector.id], domainClass: selector.domainClass, kind: sample.kind,
      onset: sample.onsetMs === null ? null : { lower: sample.onsetMs, upper: sample.onsetMs }, producerId: 'simulation',
      ...(sample.correlationKey ? { caseCorrelationKey: sample.correlationKey } : {}),
      ...(sample.stateThroughMs === undefined ? {} : { stateCoverage: { through: sample.stateThroughMs, throughInclusive: true, proofRef: 'simulation' } }) };
  });
  // The evaluator uses an ordering witness only for equal-time points from the
  // same producer, source and camera. Never silently ignore an assumption.
  const byId = new Map(facts.map(fact => [fact.id, fact]));
  const edges = new Map<string, string[]>();
  for (const item of simulation.ordering) {
    const before = byId.get(item.beforeId), after = byId.get(item.afterId);
    if (!before || !after || before.kind !== 'point' || after.kind !== 'point' || !before.onset || !after.onset ||
      before.onset.lower !== after.onset.lower || before.sourceId !== after.sourceId || before.registryId !== after.registryId)
      throw new Error('simulation_order_unsupported');
    if (edges.get(before.id)?.includes(after.id)) throw new Error('simulation_order_duplicate');
    edges.set(before.id, [...(edges.get(before.id) ?? []), after.id]);
  }
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) throw new Error('simulation_order_cycle');
    if (visited.has(id)) return;
    visiting.add(id); for (const next of edges.get(id) ?? []) visit(next);
    visiting.delete(id); visited.add(id);
  };
  for (const id of edges.keys()) visit(id);
  const completeness = simulation.coverage.map(item => {
    const selector = selected(item.selectorId, item.registryId);
    if (item.upperMs > now) throw new Error('simulation_future_coverage');
    return { selectorId: selector.id, sourceId: selector.sourceId, registryId: item.registryId, scopeHash: locationHash,
      sourceContract: 'simulation', sourceRevision: sources[selector.id], epoch: 'simulation', checkpointId: 'simulation', proofRef: 'simulation',
      ...(item.correlationKey ? { caseCorrelationKey: item.correlationKey } : {}), gapFree: true as const, clockErrorMs: 0,
      lower: item.lowerMs, upper: item.upperMs, lowerInclusive: true, upperInclusive: true, watermark: item.upperMs };
  });
  return { tenantId: policy.tenantId, policyId: policy.policyId, policyRevision: policy.revision, policyHash: policyHash(policy), locationHash,
    sourceRevisions: sources, facts, completeness, orderProofs: simulation.ordering.map(item => ({ beforeOccurrenceId: item.beforeId,
      afterOccurrenceId: item.afterId, producerId: 'simulation', proofRef: 'simulation' })), retainedFactHashes: new Set(facts.map(fact => fact.payloadHash)) };
}
