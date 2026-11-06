import { CaseState, CoverageProofV1, PolicyCoverageProof, ExternalHistoricalCoverageProof, PolicyFact, LedgerEffectiveRootsProof, LedgerEffectiveRootsProofSchema, PredicateTransitionProof, Reason, ResponsePolicyV1, locationKey, policyHash } from './response-policy.contract';

export function durationSelectors(condition: ResponsePolicyV1['stages'][number]['condition']): string[] {
  if (condition.kind === 'duration') return [condition.selectorId];
  if (condition.kind !== 'expression') return [];
  const result: string[] = [], stack = [condition.root];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.kind === 'duration') result.push(node.selectorId);
    else if(node.kind==='event_delay'&&node.secondMinimumDurationMs!==undefined)result.push(node.secondSelectorId);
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

export function verifiedHistoricalCoverage(policy:ResponsePolicyV1,fact:PolicyFact,proof:ExternalHistoricalCoverageProof,now:number){
  const ref=fact.historicalCoverage;
  return !!ref&&fact.kind==='external_alert'&&['observed_interval','closed'].includes(fact.status)&&
    proof.tenantId===fact.tenantId&&proof.registryId===fact.registryId&&proof.factId===fact.id&&proof.factHash===policyHash(fact)&&
    ref.openingObservationId===proof.openingObservationId&&ref.openingCutHash===proof.openingCutHash&&
    ref.terminalObservationId===proof.terminalObservationId&&ref.terminalCutHash===proof.terminalCutHash&&ref.monitorRevision===proof.monitorRevision&&
    proof.positiveSince>=fact.firstSeenAt&&proof.positiveSince<=proof.confirmedThrough&&proof.confirmedThrough<=fact.occurredAt&&
    fact.occurredAt<=now&&proof.maxGapMs<=policy.maxGapMs&&proof.clockErrorMs<=policy.maxClockErrorMs&&
    fact.clockVerified&&!fact.simulation;
}
export function verifiedPolicyCoverage(policy:ResponsePolicyV1,fact:PolicyFact,proof:PolicyCoverageProof,now:number){
  if(fact.status==='observed_occurrence')return false;
  return proof.contractVersion==='alerts.response.historical-coverage-proof.v1'?verifiedHistoricalCoverage(policy,fact,proof,now):verifiedCoverage(policy,fact,proof,now);
}

export function evaluateResponsePolicy(policy: ResponsePolicyV1, original: CaseState, now: number,
  coverage: ReadonlyMap<string, PolicyCoverageProof> = new Map(), effectiveRoots: ReadonlyMap<string, LedgerEffectiveRootsProof> = new Map(),
  predicateProofs:ReadonlyMap<string,PredicateTransitionProof>=new Map()) {
  const state: CaseState = structuredClone(original);
  const reasons: Reason[] = [];
  const decisions: Array<{ stageId: string; factIds: string[]; reason: string; kind: 'stage' | 'reminder' }> = [];
  if (state.status !== 'active') return { state, reasons, decisions };
  if (now < policy.effectiveFrom || policy.effectiveUntil !== undefined && now >= policy.effectiveUntil) {
    state.dueAt = undefined; state.timerGeneration++; state.version++; state.updatedAt = now;
    return { state, reasons: [{ stageId: '*', state: 'unknown' as const, code: 'policy_not_effective', factIds: [] }], decisions };
  }
  const fresh = (fact: PolicyFact) => now - fact.occurredAt <= Math.min(policy.freshnessMs, policy.allowedLatenessMs);
  const transition=(fact:PolicyFact)=>{
    const ref=fact.predicateTransition,proof=predicateProofs.get(fact.id);
    if(!ref||!proof||!/^([a-f0-9]{64})$/.test(proof.evidenceHash)||proof.factId!==fact.id||proof.factHash!==policyHash(fact)||policyHash(proof.transition)!==policyHash(ref)||
      proof.originalSourceRoot!==fact.openingSourceId||!proof.roots.includes(proof.originalSourceRoot)||
      policyHash([...new Set(proof.roots)].sort())!==policyHash([...new Set(fact.roots)].sort())||ref.upperAt>now||
      now-ref.lowerAt>Math.min(policy.windowMs,policy.freshnessMs,policy.allowedLatenessMs)||
      ref.predicateIndex!==fact.predicateIndex)return null;return ref;
  };
  const candidates = (id: string) => state.facts.filter(fact => matches(policy, id, fact, now) && (!fact.predicateTransition || !!transition(fact))).sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id));
  const eventBounds=(fact:PolicyFact)=>{const sub=transition(fact);return sub?{lower:sub.lowerAt,upper:sub.upperAt}:
    {lower:fact.firstSeenAt-fact.clockErrorMs,upper:fact.firstSeenAt+fact.clockErrorMs};};
  const qualified=(fact:PolicyFact)=>fact.predicateTransition?!!transition(fact):fact.qualifiedAtOpen;
  const tooFar=(a:PolicyFact,b:PolicyFact,within:number)=>{if(!a.predicateTransition&&!b.predicateTransition)return Math.abs(a.occurredAt-b.occurredAt)>within;
    const left=eventBounds(a),right=eventBounds(b);return Math.max(Math.abs(left.lower-right.upper),Math.abs(left.upper-right.lower))>within;};
  const notOrdered=(a:PolicyFact,b:PolicyFact)=>a.predicateTransition||b.predicateTransition?eventBounds(a).upper>eventBounds(b).lower:a.occurredAt>b.occurredAt;
  const beforePrerequisite=(fact:PolicyFact,at:number)=>at>(fact.predicateTransition?eventBounds(fact).lower:fact.occurredAt);
  const due: number[] = [];
  // A source-bound opening may schedule a future evidence read; it never proves continuity.
  const scheduleUnknownDuration=(fact:PolicyFact,minimumMs:number)=>{
    if(fact.kind!=='rule'||fact.status!=='active'||!fact.predicateTrue||!fact.qualifiedAtOpen)return;
    const at=fact.firstSeenAt+fact.clockErrorMs+minimumMs;
    if(Number.isSafeInteger(at)&&at>now)due.push(at);
  };
  for (const stage of policy.stages) {
    if (stage.requires.some(id => !state.stages[id])) {
      reasons.push({ stageId: stage.id, state: 'not_matched', code: 'prerequisite_unmet', factIds: [] }); continue;
    }
    let selected: PolicyFact[] = [], code = 'no_qualifying_evidence';
    let unknown = false;
    const rootsFor=(fact:PolicyFact)=>{
      if(fact.kind!=='ledger_overdue'||fact.status!=='observed_occurrence')return fact.roots;
      const proof=LedgerEffectiveRootsProofSchema.safeParse(effectiveRoots.get(fact.id));
      if(!proof.success||proof.data.factId!==fact.id||proof.data.factHash!==policyHash(fact)||fact.roots.some(root=>!proof.data.roots.includes(root))){unknown=true;return null;}
      return proof.data.roots;
    };
    const sharedRoots=(a:PolicyFact,b:PolicyFact)=>{const left=rootsFor(a),right=rootsFor(b);return !left||!right||left.some(root=>right.includes(root));};
    const condition = stage.condition;
    if (condition.kind === 'duration') {
      const facts = candidates(condition.selectorId);
      for (const fact of facts) {
        const proof = coverage.get(fact.id);
        if (!proof || !verifiedPolicyCoverage(policy, fact, proof, now)) { unknown = true; code = 'certified_coverage_unavailable'; scheduleUnknownDuration(fact,condition.minimumMs); continue; }
        if (proof.confirmedThrough - proof.positiveSince >= condition.minimumMs && fresh(fact)) { selected = [fact]; code = 'continuous_duration'; break; }
        due.push(Math.max(now + 1, proof.positiveSince + condition.minimumMs));
      }
      if (!facts.length) { unknown = true; code = 'source_unknown'; }
    } else if (condition.kind === 'recurrences') {
      const facts = candidates(condition.selectorId);
      const unique = new Map(facts.filter(fact => !fact.predicateTransition && fact.qualifiedAtOpen && fact.status !== 'unknown').map(fact => [policyHash([fact.registryId, fact.sourceId, fact.episodeId]), fact]));
      const occurrences = [...unique.values()].filter(fact => !fact.predecessorEpisodeId ||
        fact.predecessorClosedAt !== undefined && fact.predecessorClosedAt <= fact.firstSeenAt || state.facts.some(previous =>
        previous.registryId === fact.registryId && previous.sourceId === fact.sourceId && previous.episodeId === fact.predecessorEpisodeId &&
        previous.status === 'closed' && previous.closedAt !== undefined && previous.closedAt <= fact.firstSeenAt));
      const openings = new Map(occurrences.map(fact => [policyHash([fact.registryId, fact.sourceId, fact.openingSourceId]), fact]));
      if (openings.size >= condition.minimum && [...openings.values()].some(fresh)) { selected = [...openings.values()].slice(0, condition.minimum); code = 'distinct_closed_reopened'; }
    } else if (condition.kind === 'occurrence') {
      const fact = candidates(condition.selectorId).find(fact => fresh(fact) && now - eventBounds(fact).upper <= policy.allowedLatenessMs &&
        qualified(fact) && fact.status !== 'unknown' &&
        (fact.kind !== 'ledger_overdue' || !!fact.taskPolicyRevision && !!fact.taskCycleId));
      if (fact) { selected = [fact]; code = 'independent_occurrence'; }
    } else if (condition.kind === 'corroboration') {
      let attempts = 0;
      const choose = (index: number, chosen: PolicyFact[]): boolean => {
        if (++attempts > 256) { unknown = true; code = 'bounded_evidence_search_exhausted'; return false; }
        if (index === condition.selectorIds.length) { selected = chosen; return true; }
        for (const fact of candidates(condition.selectorIds[index]).filter(fact => fresh(fact) && qualified(fact) && fact.status !== 'unknown')) {
          if (chosen.some(prior => prior.id === fact.id ||
            tooFar(prior,fact,condition.withinMs) ||
            condition.ordered && notOrdered(prior,fact) ||
            condition.independent && (prior.registryId === fact.registryId || sharedRoots(prior,fact)) ||
            prior.domainClass !== fact.domainClass && !policy.crossClassReasons.some(rule =>
              rule.classes.includes(prior.domainClass) && rule.classes.includes(fact.domainClass)))) continue;
          if (stage.requires.some(id => beforePrerequisite(fact,state.stages[id].at))) continue;
          if (choose(index + 1, [...chosen, fact])) return true;
        }
        return false;
      };
      if (choose(0, [])) code = 'independent_location_corroboration';
    } else {
      // Each alternative carries actual evidence; repeated updates to one occurrence cannot satisfy two leaves.
      let attempts = 0, exhausted = false;
      const spend = () => { if (++attempts > 256) { exhausted = true; unknown = true; code = 'bounded_evidence_search_exhausted'; return false; } return true; };
      const occurrence = (fact: PolicyFact) => {const sub=transition(fact);return policyHash(sub?[fact.registryId,fact.kind,fact.sourceId,fact.episodeId,sub.predicateIndex,sub.runGeneration]:[fact.registryId,fact.kind,fact.sourceId,fact.episodeId]);};
      const boundedOpening = (fact: PolicyFact) => Number.isSafeInteger(eventBounds(fact).lower)&&Number.isSafeInteger(eventBounds(fact).upper);
      const compatible = (left: PolicyFact[], right: PolicyFact[]) => left.every(a => right.every(b =>
        a.id !== b.id && occurrence(a) !== occurrence(b) &&
        (a.domainClass === b.domainClass || policy.crossClassReasons.some(rule => rule.classes.includes(a.domainClass) && rule.classes.includes(b.domainClass)))));
      type Node = typeof condition.root;
      type Option = { facts: PolicyFact[]; startLower: number; startUpper: number; endLower: number; endUpper: number };
      const point = (facts: PolicyFact[], at: number, error: number): Option => ({ facts,
        startLower: at - error, startUpper: at + error, endLower: at - error, endUpper: at + error });
      // A recurrence/corroboration qualifies at the latest distinct opening, not at a later update.
      const latestOpening = (facts: PolicyFact[]): Option => ({ facts,
        startLower: Math.max(...facts.map(fact => eventBounds(fact).lower)),
        startUpper: Math.max(...facts.map(fact => eventBounds(fact).upper)),
        endLower: Math.max(...facts.map(fact => eventBounds(fact).lower)),
        endUpper: Math.max(...facts.map(fact => eventBounds(fact).upper)) });
      const merge = (left: Option, right: Option): Option => ({ facts: [...left.facts, ...right.facts],
        startLower: Math.min(left.startLower, right.startLower), startUpper: Math.min(left.startUpper, right.startUpper),
        endLower: Math.max(left.endLower, right.endLower), endUpper: Math.max(left.endUpper, right.endUpper) });
      const options = (node: Node): Option[] => {
        if (!spend()) return [];
        if (node.kind === 'occurrence') {
          const result = candidates(node.selectorId).filter(fact => fresh(fact) &&
            now - eventBounds(fact).upper <= policy.allowedLatenessMs && qualified(fact) && fact.status !== 'unknown' && boundedOpening(fact) &&
            (fact.kind !== 'ledger_overdue' || !!fact.taskPolicyRevision && !!fact.taskCycleId))
            .map(fact => {const at=eventBounds(fact);return {facts:[fact],startLower:at.lower,startUpper:at.upper,endLower:at.lower,endUpper:at.upper};});
          if (!result.length) { unknown = true; code = 'source_unknown'; }
          return result;
        }
        if (node.kind === 'event_delay') {
          const eligible = (id: string) => candidates(id).filter(fact => fresh(fact) && qualified(fact) &&
            fact.status !== 'unknown' && now - eventBounds(fact).upper <= policy.allowedLatenessMs && boundedOpening(fact));
          const first = eligible(node.firstSelectorId), second = eligible(node.secondSelectorId), result: Option[] = [];
          if (!first.length || !second.length) { unknown = true; code = 'source_unknown'; }
          for (const a of first) for (const b of second) {
            if (!spend()) return [];
            if (!compatible([a], [b])) continue;
            // Later updates cannot move either original opening into the configured delay interval.
            const ba=eventBounds(a),bb=eventBounds(b),lower=bb.lower-ba.upper,upper=bb.upper-ba.lower;
            if (lower >= node.minDelayMs && upper <= node.maxDelayMs){
              let second:Option={facts:[b],startLower:bb.lower,startUpper:bb.upper,endLower:bb.lower,endUpper:bb.upper};
              if(node.secondMinimumDurationMs!==undefined){
                const proof=coverage.get(b.id);
                if(!proof||!verifiedPolicyCoverage(policy,b,proof,now)){unknown=true;code='certified_coverage_unavailable';scheduleUnknownDuration(b,node.secondMinimumDurationMs);continue;}
                if(proof.confirmedThrough-proof.positiveSince<node.secondMinimumDurationMs){
                  if(proof.contractVersion!=='alerts.response.historical-coverage-proof.v1')due.push(Math.max(now+1,proof.positiveSince+node.secondMinimumDurationMs));
                  continue;
                }
                const at=proof.positiveSince+node.secondMinimumDurationMs,error=proof.clockErrorMs+b.clockErrorMs;
                if(!Number.isSafeInteger(at-error)||!Number.isSafeInteger(at+error)){unknown=true;code='certified_coverage_unavailable';continue;}
                second=point([b],at,error);
              }
              result.push(merge({facts:[a],startLower:ba.lower,startUpper:ba.upper,endLower:ba.lower,endUpper:ba.upper},second));
            }else if (upper >= node.minDelayMs && lower <= node.maxDelayMs) { unknown = true; code = 'event_delay_unproven'; }
          }
          return result;
        }
        if (node.kind === 'duration') {
          const facts = candidates(node.selectorId), result: Option[] = [];
          if (!facts.length) { unknown = true; code = 'source_unknown'; }
          for (const fact of facts) {
            const proof = coverage.get(fact.id);
            if (!proof || !verifiedPolicyCoverage(policy, fact, proof, now)) { unknown = true; code = 'certified_coverage_unavailable'; scheduleUnknownDuration(fact,node.minimumMs); continue; }
            const qualifiedAt = proof.positiveSince + node.minimumMs, error = proof.clockErrorMs + fact.clockErrorMs;
            if (!Number.isSafeInteger(qualifiedAt - error) || !Number.isSafeInteger(qualifiedAt + error)) {
              unknown = true; code = 'certified_coverage_unavailable'; continue;
            }
            if (proof.confirmedThrough - proof.positiveSince >= node.minimumMs && fresh(fact))
              result.push(point([fact], qualifiedAt, error));
            else due.push(Math.max(now + 1, proof.positiveSince + node.minimumMs));
          }
          return result;
        }
        if (node.kind === 'recurrences') {
          const unique = new Map(candidates(node.selectorId).filter(fact => !fact.predicateTransition && fact.qualifiedAtOpen && fact.status !== 'unknown' && boundedOpening(fact))
            .map(fact => [policyHash([fact.registryId, fact.sourceId, fact.episodeId]), fact]));
          const occurrences = [...unique.values()].filter(fact => !fact.predecessorEpisodeId ||
            fact.predecessorClosedAt !== undefined && fact.predecessorClosedAt <= fact.firstSeenAt || state.facts.some(previous =>
              previous.registryId === fact.registryId && previous.sourceId === fact.sourceId && previous.episodeId === fact.predecessorEpisodeId &&
              previous.status === 'closed' && previous.closedAt !== undefined && previous.closedAt <= fact.firstSeenAt));
          const facts = [...new Map(occurrences.map(fact => [policyHash([fact.registryId, fact.sourceId, fact.openingSourceId]), fact])).values()];
          const result: Option[] = [];
          const choose = (start: number, chosen: PolicyFact[]) => {
            if (!spend()) return;
            if (chosen.length === node.minimum) { if (chosen.some(fresh)) result.push(latestOpening(chosen)); return; }
            for (let index = start; index < facts.length && !exhausted; index++)
              choose(index + 1, [...chosen, facts[index]]);
          };
          choose(0, []);
          if (!result.length && !exhausted) { unknown = true; code = 'source_unknown'; }
          return result;
        }
        if (node.kind === 'corroboration') {
          const result: Option[] = [];
          const choose = (index: number, chosen: PolicyFact[]) => {
            if (!spend()) return;
            if (index === node.selectorIds.length) { result.push(latestOpening(chosen)); return; }
            for (const fact of candidates(node.selectorIds[index]).filter(fact => fresh(fact) && qualified(fact) && fact.status !== 'unknown' && boundedOpening(fact))) {
              if (chosen.some(prior => prior.id === fact.id || occurrence(prior) === occurrence(fact) || tooFar(prior,fact,node.withinMs) ||
                node.ordered && notOrdered(prior,fact) ||
                node.independent && (prior.registryId === fact.registryId || sharedRoots(prior,fact)) ||
                prior.domainClass !== fact.domainClass && !policy.crossClassReasons.some(rule => rule.classes.includes(prior.domainClass) && rule.classes.includes(fact.domainClass)))) continue;
              if (stage.requires.some(id => beforePrerequisite(fact,state.stages[id].at))) continue;
              choose(index + 1, [...chosen, fact]); if (exhausted) break;
            }
          };
          choose(0, []);
          if (!result.length && !exhausted && node.selectorIds.some(id => !candidates(id).some(fact =>
            fresh(fact) && qualified(fact) && fact.status !== 'unknown' && boundedOpening(fact)))) {
            unknown = true; code = 'source_unknown';
          }
          return result;
        }
        if (node.kind === 'any') return node.children.flatMap(child => exhausted ? [] : options(child));
        let combined: Array<Option | null> = [null];
        for (const child of node.children) {
          const alternatives = options(child), next: Option[] = [];
          for (const prior of combined) for (const option of alternatives) {
            if (!spend()) break;
            if (prior && !compatible(prior.facts, option.facts)) continue;
            if (node.kind === 'sequence' && prior) {
              if (option.startLower <= prior.endUpper) {
                if (option.startUpper >= prior.endLower) { unknown = true; code = 'sequence_order_unproven'; }
                continue;
              }
              if (option.endUpper - prior.startLower > node.withinMs) {
                if (option.endLower - prior.startUpper <= node.withinMs) { unknown = true; code = 'sequence_window_unproven'; }
                continue;
              }
            }
            next.push(prior ? merge(prior, option) : option);
          }
          combined = next; if (!combined.length || exhausted) break;
        }
        return combined.filter((option): option is Option => option !== null);
      };
      const alternatives = options(condition.root).filter(option => !stage.requires.some(id => {
        const at = state.stages[id].at;
        if (at > option.startLower && at <= option.startUpper) { unknown = true; code = 'sequence_order_unproven'; }
        return at > option.startLower;
      }));
      if (!exhausted && alternatives.length) { selected = alternatives[0].facts; code = 'nested_condition'; }
    }
    reasons.push({ stageId: stage.id, state: selected.length ? 'qualified' : unknown ? 'unknown' : 'not_matched', code, factIds: selected.map(fact => fact.id) });
    const existing = state.stages[stage.id];
    if (selected.length && !existing) {
      state.stages[stage.id] = { at: Math.max(...selected.map(fact => fact.predicateTransition?eventBounds(fact).upper:fact.occurredAt)), factIds: selected.map(fact => fact.id), lastReminderAt: now };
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
