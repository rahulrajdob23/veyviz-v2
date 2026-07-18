import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  MobileNotificationSourceEventSchema,
  type MobileNotificationSourceEvent,
} from '@veyviz/contracts';
import {
  AlertsOutboxStore,
  type ClaimedAlertCreatedWorkflowEvent,
} from '../workflow/alerts-outbox.store';
import { MobileExperienceProjectionClient } from './mobile-experience-projection.client';

const ALERT_CREATED_EVENT = 'alerts.alert.created';

@Injectable()
export class AlertsNotificationProjectionDispatcher
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    AlertsNotificationProjectionDispatcher.name,
  );
  private timer?: ReturnType<typeof setInterval>;
  private draining = false;

  constructor(
    private readonly outbox: AlertsOutboxStore,
    private readonly mobileExperience: MobileExperienceProjectionClient,
  ) {}

  onModuleInit() {
    if (!this.enabled()) return;
    this.timer = setInterval(() => this.requestDrain(), this.intervalMs());
    this.timer.unref?.();
    this.requestDrain();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async dispatchDue(now = new Date()) {
    if (this.draining) return emptyResult();
    this.draining = true;
    const acknowledged = new Set<string>();
    let claimedCount = 0;
    let publishedCount = 0;
    let failedCount = 0;
    try {
      await this.outbox.recoverStaleAlertCreatedClaims(
        now,
        this.claimLeaseMs(),
      );
      const events = await this.outbox.claimDueAlertCreated(
        this.batchSize(),
        now,
      );
      claimedCount = events.length;
      for (const event of events) {
        try {
          const projection = toProjection(event);
          const acknowledgementKey = event.tenantId + '::' + projection.eventId;
          if (!acknowledged.has(acknowledgementKey)) {
            const acknowledgement =
              await this.mobileExperience.ingestAlertCreated(
                event.tenantId,
                projection,
              );
            if (
              acknowledgement.accepted !== true ||
              acknowledgement.sourceEventId !== projection.eventId
            ) {
              throw new Error(
                'mobile-experience notification ingest acknowledgement is invalid',
              );
            }
            acknowledged.add(acknowledgementKey);
          }

          const published = await this.outbox.markPublished(event, now);
          if (Number(published.modifiedCount ?? 0) !== 1) {
            throw new Error(
              'alert notification projection acknowledgement was not persisted',
            );
          }
          publishedCount += 1;
        } catch (error) {
          failedCount += 1;
          await this.outbox.markFailed(event, safeProjectionError(error), now);
        }
      }
      return { claimedCount, publishedCount, failedCount };
    } finally {
      this.draining = false;
    }
  }

  private requestDrain() {
    void this.dispatchDue().catch(() => {
      this.logger.warn('Alerts notification projection drain failed');
    });
  }

  private enabled() {
    return (
      process.env.ALERTS_MOBILE_NOTIFICATION_PROJECTION_ENABLED?.trim().toLowerCase() ===
      'true'
    );
  }

  private intervalMs() {
    return boundedPositiveInt(
      process.env.ALERTS_MOBILE_NOTIFICATION_PROJECTION_INTERVAL_MS,
      5_000,
      1_000,
      300_000,
    );
  }

  private batchSize() {
    return boundedPositiveInt(
      process.env.ALERTS_MOBILE_NOTIFICATION_PROJECTION_BATCH_SIZE,
      25,
      1,
      100,
    );
  }

  private claimLeaseMs() {
    return boundedPositiveInt(
      process.env.ALERTS_MOBILE_NOTIFICATION_PROJECTION_CLAIM_LEASE_MS,
      60_000,
      5_000,
      300_000,
    );
  }
}

export function toProjection(
  event: ClaimedAlertCreatedWorkflowEvent,
): MobileNotificationSourceEvent {
  if (event.eventType !== ALERT_CREATED_EVENT) {
    throw new Error('alert notification projection event type is invalid');
  }
  const payload = record(event.payload);
  const alertId = requiredString(
    payload.alertId ?? event.aggregateId,
    'alertId',
  );
  const occurredAt = isoDate(payload.occurredAt ?? payload.ts);
  return MobileNotificationSourceEventSchema.parse({
    eventId: alertId,
    eventType: ALERT_CREATED_EVENT,
    sourceDomain: 'alerts',
    resourceType: 'alert',
    resourceId: alertId,
    cameraId: requiredString(payload.cameraId, 'cameraId'),
    siteId: optionalString(payload.siteId),
    floorId: optionalString(payload.floorId),
    zoneId: optionalString(payload.zoneId),
    alertType: optionalString(payload.type),
    category: optionalString(payload.category),
    severity: requiredString(payload.severity, 'severity'),
    occurredAt,
  });
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function requiredString(value: unknown, field: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized)
    throw new Error('alert notification projection ' + field + ' is required');
  return normalized;
}

function optionalString(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || undefined;
}

function isoDate(value: unknown) {
  const date =
    value instanceof Date ? value : new Date(value as string | number);
  if (!Number.isFinite(date.getTime())) {
    throw new Error('alert notification projection occurredAt is invalid');
  }
  return date.toISOString();
}

function safeProjectionError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  return new Error(
    message.startsWith('alert notification projection')
      ? message
      : 'mobile-experience notification ingest failed',
  );
}

function boundedPositiveInt(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum
    ? Math.floor(parsed)
    : fallback;
}

function emptyResult() {
  return { claimedCount: 0, publishedCount: 0, failedCount: 0 };
}
