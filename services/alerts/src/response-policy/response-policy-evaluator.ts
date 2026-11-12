import { CaseState, CoverageProofV1, PolicyCoverageProof, ExternalHistoricalCoverageProof, PolicyFact, LedgerEffectiveRootsProof, LedgerEffectiveRootsProofSchema, PredicateTransitionProof, Reason, ResponsePolicyV1, locationKey, policyHash, ref } from './response-policy.contract';
import type {ResponseV2SimulatedGrantRef} from './response-policy.contract';
import type {ResponseConditionNodeV2,ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';

// Internal owner-supplied evidence only. These shapes do not authorize a sender or UI to assert proof.
export type ResponseV2TimeBounds = { lower: number; upper: number };
export type ResponseV2OwnerFact = {
  id: string; payloadHash: string; selectorId: string; occurrenceId: string; tenantId: string; registryId: string;
  locationHash: string; sourceId: string; sourceKind: 'rule'|'alert_type'|'external_alert'|'ledger_overdue'; sourceRevision: string; domainClass: ResponsePolicyV2['selectors'][number]['domainClass'];
  ruleRevisionId?:string; predicateIndex?:number;
  entityKey?: string; caseCorrelationKey?: string; producerId?:string;
  onset: ResponseV2TimeBounds | null; kind: 'point' | 'state';
  stateCoverage?: { through: number; throughInclusive: boolean; proofRef: string };
};
export type ResponseV2Completeness = {
  selectorId: string; sourceId: string; registryId: string; scopeHash: string; sourceContract: string; sourceRevision: string; epoch: string; checkpointId: string; proofRef: string;
  entityKey?:string; caseCorrelationKey?:string;
  gapFree: true; clockErrorMs: number; origin?:'simulated'; observedNowLowerAt?:number; simulatedGrantRef?:ResponseV2SimulatedGrantRef;
  lower: number; upper: number; lowerInclusive: boolean; upperInclusive: boolean; watermark: number;
};
export type ResponseV2OrderProof = { beforeOccurrenceId: string; afterOccurrenceId: string; producerId:string; proofRef: string };
export type ResponseV2Witness = {path:string;nodePaths:string[];factIds:string[];factHashes:string[];coverageOrigin?:'simulated';simulatedGrantRefs?:ResponseV2SimulatedGrantRef[]} &
  ({start:ResponseV2TimeBounds;completion:ResponseV2TimeBounds;timeKind?:never;decisionAt?:never}|
   {start:null;completion:null;timeKind:'unknown';decisionAt:number});
export type ResponseV2Progress = {
  version: 2; policyRevision: number; policyHash: string;
  acceptedFacts: Array<{id:string;payloadHash:string}>;
  contestedStages:string[];
  committedStages: Record<string, ResponseV2Witness>;
  absenceDeadlines: Array<{ path: string; stageId:string; missingSelectorId:string; triggerId: string; triggerHash: string; lower: number; upper: number; dueAt: number; finalized?:boolean }>;
};
export type ResponseV2OwnerContext = {
  tenantId: string; policyId: string; policyRevision: number; policyHash: string; locationHash: string;
  sourceRevisions:Readonly<Record<string,string>>;
  facts: readonly ResponseV2OwnerFact[]; completeness: readonly ResponseV2Completeness[];
  orderProofs: readonly ResponseV2OrderProof[]; retainedFactHashes: ReadonlySet<string>;
  nextEvidenceRetryAt?:number;
};

/** Union coverage is sufficient only when every adjoining boundary is covered. */
function v2CompleteInterval(proofs: readonly ResponseV2Completeness[], lower: number, upper: number): boolean {
  const ordered = [...proofs].filter(p => p.gapFree && p.proofRef && p.checkpointId && p.sourceContract && p.sourceRevision &&
    Number.isSafeInteger(p.lower) && Number.isSafeInteger(p.upper) && p.lower <= p.upper &&
    Number.isSafeInteger(p.watermark) && p.watermark >= upper && Number.isSafeInteger(p.clockErrorMs) && p.clockErrorMs >= 0)
    .sort((a,b)=>a.lower-b.lower||b.upper-a.upper);
  let through=lower, covered=false, inclusive=false;
  for(const proof of ordered){
    if(!covered){if(proof.upper<lower||proof.upper===lower&&!proof.upperInclusive||proof.lower>lower||proof.lower===lower&&!proof.lowerInclusive)continue;covered=true;through=proof.upper;inclusive=proof.upperInclusive;}
    else {
      if(proof.lower>through||proof.lower===through&&!inclusive&&!proof.lowerInclusive)break;
      if(proof.upper>through){through=proof.upper;inclusive=proof.upperInclusive;}
      else if(proof.upper===through)inclusive=inclusive||proof.upperInclusive;
    }
    if(through>upper||through===upper&&inclusive)return true;
  }
  return false;
}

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

function evaluateResponsePolicyV1(policy: ResponsePolicyV1, original: CaseState, now: number,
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

export type ResponseV2CaseState = CaseState & {v2?: ResponseV2Progress};

export function evaluateResponsePolicy(policy:ResponsePolicyV2,original:ResponseV2CaseState,now:number,
  context:ResponseV2OwnerContext):{state:ResponseV2CaseState;reasons:Reason[];decisions:Array<{stageId:string;factIds:string[];reason:string;kind:'stage'|'reminder'}>};
export function evaluateResponsePolicy(policy:ResponsePolicyV1,original:CaseState,now:number,
  coverage?:ReadonlyMap<string,PolicyCoverageProof>,effectiveRoots?:ReadonlyMap<string,LedgerEffectiveRootsProof>,
  predicateProofs?:ReadonlyMap<string,PredicateTransitionProof>):ReturnType<typeof evaluateResponsePolicyV1>;
export function evaluateResponsePolicy(policy:ResponsePolicyV1|ResponsePolicyV2,original:ResponseV2CaseState,now:number,
  fourth?:ReadonlyMap<string,PolicyCoverageProof>|ResponseV2OwnerContext,effectiveRoots?:ReadonlyMap<string,LedgerEffectiveRootsProof>,
  predicateProofs?:ReadonlyMap<string,PredicateTransitionProof>){
  if(policy.schemaVersion==='responsePolicyV1')return evaluateResponsePolicyV1(policy,original,now,fourth as ReadonlyMap<string,PolicyCoverageProof>|undefined,effectiveRoots,predicateProofs);
  return evaluateResponsePolicyV2(policy,original,now,fourth as ResponseV2OwnerContext);
}

function evaluateResponsePolicyV2(policy:ResponsePolicyV2,original:ResponseV2CaseState,now:number,context:ResponseV2OwnerContext){
  const state=structuredClone(original),reasons:Reason[]=[],decisions:Array<{stageId:string;factIds:string[];reason:string;kind:'stage'|'reminder'}>=[];
  if(state.status!=='active')return {state,reasons,decisions};
  const unavailable=(code:string)=>({state:structuredClone(original),reasons:[{stageId:'*',state:'unknown' as const,code,factIds:[]}],decisions:[]});
  if(!context||context.tenantId!==policy.tenantId||context.policyId!==policy.policyId||context.policyRevision!==policy.revision||
    context.policyHash!==policyHash(policy)||context.locationHash!==locationKey(policy.location)||!Number.isSafeInteger(now)||
    state.tenantId!==policy.tenantId||state.policyId!==policy.policyId||state.revision!==policy.revision||state.locationKey!==context.locationHash||
    !context.sourceRevisions||policy.selectors.some(selector=>!context.sourceRevisions[selector.id]||selector.sourceRevision!==undefined&&selector.sourceRevision!==context.sourceRevisions[selector.id])||
    !Number.isSafeInteger(state.version)||state.version<0||state.version>=Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(state.timerGeneration)||state.timerGeneration<0||state.timerGeneration>=Number.MAX_SAFE_INTEGER||
    !Array.isArray(context.facts)||!Array.isArray(context.completeness)||!Array.isArray(context.orderProofs)||typeof context.retainedFactHashes?.has!=='function')return unavailable('owner_context_unavailable');
  if(state.openedAt<policy.effectiveFrom||policy.effectiveUntil!==undefined&&state.openedAt>=policy.effectiveUntil)return unavailable('policy_not_effective');
  if(context.facts.length>256||context.completeness.length>256||context.orderProofs.length>256)return unavailable('bounded_evidence_search_exhausted');
  const prior=state.v2;
  if(prior&&(prior.version!==2||prior.policyRevision!==policy.revision||prior.policyHash!==context.policyHash))return unavailable('pinned_policy_unavailable');
  if(prior&&(!prior.committedStages||typeof prior.committedStages!=='object'||Array.isArray(prior.committedStages)||!Array.isArray(prior.absenceDeadlines)))return unavailable('pinned_progress_unavailable');
  if(!prior&&Object.keys(state.stages).length)return unavailable('pinned_progress_unavailable');
  if(prior&&policyHash(Object.keys(state.stages).sort())!==policyHash(Object.keys(prior.committedStages).sort()))return unavailable('pinned_progress_unavailable');
  const byId=new Map<string,ResponseV2OwnerFact>(),occurrences=new Map<string,string>();
  const occurrenceKey=(fact:ResponseV2OwnerFact)=>policyHash([fact.registryId,fact.sourceId,fact.occurrenceId]);
  for(const fact of context.facts){
    const selector=policy.selectors.find(s=>s.id===fact.selectorId);
    if(!selector||fact.tenantId!==policy.tenantId||fact.locationHash!==context.locationHash||fact.sourceId!==selector.sourceId||fact.sourceKind!==selector.kind||!fact.sourceRevision||
      fact.domainClass!==selector.domainClass||!selector.registryIds.includes(fact.registryId)||!state.registryIds.includes(fact.registryId)||
      context.sourceRevisions[selector.id]!==fact.sourceRevision||
      selector.ruleRevisions!==undefined&&(!fact.ruleRevisionId||!selector.ruleRevisions.includes(fact.ruleRevisionId))||
      selector.predicateIndex!==undefined&&selector.predicateIndex!==fact.predicateIndex||
      !ref.safeParse(fact.id).success||!ref.safeParse(fact.occurrenceId).success||!/^[a-f0-9]{64}$/.test(fact.payloadHash)||
      fact.entityKey!==undefined&&!ref.safeParse(fact.entityKey).success||fact.caseCorrelationKey!==undefined&&!ref.safeParse(fact.caseCorrelationKey).success||fact.producerId!==undefined&&!ref.safeParse(fact.producerId).success||
      fact.onset===null&&fact.kind!=='point'||fact.onset!==null&&(!Number.isSafeInteger(fact.onset.lower)||!Number.isSafeInteger(fact.onset.upper)||
      fact.onset.lower<0||fact.onset.lower>fact.onset.upper||fact.onset.upper>now)||!['point','state'].includes(fact.kind))return unavailable('owner_evidence_unavailable');
    const old=byId.get(fact.id);if(old&&policyHash(old)!==policyHash(fact))return unavailable('conflicting_evidence');byId.set(fact.id,fact);
    const occurrence=occurrenceKey(fact),oldHash=occurrences.get(occurrence);
    if(oldHash&&oldHash!==fact.payloadHash)return unavailable('conflicting_evidence');occurrences.set(occurrence,fact.payloadHash);
  }
  for(const key of ['entityKey','caseCorrelationKey'] as const){const values=[...byId.values()].map(f=>f[key]);
    if(values.some(Boolean)&&values.some(value=>!value))return unavailable('correlation_unavailable');
    if(new Set(values.filter(Boolean)).size>1)return unavailable('correlation_unavailable');}
  if([...byId.values()].some(f=>!context.retainedFactHashes.has(f.payloadHash)))return unavailable('evidence_unavailable');
  if(prior&&(!Array.isArray(prior.acceptedFacts)||!Array.isArray(prior.contestedStages)))return unavailable('pinned_progress_unavailable');
  const priorAcceptedIds=new Set(prior?.acceptedFacts.map(item=>item.id)??[]);
  if(prior)for(const item of prior.acceptedFacts){if(!context.retainedFactHashes.has(item.payloadHash)||byId.get(item.id)?.payloadHash!==item.payloadHash)return unavailable('evidence_unavailable');}
  if(prior)for(const deadline of prior.absenceDeadlines){
    if(!context.retainedFactHashes.has(deadline.triggerHash)||byId.get(deadline.triggerId)?.payloadHash!==deadline.triggerHash)return unavailable('evidence_unavailable');
  }
  if(prior)for(const w of Object.values(prior.committedStages)){if(!Array.isArray(w.factIds)||!Array.isArray(w.factHashes)||!Array.isArray(w.nodePaths)||w.factIds.length!==w.factHashes.length||w.factIds.length!==w.nodePaths.length)return unavailable('pinned_progress_unavailable');for(let i=0;i<w.factIds.length;i++){
    if(!context.retainedFactHashes.has(w.factHashes[i])||byId.get(w.factIds[i])?.payloadHash!==w.factHashes[i])return unavailable('evidence_unavailable');
  }}
  const contested=new Set<string>(prior?.contestedStages??[]);
  if(prior)for(const deadline of prior.absenceDeadlines.filter(d=>d.finalized)){
    const trigger=byId.get(deadline.triggerId);if(!trigger)return unavailable('evidence_unavailable');
    if([...byId.values()].some(f=>f.selectorId===deadline.missingSelectorId&&occurrenceKey(f)!==occurrenceKey(trigger)&&
      !priorAcceptedIds.has(f.id)&&(!f.onset||!trigger.onset||f.onset.upper>=trigger.onset.lower&&f.onset.lower<=deadline.upper)))contested.add(deadline.stageId);
  }
  const progress:ResponseV2Progress=prior??{version:2,policyRevision:policy.revision,policyHash:context.policyHash,acceptedFacts:[],contestedStages:[],committedStages:{},absenceDeadlines:[]};
  progress.contestedStages=[...contested].sort();
  progress.acceptedFacts=[...byId.values()].map(f=>({id:f.id,payloadHash:f.payloadHash})).sort((a,b)=>a.id.localeCompare(b.id));
  type Option={facts:ResponseV2OwnerFact[];nodePaths:string[];absences:string[];simulatedCoverage:boolean;simulatedGrantRefs:ResponseV2SimulatedGrantRef[];start:ResponseV2TimeBounds|null;completion:ResponseV2TimeBounds|null;path:string};
  let searches=0,exhausted=false,progressInvalid=false,unknown='source_unknown',absenceAttempts=0,absencePrevented=0;const due:number[]=[];
  let currentStageId='';
  const spend=()=>{if(++searches>256){exhausted=true;unknown='bounded_evidence_search_exhausted';return false;}return true;};
  const add=(a:number,b:number)=>{const n=a+b;return Number.isSafeInteger(n)&&n>=0?n:null;};
  const point=(f:ResponseV2OwnerFact,path:string):Option=>({facts:[f],nodePaths:[path],absences:[],simulatedCoverage:false,simulatedGrantRefs:[],start:f.onset,completion:f.onset,path});
  const combine=(parts:Option[],path:string):Option=>({facts:parts.flatMap(p=>p.facts),nodePaths:parts.flatMap(p=>p.nodePaths),absences:parts.flatMap(p=>p.absences),simulatedCoverage:parts.some(p=>p.simulatedCoverage),simulatedGrantRefs:parts.flatMap(p=>p.simulatedGrantRefs),path,
    start:parts.some(p=>!p.start)?null:{lower:Math.min(...parts.map(p=>p.start!.lower)),upper:Math.min(...parts.map(p=>p.start!.upper))},
    completion:parts.some(p=>!p.completion)?null:{lower:Math.max(...parts.map(p=>p.completion!.lower)),upper:Math.max(...parts.map(p=>p.completion!.upper))}});
  const compatible=(parts:Option[])=>{
    const facts=parts.flatMap(p=>p.facts);
    for(let i=0;i<facts.length;i++)for(let j=i+1;j<facts.length;j++)if(facts[i].domainClass!==facts[j].domainClass&&
      !policy.crossClassReasons.some(rule=>rule.classes.includes(facts[i].domainClass)&&rule.classes.includes(facts[j].domainClass)))return false;
    for(const key of ['entityKey','caseCorrelationKey'] as const){const values=facts.map(f=>f[key]);
      if(values.some(Boolean)&&values.some(v=>!v)){unknown='correlation_unavailable';return false;}
      if(new Set(values.filter(Boolean)).size>1)return false;}
    return true;
  };
  const factOptions=(id:string,path:string)=>[...byId.values()].filter(f=>f.selectorId===id).sort((a,b)=>a.occurrenceId.localeCompare(b.occurrenceId)||a.id.localeCompare(b.id)).map(f=>point(f,path));
  const options=(node:ResponseConditionNodeV2,path:string):Option[]=>{
    if(!spend())return [];
    if(node.kind==='occurrence')return factOptions(node.selectorId,path);
    if(node.kind==='duration')return factOptions(node.selectorId,path).flatMap(option=>{
      const f=option.facts[0],proof=f.stateCoverage;if(!f.onset){unknown='source_time_unavailable';return [];}
      const duration=node.timing.kind==='active_for'?node.timing.durationMs:0,lower=add(f.onset.lower,duration),upper=add(f.onset.upper,duration);
      if(lower===null||upper===null){unknown='time_unrepresentable';return [];}
      if(f.kind!=='state'||!proof?.proofRef||!Number.isSafeInteger(proof.through)||proof.through>now) {if(f.kind==='state'&&upper>now)due.push(upper);unknown='certified_coverage_unavailable';return [];}
      if(proof.through<upper||proof.through===upper&&!proof.throughInclusive){if(upper>now)due.push(upper);unknown='certified_coverage_unavailable';return [];}
      return [{...option,completion:{lower,upper}}];
    });
    if(node.kind==='absence')return factOptions(node.triggerSelectorId,path).flatMap(option=>{
      absenceAttempts++;
      if(node.timing.kind==='unrestricted'){unknown='absence_deadline_unrestricted';return [];}
      const f=option.facts[0];if(!f.onset){unknown='source_time_unavailable';return [];}
      const lower=add(f.onset.lower,node.timing.durationMs),upper=add(f.onset.upper,node.timing.durationMs);
      const at=upper===null?null:add(upper,policy.allowedLatenessMs);
      if(lower===null||upper===null||at===null){unknown='time_unrepresentable';return [];}
      const existing=progress.absenceDeadlines.find(d=>d.path===path&&d.triggerId===f.id&&d.triggerHash===f.payloadHash);
      if(existing&&(existing.stageId!==currentStageId||existing.missingSelectorId!==node.missingSelectorId||existing.lower!==lower||existing.upper!==upper||existing.dueAt!==at)){progressInvalid=true;return [];}
      if(!existing){
        if(progress.absenceDeadlines.length>=256){exhausted=true;unknown='bounded_evidence_search_exhausted';return [];}
        progress.absenceDeadlines.push({path,stageId:currentStageId,missingSelectorId:node.missingSelectorId,triggerId:f.id,triggerHash:f.payloadHash,lower,upper,dueAt:at});
      }
      const other=factOptions(node.missingSelectorId,path).map(x=>x.facts[0]).filter(b=>occurrenceKey(b)!==occurrenceKey(f));
      if(other.some(b=>b.onset&&b.onset.lower>=f.onset!.upper&&b.onset.upper<=lower)){absencePrevented++;unknown='absence_prevented';return [];}
      if(other.some(b=>!b.onset||b.onset.upper>=f.onset!.lower&&b.onset.lower<=upper)){unknown='absence_order_unproven';return [];}
      if(now<at){due.push(at);unknown='absence_pending';return [];}
      const source=policy.selectors.find(selector=>selector.id===node.missingSelectorId);
      const proofs=context.completeness.filter(p=>p.selectorId===node.missingSelectorId&&p.sourceId===source?.sourceId&&p.scopeHash===context.locationHash&&
        p.entityKey===f.entityKey&&p.caseCorrelationKey===f.caseCorrelationKey&&p.epoch&&p.watermark<=now&&p.clockErrorMs<=policy.maxClockErrorMs&&
        (p.origin!=='simulated'||Number.isSafeInteger(p.observedNowLowerAt)&&p.observedNowLowerAt!>=at)&&p.sourceRevision===context.sourceRevisions[node.missingSelectorId]);
      let simulatedCoverage=option.simulatedCoverage;const simulatedGrantRefs=[...option.simulatedGrantRefs];
      const complete=source?.registryIds.every(registryId=>{const groups=new Map<string,ResponseV2Completeness[]>();for(const p of proofs.filter(proof=>proof.registryId===registryId)){if(p.origin==='simulated'&&(!p.simulatedGrantRef||p.simulatedGrantRef.tenantId!==context.tenantId||p.simulatedGrantRef.registryId!==registryId||p.simulatedGrantRef.checkpointDigest!==p.proofRef))continue;const key=policyHash([p.sourceContract,p.sourceRevision,p.epoch,p.origin??null]);groups.set(key,[...(groups.get(key)??[]),p]);}const matched=[...groups.values()].find(group=>v2CompleteInterval(group,f.onset!.lower,upper));if(matched?.some(proof=>proof.origin==='simulated')){simulatedCoverage=true;for(const proof of matched)if(proof.simulatedGrantRef)simulatedGrantRefs.push(proof.simulatedGrantRef);}return !!matched;});
      if(!complete){if(Number.isSafeInteger(context.nextEvidenceRetryAt)&&context.nextEvidenceRetryAt!>now)due.push(context.nextEvidenceRetryAt!);unknown='negative_completeness_unavailable';return [];}
      return [{...option,simulatedCoverage,simulatedGrantRefs,absences:[policyHash([path,f.id,f.payloadHash])],completion:{lower,upper}}];
    });
    if(node.kind==='overlapping_states'){
      const choices=node.selectorIds.map((id,i)=>factOptions(id,`${path}.${i}`).filter(p=>p.facts[0].kind==='state'));
      return combinations(choices,path).filter(option=>{
        const facts=option.facts,proofs=facts.map(f=>f.stateCoverage);if(proofs.some(p=>!p?.proofRef||!Number.isSafeInteger(p.through)||p.through>now)){unknown='certified_coverage_unavailable';return false;}
        if(facts.some(f=>!f.onset)){unknown='source_time_unavailable';return false;}
        const lower=Math.max(...facts.map(f=>f.onset!.lower)),upper=Math.max(...facts.map(f=>f.onset!.upper));
        if(proofs.some(p=>p!.through<upper||p!.through===upper&&!p!.throughInclusive)){unknown='state_overlap_unproven';return false;}
        if(node.timing.kind==='within'&&Math.max(...facts.map(f=>f.onset!.upper))-Math.min(...facts.map(f=>f.onset!.lower))>node.timing.durationMs){unknown='overlap_window_unproven';return false;}
        option.start={lower,upper};option.completion={lower,upper};return true;
      });
    }
    if(node.kind==='recurrences'){
      const facts=factOptions(node.selectorId,path),groups:Option[][]=[];
      const choose=(start:number,chosen:Option[])=>{if(!spend())return;if(chosen.length===node.minimum){groups.push(chosen);return;}for(let i=start;i<facts.length&&!exhausted;i++)choose(i+1,[...chosen,facts[i]]);};choose(0,[]);
      return groups.filter(parts=>compatible(parts)&&parts.every(part=>part.start&&part.completion)&&new Set(parts.flatMap(part=>part.facts.map(occurrenceKey))).size===parts.flatMap(part=>part.facts).length).map(parts=>combine(parts,path)).filter(o=>node.timing.kind==='unrestricted'||o.completion!.upper-Math.min(...o.facts.map(f=>f.onset!.lower))<=node.timing.durationMs);
    }
    if(node.kind==='any')return node.children.flatMap((child,i)=>options(child,`${path}.${i}`));
    const choices=node.children.map((child,i)=>options(child,`${path}.${i}`));
    const result:Option[]=[];const visit=(index:number,parts:Option[])=>{
      if(!spend())return;if(index===choices.length){if(!compatible(parts))return;
        if(parts.some(part=>!part.start||!part.completion)&&parts.some(part=>part.facts.some(f=>f.kind!=='point'))){unknown='source_time_unavailable';return;}
        if(node.kind==='sequence'){
          if(parts.some(part=>!part.start||!part.completion)){unknown='source_time_unavailable';return;}
          for(let i=1;i<parts.length;i++){const a=parts[i-1],b=parts[i];const equal=a.completion!.lower===a.completion!.upper&&a.completion!.upper===b.start!.lower&&b.start!.lower===b.start!.upper;
            if(a.facts.some(x=>b.facts.some(y=>occurrenceKey(x)===occurrenceKey(y)))){unknown='sequence_order_unproven';return;}
            const proved=equal&&a.facts.length===1&&b.facts.length===1&&a.facts[0].kind==='point'&&b.facts[0].kind==='point'&&
              !!a.facts[0].producerId&&a.facts[0].producerId===b.facts[0].producerId&&a.facts[0].sourceId===b.facts[0].sourceId&&a.facts[0].registryId===b.facts[0].registryId&&context.orderProofs.some(p=>p.proofRef&&p.producerId===a.facts[0].producerId&&p.beforeOccurrenceId===a.facts[0].occurrenceId&&p.afterOccurrenceId===b.facts[0].occurrenceId);
            if(a.completion!.upper>=b.start!.lower&&!proved){unknown='sequence_order_unproven';return;}}
          const first=parts[0].completion!,last=parts[parts.length-1].start!;
          if(node.timing.kind==='within'&&last.upper-first.lower>node.timing.durationMs){unknown='sequence_window_unproven';return;}
          if(node.timing.kind==='after_at_least'&&last.lower-first.upper<node.timing.durationMs){unknown='sequence_delay_unproven';return;}
        }else if(node.timing.kind==='within'&&(parts.some(p=>!p.completion)||Math.max(...parts.map(p=>p.completion!.upper))-Math.min(...parts.map(p=>p.completion!.lower))>node.timing.durationMs)){unknown='all_window_unproven';return;}
        result.push(combine(parts,path));return;}
      for(const choice of choices[index]){visit(index+1,[...parts,choice]);if(exhausted)return;}
    };visit(0,[]);return result;
  };
  function combinations(choices:Option[][],path:string){const result:Option[]=[];const visit=(i:number,parts:Option[])=>{if(!spend())return;if(i===choices.length){if(compatible(parts))result.push(combine(parts,path));return;}for(const o of choices[i])visit(i+1,[...parts,o]);};visit(0,[]);return result;}
  const dedupeIds=(ids:string[])=>[...new Set(ids)];
  const blockedStages=new Set(contested);
  for(const stage of policy.stages){
    currentStageId=stage.id;
    unknown='source_unknown';absenceAttempts=0;absencePrevented=0;
    if(stage.requires.some(id=>blockedStages.has(id))){blockedStages.add(stage.id);reasons.push({stageId:stage.id,state:'unknown',code:'contested_prerequisite',factIds:[]});continue;}
    if(progress.committedStages[stage.id]){
      const committed=progress.committedStages[stage.id],existing=state.stages[stage.id];
      const committedFactIds=dedupeIds(committed.factIds);
      if(!existing||existing.at!==(committed.completion?.upper??committed.decisionAt)||policyHash(existing.factIds)!==policyHash(committedFactIds))return unavailable('pinned_progress_unavailable');
      if(contested.has(stage.id)){reasons.push({stageId:stage.id,state:'unknown',code:'late_evidence_contested',factIds:committedFactIds});continue;}
      reasons.push({stageId:stage.id,state:'qualified',code:'nested_condition',factIds:committedFactIds});
      if(stage.reminderMs&&!(state.acknowledged&&policy.acknowledgement==='stop_reminders')){
        const reminder=add(existing.lastReminderAt,stage.reminderMs);if(reminder===null)return unavailable('time_unrepresentable');
        if(now>=reminder){existing.lastReminderAt=now;decisions.push({stageId:stage.id,factIds:committedFactIds,reason:'nested_condition',kind:'reminder'});}
        const next=add(existing.lastReminderAt,stage.reminderMs);if(next===null)return unavailable('time_unrepresentable');due.push(next);
      }
      continue;
    }
    if(stage.requires.some(id=>!progress.committedStages[id])){reasons.push({stageId:stage.id,state:'unknown',code:'prerequisite_unmet',factIds:[]});continue;}
    const dueStart=due.length;
    const choices=options(stage.condition.root,JSON.stringify([stage.id])).filter(option=>stage.requires.every(id=>{
      const prerequisite=progress.committedStages[id];if(!prerequisite.completion||!option.start||prerequisite.completion.upper>option.start.lower){unknown='prerequisite_order_unproven';return false;}return true;
    })).sort((a,b)=>(a.completion?.upper??Number.MAX_SAFE_INTEGER)-(b.completion?.upper??Number.MAX_SAFE_INTEGER)||
      (a.completion?.lower??Number.MAX_SAFE_INTEGER)-(b.completion?.lower??Number.MAX_SAFE_INTEGER)||
      (a.start?.upper??Number.MAX_SAFE_INTEGER)-(b.start?.upper??Number.MAX_SAFE_INTEGER)||
      (a.start?.lower??Number.MAX_SAFE_INTEGER)-(b.start?.lower??Number.MAX_SAFE_INTEGER)||
      policyHash(a.facts.map((f,i)=>[a.nodePaths[i],f.occurrenceId]).sort()).localeCompare(policyHash(b.facts.map((f,i)=>[b.nodePaths[i],f.occurrenceId]).sort())));
    if(progressInvalid)return unavailable('pinned_progress_unavailable');
    if(exhausted)return unavailable('bounded_evidence_search_exhausted');
    if(!choices.length){const prevented=stage.condition.root.kind==='absence'&&absenceAttempts>0&&absencePrevented===absenceAttempts;
      reasons.push({stageId:stage.id,state:prevented?'not_matched':'unknown',code:prevented?'absence_prevented':unknown,factIds:[]});continue;}
    const chosen=choices[0],witnessFactIds=chosen.facts.map(f=>f.id),factIds=dedupeIds(witnessFactIds),factHashes=chosen.facts.map(f=>f.payloadHash);
    if(factHashes.some(hash=>!context.retainedFactHashes.has(hash))){reasons.push({stageId:stage.id,state:'unknown',code:'evidence_unavailable',factIds:[]});continue;}
    const simulatedCoverage=chosen.simulatedCoverage||stage.requires.some(id=>progress.committedStages[id]?.coverageOrigin==='simulated');
    const inherited=stage.requires.flatMap(id=>progress.committedStages[id]?.simulatedGrantRefs??[]);
    const refs=[...new Map([...inherited,...chosen.simulatedGrantRefs].map(item=>[policyHash(item),item])).entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,item])=>item);
    if(simulatedCoverage&&(!refs.length||refs.length>256)){reasons.push({stageId:stage.id,state:'unknown',code:'negative_completeness_unavailable',factIds:[]});continue;}
    due.splice(dueStart);
    progress.absenceDeadlines=progress.absenceDeadlines.filter(d=>d.stageId!==stage.id||d.finalized||chosen.absences.includes(policyHash([d.path,d.triggerId,d.triggerHash])));
    const witness={path:chosen.path,nodePaths:chosen.nodePaths,factIds:witnessFactIds,factHashes,...(simulatedCoverage?{coverageOrigin:'simulated' as const,simulatedGrantRefs:refs}:{})};
    progress.committedStages[stage.id]=chosen.start&&chosen.completion?{...witness,start:chosen.start,completion:chosen.completion}:
      {...witness,start:null,completion:null,timeKind:'unknown',decisionAt:now};
    for(const deadline of progress.absenceDeadlines)if(chosen.absences.includes(policyHash([deadline.path,deadline.triggerId,deadline.triggerHash])))deadline.finalized=true;
    state.stages[stage.id]={at:chosen.completion?.upper??now,factIds,lastReminderAt:now};reasons.push({stageId:stage.id,state:'qualified',code:'nested_condition',factIds});decisions.push({stageId:stage.id,factIds,reason:'nested_condition',kind:'stage'});
    if(stage.reminderMs&&!(state.acknowledged&&policy.acknowledgement==='stop_reminders')){const reminder=add(now,stage.reminderMs);if(reminder===null)return unavailable('time_unrepresentable');due.push(reminder);}
  }
  state.v2=progress;state.dueAt=due.length?Math.min(...due.filter(t=>t>now)):undefined;if(!Number.isFinite(state.dueAt))state.dueAt=undefined;
  state.timerGeneration++;state.version++;state.updatedAt=now;return {state,reasons,decisions};
}

export function visibleCase(state: CaseState, allowedRegistryIds: ReadonlySet<string>) {
  // A hidden prerequisite would leak through derived severity/counts even if its name were removed.
  if (state.registryIds.some(id => !allowedRegistryIds.has(id)) || state.facts.some(fact => !allowedRegistryIds.has(fact.registryId))) return null;
  return structuredClone(state);
}
