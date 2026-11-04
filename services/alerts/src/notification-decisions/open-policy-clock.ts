import {createHash} from 'node:crypto';
import {MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {CaptureClockReceiptSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import type {ConfiguredActionReceipt} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import type {RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {RuleEpisodeOpenSchema,ruleEpisodeHash} from '../dto/rule-episode.dto';
import {PolicyFactSchema,policyHash,type ResponsePolicyV1,type VerifiedInput} from '../response-policy/response-policy.contract';

// Match Analytics' measurementPayloadHash codec, including undefined values.
const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const hash=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');

/** Inputs here are owner readbacks, obtained before entering the Alerts transaction. */
export function prepareOpenClock(receipt:ConfiguredActionReceipt,milestone:RuleMilestoneV1,projectionRaw:unknown,clockRaw:unknown[],now:number){
  const projection=MeasurementConfigProjectionV2Schema.safeParse(projectionRaw);
  if(milestone.kind!=='opened'||!projection.success||projection.data.tenantId!==receipt.tenantId||
    projection.data.registryId!==receipt.registryId||projection.data.projectionSeq!==receipt.projectionSeq||
    projection.data.calibrationVersion!==receipt.calibrationVersion||hash(projection.data)!==receipt.projectionHash||
    !milestone.checkpoint.sources.length||clockRaw.length!==milestone.checkpoint.sources.length)return null;
  const clocks=clockRaw.map(value=>CaptureClockReceiptSchema.safeParse(value));
  if(clocks.some(value=>!value.success))return null;
  const parsed=clocks.map(value=>value.success?value.data:null);
  if(parsed.some((clock,index)=>{const source=milestone.checkpoint.sources[index];return !clock||
    clock.tenantId!==receipt.tenantId||clock.registryId!==receipt.registryId||clock.publisherId!==source.publisherId||
    clock.eventId!==source.eventId||clock.framePayloadHash!==source.payloadHash||clock.projectionHash!==receipt.projectionHash||
    clock.projectionSeq!==receipt.projectionSeq||clock.calibrationVersion!==receipt.calibrationVersion||
    clock.capturedAt!==Date.parse(source.occurredAt)||source.sourceInstanceId!==receipt.sourceInstanceId||
    source.publisherId!==receipt.assignment.publisherId||source.assignmentId!==receipt.assignment.assignmentId||
    source.configuredEvaluationAuthorityRef!==receipt.configuredAuthority.authorityRef||
    !receipt.bindings.some(binding=>binding.measurementBindingId===source.measurementBindingId&&binding.admitted&&
      binding.workGeneration===source.workGeneration&&binding.authorityEventId===source.workAuthorityEventId);}))return null;
  const rule=projection.data.rules.filter(value=>value.ruleId===milestone.ruleId&&value.ruleRevisionId===milestone.checkpoint.ruleRevisionId&&
    value.ruleHash===milestone.checkpoint.ruleHash&&value.active&&value.enabled&&value.reviewStatus==='approved');
  if(rule.length!==1)return null;
  if(milestone.checkpoint.sources.some(source=>{
    const binding=projection.data.bindings.filter(value=>value.measurementBindingId===source.measurementBindingId&&value.enabled);
    return binding.length!==1||!rule[0].measurementBindingIds.includes(source.measurementBindingId)||
      binding[0].bindingRevisionId!==source.bindingRevisionId||binding[0].bindingHash!==source.bindingHash||
      binding[0].geometryId!==source.geometryId||projection.data.geometryRevisionIdByMeasurementBindingId[source.measurementBindingId]!==source.geometryRevisionId;
  }))return null;
  const geometry=projection.data.geometries.filter(value=>value.geometryId===rule[0].geometryId&&
    value.geometryRevisionId===milestone.checkpoint.geometry.revisionId&&value.geometryHash===milestone.checkpoint.geometry.hash);
  if(geometry.length!==1||milestone.checkpoint.geometry.id!==geometry[0].geometryId||
    milestone.checkpoint.geometry.projectionSeq!==receipt.projectionSeq||milestone.checkpoint.geometry.calibrationVersion!==receipt.calibrationVersion||
    projection.data.geometryRevisionIdByRuleId[rule[0].ruleId]!==geometry[0].geometryRevisionId||
    projection.data.siteId!==milestone.checkpoint.siteId||rule[0].condition.operator!==milestone.checkpoint.condition.operator)return null;
  const validUntil=Math.min(now+5000,Date.parse(receipt.assignment.expiresAt),Date.parse(receipt.configuredAuthority.expiresAt),
    ...milestone.checkpoint.sources.map(source=>Date.parse(source.configuredEvaluationExpiresAt)));
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(validUntil)||validUntil<=now)return null;
  return {projection:projection.data,rule:rule[0],geometry:geometry[0],errorMs:Math.max(...parsed.map(value=>value!.errorMs)),validUntil};
}

/** Caller must first verify the joined SOURCE and current incident in the same transaction. */
export function openPolicyFacts(proof:NonNullable<ReturnType<typeof prepareOpenClock>>,milestone:RuleMilestoneV1,
  policy:ResponsePolicyV1,openingPayload:unknown,openingHash:string,incidentId:string,severity:'low'|'medium'|'high'|'critical',sourceRevision:number):VerifiedInput[]|null{
  const opening=RuleEpisodeOpenSchema.safeParse(openingPayload);
  if(!opening.success||ruleEpisodeHash(opening.data)!==openingHash||opening.data.tenantId!==milestone.tenantId||
    opening.data.registryId!==milestone.registryId||opening.data.ruleId!==milestone.ruleId||opening.data.episodeId!==milestone.episodeId||
    opening.data.ruleRevisionId!==proof.rule.ruleRevisionId||opening.data.ruleHash!==proof.rule.ruleHash||
    opening.data.siteId!==proof.projection.siteId||opening.data.cameraId!==proof.projection.cameraId||opening.data.geometryId!==proof.geometry.geometryId||
    opening.data.geometryRevisionId!==proof.geometry.geometryRevisionId||opening.data.geometryHash!==proof.geometry.geometryHash||
    opening.data.calibrationVersion!==proof.projection.calibrationVersion||Date.parse(opening.data.openedAt)!==Date.parse(milestone.checkpoint.occurredAt)||
    !milestone.checkpoint.sources.some(source=>source.eventId===opening.data.sourceEventId)||
    opening.data.measurementBindingIds.length!==proof.rule.measurementBindingIds.length||
    opening.data.measurementBindingIds.some(id=>!proof.rule.measurementBindingIds.includes(id)))return null;
  const location={kind:'drawing' as const,id:proof.geometry.geometryId,siteId:proof.projection.siteId,revision:proof.geometry.geometryRevisionId};
  if(policy.location.kind!==location.kind||policy.location.id!==location.id||policy.location.siteId!==location.siteId||policy.location.revision!==location.revision)return null;
  const roots=[...new Set(milestone.checkpoint.sources.map(source=>source.eventId))];
  const values:VerifiedInput[]=[];
  for(const predicate of milestone.checkpoint.predicates){
    const native=proof.rule.condition.predicates[predicate.index];
    // An unclassified or unknown leaf is not evidence. Leave it absent so the
    // evaluator can preserve unknown for ALL without vetoing a proven ANY arm.
    if(!native?.purpose||native.predicate!==predicate.predicate||predicate.result==='unknown')continue;
    if(!policy.selectors.some(selector=>selector.kind==='rule'&&selector.sourceId===milestone.ruleId&&selector.registryIds.includes(milestone.registryId)&&
      selector.domainClass===native.purpose&&(!selector.ruleRevisions||selector.ruleRevisions.includes(proof.rule.ruleRevisionId))&&
      (selector.predicateIndex===undefined||selector.predicateIndex===predicate.index)))continue;
    const fact=PolicyFactSchema.safeParse({id:`policy-fact:${policyHash([milestone.milestoneId,predicate.index])}`,sourceId:milestone.ruleId,kind:'rule',
      tenantId:milestone.tenantId,registryId:milestone.registryId,incidentId,episodeId:milestone.episodeId,ruleRevisionId:proof.rule.ruleRevisionId,
      domainClass:native.purpose,location,qualifiedAtOpen:predicate.result==='true',occurredAt:Date.parse(milestone.checkpoint.occurredAt),
      firstSeenAt:Date.parse(opening.data.openedAt),status:'active',originalSeverity:severity,roots,openingSourceId:opening.data.sourceEventId,
      sourceRevision:String(sourceRevision),clockErrorMs:proof.errorMs,clockVerified:true,simulation:false,predicateIndex:predicate.index,
      predicateTrue:predicate.result==='true',checkpoint:{id:milestone.checkpoint.checkpointId,hash:milestone.checkpoint.payloadHash,
        streamGeneration:milestone.streamGeneration,decisionThrough:milestone.checkpoint.decisionThrough,runGeneration:predicate.run.generation}});
    if(!fact.success)return null;
    values.push({fact:fact.data,authorityRef:policyHash([milestone.payloadHash,openingHash]),validUntil:proof.validUntil});
  }
  return values.length?values:null;
}
