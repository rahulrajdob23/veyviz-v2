import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { RpcException } from '@nestjs/microservices';
import { AlertTriageEventSchema } from '@veyviz/contracts';
import { createHash } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
import { OperationsAlertTriageTransitionEntity } from './models/operations-alert-triage-transition.model';
import { OperationsAlertTriageTenantFenceEntity } from './models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerOutboxEventEntity } from './models/operations-ledger-outbox-event.model';
import { OperationsLedgerService } from './operations-ledger.service';

@Injectable()
export class AlertsTriageProjectionService {
  constructor(
    @InjectModel(OperationsAlertTriageTransitionEntity.name)
    private readonly transitions: Model<OperationsAlertTriageTransitionEntity>,
    @InjectModel(OperationsAlertTriageTenantFenceEntity.name)
    private readonly fences: Model<OperationsAlertTriageTenantFenceEntity>,
    private readonly authority: OperationsLedgerService,
  ) {}

  async project(payload: unknown) {
    const { tenantId } = this.authority.authorizeTenantPurge(payload);
    const input = payload as Record<string, unknown>;
    const parsed = AlertTriageEventSchema.safeParse(input.body);
    if (!parsed.success || parsed.data.tenantId !== tenantId) {
      throw new RpcException({ statusCode: 400, error: 'INVALID_ALERT_TRIAGE_EVENT' });
    }
    const event = parsed.data;
    const payloadDigest = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    const key = { tenantId, transitionId: event.transitionId };
    const receipt = {
      accepted: true as const, tenantId, incidentId: event.incidentId,
      transitionId: event.transitionId, triageVersion: event.triageVersion,
    };
    try {
      return await this.withFenceTransaction(async session => {
        const fence = await this.fences.findOneAndUpdate({ _id: tenantId }, {
          $inc: { version: 1 },
        }, { upsert: true, new: true, setDefaultsOnInsert: false, session, maxTimeMS: 10000 }).lean().exec();
        if (!fence) throw new Error('alert_triage_fence_write_failed');
        if (fence.purgedAt) return { ...receipt, ignored: 'tenant_purged' as const };
        if (event.opening) {
          const opening = event.opening;
          const reservations = this.transitions.db.model<OperationsLedgerOutboxEventEntity>(OperationsLedgerOutboxEventEntity.name);
          const conflict = await reservations.findOne({ tenantId,
            'ledgerFactDelivery.body.sourceEventIds': opening.sourceEventId, $and: [{ $or: [
              { 'ledgerFactDelivery.body.registryId': event.cameraId },
              { 'ledgerFactDelivery.body.registryId': { $exists: false }, 'ledgerFactDelivery.body.cameraId': event.cameraId },
            ] }], $or: [
              { 'ledgerFactDelivery.body.incidentId': { $ne: event.incidentId } },
              ...(['ruleId', 'episodeId', 'registryId', 'openingAlertId', 'sourceEventId'] as const)
                .map(field => ({ [`ledgerFactDelivery.body.opening.${field}`]: { $ne: opening[field] } })),
            ] }).session(session).maxTimeMS(5000).lean().exec();
          if (conflict) throw new RpcException({ statusCode: 409, code: 'ALERT_TRIAGE_OPENING_CONFLICT', message: 'Opening conflicts with a reserved Ledger fact' });
        }
        const stored = await this.transitions.findOneAndUpdate(key, {
          $setOnInsert: {
            ...key, incidentId: event.incidentId, cameraId: event.cameraId,
            triageVersion: event.triageVersion, occurredAt: event.occurredAt,
            ...(event.siteId ? { siteId: event.siteId } : {}), payloadDigest, event,
          },
        }, { upsert: true, new: true, session, maxTimeMS: 10000 }).lean().exec();
        if (!stored || stored.payloadDigest !== payloadDigest) {
          throw new RpcException({ statusCode: 409, code: 'ALERT_TRIAGE_TRANSITION_CONFLICT', message: 'Alert triage transition conflicts with a stored receipt' });
        }
        return receipt;
      });
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      throw new RpcException({ statusCode: 409, code: 'ALERT_TRIAGE_TRANSITION_CONFLICT', message: 'Alert triage transition conflicts with a stored receipt' });
    }
  }

  async purgeTenant(tenantId: string): Promise<number> {
    const scope = typeof tenantId === 'string' ? tenantId.trim() : '';
    if (!scope) throw new Error('alert_triage_purge_tenant_required');
    return this.withFenceTransaction(async session => {
      const locked = await this.fences.findOneAndUpdate({ _id: scope }, [{ $set: {
        version: { $add: [{ $ifNull: ['$version', 0] }, 1] },
      } }],
        { upsert: true, new: true, setDefaultsOnInsert: false, session, maxTimeMS: 10000 }).lean().exec();
      if (!locked) throw new Error('alert_triage_fence_write_failed');
      const reservations = this.transitions.db.model<OperationsLedgerOutboxEventEntity>(OperationsLedgerOutboxEventEntity.name);
      if (await reservations.findOne({ tenantId: scope, 'ledgerFactDelivery.state': 'reserved' }).session(session).maxTimeMS(5000).lean().exec())
        throw new Error('alert_triage_purge_delivery_unresolved');
      const fence = await this.fences.findOneAndUpdate({ _id: scope }, [{ $set: {
        version: { $add: [{ $ifNull: ['$version', 0] }, 1] },
        purgedAt: { $ifNull: ['$purgedAt', new Date()] },
      } }], { upsert: true, new: true, setDefaultsOnInsert: false, session, maxTimeMS: 10000 }).lean().exec();
      if (!fence?.purgedAt) throw new Error('alert_triage_purge_fence_write_failed');
      const deleted = await this.transitions.deleteMany({ tenantId: scope }).session(session).maxTimeMS(10000).exec();
      return deleted.deletedCount;
    });
  }

  private async withFenceTransaction<T>(operation: (session: ClientSession) => Promise<T>): Promise<T> {
    const connection = this.transitions.db;
    if (!connection || connection !== this.fences.db) throw new Error('alert_triage_models_require_same_mongo_connection');
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await connection.startSession();
      try {
        session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
        const result = await operation(session);
        await session.commitTransaction();
        return result;
      } catch (error) {
        if (session.inTransaction()) await session.abortTransaction().catch(() => undefined);
        const failure = error as { code?: number; hasErrorLabel?: (label: string) => boolean };
        const retry = [11000, 112, 244, 251].includes(failure?.code ?? 0) ||
          failure?.hasErrorLabel?.('TransientTransactionError') || failure?.hasErrorLabel?.('UnknownTransactionCommitResult');
        if (!retry || attempt === 2) throw error;
      } finally { await session.endSession(); }
    }
    throw new Error('alert_triage_transaction_retry_exhausted');
  }

  async list(payload: unknown) {
    const { tenantId } = this.authority.authorizeTenantPurge(payload);
    const input = payload as Record<string, unknown>;
    const incidentId = typeof input.incidentId === 'string' ? input.incidentId.trim() : '';
    if (!incidentId || incidentId.length > 200 || input.permissionId !== 'operations.ledger.read' ||
        !Array.isArray(input.allowedCameraIds) ||
        input.allowedCameraIds.some(id => typeof id !== 'string' || !id.trim())) {
      throw new RpcException({ statusCode: 403, error: 'ALERT_TRIAGE_READ_SCOPE_REQUIRED' });
    }
    const limit = input.limit === undefined ? 50 : Number(input.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new RpcException({ statusCode: 400, error: 'INVALID_ALERT_TRIAGE_LIMIT' });
    }
    const filter = { tenantId, incidentId, cameraId: { $in: input.allowedCameraIds } };
    const [rows, total] = await Promise.all([
      this.transitions.find(filter).sort({ triageVersion: -1 }).limit(limit).lean().exec(),
      this.transitions.countDocuments(filter).exec(),
    ]);
    const items = rows.map(row => AlertTriageEventSchema.parse(row.event));
    // Version, not delivery time, determines latest; a late acknowledgement cannot undo resolve.
    return { items, total, latest: items[0] ?? null, generatedAt: Date.now() };
  }
}
