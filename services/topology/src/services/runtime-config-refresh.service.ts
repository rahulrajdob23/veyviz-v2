import { Inject, Injectable, Optional } from '@nestjs/common';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { RuntimeConfigRefreshOwnerBackend } from './runtime-config-refresh.owner';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { randomUUID } from 'crypto';
import { CameraEntity } from '../models/camera.model';
import { RuntimeConfigDeviceIdentitySource } from './runtime-config-device-identity.source';
import {
  RUNTIME_CONFIG_GLOBAL_STATE_ID,
  RUNTIME_CONFIG_REFRESH_SERVICE_OPTIONS,
  type RuntimeConfigRefreshBackend,
  type RuntimeConfigRefreshServiceOptions,
  type RuntimeConfigRefreshTarget,
} from './runtime-config-refresh.types';

export type {
  RuntimeConfigRefreshBackend,
  RuntimeConfigRefreshMode,
  RuntimeConfigRefreshStateSnapshot,
  RuntimeConfigRefreshTarget,
} from './runtime-config-refresh.types';

@Injectable()
export class RuntimeConfigRefreshService {
  static readonly GLOBAL_STATE_ID = RUNTIME_CONFIG_GLOBAL_STATE_ID;

  private readonly ownerBackend: RuntimeConfigRefreshBackend;
  private readonly snapshotVersions = new Map<string, number>();

  constructor(
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    private readonly deviceIdentity: RuntimeConfigDeviceIdentitySource,
    @Optional()
    @Inject(RUNTIME_CONFIG_REFRESH_SERVICE_OPTIONS)
    options?: RuntimeConfigRefreshServiceOptions,
  ) {
    this.ownerBackend = options?.ownerBackend ?? new RuntimeConfigRefreshOwnerBackend();
  }

  async requestAclRefresh(action: string, tenantId?: string, sourceEventId?: string) {
    return this.requestRefresh(['acl'], action, tenantId, sourceEventId);
  }

  async requestProcessorRefresh(action: string, tenantId?: string) {
    return this.requestRefresh(['processor'], action, tenantId);
  }

  async requestTranscoderRefresh(action: string, tenantId?: string) {
    return this.requestRefresh(['transcoder'], action, tenantId);
  }

  async requestAclRefreshAndWait(action: string, tenantId?: string) {
    const state = await this.requestAclRefresh(action, tenantId);
    return this.waitForAppliedGeneration(['acl'], state.generation);
  }

  async requestRefresh(
    targets: RuntimeConfigRefreshTarget[],
    action: string,
    tenantId?: string,
    sourceEventId?: string,
  ) {
    if (tenantId) {
      await this.publishTenantSnapshot(tenantId, sourceEventId);
    }
    return sourceEventId
      ? this.ownerBackend.requestRefresh(targets, action, sourceEventId)
      : this.ownerBackend.requestRefresh(targets, action);
  }

  async getState(forceFresh = false) {
    return this.ownerBackend.getState(forceFresh);
  }

  /**
   * The runtime-config half of `topology.tenant.purge`. See `tenant-purge.service.ts` for why it
   * runs from here.
   *
   * A BACKEND WITH NO `purgeTenant` IS A REFUSAL, NOT A SKIP. `readPurgeResult` needs a count for
   * every declared collection, so quietly returning nothing here would have topology report a
   * success covering three collections nobody looked at — the fake-handler shape the whole contract
   * exists to refuse. The production backend has the method; a double that omits it is stating a
   * true fact about itself and gets a refusal that says so.
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    if (!this.ownerBackend.purgeTenant) {
      return { ok: false, reason: 'runtime_config_owner_backend_cannot_purge' };
    }
    return this.ownerBackend.purgeTenant(tenantId);
  }

  async waitForAppliedGeneration(
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
    timeoutMs?: number,
  ) {
    return this.ownerBackend.waitForAppliedGeneration(targets, generation, timeoutMs);
  }

  async confirmCameraWithdrawal(tenantId: string, cameraIds: string[]) {
    if (!this.ownerBackend.confirmCameraWithdrawal) throw new Error('Stream withdrawal authority unavailable');
    return this.ownerBackend.confirmCameraWithdrawal(tenantId, cameraIds);
  }

  private async publishTenantSnapshot(tenantIdRaw: string, sourceEventId?: string) {
    const tenantId = tenantIdRaw.trim();
    if (!tenantId) throw new Error('tenantId is required for runtime-config snapshot');
    if (!this.ownerBackend.publishTopologySnapshot) {
      throw new Error('runtime-config owner does not support topology snapshots');
    }
    const cameras = await this.cameraModel
      .find({ tenantId })
      .select({ tenantId: 1, id: 1, cameraId: 1, agentId: 1, permitted: 1, siteArchived: 1, streamPolicy: 1 })
      .sort({ id: 1 })
      .lean<CameraEntity[]>()
      .exec();
    const deviceSnapshot = await this.deviceIdentity.loadTenantSnapshot(tenantId);
    const previous = this.snapshotVersions.get(tenantId) ?? 0;
    const version = Math.max(previous + 1, Date.now() * 1000);
    this.snapshotVersions.set(tenantId, version);
    await this.ownerBackend.publishTopologySnapshot({
      tenantId,
      version,
      sourceEventId: sourceEventId?.trim() || randomUUID(),
      observedAt: new Date().toISOString(),
      snapshot: {
        aiWakeAssociations: deviceSnapshot.aiWakeAssociations ?? [],
        devices: deviceSnapshot.devices,
        agentBindings: deviceSnapshot.agentBindings,
        cameraBindings: deviceSnapshot.cameraBindings,
        cameras: cameras.map((camera) => ({
          tenantId,
          id: camera.id,
          cameraId: camera.cameraId,
          agentId: camera.agentId,
          permitted: camera.permitted,
          ...(camera.siteArchived ? { siteArchived: true } : {}),
          streamPolicy: camera.streamPolicy,
        })),
      },
    });
  }
}
