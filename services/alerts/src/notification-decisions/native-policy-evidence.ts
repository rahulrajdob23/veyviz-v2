import {createHash} from 'node:crypto';
import {z} from 'zod';
import {DrawingRuleRevisionV2Schema,MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {CaptureClockReceiptSchema,type CaptureClockReceipt} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {RuleImmutableOccurrenceReadResultV1Schema,verifyImmutableOccurrenceCut,type RuleImmutableOccurrenceCutV1,type RuleImmutableOccurrenceReadV1} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import type {RuleActionableTimerOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import type {ClientSession} from 'mongoose';
import type {ResponsePolicy} from '@veyviz/contracts/dist/response-policy-v2';
import {RuleCheckpointV1Schema,RuleMilestoneV1Schema,type RuleCheckpointV1,type RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {RuleEpisodeOpenSchema,ruleEpisodeHash} from '../dto/rule-episode.dto';
import {CoverageProofV1Schema,PolicyFactSchema,policyHash,type ActionableFact,type CaseState,type CoverageProofV1,type PolicyCoverageProof,type LedgerEffectiveRootsProof,type PredicateTransitionProof,type PolicyTransaction,type ResponsePolicyV1,type VerifiedInput} from '../response-policy/response-policy.contract';

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
export const nativeEvidenceHash=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const unavailable=()=>new Error('native_policy_evidence_unavailable');
const checkpoint=(raw:unknown)=>{const value=RuleCheckpointV1Schema.parse(raw),{payloadHash,...body}=value;
  if(nativeEvidenceHash(body)!==payloadHash)throw unavailable();return value;};
const milestone=(raw:unknown)=>{const value=RuleMilestoneV1Schema.parse(raw),{payloadHash,...body}=value;
  if(nativeEvidenceHash(body)!==payloadHash)throw unavailable();checkpoint(value.checkpoint);return value;};
type Scope={tenantId:string;registryId:string;ruleId:string;episodeId:string;streamGeneration:number;throughDecision:number};
type Page=Scope&{snapshotToken:string;after:number;limit:number};
/** These ports are existing owner readbacks, never data supplied by a milestone sender. */
export interface NativePolicyEvidencePorts{
  readCheckpoint(scope:Pick<Scope,'tenantId'|'registryId'|'ruleId'|'episodeId'>&{streamGeneration?:number}):Promise<unknown>;
  readEvidencePage(scope:Page):Promise<unknown>;
  readCountCut(scope:Page&{countCutId:string}):Promise<unknown>;
  readMilestones(scope:Page):Promise<unknown>;
  readSources(scope:Scope&{checkpointId:string}):Promise<unknown>;
  readCaptureClockReceipt(scope:{tenantId:string;registryId:string;publisherId:string;eventId:string;framePayloadHash:string}):Promise<unknown>;
  readImmutableOccurrence?(scope:Omit<RuleImmutableOccurrenceReadV1,'internalToken'>):Promise<unknown>;
  /** Trusted composition port: verify the actual published policy and complete current owner membership.
   * The returned mapping is a snapshot, never an action lease or a substitute for SOURCE/work/purge fences. */
  resolveNamedLocation?(input:{policy:ResponsePolicy;checkpoint:RuleCheckpointV1}):Promise<ResponsePolicy['location']|null>;
}
export type NativePolicyOpening={milestone:RuleMilestoneV1;payload:unknown;payloadHash:string;incidentId:string;
  severity:'low'|'medium'|'high'|'critical';sourceRevision:number};
export const NATIVE_POLICY_TIMER_EVIDENCE='NATIVE_POLICY_TIMER_EVIDENCE';
export type PreparedNativePolicyEvidenceSet={policyHash:string;factSnapshotHash:string;inputs:VerifiedInput[];
  coverage:ReadonlyMap<string,CoverageProofV1>;currentHeads:RuleActionableTimerOperationV1['heads'];closedCuts:RuleImmutableOccurrenceCutV1[];validUntil:number};
export type NativeImmutableTimerOperation=RuleActionableTimerOperationV1&{immutableCuts:RuleImmutableOccurrenceCutV1[]};
export interface NativePolicyTimerEvidenceOwner{
  prepareTimerAuxiliary?(evidence:PreparedNativePolicyEvidenceSet):Promise<{inputs:VerifiedInput[];coverage:Map<string,PolicyCoverageProof>;lineage:Map<string,LedgerEffectiveRootsProof>;proofHash?:string}>;
  effectiveLedgerRootsInSession?(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet):Promise<Map<string,LedgerEffectiveRootsProof>>;
  predicateInputsFor?(evidence:PreparedNativePolicyEvidenceSet):VerifiedInput[];
  predicateProofHashFor?(evidence:PreparedNativePolicyEvidenceSet):string|undefined;
  predicateProofsInSession?(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet):Promise<Map<string,PredicateTransitionProof>>;
  prepare(input:{policy:ResponsePolicyV1;state:CaseState;now:number}):Promise<PreparedNativePolicyEvidenceSet>;
  /** Bind only privately issued evidence to the exact current-head operation before enrollment. */
  bindOperation(evidence:PreparedNativePolicyEvidenceSet,operation:RuleActionableTimerOperationV1):void;
  withEvidence<T>(evidence:PreparedNativePolicyEvidenceSet,operation:RuleActionableTimerOperationV1,
    work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>;
  captureInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,fact:ActionableFact):Promise<unknown>;
  runInSession<T>(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,
    work:(wrapped:PolicyTransaction)=>Promise<T>):Promise<T>;
  withImmutableTimer?<T>(input:{policy:ResponsePolicyV1;state:CaseState;evidence:PreparedNativePolicyEvidenceSet;attemptGeneration:number},
    work:(tx:PolicyTransaction,operation:NativeImmutableTimerOperation,check:()=>Promise<boolean>)=>Promise<T>):Promise<T>;
}
const envelope=z.object({data:z.object({}).passthrough()}).passthrough();
const data=(raw:unknown)=>envelope.parse(raw).data;
const quality=(value:Record<string,unknown>)=>{const parsed=z.object({status:z.enum(['complete','incomplete'])}).parse(value.quality);
  if(value.resetRequired===true)throw unavailable();return parsed.status;};

/** Unmounted native adapter. The caller separately fences current heads and immutable historical cuts in its transaction. */
export class NativePolicyEvidenceAdapter{
  constructor(private readonly ports:NativePolicyEvidencePorts,private readonly clock:()=>number=Date.now){}

  async prepare(policy:ResponsePolicy,projectionRaw:unknown,original:NativePolicyOpening){
    return this.prepareRead(policy,projectionRaw,original,false);
  }
  /** Historical opening bytes prove their capture-time grant, not a current authority lease. */
  async prepareRetainedOpening(policy:ResponsePolicy,projectionRaw:unknown,original:NativePolicyOpening){
    return this.prepareRead(policy,projectionRaw,original,false,undefined,'opening');
  }
  /** Current cut still requires the latest grant; older verified captures need not renew their original grants. */
  async prepareCurrentWithRetainedHistory(policy:ResponsePolicy,projectionRaw:unknown,original:NativePolicyOpening){
    return this.prepareRead(policy,projectionRaw,original,false,undefined,'current');
  }
  /** Historical candidates are not current inputs or authorization. The caller must separately
   * verify the accepted Alerts milestone and acquire/fence the real current native operation. */
  async preparePredicateTransitions(policy:ResponsePolicy,projectionRaw:unknown,original:NativePolicyOpening){
    const result=await this.prepareRead(policy,projectionRaw,original,true);
    if(!('predicateTransitions' in result))throw unavailable();
    return result.predicateTransitions;
  }
  async discoverPredicateTransition(policy:ResponsePolicy,projectionRaw:unknown,original:NativePolicyOpening,milestoneId:string,indexes:number[]){
    const result=await this.prepareRead(policy,projectionRaw,original,true,{milestoneId,indexes});
    if(!('predicateTransitions' in result)||!('predicateDispositions' in result))throw unavailable();
    return {candidates:result.predicateTransitions,dispositions:result.predicateDispositions};
  }
  private async prepareRead(policy:ResponsePolicy,projectionRaw:unknown,original:NativePolicyOpening,historicalPoint:boolean,target?:{milestoneId:string;indexes:number[]},retained?:'opening'|'current'){
    const now=this.clock(),opening=milestone(original.milestone),payload=RuleEpisodeOpenSchema.parse(original.payload);
    const projection=MeasurementConfigProjectionV2Schema.parse(projectionRaw);
    if(!Number.isSafeInteger(now)||opening.kind!=='opened'||opening.operationSequence!==1||
      ruleEpisodeHash(payload)!==original.payloadHash||payload.tenantId!==policy.tenantId||payload.tenantId!==opening.tenantId||
      payload.registryId!==opening.registryId||payload.ruleId!==opening.ruleId||payload.episodeId!==opening.episodeId||
      payload.ruleRevisionId!==opening.checkpoint.ruleRevisionId||payload.ruleHash!==opening.checkpoint.ruleHash||
      payload.siteId!==projection.siteId||payload.cameraId!==projection.cameraId||payload.geometryId!==opening.checkpoint.geometry.id||
      payload.geometryRevisionId!==opening.checkpoint.geometry.revisionId||payload.geometryHash!==opening.checkpoint.geometry.hash||
      payload.calibrationVersion!==opening.checkpoint.geometry.calibrationVersion||Date.parse(payload.openedAt)!==Date.parse(opening.checkpoint.occurredAt)||
      !opening.checkpoint.sources.some(source=>source.eventId===payload.sourceEventId)||!Number.isSafeInteger(original.sourceRevision)||original.sourceRevision<1)
      throw unavailable();
    const scope={tenantId:opening.tenantId,registryId:opening.registryId,ruleId:opening.ruleId,episodeId:opening.episodeId};
    const head=data(await this.ports.readCheckpoint({...scope,streamGeneration:opening.streamGeneration}));
    if(quality(head)!=='complete'||typeof head.snapshotToken!=='string')throw unavailable();
    let latest=checkpoint(head.checkpoint);const start=opening.checkpoint.decisionThrough;
    if(latest.tenantId!==scope.tenantId||latest.registryId!==scope.registryId||latest.ruleId!==scope.ruleId||latest.episodeId!==scope.episodeId||
      latest.streamGeneration!==opening.streamGeneration||latest.decisionThrough<start||
      head.throughDecision!==latest.decisionThrough||head.throughOperation!==latest.milestoneThrough)throw unavailable();
    if(latest.episodeState==='closed'&&this.ports.readImmutableOccurrence){if(historicalPoint)throw unavailable();return this.prepareClosed(policy,original,opening);}
    if(latest.decisionThrough-start>=16384)throw unavailable();
    const pinned={...scope,streamGeneration:latest.streamGeneration,throughDecision:latest.decisionThrough,snapshotToken:head.snapshotToken,limit:100};
    const history:RuleCheckpointV1[]=[];
    const decisionSources=new Map<string,{eventId:string;occurredAt:number}>();
    let after=start-1;
    while(after<latest.decisionThrough){
      const page=data(await this.ports.readEvidencePage({...pinned,after})),status=quality(page);
      if(page.snapshotToken!==pinned.snapshotToken||page.throughDecision!==latest.decisionThrough||!Array.isArray(page.items)||!page.items.length||page.items.length>100)throw unavailable();
      for(const raw of page.items){
        const row=z.object({decisionId:z.string(),sourceEventId:z.string().min(1).optional(),occurredAt:z.number().int().nonnegative().optional(),checkpoint:RuleCheckpointV1Schema}).parse(raw),cut=checkpoint(row.checkpoint);
        if(cut.decisionThrough!==++after||cut.checkpointId!==row.decisionId||cut.tenantId!==scope.tenantId||cut.registryId!==scope.registryId||
          cut.ruleId!==scope.ruleId||cut.episodeId!==scope.episodeId||cut.streamGeneration!==latest.streamGeneration||after>latest.decisionThrough)throw unavailable();
        if(row.sourceEventId!==undefined&&row.occurredAt===Date.parse(cut.occurredAt))
          decisionSources.set(cut.checkpointId,{eventId:row.sourceEventId,occurredAt:row.occurredAt});
        history.push(cut);
      }
      if(page.next!==(after===latest.decisionThrough?null:after)||status!==(after===latest.decisionThrough?'complete':'incomplete'))throw unavailable();
    }
    if(history[0]?.payloadHash!==opening.checkpoint.payloadHash||history.at(-1)?.payloadHash!==latest.payloadHash)throw unavailable();
    const milestones:RuleMilestoneV1[]=[];after=0;
    while(after<latest.milestoneThrough){
      const page=data(await this.ports.readMilestones({...pinned,after})),status=quality(page);
      if(page.snapshotToken!==pinned.snapshotToken||page.throughOperation!==latest.milestoneThrough||!Array.isArray(page.items)||!page.items.length||page.items.length>100)throw unavailable();
      for(const raw of page.items){const item=milestone(raw);
        if(item.operationSequence!==++after||item.tenantId!==scope.tenantId||item.registryId!==scope.registryId||item.ruleId!==scope.ruleId||
          item.episodeId!==scope.episodeId||item.streamGeneration!==latest.streamGeneration||
          !history.some(cut=>cut.checkpointId===item.checkpoint.checkpointId&&cut.payloadHash===item.checkpoint.payloadHash))throw unavailable();
        milestones.push(item);
      }
      if(page.next!==(after===latest.milestoneThrough?null:after)||status!==(after===latest.milestoneThrough?'complete':'incomplete'))throw unavailable();
    }
    if(milestones[0]?.payloadHash!==opening.payloadHash)throw unavailable();
    const closed=milestones.filter(value=>value.kind==='closed');
    if(closed.length>1||(latest.episodeState==='closed')!==(closed.length===1))throw unavailable();
    // The exact count cut proves membership of samples; only the immutable opening identifies an occurrence.
    let count=0;after=0;
    do{
      const page=data(await this.ports.readCountCut({...pinned,after,countCutId:latest.counts.countCutId}));quality(page);
      if(page.snapshotToken!==pinned.snapshotToken||page.countCutId!==latest.counts.countCutId||page.countCutDigest!==latest.counts.countCutDigest||
        page.throughDecision!==latest.decisionThrough||page.qualifyingDecisionThrough!==latest.counts.qualifyingDecisionThrough||!Array.isArray(page.items)||page.items.length>100)throw unavailable();
      for(const raw of page.items){const item=z.object({decisionSequence:z.number().int(),decisionId:z.string(),sourceRangeRef:z.string(),sourceSetDigest:z.string()}).parse(raw);
        const cut=history.find(value=>value.decisionThrough===item.decisionSequence);
        if(!cut||item.decisionSequence<=after||cut.condition.result!=='true'||item.decisionId!==cut.checkpointId||item.sourceRangeRef!==cut.checkpointId||
          item.sourceSetDigest!==nativeEvidenceHash(cut.sources))throw unavailable();
        after=item.decisionSequence;count++;
      }
      if(page.next===null)break;
      if(!page.items.length||page.next!==after||count>history.length)throw unavailable();
    }while(true);
    if(count!==latest.counts.qualifyingDecisionThrough)throw unavailable();
    if(closed.length){latest=closed[0].checkpoint;history.splice(history.findIndex(cut=>cut.payloadHash===latest.payloadHash)+1);}
    const rule=projection.rules.find(value=>value.ruleId===scope.ruleId&&value.ruleRevisionId===latest.ruleRevisionId&&value.ruleHash===latest.ruleHash&&
      value.active&&value.enabled&&value.reviewStatus==='approved');
    const geometry=projection.geometries.find(value=>value.geometryId===latest.geometry.id&&value.geometryRevisionId===latest.geometry.revisionId&&value.geometryHash===latest.geometry.hash);
    if(!rule||!geometry||projection.tenantId!==scope.tenantId||projection.registryId!==scope.registryId||projection.siteId!==latest.siteId||
      projection.projectionSeq!==latest.geometry.projectionSeq||projection.calibrationVersion!==latest.geometry.calibrationVersion||
      projection.geometryRevisionIdByRuleId[rule.ruleId]!==geometry.geometryRevisionId||rule.geometryId!==geometry.geometryId||
      payload.measurementBindingIds.length!==rule.measurementBindingIds.length||payload.measurementBindingIds.some(id=>!rule.measurementBindingIds.includes(id)))throw unavailable();
    const clocks=new Map<string,CaptureClockReceipt>();
    let validUntil=Number.MAX_SAFE_INTEGER;
    for(const cut of history){
      if(cut.ruleRevisionId!==rule.ruleRevisionId||cut.ruleHash!==rule.ruleHash||nativeEvidenceHash(cut.geometry)!==nativeEvidenceHash(latest.geometry)||
        cut.condition.operator!==rule.condition.operator||cut.predicates.length!==rule.condition.predicates.length||Date.parse(cut.occurredAt)>now)throw unavailable();
      const sourceRead=data(await this.ports.readSources({...scope,streamGeneration:cut.streamGeneration,throughDecision:cut.decisionThrough,checkpointId:cut.checkpointId}));
      if(quality(sourceRead)!=='complete'||sourceRead.checkpointId!==cut.checkpointId||sourceRead.payloadHash!==cut.payloadHash||!Array.isArray(sourceRead.sources)||
        sourceRead.sources.length!==cut.sources.length)throw unavailable();
      for(const source of cut.sources){
        const binding=projection.bindings.find(value=>value.measurementBindingId===source.measurementBindingId&&value.enabled);
        if(!binding||!rule.measurementBindingIds.includes(source.measurementBindingId)||binding.bindingRevisionId!==source.bindingRevisionId||binding.bindingHash!==source.bindingHash||
          binding.geometryId!==source.geometryId||projection.geometryRevisionIdByMeasurementBindingId[source.measurementBindingId]!==source.geometryRevisionId||
          !sourceRead.sources.some(raw=>nativeEvidenceHash(z.object({reference:z.unknown()}).parse(raw).reference)===nativeEvidenceHash(source)))throw unavailable();
        const key=nativeEvidenceHash([source.publisherId,source.eventId,source.payloadHash]);
        if(!clocks.has(key)){
          const raw=data(await this.ports.readCaptureClockReceipt({tenantId:scope.tenantId,registryId:scope.registryId,publisherId:source.publisherId,eventId:source.eventId,framePayloadHash:source.payloadHash}));
          const receipt=CaptureClockReceiptSchema.parse(raw);
          if(receipt.tenantId!==scope.tenantId||receipt.registryId!==scope.registryId||receipt.publisherId!==source.publisherId||receipt.eventId!==source.eventId||
            receipt.framePayloadHash!==source.payloadHash||receipt.projectionSeq!==projection.projectionSeq||receipt.projectionHash!==nativeEvidenceHash(projection)||
            receipt.calibrationVersion!==projection.calibrationVersion||receipt.capturedAt!==Date.parse(source.occurredAt)||receipt.upperAt>now)throw unavailable();
          clocks.set(key,receipt);
        }
        const originalGrantExpiry=Date.parse(source.configuredEvaluationExpiresAt),captured=clocks.get(key);
        if(retained&&(!Number.isSafeInteger(originalGrantExpiry)||!captured||captured.upperAt>originalGrantExpiry))throw unavailable();
        if(retained==='opening')continue;
        if(retained==='current'?cut.payloadHash===latest.payloadHash:!historicalPoint||cut.payloadHash===latest.payloadHash)
          validUntil=Math.min(validUntil,originalGrantExpiry);
      }
    }
    await this.verifyLocation(policy,latest);
    const verifiedAt=this.clock();validUntil=Math.min(validUntil,verifiedAt+5000);
    if(validUntil<=verifiedAt)throw unavailable();
    const clockFor=(source:RuleCheckpointV1['sources'][number])=>clocks.get(nativeEvidenceHash([source.publisherId,source.eventId,source.payloadHash]))!;
    // Private readback candidates only: registration still requires the accepted milestone,
    // original SOURCE and local policy/case fences in the eventual owner transaction.
    const predicateTransitions:Array<{milestone:RuleMilestoneV1;checkpoint:RuleCheckpointV1;predicateIndex:number;runGeneration:number;receipt:CaptureClockReceipt;priorReceipts:CaptureClockReceipt[];supportReceipts:CaptureClockReceipt[];lowerAt:number;upperAt:number}>=[];
    const predicateDispositions:Array<{predicateIndex:number;runGeneration:number;status:'proved'|'indeterminate'|'not_applicable';reason:string;evidenceHash:string}>=[];
    if(target&&(!target.indexes.length||new Set(target.indexes).size!==target.indexes.length||target.indexes.some(index=>!Number.isInteger(index)||index<0||index>15)))throw unavailable();
    const selected=target?milestones.filter(item=>item.milestoneId===target.milestoneId):milestones.filter(item=>item.kind==='evidence'&&item.boundary==='predicate_transition');
    if(target&&(selected.length!==1||selected[0].kind!=='evidence'||selected[0].boundary!=='predicate_transition'))throw unavailable();
    for(const item of selected){
      const index=history.findIndex(cut=>cut.payloadHash===item.checkpoint.payloadHash);
      if(index<1)throw unavailable();
      const prior=history[index-1],cut=history[index],decision=decisionSources.get(cut.checkpointId);
      if(!decision||prior.decisionThrough+1!==cut.decisionThrough)throw unavailable();
      const indexes=target?target.indexes:cut.predicates.map(value=>value.index);
      for(const predicateIndex of indexes){
        const predicate=cut.predicates.find(value=>value.index===predicateIndex),before=prior.predicates.find(value=>value.index===predicateIndex);
        if(!predicate||!before)throw unavailable();
        const evidenceHash=nativeEvidenceHash([item.payloadHash,prior.payloadHash,cut.payloadHash,decision,predicateIndex,prior.sources.map(clockFor),cut.sources.map(clockFor)]);
        const disposition=(status:'proved'|'indeterminate'|'not_applicable',reason:string,hash=evidenceHash)=>{
          if(target)predicateDispositions.push({predicateIndex,runGeneration:predicate.run.generation,status,reason,evidenceHash:hash});};
        if(predicate.result==='unknown'){disposition('indeterminate','unknown_current');continue;}
        if(predicate.result!=='true'||before.result==='true'){disposition('not_applicable','no_false_to_true');continue;}
        if(before.result==='unknown'){disposition('indeterminate','unknown_prior');continue;}
        if(before.result!=='false'||predicate.run.state!=='sampled_true'||predicate.run.generation<=before.run.generation)throw unavailable();
        const sources=cut.sources.filter(source=>source.eventId===decision.eventId&&predicate.bindingIds.includes(source.measurementBindingId)&&Date.parse(source.occurredAt)===decision.occurredAt);
        if(sources.length!==1)throw unavailable();
        const receipt=clockFor(sources[0]);
        const priorSupport=prior.sources.filter(source=>before.bindingIds.includes(source.measurementBindingId));
        if(!priorSupport.length||priorSupport.length!==before.bindingIds.length)throw unavailable();
        const currentSupport=cut.sources.filter(source=>predicate.bindingIds.includes(source.measurementBindingId));
        if(currentSupport.length!==predicate.bindingIds.length)throw unavailable();
        const priorClocks=priorSupport.map(clockFor),currentClocks=currentSupport.map(clockFor);
        const hash=nativeEvidenceHash([evidenceHash,receipt,priorClocks,currentClocks]);
        if(currentClocks.some(clock=>clock.errorMs>policy.maxClockErrorMs)||priorClocks.some(clock=>clock.errorMs>policy.maxClockErrorMs||clock.upperAt>receipt.lowerAt)){
          disposition('indeterminate','clock_overlap_or_bound',hash);continue;}
        const lowerAt=Math.min(...priorClocks.map(clock=>clock.lowerAt)),upperAt=Math.max(...currentClocks.map(clock=>clock.upperAt));
        predicateTransitions.push({milestone:item,checkpoint:cut,predicateIndex:predicate.index,runGeneration:predicate.run.generation,receipt,priorReceipts:priorClocks,supportReceipts:currentClocks,lowerAt,upperAt});
        disposition('proved','verified_false_to_true',hash);
      }
    }
    const inputs:VerifiedInput[]=[],coverage=new Map<string,CoverageProofV1>();
    for(const predicate of latest.predicates){
      const native=rule.condition.predicates[predicate.index],atOpen=opening.checkpoint.predicates[predicate.index];
      if(!native?.purpose||native.predicate!==predicate.predicate||!policy.selectors.some(selector=>selector.kind==='rule'&&selector.sourceId===rule.ruleId&&
        selector.registryIds.includes(scope.registryId)&&selector.domainClass===native.purpose&&(!selector.ruleRevisions||selector.ruleRevisions.includes(rule.ruleRevisionId))&&
        (selector.predicateIndex===undefined||selector.predicateIndex===predicate.index)))continue;
      const support=latest.sources.filter(source=>predicate.bindingIds.includes(source.measurementBindingId));
      const errorMs=Math.max(...opening.checkpoint.sources.map(source=>clockFor(source).errorMs),...support.map(source=>clockFor(source).errorMs));
      const fact=PolicyFactSchema.parse({id:`policy-fact:${policyHash([latest.checkpointId,predicate.index])}`,sourceId:scope.ruleId,kind:'rule',
        tenantId:scope.tenantId,registryId:scope.registryId,episodeId:scope.episodeId,
        incidentId:original.incidentId,ruleRevisionId:rule.ruleRevisionId,domainClass:native.purpose,location:policy.location,
        qualifiedAtOpen:atOpen.result==='true',occurredAt:Date.parse(latest.occurredAt),firstSeenAt:Date.parse(payload.openedAt),
        status:closed.length?'closed':predicate.result==='unknown'||latest.condition.result==='unknown'?'unknown':'active',...(closed.length?{closedAt:Date.parse(closed[0].close!.closedAt)}:{}),
        originalSeverity:original.severity,roots:[...new Set(latest.sources.map(source=>source.eventId))],openingSourceId:payload.sourceEventId,
        sourceRevision:String(original.sourceRevision),clockErrorMs:errorMs,clockVerified:true,simulation:false,predicateIndex:predicate.index,predicateTrue:predicate.result==='true',
        display:{eventName:rule.name,...(typeof predicate.value==='number'&&Number.isFinite(predicate.value)?{value:predicate.value}:{})},
        ...(opening.checkpoint.predecessorEpisodeId?{predecessorEpisodeId:opening.checkpoint.predecessorEpisodeId}:{}),
        checkpoint:{id:latest.checkpointId,hash:latest.payloadHash,streamGeneration:latest.streamGeneration,decisionThrough:latest.decisionThrough,runGeneration:predicate.run.generation}});
      inputs.push({fact,authorityRef:nativeEvidenceHash([opening.payloadHash,latest.payloadHash,original.payloadHash]),validUntil});
      if(fact.status!=='active'||latest.condition.result!=='true'||predicate.result!=='true'||!support.length)continue;
      let runStart=history.length-1;
      while(runStart>=0&&history[runStart].condition.result==='true'&&history[runStart].predicates[predicate.index]?.run.generation===predicate.run.generation)runStart--;
      const run=history.slice(runStart+1);
      const byBinding=new Map<string,CaptureClockReceipt[]>();let continuous=true;
      for(const cut of run){const item=cut.predicates[predicate.index];
        if(item.result!=='true'||item.run.state!=='sampled_true'||nativeEvidenceHash(item.bindingIds)!==nativeEvidenceHash(predicate.bindingIds)){continuous=false;break;}
        for(const id of predicate.bindingIds){const source=cut.sources.find(value=>value.measurementBindingId===id);
          if(!source){continuous=false;break;}const list=byBinding.get(id)??[],receipt=clockFor(source);
          if(receipt.errorMs>policy.maxClockErrorMs)continuous=false;
          if(list.at(-1)?.eventId!==receipt.eventId)list.push(receipt);byBinding.set(id,list);
        }
      }
      let maxGapMs=0;
      for(const list of byBinding.values())for(let index=1;index<list.length;index++){
        if(list[index].lowerAt<=list[index-1].upperAt)continuous=false;
        maxGapMs=Math.max(maxGapMs,list[index].upperAt-list[index-1].lowerAt);
      }
      if(!continuous||byBinding.size!==predicate.bindingIds.length||maxGapMs>policy.maxGapMs)continue;
      const lists=[...byBinding.values()],positiveSince=Math.max(fact.firstSeenAt,...run[0].sources.map(source=>clockFor(source).upperAt),...lists.map(list=>list[0].upperAt)),
        confirmedThrough=Math.min(...lists.map(list=>list.at(-1)!.lowerAt));
      if(positiveSince>confirmedThrough||confirmedThrough<fact.firstSeenAt||this.clock()-confirmedThrough>policy.freshnessMs)continue;
      coverage.set(fact.id,CoverageProofV1Schema.parse({contractVersion:'alerts.response.coverage-proof.v1',issuerRef:'native-owner-decision-cut',...scope,
        ruleRevisionId:rule.ruleRevisionId,checkpointId:latest.checkpointId,checkpointHash:latest.payloadHash,streamGeneration:latest.streamGeneration,
        decisionThrough:latest.decisionThrough,predicateIndex:predicate.index,runGeneration:predicate.run.generation,
        positiveSince,confirmedThrough,maxGapMs,clockErrorMs:Math.max(errorMs,...lists.flatMap(list=>list.map(receipt=>receipt.errorMs))),verifiedAt,validUntil}));
    }
    if(!inputs.length)throw unavailable();
    const cut={...scope,streamGeneration:latest.streamGeneration,decisionThrough:latest.decisionThrough,checkpointId:latest.checkpointId,checkpointHash:latest.payloadHash};
    return {inputs,coverage,predicateTransitions,predicateDispositions,checkpoint:latest,validUntil,
      currentHeads:closed.length?[]:[cut],closedCuts:closed.length?[verifyImmutableOccurrenceCut({...cut,openingCheckpointHash:opening.checkpoint.payloadHash,
        closingMilestoneHash:closed[0].payloadHash},opening,closed[0])]:[]};
  }

  private async prepareClosed(policy:ResponsePolicy,original:NativePolicyOpening,opening:RuleMilestoneV1){
    const scope={tenantId:opening.tenantId,registryId:opening.registryId,ruleId:opening.ruleId,episodeId:opening.episodeId,
      streamGeneration:opening.streamGeneration,openingCheckpointHash:opening.checkpoint.payloadHash};
    const evidence=RuleImmutableOccurrenceReadResultV1Schema.parse(await this.ports.readImmutableOccurrence!(scope)).data;
    const {evidenceHash,...body}=evidence,cut=verifyImmutableOccurrenceCut(evidence.cut,evidence.opening,evidence.closing);
    const rule=DrawingRuleRevisionV2Schema.parse(evidence.ruleSnapshot),closed=evidence.closing,checkpoint=closed.checkpoint;
    if(ruleEpisodeHash(body)!==evidenceHash||evidence.opening.payloadHash!==opening.payloadHash||
      ruleEpisodeHash(evidence.openingPayload)!==original.payloadHash||cut.tenantId!==policy.tenantId||
      cut.tenantId!==scope.tenantId||cut.registryId!==scope.registryId||cut.ruleId!==scope.ruleId||cut.episodeId!==scope.episodeId||cut.streamGeneration!==scope.streamGeneration||
      cut.openingCheckpointHash!==scope.openingCheckpointHash||rule.tenantId!==scope.tenantId||rule.registryId!==scope.registryId||rule.ruleId!==scope.ruleId||
      rule.ruleRevisionId!==checkpoint.ruleRevisionId||rule.ruleHash!==checkpoint.ruleHash||
      evidence.retainedDecisions!==checkpoint.decisionThrough-opening.checkpoint.decisionThrough+1||evidence.qualifyingDecisions!==checkpoint.counts.qualifyingDecisionThrough)throw unavailable();
    for(const source of [...opening.checkpoint.sources,...checkpoint.sources]){
      const captures=evidence.captures.filter(value=>nativeEvidenceHash(value.reference)===nativeEvidenceHash(source));
      if(captures.length!==1)throw unavailable();const receipt=captures[0].receipt;
      if(receipt.tenantId!==scope.tenantId||receipt.registryId!==scope.registryId||receipt.publisherId!==source.publisherId||receipt.eventId!==source.eventId||
        receipt.framePayloadHash!==source.payloadHash||receipt.capturedAt!==Date.parse(source.occurredAt)||receipt.projectionSeq!==checkpoint.geometry.projectionSeq||
        receipt.calibrationVersion!==checkpoint.geometry.calibrationVersion)throw unavailable();
    }
    await this.verifyLocation(policy,checkpoint);
    const now=this.clock(),validUntil=now+5000,inputs:VerifiedInput[]=[];
    const errorMs=Math.max(...evidence.captures.map(value=>value.receipt.errorMs));
    for(const predicate of checkpoint.predicates){
      const native=rule.condition.predicates[predicate.index],atOpen=opening.checkpoint.predicates[predicate.index];
      if(!native?.purpose||native.predicate!==predicate.predicate||!policy.selectors.some(selector=>selector.kind==='rule'&&selector.sourceId===scope.ruleId&&
        selector.registryIds.includes(scope.registryId)&&selector.domainClass===native.purpose&&(!selector.ruleRevisions||selector.ruleRevisions.includes(rule.ruleRevisionId))&&
        (selector.predicateIndex===undefined||selector.predicateIndex===predicate.index)))continue;
      const fact=PolicyFactSchema.parse({id:`policy-fact:${policyHash([checkpoint.checkpointId,predicate.index])}`,sourceId:scope.ruleId,kind:'rule',
        tenantId:scope.tenantId,registryId:scope.registryId,episodeId:scope.episodeId,incidentId:original.incidentId,ruleRevisionId:rule.ruleRevisionId,
        domainClass:native.purpose,location:policy.location,qualifiedAtOpen:atOpen.result==='true',occurredAt:Date.parse(checkpoint.occurredAt),
        firstSeenAt:Date.parse(evidence.openingPayload.openedAt),status:'closed',closedAt:Date.parse(closed.close!.closedAt),originalSeverity:original.severity,
        roots:[...new Set(checkpoint.sources.map(source=>source.eventId))],openingSourceId:evidence.openingPayload.sourceEventId,sourceRevision:String(original.sourceRevision),
        clockErrorMs:errorMs,clockVerified:true,simulation:false,predicateIndex:predicate.index,predicateTrue:predicate.result==='true',
        display:{eventName:rule.name,...(typeof predicate.value==='number'&&Number.isFinite(predicate.value)?{value:predicate.value}:{})},
        ...(opening.checkpoint.predecessorEpisodeId?{predecessorEpisodeId:opening.checkpoint.predecessorEpisodeId}:{}),
        checkpoint:{id:checkpoint.checkpointId,hash:checkpoint.payloadHash,streamGeneration:checkpoint.streamGeneration,decisionThrough:checkpoint.decisionThrough,runGeneration:predicate.run.generation}});
      inputs.push({fact,authorityRef:policyHash([evidenceHash,original.payloadHash]),validUntil});
    }
    if(!inputs.length)throw unavailable();
    return {inputs,coverage:new Map<string,CoverageProofV1>(),checkpoint,validUntil,currentHeads:[],closedCuts:[cut]};
  }
  private async verifyLocation(policy:ResponsePolicy,checkpoint:RuleCheckpointV1){
    const location=policy.location;
    if(location.siteId!==checkpoint.siteId)throw unavailable();
    if(location.kind==='drawing'){
      if(location.id!==checkpoint.geometry.id||location.revision!==checkpoint.geometry.revisionId)throw unavailable();
      return;
    }
    if(location.kind!=='named_location'||!this.ports.resolveNamedLocation)throw unavailable();
    const mapped=await this.ports.resolveNamedLocation({policy,checkpoint});
    if(!mapped||nativeEvidenceHash(mapped)!==nativeEvidenceHash(location))throw unavailable();
  }
}
