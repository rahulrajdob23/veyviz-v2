import { GoneException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { ALERT_TRIAGE_EVENT } from '@veyviz/contracts/dist/alerts-workspace';
import { AlertIncidentEntity } from '../models/alert-incident.model';
import { AlertTriageGenerationEntity, AlertTriageReceiptEntity } from '../models/alert-triage.model';
import { AlertPreferenceEntity, AlertPreferenceReceiptEntity } from '../models/alert-preference.model';
import { ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxEntity } from '../workflow/alerts-outbox.store';

const TRIAGE_FIELDS = ['triageStatus', 'triageVersion', 'triageUpdatedAt', 'triageUpdatedBy', 'lastTriageTransitionId'];

export function assertWorkspaceActive(fence: { purgedAt?: Date } | null | undefined) {
  if (fence?.purgedAt) throw new GoneException({ code: 'ALERTS_WORKSPACE_PURGED', message: 'Alerts workspace has been purged' });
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

  async transaction<T>(tenantId: string, operation: (session: ClientSession) => Promise<T>, purge = false): Promise<T> {
    const connection = this.generations.db;
    if (!connection || [this.incidents, this.receipts, this.preferences, this.preferenceReceipts, this.outbox].some(model => model.db !== connection)) {
      throw new ServiceUnavailableException('Alerts workspace requires one transactional owner connection');
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await connection.startSession();
      try {
        session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
        // All mutations, including receipt replays, contend on this retained row before touching account/incident state.
        const fence = await this.generations.findOneAndUpdate({ tenantId }, [{ $set: {
          tenantId: { $literal: tenantId },
          generation: purge ? { $add: [{ $ifNull: ['$generation', 0] }, 1] } : { $ifNull: ['$generation', 0] },
          concurrencyVersion: { $add: [{ $ifNull: ['$concurrencyVersion', 0] }, 1] },
          ...(purge ? { purgedAt: { $ifNull: ['$purgedAt', new Date()] } } : {}),
        } }], { upsert: true, new: true, session, setDefaultsOnInsert: false, maxTimeMS: 10000 }).lean().exec();
        if (!fence) throw new ServiceUnavailableException('Alerts workspace fence was not allocated');
        if (!purge) assertWorkspaceActive(fence);
        const result = await operation(session);
        await session.commitTransaction();
        return result;
      } catch (error) {
        if (session.inTransaction()) await session.abortTransaction().catch(() => undefined);
        const failure = error as { code?: number; hasErrorLabel?: (label: string) => boolean };
        const retry = [11000, 112, 244, 251].includes(failure?.code ?? 0) ||
          failure?.hasErrorLabel?.('TransientTransactionError') || failure?.hasErrorLabel?.('UnknownTransactionCommitResult');
        if (!retry) throw error;
        if (attempt === 2) throw new ServiceUnavailableException({ code: 'ALERTS_WORKSPACE_RETRY_EXHAUSTED', message: 'Alerts workspace outcome requires a retry' });
      } finally { await session.endSession(); }
    }
    throw new ServiceUnavailableException('Alerts workspace transaction did not complete');
  }

  async purgeTenant(tenantId: string) {
    return this.transaction(tenantId, async session => {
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
