import {createHash} from 'node:crypto';
import type {ClientSession} from 'mongoose';
import {z} from 'zod';
import {RuleCheckpointV1Schema,RuleMilestoneV1Schema,type RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {RuleEpisodeOpenSchema,RuleEpisodeObserveSchema,RuleEpisodeCloseSchema,ruleEpisodeHash,ruleEpisodeEventId} from '../dto/rule-episode.dto';
import type {QueueProvenance} from '../queue-provenance';

const ref=z.string().min(1).max(200),integer=z.number().int().nonnegative().safe(),hash=z.string().regex(/^[a-f0-9]{64}$/);
export const CountScopeSchema=z.object({tenantId:ref,registryId:ref,ruleId:ref,episodeId:ref,streamGeneration:integer.positive()}).strict();
export type CountScope=z.infer<typeof CountScopeSchema>;
export const countScope=(value:CountScope):CountScope=>CountScopeSchema.parse({tenantId:value.tenantId,registryId:value.registryId,ruleId:value.ruleId,
  episodeId:value.episodeId,streamGeneration:value.streamGeneration});
export const scopeKey=(value:CountScope)=>`d4-source:${ownerHash(countScope(value))}`;
export const sequenceKey=(sequence:number)=>`sequence:${String(sequence).padStart(16,'0')}`;
export function ownerHash(value:unknown):string{
  const canonical=(item:unknown):string=>Array.isArray(item)?`[${item.map(canonical).join(',')}]`:
    item&&typeof item==='object'?`{${Object.keys(item).sort().map(key=>`${JSON.stringify(key)}:${canonical((item as Record<string,unknown>)[key])}`).join(',')}}`:
    JSON.stringify(item)??'null';
  return createHash('sha256').update(canonical(value)).digest('hex');
}
export function verifiedCheckpoint(raw:unknown){
  const value=RuleCheckpointV1Schema.parse(raw),{payloadHash,...content}=value;
  if(ownerHash(content)!==payloadHash)throw new Error('count_checkpoint_digest_conflict');
  return value;
}
export function verifiedMilestone(raw:unknown):RuleMilestoneV1{
  const value=RuleMilestoneV1Schema.parse(raw),{payloadHash,...content}=value;
  verifiedCheckpoint(value.checkpoint);
  if(ownerHash(content)!==payloadHash)throw new Error('count_milestone_digest_conflict');
  return value;
}
const EffectSchema=z.object({version:z.literal(1),...CountScopeSchema.shape,decisionId:ref,decisionHash:hash,
  operation:z.enum(['open','observe','close','no_effect']),effectHash:hash,
  legacyPayload:z.unknown().optional(),legacyPayloadHash:hash.optional(),transportPayloadHash:hash.optional(),detectionId:ref.optional(),
}).strict();
export const OriginalEffectsV1Schema=z.object({version:z.literal(1),decisionId:ref,decisionHash:hash,state:z.enum(['captured','no_effect']),
  effects:z.array(EffectSchema.refine(value=>value.operation!=='no_effect','no_effect is a bundle state')).max(2),bundleHash:hash}).strict();
const DecisionSchema=z.object({decisionId:ref,decisionSequence:integer.positive(),sourceEventId:ref.optional(),qualifying:z.boolean(),
  checkpoint:RuleCheckpointV1Schema,originalEffects:OriginalEffectsV1Schema}).strict();
export const EffectPageSchema=z.object({version:z.literal(1),...CountScopeSchema.shape,
  episodeFirstDecision:integer.positive(),afterDecision:integer,throughDecision:integer.positive(),snapshotToken:z.string().min(1).max(2048),anchorHash:hash,
  countCutId:ref,countCutDigest:hash,qualifyingDecisionThrough:integer,items:z.array(DecisionSchema).max(20),
  next:integer.nullable(),quality:z.object({status:z.enum(['complete','incomplete'])}).strict(),
}).strict();
export type EffectPage=z.infer<typeof EffectPageSchema>;
export type CountDecision=EffectPage['items'][number];
export type VerifiedCountDecision=CountDecision&{queueProvenance:QueueProvenance;
  queueDecisionState:'verified_queue'|'verified_nonqueue'|'unknown'};
export type VerifiedCountEffect=VerifiedCountDecision&{effect:z.infer<typeof EffectSchema>};
export interface CountTransaction{
  readonly session?:ClientSession;
  get<T>(kind:string,key:string):Promise<T|null>;
  put(kind:string,key:string,data:unknown):Promise<void>;
  append(kind:string,key:string,data:unknown):Promise<void>;
}
/** Root supplies I3's actual majority-committed Mongo store; no alternate store is installed here. */
export interface CountStore{transaction<T>(tenantId:string,policyId:string,work:(tx:CountTransaction)=>Promise<T>):Promise<T>;}
export interface CountAuthority{
  verify(input:RuleMilestoneV1,context:unknown):Promise<unknown>;
  assertInSession(tx:CountTransaction,proof:CountIntakeProof):Promise<boolean>;
  withCurrent?<T>(proof:CountIntakeProof,work:()=>Promise<T>):Promise<T>;
  verifyMaterialization?(milestone:RuleMilestoneV1):Promise<unknown>;
}
export const CountIntakeProofSchema=z.object({version:z.literal(1),...CountScopeSchema.shape,milestoneId:ref,payloadHash:hash,
  authorityRef:ref,validUntil:integer.positive()}).strict();
export type CountIntakeProof=z.infer<typeof CountIntakeProofSchema>;
/** Only an authenticated owner adapter implements this. There is no current effect reader. */
export interface CountEffectOwner{page(request:CountScope&{episodeFirstDecision:number;throughDecision:number;afterDecision:number;limit:20;anchorHash:string;countCutId:string;snapshotToken?:string}):Promise<unknown>;}
export interface CountMaterializer{applyInSession(input:VerifiedCountEffect,session:ClientSession):Promise<{detectionId?:string;incidentId?:string;created:boolean;effectHash:string}>;}
export interface CountPolicyChild{acceptCommitted(input:{intakeId:string;intakeHash:string;scope:CountScope;milestone:RuleMilestoneV1}):Promise<unknown>;
  reconcileOwned?(scope:CountScope):Promise<unknown>;}
export const PolicyChildReceiptSchema=z.object({version:z.literal(1),intakeId:ref,intakeHash:hash,...CountScopeSchema.shape,
  owned:z.literal(true),receiptId:ref}).strict();
export type IntakeRow={milestone:RuleMilestoneV1;hash:string};
export type CountHead={highestReceived:number;receivedThrough:number;appliedThrough:number;countMilestoneThrough:number;policyThrough:number;
  decisionThrough:number;qualifyingThrough:number;openingDecision?:number;firstDecision?:number;lastDecisionHash?:string};
export type CountProgress={status:'pending'|'complete';decisionThrough:number;snapshotToken?:string;reason?:string};
export type PolicyProgress={status:'pending'|'owned';receiptId?:string;reason?:string};

export function queueProof(decision:CountDecision):Pick<VerifiedCountEffect,'queueProvenance'|'queueDecisionState'>{
  const checkpoint=decision.checkpoint,queue=checkpoint.predicates.filter(item=>['queue_depth','queue_wait'].includes(item.predicate));
  const matched=queue.find(item=>item.result==='true'&&item.evidence.state==='retained'&&item.bindingIds.length===1&&item.value!==undefined);
  if(matched){
    const source=checkpoint.sources.find(item=>item.measurementBindingId===matched.bindingIds[0]);
    // queue_wait has no supported owner predicate/evidence issuer in this release.
    if(source&&matched.predicate==='queue_depth')return {queueDecisionState:'verified_queue',queueProvenance:{version:1,classification:'verified_queue',
      reason:'committed_matched_predicate',evidenceSource:'matched_predicate',ruleId:checkpoint.ruleId,ruleRevisionId:checkpoint.ruleRevisionId,
      geometryId:source.geometryId,measurementBindingId:source.measurementBindingId,measurementKind:'queue_depth',value:matched.value,
      calibrationVersion:checkpoint.geometry.calibrationVersion}};
  }
  const known=queue.length?queue.every(item=>item.result==='false'&&item.evidence.state==='retained'):checkpoint.predicates.every(item=>item.result!=='unknown');
  return {queueDecisionState:known?'verified_nonqueue':'unknown',queueProvenance:{version:1,classification:'unknown',
    reason:known?'committed_nonqueue_predicates':'matched_predicate_unavailable'}};
}
export function verifyDecision(raw:CountDecision,scope:CountScope):VerifiedCountDecision{
  const decision=DecisionSchema.parse(raw),checkpoint=verifiedCheckpoint(decision.checkpoint),bundle=decision.originalEffects;
  if(checkpoint.tenantId!==scope.tenantId||checkpoint.registryId!==scope.registryId||
    checkpoint.ruleId!==scope.ruleId||checkpoint.episodeId!==scope.episodeId||checkpoint.streamGeneration!==scope.streamGeneration||
    checkpoint.checkpointId!==decision.decisionId||checkpoint.decisionThrough!==decision.decisionSequence||
    bundle.decisionId!==decision.decisionId||bundle.decisionHash!==checkpoint.payloadHash)throw new Error('count_decision_scope_conflict');
  const {bundleHash,...bundleContent}=bundle;
  if(ownerHash(bundleContent)!==bundleHash)throw new Error('count_effect_bundle_digest_conflict');
  if(bundle.state==='no_effect'?(decision.qualifying||bundle.effects.length!==0):bundle.effects.length===0)throw new Error('count_effect_missing');
  if(new Set(bundle.effects.map(effect=>effect.effectHash)).size!==bundle.effects.length||
    bundle.effects.filter(effect=>effect.operation==='open'||effect.operation==='observe').length!==Number(decision.qualifying))throw new Error('count_effect_membership_conflict');
  for(const effect of bundle.effects){
    if(effect.operation==='no_effect')throw new Error('count_effect_missing');
    if(ownerHash(countScope(effect))!==ownerHash(scope)||effect.decisionId!==decision.decisionId||effect.decisionHash!==checkpoint.payloadHash)
      throw new Error('count_effect_scope_conflict');
    const {effectHash,...content}=effect;
    if(ownerHash(content)!==effectHash)throw new Error('count_effect_digest_conflict');
    const payload=effect.operation==='open'?RuleEpisodeOpenSchema.parse(effect.legacyPayload):effect.operation==='observe'?
      RuleEpisodeObserveSchema.parse(effect.legacyPayload):RuleEpisodeCloseSchema.parse(effect.legacyPayload);
    if(payload.tenantId!==scope.tenantId||payload.ruleId!==scope.ruleId||payload.episodeId!==scope.episodeId||payload.registryId!==scope.registryId||
      ruleEpisodeHash(payload)!==effect.legacyPayloadHash||ownerHash(effect.legacyPayload)!==effect.transportPayloadHash)
      throw new Error('count_legacy_effect_conflict');
    if(effect.operation==='close'){
      const close=payload as z.infer<typeof RuleEpisodeCloseSchema>;
      if(decision.qualifying||effect.detectionId!==undefined||checkpoint.episodeState!=='closed'||Date.parse(close.closedAt)!==Date.parse(checkpoint.occurredAt)||
        close.sourceEventId!==undefined&&close.sourceEventId!==decision.sourceEventId)throw new Error('count_close_conflict');
    }else{
      if(!decision.qualifying||checkpoint.episodeState!=='active'||checkpoint.condition.result!=='true'||!decision.sourceEventId||payload.sourceEventId!==decision.sourceEventId||
        effect.detectionId!==ruleEpisodeEventId(scope,effect.operation,decision.sourceEventId)||
        Date.parse(effect.operation==='open'?(payload as z.infer<typeof RuleEpisodeOpenSchema>).openedAt:
          (payload as z.infer<typeof RuleEpisodeObserveSchema>).occurredAt)!==Date.parse(checkpoint.occurredAt))throw new Error('count_detection_identity_conflict');
      if(effect.operation==='open'){
        const opened=payload as z.infer<typeof RuleEpisodeOpenSchema>;
        if(opened.ruleRevisionId!==checkpoint.ruleRevisionId||opened.ruleHash!==checkpoint.ruleHash||opened.siteId!==checkpoint.siteId||
          opened.geometryId!==checkpoint.geometry.id||opened.geometryRevisionId!==checkpoint.geometry.revisionId||opened.geometryHash!==checkpoint.geometry.hash||
          opened.calibrationVersion!==checkpoint.geometry.calibrationVersion||checkpoint.sources.some(source=>!opened.measurementBindingIds.includes(source.measurementBindingId)))
          throw new Error('count_opening_revision_conflict');
      }
    }
  }
  return {...decision,...queueProof(decision)};
}

export function materializerInputs(decision:VerifiedCountDecision):VerifiedCountEffect[]{
  const bundle=decision.originalEffects;
  const effects=bundle.state==='no_effect'?[{version:1 as const,...countScope(decision.checkpoint as CountScope),decisionId:decision.decisionId,
    decisionHash:decision.checkpoint.payloadHash,operation:'no_effect' as const,effectHash:bundle.bundleHash}]:bundle.effects;
  return effects.map(effect=>({...decision,effect}));
}
export function verifyMaterializerInput(raw:VerifiedCountEffect):VerifiedCountEffect{
  const decision=verifyDecision({decisionId:raw.decisionId,decisionSequence:raw.decisionSequence,sourceEventId:raw.sourceEventId,
    qualifying:raw.qualifying,checkpoint:raw.checkpoint,originalEffects:raw.originalEffects},countScope(raw.effect));
  const input=materializerInputs(decision).find(item=>ownerHash(item.effect)===ownerHash(raw.effect));
  if(!input)throw new Error('count_materializer_effect_conflict');return input;
}
