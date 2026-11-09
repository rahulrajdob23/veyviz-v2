import {createHash} from 'node:crypto';
import type {Connection} from 'mongoose';
import {GenericLedgerFactReceiptSchema,GenericLedgerFactSchema} from '@veyviz/contracts/dist/generic-ledger-fact-v1';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {AlertsWorkspaceStore} from '../services/alerts-workspace.store';
import {MongoResponsePolicyStore} from './response-policy.store';
import {policyHash} from './response-policy.contract';
import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {ALERTS_OUTBOX_MODEL,type AlertsWorkflowOutboxEntity} from '../workflow/alerts-outbox.store';
import {KernelClockSampleSchema,businessTransitionClockBound} from '@veyviz/shared/dist/domain/kernel-clock-sample';

export const GENERIC_TASK_CLOSURE_EVENT='response-policy.generic-task-closure.v1';

/** Receives an already committed Ledger transition. It grants no authority for a new task effect. */
export class ResponsePolicyGenericLedgerFactOwner {
  private readonly store:MongoResponsePolicyStore;
  constructor(private readonly connection:Connection,private readonly workspace:AlertsWorkspaceStore,
    private readonly journal:AlertsIncidentJournalService,private readonly opening:ResponsePolicyV2GenericLedgerOpening){
    if(!workspace.sharesConnection(connection)||!journal.sharesConnection(connection))throw new Error('generic_ledger_fact_owner_unavailable');
    this.store=new MongoResponsePolicyStore(connection);
  }
  usesConnection(connection:Connection,opening:ResponsePolicyV2GenericLedgerOpening){return this.connection===connection&&this.opening===opening&&this.workspace.sharesConnection(connection)&&this.journal.sharesConnection(connection);}
  async accept(raw:unknown){
    const fact=GenericLedgerFactSchema.parse(raw),bodyHash=policyHash(fact);
    if('deadline' in fact&&fact.deadline.clockProof){
      const before=KernelClockSampleSchema.safeParse(fact.deadline.clockProof.before),after=KernelClockSampleSchema.safeParse(fact.deadline.clockProof.after);
      if(!before.success||!after.success||!businessTransitionClockBound(before.data,after.data,fact.occurredAt))throw new Error('generic_ledger_clock_unavailable');
    }
    return this.workspace.transaction(fact.tenantId,async session=>{
      const retained=await this.opening.resolveRetainedInSession(session,{tenantId:fact.tenantId,incidentId:fact.incidentId,
        sourceActionableId:fact.opening.sourceActionableId,allowedCameraIds:[fact.registryId]});
      if(policyHash(retained.opening)!==policyHash(fact.opening))throw new Error('generic_ledger_fact_opening_conflict');
      const result=await this.journal.appendInSession({tenantId:fact.tenantId,
        sourceEventId:`ledger-fact:${createHash('sha256').update(fact.factId).digest('hex')}`,incidentId:fact.incidentId,
        cameraId:fact.registryId,siteId:retained.opening.siteId,occurredAt:fact.occurredAt,type:fact.eventType,
        severity:retained.display.severity,actorId:fact.actorId,action:fact.action,ledgerFactDigest:bodyHash,evidenceRefs:fact.evidenceRefs},session);
      if(result.event.ledgerFactDigest!==bodyHash||result.event.incidentId!==fact.incidentId||result.event.cameraId!==fact.registryId)
        throw new Error('generic_ledger_fact_journal_conflict');
      const scope=`i3-ledger-deadline:${policyHash(fact.tenantId)}`;
      await this.store.inSession(fact.tenantId,scope,session,async tx=>{
        const key=policyHash(fact.factId),receipt={version:1,body:fact,bodyHash,journalRevision:result.event.revision,openingSeverity:retained.display.severity};
        await tx.append('i3.generic-ledger-task-transition-receipt',key,receipt);
        const headKey=policyHash(fact.eventId),prior=await tx.get<{factId:string;bodyHash:string;taskVersion:number}>('i3.generic-ledger-task-transition-head',headKey);
        if(prior&&prior.taskVersion===fact.taskVersion&&(prior.factId!==fact.factId||prior.bodyHash!==bodyHash))throw new Error('generic_ledger_transition_conflict');
        if(!prior||fact.taskVersion>prior.taskVersion)await tx.put('i3.generic-ledger-task-transition-head',headKey,{version:1,factId:fact.factId,bodyHash,taskVersion:fact.taskVersion});
      });
      if(fact.action==='verify'){
        const payload={version:1,tenantId:fact.tenantId,factId:fact.factId},idempotencyKey=`generic-task-closure:${policyHash([fact.tenantId,fact.factId])}`;
        const outbox=this.connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL);
        if(outbox.db!==this.connection)throw new Error('generic_task_closure_unavailable');
        await outbox.updateOne({tenantId:fact.tenantId,idempotencyKey},{$setOnInsert:{tenantId:fact.tenantId,eventType:GENERIC_TASK_CLOSURE_EVENT,
          aggregateId:fact.factId,payload,idempotencyKey,status:'pending',attemptCount:0,nextAttemptAt:new Date()}},{upsert:true,session}).exec();
        const saved=await outbox.findOne({tenantId:fact.tenantId,idempotencyKey}).session(session).lean().exec();
        if(!saved||saved.eventType!==GENERIC_TASK_CLOSURE_EVENT||saved.aggregateId!==fact.factId||policyHash(saved.payload)!==policyHash(payload))throw new Error('generic_task_closure_conflict');
      }
      return GenericLedgerFactReceiptSchema.parse({version:1,accepted:true,tenantId:fact.tenantId,factId:fact.factId,incidentId:fact.incidentId,
        eventId:fact.eventId,...('deadline' in fact?{deadline:{kind:fact.deadline.kind,taskPolicyRevision:fact.deadline.taskPolicyRevision,
          taskCycleId:fact.deadline.taskCycleId,deadlineAt:fact.deadline.deadlineAt}}:{taskTransition:fact.taskTransition}),bodyHash,journalRevision:result.event.revision});
    });
  }
}
