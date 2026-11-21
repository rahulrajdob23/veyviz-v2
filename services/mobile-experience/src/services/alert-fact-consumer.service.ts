import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { MobileNotificationSourceEventSchema } from '@veyviz/contracts';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import { hasMobileNotificationSubscriberToken, MobileOwnerClients } from '../internal-tcp-client';
import { MobileNotificationInboxService } from './mobile-notification-inbox.service';
import { MobilePushDeliveryService } from './mobile-push-delivery.service';

type ClaimedAlertFact = {
  claimId: string;
  claimToken: string;
  tenantId: string;
  eventType: 'alerts.alert.created.v1' | 'alerts.alert.created';
  aggregateId: string;
  attemptCount: number;
  maxAttempts: number;
  payload: Record<string, unknown>;
};

type ClaimedReportFact = {
  claimId: string;
  claimToken: string;
  tenantId: string;
  eventId: string;
  eventType:
    | 'reports.delivery.accepted.v1'
    | 'reports.delivery.retrying.v1'
    | 'reports.delivery.failed.v1';
  deliveryJobId: string;
  requesterHash?: string;
  occurredAt: string | Date;
};

@Injectable()
export class AlertFactConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertFactConsumerService.name);
  private poller?: AdaptivePoller;
  private draining = false;

  constructor(
    private readonly owners: MobileOwnerClients,
    private readonly inbox: MobileNotificationInboxService,
    private readonly push: MobilePushDeliveryService,
  ) {}

  onModuleInit() {
    if (
      process.env.MOBILE_ALERT_FACT_CONSUMER_ENABLED?.trim().toLowerCase() === 'true' &&
      !hasMobileNotificationSubscriberToken()
    ) {
      throw new Error(
        'MOBILE_NOTIFICATION_SUBSCRIBER_TOKEN is required when notification consumers are enabled',
      );
    }
    if (!this.enabled()) return;
    // Idle backoff costs mobile push latency after a quiet stretch: up to the ceiling, not
    // the active interval. Claims cross an RPC into the alerts DB, so idle polls are not free.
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

  /** Resolves true when the pass claimed at least one fact, which holds the active cadence. */
  private async drainOnce(): Promise<boolean> {
    try {
      const { claimed } = await this.consumeDue();
      return claimed > 0;
    } catch {
      this.logger.warn('Mobile alert fact drain failed');
      return false;
    }
  }

  async consumeDue(now = new Date()) {
    if (this.draining) return { claimed: 0, acknowledged: 0, failed: 0 };
    this.draining = true;
    let acknowledged = 0;
    let failed = 0;
    try {
      const facts = await this.owners.sendSubscriberSystem<ClaimedAlertFact[]>(
        'alerts',
        'alerts.notification-facts.claim',
        { consumer: 'mobile-experience', limit: this.batchSize(), now: now.toISOString() },
      );
      for (const fact of Array.isArray(facts) ? facts : []) {
        try {
          const event = toMobileEvent(fact);
          if (!('cameraId' in event)) throw new Error('alert notification camera is unavailable');
          const receipt = await this.inbox.ingest(fact.tenantId, event, now);
          await this.push.enqueueNotification({
            tenantId: fact.tenantId,
            eventId: event.eventId,
            cameraId: event.cameraId,
            notificationId: receipt.notificationId,
            severity: event.severity,
          });
          await this.owners.sendSubscriberSystem('alerts', 'alerts.notification-facts.ack', {
            consumer: 'mobile-experience',
            tenantId: fact.tenantId,
            claimId: fact.claimId,
            claimToken: fact.claimToken,
          });
          acknowledged += 1;
        } catch {
          failed += 1;
          await this.owners
            .sendSubscriberSystem('alerts', 'alerts.notification-facts.fail', {
              consumer: 'mobile-experience',
              tenantId: fact.tenantId,
              claimId: fact.claimId,
              claimToken: fact.claimToken,
              reason: 'mobile notification projection failed',
              attemptCount: fact.attemptCount,
              maxAttempts: fact.maxAttempts,
            })
            .catch(() =>
              this.logger.warn(
                `alert notification fail-report dropped tenant=${fact.tenantId} claim=${fact.claimId}`,
              ),
            );
        }
      }
      const reports = await this.consumeReportFacts(now);
      return {
        claimed: (Array.isArray(facts) ? facts.length : 0) + reports.claimed,
        acknowledged: acknowledged + reports.acknowledged,
        failed: failed + reports.failed,
      };
    } finally {
      this.draining = false;
    }
  }

  // Reports owns delivery lifecycle facts. Mobile Experience only creates an
  // inbox receipt for the requester; it never reads Reports persistence.
  private async consumeReportFacts(now: Date) {
    let acknowledged = 0;
    let failed = 0;
    const facts = await this.owners.sendSubscriberSystem<ClaimedReportFact[]>(
      'reports',
      'reports.notification-facts.claim',
      { consumer: 'mobile-experience', limit: this.batchSize() },
    );
    for (const fact of Array.isArray(facts) ? facts : []) {
      try {
        if (!fact.requesterHash) throw new Error('report delivery requester is unavailable');
        const event = toReportMobileEvent(fact);
        await this.inbox.ingest(fact.tenantId, event, now);
        const acknowledgment = await this.owners.sendSubscriberSystem<{ acknowledged?: boolean }>(
          'reports',
          'reports.notification-facts.ack',
          {
            consumer: 'mobile-experience',
            tenantId: fact.tenantId,
            claimId: fact.claimId,
            claimToken: fact.claimToken,
          },
        );
        if (acknowledgment?.acknowledged !== true) {
          throw new Error('report delivery lifecycle claim acknowledgment was rejected');
        }
        acknowledged += 1;
      } catch {
        failed += 1;
        await this.owners
          .sendSubscriberSystem('reports', 'reports.notification-facts.fail', {
            consumer: 'mobile-experience',
            tenantId: fact.tenantId,
            claimId: fact.claimId,
            claimToken: fact.claimToken,
            reason: 'mobile report delivery inbox projection failed',
          })
          .catch(() =>
            this.logger.warn(
              `report delivery fail-report dropped tenant=${fact.tenantId} claim=${fact.claimId}`,
            ),
          );
      }
    }
    return { claimed: Array.isArray(facts) ? facts.length : 0, acknowledged, failed };
  }

  private requestDrain() {
    void this.consumeDue().catch(() => this.logger.warn('Mobile alert fact drain failed'));
  }
  private enabled() {
    return (
      process.env.MOBILE_ALERT_FACT_CONSUMER_ENABLED?.trim().toLowerCase() === 'true' &&
      hasMobileNotificationSubscriberToken()
    );
  }
  private intervalMs() {
    return bounded(process.env.MOBILE_ALERT_FACT_CONSUMER_INTERVAL_MS, 5_000, 1_000, 300_000);
  }
  private batchSize() {
    return bounded(process.env.MOBILE_ALERT_FACT_CONSUMER_BATCH_SIZE, 25, 1, 100);
  }
}

export function toMobileEvent(fact: ClaimedAlertFact) {
  const payload = fact.payload ?? {};
  return MobileNotificationSourceEventSchema.parse({
    eventId: required(payload.alertId ?? fact.aggregateId, 'alertId'),
    eventType: 'alerts.alert.created',
    sourceDomain: 'alerts',
    resourceType: 'alert',
    resourceId: required(payload.alertId ?? fact.aggregateId, 'alertId'),
    cameraId: required(payload.cameraId, 'cameraId'),
    siteId: optional(payload.siteId),
    floorId: optional(payload.floorId),
    zoneId: optional(payload.zoneId),
    alertType: optional(payload.type),
    typeLabel: optional(payload.typeLabel),
    testReplay: isTestReplay(payload),
    category: optional(payload.category),
    severity: required(payload.severity, 'severity'),
    occurredAt: new Date(payload.occurredAt as string).toISOString(),
  });
}

export function toReportMobileEvent(fact: ClaimedReportFact) {
  const state = fact.eventType.includes('.accepted.')
    ? 'accepted'
    : fact.eventType.includes('.retrying.')
      ? 'retrying'
      : 'failed';
  return MobileNotificationSourceEventSchema.parse({
    eventId: fact.eventId,
    eventType: 'reports.delivery.' + state,
    sourceDomain: 'reports',
    resourceType: 'report-delivery',
    resourceId: required(fact.deliveryJobId, 'deliveryJobId'),
    requesterHash: required(fact.requesterHash, 'requesterHash'),
    severity: state === 'accepted' ? 'info' : state === 'retrying' ? 'warning' : 'critical',
    occurredAt: new Date(fact.occurredAt).toISOString(),
  });
}
function required(value: unknown, field: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) throw new Error(field + ' is required');
  return normalized;
}
function optional(value: unknown) {
  const valueString = typeof value === 'string' ? value.trim() : '';
  return valueString || undefined;
}
function bounded(value: string | undefined, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? Math.floor(parsed) : fallback;
}
