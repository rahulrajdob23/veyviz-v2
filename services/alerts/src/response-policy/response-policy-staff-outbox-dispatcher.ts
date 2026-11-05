import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { z } from 'zod';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { ResponsePolicyResultV1Schema } from '@veyviz/contracts/dist/response-policy-result-v1';
import { AppService } from '../app.service';
import { AlertsOutboxStore } from '../workflow/alerts-outbox.store';
import { MongoResponsePolicyStore } from './response-policy.store';
import { ResponsePolicyFollowUpDispatcher } from './response-policy-follow-up-dispatcher';
import { PolicyFactSchema, ResponsePolicyV1Schema, policyHash, policyWithdrawalCutoff, ref, type ActionableFact, type CaseState, type Head, type PolicyStore } from './response-policy.contract';

export const RESPONSE_POLICY_STAFF_EVENT = 'alerts.response-policy.staff-follow-up.v1';
const staffEvent = z.object({ version: z.literal(1), tenantId: ref, policyId: ref, policyRevision: z.number().int().positive().safe(), decisionId: ref, caseId: ref,
  factId: ref, incidentId: ref, registryId: ref, ruleId: ref, episodeId: ref, sourceEventId: ref, openingAlertId: ref }).strict();
type StaffEvent = z.infer<typeof staffEvent>;

export async function readCurrentStaffDecision(store: PolicyStore, event: StaffEvent) {
  return store.transaction(event.tenantId, event.policyId, async tx => {
    const head = await tx.get<Head>('head', 'head'), decision = ResponsePolicyResultV1Schema.safeParse(await tx.get('response-result-decision', event.decisionId));
    const fact = PolicyFactSchema.safeParse(await tx.get('verified-fact', event.factId)), state = await tx.get<CaseState>('case', event.caseId);
    const actionable = await tx.get<ActionableFact>('actionable', event.decisionId);
    if (!head?.enabled || head.publishedRevision !== event.policyRevision || event.policyRevision <= policyWithdrawalCutoff(head) || !decision.success ||
      decision.data.state !== 'active' || decision.data.decisionId !== event.decisionId || decision.data.tenantId !== event.tenantId || decision.data.policyId !== event.policyId || decision.data.policyRevision !== event.policyRevision || decision.data.caseId !== event.caseId || decision.data.facts.length !== 1 ||
      !fact.success || fact.data.kind !== 'rule' || fact.data.tenantId !== event.tenantId || fact.data.registryId !== event.registryId || fact.data.incidentId !== event.incidentId || fact.data.sourceId !== event.ruleId || fact.data.episodeId !== event.episodeId || ![event.sourceEventId, event.openingAlertId].includes(fact.data.openingSourceId) ||
      !state || state.tenantId !== event.tenantId || state.policyId !== event.policyId || state.id !== event.caseId || state.status !== 'active' || state.revision !== event.policyRevision || !state.facts.some(item => item.id === event.factId && policyHash(item) === policyHash(fact.data)) || !state.stages[decision.data.stageId]?.factIds.includes(event.factId) ||
      !actionable || actionable.id !== event.decisionId || actionable.tenantId !== event.tenantId || actionable.policyId !== event.policyId || actionable.policyRevision !== event.policyRevision || actionable.stageId !== decision.data.stageId || actionable.kind !== 'stage' || actionable.caseId !== event.caseId || actionable.factIds.length !== 1 || actionable.factIds[0] !== event.factId ||
      !decision.data.facts.some(item => item.id === event.factId && item.registryId === event.registryId && item.incidentId === event.incidentId && item.eventId === event.openingAlertId)) throw new Error('staff_decision_unavailable');
    const policy = ResponsePolicyV1Schema.safeParse(await tx.get('revision', String(event.policyRevision)));
    if (!policy.success || policy.data.state !== 'published' || policy.data.tenantId !== event.tenantId || policy.data.policyId !== event.policyId || policy.data.revision !== event.policyRevision || !policy.data.followUp) throw new Error('staff_decision_unavailable');
    return policy.data;
  });
}

@Injectable()
export class ResponsePolicyStaffOutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ResponsePolicyStaffOutboxDispatcher.name);
  private readonly store: MongoResponsePolicyStore;
  private readonly dispatcher = new ResponsePolicyFollowUpDispatcher();
  private poller?: AdaptivePoller;
  private draining = false;
  constructor(private readonly outbox: AlertsOutboxStore, private readonly app: AppService, @InjectConnection() connection: Connection) { this.store = new MongoResponsePolicyStore(connection); }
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
        const policy = await readCurrentStaffDecision(this.store, event);
        const opening = await this.app.verifiedRuleEpisodeOpening({ tenantId: event.tenantId, ruleId: event.ruleId, episodeId: event.episodeId, registryId: event.registryId, sourceEventId: event.sourceEventId });
        if (opening.incidentId !== event.incidentId || opening.openingAlertId !== event.openingAlertId || opening.cameraId !== event.registryId || opening.sourceEventId !== event.sourceEventId) throw new Error('staff_decision_unavailable');
        await readCurrentStaffDecision(this.store, event);
        await this.dispatcher.assign(policy, event.decisionId, event.registryId, event.sourceEventId);
        const result = await this.outbox.markPublished(row, new Date());
        if (Number(result.modifiedCount ?? 0) !== 1) throw new Error('staff_receipt_unavailable');
        publishedCount += 1;
      } catch { failedCount += 1; await this.outbox.markFailed(row, new Error('staff_follow_up_unavailable'), new Date()); }
      return { claimedCount: rows.length, publishedCount, failedCount };
    } finally { this.draining = false; }
  }
}
