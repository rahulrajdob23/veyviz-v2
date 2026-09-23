import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';
import { deviceIdentityRuntimeProjectionAckSchema } from '@veyviz/contracts';
import {
  DeviceIdentityStore,
  type RuntimeProjectionEvent,
} from '../persistence/device-identity.store';
import { IamDeviceRuntimeClient } from './iam-device-runtime.client';
import { SignalingPublisherControlClient } from './signaling-publisher-control.client';

@Injectable()
export class RuntimeProjectionOutboxWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly liveControl = new SignalingPublisherControlClient();
  private readonly logger = new Logger(RuntimeProjectionOutboxWorker.name);
  private readonly pollMs = readPositiveInt(
    process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_POLL_MS,
    1_000,
  );
  private readonly batchSize = readPositiveInt(
    process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_BATCH_SIZE,
    20,
  );
  private readonly leaseMs = readPositiveInt(
    process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_LEASE_MS,
    30_000,
  );
  private readonly initialBackoffMs = readPositiveInt(
    process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_INITIAL_BACKOFF_MS,
    1_000,
  );
  private readonly maxBackoffMs = readPositiveInt(
    process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_MAX_BACKOFF_MS,
    300_000,
  );
  private interval: NodeJS.Timeout | null = null;
  private draining = false;
  private reconciling = false;
  private nextAiReconcileAt = 0;
  private aiTenantCursor: string | null = null;
  private readonly aiReconcileEnabled = ['1', 'true'].includes(
    process.env.FORENSICS_AI_INBOX_ENABLED?.trim().toLowerCase() ?? '',
  );
  private readonly aiReconcileMs = Math.max(
    5000,
    Math.min(60000, readPositiveInt(process.env.DEVICE_IDENTITY_AI_ACL_RECONCILE_MS, 30000)),
  );

  constructor(
    private readonly store: DeviceIdentityStore,
    private readonly topology: TopologyIdentityDependenciesClient,
    private readonly iam: IamDeviceRuntimeClient,
  ) {}

  async onApplicationBootstrap() {
    await this.store.enqueueRuntimeProjectionForAllTenants();
    this.nextAiReconcileAt = Date.now() + this.aiReconcileMs;
    this.interval = setInterval(() => {
      void this.reconcileAiExpiryIfDue().catch(() => {
        this.logger.error('AI assignment expiry reconciliation is temporarily unavailable');
      });
      this.requestDrain();
    }, this.pollMs);
    this.interval.unref?.();
    this.requestDrain();
  }

  onModuleDestroy() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  /** Periodic expiry invalidation reuses the existing outbox; it grants no authority. */
  async reconcileAiExpiryIfDue(now = Date.now()) {
    if (!this.aiReconcileEnabled || this.reconciling || now < this.nextAiReconcileAt) return false;
    this.reconciling = true;
    try {
      const page = await this.store.enqueueAiAssignmentRuntimeProjectionPage(
        this.aiTenantCursor,
        200,
      );
      this.aiTenantCursor = page.hasMore ? page.lastTenantId : null;
      // Continue at most one bounded page per poll. A completed scan waits the configured interval.
      this.nextAiReconcileAt = now + (page.hasMore ? this.pollMs : this.aiReconcileMs);
      this.requestDrain();
      return true;
    } catch (error) {
      this.nextAiReconcileAt = now + Math.min(this.aiReconcileMs, this.initialBackoffMs);
      throw error;
    } finally {
      this.reconciling = false;
    }
  }

  async drainOnce(): Promise<number> {
    if (this.draining) return 0;
    this.draining = true;
    try {
      let processed = 0;
      while (true) {
        const events = await this.store.claimRuntimeProjectionEvents(this.batchSize, this.leaseMs);
        if (!events.length) break;
        processed += events.length;
        for (const event of events) {
          await this.processEvent(event);
        }
      }
      return processed;
    } finally {
      this.draining = false;
    }
  }

  private requestDrain() {
    void this.drainOnce().catch(() => {
      this.logger.error('Device Identity runtime projection drain failed');
    });
  }

  private async processEvent(event: RuntimeProjectionEvent) {
    try {
      const sessions = await this.liveControl.listAiSessions(event.tenantId);
      const clients = [...new Set(sessions.map(row => row.clientId))];
      const invalidations = clients.length ? await this.store.aiCertificateInvalidations(event.tenantId, clients) : [];
      // The existing outbox retries failed delivery, including after owner close removed the active index.
      await this.liveControl.reconcileAiCertificates(event.tenantId, event.eventId, invalidations);
      await this.reconcileDeviceRuntimeAccess(event.tenantId, event.eventId);
      const result = await this.topology.requestRuntimeConfigAclProjection(
        event.tenantId,
        event.eventId,
      );
      this.assertAcknowledgement(result, event);
      await this.store.markRuntimeProjectionDelivered(event);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'runtime projection failed';
      await this.store.markRuntimeProjectionFailed(event, this.retryDelay(event.attempts), reason);
    }
  }

  private async reconcileDeviceRuntimeAccess(tenantId: string, eventId: string) {
    const pageSize = 200;
    let offset = 0;
    while (true) {
      const devices = await this.store.listDevices(tenantId, pageSize, offset);
      for (const device of devices) {
        const deviceId = String(device.deviceId ?? '').trim();
        if (!deviceId) throw new Error('device runtime reconciliation found a missing deviceId');
        await this.iam.reconcile(
          tenantId,
          deviceId,
          String(device.status ?? 'active').toLowerCase() === 'active',
          eventId,
        );
      }
      if (devices.length < pageSize) return;
      offset += pageSize;
    }
  }

  private assertAcknowledgement(result: unknown, event: RuntimeProjectionEvent) {
    const parsed = deviceIdentityRuntimeProjectionAckSchema.safeParse(result);
    if (!parsed.success) {
      throw new Error('runtime projection acknowledgement invalid');
    }
    const data = parsed.data.data;
    if (data.tenantId !== event.tenantId || data.eventId !== event.eventId) {
      throw new Error('runtime projection acknowledgement mismatch');
    }
  }

  private retryDelay(attempts: number) {
    const exponent = Math.max(0, Math.min(20, attempts - 1));
    return Math.min(this.maxBackoffMs, this.initialBackoffMs * 2 ** exponent);
  }
}

function readPositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
