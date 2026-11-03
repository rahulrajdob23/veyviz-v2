import { CaseState, CoverageProofV1, PolicyFact, Reason, ResponsePolicyV1, locationKey, policyHash } from './response-policy.contract';

export function durationSelectors(condition: ResponsePolicyV1['stages'][number]['condition']): string[] {
  if (condition.kind === 'duration') return [condition.selectorId];
  if (condition.kind !== 'expression') return [];
  const result: string[] = [], stack = [condition.root];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.kind === 'duration') result.push(node.selectorId);
    else if (node.kind === 'all' || node.kind === 'any' || node.kind === 'sequence') stack.push(...node.children);
  }
  return result;
}

function matches(policy: ResponsePolicyV1, selectorId: string, fact: PolicyFact, now: number) {
  const selector = policy.selectors.find(item => item.id === selectorId)!;
  return fact.tenantId === policy.tenantId && locationKey(fact.location) === locationKey(policy.location) &&
    fact.location.revision === policy.location.revision &&
    fact.kind === selector.kind && fact.sourceId === selector.sourceId && selector.registryIds.includes(fact.registryId) &&
    fact.domainClass === selector.domainClass && (!selector.ruleRevisions || selector.ruleRevisions.includes(fact.ruleRevisionId ?? '')) &&
    (selector.predicateIndex === undefined || selector.predicateIndex === fact.predicateIndex) &&
    !fact.simulation && fact.clockVerified && fact.clockErrorMs <= policy.maxClockErrorMs &&
    fact.occurredAt <= now && now - fact.occurredAt <= policy.windowMs;
}

export function verifiedCoverage(policy: ResponsePolicyV1, fact: PolicyFact, proof: CoverageProofV1, now: number) {
  const cut = fact.checkpoint;
  return !!cut && proof.tenantId === fact.tenantId && proof.registryId === fact.registryId &&
    proof.ruleId === fact.sourceId && proof.ruleRevisionId === fact.ruleRevisionId && proof.episodeId === fact.episodeId &&
    proof.checkpointId === cut.id && proof.checkpointHash === cut.hash && proof.streamGeneration === cut.streamGeneration &&
    proof.decisionThrough === cut.decisionThrough && proof.runGeneration === cut.runGeneration && proof.predicateIndex === fact.predicateIndex &&
    proof.confirmedThrough <= fact.occurredAt && proof.positiveSince >= fact.firstSeenAt &&
    proof.verifiedAt <= now && proof.validUntil > now && proof.confirmedThrough <= now &&
    now - proof.confirmedThrough <= policy.freshnessMs && proof.maxGapMs <= policy.maxGapMs &&
    proof.clockErrorMs <= policy.maxClockErrorMs && fact.status === 'active' && fact.predicateTrue === true;
}

export function evaluateResponsePolicy(policy: ResponsePolicyV1, original: CaseState, now: number,
  coverage: ReadonlyMap<string, CoverageProofV1> = new Map()) {
  const state: CaseState = structuredClone(original);
  const reasons: Reason[] = [];
  const decisions: Array<{ stageId: string; factIds: string[]; reason: string; kind: 'stage' | 'reminder' }> = [];
  if (state.status !== 'active') return { state, reasons, decisions };
  if (now < policy.effectiveFrom || policy.effectiveUntil !== undefined && now >= policy.effectiveUntil) {
    state.dueAt = undefined; state.timerGeneration++; state.version++; state.updatedAt = now;
    return { state, reasons: [{ stageId: '*', state: 'unknown' as const, code: 'policy_not_effective', factIds: [] }], decisions };
  }
  const candidates = (id: string) => state.facts.filter(fact => matches(policy, id, fact, now)).sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id));
  const fresh = (fact: PolicyFact) => now - fact.occurredAt <= Math.min(policy.freshnessMs, policy.allowedLatenessMs);
  const due: number[] = [];
  for (const stage of policy.stages) {
    if (stage.requires.some(id => !state.stages[id])) {
      reasons.push({ stageId: stage.id, state: 'not_matched', code: 'prerequisite_unmet', factIds: [] }); continue;
    }
    let selected: PolicyFact[] = [], code = 'no_qualifying_evidence';
    let unknown = false;
    const condition = stage.condition;
    if (condition.kind === 'duration') {
      const facts = candidates(condition.selectorId);
      for (const fact of facts) {
        const proof = coverage.get(fact.id);
        if (!proof || !verifiedCoverage(policy, fact, proof, now)) { unknown = true; code = 'certified_coverage_unavailable'; continue; }
        if (proof.confirmedThrough - proof.positiveSince >= condition.minimumMs && fresh(fact)) { selected = [fact]; code = 'continuous_duration'; break; }
        due.push(Math.max(now + 1, proof.positiveSince + condition.minimumMs));
      }
      if (!facts.length) { unknown = true; code = 'source_unknown'; }
    } else if (condition.kind === 'recurrences') {
      const facts = candidates(condition.selectorId);
      const unique = new Map(facts.filter(fact => fact.qualifiedAtOpen && fact.status !== 'unknown').map(fact => [policyHash([fact.registryId, fact.sourceId, fact.episodeId]), fact]));
      const occurrences = [...unique.values()].filter(fact => !fact.predecessorEpisodeId ||
        fact.predecessorClosedAt !== undefined && fact.predecessorClosedAt <= fact.firstSeenAt || state.facts.some(previous =>
        previous.registryId === fact.registryId && previous.sourceId === fact.sourceId && previous.episodeId === fact.predecessorEpisodeId &&
        previous.status === 'closed' && previous.closedAt !== undefined && previous.closedAt <= fact.firstSeenAt));
      const openings = new Map(occurrences.map(fact => [policyHash([fact.registryId, fact.sourceId, fact.openingSourceId]), fact]));
      if (openings.size >= condition.minimum && [...openings.values()].some(fresh)) { selected = [...openings.values()].slice(0, condition.minimum); code = 'distinct_closed_reopened'; }
    } else if (condition.kind === 'occurrence') {
      const fact = candidates(condition.selectorId).find(fact => fresh(fact) && now - fact.firstSeenAt <= policy.allowedLatenessMs &&
        fact.qualifiedAtOpen && fact.status !== 'unknown' &&
        (fact.kind !== 'ledger_overdue' || !!fact.taskPolicyRevision && !!fact.taskCycleId));
      if (fact) { selected = [fact]; code = 'independent_occurrence'; }
    } else if (condition.kind === 'corroboration') {
      let attempts = 0;
      const choose = (index: number, chosen: PolicyFact[]): boolean => {
        if (++attempts > 256) { unknown = true; code = 'bounded_evidence_search_exhausted'; return false; }
        if (index === condition.selectorIds.length) { selected = chosen; return true; }
        for (const fact of candidates(condition.selectorIds[index]).filter(fact => fresh(fact) && fact.qualifiedAtOpen && fact.status !== 'unknown')) {
          if (chosen.some(prior => prior.id === fact.id ||
            Math.abs(prior.occurredAt - fact.occurredAt) > condition.withinMs ||
            condition.ordered && prior.occurredAt > fact.occurredAt ||
            condition.independent && (prior.registryId === fact.registryId || prior.roots.some(root => fact.roots.includes(root))) ||
            prior.domainClass !== fact.domainClass && !policy.crossClassReasons.some(rule =>
              rule.classes.includes(prior.domainClass) && rule.classes.includes(fact.domainClass)))) continue;
          if (stage.requires.some(id => state.stages[id].at > fact.occurredAt)) continue;
          if (choose(index + 1, [...chosen, fact])) return true;
        }
        return false;
      };
      if (choose(0, [])) code = 'independent_location_corroboration';
    } else {
      // Each alternative carries actual evidence; repeated updates to one occurrence cannot satisfy two leaves.
      let attempts = 0, exhausted = false;
      const spend = () => { if (++attempts > 256) { exhausted = true; unknown = true; code = 'bounded_evidence_search_exhausted'; return false; } return true; };
      const occurrence = (fact: PolicyFact) => policyHash([fact.registryId, fact.kind, fact.sourceId, fact.episodeId]);
      const compatible = (left: PolicyFact[], right: PolicyFact[]) => left.every(a => right.every(b =>
        a.id !== b.id && occurrence(a) !== occurrence(b) &&
        (a.domainClass === b.domainClass || policy.crossClassReasons.some(rule => rule.classes.includes(a.domainClass) && rule.classes.includes(b.domainClass)))));
      type Node = typeof condition.root;
      const options = (node: Node): PolicyFact[][] => {
        if (!spend()) return [];
        if (node.kind === 'occurrence') {
          const result = candidates(node.selectorId).filter(fact => fresh(fact) &&
            now - fact.firstSeenAt <= policy.allowedLatenessMs && fact.qualifiedAtOpen && fact.status !== 'unknown' &&
            (fact.kind !== 'ledger_overdue' || !!fact.taskPolicyRevision && !!fact.taskCycleId)).map(fact => [fact]);
          if (!result.length) { unknown = true; code = 'source_unknown'; }
          return result;
        }
        if (node.kind === 'duration') {
          const facts = candidates(node.selectorId), result: PolicyFact[][] = [];
          if (!facts.length) { unknown = true; code = 'source_unknown'; }
          for (const fact of facts) {
            const proof = coverage.get(fact.id);
            if (!proof || !verifiedCoverage(policy, fact, proof, now)) { unknown = true; code = 'certified_coverage_unavailable'; continue; }
            if (proof.confirmedThrough - proof.positiveSince >= node.minimumMs && fresh(fact)) result.push([fact]);
            else due.push(Math.max(now + 1, proof.positiveSince + node.minimumMs));
          }
          return result;
        }
        if (node.kind === 'recurrences') {
          const unique = new Map(candidates(node.selectorId).filter(fact => fact.qualifiedAtOpen && fact.status !== 'unknown')
            .map(fact => [policyHash([fact.registryId, fact.sourceId, fact.episodeId]), fact]));
          const occurrences = [...unique.values()].filter(fact => !fact.predecessorEpisodeId ||
            fact.predecessorClosedAt !== undefined && fact.predecessorClosedAt <= fact.firstSeenAt || state.facts.some(previous =>
              previous.registryId === fact.registryId && previous.sourceId === fact.sourceId && previous.episodeId === fact.predecessorEpisodeId &&
              previous.status === 'closed' && previous.closedAt !== undefined && previous.closedAt <= fact.firstSeenAt));
          const facts = [...new Map(occurrences.map(fact => [policyHash([fact.registryId, fact.sourceId, fact.openingSourceId]), fact])).values()];
          const result: PolicyFact[][] = [];
          const choose = (start: number, chosen: PolicyFact[]) => {
            if (!spend()) return;
            if (chosen.length === node.minimum) { if (chosen.some(fresh)) result.push(chosen); return; }
            for (let index = start; index < facts.length && !exhausted; index++)
              choose(index + 1, [...chosen, facts[index]]);
          };
          choose(0, []);
          if (!result.length && !exhausted) { unknown = true; code = 'source_unknown'; }
          return result;
        }
        if (node.kind === 'corroboration') {
          const result: PolicyFact[][] = [];
          const choose = (index: number, chosen: PolicyFact[]) => {
            if (!spend()) return;
            if (index === node.selectorIds.length) { result.push(chosen); return; }
            for (const fact of candidates(node.selectorIds[index]).filter(fact => fresh(fact) && fact.qualifiedAtOpen && fact.status !== 'unknown')) {
              if (chosen.some(prior => prior.id === fact.id || occurrence(prior) === occurrence(fact) || Math.abs(prior.occurredAt - fact.occurredAt) > node.withinMs ||
                node.ordered && prior.occurredAt > fact.occurredAt ||
                node.independent && (prior.registryId === fact.registryId || prior.roots.some(root => fact.roots.includes(root))) ||
                prior.domainClass !== fact.domainClass && !policy.crossClassReasons.some(rule => rule.classes.includes(prior.domainClass) && rule.classes.includes(fact.domainClass)))) continue;
              if (stage.requires.some(id => state.stages[id].at > fact.occurredAt)) continue;
              choose(index + 1, [...chosen, fact]); if (exhausted) break;
            }
          };
          choose(0, []); return result;
        }
        if (node.kind === 'any') return node.children.flatMap(child => exhausted ? [] : options(child));
        let combined: PolicyFact[][] = [[]];
        for (const child of node.children) {
          const alternatives = options(child), next: PolicyFact[][] = [];
          for (const prior of combined) for (const option of alternatives) {
            if (!spend()) break;
            if (!compatible(prior, option)) continue;
            if (node.kind === 'sequence' && prior.length && (Math.min(...option.map(f => f.occurredAt)) <= Math.max(...prior.map(f => f.occurredAt)) ||
              Math.max(...option.map(f => f.occurredAt)) - Math.min(...prior.map(f => f.occurredAt)) > node.withinMs)) continue;
            next.push([...prior, ...option]);
          }
          combined = next; if (!combined.length || exhausted) break;
        }
        return combined;
      };
      const alternatives = options(condition.root).filter(facts => !stage.requires.some(id => facts.some(fact => state.stages[id].at > fact.occurredAt)));
      if (!exhausted && alternatives.length) { selected = alternatives[0]; code = 'nested_condition'; }
    }
    reasons.push({ stageId: stage.id, state: selected.length ? 'qualified' : unknown ? 'unknown' : 'not_matched', code, factIds: selected.map(fact => fact.id) });
    const existing = state.stages[stage.id];
    if (selected.length && !existing) {
      state.stages[stage.id] = { at: Math.max(...selected.map(fact => fact.occurredAt)), factIds: selected.map(fact => fact.id), lastReminderAt: now };
      decisions.push({ stageId: stage.id, factIds: selected.map(fact => fact.id), reason: code, kind: 'stage' });
      if (stage.reminderMs && !(state.acknowledged && policy.acknowledgement === 'stop_reminders')) due.push(now + stage.reminderMs);
    } else if (selected.length && existing && stage.reminderMs && !(state.acknowledged && policy.acknowledgement === 'stop_reminders')) {
      if (now >= existing.lastReminderAt + stage.reminderMs) {
        existing.lastReminderAt = now;
        decisions.push({ stageId: stage.id, factIds: selected.map(fact => fact.id), reason: code, kind: 'reminder' });
      }
      due.push(existing.lastReminderAt + stage.reminderMs);
    }
  }
  for (const fact of state.facts) if (fact.status === 'active' && fact.occurredAt + policy.freshnessMs >= now)
    due.push(fact.occurredAt + policy.freshnessMs + 1);
  if (policy.clear === 'all_closed_after_window' && state.facts.length && state.facts.every(fact => fact.status === 'closed')) {
    const clearAt = Math.max(...state.facts.map(fact => fact.closedAt!)) + policy.windowMs;
    if (now >= clearAt) { state.status = 'closed'; state.closedAt = now; }
    else due.push(clearAt);
  }
  // A due owner readback uses the published freshness budget; no invented continuity grace.
  if (policy.stages.some(stage => durationSelectors(stage.condition).length > 0) && reasons.some(reason => reason.state === 'unknown'))
    due.push(now + policy.freshnessMs);
  state.dueAt = state.status === 'active' && due.length ? Math.min(...due.filter(at => at > now)) : undefined;
  if (!Number.isFinite(state.dueAt)) state.dueAt = undefined;
  state.timerGeneration++;
  state.version++;
  state.updatedAt = now;
  return { state, reasons, decisions };
}

export function visibleCase(state: CaseState, allowedRegistryIds: ReadonlySet<string>) {
  // A hidden prerequisite would leak through derived severity/counts even if its name were removed.
  if (state.registryIds.some(id => !allowedRegistryIds.has(id)) || state.facts.some(fact => !allowedRegistryIds.has(fact.registryId))) return null;
  return structuredClone(state);
}
