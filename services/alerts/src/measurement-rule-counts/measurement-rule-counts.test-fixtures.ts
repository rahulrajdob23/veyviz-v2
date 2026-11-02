// Owner fixtures only: none of these functions supplies genuine issued authority or coverage.
import {RuleMilestoneV1Schema,type RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {RuleEpisodeOpenSchema,ruleEpisodeHash,ruleEpisodeEventId} from '../dto/rule-episode.dto';
import {ownerHash,countScope,type CountDecision,type CountScope,type EffectPage} from './measurement-rule-counts.contract';
export const fixtureScope:CountScope={tenantId:'tenant-a',registryId:'camera-a',ruleId:'rule-a',episodeId:'ep-camera-fixture',streamGeneration:1};
const fixtureBase=Date.now()-1_200_000;
export const capture=(sequence:number)=>new Date(fixtureBase+sequence*1000).toISOString();
export function decision(sequence:number,operation:'open'|'observe'|'no_effect'|'close',queue:'true'|'false'|'unknown',qualified:number,
  scope:CountScope=fixtureScope):CountDecision{
  const at=capture(sequence),eventId=`source-${sequence}`,geometry={id:'geometry-a',revisionId:'geometry-revision',hash:`sha256:${'a'.repeat(64)}`,calibrationVersion:1,projectionSeq:1};
  const source=(id:string)=>({measurementBindingId:id,bindingRevisionId:`${id}-revision`,bindingHash:`sha256:${'b'.repeat(64)}`,
    geometryId:geometry.id,geometryRevisionId:geometry.revisionId,eventId,payloadHash:'a'.repeat(64),publisherId:`fixture-${id}`,sourceInstanceId:`source-${id}`,
    sequence,occurredAt:at,assignmentId:`fixture-${id}`,workGeneration:1,configuredEvaluationAuthorityRef:`fixture-${id}`,
    configuredEvaluationExpiresAt:capture(600),workAuthorityEventId:`fixture-${id}`});
  const predicate=(id:string,index:number,result:'true'|'false'|'unknown',kind:string,value:number)=>({index,predicate:kind,result,
    bindingIds:result==='unknown'?[]:[id],...(result==='unknown'?{}:{value}),
    evidence:result==='unknown'?{state:'unavailable',reason:'missing_input'}:{state:'retained',sourceRangeRef:`decision-${sequence}`,sourceSetDigest:'a'.repeat(64),
      firstSourceEventId:eventId,lastSourceEventId:eventId,firstObservedAt:at,lastObservedAt:at,sampleCount:1,minimum:value,maximum:value},
    run:{generation:1,state:result==='true'?'sampled_true':result==='false'?'broken':'unknown',basis:'sampled_points',
      ...(result==='true'?{positiveSince:at,confirmedThrough:at}:{})}});
  const positive=operation==='open'||operation==='observe',sources=[source('crowd'),...(queue==='unknown'?[]:[source('queue')])];
  const fields={contractVersion:'analytics.rule-checkpoint.v1',checkpointId:`decision-${sequence}`,...scope,siteId:'site-a',ruleRevisionId:'rule-revision',
    ruleHash:`sha256:${'c'.repeat(64)}`,decisionThrough:sequence,milestoneThrough:1,episodeState:operation==='close'?'closed':'active',
    occurredAt:at,committedAt:at,geometry,condition:{operator:'any',result:positive?'true':'unknown'},
    predicates:[predicate('crowd',0,positive?'true':'unknown','occupancy_count',12),predicate('queue',1,queue,'queue_depth',queue==='false'?0:6)],sources,
    counts:{qualifyingDecisionThrough:qualified,countCutId:`cut-${sequence}`,countCutDigest:'d'.repeat(64)},externalCoverageGate:'capture_coverage_and_clock_authority_unavailable'};
  const checkpoint={...fields,payloadHash:ownerHash(fields)} as CountDecision['checkpoint'];
  const measuredEvidence={occurredAt:at,observations:sources.map(item=>({measurementBindingId:item.measurementBindingId,geometryId:item.geometryId,
    bindingRevisionId:item.bindingRevisionId,bindingHash:item.bindingHash,objectClass:'person',...(item.measurementBindingId==='queue'?
      {measurementKind:'queue_depth',queueDepth:queue==='false'?0:6}:{measurementKind:'occupancy',occupancy:12})}))};
  const opening=RuleEpisodeOpenSchema.parse({tenantId:scope.tenantId,registryId:scope.registryId,ruleId:scope.ruleId,episodeId:scope.episodeId,siteId:'site-a',cameraId:'display-a',
    ruleRevisionId:'rule-revision',ruleHash:fields.ruleHash,calibrationVersion:1,geometryId:geometry.id,geometryRevisionId:geometry.revisionId,geometryHash:geometry.hash,
    alertTypeKey:'open-another-checkout',severityOverride:'high',openedAt:at,sourceEventId:eventId,measurementBindingIds:['crowd','queue'],measuredEvidence});
  const payload=operation==='open'?opening:operation==='observe'?{tenantId:scope.tenantId,registryId:scope.registryId,ruleId:scope.ruleId,episodeId:scope.episodeId,
    occurredAt:at,sourceEventId:eventId,measuredEvidence}:operation==='close'?{tenantId:scope.tenantId,registryId:scope.registryId,ruleId:scope.ruleId,episodeId:scope.episodeId,
    closedAt:at,reason:'configuration_changed'}:undefined;
  const effectFields={version:1,...scope,decisionId:checkpoint.checkpointId,decisionHash:checkpoint.payloadHash,operation,
    ...(payload?{legacyPayload:payload,legacyPayloadHash:ruleEpisodeHash(payload),transportPayloadHash:ownerHash(payload)}:{}),
    ...(positive?{detectionId:ruleEpisodeEventId(scope,operation as 'open'|'observe',eventId)}:{})};
  const bundle={version:1 as const,decisionId:checkpoint.checkpointId,decisionHash:checkpoint.payloadHash,state:operation==='no_effect'?'no_effect' as const:'captured' as const,
    effects:operation==='no_effect'?[]:[{...effectFields,effectHash:ownerHash(effectFields)}]};
  return {decisionId:checkpoint.checkpointId,decisionSequence:sequence,sourceEventId:eventId,qualifying:positive,checkpoint,
    originalEffects:{...bundle,bundleHash:ownerHash(bundle)} as CountDecision['originalEffects']};
}
export function milestone(item:CountDecision,operationSequence:number,kind:RuleMilestoneV1['kind']='evidence'):RuleMilestoneV1{
  const {payloadHash:_old,...fields}=item.checkpoint,content={...fields,milestoneThrough:operationSequence};
  const checkpoint={...content,payloadHash:ownerHash(content)};
  // Effect is immutable and bound to the exact checkpoint captured with that decision.
  item.checkpoint=checkpoint;item.originalEffects.decisionHash=checkpoint.payloadHash;
  for(const effect of item.originalEffects.effects){effect.decisionHash=checkpoint.payloadHash;const {effectHash:_effect,...content}=effect;effect.effectHash=ownerHash(content);}
  const {bundleHash:_bundle,...bundle}=item.originalEffects;item.originalEffects.bundleHash=ownerHash(bundle);
  const leaf={contractVersion:'analytics.rule-milestone.v1',...countScope(item.checkpoint as CountScope),milestoneId:`milestone-${operationSequence}`,
    operationSequence,previousOperationSequence:operationSequence-1,kind,boundary:kind==='opened'?'open':kind==='closed'?'configuration_withdrawal':'predicate_transition',
    checkpoint,...(kind==='closed'?{close:{closedAt:checkpoint.occurredAt,reason:'configuration_changed'}}:{})};
  return RuleMilestoneV1Schema.parse({...leaf,payloadHash:ownerHash(leaf)});
}
export function page(leaf:RuleMilestoneV1,items:CountDecision[],after:number,firstDecision=1):EffectPage{
  const through=items.at(-1)?.decisionSequence??after,complete=through===leaf.checkpoint.decisionThrough;
  return {version:1,...countScope(leaf),episodeFirstDecision:firstDecision,afterDecision:after,throughDecision:leaf.checkpoint.decisionThrough,snapshotToken:`snapshot-${leaf.milestoneId}`,
    anchorHash:leaf.checkpoint.payloadHash,countCutId:leaf.checkpoint.counts.countCutId,countCutDigest:leaf.checkpoint.counts.countCutDigest,
    qualifyingDecisionThrough:leaf.checkpoint.counts.qualifyingDecisionThrough,items,next:complete?null:through,quality:{status:complete?'complete':'incomplete'}};
}
export const effectOf=(item:CountDecision)=>item.originalEffects.effects[0];
