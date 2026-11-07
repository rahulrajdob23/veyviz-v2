import {z} from 'zod';
import type {Connection} from 'mongoose';
import {StaffTaskAssignResultSchema} from '@veyviz/contracts/dist/staff-follow-up-v1';
import {LedgerFactSchema} from '../services/alerts-ledger-facts.service';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {policyHash,ref,ResponsePolicyV1Schema,type CaseState,type PolicyTransaction,type ResponsePolicyV1} from './response-policy.contract';

const eventSchema=z.object({version:z.literal(1),tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),decisionId:ref,caseId:ref,
  factId:ref,incidentId:ref,registryId:ref,ruleId:ref,episodeId:ref,sourceEventId:ref,openingAlertId:ref}).strict();
const attemptSchema=z.object({version:z.literal(1),state:z.literal('executing'),event:eventSchema,policy:ResponsePolicyV1Schema,
  requestHash:z.string().regex(/^[a-f0-9]{64}$/),stageId:ref,anchorHash:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict();
const anchorSchema=z.object({factId:ref,originHash:z.string().regex(/^[a-f0-9]{64}$/),joinHash:z.string().regex(/^[a-f0-9]{64}$/),sourceCompletionHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
/** Local proof of a delivered authentic verify transition; it is not a remote-current task lease. */
export class ResponsePolicyTaskVerificationOwner{
 private readonly store:MongoResponsePolicyStore;
 constructor(private readonly connection:Connection){this.store=new MongoResponsePolicyStore(connection);}
 async currentInSession(tx:PolicyTransaction,policy:ResponsePolicyV1,state:CaseState,decisionId:string){
  if(!tx.session?.inTransaction()||!policy.followUp?.verificationRequired||state.status!=='active'||state.tenantId!==policy.tenantId||
    state.policyId!==policy.policyId||state.revision!==policy.revision)return null;
  const parsedAttempt=attemptSchema.safeParse(await tx.get('staff-follow-up-attempt',decisionId)),assignment=StaffTaskAssignResultSchema.safeParse(await tx.get('staff-follow-up-receipt',decisionId));
  if(!parsedAttempt.success||!assignment.success)return null;const attempt=parsedAttempt.data;
  if(attempt.event?.decisionId!==decisionId||attempt.event?.caseId!==state.id||
    attempt.event?.tenantId!==state.tenantId||attempt.event?.policyId!==state.policyId||attempt.event?.policyRevision!==state.revision||
    policyHash(attempt.policy)!==policyHash(policy)||attempt.requestHash!==policyHash(attempt.anchorHash?[attempt.event,attempt.policy,attempt.stageId,attempt.anchorHash]:[attempt.event,attempt.policy,attempt.stageId])||
    !state.stages[attempt.stageId]?.factIds.includes(attempt.event.factId)||
    !state.facts.some(f=>f.id===attempt.event.factId&&f.tenantId===state.tenantId&&f.registryId===attempt.event.registryId&&f.incidentId===attempt.event.incidentId&&
      f.sourceId===attempt.event.ruleId&&f.episodeId===attempt.event.episodeId&&[attempt.event.sourceEventId,attempt.event.openingAlertId].includes(f.openingSourceId)))return null;
  if(attempt.anchorHash){const anchor=anchorSchema.safeParse(await tx.get('i4.staff-source-anchor',decisionId));
    if(!anchor.success||anchor.data.factId!==attempt.event.factId||policyHash(anchor.data)!==attempt.anchorHash)return null;}
  const scope=`i3-ledger-deadline:${policyHash(state.tenantId)}`;
  return this.store.inSession(state.tenantId,scope,tx.session,async facts=>{
    const head=await facts.get<{version:number;factId:string;bodyHash:string;taskVersion:number}>('i3.ledger-task-transition-head',policyHash(assignment.data.eventId));
    if(!head)return null;
    const retained=await facts.get<{version:number;body:unknown;bodyHash:string;journalRevision:number}>('i3.ledger-task-transition-receipt',policyHash(head.factId));
    const parsed=LedgerFactSchema.safeParse(retained?.body);if(!retained||retained.version!==1||!parsed.success||policyHash(parsed.data)!==retained.bodyHash||
      retained.bodyHash!==head.bodyHash||!Number.isSafeInteger(retained.journalRevision)||retained.journalRevision<1)return null;
    const value=parsed.data;if(value.action!=='verify'||value.eventType!=='operations.ledger.task.transition.v1'||value.factId!==head.factId||
      value.tenantId!==state.tenantId||value.eventId!==assignment.data.eventId||value.taskTransition?.taskCycleId!==assignment.data.taskCycleId||
      value.taskVersion!==head.taskVersion||value.taskVersion<=assignment.data.version||value.incidentId!==attempt.event.incidentId||
      (value.registryId??value.cameraId)!==attempt.event.registryId||value.opening.openingAlertId!==attempt.event.openingAlertId||
      value.opening.sourceEventId!==attempt.event.sourceEventId||value.opening.ruleId!==attempt.event.ruleId||value.opening.episodeId!==attempt.event.episodeId)return null;
    const fenced=await this.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL).updateOne({tenantId:state.tenantId,policyId:scope,kind:'i3.ledger-task-transition-head',key:policyHash(assignment.data.eventId),data:head},{$inc:{fence:1}},{session:tx.session});
    if(fenced.matchedCount!==1)return null;
    return {version:1 as const,factId:value.factId,bodyHash:retained.bodyHash,eventId:value.eventId,taskCycleId:value.taskTransition.taskCycleId,
      taskVersion:value.taskVersion,commandId:value.taskTransition.commandId,verifiedAt:value.occurredAt,assignmentHash:policyHash(assignment.data),decisionId,caseId:state.id};
  });
 }
}
