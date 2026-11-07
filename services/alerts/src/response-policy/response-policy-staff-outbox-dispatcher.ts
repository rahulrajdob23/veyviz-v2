import {staffSourceAnchor} from '../notification-decisions/staff-source-anchor';
import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { z } from 'zod';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { ResponsePolicyResultV1Schema, RESPONSE_POLICY_CHANGED_EVENT, RESPONSE_POLICY_STAFF_EVENT } from '@veyviz/contracts/dist/response-policy-result-v1';
import { StaffTaskAssignResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { AppService } from '../app.service';
import { AlertsOutboxStore, ALERTS_OUTBOX_MODEL, type AlertsWorkflowOutboxEntity } from '../workflow/alerts-outbox.store';
import { AlertTriageGenerationEntity } from '../models/alert-triage.model';
import { assertWorkspaceActive } from '../services/alerts-workspace.store';
import { MongoResponsePolicyStore } from './response-policy.store';
import { ResponsePolicyFollowUpDispatcher } from './response-policy-follow-up-dispatcher';
import { PolicyFactSchema, ResponsePolicyV1Schema, policyHash, policyWithdrawalCutoff, ref, type ActionableFact, type CaseState, type Head, type PolicyStore, type PolicyTransaction } from './response-policy.contract';
import { ResponsePolicyFollowUpAuthorizer } from './response-policy-follow-up-authorizer';
import { ResponsePolicyRuntimeAdmission } from './response-policy-runtime-admission';

export { RESPONSE_POLICY_STAFF_EVENT };
const staffEvent = z.object({ version: z.literal(1), tenantId: ref, policyId: ref, policyRevision: z.number().int().positive().safe(), decisionId: ref, caseId: ref,
  factId: ref, incidentId: ref, registryId: ref, ruleId: ref, episodeId: ref, sourceEventId: ref, openingAlertId: ref }).strict();
type StaffEvent = z.infer<typeof staffEvent>;
type StaffAttempt = { version: 1; state: 'executing'; event: StaffEvent; policy: z.infer<typeof ResponsePolicyV1Schema>; requestHash: string; stageId: string; anchorHash?:string };
type HandoffAuthority = { currentForStaffHandoff(tenantId: string, policy: z.infer<typeof ResponsePolicyV1Schema>, tx: PolicyTransaction, allowed: ReadonlySet<string>): Promise<boolean> };

type AnchorReader=(tx:PolicyTransaction,actionable:ActionableFact)=>Promise<{factId:string;originHash:string;joinHash:string;sourceCompletionHash:string}>;
async function readStaffDecision(tx: PolicyTransaction, event: StaffEvent, anchorReader?:AnchorReader) {
    const head = await tx.get<Head>('head', 'head'), decision = ResponsePolicyResultV1Schema.safeParse(await tx.get('response-result-decision', event.decisionId));
    const fact = PolicyFactSchema.safeParse(await tx.get('verified-fact', event.factId)), state = await tx.get<CaseState>('case', event.caseId);
    const actionable = await tx.get<ActionableFact>('actionable', event.decisionId);
    if (!head?.enabled || head.publishedRevision !== event.policyRevision || event.policyRevision <= policyWithdrawalCutoff(head) || !decision.success ||
      decision.data.state !== 'active' || decision.data.decisionId !== event.decisionId || decision.data.tenantId !== event.tenantId || decision.data.policyId !== event.policyId || decision.data.policyRevision !== event.policyRevision || decision.data.caseId !== event.caseId ||
      !fact.success || fact.data.kind !== 'rule' || fact.data.simulation || !fact.data.qualifiedAtOpen || fact.data.tenantId !== event.tenantId || fact.data.registryId !== event.registryId || fact.data.incidentId !== event.incidentId || fact.data.sourceId !== event.ruleId || fact.data.episodeId !== event.episodeId || ![event.sourceEventId, event.openingAlertId].includes(fact.data.openingSourceId) ||
      !state || state.tenantId !== event.tenantId || state.policyId !== event.policyId || state.id !== event.caseId || state.status !== 'active' || state.revision !== event.policyRevision || !state.facts.some(item => item.id === event.factId && policyHash(item) === policyHash(fact.data)) || !state.stages[decision.data.stageId]?.factIds.includes(event.factId) ||
      !actionable || actionable.id !== event.decisionId || actionable.tenantId !== event.tenantId || actionable.policyId !== event.policyId || actionable.policyRevision !== event.policyRevision || actionable.stageId !== decision.data.stageId || actionable.kind !== 'stage' || actionable.caseId !== event.caseId || !actionable.factIds.includes(event.factId) ||
      !decision.data.facts.some(item => item.id === event.factId && item.registryId === event.registryId && item.incidentId === event.incidentId && item.eventId === event.openingAlertId)) throw new Error('staff_decision_unavailable');
    if (new Set(actionable.factIds).size !== actionable.factIds.length || actionable.factIds.length !== decision.data.facts.length) throw new Error('staff_decision_unavailable');
    let nativeCount = 0;
    for (const factId of actionable.factIds) {
      const contributor = PolicyFactSchema.safeParse(await tx.get('verified-fact', factId));
      const resultFact = decision.data.facts.find(item => item.id === factId);
      if (!contributor.success || contributor.data.tenantId !== event.tenantId || !resultFact || resultFact.registryId !== contributor.data.registryId || resultFact.incidentId !== contributor.data.incidentId ||
        !state.facts.some(item => item.id === factId && policyHash(item) === policyHash(contributor.data)) || !state.stages[decision.data.stageId]?.factIds.includes(factId)) throw new Error('staff_decision_unavailable');
      if (contributor.data.kind === 'rule') nativeCount += 1;
    }
    if (!nativeCount||!anchorReader) throw new Error('staff_decision_unavailable');
    const retained=await tx.get<unknown>('i4.staff-source-anchor',event.decisionId),current=await anchorReader(tx,actionable);
    if(!retained||policyHash(retained)!==policyHash(current)||current.factId!==event.factId)throw new Error('staff_decision_unavailable');
    const policy = ResponsePolicyV1Schema.safeParse(await tx.get('revision', String(event.policyRevision)));
    if (!policy.success || policy.data.state !== 'published' || policy.data.tenantId !== event.tenantId || policy.data.policyId !== event.policyId || policy.data.revision !== event.policyRevision || !policy.data.followUp) throw new Error('staff_decision_unavailable');
    return policy.data;
}
export async function readCurrentStaffDecision(store: PolicyStore, event: StaffEvent, anchorReader?:AnchorReader) {
  return store.transaction(event.tenantId, event.policyId, tx => readStaffDecision(tx, event,anchorReader));
}

export async function beginStaffDecision(store: PolicyStore, event: StaffEvent, app: AppService, authority: ResponsePolicyFollowUpAuthorizer, workspace: ReceiptWorkspace, handoff?: HandoffAuthority, anchorReader?:AnchorReader): Promise<StaffAttempt> {
  return store.transaction(event.tenantId, event.policyId, async tx => {
    await workspace.fence(tx, event);
    const previous=await tx.get<StaffAttempt>('staff-follow-up-attempt',event.decisionId);
    if(previous){
      const policy=ResponsePolicyV1Schema.parse(previous.policy);
      if(previous.version!==1||previous.state!=='executing'||policyHash(previous.event)!==policyHash(event)||!previous.stageId||previous.requestHash!==policyHash(previous.anchorHash?[event,policy,previous.stageId,previous.anchorHash]:[event,policy,previous.stageId]))throw new Error('staff_attempt_conflict');
      return {...previous,policy};
    }
    const policy = await readStaffDecision(tx, event,anchorReader);
    if (!tx.session?.inTransaction()) throw new Error('staff_authority_unavailable');
    const opening = await app.verifiedRuleEpisodeForTriage({ tenantId: event.tenantId, incidentId: event.incidentId, registryId: event.registryId, ruleId: event.ruleId, episodeId: event.episodeId }, tx.session);
    const allowed = new Set(policy.selectors.flatMap(selector => selector.registryIds));
    if (opening.registryId !== event.registryId || opening.openingAlertId !== event.openingAlertId || opening.sourceEventId !== event.sourceEventId || !handoff ||
      !await handoff.currentForStaffHandoff(event.tenantId, policy, tx, allowed) || !await authority.validate(policy)) throw new Error('staff_authority_unavailable');
    const decision = ResponsePolicyResultV1Schema.parse(await tx.get('response-result-decision', event.decisionId));
    const anchor=await tx.get<unknown>('i4.staff-source-anchor',event.decisionId);if(!anchor)throw new Error('staff_decision_unavailable');
    const anchorHash=policyHash(anchor);
    const attempt: StaffAttempt = { version: 1, state: 'executing', event, policy, requestHash: policyHash([event,policy,decision.stageId,anchorHash]),stageId:decision.stageId,anchorHash };
    await tx.append('staff-follow-up-attempt', event.decisionId, attempt);
    return attempt;
  });
}

type ReceiptWorkspace = { fence(tx: PolicyTransaction, event: StaffEvent): Promise<void>; changed(tx: PolicyTransaction, event: StaffEvent, incidentId:string, registryIds: string[]): Promise<void> };
export async function recordStaffReceipt(store: PolicyStore, attempt: StaffAttempt, raw: unknown, workspace: ReceiptWorkspace) {
  const receipt = StaffTaskAssignResultSchema.parse(raw), event = attempt.event;
  return store.transaction(event.tenantId, event.policyId, async tx => {
    await workspace.fence(tx, event);
    const stored = await tx.get<StaffAttempt>('staff-follow-up-attempt', event.decisionId);
    if (!stored || stored.version !== 1 || stored.state !== 'executing' || stored.requestHash !== attempt.requestHash || stored.requestHash !== policyHash(stored.anchorHash?[stored.event,stored.policy,stored.stageId,stored.anchorHash]:[stored.event,stored.policy,stored.stageId]) || policyHash(stored.event) !== policyHash(event)) throw new Error('staff_attempt_conflict');
    const existing = await tx.get<unknown>('staff-follow-up-receipt', event.decisionId);
    if (existing && policyHash(existing) !== policyHash(receipt)) throw new Error('staff_receipt_conflict');
    if (!existing) await tx.append('staff-follow-up-receipt', event.decisionId, receipt);
    const decision=ResponsePolicyResultV1Schema.safeParse(await tx.get('response-result-decision',event.decisionId));
    if(!decision.success||decision.data.tenantId!==event.tenantId||decision.data.policyId!==event.policyId||decision.data.policyRevision!==event.policyRevision||
      decision.data.caseId!==event.caseId||decision.data.stageId!==attempt.stageId||decision.data.decisionId!==event.decisionId||decision.data.state!=='active'||
      !decision.data.incidentIds.length||new Set(decision.data.incidentIds).size!==decision.data.incidentIds.length||!decision.data.incidentIds.includes(event.incidentId))throw new Error('staff_receipt_unavailable');
    const task={id:receipt.eventId,state:receipt.state,assigneeId:receipt.assigneeId,nextAction:'Recorded at task link; open staff response for current status.'};
    const prepared:Array<{key:string;incidentId:string;row:{incidentId:string;view:unknown};view:ReturnType<typeof ResponsePolicyResultV1Schema.parse>}>=[];
    for(const incidentId of decision.data.incidentIds){
      const key=policyHash([incidentId,event.caseId,attempt.stageId]),row=await tx.get<{incidentId:string;view:unknown}>('incident-response',key),parsed=ResponsePolicyResultV1Schema.safeParse(row?.view);
      if(!row||row.incidentId!==incidentId||!parsed.success)throw new Error('staff_receipt_unavailable');
      const view=parsed.data,{task:existingTask,...core}=view;
      if(policyHash({...core,state:'active'})!==policyHash(decision.data)||existingTask&&policyHash(existingTask)!==policyHash(task))throw new Error('staff_receipt_unavailable');
      prepared.push({key,incidentId,row,view});
    }
    if(new Set(prepared.map(item=>item.view.state)).size!==1)throw new Error('staff_receipt_unavailable');
    let historyWritten=false;
    for(const item of prepared){
      if(item.view.task)continue;
      const updated=ResponsePolicyResultV1Schema.parse({...item.view,task});
      await tx.put('incident-response',item.key,{...item.row,view:updated});
      if(!historyWritten){await tx.append('response-result-history',policyHash([event.decisionId,'staff-follow-up',receipt]),updated);historyWritten=true;}
      await workspace.changed(tx,event,item.incidentId,updated.registryIds);
    }
    return { receipt, projected: true };
  });
}

@Injectable()
export class ResponsePolicyStaffOutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ResponsePolicyStaffOutboxDispatcher.name);
  private readonly store: MongoResponsePolicyStore;
  private readonly dispatcher = new ResponsePolicyFollowUpDispatcher();
  private readonly authority = new ResponsePolicyFollowUpAuthorizer();
  private readonly generations: Model<AlertTriageGenerationEntity>;
  private readonly outboxModel: Model<AlertsWorkflowOutboxEntity>;
  private poller?: AdaptivePoller;
  private draining = false;
  constructor(private readonly outbox: AlertsOutboxStore, private readonly app: AppService, @InjectConnection() private readonly connection: Connection, private readonly handoff: ResponsePolicyRuntimeAdmission,private readonly runtime?:NotificationRuntime) {
    this.store = new MongoResponsePolicyStore(connection);
    this.generations = connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    this.outboxModel = connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL);
  }
  private readonly workspace: ReceiptWorkspace = {
    fence: async (tx, event) => {
      if (!tx.session?.inTransaction()) throw new Error('staff_receipt_unavailable');
      const row = await this.generations.findOneAndUpdate({ tenantId: event.tenantId }, { $inc: { concurrencyVersion: 1 }, $setOnInsert: { generation: 0 } }, { upsert: true, new: true, session: tx.session, setDefaultsOnInsert: false }).lean().exec();
      assertWorkspaceActive(row);
    },
    changed: async (tx, event, incidentId, registryIds) => {
      if (!tx.session?.inTransaction()) throw new Error('staff_receipt_unavailable');
      const row = await this.generations.findOneAndUpdate({ tenantId: event.tenantId }, { $inc: { generation: 1 } }, { new: true, session: tx.session }).lean().exec();
      if (!row) throw new Error('staff_receipt_unavailable');
      assertWorkspaceActive(row);
      await this.outboxModel.create([{ tenantId: event.tenantId, eventType: RESPONSE_POLICY_CHANGED_EVENT, aggregateId: incidentId,
        idempotencyKey: `staff-result-change:${policyHash([event.decisionId, row.generation])}`, payload: { incidentId, registryIds, revision: row.generation, ts: Date.now() }, status: 'pending', attemptCount: 0, nextAttemptAt: new Date() }], { session: tx.session });
    },
  };
  onModuleInit() {
    if (process.env.RESPONSE_POLICY_STAFF_DISPATCH_ENABLED?.trim().toLowerCase() !== 'true') return;
    this.poller = startAdaptivePoller({ activeIntervalMs: 5000, maxIdleIntervalMs: 15000 }, async () => {
      try { return (await this.dispatchDue()).claimedCount > 0; } catch { this.logger.warn('Staff follow-up dispatch unavailable'); return false; }
    });
  }
  onModuleDestroy() { this.poller?.stop(); }
  async dispatchDue(now = new Date()) {
    if (this.draining) return { claimedCount: 0, publishedCount: 0, failedCount: 0 };
    this.draining = true;
    let publishedCount = 0, failedCount = 0;
    try {
      await this.outbox.recoverStaleClaimsByEventType(RESPONSE_POLICY_STAFF_EVENT, now, 60000);
      const rows = await this.outbox.claimDueByEventType(RESPONSE_POLICY_STAFF_EVENT, 1, now);
      for (const row of rows) try {
        const event = staffEvent.parse(row.payload);
        if (event.tenantId !== row.tenantId || event.decisionId !== row.aggregateId) throw new Error('staff_decision_unavailable');
        const attempt = await beginStaffDecision(this.store, event, this.app, this.authority, this.workspace, this.handoff,(tx,actionable)=>staffSourceAnchor(this.connection,this.runtime?.healthSourceOwner(),tx,actionable));
        const receipt = await this.dispatcher.assignAuthorized(attempt.policy, event.decisionId, event.registryId, event.sourceEventId);
        if (!(await recordStaffReceipt(this.store, attempt, receipt, this.workspace)).projected) throw new Error('staff_receipt_unavailable');
        const result = await this.outbox.markPublished(row, new Date());
        if (Number(result.modifiedCount ?? 0) !== 1) throw new Error('staff_receipt_unavailable');
        publishedCount += 1;
      } catch { failedCount += 1; await this.outbox.markFailed(row, new Error('staff_follow_up_unavailable'), new Date()); }
      return { claimedCount: rows.length, publishedCount, failedCount };
    } finally { this.draining = false; }
  }
}
