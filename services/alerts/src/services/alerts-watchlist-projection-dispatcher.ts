import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {
  Injectable,
  Optional,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import { errorMessage } from '../observability/alerts-log-safety';
import {
  AlertsOutboxStore,
  type ClaimedAlertCreatedWorkflowEvent,
} from '../workflow/alerts-outbox.store';
import {
  ALERT_WATCHLIST_MATCH_REQUESTED_V1,
  ALERT_WATCHLIST_MATCH_REQUESTED_V2,
  ALERT_WATCHLIST_RECEIPT_PENDING,
  ALERT_WATCHLIST_PUBLICATION_PENDING,
  AlertWatchlistMatchRequestedV1Schema,
  AlertWatchlistMatchRequestedV2Schema,
  resolveAlertWatchlistMatchDecision,
} from '../workflow/watchlist-match-projection.event';
import { WatchlistEventsService } from './watchlist-events.service';

@Injectable()
export class AlertsWatchlistProjectionDispatcher
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    AlertsWatchlistProjectionDispatcher.name,
  );
  private poller?: AdaptivePoller;
  private draining = false;
  constructor(
    private readonly outbox: AlertsOutboxStore,
    private readonly watchlist: WatchlistEventsService,
    @Optional() private readonly runtime?: NotificationRuntime,
  ) {}

  onModuleInit() {
    if (
      process.env.ALERTS_WATCHLIST_PROJECTION_ENABLED?.trim().toLowerCase() ===
      'false'
    )
      return;
    this.poller = startAdaptivePoller(
      {
        activeIntervalMs: this.intervalMs(),
        maxIdleIntervalMs: Math.max(this.intervalMs(), 15_000),
      },
      () => this.drainOnce(),
    );
    this.requestDrain();
  }
  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
  }

  /** Resolves true when the pass claimed rows, which holds the active cadence. */
  private async drainOnce(): Promise<boolean> {
    try {
      const { claimedCount } = await this.dispatchDue();
      return claimedCount > 0;
    } catch (error) {
      // With the reason discarded, a projection that has been stalled for hours
      // logged the same eight words every few seconds and never said whether the
      // outbox, Mongo or the watchlist service was the thing that was down.
      this.logger.warn(
        `Watchlist projection drain failed: ${errorMessage(error)}`,
      );
      return false;
    }
  }

  async dispatchDue(now = new Date()) {
    if (this.draining)
      return { claimedCount: 0, publishedCount: 0, failedCount: 0 };
    this.draining = true;
    let claimedCount = 0,
      publishedCount = 0,
      failedCount = 0;
    try {
      await this.outbox.recoverStaleClaimsByEventType(ALERT_WATCHLIST_PUBLICATION_PENDING,now,this.claimLeaseMs());
      const publications=await this.outbox.claimDueByEventType(ALERT_WATCHLIST_PUBLICATION_PENDING,this.batchSize(),now);
      for(const row of publications){
        claimedCount+=1;
        try{const classification=await this.outbox.watchlistPublicationClassification(row),receipt=await this.watchlist.readMatchedReceipt(row.tenantId,classification);
          if(!this.runtime)throw new Error('watchlist_publication_unavailable');const result=await this.runtime.publishWatchlistClassification(row,receipt);if(result?.status!=='captured')throw new Error('watchlist_publication_unavailable');publishedCount+=1;
        }catch{failedCount+=1;await this.outbox.deferClaim(row,now);}
      }
      // Receipt readback is a separate durable obligation; it does not re-open old ACKs.
      await this.outbox.recoverStaleClaimsByEventType(ALERT_WATCHLIST_RECEIPT_PENDING,now,this.claimLeaseMs());
      const receipts=await this.outbox.claimDueByEventType(ALERT_WATCHLIST_RECEIPT_PENDING,this.batchSize(),now);
      for(const row of receipts){
        claimedCount+=1;
        try{
          const classification=AlertWatchlistMatchRequestedV2Schema.parse(row.payload.classification);
          const receipt=await this.watchlist.readMatchedReceipt(row.tenantId,classification);
          const result=await this.outbox.recordWatchlistReceipt(row,receipt,now);
          if(Number(result?.modifiedCount??0)!==1)throw new Error('watchlist_receipt_unavailable');
          publishedCount+=1;
        }catch{failedCount+=1;await this.outbox.deferClaim(row,now);}
      }
      const rows: ClaimedAlertCreatedWorkflowEvent[] = [];
      for (const eventType of [
        ALERT_WATCHLIST_MATCH_REQUESTED_V2,
        ALERT_WATCHLIST_MATCH_REQUESTED_V1,
      ] as const) {
        await this.outbox.recoverStaleClaimsByEventType(
          eventType,
          now,
          this.claimLeaseMs(),
        );
        rows.push(
          ...(await this.outbox.claimDueByEventType(
            eventType,
            this.batchSize(),
            now,
          )),
        );
      }
      claimedCount += rows.length;
      for (const row of rows) {
        try {
          const event =
            row.eventType === ALERT_WATCHLIST_MATCH_REQUESTED_V2
              ? AlertWatchlistMatchRequestedV2Schema.parse(row.payload)
              : (() => {
                  const legacy = AlertWatchlistMatchRequestedV1Schema.parse(
                    row.payload,
                  );
                  return resolveAlertWatchlistMatchDecision({
                    ...legacy,
                    matchScore: legacy.similarity,
                    eventThresholdSource: 'unknown',
                  });
                })();
          await this.watchlist.ingestAlertMatch(row.tenantId, event);
          const result = row.eventType===ALERT_WATCHLIST_MATCH_REQUESTED_V2&&event.decision==='matched'
            ?await this.outbox.publishWatchlistMatchWithReceipt(row,now):await this.outbox.markPublished(row, now);
          if (Number(result?.modifiedCount ?? 0) !== 1)
            throw new Error('watchlist_projection_ack_not_persisted');
          publishedCount += 1;
        } catch (error) {
          failedCount += 1;
          const reason =
            error instanceof Error &&
            error.message === 'watchlist_projection_target_unavailable'
              ? 'watchlist_projection_target_unavailable'
              : 'watchlist_projection_failed';
          // The coded reason is what the outbox row stores and it is deliberately
          // a fixed vocabulary — but it was the only thing kept, so a projection
          // failing on every row for hours recorded the same two words each time
          // and the actual cause was discarded every time. `drainOnce` above was
          // already corrected for exactly this; the per-row path was not.
          this.logger.warn(
            `Watchlist projection failed for alert ${row.aggregateId} in tenant ${row.tenantId} (${reason}): ${errorMessage(error)}`,
          );
          await this.outbox.markFailed(row, new Error(reason), now);
        }
      }
      return { claimedCount, publishedCount, failedCount };
    } finally {
      this.draining = false;
    }
  }

  private requestDrain() {
    void this.dispatchDue().catch((error) =>
      this.logger.warn(
        `Watchlist projection drain failed: ${errorMessage(error)}`,
      ),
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
