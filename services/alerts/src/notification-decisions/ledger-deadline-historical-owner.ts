import { businessTransitionClockBound } from '@veyviz/shared/dist/domain/kernel-clock-sample';
import { z } from 'zod';
import type { Connection } from 'mongoose';
import { PolicyFactSchema, ResponsePolicyV1Schema, policyHash, policyWithdrawalCutoff, type Head, type CaseState } from '../response-policy/response-policy.contract';
import { MongoResponsePolicyStore } from '../response-policy/response-policy.store';
import { healthPolicyLocationInSession } from './health-policy-location';
import { LedgerDeadlineReceiptReader } from './ledger-deadline-receipt-reader';
import { ALERTS_OUTBOX_MODEL } from '../workflow/alerts-outbox.store';

const ref = z.string().min(1).max(200);
const inputSchema = z.object({ tenantId: ref, policyId: ref, selectorId: ref, factId: ref, caseId: ref }).strict();
/** Registers a bounded past business transition; it never claims the task is currently overdue. */
export class LedgerDeadlineHistoricalOwner {
  private readonly store: MongoResponsePolicyStore;
  constructor(private readonly connection: Connection, private readonly reader: LedgerDeadlineReceiptReader) { this.store = new MongoResponsePolicyStore(connection); }
  async register(raw: unknown) {
    if (process.env.I3_LEDGER_PATH_QUALIFIED !== 'true') return null;
    const input = inputSchema.parse(raw);
    return this.store.transaction(input.tenantId, input.policyId, async tx => {
      const head = await tx.get<Head>('head', 'head');
      if (!head?.enabled || !head.publishedRevision || head.publishedRevision <= policyWithdrawalCutoff(head)) return null;
      const parsed = ResponsePolicyV1Schema.safeParse(await tx.get('revision', String(head.publishedRevision)));
      if (!parsed.success || parsed.data.tenantId !== input.tenantId || parsed.data.policyId !== input.policyId) return null;
      const policy = parsed.data, read = await this.reader.read(tx, input.tenantId, input.factId);
      if (!read || typeof read.siteId !== 'string') return null;
      const { body } = read.receipt, registryId = body.registryId ?? body.cameraId;
      const selector = policy.selectors.find(item => item.id === input.selectorId && item.kind === 'ledger_overdue' &&
        item.sourceId === `ledger-deadline:${body.deadline.kind}` && item.domainClass === 'operational' && item.registryIds.includes(registryId));
      if (!selector || !await healthPolicyLocationInSession(tx, policy, registryId, read.siteId)) return null;
      // A derived deadline must share the complete roots of the verified native opening.
      // Read the owner's retained case in this same transaction; do not accept roots from the caller.
      const state = await tx.get<CaseState>('case', input.caseId);
      if (!state || state.status !== 'active' || state.tenantId !== input.tenantId || state.policyId !== input.policyId || state.revision !== policy.revision || !Array.isArray(state.facts)) return null;
      const parents = state.facts.filter(f => f.kind === 'rule' && f.tenantId === input.tenantId && f.registryId === registryId &&
        f.incidentId === body.incidentId && f.sourceId === body.opening.ruleId && f.episodeId === body.opening.episodeId &&
        f.openingSourceId === body.opening.sourceEventId && f.sourceRevision === String(read.original.sourceRevision) && f.originalSeverity === read.original.severity && f.qualifiedAtOpen && f.status !== 'unknown' && f.clockVerified && !f.simulation && Array.isArray(f.roots) && f.roots.length > 0);
      if (parents.length !== 1) return null;
      const roots = [...new Set([body.opening.sourceEventId, ...parents.flatMap(f => f.roots)])];
      if (roots.length > 16 || roots.some(root => typeof root !== 'string' || !root)) return null;
      const proof = body.deadline.clockProof;
      const bound = proof && businessTransitionClockBound(proof.before, proof.after, body.occurredAt);
      if (!bound || bound.errorMs > policy.maxClockErrorMs || bound.lowerAt < body.deadline.deadlineAt) return null;
      const receiptKey = policyHash(input.factId), receiptHash = policyHash(read.receipt);
      const key = policyHash([input.factId, input.selectorId]), fact = PolicyFactSchema.parse({
        id: `ledger-deadline-fact:${key}`, sourceId: selector.sourceId, kind: 'ledger_overdue', tenantId: input.tenantId, registryId,
        incidentId: body.incidentId, episodeId: `ledger-task-cycle:${policyHash([body.eventId, body.deadline.taskCycleId, body.deadline.kind])}`,
        domainClass: 'operational', location: policy.location, qualifiedAtOpen: true, occurredAt: body.occurredAt, firstSeenAt: body.occurredAt,
        status: 'observed_occurrence', originalSeverity: read.original.severity, roots, openingSourceId: body.opening.sourceEventId,
        sourceRevision: String(read.original.sourceRevision), clockErrorMs: bound.errorMs, clockVerified: true, simulation: false,
        taskPolicyRevision: body.deadline.taskPolicyRevision, taskCycleId: body.deadline.taskCycleId,
        historicalOccurrence: { receiptKey, receiptHash, deadlineAt: body.deadline.deadlineAt, taskVersion: body.taskVersion },
      });
      const value = { version: 1, reference: read.reference, receiptFactId: input.factId, caseId: state.id,
        parentFactId: parents[0].id, parentFactHash: policyHash(parents[0]), receiptHash, fact };
      const prior = await tx.get<unknown>('i3.ledger-historical-evidence', key);
      if (prior) return policyHash(prior) === policyHash(value) ? { status: 'duplicate' as const, key } : null;
      if (!tx.session) return null;
      await tx.append('i3.ledger-historical-evidence', key, value);
      await this.connection.model(ALERTS_OUTBOX_MODEL).create([{tenantId:input.tenantId,eventType:'alerts.ledger.deadline.evaluate.v1',aggregateId:input.policyId,
        idempotencyKey:`ledger-evaluation:${key}`,payload:{tenantId:input.tenantId,policyId:input.policyId,key},status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session:tx.session});
      return { status: 'registered' as const, key };
    });
  }
}
