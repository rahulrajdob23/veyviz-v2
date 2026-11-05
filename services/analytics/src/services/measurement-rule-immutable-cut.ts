import {Injectable,ServiceUnavailableException} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {ClientSession,Connection} from 'mongoose';
import {CaptureClockChallengeSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {RuleImmutableOccurrenceReadV1Schema,RuleImmutableOccurrenceReadResultV1Schema,verifyImmutableOccurrenceCut,
  type RuleImmutableOccurrenceCutV1,type RuleImmutableOccurrenceReadV1} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import {RuleMilestoneV1Schema,type RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {RuleEpisodeOpenSchema,ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {CanonicalCameraMeasurementFrameV2Schema,DrawingRuleRevisionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {touchMeasurementTenant} from './measurement-tenant-fence';
import {MeasurementCaptureClock} from './measurement-capture-clock';
import {measurementPayloadHash} from './measurement-v2-episode';
import {CONFIGURED_EVALUATION_PROTOCOL,verifiedRuleCheckpoint} from './measurement-v2-rule-checkpoint';
import {verifiedRuleEffects} from './measurement-v2-rule-effects';
import {verifyConfiguredAction} from './measurement-v2-configured-action';

const unavailable=()=>new ServiceUnavailableException('measurement_immutable_occurrence_unavailable');
type Request=Omit<RuleImmutableOccurrenceReadV1,'internalToken'>;

/** Call inside the same native acquire transaction that persists the active operation purge barrier. */
export async function readNativeImmutableOccurrenceInSession(connection:Connection,session:ClientSession,request:Request){
  if(!session.inTransaction())throw unavailable();
  await touchMeasurementTenant(connection,session,request.tenantId);
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  const scope={tenantId:request.tenantId,registryId:request.registryId,ruleId:request.ruleId,episodeId:request.episodeId};
  // MongoDB metadata is read outside the transaction; every native evidence/purge read below uses its session.
  const indexes=await model('MeasurementRuleDecision').collection.indexes();
  if(!indexes.some(index=>index.name==='measurement_rule_decision_order'&&index.unique===true&&index.sparse!==true&&
    index.partialFilterExpression===undefined&&index.expireAfterSeconds===undefined&&
    JSON.stringify(index.key)===JSON.stringify({tenantId:1,registryId:1,ruleId:1,streamGeneration:1,decisionSequence:1})))throw unavailable();
  const readMilestone=async(kind:'opened'|'closed')=>{
    const rows=await model('AnalyticsBusinessOutbox').find({...scope,protocol:CONFIGURED_EVALUATION_PROTOCOL,
      'payload.streamGeneration':request.streamGeneration,'payload.kind':kind}).limit(2).session(session).maxTimeMS(3000).lean().exec();
    if(rows.length!==1)throw unavailable();
    const item=RuleMilestoneV1Schema.parse(rows[0].payload),{payloadHash,...body}=item;
    if(measurementPayloadHash(body)!==payloadHash||measurementPayloadHash(item)!==rows[0].payloadHash||
      rows[0].operationSequence!==item.operationSequence)throw unavailable();return item;
  };
  const opening=await readMilestone('opened'),closing=await readMilestone('closed');
  const cut=verifyImmutableOccurrenceCut({tenantId:request.tenantId,registryId:request.registryId,ruleId:request.ruleId,episodeId:request.episodeId,
    streamGeneration:request.streamGeneration,decisionThrough:closing.checkpoint.decisionThrough,checkpointId:closing.checkpoint.checkpointId,
    checkpointHash:closing.checkpoint.payloadHash,openingCheckpointHash:request.openingCheckpointHash,closingMilestoneHash:closing.payloadHash},opening,closing);
  if(request.expectedCut&&ruleEpisodeHash(request.expectedCut)!==ruleEpisodeHash(cut))throw unavailable();
  const episodes=await model('RuleEpisode').find(scope).limit(2).session(session).maxTimeMS(3000).lean().exec();
  if(episodes.length!==1)throw unavailable();const episode=episodes[0];
  const openingPayload=RuleEpisodeOpenSchema.parse(episode.openIntent),ruleSnapshot=DrawingRuleRevisionV2Schema.parse(episode.ruleSnapshot);
  if(episode.active!==false||episode.phase!=='closed'||episode.ruleRevisionId!==opening.checkpoint.ruleRevisionId||episode.ruleHash!==opening.checkpoint.ruleHash||
    episode.openedAt!==Date.parse(opening.checkpoint.occurredAt)||episode.closedAt!==Date.parse(closing.close!.closedAt)||
    ruleSnapshot.ruleId!==request.ruleId||ruleSnapshot.ruleRevisionId!==opening.checkpoint.ruleRevisionId||ruleSnapshot.ruleHash!==opening.checkpoint.ruleHash||
    ruleSnapshot.tenantId!==request.tenantId||ruleSnapshot.registryId!==request.registryId||
    ruleSnapshot.geometryId!==opening.checkpoint.geometry.id||ruleSnapshot.condition.operator!==opening.checkpoint.condition.operator||
    ruleSnapshot.condition.predicates.length!==opening.checkpoint.predicates.length||
    ruleSnapshot.condition.predicates.some((value,index)=>value.predicate!==opening.checkpoint.predicates[index].predicate)||
    ruleSnapshot.measurementBindingIds.length!==openingPayload.measurementBindingIds.length||
    ruleSnapshot.measurementBindingIds.some(id=>!openingPayload.measurementBindingIds.includes(id))||
    openingPayload.tenantId!==request.tenantId||openingPayload.registryId!==request.registryId||openingPayload.ruleId!==request.ruleId||openingPayload.episodeId!==request.episodeId||
    openingPayload.ruleRevisionId!==ruleSnapshot.ruleRevisionId||openingPayload.ruleHash!==ruleSnapshot.ruleHash||
    openingPayload.geometryId!==opening.checkpoint.geometry.id||openingPayload.geometryRevisionId!==opening.checkpoint.geometry.revisionId||
    openingPayload.geometryHash!==opening.checkpoint.geometry.hash||openingPayload.calibrationVersion!==opening.checkpoint.geometry.calibrationVersion||
    openingPayload.siteId!==opening.checkpoint.siteId||Date.parse(openingPayload.openedAt)!==episode.openedAt)throw unavailable();
  const range={...scope,streamGeneration:request.streamGeneration,decisionSequence:{$gte:opening.checkpoint.decisionThrough,$lte:closing.checkpoint.decisionThrough}};
  const retainedDecisions=await model('MeasurementRuleDecision').countDocuments(range).session(session).maxTimeMS(3000).exec();
  const qualifyingDecisions=await model('MeasurementRuleDecision').countDocuments({...range,qualifying:true}).session(session).maxTimeMS(3000).exec();
  if(retainedDecisions!==closing.checkpoint.decisionThrough-opening.checkpoint.decisionThrough+1||
    qualifyingDecisions!==closing.checkpoint.counts.qualifyingDecisionThrough||!qualifyingDecisions)throw unavailable();
  const captures:Array<{reference:RuleMilestoneV1['checkpoint']['sources'][number];receipt:ReturnType<MeasurementCaptureClock['verify']>}>=[];
  const verifyDecision=async(item:RuleMilestoneV1,qualifying:boolean)=>{
    const checkpoint=item.checkpoint;
    const rows=await model('MeasurementRuleDecision').find({...scope,streamGeneration:request.streamGeneration,decisionId:checkpoint.checkpointId})
      .limit(2).session(session).maxTimeMS(3000).lean().exec();
    if(rows.length!==1)throw unavailable();const row=rows[0],retained=verifiedRuleCheckpoint(row.checkpoint);
    if(row.payloadHash!==checkpoint.payloadHash||row.decisionSequence!==checkpoint.decisionThrough||row.qualifying!==qualifying||
      measurementPayloadHash(retained)!==measurementPayloadHash(checkpoint))throw unavailable();
    const effects=verifiedRuleEffects(checkpoint,row.originalEffects,row.qualifying);
    if(effects.effects.length!==1||effects.effects[0].operation!==(qualifying?'open':'close')||
      qualifying&&effects.effects[0].legacyPayloadHash!==ruleEpisodeHash(openingPayload))throw unavailable();
    for(const source of checkpoint.sources){
      if(captures.some(value=>measurementPayloadHash(value.reference)===measurementPayloadHash(source)))continue;
      const inboxRows=await model('MeasurementInbox').find({tenantId:request.tenantId,eventId:source.eventId,publisherId:source.publisherId,payloadHash:source.payloadHash})
        .limit(2).session(session).maxTimeMS(3000).lean().exec();
      const clockRows=await model('MeasurementCaptureClock').find({tenantId:request.tenantId,eventId:source.eventId})
        .limit(2).session(session).maxTimeMS(3000).lean().exec();
      if(inboxRows.length!==1||clockRows.length!==1)throw unavailable();const inbox=inboxRows[0],clock=clockRows[0];
      const frame=CanonicalCameraMeasurementFrameV2Schema.parse(inbox.frame),challenge=CaptureClockChallengeSchema.parse(clock.challenge);
      const receipt=new MeasurementCaptureClock(connection).verify(clock);
      const actions=await model('MeasurementConfiguredAction').find({tenantId:request.tenantId,registryId:request.registryId,
        actionId:inbox.configuredActionId,receiptHash:inbox.configuredActionHash}).limit(2).session(session).maxTimeMS(3000).lean().exec();
      if(!inbox.configuredActionId||!inbox.configuredActionHash||actions.length!==1)throw unavailable();
      const accepted=verifyConfiguredAction(actions[0].receipt);
      if(inbox.outcome?.result!=='accepted'||!inbox.captureClockReceipt||measurementPayloadHash(inbox.captureClockReceipt)!==measurementPayloadHash(receipt)||
        measurementPayloadHash({tenantId:request.tenantId,publisherId:source.publisherId,body:frame})!==source.payloadHash||
        frame.registryId!==request.registryId||frame.sourceInstanceId!==source.sourceInstanceId||frame.sequence!==source.sequence||frame.occurredAt!==source.occurredAt||
        !Array.isArray(inbox.bindingOutcomes)||!inbox.bindingOutcomes.some((value:{measurementBindingId?:string;status?:string})=>value.measurementBindingId===source.measurementBindingId&&value.status==='current_applied')||
        !frame.observations.some(value=>value.measurementBindingId===source.measurementBindingId&&value.bindingRevisionId===source.bindingRevisionId&&value.bindingHash===source.bindingHash&&value.geometryId===source.geometryId)||
        receipt.tenantId!==request.tenantId||receipt.registryId!==request.registryId||receipt.publisherId!==source.publisherId||receipt.eventId!==source.eventId||
        receipt.framePayloadHash!==source.payloadHash||receipt.capturedAt!==Date.parse(source.occurredAt)||receipt.projectionSeq!==checkpoint.geometry.projectionSeq||
        receipt.calibrationVersion!==checkpoint.geometry.calibrationVersion||challenge.fence.tenantId!==request.tenantId||challenge.fence.registryId!==request.registryId||
        challenge.fence.assignmentId!==source.assignmentId||challenge.fence.publisherId!==source.publisherId||challenge.fence.sourceInstanceId!==source.sourceInstanceId||
        challenge.fence.workGeneration!==source.workGeneration||!challenge.fence.measurementBindingIds.includes(source.measurementBindingId)||
        accepted.tenantId!==request.tenantId||accepted.registryId!==request.registryId||accepted.frameEventId!==source.eventId||accepted.framePayloadHash!==source.payloadHash||
        accepted.sourceInstanceId!==source.sourceInstanceId||accepted.assignment.publisherId!==source.publisherId||accepted.actionId!==inbox.configuredActionId||
        accepted.receiptHash!==inbox.configuredActionHash||accepted.projectionHash!==receipt.projectionHash||accepted.projectionSeq!==receipt.projectionSeq||
        accepted.calibrationVersion!==receipt.calibrationVersion||measurementPayloadHash(accepted.assignment)!==measurementPayloadHash(challenge.fence)||
        accepted.configuredAuthority.authorityRef!==source.configuredEvaluationAuthorityRef||accepted.configuredAuthority.expiresAt!==source.configuredEvaluationExpiresAt||
        !accepted.bindings.some(value=>value.measurementBindingId===source.measurementBindingId&&value.admitted&&value.status==='current_applied'&&
          value.workGeneration===source.workGeneration&&value.authorityEventId===source.workAuthorityEventId))throw unavailable();
      captures.push({reference:source,receipt});
    }
    return effects.bundleHash;
  };
  const openingEffectsHash=await verifyDecision(opening,true),closingEffectsHash=await verifyDecision(closing,false);
  const body={version:1 as const,cut,opening,closing,openingPayload,ruleSnapshot,openingEffectsHash,closingEffectsHash,retainedDecisions,qualifyingDecisions,captures,
    sourceEvidence:'verified_retained' as const,clockEvidence:'accepted_capture_receipts' as const,continuity:'closed_occurrence_only' as const};
  return RuleImmutableOccurrenceReadResultV1Schema.parse({data:{...body,evidenceHash:ruleEpisodeHash(body)}});
}

/** An expected immutable cut is re-read inside acquire; an earlier response alone is never a deletion lease. */
export const verifyNativeImmutableOccurrenceInSession=(connection:Connection,session:ClientSession,cut:RuleImmutableOccurrenceCutV1)=>
  readNativeImmutableOccurrenceInSession(connection,session,{tenantId:cut.tenantId,registryId:cut.registryId,ruleId:cut.ruleId,episodeId:cut.episodeId,
    streamGeneration:cut.streamGeneration,openingCheckpointHash:cut.openingCheckpointHash,expectedCut:cut});

@Injectable()
export class MeasurementRuleImmutableCutReader{
  constructor(@InjectConnection() private readonly connection:Connection){}
  async read(raw:unknown){
    const {internalToken:_token,...request}=RuleImmutableOccurrenceReadV1Schema.parse(raw),session=await this.connection.startSession();
    try{const result=await session.withTransaction(async()=>({value:await readNativeImmutableOccurrenceInSession(this.connection,session,request),active:session.inTransaction()}),
      {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.active)throw unavailable();return result.value;
    }finally{await session.endSession();}
  }
}
