import {GenericTimerOriginSchema} from './response-policy-v2-generic-timer-origin';
import {isResolutionExecutionCapability,type ResolutionExecutionCapability} from '../notification-decisions/policy-resolution-capability';
import {formatResponsePolicyExplanation} from '@veyviz/contracts/dist/response-policy-explanation-v1';
import type {RuleActionableTimerOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import { RuleCheckpointV1Schema, RuleMilestoneV1Schema, RuleMilestoneReceiptV1Schema, type RuleMilestoneV1 } from '@veyviz/contracts/dist/rule-milestone-v1';
import {
  ActionableFact, CaseState, Checkpoint, CheckpointOwner, CoverageOwner, CoverageProofV1, CoverageProofV1Schema, PolicyCoverageProof, PolicyCoverageProofSchema,
  Head, InputReceipt, OccurrenceCase, PolicyAuthority, PolicyFact, PolicyFactSchema, PolicyStore, PolicyTransaction, LedgerEffectiveRootsProof, PredicateTransitionProof,
  ResponsePolicyV1, ResponsePolicyV1Schema, VerifiedInput, locationKey, policyHash, ref, policyWithdrawalCutoff,
} from './response-policy.contract';
import { durationSelectors, evaluateResponsePolicy, visibleCase } from './response-policy-evaluator';
import {ResponsePolicySchema,ResponsePolicyV2Schema,type ResponseConditionNodeV2,type ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyV2EvidenceOwner,type ResponsePolicyV2EvidenceCut,type ResponsePolicyV2EvidenceRequest} from './response-policy-v2-evidence.owner';
import {validateV2CaseProgress} from './response-policy.store';
import {makeSimulationContext} from './response-policy-simulation-v2';

export type V2Operation={kind:'event';eventRef:string;expectedCaseVersion:number}|{kind:'timer';expectedCaseVersion:number;timerGeneration:number;dueAt:number};
export type V2Capture=(tx:PolicyTransaction,policy:ResponsePolicyV2,before:CaseState,after:CaseState,fact:ActionableFact,cut:ResponsePolicyV2EvidenceCut,operation:V2Operation)=>Promise<unknown>;
type V2Project=(tx:PolicyTransaction,policy:ResponsePolicyV2,before:CaseState,after:CaseState,facts:ActionableFact[],cut:ResponsePolicyV2EvidenceCut)=>Promise<void>;

function v2ProgressMatchesPolicy(policy:ResponsePolicyV2,state:CaseState,cut:ResponsePolicyV2EvidenceCut):boolean {
  const progress=state.v2;if(!progress)return true;
  if(progress.acceptedFacts.some(item=>!cut.context.retainedFactHashes.has(item.payloadHash)||
    !cut.context.facts.some(fact=>fact.id===item.id&&fact.payloadHash===item.payloadHash)))return false;
  const stages=new Map(policy.stages.map(stage=>[stage.id,stage]));
  if(Object.keys(progress.committedStages).some(id=>!stages.has(id)))return false;
  for(const deadline of progress.absenceDeadlines){
    const stage=stages.get(deadline.stageId);if(!stage)return false;
    const stack:Array<{node:ResponseConditionNodeV2;path:string}>=[{node:stage.condition.root,path:JSON.stringify([stage.id])}];
    let selected:ResponseConditionNodeV2|undefined;
    while(stack.length){const value=stack.pop()!;if(value.path===deadline.path){selected=value.node;break;}
      if('children' in value.node)value.node.children.forEach((node,index)=>stack.push({node,path:`${value.path}.${index}`}));}
    if(!selected||selected.kind!=='absence'||selected.timing.kind!=='within'||selected.missingSelectorId!==deadline.missingSelectorId)return false;
    const trigger=cut.context.facts.find(fact=>fact.id===deadline.triggerId);
    if(!trigger||!trigger.onset||trigger.selectorId!==selected.triggerSelectorId||trigger.payloadHash!==deadline.triggerHash)return false;
    const lower=trigger.onset.lower+selected.timing.durationMs,upper=trigger.onset.upper+selected.timing.durationMs,dueAt=upper+policy.allowedLatenessMs;
    if(!Number.isSafeInteger(lower)||!Number.isSafeInteger(upper)||!Number.isSafeInteger(dueAt)||deadline.lower!==lower||deadline.upper!==upper||deadline.dueAt!==dueAt)return false;
  }
  return true;
}

export class ResponsePolicyService {
  constructor(private readonly store: PolicyStore, private readonly authority: PolicyAuthority,
    private readonly coverageOwner?: CoverageOwner, private readonly checkpointOwner?: CheckpointOwner,
    private readonly clock: () => number = Date.now,
    private readonly captureActionable?: (tx: PolicyTransaction, fact: ActionableFact) => Promise<unknown>,
    private readonly projectResult?: (tx: PolicyTransaction, policy: ResponsePolicyV1, state: CaseState, actionables: ActionableFact[]) => Promise<void>,
    private readonly effectiveRoots?: (tx: PolicyTransaction, policy: ResponsePolicyV1, facts: PolicyFact[]) => Promise<ReadonlyMap<string,LedgerEffectiveRootsProof>>,
    private readonly resolutionCapability?:ResolutionExecutionCapability,
    private readonly predicateProofs?: (tx:PolicyTransaction,policy:ResponsePolicyV1,facts:PolicyFact[])=>Promise<ReadonlyMap<string,PredicateTransitionProof>>,
    private readonly v2EvidenceOwner?:ResponsePolicyV2EvidenceOwner,private readonly captureV2?:V2Capture,private readonly projectV2?:V2Project) {}

  hasV2Execution(owner:ResponsePolicyV2EvidenceOwner){return this.v2EvidenceOwner===owner&&typeof this.captureV2==='function'&&typeof this.projectV2==='function';}

  /** Existing cases only: the separately authorized owner creates and associates new cases. */
  async advanceV2Case(tenantId:string,policyId:string,caseId:string,operation:V2Operation,now=this.clock()){
    return this.store.transaction(tenantId,policyId,tx=>this.advanceV2CaseInSession(tx,tenantId,policyId,caseId,operation,now));
  }

  /** The caller must have obtained this scoped transaction from the existing policy store. */
  async advanceV2CaseInSession(tx:PolicyTransaction,tenantId:string,policyId:string,caseId:string,operation:V2Operation,now=this.clock()){
    this.scope(tenantId,policyId);ref.parse(caseId);
    const observed=this.clock();
    if(!operation||typeof operation!=='object'||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(observed)||now>observed||!Number.isSafeInteger(operation.expectedCaseVersion)||operation.expectedCaseVersion<0)throw new Error('response_policy_v2_unavailable');
    if(operation.kind==='event'){
      if(Object.keys(operation).sort().join(',')!=='eventRef,expectedCaseVersion,kind'||!ref.safeParse(operation.eventRef).success)throw new Error('response_policy_v2_unavailable');
    }else if(operation.kind==='timer'){
      if(Object.keys(operation).sort().join(',')!=='dueAt,expectedCaseVersion,kind,timerGeneration'||!Number.isSafeInteger(operation.timerGeneration)||operation.timerGeneration<0||!Number.isSafeInteger(operation.dueAt)||operation.dueAt<0||now<operation.dueAt)throw new Error('response_policy_v2_unavailable');
    }else throw new Error('response_policy_v2_unavailable');
    if(!(this.v2EvidenceOwner instanceof ResponsePolicyV2EvidenceOwner))throw new Error('response_policy_v2_owner_unavailable');
    const owner=this.v2EvidenceOwner;
      if(!tx.session?.inTransaction())throw new Error('response_policy_v2_unavailable');
      const head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',caseId);
      if(!head?.enabled||!state||state.id!==caseId||state.tenantId!==tenantId||state.policyId!==policyId||state.status!=='active'||
        !Number.isSafeInteger(state.revision)||state.revision<1||!Number.isSafeInteger(state.version)||state.version<0||!Number.isSafeInteger(state.timerGeneration)||state.timerGeneration<0||
        !Number.isSafeInteger(state.openedAt)||state.openedAt<0||!Number.isSafeInteger(state.updatedAt)||state.updatedAt<0||!Array.isArray(state.facts)||
        !Array.isArray(state.registryIds)||state.registryIds.some(id=>!ref.safeParse(id).success)||new Set(state.registryIds).size!==state.registryIds.length||
        !state.stages||typeof state.stages!=='object'||Array.isArray(state.stages)||
        state.dueAt!==undefined&&(!Number.isSafeInteger(state.dueAt)||state.dueAt<0)||
        !Number.isSafeInteger(head.revision)||head.revision<state.revision||state.revision<=policyWithdrawalCutoff(head)||!validateV2CaseProgress(state))throw new Error('response_policy_v2_unavailable');
      if(operation.kind==='timer'&&(state.version!==operation.expectedCaseVersion||state.timerGeneration!==operation.timerGeneration||state.dueAt!==operation.dueAt))throw new Error('response_policy_v2_stale_timer');
      const parsed=ResponsePolicyV2Schema.safeParse(await tx.get<unknown>('revision',String(state.revision)));
      if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.policyId!==policyId||parsed.data.revision!==state.revision||parsed.data.state!=='published'||
        state.locationKey!==locationKey(parsed.data.location)||state.v2&&state.v2.policyHash!==policyHash(parsed.data))throw new Error('response_policy_v2_unavailable');
      const policy=parsed.data,request:ResponsePolicyV2EvidenceRequest={policy,caseId,caseVersion:state.version,caseHash:policyHash(state),
        operation:operation.kind,...(operation.kind==='event'?{eventRef:operation.eventRef}:{timerGeneration:operation.timerGeneration,dueAt:operation.dueAt})};
      const capability=await owner.prepareInSession(tx,request);if(!capability)throw new Error('response_policy_v2_owner_unavailable');
      const cut=owner.inspect(capability);if(!cut)throw new Error('response_policy_v2_owner_unavailable');
      const cutHash=(value:ResponsePolicyV2EvidenceCut)=>policyHash({...value,context:{...value.context,retainedFactHashes:[...value.context.retainedFactHashes].sort()}});
      const current=async()=>{const verified=await owner.currentInSession(tx,capability,request);return !!verified&&Number.isSafeInteger(verified.validUntil)&&verified.validUntil>Math.max(now,this.clock())&&cutHash(verified)===cutHash(cut);};
      if(!await current())throw new Error('response_policy_v2_authority_changed');
      if(!Array.isArray(cut.facts)||cut.facts.length>256||!Array.isArray(cut.context.facts)||cut.context.facts.length>256)throw new Error('response_policy_v2_evidence_unavailable');
      const facts=new Map<string,(typeof cut.facts)[number]>();for(const fact of cut.facts){
        if(!ref.safeParse(fact.factId).success||!ref.safeParse(fact.incidentId).success||!ref.safeParse(fact.registryId).success||!/^[a-f0-9]{64}$/.test(fact.payloadHash)||facts.has(fact.factId))throw new Error('response_policy_v2_evidence_unavailable');facts.set(fact.factId,fact);
      }
      if(facts.size!==cut.context.facts.length||new Set(cut.context.facts.map(fact=>fact.id)).size!==cut.context.facts.length||cut.context.facts.some(fact=>{const mapped=facts.get(fact.id);return !mapped||mapped.payloadHash!==fact.payloadHash||mapped.registryId!==fact.registryId;}))throw new Error('response_policy_v2_evidence_unavailable');
      let event:{factId:string;payloadHash:string}|undefined,receiptKey:string|undefined;
      type V2EventReceipt={caseId:string;revision:number;factId:string;payloadHash:string;beforeVersion:number;resultVersion:number};
      let prior:V2EventReceipt|null=null;
      if(operation.kind==='event'){
        const mapped=facts.get(operation.eventRef);if(!mapped)throw new Error('response_policy_v2_evidence_unavailable');event={factId:mapped.factId,payloadHash:mapped.payloadHash};receiptKey=policyHash([operation.eventRef]);
        prior=await tx.get<V2EventReceipt>('v2.event-receipt',receiptKey);
        if(prior&&(prior.caseId!==caseId||prior.revision!==state.revision||prior.factId!==event.factId||prior.payloadHash!==event.payloadHash||prior.beforeVersion!==operation.expectedCaseVersion))throw new Error('response_policy_v2_input_conflict');
      }
      if(!v2ProgressMatchesPolicy(policy,state,cut))throw new Error('response_policy_v2_evidence_unavailable');
      if(operation.kind==='event'){
        if(prior){if(!await current())throw new Error('response_policy_v2_authority_changed');return {status:'duplicate' as const,caseId,version:prior.resultVersion};}
        if(state.version!==operation.expectedCaseVersion)throw new Error('response_policy_v2_stale_event');
      }
      const result=evaluateResponsePolicy(policy,state,Math.max(now,this.clock()),cut.context);
      if(result.state.version!==state.version+1||result.state.timerGeneration!==state.timerGeneration+1||!validateV2CaseProgress(result.state)||!v2ProgressMatchesPolicy(policy,result.state,cut))throw new Error('response_policy_v2_evidence_unavailable');
      if(result.decisions.length&&(!this.captureV2||!this.projectV2))throw new Error('response_policy_v2_execution_unavailable');
      const expectedAfter=structuredClone(result.state);
      const appended:ActionableFact[]=[];
      for(const decision of result.decisions){
        const stage=policy.stages.find(value=>value.id===decision.stageId),stageState=result.state.stages[decision.stageId];
        if(!stage||!stageState||new Set(decision.factIds).size!==decision.factIds.length)throw new Error('response_policy_v2_evidence_unavailable');
        const used=decision.factIds.map(id=>facts.get(id));if(used.some(value=>!value))throw new Error('response_policy_v2_evidence_unavailable');
        const reminder=decision.kind==='reminder'?stageState.lastReminderAt:null;
        const fact:ActionableFact={id:`response-occurrence:${policyHash([caseId,stage.id,reminder])}`,tenantId,policyId,policyRevision:state.revision,caseId,
          stageId:stage.id,severity:stage.severity,occurredAt:reminder??stageState.at,factIds:decision.factIds,
          incidentIds:[...new Set(used.map(value=>value!.incidentId))],registryIds:[...new Set(used.map(value=>value!.registryId))],routeRefs:stage.routeRefs,reason:decision.reason,kind:decision.kind};
        await tx.append('actionable',fact.id,fact);appended.push(fact);
      }
      await tx.append('trace',`${caseId}:${result.state.version}`,{schemaVersion:'responsePolicyV2',at:now,reasons:result.reasons});await tx.put('case',caseId,result.state);
      if(event&&receiptKey)await tx.append('v2.event-receipt',receiptKey,{caseId,revision:state.revision,...event,beforeVersion:state.version,resultVersion:result.state.version});
      if(appended.length){for(const fact of appended)await this.captureV2!(tx,policy,state,result.state,fact,cut,operation);await this.projectV2!(tx,policy,state,result.state,appended,cut);}
      const afterCut=await owner.currentAfterTransitionInSession(tx,capability,request,expectedAfter);
      if(!afterCut||cutHash(afterCut)!==cutHash(cut))throw new Error('response_policy_v2_authority_changed');
      return {status:'applied' as const,caseId,version:expectedAfter.version};
  }

  async savePolicy(raw: unknown, expectedRevision: number, actorRef: string, commandId: string) {
    const policy = ResponsePolicySchema.parse(raw);
    this.scope(policy.tenantId,policy.policyId);
    ref.parse(actorRef); ref.parse(commandId);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || policy.revision !== expectedRevision + 1)
      throw new Error('response_policy_revision_conflict');
    return this.store.transaction(policy.tenantId, policy.policyId, async tx => {
      if (!await this.authorizeConfiguredPolicy(tx,actorRef,policy)) throw new Error('response_policy_denied');
      const head = await tx.get<Head>('head', 'head');
      let current: ResponsePolicyV1 | ResponsePolicyV2 | null = null;
      if (head) {
        const existing = await tx.get<unknown>('revision', String(head.revision));
        current = existing == null ? null : ResponsePolicySchema.parse(existing);
        if (!current||current.tenantId!==policy.tenantId||current.policyId!==policy.policyId||current.revision!==head.revision||!await this.authorizeConfiguredPolicy(tx,actorRef,current))
          throw new Error('response_policy_denied');
        if(current.schemaVersion!==policy.schemaVersion)throw new Error('response_policy_version_migration_required');
      }
      const digest = policyHash([policy, expectedRevision, actorRef]);
      const previous = await tx.get<{ hash: string; revision: number }>('command', commandId);
      if (previous) { if (previous.hash !== digest) throw new Error('response_policy_command_conflict'); return previous; }
      if ((head?.revision ?? 0) !== expectedRevision) throw new Error('response_policy_revision_conflict');
      if(policy.schemaVersion==='responsePolicyV1'){
        if(policy.state==='published'&&policy.followUp&&(!this.authority.validateFollowUpPublication||
          !await this.authority.validateFollowUpPublication(tx,actorRef,policy)))throw new Error('response_policy_follow_up_execution_unavailable');
        if(policy.followUp&&policyHash(policy.followUp)!==policyHash(current?.followUp??null)&&(!this.authority.validateFollowUpChange||
          !await this.authority.validateFollowUpChange(tx,actorRef,policy)))throw new Error('response_policy_follow_up_unavailable');
      }else{
        if(policy.state==='published'&&policy.followUp&&(!this.authority.validateFollowUpPublicationV2||
          !await this.authority.validateFollowUpPublicationV2(tx,actorRef,policy)))throw new Error('response_policy_follow_up_execution_unavailable');
        if(policy.followUp&&policyHash(policy.followUp)!==policyHash(current?.followUp??null)&&(!this.authority.validateFollowUpChangeV2||
          !await this.authority.validateFollowUpChangeV2(tx,actorRef,policy)))throw new Error('response_policy_follow_up_unavailable');
      }
      if(policy.state==='published'&&policy.notifications?.mode!=='disabled'&&policy.notifications?.occasions.includes('resolution')&&!isResolutionExecutionCapability(this.resolutionCapability))
        throw new Error('response_policy_resolution_execution_unavailable');
      if(policy.state==='published'){
        const permitted=policy.schemaVersion==='responsePolicyV1'?await this.authority.validatePublication?.(tx,actorRef,policy):
          await this.authority.validatePublicationV2?.(tx,actorRef,policy);
        if(permitted!==true)throw new Error('response_policy_unavailable');
      }
      await tx.append('revision', String(policy.revision), policy);
      await tx.put('head', 'head', { revision: policy.revision,
        publishedRevision: policy.state === 'published' ? policy.revision : head?.publishedRevision,
        enabled: policy.state === 'published' || head?.enabled === true,
        withdrawnThroughRevision: policyWithdrawalCutoff(head), withdrawnAt: head?.withdrawnAt });
      const result = { hash: digest, revision: policy.revision };
      await tx.append('command', commandId, result);
      return result;
    });
  }

  async withdraw(tenantId: string, policyId: string, actorRef: string, expectedRevision: number) {
    this.scope(tenantId, policyId);
    return this.store.transaction(tenantId, policyId, async tx => {
      const head = await tx.get<Head>('head', 'head');
      const raw=head?.enabled&&head.publishedRevision!==undefined&&head.publishedRevision>policyWithdrawalCutoff(head)?await tx.get<unknown>('revision',String(head.publishedRevision)):null;
      const policy=raw?ResponsePolicySchema.parse(raw):null;
      if (!policy||policy.tenantId!==tenantId||policy.policyId!==policyId||policy.revision!==head?.publishedRevision||policy.state!=='published'||!await this.authorizeConfiguredPolicy(tx,actorRef,policy)) throw new Error('response_policy_denied');
      if (head?.revision !== expectedRevision) throw new Error('response_policy_revision_conflict');
      await tx.put('head', 'head', { ...head, enabled: false,
        withdrawnThroughRevision: Math.max(policyWithdrawalCutoff(head), head.revision),
        withdrawnAt: Math.max(this.clock(), head.withdrawnAt ?? 0) });
      // Logical timer cancellation is immediate at the fenced head; no unbounded case sweep.
      await tx.append('withdrawal', String(expectedRevision), { revision: expectedRevision });
      return { revision: expectedRevision, enabled: false };
    });
  }

  async acceptMilestone(policyId: string, raw: unknown, now = Date.now()) {
    const input = RuleMilestoneV1Schema.parse(raw);
    ref.parse(policyId);
    this.verifyHash(input); this.verifyHash(input.checkpoint);
    return this.store.transaction(input.tenantId, policyId, async tx => {
      const key = policyHash([input.registryId, input.ruleId, input.episodeId, input.streamGeneration]);
      const previous = await tx.get<Checkpoint>('checkpoint', key) ?? { received: 0, applied: 0, decisionThrough: 0 };
      const receipt = await tx.get<InputReceipt>('receipt', input.milestoneId);
      if (receipt && receipt.hash !== input.payloadHash) throw new Error('response_policy_input_conflict');
      if (receipt?.status === 'accepted') {
        const pinned = await this.inputPolicy(tx);
        const cuts = pinned && await this.ownerRead(() => this.authority.verifyMilestone(input, pinned), pinned.freshnessMs);
        if (!cuts?.length) return this.receipt(input, previous, 'held', 'current_owner_authority_unavailable');
        for (const cut of cuts) {
          this.verifyMilestoneFact(input, cut.fact);
          if (!await this.authority.assertCurrent(tx, cut) || cut.validUntil <= Math.max(now, this.clock()))
            return this.receipt(input, previous, 'held', 'authority_changed');
        }
        return this.receipt(input, previous, 'duplicate');
      }
      const checkpoint = { ...previous, received: Math.max(previous.received, input.operationSequence) };
      let reason: string | undefined;
      const policy = await this.inputPolicy(tx);
      if (input.previousOperationSequence !== previous.applied || input.checkpoint.decisionThrough <= previous.decisionThrough)
        reason = 'checkpoint_gap_or_reordered';
      if (!policy) reason = 'policy_unavailable';
      const verified = policy && !reason ? await this.ownerRead(() => this.authority.verifyMilestone(input, policy), policy.freshnessMs) : null;
      if (!reason && !verified) reason = 'current_owner_authority_unavailable';
      if (!reason && verified) {
        if (!verified.length || verified.length > 8) reason = 'owner_selector_cut_unavailable';
        for (const cut of verified) {
          this.verifyMilestoneFact(input, cut.fact);
          if (cut.validUntil <= Math.max(now, this.clock()) || !await this.authority.assertCurrent(tx, cut)) reason = 'authority_changed';
        }
        if (!reason) reason = await this.apply(tx, policy!, verified, now);
      }
      if (!reason) { checkpoint.applied = input.operationSequence; checkpoint.decisionThrough = input.checkpoint.decisionThrough; }
      await tx.put('checkpoint', key, checkpoint);
      const result = this.receipt(input, checkpoint, reason ? 'held' : 'accepted', reason);
      await tx.put('receipt', input.milestoneId, { hash: input.payloadHash, status: reason ? 'held' : 'accepted', reason, result });
      await tx.append('evidence', input.milestoneId, input);
      return result;
    });
  }

  /** Internal only: caller must hold the owner-issued operation and current native pin in this session. */
  async consumePredicateTransitionInSession(tx:PolicyTransaction,policy:ResponsePolicyV1,input:VerifiedInput,now:number){
    if(!tx.session?.inTransaction()||!this.predicateProofs||input.validUntil<=Math.max(now,this.clock())||
      !await this.authority.assertCurrent(tx,input))throw new Error('response_policy_predicate_transition_unavailable');
    const fact=PolicyFactSchema.parse(input.fact);
    if(fact.kind!=='rule'||fact.status!=='observed_occurrence'||!fact.predicateTransition||fact.tenantId!==policy.tenantId)
      throw new Error('response_policy_predicate_transition_unavailable');
    const proofs=await this.predicateProofs(tx,policy,[fact]),proof=proofs.get(fact.id);
    if(!proof||proof.factHash!==policyHash(fact)||policyHash(proof.transition)!==policyHash(fact.predicateTransition))
      throw new Error('response_policy_predicate_transition_unavailable');
    const hash=policyHash(fact),old=await tx.get<InputReceipt>('i3.predicate-receipt',fact.id);
    if(old){if(old.hash!==hash)throw new Error('response_policy_input_conflict');if(old.status==='accepted')return {status:'duplicate'};}
    // This uncommitted marker lets the same transaction verify its candidate during capture.
    await tx.put('i3.predicate-receipt',fact.id,{hash,status:'evaluating'});
    const reason=await this.apply(tx,policy,[{...input,fact}],now);
    const result={status:reason?'held':'accepted',...(reason?{reason}:{})};
    await tx.put('i3.predicate-receipt',fact.id,{hash,status:result.status,result});
    await tx.append('evidence',fact.id,fact);return result;
  }

  async consumeExternalFact(tenantId: string, policyId: string, ownerReference: string, now = Date.now()) {
    this.scope(tenantId, policyId); ref.parse(ownerReference);
    return this.store.transaction(tenantId, policyId, async tx => {
      const policy = await this.inputPolicy(tx);
      if (!policy) return { status: 'held', reason: 'policy_unavailable' };
      const verified = await this.ownerRead(() => this.authority.verifyExternal(ownerReference, policy), policy.freshnessMs);
      if (!verified || verified.validUntil <= Math.max(now, this.clock()) || !await this.authority.assertCurrent(tx, verified))
        return { status: 'held', reason: 'current_owner_authority_unavailable' };
      const fact = PolicyFactSchema.parse(verified.fact);
      if (fact.kind === 'rule') throw new Error('rule_fact_requires_committed_milestone');
      const digest = policyHash(fact);
      const receipt = await tx.get<InputReceipt>('external-receipt', fact.id);
      if (receipt) {
        if (receipt.hash !== digest) throw new Error('response_policy_input_conflict');
        if (receipt.status === 'accepted') return { status: 'duplicate' };
      }
      const reason = await this.apply(tx, policy, [{ ...verified, fact }], now);
      const result = { status: reason ? 'held' : 'accepted', ...(reason ? { reason } : {}) };
      await tx.put('external-receipt', fact.id, { hash: digest, status: result.status, result });
      await tx.append('evidence', fact.id, fact);
      return result;
    });
  }

  async reconcile(tenantId: string, policyId: string, afterId = '', limit = 100, now = Date.now()) {
    this.scope(tenantId, policyId);
    if (afterId.length > 200 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('invalid_reconcile_cursor');
    const inputs = await this.store.transaction(tenantId, policyId, tx => tx.heldInputs(afterId, limit));
    let applied = 0;
    for (const input of inputs) {
      const result = await this.acceptMilestone(policyId, input, now);
      if (result.data.status !== 'held') applied++;
    }
    return { scanned: inputs.length, applied, nextCursor: inputs.length === limit ? inputs[inputs.length - 1].milestoneId : '' };
  }

  async runDue(tenantId: string, policyId: string, now = Date.now(), limit = 100) {
    this.scope(tenantId, policyId);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('invalid_due_limit');
    return this.store.transaction(tenantId, policyId, async tx => {
      const head = await tx.get<Head>('head', 'head');
      if (!head?.enabled) return { processed: 0, held: 0, cancelled: 0, reason: 'policy_disabled' };
      const due = await tx.dueCases(now, limit);
      let held = 0;
      let cancelled = 0;
      for (const state of due) {
        const current = await tx.get<CaseState>('case', state.id);
        if (!current || current.status !== 'active' || current.timerGeneration !== state.timerGeneration || current.dueAt! > now) continue;
        if (current.revision <= policyWithdrawalCutoff(head)) {
          await this.cancelCase(tx, current, head); cancelled++; continue;
        }
        const policy = await this.policy(tx, current.revision);
        if (!policy) { held++; continue; }
        let authorized = true;
        for (const fact of current.facts.filter(fact => fact.status === 'active')) {
          const verified = await this.currentFact(policy, fact);
          if (!verified || verified.validUntil <= Math.max(now, this.clock()) || !await this.authority.assertCurrent(tx, verified)) { authorized = false; break; }
          this.mergeFact(current, PolicyFactSchema.parse(verified.fact));
        }
        if (!authorized) {
          current.dueAt = now + policy.freshnessMs; current.timerGeneration++; current.version++;
          await tx.put('case', current.id, current); held++; continue;
        }
        await this.evaluateAndCommit(tx, policy, current, now);
      }
      return { processed: due.length, held, cancelled };
    });
  }

  /** One pinned case, evaluated only from pre-read owner proofs in the caller transaction. */
  async runPreparedTimerInSession(tx:PolicyTransaction,operation:RuleActionableTimerOperationV1,inputs:VerifiedInput[],now:number,
    nativeCoverage?:ReadonlyMap<string,PolicyCoverageProof>){
    if(nativeCoverage)return this.runNativePreparedTimer(tx,operation,inputs,now,nativeCoverage);
    if(!tx.session?.inTransaction()||!Number.isSafeInteger(now)||now<operation.dueAt)throw new Error('response_policy_timer_unavailable');
    const head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',operation.caseId);
    const policy=state&&await this.policy(tx,state.revision);
    if(!head?.enabled||!state||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||
      state.status!=='active'||state.revision!==operation.policyRevision||state.revision<=policyWithdrawalCutoff(head)||
      state.version!==operation.caseVersion||state.timerGeneration!==operation.timerGeneration||state.dueAt!==operation.dueAt||
      !policy||policyHash(policy)!==operation.policyHash||policyHash(state.facts)!==operation.factSnapshotHash||
      policy.selectors.length!==1||policy.stages.length!==1||policy.stages[0].condition.kind!=='occurrence'||inputs.length!==state.facts.length)
      throw new Error('response_policy_timer_unavailable');
    for(const fact of state.facts){
      const matches=inputs.filter(input=>input.fact.id===fact.id);
      const effectiveNow=Math.max(now,this.clock()),selector=policy.selectors[0];
      if(matches.length!==1||policyHash(matches[0].fact)!==policyHash(fact)||matches[0].validUntil<=effectiveNow||
        fact.tenantId!==operation.tenantId||locationKey(fact.location)!==locationKey(policy.location)||fact.location.revision!==policy.location.revision||
        selector.kind!==fact.kind||selector.sourceId!==fact.sourceId||!selector.registryIds.includes(fact.registryId)||selector.domainClass!==fact.domainClass||
        (selector.ruleRevisions!==undefined&&!selector.ruleRevisions.includes(fact.ruleRevisionId??''))||
        (selector.predicateIndex!==undefined&&selector.predicateIndex!==fact.predicateIndex)||
        fact.status!=='active'||fact.kind!=='rule'||!fact.predicateTrue||!fact.qualifiedAtOpen||fact.simulation||!fact.clockVerified||
        fact.clockErrorMs>policy.maxClockErrorMs||fact.occurredAt>effectiveNow||fact.firstSeenAt>effectiveNow||effectiveNow-fact.occurredAt>Math.min(policy.windowMs,policy.freshnessMs,policy.allowedLatenessMs)||
        effectiveNow-fact.firstSeenAt>policy.allowedLatenessMs||!await this.authority.assertCurrent(tx,matches[0]))
        throw new Error('response_policy_timer_unavailable');
    }
    await this.evaluateAndCommit(tx,policy,state,now,inputs,true);
  }

  private async runNativePreparedTimer(tx:PolicyTransaction,operation:RuleActionableTimerOperationV1,inputs:VerifiedInput[],now:number,
    coverage:ReadonlyMap<string,PolicyCoverageProof>){
    if(!tx.session?.inTransaction()||!Number.isSafeInteger(now)||now<operation.dueAt)throw new Error('response_policy_timer_unavailable');
    const head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',operation.caseId);
    const policy=state&&await this.policy(tx,state.revision),effectiveNow=Math.max(now,this.clock());
    if(!head?.enabled||!state||!policy||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||
      state.status!=='active'||state.revision!==operation.policyRevision||state.revision<=policyWithdrawalCutoff(head)||
      state.version!==operation.caseVersion||state.timerGeneration!==operation.timerGeneration||state.dueAt!==operation.dueAt||
      policyHash(policy)!==operation.policyHash||policyHash(state.facts)!==operation.factSnapshotHash||inputs.length!==state.facts.length||
      !inputs.length||inputs.length>policy.maxSources||new Set(inputs.map(value=>this.factKey(value.fact))).size!==inputs.length||
      new Set(inputs.map(value=>value.fact.id)).size!==inputs.length)throw new Error('response_policy_timer_unavailable');
    for(const input of inputs){
      const fact=PolicyFactSchema.parse(input.fact),previous=state.facts.find(value=>this.factKey(value)===this.factKey(fact));
      if(fact.kind==='external_alert'&&fact.status==='observed_interval'||fact.kind==='ledger_overdue'&&fact.status==='observed_occurrence'||
        fact.kind==='rule'&&fact.status==='observed_occurrence'&&!!fact.predicateTransition){
        if(!previous||policyHash(previous)!==policyHash(fact)||fact.tenantId!==operation.tenantId||fact.simulation||!fact.clockVerified||
          fact.clockErrorMs>policy.maxClockErrorMs||input.validUntil<=effectiveNow||fact.occurredAt>effectiveNow||
          !policy.selectors.some(selector=>selector.kind===fact.kind&&selector.sourceId===fact.sourceId&&selector.registryIds.includes(fact.registryId)&&selector.domainClass===fact.domainClass&&
            (!selector.ruleRevisions||selector.ruleRevisions.includes(fact.ruleRevisionId??''))&&(selector.predicateIndex===undefined||selector.predicateIndex===fact.predicateIndex))||
          !await this.authority.assertCurrent(tx,input))throw new Error('response_policy_timer_unavailable');
        if(fact.kind==='external_alert'){
          const proof=PolicyCoverageProofSchema.safeParse(coverage.get(fact.id));
          if(!proof.success||proof.data.contractVersion!=='alerts.response.historical-coverage-proof.v1'||proof.data.factId!==fact.id||proof.data.factHash!==policyHash(fact))throw new Error('response_policy_timer_unavailable');
        }else if(coverage.has(fact.id))throw new Error('response_policy_timer_unavailable');
        await tx.append('verified-fact',fact.id,fact);continue;
      }
      const cut=fact.checkpoint,prior=previous?.checkpoint;
      // A completed native occurrence is historical evidence for the delayed automatic close.
      const immutableClosed=policy.clear==='all_closed_after_window'&&previous?.status==='closed'&&fact.status==='closed'&&!!cut&&
        (operation.immutableCuts??[]).some(value=>value.tenantId===fact.tenantId&&value.registryId===fact.registryId&&value.ruleId===fact.sourceId&&
          value.episodeId===fact.episodeId&&value.streamGeneration===cut.streamGeneration&&value.decisionThrough===cut.decisionThrough&&
          value.checkpointId===cut.id&&value.checkpointHash===cut.hash);
      if(!previous||!cut||!prior||fact.kind!=='rule'||fact.tenantId!==operation.tenantId||fact.simulation||!fact.clockVerified||
        fact.clockErrorMs>policy.maxClockErrorMs||input.validUntil<=effectiveNow||fact.occurredAt>effectiveNow||
        (effectiveNow-fact.occurredAt>policy.windowMs&&!immutableClosed)||fact.occurredAt<previous.occurredAt||
        this.occurrenceIdentity(fact)!==this.occurrenceIdentity(previous)||fact.originalSeverity!==previous.originalSeverity||
        fact.qualifiedAtOpen!==previous.qualifiedAtOpen||fact.predecessorEpisodeId!==previous.predecessorEpisodeId||
        cut.streamGeneration!==prior.streamGeneration||cut.decisionThrough<prior.decisionThrough||
        (cut.decisionThrough===prior.decisionThrough&&policyHash(fact)!==policyHash(previous))||
        previous.status==='closed'&&policyHash(fact)!==policyHash(previous)||
        !policy.selectors.some(selector=>selector.kind===fact.kind&&selector.sourceId===fact.sourceId&&selector.registryIds.includes(fact.registryId)&&
          selector.domainClass===fact.domainClass&&(!selector.ruleRevisions||selector.ruleRevisions.includes(fact.ruleRevisionId??''))&&
          (selector.predicateIndex===undefined||selector.predicateIndex===fact.predicateIndex))||
        fact.status!=='closed'&&!operation.heads.some(value=>value.tenantId===fact.tenantId&&value.registryId===fact.registryId&&value.ruleId===fact.sourceId&&
          value.episodeId===fact.episodeId&&value.streamGeneration===cut.streamGeneration&&value.decisionThrough===cut.decisionThrough&&
          value.checkpointId===cut.id&&value.checkpointHash===cut.hash)||!await this.authority.assertCurrent(tx,input))
        throw new Error('response_policy_timer_unavailable');
      if(coverage.has(fact.id))CoverageProofV1Schema.parse(coverage.get(fact.id));
      this.mergeFact(state,fact);await tx.append('verified-fact',fact.id,fact);
    }
    if([...coverage.keys()].some(id=>!inputs.some(input=>input.fact.id===id)))throw new Error('response_policy_timer_unavailable');
    // A genuine gap commits an unknown trace and a later owner read, never a manufactured false or a duration stage.
    await this.evaluateAndCommit(tx,policy,state,now,inputs,false,coverage);
  }

  async humanAction(tenantId: string, policyId: string, caseId: string, actorRef: string,
    action: 'acknowledge' | 'resolve', expectedVersion: number, commandId: string, now = Date.now()) {
    this.scope(tenantId, policyId); ref.parse(caseId); ref.parse(commandId); ref.parse(actorRef);
    return this.store.transaction(tenantId, policyId, async tx => {
      const state = await tx.get<CaseState>('case', caseId);
      const policy = state && await this.policy(tx, state.revision);
      if (!state || !policy || !await this.authority.authorizePolicy(tx, actorRef, policy)) throw new Error('response_policy_denied');
      const digest = policyHash([caseId, actorRef, action, expectedVersion]);
      const old = await tx.get<{ hash: string; version: number }>('command', commandId);
      if (old) { if (old.hash !== digest) throw new Error('response_policy_command_conflict'); return old; }
      if (state.version !== expectedVersion) throw new Error('response_policy_case_conflict');
      if(action==='resolve'&&policy.followUp?.verificationRequired)throw new Error('response_policy_task_verification_unavailable');
      const before=structuredClone(state);
      state.acknowledged = true;
      if (action === 'resolve') { state.status = 'closed'; state.closedAt = now; state.dueAt = undefined; }
      state.timerGeneration++; state.version++; state.updatedAt = now;
      await tx.put('case', caseId, state);
      const audit={ caseId, actorRef, action, at: now, version: state.version };
      await tx.append('human-audit', commandId, audit);
      const result = { hash: digest, version: state.version };
      await tx.append('command', commandId, result);
      const resolutionFacts:ActionableFact[]=[];
      if(action==='resolve'&&before.status==='active'&&policy.notifications?.mode!=='disabled'&&policy.notifications?.occasions.includes('resolution')&&!policy.followUp?.verificationRequired){
        if(!isResolutionExecutionCapability(this.resolutionCapability))throw new Error('response_policy_resolution_execution_unavailable');
        resolutionFacts.push(await this.resolutionCapability.captureInSession(tx,policy,before,state,commandId,audit));
      }
      await this.projectResult?.(tx, policy, state, resolutionFacts);
      return result;
    });
  }

  async readCase(tenantId: string, policyId: string, caseId: string, allowedRegistryIds: ReadonlySet<string>) {
    this.scope(tenantId, policyId); ref.parse(caseId);
    return this.store.transaction(tenantId, policyId, async tx => {
      const state = await tx.get<CaseState>('case', caseId);
      const head = await tx.get<Head>('head', 'head');
      if (state?.status === 'active' && state.revision <= policyWithdrawalCutoff(head)) {
        const cancelled = { ...state, status: 'withdrawn' as const, dueAt: undefined };
        return visibleCase(cancelled, allowedRegistryIds);
      }
      return state ? visibleCase(state, allowedRegistryIds) : null;
    });
  }

  async currentActionable(tenantId: string, policyId: string, occurrenceId: string, now = Date.now()) {
    this.scope(tenantId, policyId); ref.parse(occurrenceId);
    return this.store.transaction(tenantId, policyId, tx=>this.currentActionableInSession(tx,tenantId,policyId,occurrenceId,now));
  }

  async currentActionableInSession(tx:PolicyTransaction,tenantId:string,policyId:string,occurrenceId:string,now=Date.now()){
      this.scope(tenantId,policyId);ref.parse(occurrenceId);
      const head = await tx.get<Head>('head', 'head');
      const fact = await tx.get<ActionableFact>('actionable', occurrenceId);
      if (!head?.enabled || !fact) return null;
      const state = await tx.get<CaseState>('case', fact.caseId);
      const rawPolicy=state&&await tx.get<unknown>('revision',String(state.revision)),generic=ResponsePolicyV2Schema.safeParse(rawPolicy);
      if(generic.success){
        const timerOrigin=GenericTimerOriginSchema.safeParse(await tx.get('i3.generic-timer-actionable-origin',fact.id));
        if(timerOrigin.success){
          const origin=timerOrigin.data,policy=generic.data,witness=state?.v2?.committedStages[fact.stageId];
          if(!state||state.status!=='active'||state.revision<=policyWithdrawalCutoff(head)||policy.tenantId!==tenantId||policy.policyId!==policyId||
            policy.revision!==state.revision||!validateV2CaseProgress(state)||!state.v2||state.v2.policyHash!==policyHash(policy)||
            origin.tenantId!==tenantId||origin.policyId!==policyId||origin.policyRevision!==policy.revision||origin.policyHash!==policyHash(policy)||
            origin.caseId!==state.id||origin.stageId!==fact.stageId||origin.actionableId!==fact.id||origin.actionableHash!==policyHash(fact)||origin.caseHash!==policyHash(state)||
            !witness||witness.coverageOrigin!=='simulated'||policyHash(witness.simulatedGrantRefs)!==policyHash(origin.simulatedGrantRefs)||state.v2.contestedStages.includes(fact.stageId)||
            policyHash([...new Set(witness.factIds)].sort())!==policyHash([...fact.factIds].sort())||!(this.v2EvidenceOwner instanceof ResponsePolicyV2EvidenceOwner))return null;
          const request:ResponsePolicyV2EvidenceRequest={policy,caseId:state.id,caseVersion:state.version,caseHash:policyHash(state),operation:'timer',timerGeneration:origin.timer.generation,dueAt:origin.timer.dueAt};
          const capability=await this.v2EvidenceOwner.prepareInSession(tx,request);if(!capability)return null;
          const cut=this.v2EvidenceOwner.inspect(capability);if(!cut||!v2ProgressMatchesPolicy(policy,state,cut)||!origin.simulatedGrantRefs.every(item=>cut.context.completeness.some(proof=>proof.origin==='simulated'&&policyHash(proof.simulatedGrantRef)===policyHash(item)))||
            !await this.v2EvidenceOwner.currentInSession(tx,capability,request))return null;
          return fact;
        }
        const policy=generic.data,origin=await tx.get<{version:number;tenantId:string;policyId:string;policyRevision:number;policyHash:string;caseId:string;stageId:string;sourceFactId:string;actionableHash:string}>('i3.generic-actionable-origin',fact.id);
        if(!state||state.status!=='active'||state.revision<=policyWithdrawalCutoff(head)||policy.tenantId!==tenantId||policy.policyId!==policyId||
          policy.revision!==state.revision||!validateV2CaseProgress(state)||!state.v2||state.v2.policyHash!==policyHash(policy)||
          !origin||origin.version!==1||origin.tenantId!==tenantId||origin.policyId!==policyId||origin.policyRevision!==policy.revision||
          origin.policyHash!==policyHash(policy)||origin.caseId!==state.id||origin.stageId!==fact.stageId||origin.actionableHash!==policyHash(fact)||
          !(this.v2EvidenceOwner instanceof ResponsePolicyV2EvidenceOwner))return null;
        const witness=state.v2.committedStages[fact.stageId];if(!witness||state.v2.contestedStages.includes(fact.stageId)||
          policyHash([...new Set(witness.factIds)].sort())!==policyHash([...fact.factIds].sort()))return null;
        const request:ResponsePolicyV2EvidenceRequest={policy,caseId:state.id,caseVersion:state.version,caseHash:policyHash(state),operation:'event',eventRef:origin.sourceFactId};
        const capability=await this.v2EvidenceOwner.prepareInSession(tx,request);if(!capability)return null;
        const cut=this.v2EvidenceOwner.inspect(capability);if(!cut||!v2ProgressMatchesPolicy(policy,state,cut)||
          !await this.v2EvidenceOwner.currentInSession(tx,capability,request))return null;
        return fact;
      }
      const policy = state && await this.policy(tx, state.revision);
      if(fact.kind==='resolution'){
        if(!state||!policy||state.revision<=policyWithdrawalCutoff(head)||now<policy.effectiveFrom||
          policy.effectiveUntil!==undefined&&now>=policy.effectiveUntil||Math.max(now,this.clock())<fact.occurredAt||Math.max(now,this.clock())-fact.occurredAt>policy.allowedLatenessMs||
          !isResolutionExecutionCapability(this.resolutionCapability)||!await this.resolutionCapability.currentInSession(tx,fact))return null;return fact;
      }
      if (!state || state.status !== 'active' || state.revision <= policyWithdrawalCutoff(head) || !policy || !state.stages[fact.stageId] ||
        now < policy.effectiveFrom || policy.effectiveUntil !== undefined && now >= policy.effectiveUntil ||
        now - fact.occurredAt > policy.allowedLatenessMs) return null;
      for (const id of fact.factIds) {
        const source = await tx.get<PolicyFact>('verified-fact', id);
        if (!source) return null;
        const verified = await this.currentFact(policy, source);
        if (!verified || !await this.authority.assertCurrent(tx, verified) || verified.validUntil <= Math.max(now, this.clock())) return null;
      }
      if (Math.max(now, this.clock()) - fact.occurredAt > policy.allowedLatenessMs ||
        policy.effectiveUntil !== undefined && Math.max(now, this.clock()) >= policy.effectiveUntil) return null;
      return fact;
  }

  /** A committed generic event may be pending a later point without producing an action. */
  async currentGenericEventInSession(tx:PolicyTransaction,tenantId:string,policyId:string,caseId:string,eventRef:string,eventHash:string){
    this.scope(tenantId,policyId);ref.parse(caseId);ref.parse(eventRef);
    if(!tx.session?.inTransaction()||!(this.v2EvidenceOwner instanceof ResponsePolicyV2EvidenceOwner))return false;
    const head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',caseId);
    if(!head?.enabled||!state||state.status!=='active'||state.tenantId!==tenantId||state.policyId!==policyId||
      state.id!==caseId||state.revision<=policyWithdrawalCutoff(head)||!validateV2CaseProgress(state))return false;
    const policy=ResponsePolicyV2Schema.safeParse(await tx.get('revision',String(state.revision)));
    const receipt=await tx.get<{caseId:string;revision:number;factId:string;payloadHash:string;resultVersion:number}>('v2.event-receipt',policyHash([eventRef]));
    if(!policy.success||policy.data.tenantId!==tenantId||policy.data.policyId!==policyId||policy.data.revision!==state.revision||
      !receipt||receipt.caseId!==caseId||receipt.revision!==state.revision||receipt.factId!==eventRef||receipt.payloadHash!==eventHash||
      !Number.isSafeInteger(receipt.resultVersion)||receipt.resultVersion>state.version)return false;
    const request:ResponsePolicyV2EvidenceRequest={policy:policy.data,caseId,caseVersion:state.version,caseHash:policyHash(state),operation:'event',eventRef};
    const capability=await this.v2EvidenceOwner.prepareInSession(tx,request);if(!capability)return false;
    const cut=this.v2EvidenceOwner.inspect(capability);return !!cut&&v2ProgressMatchesPolicy(policy.data,state,cut)&&
      !!await this.v2EvidenceOwner.currentInSession(tx,capability,request);
  }

  async preview(raw: unknown, facts: unknown[], now: number, simulation?: unknown) {
    const policy = ResponsePolicySchema.parse(raw);
    if(policy.schemaVersion==='responsePolicyV2'){
      if(facts.length)throw new Error('response_policy_v2_preview_facts_unavailable');
      if(simulation !== undefined) {
        const context = makeSimulationContext(policy, simulation, now), state = this.newCase(policy, 'simulation', now);
        state.registryIds = [...new Set(policy.selectors.flatMap(selector => selector.registryIds))];
        const result = evaluateResponsePolicy(policy, state, now, context);
        return { ...result, decisions: result.decisions.map(decision => ({ ...decision, hypothetical: true as const })), hypothetical: true as const,
          externalEffects: 0, recipientCounts: { state: 'unavailable', reason: 'I4_readonly_resolver_not_installed' } };
      }
      const state=this.newCase(policy,'preview',now),sourceRevisions=Object.fromEntries(policy.selectors.filter(selector=>selector.sourceRevision!==undefined).map(selector=>[selector.id,selector.sourceRevision!]));
      const result=evaluateResponsePolicy(policy,state,now,{tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),
        locationHash:locationKey(policy.location),sourceRevisions,facts:[],completeness:[],orderProofs:[],retainedFactHashes:new Set()});
      if(result.decisions.length)throw new Error('response_policy_v2_preview_evidence_unavailable');
      return {...result,decisions:[],hypothetical:true as const,externalEffects:0,recipientCounts:{state:'unavailable',reason:'I4_readonly_resolver_not_installed'}};
    }
    if (simulation !== undefined) throw new Error('response_policy_simulation_version_mismatch');
    if (facts.length > policy.maxSources) throw new Error('preview_source_limit');
    const accepted = facts.map(value => PolicyFactSchema.parse(value));
    const state = this.newCase(policy, accepted[0]?.id ?? 'preview', now);
    state.facts = accepted;
    // No store, writer, notifier or external-effect port is touched by preview/backfill.
    if (accepted.some(fact => fact.tenantId !== policy.tenantId || locationKey(fact.location) !== locationKey(policy.location) ||
      !policy.selectors.some(selector => selector.registryIds.includes(fact.registryId)))) throw new Error('preview_scope_denied');
    state.facts = accepted.map(fact => ({ ...fact, simulation: false }));
    state.registryIds = [...new Set(accepted.map(fact => fact.registryId))];
    const result = evaluateResponsePolicy(policy, state, now, await this.coverage(policy, state.facts, now));
    const decisions=result.decisions.map(decision=>({...decision,hypothetical:true as const,explanation:formatResponsePolicyExplanation(policy,decision.stageId,
      accepted.filter(fact=>decision.factIds.includes(fact.id)).map(fact=>({id:fact.id,incidentId:fact.incidentId,eventId:fact.openingSourceId,registryId:fact.registryId,
        sourceId:fact.sourceId,episodeId:fact.episodeId,...(fact.predicateIndex===undefined?{}:{predicateIndex:fact.predicateIndex}),
        eventName:fact.display?.eventName??'Hypothetical event',sourceAt:fact.firstSeenAt,confirmedAt:fact.occurredAt,originalSeverity:fact.originalSeverity,
        ...(fact.display?.value===undefined?{}:{value:fact.display.value}),...(fact.display?.unit?{unit:fact.display.unit}:{}),
        ...(fact.display?.locationName?{locationName:fact.display.locationName}:{}),...(fact.display?.receivedAt===undefined?{}:{receivedAt:fact.display.receivedAt})})),decision.kind)}));
    return { ...result, decisions, hypothetical:true as const, externalEffects: 0, recipientCounts: { state: 'unavailable', reason: 'I4_readonly_resolver_not_installed' } };
  }
  backfillPreview(raw: unknown, facts: unknown[], now: number) { return this.preview(raw, facts, now); }

  async readPolicy(tenantId: string, policyId: string, actorRef: string, revision?: number) {
    this.scope(tenantId, policyId); ref.parse(actorRef);
    if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) throw new Error('response_policy_denied');
    return this.store.transaction(tenantId, policyId, async tx => {
      const head = await tx.get<Head>('head', 'head');
      const raw = head && await tx.get<unknown>('revision', String(revision ?? head.revision));
      if (!raw) throw new Error('response_policy_denied');
      const policy = ResponsePolicySchema.parse(raw);
      if (policy.tenantId!==tenantId||policy.policyId!==policyId||policy.revision!==(revision??head?.revision)||!await this.authorizeConfiguredPolicy(tx,actorRef,policy)) throw new Error('response_policy_denied');
      if (head && revision !== undefined && revision !== head.revision) {
        const latest = await tx.get<unknown>('revision', String(head.revision));
        const current = latest == null ? null : ResponsePolicySchema.parse(latest);
        if (!current||current.tenantId!==tenantId||current.policyId!==policyId||current.revision!==head.revision||!await this.authorizeConfiguredPolicy(tx,actorRef,current))
          throw new Error('response_policy_denied');
      }
      return policy;
    });
  }

  async previewForActor(actorRef: string, raw: unknown, facts: unknown[], now: number, simulation?: unknown) {
    ref.parse(actorRef);
    const policy = ResponsePolicySchema.parse(raw);
    this.scope(policy.tenantId, policy.policyId);
    return this.store.transaction(policy.tenantId, policy.policyId, async tx => {
      if (!await this.authorizeConfiguredPolicy(tx,actorRef,policy)) throw new Error('response_policy_denied');
      const head = await tx.get<Head>('head', 'head');
      if (head) {
        const existing = await tx.get<unknown>('revision', String(head.revision));
        const current = existing == null ? null : ResponsePolicySchema.parse(existing);
        if (!current||current.tenantId!==policy.tenantId||current.policyId!==policy.policyId||current.revision!==head.revision||!await this.authorizeConfiguredPolicy(tx,actorRef,current))
          throw new Error('response_policy_denied');
      }
      return this.preview(policy, facts, now, simulation);
    });
  }

  private async policy(tx: PolicyTransaction, revision?: number) {
    const head = await tx.get<Head>('head', 'head');
    if (!head?.enabled) return null;
    const selected = revision ?? head.publishedRevision;
    if (selected === undefined || selected <= policyWithdrawalCutoff(head)) return null;
    const value = await tx.get<unknown>('revision', String(selected));
    if (!value) return null;
    if(typeof value==='object'&&value!==null&&Reflect.get(value,'schemaVersion')==='responsePolicyV2')return null;
    const policy = ResponsePolicyV1Schema.parse(value);
    return policy.state === 'published' ? policy : null;
  }

  private async inputPolicy(tx: PolicyTransaction) {
    const published = await this.policy(tx);
    if (!published) return null;
    const state = await tx.latestCase(locationKey(published.location));
    return state?.status === 'active' ? await this.policy(tx, state.revision) ?? published : published;
  }

  private async apply(tx: PolicyTransaction, published: ResponsePolicyV1, verified: VerifiedInput[], now: number) {
    now = Math.max(now, this.clock());
    const parsed = verified.map(cut => PolicyFactSchema.parse(cut.fact));
    if (!parsed.length || new Set(parsed.map(fact => this.factKey(fact))).size !== parsed.length ||
      new Set(parsed.map(fact => fact.id)).size !== parsed.length) return 'duplicate_or_missing_predicate_cut';
    const identities = new Map<string, string>();
    for (const value of parsed) {
      const key = this.occurrenceKey(value), identity = this.occurrenceIdentity(value);
      if (identities.has(key) && identities.get(key) !== identity) return 'occurrence_identity_conflict';
      identities.set(key, identity);
    }
    const fact = parsed[0];
    for (const value of parsed) if (value.tenantId !== fact.tenantId || locationKey(value.location) !== locationKey(fact.location) ||
      value.occurredAt !== fact.occurredAt || value.simulation || !value.clockVerified || value.clockErrorMs > published.maxClockErrorMs)
      return 'source_scope_or_clock_mismatch';
    if (fact.tenantId !== published.tenantId || locationKey(fact.location) !== locationKey(published.location) ||
      fact.location.revision !== published.location.revision) return 'source_scope_mismatch';
    if (fact.simulation || !fact.clockVerified || fact.clockErrorMs > published.maxClockErrorMs ||
      fact.occurredAt > now || now - fact.occurredAt > published.allowedLatenessMs) return 'source_stale_simulated_or_clock_unknown';
    let state = await tx.latestCase(locationKey(published.location));
    const head = await tx.get<Head>('head', 'head');
    if (!head) return 'policy_unavailable';
    if (state) {
      // Seed only the bounded current header, never scan historical cases or rewrite evidence.
      for (const previous of state.facts) {
        const conflict = await this.associateOccurrence(tx, previous, state.id);
        if (conflict) return conflict;
      }
      if (state.status === 'active' && state.revision <= policyWithdrawalCutoff(head)) await this.cancelCase(tx, state, head);
    }
    for (const value of parsed) {
      const association = await tx.get<OccurrenceCase>('occurrence_case', this.occurrenceKey(value));
      if (!association) continue;
      if (association.identityHash !== this.occurrenceIdentity(value)) return 'occurrence_identity_conflict';
      const owner = await tx.get<CaseState>('case', association.caseId);
      if (!owner) return 'occurrence_case_unavailable';
      if (owner.revision <= policyWithdrawalCutoff(head) || owner.status === 'withdrawn')
        return this.ignoreOccurrence(tx, value, 'occurrence_withdrawn');
      if (owner.status !== 'active') return this.ignoreOccurrence(tx, value, 'occurrence_already_closed');
      if (state && state.status === 'active' && state.id !== owner.id) return 'occurrence_case_conflict';
      state = owner;
    }
    if (state?.status !== 'active') {
      if (!parsed.some(value => value.qualifiedAtOpen)) return undefined;
      const caseBoundary = state ? (state.cancelledAt ?? state.closedAt ?? state.updatedAt) : undefined;
      const boundary = caseBoundary === undefined ? head.withdrawnAt : Math.max(caseBoundary, head.withdrawnAt ?? 0);
      if (boundary !== undefined && (fact.firstSeenAt < boundary || now < boundary + published.cooldownMs)) return 'case_closed_or_cooldown';
      if (now < published.effectiveFrom || published.effectiveUntil !== undefined && now >= published.effectiveUntil) return 'policy_not_effective';
      if ((await tx.activeCases(129)).length >= 128) return 'policy_active_case_capacity';
      state = this.newCase(published, policyHash([this.occurrenceKey(fact), fact.openingSourceId]), now);
    }
    const policy = await this.policy(tx, state.revision);
    if (!policy) return 'pinned_policy_unavailable';
    state.facts = state.facts.filter(previous => previous.status !== 'closed' || now - previous.occurredAt <= policy.windowMs);
    for (const value of parsed) {
      const selector = policy.selectors.find(item => item.kind === value.kind && item.sourceId === value.sourceId &&
        item.registryIds.includes(value.registryId) && item.domainClass === value.domainClass &&
        (!item.ruleRevisions || item.ruleRevisions.includes(value.ruleRevisionId ?? '')) &&
        (item.predicateIndex === undefined || item.predicateIndex === value.predicateIndex));
      if (!selector) return 'source_selector_unmatched';
      if (state.facts.some(previous => this.factKey(previous) === this.factKey(value) && previous.occurredAt > value.occurredAt)) return 'source_reordered';
      const same = state.facts.find(item => this.factKey(item) === this.factKey(value));
      if (!same && state.facts.length >= policy.maxSources) return 'case_source_capacity';
      if (!state.registryIds.includes(value.registryId) && state.registryIds.length >= 64) return 'case_registry_capacity';
      this.mergeFact(state, value);
    }
    for (const value of parsed) {
      const conflict = await this.associateOccurrence(tx, value, state.id);
      if (conflict) return conflict;
      await tx.append('verified-fact', value.id, value);
    }
    await this.evaluateAndCommit(tx, policy, state, now, verified);
    return undefined;
  }

  private async evaluateAndCommit(tx: PolicyTransaction, policy: ResponsePolicyV1, state: CaseState, now: number, inputs: VerifiedInput[] = [], requireDeterminate = false,
    preparedCoverage?:ReadonlyMap<string,PolicyCoverageProof>) {
    const evaluationState = structuredClone(state);
    const current: VerifiedInput[] = [];
    for (let index = 0; index < state.facts.length; index++) {
      const fact = state.facts[index];
      const cut = inputs.find(input => input.fact.id === fact.id) ??
        (this.authority.verifyRetainedFact ? await this.ownerRead(() => this.authority.verifyRetainedFact!(fact, policy), policy.freshnessMs) : null);
      if (!cut || cut.validUntil <= Math.max(now, this.clock()) || policyHash(cut.fact) !== policyHash(fact) || !await this.authority.assertCurrent(tx, cut))
        evaluationState.facts[index] = { ...fact, status: 'unknown' };
      else current.push(cut);
    }
    const coverage = preparedCoverage??await this.coverage(policy, evaluationState.facts, now);
    const roots=await this.effectiveRoots?.(tx,policy,evaluationState.facts)??new Map<string,LedgerEffectiveRootsProof>();
    const predicateProofs=await this.predicateProofs?.(tx,policy,evaluationState.facts)??new Map<string,PredicateTransitionProof>();
    const result = evaluateResponsePolicy(policy, evaluationState, Math.max(now, this.clock()), coverage, roots, predicateProofs);
    if(requireDeterminate && (result.reasons.length!==policy.stages.length||policy.stages.some(stage=>
      result.reasons.filter(reason=>reason.stageId===stage.id&&['qualified','not_matched'].includes(reason.state)).length!==1)))
      throw new Error('response_policy_timer_evidence_unknown');
    result.state.facts = state.facts;
    if(state.status==='active'&&result.state.status==='closed'&&policy.followUp?.verificationRequired)throw new Error('response_policy_task_verification_unavailable');
    for (const cut of current) if (!await this.authority.assertCurrent(tx, cut) || cut.validUntil <= Math.max(now, this.clock()))
      throw new Error('response_policy_authority_changed');
    const appended: ActionableFact[] = [];
    for (const decision of result.decisions) {
      const stage = policy.stages.find(item => item.id === decision.stageId)!;
      const facts = result.state.facts.filter(fact => decision.factIds.includes(fact.id));
      const reminder = decision.kind === 'reminder' ? result.state.stages[stage.id].lastReminderAt : null;
      const fact: ActionableFact = { id: `response-occurrence:${policyHash([state.id, stage.id, reminder])}`,
        tenantId: state.tenantId, policyId: state.policyId, policyRevision: state.revision, caseId: state.id,
        stageId: stage.id, severity: stage.severity, occurredAt: reminder ?? result.state.stages[stage.id].at,
        factIds: decision.factIds, incidentIds: [...new Set(facts.map(item => item.incidentId))],
        registryIds: [...new Set(facts.map(item => item.registryId))], routeRefs: stage.routeRefs,
        reason: decision.reason, kind: decision.kind };
      await tx.append('actionable', fact.id, fact);
      appended.push(fact);
    }
    const traceId=`${state.id}:${result.state.version}`,trace={at:now,reasons:result.reasons};
    await tx.append('trace', traceId, trace);
    await tx.put('case', state.id, result.state);
    if (this.captureActionable) for (const fact of appended) await this.captureActionable(tx, fact);
    if(state.status==='active'&&result.state.status==='closed'&&policy.notifications?.mode!=='disabled'&&policy.notifications?.occasions.includes('resolution')){
      if(!isResolutionExecutionCapability(this.resolutionCapability))throw new Error('response_policy_resolution_execution_unavailable');
      appended.push(await this.resolutionCapability.captureAutomaticInSession(tx,policy,state,result.state,traceId,trace));
    }
    await this.projectResult?.(tx, policy, result.state, appended);
  }

  private async coverage(policy: ResponsePolicyV1, facts: PolicyFact[], now: number) {
    const result = new Map<string, PolicyCoverageProof>();
    if (!this.coverageOwner) return result;
    for (const fact of facts) {
      if (!policy.stages.some(stage => {
        return durationSelectors(stage.condition).some(id => policy.selectors.some(selector => selector.id === id && selector.sourceId === fact.sourceId));
      })) continue;
      try {
        const proof = PolicyCoverageProofSchema.parse(await this.ownerRead(() => this.coverageOwner!.current({ policy, fact, now }), policy.freshnessMs));
        result.set(fact.id, proof);
      } catch { /* Missing current coverage remains unknown; sampled D4 points are not a fallback. */ }
    }
    return result;
  }

  private async currentFact(policy: ResponsePolicyV1, previous: PolicyFact): Promise<VerifiedInput | null> {
    if(previous.kind==='rule'&&previous.status==='observed_occurrence'&&previous.predicateTransition)
      return this.authority.verifyRetainedFact?this.ownerRead(()=>this.authority.verifyRetainedFact!(previous,policy),policy.freshnessMs):null;
    if (previous.kind !== 'rule') return this.ownerRead(() => this.authority.verifyExternal(previous.id, policy), policy.freshnessMs);
    if (!this.checkpointOwner) return null;
    const raw = await this.ownerRead(() => this.checkpointOwner!.current({ tenantId: previous.tenantId, registryId: previous.registryId,
      ruleId: previous.sourceId, episodeId: previous.episodeId }), policy.freshnessMs);
    const parsed = RuleCheckpointV1Schema.safeParse(raw);
    if (!parsed.success) return null;
    const checkpoint = parsed.data;
    this.verifyHash(checkpoint);
    const previousCut = previous.checkpoint;
    if (!previousCut) return null;
    if (checkpoint.tenantId !== previous.tenantId || checkpoint.registryId !== previous.registryId ||
      checkpoint.ruleId !== previous.sourceId || checkpoint.episodeId !== previous.episodeId ||
      checkpoint.streamGeneration !== previousCut.streamGeneration || checkpoint.decisionThrough < previousCut.decisionThrough)
      return null;
    // Owner readback updates sampled support only; the separate coverage owner is still required.
    const predicate = checkpoint.predicates.find(item => item.index === previous.predicateIndex);
    if (!predicate) return null;
    const values = this.authority.verifyCheckpoint ? await this.ownerRead(() => this.authority.verifyCheckpoint!(checkpoint, policy), policy.freshnessMs) : null;
    const verified = values?.find(value => this.factKey(value.fact) === this.factKey(previous));
    if (!verified || verified.fact.checkpoint?.id !== checkpoint.checkpointId || verified.fact.checkpoint.hash !== checkpoint.payloadHash ||
      verified.fact.tenantId !== previous.tenantId || locationKey(verified.fact.location) !== locationKey(previous.location) ||
      verified.fact.location.revision !== previous.location.revision ||
      verified.fact.checkpoint.streamGeneration !== checkpoint.streamGeneration || verified.fact.checkpoint.decisionThrough !== checkpoint.decisionThrough ||
      verified.fact.occurredAt !== Date.parse(checkpoint.occurredAt) || verified.fact.predicateTrue !== (predicate.result === 'true') ||
      verified.fact.checkpoint.runGeneration !== predicate.run.generation || verified.fact.ruleRevisionId !== checkpoint.ruleRevisionId ||
      verified.fact.roots.some(root => !checkpoint.sources.some(source => source.eventId === root)) ||
      predicate.result === 'unknown' && checkpoint.episodeState!=='closed' && verified.fact.status !== 'unknown' || checkpoint.episodeState === 'closed' && verified.fact.status !== 'closed')
      return null;
    PolicyFactSchema.parse(verified.fact);
    return verified;
  }

  private verifyMilestoneFact(input: RuleMilestoneV1, fact: PolicyFact) {
    PolicyFactSchema.parse(fact);
    const predicate = input.checkpoint.predicates.find(item => item.index === fact.predicateIndex);
    if (fact.kind !== 'rule' || fact.tenantId !== input.tenantId || fact.registryId !== input.registryId ||
      fact.sourceId !== input.ruleId || fact.episodeId !== input.episodeId || fact.ruleRevisionId !== input.checkpoint.ruleRevisionId ||
      fact.location.siteId !== input.checkpoint.siteId || fact.checkpoint?.id !== input.checkpoint.checkpointId ||
      fact.checkpoint.hash !== input.checkpoint.payloadHash || fact.checkpoint.streamGeneration !== input.streamGeneration ||
      fact.checkpoint.decisionThrough !== input.checkpoint.decisionThrough || !predicate ||
      fact.checkpoint.runGeneration !== predicate.run.generation || fact.predicateTrue !== (predicate.result === 'true') ||
      fact.occurredAt !== Date.parse(input.checkpoint.occurredAt) ||
      fact.roots.some(root => !input.checkpoint.sources.some(source => source.eventId === root)) ||
      input.kind === 'opened' && fact.qualifiedAtOpen !== (predicate.result === 'true') ||
      input.kind === 'opened' && !input.checkpoint.sources.some(source => source.eventId === fact.openingSourceId) ||
      predicate.result === 'unknown' && input.kind!=='closed' && fact.status !== 'unknown' ||
      input.kind === 'closed' && (fact.status !== 'closed' || fact.closedAt !== Date.parse(input.close!.closedAt)))
      throw new Error('verified_source_cut_mismatch');
  }
  private verifyHash(value: { payloadHash: string }) {
    const { payloadHash, ...fields } = value;
    if (policyHash(fields) !== payloadHash) throw new Error('committed_source_digest_mismatch');
  }
  private newCase(policy: ResponsePolicyV1|ResponsePolicyV2, anchor: string, now: number): CaseState {
    return { id: `response-case:${policyHash([policy.tenantId, policy.policyId, locationKey(policy.location), anchor])}`,
      tenantId: policy.tenantId, policyId: policy.policyId, revision: policy.revision,
      locationKey: locationKey(policy.location), openedAt: now, updatedAt: now, status: 'active', version: 0,
      facts: [], registryIds: [], stages: {}, acknowledged: false, timerGeneration: 0 };
  }
  private factKey(fact: PolicyFact) { const key=[fact.kind,fact.registryId,fact.sourceId,fact.episodeId,fact.predicateIndex??null];
    return policyHash(fact.kind==='rule'&&fact.status==='observed_occurrence'&&fact.predicateTransition?[...key,'predicate_transition',fact.predicateTransition.runGeneration]:key); }
  private occurrenceKey(fact: PolicyFact) { return policyHash([fact.kind, fact.registryId, fact.sourceId, fact.episodeId]); }
  private occurrenceIdentity(fact: PolicyFact) {
    return policyHash([this.occurrenceKey(fact), fact.openingSourceId, fact.firstSeenAt, fact.incidentId,
      fact.location, fact.sourceRevision, fact.ruleRevisionId ?? null]);
  }
  private async associateOccurrence(tx: PolicyTransaction, fact: PolicyFact, caseId: string) {
    const key = this.occurrenceKey(fact);
    const value = { identityHash: this.occurrenceIdentity(fact), caseId };
    const existing = await tx.get<OccurrenceCase>('occurrence_case', key);
    if (existing && (existing.identityHash !== value.identityHash || existing.caseId !== caseId)) return 'occurrence_identity_conflict';
    await tx.append('occurrence_case', key, value);
    return undefined;
  }
  private async ignoreOccurrence(tx: PolicyTransaction, fact: PolicyFact, reason: string): Promise<undefined> {
    await tx.append('occurrence_disposition', fact.id, { occurrenceKey: this.occurrenceKey(fact), reason });
    return undefined;
  }
  private async cancelCase(tx: PolicyTransaction, state: CaseState, head: Head) {
    state.status = 'withdrawn'; state.dueAt = undefined; state.timerGeneration++; state.version++;
    state.cancelledAt = Math.max(head.withdrawnAt ?? 0, state.updatedAt);
    state.updatedAt = Math.max(this.clock(), state.updatedAt);
    await tx.put('case', state.id, state);
    await tx.append('case_withdrawal', `${state.id}:${policyWithdrawalCutoff(head)}`,
      { caseId: state.id, revision: state.revision, withdrawnThroughRevision: policyWithdrawalCutoff(head), at: state.cancelledAt });
  }
  private mergeFact(state: CaseState, fact: PolicyFact) {
    if (!state.registryIds.includes(fact.registryId)) state.registryIds.push(fact.registryId);
    const index = state.facts.findIndex(item => this.factKey(item) === this.factKey(fact));
    if (index < 0) state.facts.push(fact); else state.facts[index] = fact;
  }
  private receipt(input: RuleMilestoneV1, checkpoint: Checkpoint, status: 'accepted' | 'duplicate' | 'held', reason?: string) {
    return RuleMilestoneReceiptV1Schema.parse({ data: { contractVersion: input.contractVersion, status,
      tenantId: input.tenantId, registryId: input.registryId, ruleId: input.ruleId, episodeId: input.episodeId,
      streamGeneration: input.streamGeneration, operationSequence: input.operationSequence, milestoneId: input.milestoneId,
      payloadHash: input.payloadHash, receivedThrough: checkpoint.received, appliedThrough: checkpoint.applied, ...(reason ? { reason } : {}) } });
  }
  private scope(tenantId: string, policyId: string) {
    ref.parse(tenantId); ref.parse(policyId);
    if(['d4-source:','i4-occurrence:','i4-tenant:','i3-ledger-deadline:'].some(prefix=>policyId.startsWith(prefix)))throw new Error('response_policy_reserved_identifier');
  }
  private async authorizeConfiguredPolicy(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV1|ResponsePolicyV2){
    return policy.schemaVersion==='responsePolicyV1'?this.authority.authorizePolicy(tx,actorRef,policy):
      await this.authority.authorizePolicyV2?.(tx,actorRef,policy)===true;
  }
  private async ownerRead<T>(read: () => Promise<T>, freshnessMs: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([read(), new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('owner_read_unavailable')), Math.min(freshnessMs, 5_000));
      })]);
    } catch { return null; } finally { if (timer) clearTimeout(timer); }
  }
}
