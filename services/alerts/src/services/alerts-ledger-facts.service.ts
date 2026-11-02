import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { AppService } from '../app.service';
import { AlertsIncidentJournalService } from './alerts-incident-journal.service';

const text = z.string().trim().min(1).max(200);
const evidence = z.string().trim().min(1).max(512);
const factSchema = z.object({ tenantId: text, factId: text, incidentId: text, cameraId: text,
  opening: z.object({ ruleId: text, episodeId: text, registryId: text, openingAlertId: text, sourceEventId: text }).strict(),
  eventId: text, sourceEventIds: z.array(text).min(1).max(100), taskVersion: z.number().int().nonnegative().safe(), eventType: z.enum(['operations.ledger.task.transition.v1', 'operations.ledger.action.overdue.v1']),
  actorId: text, occurredAt: z.number().int().nonnegative().safe(),
  action: z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen', 'overdue']),
  evidenceRefs: z.object({ snapshotObjectId: evidence.optional(), clipObjectId: evidence.optional(), recordingId: evidence.optional() }).strict(),
}).strict();

@Injectable()
export class AlertsLedgerFactsService {
  constructor(private readonly app: AppService, private readonly journal: AlertsIncidentJournalService) {}

  authorizeLedgerFact(token: unknown) {
    const path = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
    let expected = '';
    try { if (path) expected = readFileSync(path, 'utf8').trim(); } catch { /* fail closed */ }
    const supplied = typeof token === 'string' ? token.trim() : '';
    const hash = (value: string) => createHash('sha256').update(value).digest();
    if (!expected || !supplied || !timingSafeEqual(hash(expected), hash(supplied)))
      throw new ServiceUnavailableException('LEDGER_FACT_AUTHORITY_UNAVAILABLE');
  }

  async accept(value: unknown) {
    const parsed = factSchema.safeParse(value);
    if (!parsed.success) throw new BadRequestException('INVALID_LEDGER_FACT');
    const fact = parsed.data;
    if (fact.cameraId !== fact.opening.registryId || !fact.sourceEventIds.includes(fact.opening.sourceEventId))
      throw new ConflictException('LEDGER_FACT_CAMERA_CONFLICT');
    const connection = this.journal.ownerConnection();
    if (!this.app.ruleEpisodeSharesConnection(connection) || !this.journal.sharesConnection(connection))
      throw new Error('alerts_ledger_fact_models_require_same_mongo_connection');
    const digest = createHash('sha256').update(JSON.stringify(fact)).digest('hex');
    const session = await connection.startSession();
    try {
      return await session.withTransaction(async () => {
        const verified = await this.app.verifiedRuleEpisodeForTriage({ tenantId: fact.tenantId, incidentId: fact.incidentId,
          ruleId: fact.opening.ruleId, episodeId: fact.opening.episodeId, registryId: fact.cameraId }, session);
        if (verified.openingAlertId !== fact.opening.openingAlertId || verified.sourceEventId !== fact.opening.sourceEventId)
          throw new ConflictException('LEDGER_FACT_OPENING_CONFLICT');
        const result = await this.journal.appendInSession({ tenantId: fact.tenantId,
          sourceEventId: `ledger-fact:${createHash('sha256').update(fact.factId).digest('hex')}`, incidentId: fact.incidentId,
          cameraId: fact.cameraId, siteId: verified.siteId, occurredAt: fact.occurredAt, type: fact.eventType,
          severity: verified.severity, actorId: fact.actorId, action: fact.action, ledgerFactDigest: digest, evidenceRefs: fact.evidenceRefs }, session);
        if (result.event.ledgerFactDigest !== digest || result.event.incidentId !== fact.incidentId || result.event.cameraId !== fact.cameraId)
          throw new ConflictException('LEDGER_FACT_JOURNAL_CONFLICT');
        const revision = result.event.revision;
        return { accepted: true, tenantId: fact.tenantId, factId: fact.factId, incidentId: fact.incidentId, revision };
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
    } finally { await session.endSession(); }
  }
}
