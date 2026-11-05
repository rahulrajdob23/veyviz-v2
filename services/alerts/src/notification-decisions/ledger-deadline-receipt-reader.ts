import { KernelClockSampleSchema, businessTransitionClockBound } from '@veyviz/shared/dist/domain/kernel-clock-sample';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Connection } from 'mongoose';
import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { AlertEntity } from '../models/alert.model';
import { AlertsIncidentJournalEntity } from '../models/alerts-incident-journal.model';
import { policyHash, type PolicyTransaction } from '../response-policy/response-policy.contract';
import { RESPONSE_POLICY_MODEL, type ResponsePolicyRecord } from '../response-policy/response-policy.store';
import { actionableReference } from './notification-decisions.contract';
import { SOURCE_FACT_KIND, SourceFactRecordSchema, sourceControlPolicyId, sourceFactId } from './source-owner/notification-source-owner.contract';
import type { MongoNotificationSourceOwner } from './source-owner/notification-source-owner';

const text = z.string().trim().min(1).max(200);
const time = z.number().int().nonnegative().safe();
const receiptBody = z.object({ tenantId: text, factId: text, incidentId: text, cameraId: text, registryId: text.optional(),
  opening: z.object({ ruleId: text, episodeId: text, registryId: text, openingAlertId: text, sourceEventId: text }).strict(),
  eventId: text, sourceEventIds: z.array(text).min(1).max(100), taskVersion: time,
  eventType: z.enum(['operations.ledger.action.overdue.v1', 'operations.ledger.task.acceptance-overdue.v1']),
  actorId: text, occurredAt: time, action: z.literal('overdue'),
  evidenceRefs: z.object({ snapshotObjectId: z.string().trim().min(1).max(512).optional(), clipObjectId: z.string().trim().min(1).max(512).optional(), recordingId: z.string().trim().min(1).max(512).optional() }).strict(),
  deadline: z.object({ kind: z.enum(['acceptance', 'attendance']), taskPolicyRevision: text, taskCycleId: text, deadlineAt: time, clockProof: z.object({ before: KernelClockSampleSchema, after: KernelClockSampleSchema }).strict().optional() }).strict(),
}).strict().refine(body => (!body.deadline.clockProof || !!businessTransitionClockBound(body.deadline.clockProof.before, body.deadline.clockProof.after, body.occurredAt)) && body.deadline.deadlineAt <= body.occurredAt &&
  (body.deadline.kind === 'acceptance' ? body.eventType === 'operations.ledger.task.acceptance-overdue.v1' && body.actorId === 'operations-ledger-service' : body.eventType === 'operations.ledger.action.overdue.v1'));
const receipt = z.object({ version: z.literal(1), body: receiptBody, bodyHash: z.string().regex(/^[a-f0-9]{64}$/), journalRevision: time,
  openingSeverity: z.enum(['low', 'medium', 'high', 'critical']) }).strict();

/** Reads only a previously authenticated Ledger delivery and its original SOURCE in one Alerts transaction.
 * It proves a past owner transition, not current task state or a verified camera clock. */
export class LedgerDeadlineReceiptReader {
  constructor(private readonly connection: Connection, private readonly sources: Pick<MongoNotificationSourceOwner, 'readCurrentInSession'>) {}
  async read(tx: PolicyTransaction, tenantId: string, factId: string) {
    const session = tx.session;
    if (!session?.inTransaction() || Reflect.get(session, 'client') !== this.connection.getClient() || !text.safeParse(tenantId).success || !text.safeParse(factId).success) return null;
    const rows = this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);
    const saved = await rows.findOne({ tenantId, policyId: `i3-ledger-deadline:${policyHash(tenantId)}`, kind: 'i3.ledger-deadline-receipt', key: policyHash(factId) }).session(session).lean().exec();
    const parsed = receipt.safeParse(saved?.data); if (!parsed.success) return null;
    const value = parsed.data, body = value.body, registryId = body.registryId ?? body.cameraId;
    if (body.tenantId !== tenantId || body.factId !== factId || body.opening.registryId !== registryId || !body.sourceEventIds.includes(body.opening.sourceEventId) || value.bodyHash !== policyHash(body)) return null;
    const id = sourceFactId(tenantId, registryId, body.opening.openingAlertId, 'exact_type');
    const source = await rows.findOne({ tenantId, policyId: sourceControlPolicyId(tenantId), kind: SOURCE_FACT_KIND, key: id }).session(session).lean().exec();
    const retained = SourceFactRecordSchema.safeParse(source?.data); if (!retained.success) return null;
    const reference = actionableReference(retained.data.fact); if (reference.kind !== 'source_actionable' || reference.id !== id) return null;
    const original = await this.sources.readCurrentInSession(session, reference);
    if (!original || original.tenantId !== tenantId || original.registryId !== registryId || original.incidentId !== body.incidentId ||
        original.eventId !== body.opening.openingAlertId || original.severity !== value.openingSeverity || original.edge !== 'exact_type') return null;
    const alert = await this.connection.model<AlertEntity>(AlertEntity.name).findOne({ tenantId, id: original.eventId, incidentId: body.incidentId,
      cameraId: registryId, incidentJournalRevision: original.sourceRevision, type: original.typeKey, severity: original.severity, ts: original.occurredAt }).session(session).lean().exec();
    if (!alert || isTestReplay(alert)) return null;
    const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const journal = await this.connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name).findOne({ tenantId, incidentId: body.incidentId,
      cameraId: registryId, revision: value.journalRevision, sourceEventId: `ledger-fact:${createHash('sha256').update(factId).digest('hex')}`,
      type: body.eventType, occurredAt: body.occurredAt, severity: value.openingSeverity, ledgerFactDigest: digest }).session(session).lean().exec();
    if (!journal) return null;
    return { receipt: value, reference, original, siteId: alert.siteId };
  }
}
