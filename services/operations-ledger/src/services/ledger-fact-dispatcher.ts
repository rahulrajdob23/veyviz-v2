import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { Model } from 'mongoose';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { OperationsLedgerOutboxEventEntity } from '../models/operations-ledger-outbox-event.model';
import { OperationsAlertTriageTransitionEntity } from '../models/operations-alert-triage-transition.model';

const TYPES = ['operations.ledger.task.transition.v1', 'operations.ledger.action.overdue.v1'];
@Injectable()
export class LedgerFactDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LedgerFactDispatcher.name);
  private client?: ClientProxy;
  private poller?: AdaptivePoller;
  private draining = false;
  constructor(@InjectModel(OperationsLedgerOutboxEventEntity.name) private readonly outbox: Model<OperationsLedgerOutboxEventEntity>,
    @InjectModel(OperationsAlertTriageTransitionEntity.name) private readonly projections: Model<OperationsAlertTriageTransitionEntity>) {}
  onModuleInit() {
    if (process.env.ALERTS_SERVICE_TLS_ENABLED?.trim().toLowerCase() !== 'true') return;
    this.client = createInternalTcpClient({ hostEnvKeys: ['ALERTS_SERVICE_HOST'], portEnvKeys: ['ALERTS_SERVICE_PORT'],
      tlsEnabledEnvKeys: ['ALERTS_SERVICE_TLS_ENABLED'], defaultHost: 'alerts-service', defaultPort: 7001 });
    this.poller = startAdaptivePoller({ activeIntervalMs: 5000, maxIdleIntervalMs: 15000 }, async () => {
      try { return await this.dispatchOne(); } catch { this.logger.warn('Ledger fact dispatch failed'); return false; }
    });
  }
  async onModuleDestroy() { this.poller?.stop(); await this.client?.close(); }
  async dispatchOne(now = new Date()): Promise<boolean> {
    if (this.draining || !this.client) return false;
    this.draining = true;
    let row: any;
    try {
      const stale = new Date(now.getTime() - 60000);
      row = await this.outbox.findOneAndUpdate({ direction: 'outbound', eventType: { $in: TYPES },
        $or: [{ status: 'pending', availableAt: { $lte: now } }, { status: 'processing', processingStartedAt: { $lte: stale } }] },
        { $set: { status: 'processing', processingStartedAt: now }, $inc: { attempts: 1 } },
        { sort: { availableAt: 1, id: 1 }, new: true }).lean().exec();
      if (!row) return false;
      const envelope = row.envelope as Record<string, any>;
      if (!envelope || envelope.tenantId !== row.tenantId || envelope.eventId !== row.eventId || envelope.eventType !== row.eventType)
        throw new Error('ledger_fact_owner_row_mismatch');
      const sourceIds = Array.isArray(envelope.sourceEventIds) ? envelope.sourceEventIds : [];
      if (!sourceIds.length || sourceIds.length > 100 || sourceIds.some((id: unknown) => typeof id !== 'string' || !id || id.length > 200) || !envelope.cameraId || !envelope.actorId) throw new Error('ledger_fact_link_unavailable');
      const match = { tenantId: row.tenantId, cameraId: envelope.cameraId, 'event.opening.sourceEventId': { $in: sourceIds } };
      const candidates = await this.projections.find(match).limit(2).maxTimeMS(5000).lean().exec();
      if (candidates.length !== 1) throw new Error('ledger_fact_link_unavailable');
      const selected: any = candidates[0];
      const current = await this.projections.findOne({ _id: selected._id, tenantId: row.tenantId, cameraId: envelope.cameraId,
        payloadDigest: selected.payloadDigest, 'event.opening.sourceEventId': { $in: sourceIds } }).maxTimeMS(5000).lean().exec();
      if (!current) throw new Error('ledger_fact_link_unavailable');
      const opening = (current.event as any).opening;
      const tokenFile = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
      const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : '';
      if (!internalToken) throw new Error('ledger_fact_token_unavailable');
      const body = { tenantId: row.tenantId, factId: row.idempotencyKey, incidentId: current.incidentId,
        cameraId: envelope.cameraId, opening, eventId: row.eventId, eventType: row.eventType,
        sourceEventIds: sourceIds, taskVersion: envelope.taskVersion, actorId: envelope.actorId, occurredAt: new Date(envelope.occurredAt).getTime(),
        action: row.eventType === 'operations.ledger.action.overdue.v1' ? 'overdue' : envelope.action,
        evidenceRefs: envelope.evidenceRefs ?? {} };
      const receipt: any = await firstValueFrom(this.client.send({ cmd: 'alerts.ledger.fact.accept.v1' },
        { tenantId: row.tenantId, internalToken, body }).pipe(timeout(5000)));
      if (!receipt || receipt.accepted !== true || receipt.tenantId !== row.tenantId || receipt.factId !== row.idempotencyKey ||
          receipt.incidentId !== current.incidentId || !Number.isSafeInteger(receipt.revision)) throw new Error('ledger_fact_invalid_receipt');
      const saved = await this.outbox.updateOne({ _id: row._id, status: 'processing', processingStartedAt: now },
        { $set: { status: 'processed', processedAt: new Date() }, $unset: { processingStartedAt: 1 } });
      if (saved.modifiedCount !== 1) throw new Error('ledger_fact_claim_lost');
      return true;
    } catch {
      if (row) await this.outbox.updateOne({ _id: row._id, status: 'processing', processingStartedAt: now },
        { $set: { status: 'pending', availableAt: new Date(now.getTime() + 60000), lastErrorCode: 'LEDGER_FACT_PENDING' }, $unset: { processingStartedAt: 1 } });
      return false;
    } finally { this.draining = false; }
  }
}
