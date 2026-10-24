import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { ALERT_TRIAGE_EVENT, AlertTriageEventSchema } from '@veyviz/contracts';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { AlertsOutboxStore } from '../workflow/alerts-outbox.store';

@Injectable()
export class AlertsTriageProjectionDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertsTriageProjectionDispatcher.name);
  private client?: ClientProxy;
  private poller?: AdaptivePoller;
  private draining = false;

  constructor(private readonly outbox: AlertsOutboxStore) {}

  onModuleInit() {
    this.client = createInternalTcpClient({
      hostEnvKeys: ['OPERATIONS_LEDGER_SERVICE_HOST', 'OPERATIONS_LEDGER_HOST'],
      portEnvKeys: ['OPERATIONS_LEDGER_SERVICE_PORT', 'OPERATIONS_LEDGER_PORT'],
      defaultHost: 'operations-ledger-service', defaultPort: 7001,
      tlsEnabledEnvKeys: ['OPERATIONS_LEDGER_SERVICE_TLS_ENABLED', 'OPERATIONS_LEDGER_TLS_ENABLED'],
    });
    this.poller = startAdaptivePoller(
      { activeIntervalMs: 5000, maxIdleIntervalMs: 15000 },
      async () => {
        try { return (await this.dispatchDue()).claimedCount > 0; }
        catch { this.logger.warn('Alert triage projection drain failed'); return false; }
      },
    );
  }

  async onModuleDestroy() {
    this.poller?.stop();
    await this.client?.close();
    this.client = undefined;
  }

  async dispatchDue(now = new Date()) {
    if (this.draining) return { claimedCount: 0, publishedCount: 0, failedCount: 0 };
    this.draining = true;
    let publishedCount = 0, failedCount = 0;
    try {
      await this.outbox.recoverStaleClaimsByEventType(ALERT_TRIAGE_EVENT, now, 60000);
      // Five 5s RPCs fit inside the store's fixed 60s claim lease, including acknowledgements.
      const rows = await this.outbox.claimDueByEventType(ALERT_TRIAGE_EVENT, 5, now);
      for (const row of rows) {
        try {
          const event = AlertTriageEventSchema.parse(row.payload);
          if (event.tenantId !== row.tenantId || event.incidentId !== row.aggregateId) {
            throw new Error('alert_triage_projection_scope_mismatch');
          }
          if (!this.client) throw new Error('alert_triage_projection_client_unavailable');
          const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
          const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
          if (!internalToken) throw new Error('alert_triage_projection_token_required');
          const response: unknown = await firstValueFrom(this.client.send(
            { cmd: 'operations.ledger.alert-triage.project.v1' },
            { tenantId: event.tenantId, internalToken, body: event },
          ).pipe(timeout(5000)));
          const ack = response as Record<string, unknown> | null;
          if (!ack || ack.accepted !== true || ack.tenantId !== event.tenantId ||
              ack.incidentId !== event.incidentId || ack.transitionId !== event.transitionId ||
              ack.triageVersion !== event.triageVersion ||
              (ack.ignored !== undefined && ack.ignored !== 'tenant_purged')) {
            throw new Error('alert_triage_projection_receipt_invalid');
          }
          const result = await this.outbox.markPublished(row, new Date());
          if (Number(result.modifiedCount ?? 0) !== 1) throw new Error('alert_triage_projection_ack_not_persisted');
          publishedCount += 1;
        } catch (error) {
          failedCount += 1;
          // Fixed reason avoids persisting transport responses, credentials or operator notes.
          const reason = error instanceof Error && [
            'alert_triage_projection_scope_mismatch', 'alert_triage_projection_client_unavailable',
            'alert_triage_projection_token_required', 'alert_triage_projection_receipt_invalid',
            'alert_triage_projection_ack_not_persisted',
          ].includes(error.message) ? error.message : 'alert_triage_projection_failed';
          this.logger.warn(`Alert triage projection failed (${reason})`);
          await this.outbox.markFailed(row, new Error('alert_triage_projection_failed'), new Date());
        }
      }
      return { claimedCount: rows.length, publishedCount, failedCount };
    } finally { this.draining = false; }
  }
}
