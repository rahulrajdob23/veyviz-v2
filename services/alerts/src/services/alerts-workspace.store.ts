import { GoneException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { ALERT_TRIAGE_EVENT } from '@veyviz/contracts/dist/alerts-workspace';
import { AlertIncidentEntity } from '../models/alert-incident.model';
import { AlertTriageGenerationEntity, AlertTriageReceiptEntity } from '../models/alert-triage.model';
import { AlertPreferenceEntity, AlertPreferenceReceiptEntity } from '../models/alert-preference.model';
import { ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxEntity } from '../workflow/alerts-outbox.store';

const TRIAGE_FIELDS = ['triageStatus', 'triageVersion', 'triageUpdatedAt', 'triageUpdatedBy', 'lastTriageTransitionId'];

export function assertWorkspaceActive(fence: { purgedAt?: Date; purgeStartedAt?: Date } | null | undefined, options?: { allowQuiescing?: boolean }) {
  if (fence?.purgedAt) throw new GoneException({ code: 'ALERTS_WORKSPACE_PURGED', message: 'Alerts workspace has been purged' });
  if (fence?.purgeStartedAt && !options?.allowQuiescing) throw new GoneException({ code: 'ALERTS_WORKSPACE_PURGING', message: 'Alerts workspace is quiescing for purge' });
}

@Injectable()
export class AlertsWorkspaceStore {
  constructor(
    @InjectModel(AlertTriageGenerationEntity.name) private readonly generations: Model<AlertTriageGenerationEntity>,
    @InjectModel(AlertIncidentEntity.name) private readonly incidents: Model<AlertIncidentEntity>,
    @InjectModel(AlertTriageReceiptEntity.name) private readonly receipts: Model<AlertTriageReceiptEntity>,
    @InjectModel(AlertPreferenceEntity.name) private readonly preferences: Model<AlertPreferenceEntity>,
    @InjectModel(AlertPreferenceReceiptEntity.name) private readonly preferenceReceipts: Model<AlertPreferenceReceiptEntity>,
    @InjectModel(ALERTS_OUTBOX_MODEL) private readonly outbox: Model<AlertsWorkflowOutboxEntity>,
  ) {}

  sharesConnection(connection: Connection) {
    return this.generations.db === connection;
  }

  async generation(tenantId: string) {
    const row = await this.generations.findOne({ tenantId }).lean().exec();
    assertWorkspaceActive(row);
    return row?.generation ?? 0;
  }

  async transaction<T>(tenantId: string, operation: (session: ClientSession) => Promise<T>, purge = false, purgePhase?: 'begin-purge' | 'drain'): Promise<T> {
    const connection = this.generations.db;
    if (!connection || [this.incidents, this.receipts, this.preferences, this.preferenceReceipts, this.outbox].some(model => model.db !== connection)) {
      throw new ServiceUnavailableException('Alerts workspace requires one transactional owner connection');
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await connection.startSession();
      let phase: 'fence' | 'operation' | 'commit' = 'fence';
      let waitAfterAbort = false;
      let commitUnconfirmed = false;
      try {
        session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
        // All mutations, including receipt replays, contend on this retained row before touching account/incident state.
        const fence = await this.generations.findOneAndUpdate({ tenantId }, [{ $set: {
          tenantId: { $literal: tenantId },
          generation: purge ? { $add: [{ $ifNull: ['$generation', 0] }, 1] } : purgePhase === 'begin-purge'
            ? { $cond: [{ $ne: [{ $ifNull: ['$purgeStartedAt', null] }, null] }, { $ifNull: ['$generation', 0] }, { $add: [{ $ifNull: ['$generation', 0] }, 1] }] }
            : { $ifNull: ['$generation', 0] },
          concurrencyVersion: { $add: [{ $ifNull: ['$concurrencyVersion', 0] }, 1] },
          ...(purge ? { purgedAt: { $ifNull: ['$purgedAt', new Date()] } } : {}),
          ...(purge || purgePhase === 'begin-purge' ? { purgeStartedAt: { $ifNull: ['$purgeStartedAt', new Date()] } } : {}),
        } }], { upsert: true, new: true, session, setDefaultsOnInsert: false, maxTimeMS: 10000 }).lean().exec();
        if (!fence) throw new ServiceUnavailableException('Alerts workspace fence was not allocated');
        if (!purge) assertWorkspaceActive(fence, { allowQuiescing: purgePhase !== undefined });
        if (purgePhase === 'drain' && !fence.purgeStartedAt) throw new ServiceUnavailableException('Alerts purge quiesce fence required');
        phase = 'operation';
        const result = await operation(session);
        phase = 'commit';
        for (let commitAttempt = 1; commitAttempt <= 3; commitAttempt += 1) {
          try {
            await session.commitTransaction();
            return result;
          } catch (error) {
            const failure = error as { hasErrorLabel?: (label: string) => boolean };
            const unknown = failure?.hasErrorLabel?.('UnknownTransactionCommitResult') === true;
            commitUnconfirmed ||= unknown;
            if (unknown && commitAttempt < 3) continue;
            if (commitUnconfirmed) throw new ServiceUnavailableException({
              code: 'ALERTS_WORKSPACE_COMMIT_UNCONFIRMED', message: 'Alerts workspace commit outcome is unknown',
              phase: 'commit', commitAttempts: commitAttempt, outcome: 'unknown',
            });
            throw error;
          }
        }
      } catch (error) {
        // An ambiguous commit must be confirmed on its original session, never by repeating the callback.
        if (commitUnconfirmed) throw error;
        const failure = error as { code?: number; hasErrorLabel?: (label: string) => boolean };
        let aborted = !session.inTransaction();
        if (!aborted) { try { await session.abortTransaction(); aborted = true; } catch { /* preserve existing retry outcome */ } }
        const retry = [11000, 112, 244, 251].includes(failure?.code ?? 0) ||
          failure?.hasErrorLabel?.('TransientTransactionError');
        if (!retry) throw error;
        if (attempt === 2) throw new ServiceUnavailableException({ code: 'ALERTS_WORKSPACE_RETRY_EXHAUSTED',
          message: 'Alerts workspace outcome requires a retry', phase, attempts: attempt + 1,
          ...(typeof failure?.code === 'number' && [11000, 112, 244, 251].includes(failure.code) ? { mongoCode: failure.code } : {}),
          classification: 'retryable_transaction' });
        waitAfterAbort = aborted;
      } finally { await session.endSession(); }
      // Give a competing fence owner bounded time only after the losing transaction is known aborted.
      if (waitAfterAbort) await new Promise<void>(resolve => setTimeout(resolve, 25 * 2 ** attempt));
    }
    throw new ServiceUnavailableException('Alerts workspace transaction did not complete');
  }

  /** Commit the existing owner fence before waiting for admitted work or deleting bytes. */
  async beginPurge(tenantId: string) {
    const existing = await this.generations.findOne({ tenantId }).readConcern('majority').lean().exec();
    // Final workspace cleanup may precede a failed outer metadata owner. Resume that
    // authorized purge without admitting any new application or recovery mutation.
    if (existing?.purgedAt) return { alreadyPurged: true };
    await this.transaction(tenantId, async () => undefined, false, 'begin-purge');
    return { alreadyPurged: false };
  }

  assertPurgeDrained(tenantId: string, check: (session: ClientSession) => Promise<void>) {
    return this.transaction(tenantId, check, false, 'drain');
  }

  async purgeTenant(tenantId: string, beforePurge?: (session: ClientSession) => Promise<void>) {
    return this.transaction(tenantId, async session => {
      if (beforePurge) await beforePurge(session);
      const cleared = await this.incidents.updateMany({ tenantId, $or: TRIAGE_FIELDS.map(field => ({ [field]: { $exists: true } })) },
        { $unset: Object.fromEntries(TRIAGE_FIELDS.map(field => [field, ''])) }, { session, maxTimeMS: 10000 }).exec();
      const receipts = await this.receipts.deleteMany({ tenantId }).session(session).maxTimeMS(10000).exec();
      const outbox = await this.outbox.deleteMany({ tenantId, eventType: ALERT_TRIAGE_EVENT }).session(session).maxTimeMS(10000).exec();
      const preferences = await this.preferences.deleteMany({ tenantId }).session(session).maxTimeMS(10000).exec();
      const preferenceReceipts = await this.preferenceReceipts.deleteMany({ tenantId }).session(session).maxTimeMS(10000).exec();
      return {
        alertTriageReceipts: receipts.deletedCount ?? 0, alertIncidentTriageCleared: cleared.modifiedCount ?? 0,
        alertPreferences: preferences.deletedCount ?? 0, alertPreferenceReceipts: preferenceReceipts.deletedCount ?? 0,
        triageWorkflowOutboxDeleted: outbox.deletedCount ?? 0,
      };
    }, true);
  }
}
