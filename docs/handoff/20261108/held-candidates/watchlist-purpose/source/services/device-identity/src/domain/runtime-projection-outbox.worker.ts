import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';
import { deviceIdentityRuntimeProjectionAckSchema } from '@veyviz/contracts';
import {
  DeviceIdentityStore,
  type RuntimeProjectionEvent,
} from '../persistence/device-identity.store';
import { IamDeviceRuntimeClient } from './iam-device-runtime.client';
import { SignalingPublisherControlClient } from './signaling-publisher-control.client';
import { MeasurementWorkWriterClient } from './measurement-work-writer.client';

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
  private shuttingDown = false;
  private drainCompletion?: Promise<number>;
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
    private readonly measurementWriter?: MeasurementWorkWriterClient,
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

  async onModuleDestroy() {
    this.shuttingDown = true;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    await this.drainCompletion;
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
    if (this.draining || this.shuttingDown) return 0;
    this.draining = true;
    this.drainCompletion = (async () => {
      const events = await this.store.claimRuntimeProjectionEvents(Math.min(this.batchSize,20), this.leaseMs);
      const workBudgetPerEvent=Math.max(1,Math.floor(100/Math.max(1,events.length)));
      let processed=0;
      for(const event of events){if(this.shuttingDown)break;await this.processEvent(event,workBudgetPerEvent);processed++;}
      return processed;
    })();
    try{return await this.drainCompletion;}finally{this.draining=false;this.drainCompletion=undefined;}
  }

  private requestDrain() {
    void this.drainOnce().catch(() => {
      this.logger.error('Device Identity runtime projection drain failed');
    });
  }

  private async processEvent(event: RuntimeProjectionEvent,workBudget=100) {
    try {
      // A blocked measurement projection must not starve existing certificate or ACL invalidations.
      // Retain the coalesced event until every owner has acknowledged its work.
      let measurementFailed=false, measurementFailure:unknown;
      try {
      // Tenant controls and bundles share one total budget; coalesced ACL event actions are not authority.
      let remaining=workBudget;
      while(remaining>0){
        const controls=await this.store.listPendingMeasurementPlanControl(event.tenantId);
        if(!controls.length)break;
        if(this.shuttingDown)throw new Error('Measurement projection shutdown');
        if(!this.measurementWriter)throw new Error('Measurement writer projection client unavailable');
        const alerts=await this.measurementWriter.installAlertsPlanControl(controls[0]);
        const analytics=await this.measurementWriter.installPlanControl(controls[0]);
        await this.store.acknowledgeMeasurementPlanControl({analytics,alerts});
        remaining--;
      }
      if((await this.store.listPendingMeasurementPlanControl(event.tenantId)).length)
        throw new Error('Commercial measurement projections remain pending');
      const pending=remaining>0?await this.store.listPendingMeasurementWork(event.tenantId,remaining):[];
      for(const install of pending){
        if(this.shuttingDown)throw new Error('Measurement projection shutdown');
        if(!this.measurementWriter)throw new Error('Measurement writer projection client unavailable');
        await this.store.assertMeasurementWorkInstallAdmissible(install);
        const alerts=await this.measurementWriter.installAlertsWork(install);
        const analytics=await this.measurementWriter.install(install);
        await this.store.acknowledgeMeasurementWork({analytics,alerts});
      }
      if((await this.store.listPendingMeasurementWork(event.tenantId,1)).length)throw new Error('Measurement projections remain pending');
      remaining-=pending.length;
      const purposes=remaining>0?await this.store.listPendingClassificationPurposes(event.tenantId,remaining):[];
      for(const install of purposes){
        if(this.shuttingDown)throw new Error('Classification projection shutdown');
        if(!this.measurementWriter)throw new Error('Classification writer unavailable');
        const alerts=await this.measurementWriter.installClassificationPurpose(install,'alerts');
        const analytics=await this.measurementWriter.installClassificationPurpose(install,'analytics');
        await this.store.acknowledgeClassificationPurpose({alerts,analytics});
      }
      if((await this.store.listPendingClassificationPurposes(event.tenantId,1)).length)throw new Error('Classification projections remain pending');

      } catch(error) { measurementFailed=true; measurementFailure=error; }
      if(this.shuttingDown)throw new Error('Measurement projection shutdown');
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
      if(measurementFailed)throw measurementFailure;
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
