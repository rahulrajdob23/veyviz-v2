import {staffSourceAnchor} from '../notification-decisions/staff-source-anchor';
import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import { Injectable, Logger, Optional, ServiceUnavailableException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { z } from 'zod';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { ResponsePolicyResultV1Schema, RESPONSE_POLICY_CHANGED_EVENT, RESPONSE_POLICY_STAFF_EVENT } from '@veyviz/contracts/dist/response-policy-result-v1';
import { StaffTaskAssignResultSchema, StaffTaskAssignV2BodySchema, type StaffTaskAssignV2Body } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { createHash } from 'node:crypto';
import { AppService } from '../app.service';
import { AlertsOutboxStore, ALERTS_OUTBOX_MODEL, type AlertsWorkflowOutboxEntity, type ClaimedAlertsWorkflowEvent } from '../workflow/alerts-outbox.store';
import { AlertTriageGenerationEntity } from '../models/alert-triage.model';
import { assertWorkspaceActive } from '../services/alerts-workspace.store';
import { MongoResponsePolicyStore } from './response-policy.store';
import { ResponsePolicyFollowUpDispatcher } from './response-policy-follow-up-dispatcher';
import { PolicyFactSchema, ResponsePolicyV1Schema, policyHash, policyWithdrawalCutoff, ref, type ActionableFact, type CaseState, type Head, type PolicyStore, type PolicyTransaction } from './response-policy.contract';
import { ResponsePolicyFollowUpAuthorizer } from './response-policy-follow-up-authorizer';
import { ResponsePolicyRuntimeAdmission } from './response-policy-runtime-admission';
import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {GenericStaffEventSchema,authorizeGenericStaffStage,authorizeGenericStaffStageInSession,readGenericStaffCase,recordGenericStaffStage,type GenericStaffEvent} from './response-policy-generic-staff-dispatch';
import {GENERIC_TASK_CLOSURE_EVENT} from './response-policy-generic-ledger-fact.owner';
import {ResponsePolicyGenericTaskClosureOwner} from './response-policy-generic-task-closure.owner';

import { TicketingOpeningOutbox } from './ticketing-opening-outbox';
import { TICKETING_NATIVE_OPENING_EVENT, TicketingNativeOpeningWorkSchema } from './ticketing-native-opening.producer';

export { RESPONSE_POLICY_STAFF_EVENT };
const staffEvent = z.object({ version: z.literal(1), tenantId: ref, policyId: ref, policyRevision: z.number().int().positive().safe(), decisionId: ref, caseId: ref,
  factId: ref, incidentId: ref, registryId: ref, ruleId: ref, episodeId: ref, sourceEventId: ref, openingAlertId: ref }).strict();
type StaffEvent = z.infer<typeof staffEvent>;
type StaffAttempt = { version: 1 | 2; state: 'executing'; event: StaffEvent; policy: z.infer<typeof ResponsePolicyV1Schema>; requestHash: string; stageId: string; anchorHash?:string; body?: StaffTaskAssignV2Body; digest?: string };
function validAttempt(attempt: StaffAttempt, event: StaffEvent) {
  if (attempt.state !== 'executing' || policyHash(attempt.event) !== policyHash(event) || !attempt.stageId) return false;
  if (attempt.version === 1) return attempt.requestHash === policyHash(attempt.anchorHash ? [event,attempt.policy,attempt.stageId,attempt.anchorHash] : [event,attempt.policy,attempt.stageId]);
  const body=StaffTaskAssignV2BodySchema.safeParse(attempt.body), followUp=attempt.policy.followUp;
  return attempt.version === 2 && !!attempt.anchorHash && body.success && !('sourceKind' in body.data.opening) && !!followUp &&
    body.data.decisionId===event.decisionId && body.data.opening.incidentId===event.incidentId && body.data.opening.registryId===event.registryId &&
    body.data.opening.ruleId===event.ruleId && body.data.opening.episodeId===event.episodeId && body.data.opening.openingAlertId===event.openingAlertId &&
    body.data.opening.sourceEventId===event.sourceEventId && body.data.workflowId===followUp.workflowId && body.data.revision===followUp.taskPolicyRevision &&
    body.data.ownerId===followUp.ownerId && body.data.backupId===followUp.backupId &&
    attempt.digest===ruleEpisodeHash({version:2,tenantId:event.tenantId,body:body.data}) &&
    attempt.requestHash===policyHash([event,attempt.policy,attempt.stageId,attempt.anchorHash,body.data,attempt.digest]);
}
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
      if(!validAttempt({...previous,policy},event))throw new Error('staff_attempt_conflict');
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
    const followUp=policy.followUp!;
    const body=StaffTaskAssignV2BodySchema.parse({decisionId:event.decisionId,opening:{incidentId:event.incidentId,siteId:opening.siteId,
      registryId:event.registryId,ruleId:event.ruleId,episodeId:event.episodeId,openingAlertId:event.openingAlertId,sourceEventId:event.sourceEventId},
      workflowId:followUp.workflowId,revision:followUp.taskPolicyRevision,ownerId:followUp.ownerId,...(followUp.backupId?{backupId:followUp.backupId}:{})});
    const digest=ruleEpisodeHash({version:2,tenantId:event.tenantId,body});
    const attempt: StaffAttempt = { version: 2, state: 'executing', event, policy, requestHash: policyHash([event,policy,decision.stageId,anchorHash,body,digest]),stageId:decision.stageId,anchorHash,body,digest };
    await tx.append('staff-follow-up-attempt', event.decisionId, attempt);
    return attempt;
  });
}

async function authorizeNewStaffEffect(store:PolicyStore,attempt:StaffAttempt,app:AppService,authority:ResponsePolicyFollowUpAuthorizer,workspace:ReceiptWorkspace,handoff?:HandoffAuthority,anchorReader?:AnchorReader) {
  const event=attempt.event;
  return store.transaction(event.tenantId,event.policyId,async tx=>{
    await workspace.fence(tx,event);
    const stored=await tx.get<StaffAttempt>('staff-follow-up-attempt',event.decisionId);
    if(!stored||stored.version!==2||!validAttempt(stored,event)||stored.requestHash!==attempt.requestHash||!stored.body||!tx.session?.inTransaction())throw new Error('staff_authority_unavailable');
    const policy=await readStaffDecision(tx,event,anchorReader);
    if(policyHash(policy)!==policyHash(stored.policy))throw new Error('staff_authority_unavailable');
    const opening=await app.verifiedRuleEpisodeForTriage({tenantId:event.tenantId,incidentId:event.incidentId,registryId:event.registryId,ruleId:event.ruleId,episodeId:event.episodeId},tx.session);
    if(opening.registryId!==stored.body.opening.registryId||opening.siteId!==stored.body.opening.siteId||opening.openingAlertId!==stored.body.opening.openingAlertId||opening.sourceEventId!==stored.body.opening.sourceEventId||
      !handoff||!await handoff.currentForStaffHandoff(event.tenantId,policy,tx,new Set(policy.selectors.flatMap(selector=>selector.registryIds)))||!await authority.validate(policy))throw new Error('staff_authority_unavailable');
  });
}

type ReceiptWorkspace = { fence(tx: PolicyTransaction, event: StaffEvent|GenericStaffEvent): Promise<void>; changed(tx: PolicyTransaction, event: StaffEvent|GenericStaffEvent, incidentId:string, registryIds: string[]): Promise<void> };
export async function recordStaffReceipt(store: PolicyStore, attempt: StaffAttempt, raw: unknown, workspace: ReceiptWorkspace) {
  const receipt = StaffTaskAssignResultSchema.parse(raw), event = attempt.event;
  return store.transaction(event.tenantId, event.policyId, async tx => {
    await workspace.fence(tx, event);
    const stored = await tx.get<StaffAttempt>('staff-follow-up-attempt', event.decisionId);
    if (!stored || !validAttempt(stored,event) || stored.requestHash !== attempt.requestHash) throw new Error('staff_attempt_conflict');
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
  private nativePoller?: AdaptivePoller;
  private nativeDraining = false;
  private draining = false;
  constructor(private readonly outbox: AlertsOutboxStore, private readonly app: AppService, @InjectConnection() private readonly connection: Connection, private readonly handoff: ResponsePolicyRuntimeAdmission,private readonly runtime?:NotificationRuntime,@Optional() private readonly genericOpening?:ResponsePolicyV2GenericLedgerOpening,@Optional() private readonly genericClosure?:ResponsePolicyGenericTaskClosureOwner,
    @Optional() private readonly ticketingOpening?: TicketingOpeningOutbox) {
    this.store = new MongoResponsePolicyStore(connection);
    this.generations = connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    this.outboxModel = connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL);
  }
  supportsGenericExecution(connection:Connection,opening:ResponsePolicyV2GenericLedgerOpening,closure:ResponsePolicyGenericTaskClosureOwner){
    return this.connection===connection&&this.outbox instanceof AlertsOutboxStore&&this.app instanceof AppService&&this.outboxModel.db===connection&&this.genericOpening===opening&&this.genericClosure===closure&&
      opening.usesConnection(connection)&&closure.usesConnection(connection)&&this.handoff instanceof ResponsePolicyRuntimeAdmission&&this.handoff.usesConnection(connection)&&
      this.runtime instanceof NotificationRuntime&&this.app.usesNotificationSourceCapture(this.runtime)&&!!this.poller;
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
    if (this.ticketingOpening && this.nativeTenants().length) {
      this.nativePoller = startAdaptivePoller({ activeIntervalMs: 5000, maxIdleIntervalMs: 15000 }, async () => {
        try { return await this.dispatchNativeDue(); }
        catch { this.logger.warn('Native Ticketing opening dispatch unavailable'); return false; }
      });
    }
    if (process.env.RESPONSE_POLICY_STAFF_DISPATCH_ENABLED?.trim().toLowerCase() !== 'true') return;
    this.poller = startAdaptivePoller({ activeIntervalMs: 5000, maxIdleIntervalMs: 15000 }, async () => {
      try { return (await this.dispatchDue()).claimedCount > 0; } catch { this.logger.warn('Staff follow-up dispatch unavailable'); return false; }
    });
  }
  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
    this.nativePoller?.stop();
    this.nativePoller = undefined;
  }

  private nativeTenants() {
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true') return [];
    return [...new Set(process.env.TICKETING_GROUP_ROUTING_TENANTS?.split(',').map(value => value.trim()).filter(Boolean))];
  }

  async dispatchNativeDue(now = new Date()) {
    if (this.nativeDraining || !this.ticketingOpening) return false;
    this.nativeDraining = true;
    try {
      let claimed = false;
      for (const tenantId of this.nativeTenants()) {
        await this.outbox.recoverStaleClaimsByEventType(TICKETING_NATIVE_OPENING_EVENT, now, 60_000, tenantId);
        const rows = await this.outbox.claimDueByEventType(TICKETING_NATIVE_OPENING_EVENT, 1, now, tenantId);
        for (const row of rows) {
          claimed = true;
          const work = TicketingNativeOpeningWorkSchema.safeParse(row.payload);
          if (!work.success || row.tenantId !== tenantId || work.data.tenantId !== tenantId ||
              work.data.decisionId !== row.aggregateId) {
            await this.outbox.markFailed(row, new Error('ticketing_native_opening_invalid'), now);
            continue;
          }
          try {
            if (await this.ticketingOpening.processNative(work.data) === 'linked' &&
                (await this.outbox.markPublished(row, now)).modifiedCount === 1) continue;
          } catch { /* Unknown outcomes remain available for exact lookup on retry. */ }
          await this.outbox.deferClaim(row, now);
        }
      }
      return claimed;
    } finally { this.nativeDraining = false; }
  }
  private async settleTicketingOpening(row: ClaimedAlertsWorkflowEvent, event: GenericStaffEvent, bindingSelected: boolean) {
    const outcome = await this.ticketingOpening?.process(event, bindingSelected);
    if (outcome === 'linked') {
      const published = await this.outbox.markPublished(row, new Date());
      if (Number(published.modifiedCount ?? 0) === 1) return 'published';
    } else if (!bindingSelected && (!outcome || outcome === 'unselected')) return 'unselected';

    await this.outbox.deferClaim(row, new Date());
    return 'held';
  }
  async dispatchDue(now = new Date()) {
    if (this.draining) return { claimedCount: 0, publishedCount: 0, failedCount: 0 };
    this.draining = true;
    let publishedCount = 0, failedCount = 0;
    try {
      await this.outbox.recoverStaleClaimsByEventType(GENERIC_TASK_CLOSURE_EVENT,now,60000);
      const closures=await this.outbox.claimDueByEventType(GENERIC_TASK_CLOSURE_EVENT,1,now);
      for(const row of closures){
        const payload=z.object({version:z.literal(1),tenantId:ref,factId:ref}).strict().safeParse(row.payload);
        if(!payload.success||payload.data.tenantId!==row.tenantId||payload.data.factId!==row.aggregateId){
          failedCount+=1;await this.outbox.markFailed(row,new Error('generic_task_closure_invalid'),new Date());continue;
        }
        try{
          if(!this.genericClosure)throw new Error('generic_task_closure_unavailable');await this.genericClosure.process(payload.data);
          const published=await this.outbox.markPublished(row,new Date());if(Number(published.modifiedCount??0)!==1)throw new Error('generic_task_closure_unavailable');
          publishedCount+=1;
        }catch{failedCount+=1;await this.outbox.deferClaim(row,new Date());}
      }
      await this.outbox.recoverStaleClaimsByEventType(RESPONSE_POLICY_STAFF_EVENT, now, 60000);
      const rows = await this.outbox.claimDueByEventType(RESPONSE_POLICY_STAFF_EVENT, 1, now);
      for (const row of rows) try {
        const generic=GenericStaffEventSchema.safeParse(row.payload);
        if(generic.success){
          const event=generic.data;if(event.tenantId!==row.tenantId||event.decisionId!==row.aggregateId||!this.genericOpening)throw new Error('staff_decision_unavailable');
          const recovery = await this.settleTicketingOpening(row, event, false);
          if (recovery !== 'unselected') {
            if (recovery === 'published') publishedCount += 1;
            else failedCount += 1;
            continue;
          }
          let anchor=await readGenericStaffCase(this.store,event,this.workspace);
          if(!anchor)anchor=await authorizeGenericStaffStage(this.store,event,this.workspace,this.genericOpening,this.handoff,this.authority);
          if(anchor.firstDecisionId!==event.decisionId){
            if(anchor.state!=='committed')throw new Error('staff_follow_up_pending');
            const checked=await authorizeGenericStaffStage(this.store,event,this.workspace,this.genericOpening,this.handoff,this.authority);
            if(checked.state!=='committed'||checked.digest!==anchor.digest||checked.firstDecisionId!==anchor.firstDecisionId)throw new Error('staff_receipt_unavailable');
            const current=await this.dispatcher.readCurrentTask(event.tenantId,anchor.outcome.eventId,anchor.outcome.taskCycleId,anchor.body.opening.registryId);
            if(!current.available||current.tenantId!==event.tenantId||current.registryId!==anchor.body.opening.registryId||current.eventId!==anchor.outcome.eventId||current.taskCycleId!==anchor.outcome.taskCycleId||current.workflowId!==anchor.body.workflowId||current.revision!==anchor.body.revision||current.assigneeId!==anchor.body.ownerId||current.backupId!==anchor.body.backupId||!['assigned','accepted','attended'].includes(current.state))throw new Error('staff_receipt_unavailable');
            await recordGenericStaffStage(this.store,event,this.workspace,anchor,anchor.outcome,{eventId:current.eventId,taskCycleId:current.taskCycleId,version:current.taskVersion,state:current.state,assigneeId:current.assigneeId},
              tx=>authorizeGenericStaffStageInSession(tx,event,this.workspace,this.genericOpening!,this.handoff,this.authority));
          }else{
            const found=await this.dispatcher.readAssignment(event.tenantId,anchor.firstDecisionId,2,anchor.digest);
            const commandId=`staff-task:${createHash('sha256').update(JSON.stringify([event.tenantId,anchor.firstDecisionId])).digest('hex')}`;
            if(found.tenantId!==event.tenantId||found.decisionId!==anchor.firstDecisionId||found.assignmentVersion!==2||found.digest!==anchor.digest||found.commandId!==commandId)throw new Error('staff_receipt_unavailable');
            let receipt;
            if(found.status==='committed')receipt=found.outcome;
            else if(found.status==='absent'){
              const checked=await authorizeGenericStaffStage(this.store,event,this.workspace,this.genericOpening,this.handoff,this.authority);
              if(checked.firstDecisionId!==anchor.firstDecisionId||checked.digest!==anchor.digest||checked.state!=='pending')throw new Error('staff_receipt_unavailable');
              receipt=await this.dispatcher.assignV2(event.tenantId,anchor.body);
            }else throw new Error('staff_follow_up_unavailable');
            await recordGenericStaffStage(this.store,event,this.workspace,anchor,receipt);
          }
          const published=await this.outbox.markPublished(row,new Date());if(Number(published.modifiedCount??0)!==1)throw new Error('staff_receipt_unavailable');
          publishedCount+=1;continue;
        }
        const event = staffEvent.parse(row.payload);
        if (event.tenantId !== row.tenantId || event.decisionId !== row.aggregateId) throw new Error('staff_decision_unavailable');
        const attempt = await beginStaffDecision(this.store, event, this.app, this.authority, this.workspace, this.handoff,(tx,actionable)=>staffSourceAnchor(this.connection,this.runtime?.healthSourceOwner(),tx,actionable));
        const followUp=attempt.policy.followUp!;
        const legacyBody={decisionId:event.decisionId,registryId:event.registryId,sourceEventId:event.sourceEventId,workflowId:followUp.workflowId,
          revision:followUp.taskPolicyRevision,ownerId:followUp.ownerId,...(followUp.backupId?{backupId:followUp.backupId}:{})};
        const digest=attempt.version===2?attempt.digest!:createHash('sha256').update(JSON.stringify(legacyBody)).digest('hex');
        const found=await this.dispatcher.readAssignment(event.tenantId,event.decisionId,attempt.version,digest);
        const commandId=`staff-task:${createHash('sha256').update(JSON.stringify([event.tenantId,event.decisionId])).digest('hex')}`;
        if(found.tenantId!==event.tenantId||found.decisionId!==event.decisionId||found.assignmentVersion!==attempt.version||found.digest!==digest||found.commandId!==commandId)throw new Error('staff_receipt_unavailable');
        let receipt;
        if(found.status==='committed')receipt=found.outcome;
        else if(found.status==='absent'&&attempt.version===2&&attempt.body){
          await authorizeNewStaffEffect(this.store,attempt,this.app,this.authority,this.workspace,this.handoff,(tx,actionable)=>staffSourceAnchor(this.connection,this.runtime?.healthSourceOwner(),tx,actionable));
          receipt=await this.dispatcher.assignV2(event.tenantId,attempt.body);
        }else throw new Error('staff_follow_up_unavailable');
        if (!(await recordStaffReceipt(this.store, attempt, receipt, this.workspace)).projected) throw new Error('staff_receipt_unavailable');
        const result = await this.outbox.markPublished(row, new Date());
        if (Number(result.modifiedCount ?? 0) !== 1) throw new Error('staff_receipt_unavailable');
        publishedCount += 1;
      } catch (error) {
        if (error instanceof ServiceUnavailableException && error.message === 'ticketing_v3_opening_required') {
          const generic = GenericStaffEventSchema.safeParse(row.payload);
          if (generic.success && generic.data.tenantId === row.tenantId && generic.data.decisionId === row.aggregateId) {
            try {
              const outcome = await this.settleTicketingOpening(row, generic.data, true);
              if (outcome === 'published') publishedCount += 1;
              else failedCount += 1;
            } catch {
              failedCount += 1;
              await this.outbox.deferClaim(row, new Date());
            }
            continue;
          }
        }
        failedCount += 1;
        await this.outbox.markFailed(row, new Error('staff_follow_up_unavailable'), new Date());
      }
      return { claimedCount: rows.length+closures.length, publishedCount, failedCount };
    } finally { this.draining = false; }
  }
}
