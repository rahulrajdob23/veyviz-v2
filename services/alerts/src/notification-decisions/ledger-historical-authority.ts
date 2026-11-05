import type { Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { businessTransitionClockBound } from '@veyviz/shared/dist/domain/kernel-clock-sample';
import { PolicyFactSchema, ResponsePolicyV1Schema, policyHash, policyWithdrawalCutoff, type CaseState, type Head, type PolicyTransaction, type ResponsePolicyV1, type VerifiedInput } from '../response-policy/response-policy.contract';
import { MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, type ResponsePolicyRecord } from '../response-policy/response-policy.store';
import { ActionableReferenceSchema } from './notification-decisions.contract';
import { LedgerDeadlineReceiptReader } from './ledger-deadline-receipt-reader';
import { healthPolicyLocationInSession } from './health-policy-location';
import { SOURCE_FACT_KIND, SOURCE_COMPLETION_KIND, SourceFactRecordSchema, SourceProducerCompletionSchema, sourceControlPolicyId } from './source-owner/notification-source-owner.contract';
const ref = z.string().min(1).max(200), hash = z.string().regex(/^[a-f0-9]{64}$/);
const recordSchema = z.object({ version: z.literal(1), reference: ActionableReferenceSchema, receiptFactId: ref, caseId: ref,
  parentFactId: ref, parentFactHash: hash, receiptHash: hash, fact: PolicyFactSchema }).strict();
type RecordValue = z.infer<typeof recordSchema>;
type Lease = { policy: ResponsePolicyV1; key: string; record: RecordValue; inputHash: string; validUntil: number };
/** A local authorization to use an immutable past miss; no remote current-task lease is asserted. */
export class LedgerHistoricalAuthority {
  private readonly store: MongoResponsePolicyStore;
  private readonly issued = new Map<string, Lease>();
  constructor(private readonly connection: Connection, private readonly reader: LedgerDeadlineReceiptReader, private readonly clock: () => number = Date.now) { this.store = new MongoResponsePolicyStore(connection); }
  private async check(tx: PolicyTransaction, policy: ResponsePolicyV1, key: string, expected?: RecordValue) {
    if (!tx.session?.inTransaction()) return null;
    const head = await tx.get<Head>('head', 'head');
    if (!head?.enabled || head.publishedRevision !== policy.revision || policy.revision <= policyWithdrawalCutoff(head) || policyHash(await tx.get('revision', String(policy.revision))) !== policyHash(policy)) return null;
    const parsed = recordSchema.safeParse(await tx.get('i3.ledger-historical-evidence', key)); if (!parsed.success) return null;
    const value = parsed.data, fact = value.fact;
    if (expected && policyHash(expected) !== policyHash(value) || value.reference.kind !== 'source_actionable' || fact.kind !== 'ledger_overdue' || fact.status !== 'observed_occurrence' ||
        fact.tenantId !== policy.tenantId || !fact.historicalOccurrence || fact.historicalOccurrence.receiptHash !== value.receiptHash ||
        fact.historicalOccurrence.receiptKey !== policyHash(value.receiptFactId) || !await healthPolicyLocationInSession(tx, policy, fact.registryId, fact.location.siteId) ||
        policyHash(fact.location) !== policyHash(policy.location) || !policy.selectors.some(selector => selector.kind === 'ledger_overdue' && selector.sourceId === fact.sourceId && selector.domainClass === fact.domainClass && selector.registryIds.includes(fact.registryId))) return null;
    const retained = await this.reader.read(tx, policy.tenantId, value.receiptFactId); if (!retained || policyHash(retained.receipt) !== value.receiptHash || policyHash(retained.reference) !== policyHash(value.reference)) return null;
    if (retained.siteId !== fact.location.siteId) return null;
    const body = retained.receipt.body, proof = body.deadline.clockProof, bound = proof && businessTransitionClockBound(proof.before, proof.after, body.occurredAt);
    if (!bound || bound.lowerAt < body.deadline.deadlineAt || bound.errorMs !== fact.clockErrorMs || bound.errorMs > policy.maxClockErrorMs ||
        fact.sourceId !== `ledger-deadline:${body.deadline.kind}` || fact.taskPolicyRevision !== body.deadline.taskPolicyRevision || fact.taskCycleId !== body.deadline.taskCycleId ||
        fact.historicalOccurrence.deadlineAt !== body.deadline.deadlineAt || fact.historicalOccurrence.taskVersion !== body.taskVersion || fact.occurredAt !== body.occurredAt ||
        fact.openingSourceId !== retained.original.eventId || fact.sourceRevision !== String(retained.original.sourceRevision) || fact.originalSeverity !== retained.original.severity ||
        fact.incidentId !== body.incidentId || fact.registryId !== (body.registryId ?? body.cameraId)) return null;
    const state = await tx.get<CaseState>('case', value.caseId); if (!state || state.status !== 'active' || state.tenantId !== policy.tenantId || state.policyId !== policy.policyId || state.revision !== policy.revision) return null;
    const parents = state.facts.filter(parent => parent.id === value.parentFactId && policyHash(parent) === value.parentFactHash && parent.kind === 'rule' && parent.qualifiedAtOpen && parent.status !== 'unknown' && parent.clockVerified && !parent.simulation &&
      parent.registryId === fact.registryId && parent.incidentId === fact.incidentId && parent.openingSourceId === fact.openingSourceId && parent.sourceRevision === fact.sourceRevision && parent.originalSeverity === fact.originalSeverity &&
      parent.sourceId === body.opening.ruleId && parent.episodeId === body.opening.episodeId && parent.roots.length > 0 && parent.roots.every(root => fact.roots.includes(root)));
    if (parents.length !== 1 || !fact.roots.includes(fact.openingSourceId)) return null;
    return value;
  }
  async prepareKey(rawPolicy: unknown, key: string) {
    if (process.env.I3_LEDGER_PATH_QUALIFIED !== 'true' || !/^[a-f0-9]{64}$/.test(key)) return null;
    const policy = ResponsePolicyV1Schema.parse(rawPolicy);
    const value = await this.store.transaction(policy.tenantId, policy.policyId, tx => this.check(tx, policy, key)); if (!value) return null;
    const now = this.clock(); for (const [id, lease] of this.issued) if (lease.validUntil <= now) this.issued.delete(id);
    if (this.issued.size >= 4096) return null;
    const validUntil = now + 5000, input: VerifiedInput = { fact: value.fact, authorityRef: `ledger-historical:${randomUUID()}`, validUntil };
    this.issued.set(input.authorityRef, { policy: structuredClone(policy), key, record: structuredClone(value), inputHash: policyHash(input), validUntil }); return input;
  }
  async verifyExternal(reference: string, policy: ResponsePolicyV1) {
    return reference.startsWith('ledger-evidence:') ? this.prepareKey(policy, reference.slice('ledger-evidence:'.length)) : null;
  }
  async verifyRetainedFact(fact: VerifiedInput['fact'], policy: ResponsePolicyV1) {
    if (!fact.id.startsWith('ledger-deadline-fact:')) return null;
    const input = await this.prepareKey(policy, fact.id.slice('ledger-deadline-fact:'.length));
    return input && policyHash(input.fact) === policyHash(fact) ? input : null;
  }
  async assertCurrent(tx: PolicyTransaction, input: VerifiedInput) {
    if (process.env.I3_LEDGER_PATH_QUALIFIED !== 'true') return false;
    const lease = this.issued.get(input.authorityRef); if (!lease || lease.inputHash !== policyHash(input) || input.validUntil <= this.clock()) return false;
    const value = await this.check(tx, lease.policy, lease.key, lease.record); return !!value && policyHash(value.fact) === policyHash(input.fact);
  }
  async operationBinding(input: VerifiedInput, session: NonNullable<PolicyTransaction['session']>) {
    const lease = this.issued.get(input.authorityRef); if (!lease || lease.inputHash !== policyHash(input) || input.validUntil <= this.clock()) return null;
    const reference = lease.record.reference; if (reference.kind !== 'source_actionable') return null;
    const rows = this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL), scope = { tenantId: reference.tenantId, policyId: sourceControlPolicyId(reference.tenantId) };
    const row = await rows.findOne({ ...scope, kind: SOURCE_FACT_KIND, key: reference.id }).session(session).lean().exec();
    const source = SourceFactRecordSchema.safeParse(row?.data); if (!source.success || source.data.factHash !== reference.hash) return null;
    const completed = await rows.findOne({ ...scope, kind: SOURCE_COMPLETION_KIND, key: source.data.fact.causalActionId }).session(session).lean().exec();
    const completion = SourceProducerCompletionSchema.safeParse(completed?.data);
    if (!completion.success || completion.data.tenantId !== reference.tenantId || completion.data.causalActionId !== source.data.fact.causalActionId || !completion.data.references.some(value => policyHash(value) === policyHash(reference))) return null;
    return { sourceCausalActionId: source.data.fact.causalActionId, sourceReferenceId: reference.id, sourceReferenceHash: reference.hash,
      sourceCompletionHash: policyHash(completion.data), sourceEventId: source.data.fact.eventId, registryId: reference.registryId,
      ledgerFactId: input.fact.id, ledgerFactHash: policyHash(input.fact), ledgerReceiptKey: input.fact.historicalOccurrence!.receiptKey,
      ledgerReceiptHash: lease.record.receiptHash, nativeParentFactId: lease.record.parentFactId, nativeParentFactHash: lease.record.parentFactHash };
  }
  async assertOperation(tx: PolicyTransaction, operation: object, input: VerifiedInput) {
    if (!tx.session || !await this.assertCurrent(tx, input)) return false;
    const binding = await this.operationBinding(input, tx.session); if (!binding) return false;
    return Object.entries(binding).every(([key, value]) => Reflect.get(operation, key) === value);
  }

}
