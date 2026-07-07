import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { CameraEntity } from '../models/camera.model';
import { LiveStateEntity } from '../models/livestate.model';
import type { Model } from 'mongoose';
import type { DeviceLiveIngestDecision } from './devices.service';
import { DevicesService } from './devices.service';
import { PolicyAuditService } from './policy-audit.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';

type LiveStateMessagePayload = {
  tenantId?: string;
  cameraId?: string;
  agentId?: string;
  status?: 'online' | 'degraded' | 'offline';
  fps?: unknown;
  alertsInLastMin?: unknown;
  deviceId?: string;
  userPropertyDeviceId?: string;
  originProducerPrincipal?: string;
  streamRuntime?: {
    sdRunning?: unknown;
    aiHdRunning?: unknown;
    viewerHdRunning?: unknown;
    lastAppliedVersion?: unknown;
    lastPolicyAckAt?: unknown;
    lastError?: unknown;
  };
};

type CameraAiRuleIntent =
  | 'entry_line'
  | 'exit_line'
  | 'passage_line'
  | 'count_zone'
  | 'queue_zone'
  | 'dwell_zone'
  | 'restricted_zone'
  | 'lpr_gate';

type CameraFlowRole = 'entry' | 'exit' | 'bidirectional';

export type LiveCameraStateItem = {
  id: string;
  name: string;
  agentId: string;
  cameraId: string;
  zoneId?: string;
  site: string;
  status: 'online' | 'offline' | 'error';
  fps: number;
  alertCount: number;
  streams: {
    sd: string;
    hd: string;
  };
  rtspUrl: string;
  lnprEnabled: boolean;
  gateControlEnabled: boolean;
  lprFlowRole: CameraFlowRole;
  enabledAiRuleIntents: CameraAiRuleIntent[];
  floorLabel?: string;
  zoneLabel?: string;
};

@Injectable()
export class LiveStateService implements OnModuleInit {
  private readonly logger = new Logger(LiveStateService.name);
  private readonly onlineThresholdMs = Number(
    process.env.CAMERA_ONLINE_THRESHOLD_MS ??
      process.env.CAMERA_STALE_MS ??
      process.env.CAMERA_STALE_TIMEOUT_MS ??
      15000,
  );
  private readonly mappingViolationAuditThrottleMs = Number(
    process.env.DEVICE_MAPPING_AUDIT_THROTTLE_MS ?? 60_000,
  );
  private readonly mappingDecisionCacheTtlMs = Math.max(
    0,
    Number(process.env.DEVICE_MAPPING_DECISION_CACHE_TTL_MS ?? 10_000),
  );
  private readonly mappingDecisionCacheMaxEntries = Math.max(
    100,
    Number(process.env.DEVICE_MAPPING_DECISION_CACHE_MAX_ENTRIES ?? 20_000),
  );
  private readonly lastMappingViolationAudit = new Map<string, number>();
  private readonly mappingDecisionCache = new Map<
    string,
    { expiresAt: number; decision: DeviceLiveIngestDecision }
  >();

  constructor(
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    private readonly devices: DevicesService,
    private readonly audit: PolicyAuditService,
    private readonly runtimeConfigRefresh: RuntimeConfigRefreshService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureLiveStateTenantCameraIndex();
  }

  private async ensureLiveStateTenantCameraIndex(): Promise<void> {
    const collection = this.liveStateModel.collection;
    const indexes = (await collection.indexes()) as Array<{
      name?: string;
      key?: Record<string, unknown>;
    }>;
    const legacyCameraOnlyIndexes = indexes
      .filter(
        (index) =>
          index.name &&
          index.name !== '_id_' &&
          index.key?.cameraId === 1 &&
          Object.keys(index.key).length === 1,
      )
      .map((index) => index.name as string);

    await Promise.all(legacyCameraOnlyIndexes.map((indexName) => collection.dropIndex(indexName)));
    await collection.createIndex(
      { tenantId: 1, cameraId: 1 },
      { name: 'tenantId_1_cameraId_1_unique', unique: true, background: true },
    );
    this.logger.log('Live-state tenant/camera unique index is ready');
  }

  async list(tenantId: string): Promise<LiveCameraStateItem[]> {
    if (!tenantId) {
      return [];
    }

    const now = Date.now();
    const [cameras, states] = await Promise.all([
      this.cameraModel.find({ tenantId }).lean<CameraEntity[]>().exec(),
      this.liveStateModel.find({ tenantId }).lean<LiveStateEntity[]>().exec(),
    ]);

    const stateByCameraId = new Map<string, LiveStateEntity>();
    for (const state of states) {
      stateByCameraId.set(state.cameraId, state);
    }

    return cameras.map((camera) => {
      const state = stateByCameraId.get(camera.id);
      const status = this.toDisplayStatus(state, now);
      const fps = typeof state?.fps === 'number' && Number.isFinite(state.fps) ? state.fps : 0;
      const sdPath = this.resolveSdStreamPath(camera);
      const hdPath = this.resolveViewerHdStreamPath(camera);

      return {
        id: camera.id,
        name: camera.name,
        agentId: camera.agentId,
        cameraId: camera.cameraId,
        zoneId: camera.zoneId,
        site: camera.siteId,
        status,
        fps,
        alertCount: 0,
        streams: {
          sd: sdPath,
          hd: hdPath,
        },
        rtspUrl: camera.rtspUrl,
        lnprEnabled: camera.lnprEnabled === true,
        gateControlEnabled: camera.gateControlEnabled === true,
        lprFlowRole: this.normalizeLprFlowRole(camera.lprFlowRole),
        enabledAiRuleIntents: this.normalizeAiRuleIntents(camera.enabledAiRuleIntents),
        floorLabel: camera.floorLabel,
        zoneLabel: camera.zoneLabel,
      };
    });
  }

  async upsert(payload: LiveStateMessagePayload) {
    const tenantId = typeof payload.tenantId === 'string' ? payload.tenantId.trim() : '';
    const cameraId = typeof payload.cameraId === 'string' ? payload.cameraId.trim() : '';
    const agentId = typeof payload.agentId === 'string' ? payload.agentId.trim() : '';
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    if (!agentId) {
      throw new BadRequestException('agentId is required');
    }

    const status = this.normalizeStatus(payload.status);
    const fps = this.toPositiveNumber(payload.fps);
    const alertsInLastMin = this.toPositiveNumber(payload.alertsInLastMin);

    const camera = await this.resolveLiveCamera(tenantId, cameraId, agentId);
    if (!camera) {
      throw new BadRequestException('camera not found');
    }
    const resolvedTenantId = (camera.tenantId ?? '').trim();
    if (!resolvedTenantId) {
      throw new BadRequestException('camera tenant unresolved');
    }
    if (tenantId && tenantId !== resolvedTenantId) {
      throw new BadRequestException('tenantId mismatch');
    }
    const effectiveTenantId = tenantId || resolvedTenantId;

    const mappingMode = this.deviceMappingMode();
    const mappingInput = {
      tenantId: effectiveTenantId,
      cameraId,
      resolvedCameraId: (camera.id ?? '').trim(),
      resolvedCameraAlias: (camera.cameraId ?? '').trim(),
      agentId,
      resolvedAgentId: (camera.agentId ?? '').trim(),
      deviceId: typeof payload.deviceId === 'string' ? payload.deviceId.trim() : undefined,
      userPropertyDeviceId:
        typeof payload.userPropertyDeviceId === 'string'
          ? payload.userPropertyDeviceId.trim()
          : undefined,
      mode: mappingMode,
      deviceIdRequired: this.isDeviceIdRequired(),
    };
    const mappingDecision = await this.resolveMappingDecision(mappingInput);

    if (
      mappingDecision.reason &&
      this.shouldWriteMappingViolationAudit({
        tenantId: effectiveTenantId,
        cameraId: targetCameraKey(camera, cameraId, agentId),
        reason: mappingDecision.reason,
      })
    ) {
      await this.audit.record({
        tenantId: effectiveTenantId,
        actorId: mappingDecision.normalizedDeviceId || 'unknown-device',
        action: 'device.mapping.ingest',
        decision: mappingDecision.allowed ? 'allow' : 'deny',
        reason: mappingDecision.reason,
        context: {
          mode: mappingMode,
          payloadDeviceId:
            typeof payload.deviceId === 'string' ? payload.deviceId.trim() : undefined,
          userPropertyDeviceId:
            typeof payload.userPropertyDeviceId === 'string'
              ? payload.userPropertyDeviceId.trim()
              : undefined,
          originProducerPrincipal:
            typeof payload.originProducerPrincipal === 'string'
              ? payload.originProducerPrincipal.trim()
              : undefined,
          cameraId,
          resolvedCameraId: camera.id,
          agentId,
          resolvedAgentId: camera.agentId,
        },
      });
    }

    if (!mappingDecision.allowed) {
      throw new ForbiddenException(
        `device mapping denied: ${mappingDecision.reason ?? 'unmapped_device'}`,
      );
    }

    const targetCameraId = (camera?.id ?? `${agentId}-${cameraId}`).trim();

    const updatedAt = Date.now();
    await this.liveStateModel
      .findOneAndUpdate(
        { tenantId: effectiveTenantId, cameraId: targetCameraId },
        {
          tenantId: effectiveTenantId,
          cameraId: targetCameraId,
          status,
          fps,
          alertsInLastMin,
          deviceId: mappingDecision.normalizedDeviceId || undefined,
          updatedAt,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();

    await this.updateCameraStreamRuntime(effectiveTenantId, targetCameraId, payload);

    return {
      ok: true,
      data: {
        cameraId: targetCameraId,
        status,
        fps,
        alertsInLastMin,
        updatedAt,
        deviceMapping: {
          mode: mappingMode,
          decision: mappingDecision.allowed ? 'allow' : 'deny',
          reason: mappingDecision.reason,
          deviceId: mappingDecision.normalizedDeviceId || undefined,
          resolvedBy: mappingDecision.resolvedBy,
        },
      },
    };
  }

  async liveCameras(tenantId: string) {
    const data = await this.list(tenantId);
    return data;
  }

  async liveHd(payload: {
    tenantId: string;
    agentId: string;
    cameraId: string;
    hdForward: boolean;
    ttlSec?: number;
    reason?: string;
  }) {
    if (!payload.tenantId?.trim()) {
      throw new BadRequestException('tenantId is required');
    }
    return {
      ok: true,
      tenantId: payload.tenantId,
      topic: `tenants/${payload.tenantId}/agents/${payload.agentId}/cameras/${payload.cameraId}/control`,
    };
  }

  private toDisplayStatus(
    state: LiveStateEntity | undefined,
    now: number,
  ): 'online' | 'offline' | 'error' {
    if (!state) {
      return 'offline';
    }
    const stale = now - Number(state.updatedAt) > this.onlineThresholdMs;
    if (stale) {
      return 'offline';
    }
    if (state.status === 'degraded') {
      return 'error';
    }
    return state.status === 'online' ? 'online' : 'offline';
  }

  private normalizeStatus(status?: string) {
    if (status === 'offline' || status === 'degraded') {
      return status;
    }
    return 'online';
  }

  private normalizeLprFlowRole(value: unknown): CameraFlowRole {
    return value === 'entry' || value === 'exit' || value === 'bidirectional'
      ? value
      : 'bidirectional';
  }

  private normalizeAiRuleIntents(value: unknown): CameraAiRuleIntent[] {
    if (!Array.isArray(value)) {
      return [];
    }
    const allowed = new Set<CameraAiRuleIntent>([
      'entry_line',
      'exit_line',
      'passage_line',
      'count_zone',
      'queue_zone',
      'dwell_zone',
      'restricted_zone',
      'lpr_gate',
    ]);
    return Array.from(
      new Set(value.filter((intent): intent is CameraAiRuleIntent => allowed.has(intent))),
    ).sort();
  }

  private toPositiveNumber(value: unknown) {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return 0;
    }
    return Math.max(0, num);
  }

  private resolveSdStreamPath(camera: CameraEntity) {
    if (camera.streamRuntime?.sdRunning !== true) {
      return '';
    }
    return `tenants/${camera.tenantId}/agents/${camera.agentId}/${camera.cameraId}/sd`;
  }

  private resolveViewerHdStreamPath(camera: CameraEntity) {
    if (camera.streamRuntime?.viewerHdRunning !== true) {
      return '';
    }
    return `tenants/${camera.tenantId}/agents/${camera.agentId}/${camera.cameraId}/hd_hevc`;
  }

  private async updateCameraStreamRuntime(
    tenantId: string,
    cameraId: string,
    payload: LiveStateMessagePayload,
  ) {
    const runtime = payload.streamRuntime;
    if (!runtime || typeof runtime !== 'object') {
      return;
    }

    const setOps: Record<string, unknown> = {};
    const unsetOps: Record<string, 1> = {};

    this.assignBoolean(setOps, 'streamRuntime.sdRunning', runtime.sdRunning);
    this.assignBoolean(setOps, 'streamRuntime.aiHdRunning', runtime.aiHdRunning);
    this.assignBoolean(setOps, 'streamRuntime.viewerHdRunning', runtime.viewerHdRunning);
    this.assignNumber(setOps, 'streamRuntime.lastAppliedVersion', runtime.lastAppliedVersion);
    this.assignNumber(setOps, 'streamRuntime.lastPolicyAckAt', runtime.lastPolicyAckAt);

    if (typeof runtime.lastError === 'string') {
      const trimmed = runtime.lastError.trim();
      if (trimmed) {
        setOps['streamRuntime.lastError'] = trimmed;
      } else {
        unsetOps['streamRuntime.lastError'] = 1;
      }
    }

    if (!Object.keys(setOps).length && !Object.keys(unsetOps).length) {
      return;
    }

    const update: {
      $set?: Record<string, unknown>;
      $unset?: Record<string, 1>;
    } = {};
    if (Object.keys(setOps).length) {
      update.$set = setOps;
    }
    if (Object.keys(unsetOps).length) {
      update.$unset = unsetOps;
    }

    await this.cameraModel.updateOne({ tenantId, id: cameraId }, update).exec();
  }

  private assignBoolean(target: Record<string, unknown>, key: string, value: unknown) {
    if (typeof value === 'boolean') {
      target[key] = value;
    }
  }

  private assignNumber(target: Record<string, unknown>, key: string, value: unknown) {
    const num = Number(value);
    if (Number.isFinite(num)) {
      target[key] = Math.max(0, Math.floor(num));
    }
  }

  private deviceMappingMode(): 'audit' | 'enforce' {
    const mode = process.env.DEVICE_MAPPING_MODE?.trim().toLowerCase();
    return mode === 'enforce' ? 'enforce' : 'audit';
  }

  private isDeviceIdRequired(): boolean {
    return process.env.DEVICE_ID_REQUIRED === 'true';
  }

  private async resolveMappingDecision(input: {
    tenantId: string;
    cameraId: string;
    resolvedCameraId: string;
    resolvedCameraAlias?: string;
    agentId: string;
    resolvedAgentId: string;
    deviceId?: string;
    userPropertyDeviceId?: string;
    mode: 'audit' | 'enforce';
    deviceIdRequired: boolean;
  }): Promise<DeviceLiveIngestDecision> {
    const now = Date.now();
    const refreshState = await this.runtimeConfigRefresh.getState(true);
    const refreshGeneration = refreshState.generation;
    const cacheAllowed =
      !refreshState.aclPending || refreshState.appliedGeneration >= refreshGeneration;
    const cacheKey = this.mappingDecisionCacheKey(input, refreshGeneration);

    if (cacheAllowed && this.mappingDecisionCacheTtlMs > 0) {
      const hit = this.mappingDecisionCache.get(cacheKey);
      if (hit && hit.expiresAt > now) {
        return hit.decision;
      }
      if (hit) {
        this.mappingDecisionCache.delete(cacheKey);
      }
    }

    const decision = await this.devices.evaluateLiveIngestMapping(input);
    if (cacheAllowed && this.mappingDecisionCacheTtlMs > 0) {
      this.mappingDecisionCache.set(cacheKey, {
        expiresAt: now + this.mappingDecisionCacheTtlMs,
        decision,
      });
      this.pruneMappingDecisionCache(now);
    }
    return decision;
  }

  private mappingDecisionCacheKey(
    input: {
      tenantId: string;
      cameraId: string;
      resolvedCameraId: string;
      resolvedCameraAlias?: string;
      agentId: string;
      resolvedAgentId: string;
      deviceId?: string;
      userPropertyDeviceId?: string;
      mode: 'audit' | 'enforce';
      deviceIdRequired: boolean;
    },
    refreshGeneration: number,
  ): string {
    return [
      input.tenantId,
      input.cameraId,
      input.resolvedCameraId,
      input.resolvedCameraAlias ?? '',
      input.agentId,
      input.resolvedAgentId,
      input.deviceId ?? '',
      input.userPropertyDeviceId ?? '',
      input.mode,
      input.deviceIdRequired ? '1' : '0',
      String(refreshGeneration),
    ].join('|');
  }

  private pruneMappingDecisionCache(now: number) {
    if (this.mappingDecisionCache.size <= this.mappingDecisionCacheMaxEntries) {
      return;
    }

    for (const [key, entry] of this.mappingDecisionCache.entries()) {
      if (entry.expiresAt <= now) {
        this.mappingDecisionCache.delete(key);
      }
      if (this.mappingDecisionCache.size <= this.mappingDecisionCacheMaxEntries) {
        return;
      }
    }

    while (this.mappingDecisionCache.size > this.mappingDecisionCacheMaxEntries) {
      const oldestKey = this.mappingDecisionCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.mappingDecisionCache.delete(oldestKey);
    }
  }

  private async resolveLiveCamera(
    tenantId: string,
    cameraId: string,
    agentId: string,
  ): Promise<CameraEntity | null> {
    const orMatch = [
      { id: cameraId },
      { id: `${agentId}-${cameraId}` },
      { cameraId },
      { agentId, cameraId },
    ];

    const cameras = await this.cameraModel
      .find({
        tenantId,
        $or: orMatch,
      })
      .limit(2)
      .lean<CameraEntity[]>()
      .exec();
    if (!cameras.length) {
      return null;
    }
    return cameras[0] ?? null;
  }

  private shouldWriteMappingViolationAudit(input: {
    tenantId: string;
    cameraId: string;
    reason: string;
  }): boolean {
    const key = `${input.tenantId}:${input.cameraId}:${input.reason}`;
    const now = Date.now();
    const last = this.lastMappingViolationAudit.get(key) ?? 0;
    if (now - last < Math.max(1_000, this.mappingViolationAuditThrottleMs)) {
      return false;
    }
    this.lastMappingViolationAudit.set(key, now);
    if (this.lastMappingViolationAudit.size > 10_000) {
      const cutoff = now - Math.max(1_000, this.mappingViolationAuditThrottleMs) * 4;
      for (const [existingKey, ts] of this.lastMappingViolationAudit.entries()) {
        if (ts < cutoff) {
          this.lastMappingViolationAudit.delete(existingKey);
        }
      }
    }
    return true;
  }
}

function targetCameraKey(camera: CameraEntity, cameraId: string, agentId: string) {
  return (camera?.id ?? `${agentId}-${cameraId}`).trim();
}
