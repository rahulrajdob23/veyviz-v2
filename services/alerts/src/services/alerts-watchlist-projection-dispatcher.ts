import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AlertsOutboxStore } from '../workflow/alerts-outbox.store';
import {
  ALERT_WATCHLIST_MATCH_REQUESTED_V1,
  AlertWatchlistMatchRequestedV1Schema,
} from '../workflow/watchlist-match-projection.event';
import { WatchlistEventsService } from './watchlist-events.service';

@Injectable()
export class AlertsWatchlistProjectionDispatcher
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    AlertsWatchlistProjectionDispatcher.name,
  );
  private timer?: ReturnType<typeof setInterval>;
  private draining = false;
  constructor(
    private readonly outbox: AlertsOutboxStore,
    private readonly watchlist: WatchlistEventsService,
  ) {}

  onModuleInit() {
    if (
      process.env.ALERTS_WATCHLIST_PROJECTION_ENABLED?.trim().toLowerCase() ===
      'false'
    )
      return;
    this.timer = setInterval(() => this.requestDrain(), this.intervalMs());
    this.timer.unref?.();
    this.requestDrain();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async dispatchDue(now = new Date()) {
    if (this.draining)
      return { claimedCount: 0, publishedCount: 0, failedCount: 0 };
    this.draining = true;
    let claimedCount = 0,
      publishedCount = 0,
      failedCount = 0;
    try {
      await this.outbox.recoverStaleClaimsByEventType(
        ALERT_WATCHLIST_MATCH_REQUESTED_V1,
        now,
        this.claimLeaseMs(),
      );
      const rows = await this.outbox.claimDueByEventType(
        ALERT_WATCHLIST_MATCH_REQUESTED_V1,
        this.batchSize(),
        now,
      );
      claimedCount = rows.length;
      for (const row of rows) {
        try {
          const event = AlertWatchlistMatchRequestedV1Schema.parse(row.payload);
          await this.watchlist.ingestAlertMatch(row.tenantId, event);
          const result = await this.outbox.markPublished(row, now);
          if (Number(result.modifiedCount ?? 0) !== 1)
            throw new Error('watchlist_projection_ack_not_persisted');
          publishedCount += 1;
        } catch (error) {
          failedCount += 1;
          const reason =
            error instanceof Error &&
            error.message === 'watchlist_projection_target_unavailable'
              ? 'watchlist_projection_target_unavailable'
              : 'watchlist_projection_failed';
          await this.outbox.markFailed(row, new Error(reason), now);
        }
      }
      return { claimedCount, publishedCount, failedCount };
    } finally {
      this.draining = false;
    }
  }

  private requestDrain() {
    void this.dispatchDue().catch(() =>
      this.logger.warn('Watchlist projection drain failed'),
    );
  }
  private intervalMs() {
    return bounded(
      process.env.ALERTS_WATCHLIST_PROJECTION_INTERVAL_MS,
      5000,
      1000,
      300000,
    );
  }
  private batchSize() {
    return bounded(
      process.env.ALERTS_WATCHLIST_PROJECTION_BATCH_SIZE,
      25,
      1,
      100,
    );
  }
  private claimLeaseMs() {
    return bounded(
      process.env.ALERTS_WATCHLIST_PROJECTION_CLAIM_LEASE_MS,
      60000,
      5000,
      300000,
    );
  }
}

function bounded(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  const value = Number(raw ?? fallback);
  return Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.trunc(value)))
    : fallback;
}
