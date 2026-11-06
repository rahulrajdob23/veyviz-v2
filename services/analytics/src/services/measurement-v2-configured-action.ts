import { CanonicalCameraMeasurementFrameV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import { verifiedRuleCheckpoint } from './measurement-v2-rule-checkpoint';
import { verifiedRuleEffects } from './measurement-v2-rule-effects';
import type { ClientSession, Connection } from 'mongoose';
import { ConfiguredActionReceiptSchema, CONFIGURED_ACTION_COMMAND, type ConfiguredActionReceipt } from '@veyviz/contracts/dist/measurement-configured-action-v1';
import { measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { measurementPayloadHash } from './measurement-v2-episode';

export const CONFIGURED_ACTION_PROTOCOL = 'configured_action_v1';
type Row = Record<string, any>;

/** Call only with a verified sealed action: rule admission is independent of Dashboard/history display. */
export function configuredRuleBindingAdmitted(receipt:ConfiguredActionReceipt,outcomes:unknown,scope:{tenantId:string;registryId:string},
  source:{eventId:string;payloadHash:string;measurementBindingId:string;workGeneration?:number;workAuthorityEventId?:string}){
  if(typeof source.workGeneration!=='number'||!Number.isSafeInteger(source.workGeneration)||source.workGeneration<1||typeof source.workAuthorityEventId!=='string'||!source.workAuthorityEventId.trim()||receipt.tenantId!==scope.tenantId||receipt.registryId!==scope.registryId||receipt.frameEventId!==source.eventId||receipt.framePayloadHash!==source.payloadHash||!Array.isArray(outcomes))return false;
  const bindings=receipt.bindings.filter(value=>value.measurementBindingId===source.measurementBindingId),
    matches=outcomes.filter((value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Reflect.get(value,'measurementBindingId')===source.measurementBindingId);
  if(bindings.length!==1||matches.length!==1)return false;
  const binding=bindings[0],outcome=matches[0];
  return binding.admitted&&['current_applied','history_only','not_applied'].includes(binding.status)&&binding.reason===undefined&&outcome.reason===undefined&&
    binding.workGeneration===source.workGeneration&&binding.authorityEventId===source.workAuthorityEventId&&
    outcome.status===binding.status&&outcome.workGeneration===source.workGeneration;
}

/** Called before evaluation, inside the fenced frame transaction. */
export async function enrollConfiguredAction(input: { connection:Connection; session:ClientSession; projection:Row; frame:Row; payloadHash:string;
  assignment:Row; configured:Row; workRows:Row[]; freshBindings:ReadonlySet<string>; bindingOutcomes:Row[] }) {
  const {connection,projection:p,frame,assignment,configured,workRows,freshBindings,bindingOutcomes}=input;
  const indexes=await connection.model<Row>('MeasurementConfiguredAction').collection.indexes();
  if(!indexes.some(index=>index.name==='measurement_configured_action_identity_v1' && index.unique===true && !index.sparse && !index.partialFilterExpression && !index.collation &&
    JSON.stringify(index.key)===JSON.stringify({tenantId:1,registryId:1,actionId:1})))throw new Error('configured_action_index_unavailable');
  const rows=[];
  for(const id of assignment.measurementBindingIds as string[]){
    const work=workRows.filter(row=>row.measurementBindingId===id);
    if(work.length!==1 || typeof work[0].authorityEventId!=='string' || work[0].state!=='active' ||
      work[0].assignmentId!==assignment.assignmentId || work[0].workGeneration!==assignment.workGeneration ||
      work[0].configuredEvaluationAuthorityRef!==configured.authorityRef || Date.parse(work[0].expiresAt)<=Date.now() ||
      measurementWorkCanonical(Object.fromEntries(Object.keys(assignment).map(key=>[key,work[0][key]])))!==measurementWorkCanonical(assignment))throw new Error('configured_action_work_authority_unavailable');
    const held=await connection.model<Row>('MeasurementWorkFence').updateOne({_id:work[0]._id,tenantId:p.tenantId,registryId:p.registryId,kind:'binding',measurementBindingId:id,state:'active',workGeneration:assignment.workGeneration,authorityEventId:work[0].authorityEventId,expiresAt:work[0].expiresAt,$expr:{$gt:[{$toDate:'$expiresAt'},'$$NOW']}},{$inc:{usageFence:1}},{session:input.session});
    if(held.matchedCount!==1)throw new Error('configured_action_work_authority_changed');
    const outcome=bindingOutcomes.find(row=>row.measurementBindingId===id);
    rows.push({measurementBindingId:id,authorityEventId:work[0].authorityEventId,admitted:freshBindings.has(id),
      status:outcome?.status??'not_in_frame',...(outcome?.reason?{reason:outcome.reason}:{}),
      ...(outcome?.workGeneration!==undefined?{workGeneration:outcome.workGeneration}:{})});
  }
  const commercial=workRows.filter(row=>assignment.measurementBindingIds.includes(row.measurementBindingId)).map(row=>row.commercialAuthority??null);
  if(commercial.some(value=>measurementPayloadHash(value)!==measurementPayloadHash(commercial[0]??null)))throw new Error('configured_action_commercial_authority_mismatch');
  const obligations=p.rules.filter((rule:Row)=>rule.evaluationPolicy&&rule.active&&rule.enabled&&rule.reviewStatus==='approved'&&
    rule.measurementBindingIds.some((id:string)=>freshBindings.has(id))).map((rule:Row)=>({ruleId:rule.ruleId,ruleRevisionId:rule.ruleRevisionId,ruleHash:rule.ruleHash})).sort((a:Row,b:Row)=>a.ruleId.localeCompare(b.ruleId));
  const authority={contractVersion:configured.contractVersion,capabilityVersion:configured.capabilityVersion,authorityRef:configured.authorityRef,expiresAt:configured.expiresAt};
  const identity={tenantId:p.tenantId,registryId:p.registryId,sourceInstanceId:frame.sourceInstanceId,frameEventId:frame.eventId,
    framePayloadHash:input.payloadHash,projectionSeq:p.projectionSeq,projectionHash:measurementPayloadHash(p),calibrationVersion:p.calibrationVersion,
    assignment,configuredAuthority:authority,...(commercial[0]?{commercialAuthority:commercial[0]}:{}),bindings:rows};
  return {...identity,actionId:`configured-action:${measurementPayloadHash(identity)}`,obligations};
}

/** Seal precisely the enrolled set with actual committed owner decisions and effects. */
export async function sealConfiguredAction(input:{connection:Connection;session:ClientSession; enrollment:Awaited<ReturnType<typeof enrollConfiguredAction>>;decisions:Row[];boundaryDecisions:Row[];now:number}) {
  const completions=input.decisions.map(row=>({ruleId:row.ruleId,ruleRevisionId:row.checkpoint.ruleRevisionId,ruleHash:row.checkpoint.ruleHash,
    decisionId:row.decisionId,decisionHash:row.payloadHash,result:row.checkpoint.condition.result,effectsHash:row.originalEffects.bundleHash})).sort((a,b)=>a.ruleId.localeCompare(b.ruleId));
  const boundaryCompletions=input.boundaryDecisions.map(row=>({ruleId:row.ruleId,ruleRevisionId:row.checkpoint.ruleRevisionId,ruleHash:row.checkpoint.ruleHash,decisionId:row.decisionId,decisionHash:row.payloadHash,effectsHash:row.originalEffects.bundleHash}));
  const effects=[...input.boundaryDecisions,...input.decisions].flatMap(row=>row.originalEffects.effects.map((effect:Row)=>({ruleId:row.ruleId,decisionId:row.decisionId,effectHash:effect.effectHash,
    operation:effect.operation})));
  const content={version:1 as const,...input.enrollment,completions,boundaryCompletions,effects,policyEvaluation:'not_performed' as const};
  const receipt=ConfiguredActionReceiptSchema.parse({...content,receiptHash:measurementPayloadHash(content)});
  await input.connection.model<Row>('MeasurementConfiguredAction').create([{tenantId:receipt.tenantId,registryId:receipt.registryId,actionId:receipt.actionId,receiptHash:receipt.receiptHash,receipt}],{session:input.session});
  const payload={tenantId:receipt.tenantId,body:receipt};
  await input.connection.model<Row>('AnalyticsBusinessOutbox').create([{tenantId:receipt.tenantId,registryId:receipt.registryId,
    idempotencyKey:receipt.actionId,protocol:CONFIGURED_ACTION_PROTOCOL,command:CONFIGURED_ACTION_COMMAND,payload,payloadHash:measurementPayloadHash(payload),status:'pending',nextAttemptAt:input.now}],{session:input.session});
  return receipt;
}

export function verifyConfiguredAction(raw:unknown):ConfiguredActionReceipt {
  const receipt=ConfiguredActionReceiptSchema.parse(raw),{receiptHash,...content}=receipt;
  if(measurementPayloadHash(content)!==receiptHash)throw new Error('configured_action_receipt_hash_mismatch');
  const {tenantId,registryId,sourceInstanceId,frameEventId,framePayloadHash,projectionSeq,projectionHash,calibrationVersion,assignment,configuredAuthority,commercialAuthority,bindings}=receipt;
  const identity={tenantId,registryId,sourceInstanceId,frameEventId,framePayloadHash,projectionSeq,projectionHash,calibrationVersion,assignment,configuredAuthority,...(commercialAuthority?{commercialAuthority}:{}),bindings};
  if(receipt.actionId!==`configured-action:${measurementPayloadHash(identity)}`)throw new Error('configured_action_identity_mismatch');
  return receipt;
}

/** A sealed receipt is usable only while its original frame and each decision/effect remain owner-verifiable. */
export async function verifyRetainedConfiguredAction(connection:Connection,session:ClientSession,receipt:ConfiguredActionReceipt) {
  const model=(name:string)=>connection.model<Row>(name);
  const inbox=await model('MeasurementInbox').findOne({tenantId:receipt.tenantId,eventId:receipt.frameEventId,publisherId:receipt.assignment.publisherId,payloadHash:receipt.framePayloadHash}).session(session).maxTimeMS(3000).lean();
  if(!inbox?.frame || measurementPayloadHash({tenantId:receipt.tenantId,publisherId:receipt.assignment.publisherId,body:inbox.frame})!==receipt.framePayloadHash ||
    inbox.configuredActionId!==receipt.actionId || inbox.configuredActionHash!==receipt.receiptHash)throw new Error('configured_action_source_unavailable');
  const expected=[...receipt.completions,...receipt.boundaryCompletions];
  const rows=await model('MeasurementRuleDecision').find({tenantId:receipt.tenantId,registryId:receipt.registryId,decisionId:{$in:expected.map(item=>item.decisionId)}}).limit(expected.length+1).session(session).maxTimeMS(3000).lean();
  if(rows.length!==expected.length)throw new Error('configured_action_decision_unavailable');
  const seenEffects:Array<{ruleId:string;decisionId:string;effectHash:string;operation:string}>=[];
  for(const item of expected){
    const matches=rows.filter(row=>row.decisionId===item.decisionId);
    if(matches.length!==1)throw new Error('configured_action_decision_unavailable');
    const row=matches[0],checkpoint=verifiedRuleCheckpoint(row.checkpoint);
    if(checkpoint.tenantId!==receipt.tenantId||checkpoint.registryId!==receipt.registryId||checkpoint.ruleId!==item.ruleId||
      checkpoint.ruleRevisionId!==item.ruleRevisionId||checkpoint.ruleHash!==item.ruleHash||checkpoint.checkpointId!==item.decisionId||
      checkpoint.payloadHash!==item.decisionHash||row.payloadHash!==item.decisionHash ||
      ('result' in item && (checkpoint.condition.result!==item.result || row.sourceEventId!==receipt.frameEventId)))
      throw new Error('configured_action_decision_unavailable');
    const sourceIds=[...new Set(checkpoint.sources.map(source=>source.eventId))];
    const inputs=await model('MeasurementInbox').find({tenantId:receipt.tenantId,eventId:{$in:sourceIds}}).limit(sourceIds.length+1).session(session).maxTimeMS(3000).lean();
    for(const source of checkpoint.sources){
      const retained=inputs.find(input=>input.eventId===source.eventId&&input.payloadHash===source.payloadHash&&input.publisherId===source.publisherId);
      const parsed=CanonicalCameraMeasurementFrameV2Schema.safeParse(retained?.frame);
      if(!retained||retained.outcome?.result!=='accepted'||!parsed.success||parsed.data.registryId!==receipt.registryId||
        measurementPayloadHash({tenantId:receipt.tenantId,publisherId:source.publisherId,body:parsed.data})!==source.payloadHash||
        !parsed.data.observations.some(observation=>observation.measurementBindingId===source.measurementBindingId&&observation.bindingRevisionId===source.bindingRevisionId&&observation.bindingHash===source.bindingHash&&observation.geometryId===source.geometryId))
        throw new Error('configured_action_original_source_unavailable');
    }
    const effects=verifiedRuleEffects(checkpoint,row.originalEffects,row.qualifying);
    if(effects.bundleHash!==item.effectsHash)throw new Error('configured_action_effect_unavailable');
    for(const effect of effects.effects)seenEffects.push({ruleId:item.ruleId,decisionId:item.decisionId,effectHash:effect.effectHash,operation:effect.operation});
  }
  const identity=(value:{ruleId:string;decisionId:string;effectHash:string;operation:string})=>JSON.stringify([value.ruleId,value.decisionId,value.effectHash,value.operation]);
  if(seenEffects.length!==receipt.effects.length || seenEffects.some(value=>!receipt.effects.some(expectedEffect=>identity(value)===identity(expectedEffect))))
    throw new Error('configured_action_effect_unavailable');
}
