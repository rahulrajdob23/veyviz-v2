import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MobilePushFanoutService } from './mobile-push-fanout.service';

@Injectable()
export class MobilePushDeliveryWorkerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(MobilePushDeliveryWorkerService.name);
  private readonly workerId: string;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly fanout: MobilePushFanoutService) {
    this.workerId =
      process.env.MOBILE_PUSH_DELIVERY_WORKER_ID?.trim() ||
      `mobile-push-worker-${randomUUID()}`;
  }

  onModuleInit() {
    if (!isEnabled(process.env.MOBILE_PUSH_DELIVERY_WORKER_ENABLED)) {
      return;
    }
    const intervalMs = clampInteger(
      process.env.MOBILE_PUSH_DELIVERY_WORKER_INTERVAL_MS,
      5000,
      1000,
      60000,
    );
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async runOnceForTests() {
    return this.tick();
  }

  private async tick() {
    if (this.running) {
      return {
        data: null,
        meta: { action: 'mobile_push_delivery_worker_busy' },
      };
    }
    this.running = true;
    try {
      return await this.fanout.processNextDelivery(this.workerId, {
        userAgent: 'veyviz-mobile-push-delivery-worker',
      });
    } catch (error) {
      this.logger.warn(
        `Mobile push delivery worker tick failed: ${safeErrorMessage(error)}`,
      );
      return {
        data: null,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: 'Mobile push delivery worker failed.',
          retryable: true,
        },
        meta: { action: 'mobile_push_delivery_worker_failed' },
      };
    } finally {
      this.running = false;
    }
  }
}

function isEnabled(value: string | undefined) {
  return value?.trim().toLowerCase() === 'true';
}

function clampInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  const parsed = value ? Number(value) : fallback;
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

function safeErrorMessage(error: unknown) {
  const message =
    error instanceof Error ? error.message : 'unknown mobile push worker error';
  return message.replace(
    /(?:bearer\s+|token=|push[-_ ]?token[:=]?|authorization[:=]?)\S+/gi,
    '[redacted]',
  );
}
