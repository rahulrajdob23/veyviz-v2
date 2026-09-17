import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import type { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import {
  assertSafeLiveReaderSecurityEvent,
  type LiveReaderSecurityEvent,
} from './live-reader-security-event';
import { LiveReaderSecurityOutboxEntity } from '../models/live-reader-security-outbox.model';
import { LiveReaderSecurityOutboxService } from './live-reader-security-outbox.service';

export const LIVE_READER_SECURITY_EVENT_TRANSPORT = Symbol('LIVE_READER_SECURITY_EVENT_TRANSPORT');

export interface LiveReaderSecurityEventTransport {
  appendDurableRedisStream(event: LiveReaderSecurityEvent): Promise<void>;
  drainSignalingReaders(event: LiveReaderSecurityEvent): Promise<void>;
}

export type LiveReaderSecurityDispatchResult =
  | { status: 'idle' }
  | { status: 'acked'; eventId: string }
  | { status: 'retry'; eventId: string; errorCode: string };

@Injectable()
export class LiveReaderSecurityOutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly workerId = `iam-${randomUUID()}`;
  private readonly leaseMs = 15_000;
  private poller?: AdaptivePoller;
  private dispatching = false;

  constructor(
    @InjectModel(LiveReaderSecurityOutboxEntity.name)
    private readonly outboxModel: Model<LiveReaderSecurityOutboxEntity>,
    @Optional()
    @Inject(LIVE_READER_SECURITY_EVENT_TRANSPORT)
    private readonly transport?: LiveReaderSecurityEventTransport,
    @Optional()
    private readonly securityOutbox?: LiveReaderSecurityOutboxService,
  ) {}

  async onModuleInit() {
    // C8. Nest runs provider init hooks concurrently, not in registration order
    // (@nestjs/core@10.4.20 hooks/on-module-init.hook.js:22 and :43), so claim recovery would
    // otherwise write to a Mongo the transaction-path guard is in the middle of refusing.
    // Await the guard's single memoized run first; refusal propagates and no poller starts.
    await this.securityOutbox?.verifyTransactionPathOnce();
    await this.recoverExpiredClaims();
    this.poller = startAdaptivePoller({ activeIntervalMs: 250, maxIdleIntervalMs: 1_000 }, () =>
      this.pump(),
    );
  }

  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
  }

  /** Resolves true when the outbox held rows this pass, which keeps the poller at 250 ms. */
  private async pump(): Promise<boolean> {
    if (this.dispatching) return false;
    this.dispatching = true;
    let didWork = false;
    try {
      for (let index = 0; index < 25; index += 1) {
        const result = await this.dispatchOne();
        if (result.status !== 'idle') didWork = true;
        if (result.status === 'idle' || result.status === 'retry') break;
      }
    } catch {
      // Durable rows remain pending/leased and are recovered on the next cycle.
    } finally {
      this.dispatching = false;
    }
    return didWork;
  }
  async dispatchOne(now = new Date()): Promise<LiveReaderSecurityDispatchResult> {
    if (!this.transport) return { status: 'idle' };
    const claimed = (await this.outboxModel
      .findOneAndUpdate(
        {
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            { status: 'claimed', claimExpiresAt: { $lte: now } },
          ],
        },
        {
          $set: {
            status: 'claimed',
            claimOwner: this.workerId,
            claimExpiresAt: new Date(now.getTime() + this.leaseMs),
          },
          $inc: { attempts: 1 },
        },
        {
          new: true,
          sort: { occurredAt: 1, authzVersion: 1, eventId: 1 },
        },
      )
      .lean()
      .exec()) as LiveReaderSecurityOutboxEntity | null;
    if (!claimed) return { status: 'idle' };

    const event = this.toEvent(claimed);
    try {
      assertSafeLiveReaderSecurityEvent(event);
      await this.transport.appendDurableRedisStream(event);
      await this.markStreamPublished(claimed.eventId, now);
      await this.transport.drainSignalingReaders(event);
      await this.markSignalingDrainedAndAcked(claimed.eventId, now);
      return { status: 'acked', eventId: claimed.eventId };
    } catch (error) {
      const errorCode = safeErrorCode(error);
      await this.releaseForRetry(claimed.eventId, claimed.attempts, now, errorCode);
      return { status: 'retry', eventId: claimed.eventId, errorCode };
    }
  }

  async recoverExpiredClaims(now = new Date()): Promise<number> {
    const result = await this.outboxModel
      .updateMany(
        { status: 'claimed', claimExpiresAt: { $lte: now } },
        {
          $set: { status: 'pending', nextAttemptAt: now },
          $unset: { claimOwner: 1, claimExpiresAt: 1 },
        },
      )
      .exec();
    return result.modifiedCount ?? 0;
  }

  private async markStreamPublished(eventId: string, now: Date) {
    const result = await this.outboxModel
      .updateOne(
        { eventId, status: 'claimed', claimOwner: this.workerId },
        { $set: { streamPublishedAt: now } },
      )
      .exec();
    if ((result.modifiedCount ?? 0) !== 1) throw new Error('claim_lost_after_stream_publish');
  }

  private async markSignalingDrainedAndAcked(eventId: string, now: Date) {
    const result = await this.outboxModel
      .updateOne(
        { eventId, status: 'claimed', claimOwner: this.workerId },
        {
          $set: {
            status: 'acked',
            signalingDrainedAt: now,
            acknowledgedAt: now,
          },
          $unset: { claimOwner: 1, claimExpiresAt: 1, lastErrorCode: 1 },
        },
      )
      .exec();
    if ((result.modifiedCount ?? 0) !== 1) throw new Error('claim_lost_before_ack');
  }

  private async releaseForRetry(eventId: string, attempts: number, now: Date, errorCode: string) {
    const boundedAttempts = Math.max(1, Math.min(16, attempts));
    const delayMs = Math.min(60_000, 250 * 2 ** (boundedAttempts - 1));
    await this.outboxModel
      .updateOne(
        { eventId, status: 'claimed', claimOwner: this.workerId },
        {
          $set: {
            status: 'pending',
            nextAttemptAt: new Date(now.getTime() + delayMs),
            lastErrorCode: errorCode,
          },
          $unset: { claimOwner: 1, claimExpiresAt: 1 },
        },
      )
      .exec();
  }

  private toEvent(row: LiveReaderSecurityOutboxEntity): LiveReaderSecurityEvent {
    return {
      version: row.version,
      eventId: row.eventId,
      type: row.type,
      tenantId: row.tenantId,
      occurredAt: new Date(row.occurredAt).toISOString(),
      authzVersion: row.authzVersion,
      reason: row.reason,
      ...(row.principalType ? { principalType: row.principalType } : {}),
      ...(row.principalIdHash ? { principalIdHash: row.principalIdHash } : {}),
      ...(row.sidHash ? { sidHash: row.sidHash } : {}),
      ...(row.jtiHash ? { jtiHash: row.jtiHash } : {}),
      ...(row.authorizationChange ? { authorizationChange: row.authorizationChange } : {}),
      ...(row.cameraIds ? { cameraIds: [...row.cameraIds] } : {}),
    };
  }
}

function safeErrorCode(error: unknown): string {
  const candidate = error instanceof Error ? error.message : 'dispatch_failed';
  const normalized = candidate
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  return normalized || 'dispatch_failed';
}
