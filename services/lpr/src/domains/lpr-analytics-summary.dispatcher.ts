import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { LPR_ANALYTICS_SUMMARY_FACT_TYPE } from '../contracts/lpr-analytics-summary-facts';
import { LprOutboxService, type ClaimedLprOutboxEvent } from './lpr-outbox.service';

export const LPR_ANALYTICS_SUMMARY_INGEST_COMMAND = 'analytics.lpr_summary_facts.ingest';

@Injectable()
export class LprAnalyticsSummaryDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LprAnalyticsSummaryDispatcher.name);
  private readonly analyticsClient: Pick<ClientProxy, 'send'>;
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly outbox: LprOutboxService,
    @Optional() analyticsClient?: Pick<ClientProxy, 'send'>,
  ) {
    this.analyticsClient =
      analyticsClient ??
      createInternalTcpClient({
        hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
        portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
        defaultHost: 'analytics-service',
        tlsEnabledEnvKeys: ['ANALYTICS_SERVICE_TLS_ENABLED'],
      });
  }

  onModuleInit() {
    const intervalMs = this.positiveNumber(process.env.LPR_ANALYTICS_DISPATCH_INTERVAL_MS, 5_000);
    this.timer = setInterval(() => void this.dispatchDue(), intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async dispatchDue(limit = 25) {
    if (this.running) return { claimed: 0, published: 0, failed: 0, skipped: true };
    this.running = true;
    let claimed = 0;
    let published = 0;
    let failed = 0;
    try {
      for (let index = 0; index < Math.max(1, Math.min(limit, 100)); index += 1) {
        const event = await this.outbox.claimPendingAnalyticsSummaryFact();
        if (!event) break;
        claimed += 1;
        try {
          await this.publish(event);
          await this.outbox.markPublished(event);
          published += 1;
        } catch (error) {
          await this.outbox.markDeliveryFailed(event, error);
          failed += 1;
          this.logger.warn(
            JSON.stringify({
              event: 'lpr_analytics_summary_delivery_failed',
              tenantHash: this.outbox.tenantHash(event.tenantId),
              eventId: event.eventId,
              reason: error instanceof Error ? error.name : 'unknown_error',
            }),
          );
        }
      }
      return { claimed, published, failed, skipped: false };
    } finally {
      this.running = false;
    }
  }

  private async publish(event: ClaimedLprOutboxEvent) {
    if (event.eventType !== LPR_ANALYTICS_SUMMARY_FACT_TYPE) {
      throw new Error('unsupported LPR analytics summary event');
    }
    await firstValueFrom(
      this.analyticsClient
        .send(
          { cmd: LPR_ANALYTICS_SUMMARY_INGEST_COMMAND },
          {
            tenantId: event.tenantId,
            internalToken: this.internalToken(),
            fact: event.payload,
          },
        )
        .pipe(timeout(this.positiveNumber(process.env.LPR_ANALYTICS_DISPATCH_TIMEOUT_MS, 5_000))),
    );
  }

  private internalToken() {
    const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const token = file
      ? readFileSync(file, 'utf8').trim()
      : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) throw new Error('internal service token is required');
    return token;
  }

  private positiveNumber(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
