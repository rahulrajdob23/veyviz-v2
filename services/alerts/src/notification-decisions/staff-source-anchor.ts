import {z} from 'zod';
import type {Connection} from 'mongoose';
import {ServiceUnavailableException} from '@nestjs/common';
import {PolicyActionableCapture} from './policy-actionable-capture';
import {PolicyProgressIdentitySchema} from './configured-policy-progress';
import {SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema,sourceCausalActionId,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {AlertEntity} from '../models/alert.model';
import {AlertIncidentEntity} from '../models/alert-incident.model';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {PolicyFactSchema,policyHash,type ActionableFact,type PolicyTransaction} from '../response-policy/response-policy.contract';
const unavailable=()=>new ServiceUnavailableException('response_policy_follow_up_source_unavailable');
const nativeOpening=z.object({ruleId:z.string().min(1),episodeId:z.string().min(1)}).passthrough();
export function uniqueStaffAnchor(candidates:ReadonlyArray<{id:string;matches:boolean}>){const matches=candidates.filter(value=>value.matches);if(matches.length!==1)throw unavailable();return matches[0].id;}
/** Derive the singular attachment from the original owner-issued SOURCE, never from fact order. */
export async function staffSourceAnchor(connection:Connection,source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>|undefined,tx:PolicyTransaction,actionable:ActionableFact){
  if(!source||!tx.session?.inTransaction())throw unavailable();
  const origin=await tx.get<any>('i4.policy-actionable-origin',actionable.id),identity=PolicyProgressIdentitySchema.safeParse(origin?.identity);
  if(!identity.success||origin?.version!==1||origin.parentId!==actionable.id||origin.parentHash!==policyHash(actionable)||identity.data.tenantId!==actionable.tenantId||identity.data.policyId!==actionable.policyId)throw unavailable();
  const capture=new PolicyActionableCapture(connection,source);
  let proof:Awaited<ReturnType<PolicyActionableCapture['verifyRetainedOpening']>>;
  try{proof=await capture.verifyRetainedOpening(tx,identity.data,actionable);}catch{throw unavailable();}
  if(origin.source?.policyId!==proof.join.policyId||origin.source?.key!==proof.join.key||origin.source?.causalActionId!==identity.data.causalActionId||origin.sourceCompletionHash!==policyHash(proof.completion)||origin.snapshotHash!==policyHash(proof.snapshot)||origin.joinHash!==policyHash(proof.join.data))throw unavailable();
  const rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),alerts=connection.model<AlertEntity>(AlertEntity.name),incidents=connection.model<AlertIncidentEntity>(AlertIncidentEntity.name),candidates:Array<{id:string;matches:boolean}>=[];
  for(const id of actionable.factIds){
    const parsed=PolicyFactSchema.safeParse(await tx.get('verified-fact',id));if(!parsed.success||parsed.data.tenantId!==actionable.tenantId)throw unavailable();
    const f=parsed.data;if(f.kind!=='rule')continue;
    const alert=await alerts.findOne({tenantId:f.tenantId,cameraId:f.registryId,incidentId:f.incidentId,$or:[{id:f.openingSourceId},{ruleEpisodeSourceEventId:f.openingSourceId}]}).session(tx.session).lean().exec();
    const incident=await incidents.findOne({tenantId:f.tenantId,id:f.incidentId,cameraId:f.registryId,ruleId:f.sourceId,episodeId:f.episodeId,lifecycle:'rule_episode'}).session(tx.session).lean().exec();
    const native=nativeOpening.safeParse(alert?.payload instanceof Map?alert.payload.get('aiRule'):alert?.payload?.aiRule);
    if(!alert?.id||!incident||f.simulation||!f.qualifiedAtOpen||alert.ruleEpisodeOperation!=='open'||alert.severity!==f.originalSeverity||!native.success||native.data.ruleId!==f.sourceId||native.data.episodeId!==f.episodeId)throw unavailable();
    const causalActionId=sourceCausalActionId(f.tenantId,f.registryId,alert.id);
    const row=await rows.findOne({tenantId:f.tenantId,policyId:sourceControlPolicyId(f.tenantId),kind:SOURCE_COMPLETION_KIND,key:causalActionId}).session(tx.session).lean().exec();
    const completion=SourceProducerCompletionSchema.safeParse(row?.data);if(!completion.success||completion.data.causalActionId!==causalActionId||completion.data.tenantId!==f.tenantId)throw unavailable();
    const refs=completion.data.references.filter(ref=>ref.kind==='source_actionable'&&ref.registryId===f.registryId);if(!refs.length||refs.length!==completion.data.references.length)throw unavailable();
    for(const ref of refs){if(ref.kind!=='source_actionable')throw unavailable();const current=await source.readCurrentInSession(tx.session,ref);if(!current||current.eventId!==alert.id||current.incidentId!==f.incidentId||current.registryId!==f.registryId||current.tenantId!==f.tenantId||current.causalActionId!==causalActionId)throw unavailable();}
    candidates.push({id:f.id,matches:f.registryId===proof.source.registryId&&f.incidentId===proof.source.incidentId&&alert.id===proof.source.eventId&&f.sourceId===proof.join.data?.candidate?.ruleId&&alert.ruleEpisodeSourceEventId===proof.join.data?.candidate?.sourceEventId});
  }
  const factId=uniqueStaffAnchor(candidates);
  return {factId,originHash:policyHash(origin),joinHash:origin.joinHash,sourceCompletionHash:origin.sourceCompletionHash};
}
