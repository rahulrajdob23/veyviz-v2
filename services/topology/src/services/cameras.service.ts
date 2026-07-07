import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { CameraEntity } from '../models/camera.model';
import { LiveStateEntity } from '../models/livestate.model';
import { AiCameraRegistryService } from './ai-camera-registry.service';
import { PolicyAuditService } from './policy-audit.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import type { CameraRegistryItem } from '@veyviz/shared';

type CameraCapabilityChange = {
  field: 'lnpr' | 'gate_control';
  previousEnabled?: boolean;
  nextEnabled: boolean;
};

type CameraFlowRole = 'entry' | 'exit' | 'bidirectional';

type CameraAiRuleIntent =
  | 'entry_line'
  | 'exit_line'
  | 'passage_line'
  | 'count_zone'
  | 'queue_zone'
  | 'dwell_zone'
  | 'restricted_zone'
  | 'lpr_gate';

type CameraFlowRoleChange = {
  previousFlowRole?: CameraFlowRole;
  nextFlowRole: CameraFlowRole;
};

type CameraAiRuleIntentChange = {
  previousIntents: CameraAiRuleIntent[];
  nextIntents: CameraAiRuleIntent[];
};

type CameraAuditMetadata = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
};

const AI_RULE_INTENTS: CameraAiRuleIntent[] = [
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
];

const AI_RULE_INTENT_SET = new Set<string>(AI_RULE_INTENTS);

@Injectable()
export class CamerasService {
  private readonly logger = new Logger(CamerasService.name);
  private readonly onlineThresholdMs = Number(
    process.env.CAMERA_ONLINE_THRESHOLD_MS ??
      process.env.CAMERA_STALE_MS ??
      process.env.CAMERA_STALE_TIMEOUT_MS ??
      60000,
  );
  private readonly cameraHealthTtlMs = Number(
    process.env.CAMERA_HEALTH_TTL_MS ??
      process.env.CAMERA_ONLINE_THRESHOLD_MS ??
      process.env.CAMERA_STALE_MS ??
      process.env.CAMERA_STALE_TIMEOUT_MS ??
      60000,
  );
  private readonly countStreamRuntimeAsOnline =
    String(process.env.CAMERA_COUNT_STREAM_RUNTIME_AS_ONLINE ?? 'false').toLowerCase() === 'true';

  constructor(
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    private readonly aiRegistry: AiCameraRegistryService,
    private readonly runtimeConfigRefresh: RuntimeConfigRefreshService = {
      requestProcessorRefresh: async () => undefined,
      requestTranscoderRefresh: async () => undefined,
    } as unknown as RuntimeConfigRefreshService,
    private readonly policyAudit: PolicyAuditService,
    private readonly topologySyncOutbox: TopologySyncOutboxService,
  ) {}

  async list(query: Record<string, unknown>, tenantId: string) {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Number(query.limit ?? 50)));
    const filter: Record<string, unknown> = { tenantId };
    if (typeof query.siteId === 'string') filter.siteId = query.siteId;
    if (typeof query.agentId === 'string') filter.agentId = query.agentId;
    if (typeof query.cameraId === 'string') filter.cameraId = query.cameraId;
    if (typeof query.zoneId === 'string') filter.zoneId = query.zoneId;
    if (typeof query.q === 'string' && query.q) filter.$text = { $search: String(query.q) };

    const skip = (page - 1) * limit;
    const data = await this.cameraModel
      .find(filter)
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit)
      .lean<CameraEntity[]>()
      .exec();
    return { data, meta: { page, limit } };
  }

  async registry(tenantId: string) {
    const [docs, liveStates] = await Promise.all([
      this.cameraModel.find({ tenantId }).sort({ name: 1 }).lean<CameraEntity[]>().exec(),
      this.liveStateModel.find({ tenantId }).lean<LiveStateEntity[]>().exec(),
    ]);
    const liveStateByCameraId = new Map<string, LiveStateEntity>();
    for (const liveState of liveStates as LiveStateEntity[]) {
      liveStateByCameraId.set(liveState.cameraId, liveState);
    }
    const now = Date.now();

    return {
      tenantId,
      items: (docs as CameraEntity[]).map((camera) =>
        this.toRegistry(camera, liveStateByCameraId.get(camera.id), now),
      ),
    };
  }

  async upsert(
    input: Record<string, unknown>,
    tenantId: string,
    actorId = 'system',
    audit: CameraAuditMetadata = {},
    actorDisplayName?: string,
  ) {
    const id =
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim()
        : `${tenantId}-${String(input.agentId ?? '').trim()}-${String(input.cameraId ?? '').trim()}`.replace(
            /\s+/g,
            '',
          );
    const labels = Array.isArray(input.labels)
      ? input.labels.map((label) => String(label).trim()).filter(Boolean)
      : [];
    const existing = await this.cameraModel.findOne({ tenantId, id }).lean<CameraEntity>().exec();
    const hasLnprEnabled = typeof input.lnprEnabled === 'boolean';
    const hasGateControlEnabled = typeof input.gateControlEnabled === 'boolean';
    const nextLnprEnabled = hasLnprEnabled
      ? Boolean(input.lnprEnabled)
      : (existing?.lnprEnabled ?? false);
    const nextGateControlEnabled = hasGateControlEnabled
      ? Boolean(input.gateControlEnabled)
      : (existing?.gateControlEnabled ?? false);
    const hasLprFlowRole =
      typeof input.lprFlowRole === 'string' &&
      ['entry', 'exit', 'bidirectional'].includes(input.lprFlowRole.trim());
    const nextLprFlowRole = hasLprFlowRole
      ? (String(input.lprFlowRole).trim() as CameraFlowRole)
      : ((existing?.lprFlowRole as CameraFlowRole | undefined) ?? 'bidirectional');
    const hasEnabledAiRuleIntents = Object.prototype.hasOwnProperty.call(
      input,
      'enabledAiRuleIntents',
    );
    const previousEnabledAiRuleIntents = this.normalizeAiRuleIntents(
      existing?.enabledAiRuleIntents,
    );
    const nextEnabledAiRuleIntents = hasEnabledAiRuleIntents
      ? this.normalizeAiRuleIntents(input.enabledAiRuleIntents)
      : previousEnabledAiRuleIntents;
    const now = Date.now();
    const capabilityActorLabel = actorDisplayName?.trim() || actorId;

    const payload: Partial<CameraEntity> & { id: string } = {
      id,
      tenantId,
      agentId: String(input.agentId ?? '').trim(),
      cameraId: String(input.cameraId ?? '').trim(),
      siteId: String(input.siteId ?? '').trim(),
      zoneId: typeof input.zoneId === 'string' ? input.zoneId.trim() : undefined,
      name: String(input.name ?? '').trim(),
      labels,
      permitted: Boolean(input.permitted),
      floorLabel: typeof input.floorLabel === 'string' ? input.floorLabel.trim() : undefined,
      zoneLabel: typeof input.zoneLabel === 'string' ? input.zoneLabel.trim() : undefined,
      health: input.health as CameraEntity['health'],
      rtspUrl: String(input.rtspUrl ?? '').trim(),
      lnprEnabled: nextLnprEnabled,
      gateControlEnabled: nextGateControlEnabled,
      lprFlowRole: nextLprFlowRole,
      enabledAiRuleIntents: nextEnabledAiRuleIntents,
    };

    if (hasLnprEnabled) {
      payload.lnprConfig =
        existing?.lnprEnabled === nextLnprEnabled && existing?.lnprConfig
          ? existing.lnprConfig
          : {
              enabled: nextLnprEnabled,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.lnprConfig) {
      payload.lnprConfig = existing.lnprConfig;
    }

    if (hasGateControlEnabled) {
      payload.gateControlConfig =
        existing?.gateControlEnabled === nextGateControlEnabled && existing?.gateControlConfig
          ? existing.gateControlConfig
          : {
              enabled: nextGateControlEnabled,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.gateControlConfig) {
      payload.gateControlConfig = existing.gateControlConfig;
    }

    if (hasLprFlowRole) {
      payload.lprFlowRoleConfig =
        existing?.lprFlowRole === nextLprFlowRole && existing?.lprFlowRoleConfig
          ? existing.lprFlowRoleConfig
          : {
              flowRole: nextLprFlowRole,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.lprFlowRoleConfig) {
      payload.lprFlowRoleConfig = existing.lprFlowRoleConfig;
    }

    if (hasEnabledAiRuleIntents) {
      payload.aiRuleIntentsConfig =
        this.sameStringArray(previousEnabledAiRuleIntents, nextEnabledAiRuleIntents) &&
        existing?.aiRuleIntentsConfig
          ? existing.aiRuleIntentsConfig
          : {
              intents: nextEnabledAiRuleIntents,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.aiRuleIntentsConfig) {
      payload.aiRuleIntentsConfig = existing.aiRuleIntentsConfig;
    }

    const doc = await this.topologySyncOutbox.withTransaction('camera upsert', async (session) => {
      const updated = await this.cameraModel
        .findOneAndUpdate({ tenantId, id }, payload, {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          session,
        })
        .lean<CameraEntity>()
        .exec();
      if (updated) {
        await this.topologySyncOutbox.appendCameraUpsert(session, tenantId, updated);
      }
      return updated;
    });

    if (doc) {
      await this.recordCapabilityAudit(doc, tenantId, actorId, audit, [
        this.buildCapabilityChange('lnpr', existing?.lnprEnabled, nextLnprEnabled, hasLnprEnabled),
        this.buildCapabilityChange(
          'gate_control',
          existing?.gateControlEnabled,
          nextGateControlEnabled,
          hasGateControlEnabled,
        ),
      ]);
      await this.recordFlowRoleAudit(
        doc,
        tenantId,
        actorId,
        audit,
        this.buildFlowRoleChange(
          existing?.lprFlowRole as CameraFlowRole | undefined,
          nextLprFlowRole,
          hasLprFlowRole,
        ),
      );
      await this.recordAiRuleIntentAudit(
        doc,
        tenantId,
        actorId,
        audit,
        this.buildAiRuleIntentChange(
          previousEnabledAiRuleIntents,
          nextEnabledAiRuleIntents,
          hasEnabledAiRuleIntents,
        ),
      );
    }

    try {
      await this.aiRegistry.upsert(doc as CameraEntity);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.warn(`Failed to sync camera ${id} to AI registry: ${error.message}`);
      }
    }

    await Promise.all([
      this.runtimeConfigRefresh.requestProcessorRefresh('cameras.upsert'),
      this.runtimeConfigRefresh.requestTranscoderRefresh?.('cameras.upsert'),
    ]);

    return doc;
  }

  async setStreamPolicy(
    tenantId: string,
    cameraId: string,
    body: { aiHdEnabled?: boolean },
    actorId?: string,
  ) {
    const camera = await this.cameraModel
      .findOne({
        tenantId,
        $or: [{ id: cameraId }, { cameraId }],
      })
      .lean<CameraEntity>()
      .exec();

    if (!camera) {
      throw new Error(`Camera not found: ${cameraId}`);
    }

    const currentVersion = camera.streamPolicy?.version ?? 0;
    const nextVersion = currentVersion + 1;
    const now = Date.now();

    const doc = await this.topologySyncOutbox.withTransaction(
      'camera stream policy update',
      async (session) => {
        const updated = await this.cameraModel
          .findOneAndUpdate(
            { tenantId, id: camera.id },
            {
              $set: {
                'streamPolicy.aiHdEnabled': body.aiHdEnabled ?? false,
                'streamPolicy.sdEnabled': camera.streamPolicy?.sdEnabled ?? true,
                'streamPolicy.version': nextVersion,
                'streamPolicy.updatedAt': now,
                'streamPolicy.updatedBy': actorId ?? 'system',
              },
            },
            { new: true, session },
          )
          .lean<CameraEntity>()
          .exec();
        if (updated) {
          await this.topologySyncOutbox.appendCameraUpsert(session, tenantId, updated);
        }
        return updated;
      },
    );

    if (doc) {
      try {
        await this.aiRegistry.upsert(doc as CameraEntity);
      } catch (error) {
        if (error instanceof Error) {
          this.logger.warn(
            `Failed to sync stream policy for ${camera.id} to AI registry: ${error.message}`,
          );
        }
      }
    }

    await Promise.all([
      this.runtimeConfigRefresh.requestProcessorRefresh('cameras.stream-policy.set'),
      this.runtimeConfigRefresh.requestTranscoderRefresh?.('cameras.stream-policy.set'),
    ]);

    return doc;
  }

  async delete(id: string, tenantId: string) {
    const camera = await this.cameraModel
      .findOne({
        tenantId,
        $or: [{ id }, { cameraId: id }],
      })
      .lean<CameraEntity>()
      .exec();

    if (!camera) {
      return {
        id,
        deleted: false,
      };
    }

    const result = await this.topologySyncOutbox.withTransaction(
      'camera delete',
      async (session) => {
        const deleted = await this.cameraModel
          .deleteOne({
            tenantId,
            $or: [{ id: camera.id }, { cameraId: camera.cameraId }],
          })
          .session(session)
          .exec();
        if ((deleted.deletedCount ?? 0) > 0) {
          await this.topologySyncOutbox.appendCameraDelete(session, tenantId, camera.id);
        }
        return deleted;
      },
    );
    try {
      await this.aiRegistry.remove(camera);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.warn(`Failed to remove camera ${camera.id} from AI registry: ${error.message}`);
      }
    }
    await Promise.all([
      this.runtimeConfigRefresh.requestProcessorRefresh('cameras.delete'),
      this.runtimeConfigRefresh.requestTranscoderRefresh?.('cameras.delete'),
    ]);
    return {
      id,
      deleted: (result.deletedCount ?? 0) > 0,
    };
  }

  private toRegistry(
    camera: CameraEntity,
    liveState?: LiveStateEntity,
    now = Date.now(),
  ): CameraRegistryItem {
    return {
      tenantId: camera.tenantId,
      id: camera.id,
      name: camera.name,
      agentId: camera.agentId,
      cameraId: camera.cameraId,
      zoneId: camera.zoneId,
      site: camera.siteId,
      streamStatus: this.toStreamStatus(camera, liveState, now),
      permitted: camera.permitted ?? true,
      floorLabel: camera.floorLabel,
      zoneLabel: camera.zoneLabel,
      rtspUrl: camera.rtspUrl,
      lnprEnabled: camera.lnprEnabled ?? false,
      gateControlEnabled: camera.gateControlEnabled ?? false,
      lprFlowRole: (camera.lprFlowRole as CameraFlowRole | undefined) ?? 'bidirectional',
      enabledAiRuleIntents: this.normalizeAiRuleIntents(camera.enabledAiRuleIntents),
      lnprConfig: camera.lnprConfig
        ? {
            enabled: camera.lnprConfig.enabled,
            updatedAt: camera.lnprConfig.updatedAt,
            updatedBy: camera.lnprConfig.updatedBy,
            updatedBySubject: camera.lnprConfig.updatedBySubject,
          }
        : undefined,
      gateControlConfig: camera.gateControlConfig
        ? {
            enabled: camera.gateControlConfig.enabled,
            updatedAt: camera.gateControlConfig.updatedAt,
            updatedBy: camera.gateControlConfig.updatedBy,
            updatedBySubject: camera.gateControlConfig.updatedBySubject,
          }
        : undefined,
      lprFlowRoleConfig: camera.lprFlowRoleConfig
        ? {
            flowRole: camera.lprFlowRoleConfig.flowRole,
            updatedAt: camera.lprFlowRoleConfig.updatedAt,
            updatedBy: camera.lprFlowRoleConfig.updatedBy,
            updatedBySubject: camera.lprFlowRoleConfig.updatedBySubject,
          }
        : undefined,
      streamPolicy: camera.streamPolicy
        ? {
            sdEnabled: camera.streamPolicy.sdEnabled,
            aiHdEnabled: camera.streamPolicy.aiHdEnabled,
            version: camera.streamPolicy.version,
            updatedAt: camera.streamPolicy.updatedAt,
          }
        : undefined,
      streamRuntime: camera.streamRuntime
        ? {
            sdRunning: camera.streamRuntime.sdRunning,
            aiHdRunning: camera.streamRuntime.aiHdRunning,
            viewerHdRunning: camera.streamRuntime.viewerHdRunning,
            lastAppliedVersion: camera.streamRuntime.lastAppliedVersion,
            lastPolicyAckAt: camera.streamRuntime.lastPolicyAckAt,
            lastError: camera.streamRuntime.lastError,
          }
        : undefined,
    };
  }

  private toStreamStatus(
    camera: CameraEntity,
    liveState: LiveStateEntity | undefined,
    now: number,
  ): 'up' | 'down' {
    if (liveState) {
      const updatedAt = Number(liveState.updatedAt);
      const isFresh = Number.isFinite(updatedAt) && now - updatedAt <= this.onlineThresholdMs;
      if (isFresh && liveState.status === 'online') {
        return 'up';
      }
      if (isFresh && liveState.status !== 'offline') {
        return 'down';
      }
    }
    if (this.countStreamRuntimeAsOnline && this.hasActiveStreamRuntime(camera)) {
      return 'up';
    }
    return this.hasFreshHealthyCameraHealth(camera, now) ? 'up' : 'down';
  }

  private hasActiveStreamRuntime(camera: CameraEntity): boolean {
    return (
      camera.streamRuntime?.sdRunning === true ||
      camera.streamRuntime?.aiHdRunning === true ||
      camera.streamRuntime?.viewerHdRunning === true
    );
  }

  private hasFreshHealthyCameraHealth(camera: CameraEntity, now: number): boolean {
    const lastStreamUp = Number(camera.health?.lastStreamUp);
    return (
      camera.health?.status === 'healthy' &&
      Number.isFinite(lastStreamUp) &&
      lastStreamUp > 0 &&
      now - lastStreamUp <= this.cameraHealthTtlMs
    );
  }

  private buildCapabilityChange(
    field: CameraCapabilityChange['field'],
    previousEnabled: boolean | undefined,
    nextEnabled: boolean,
    enabled: boolean,
  ): CameraCapabilityChange | null {
    if (!enabled) {
      return null;
    }
    if (previousEnabled === nextEnabled) {
      return null;
    }
    return {
      field,
      previousEnabled,
      nextEnabled,
    };
  }

  private buildFlowRoleChange(
    previousFlowRole: CameraFlowRole | undefined,
    nextFlowRole: CameraFlowRole,
    enabled: boolean,
  ): CameraFlowRoleChange | null {
    if (!enabled) {
      return null;
    }
    if (previousFlowRole === nextFlowRole) {
      return null;
    }
    return {
      previousFlowRole,
      nextFlowRole,
    };
  }

  private buildAiRuleIntentChange(
    previousIntents: CameraAiRuleIntent[],
    nextIntents: CameraAiRuleIntent[],
    enabled: boolean,
  ): CameraAiRuleIntentChange | null {
    if (!enabled || this.sameStringArray(previousIntents, nextIntents)) {
      return null;
    }
    return {
      previousIntents,
      nextIntents,
    };
  }

  private async recordCapabilityAudit(
    camera: CameraEntity,
    tenantId: string,
    actorId: string,
    audit: CameraAuditMetadata,
    changes: Array<CameraCapabilityChange | null>,
  ) {
    const appliedChanges = changes.filter((change): change is CameraCapabilityChange =>
      Boolean(change),
    );
    for (const change of appliedChanges) {
      await this.policyAudit.record({
        tenantId,
        actorId,
        action: `camera.${change.field}.update`,
        decision: 'allow',
        reason: 'site_topology_camera_update',
        context: {
          cameraId: camera.id,
          agentId: camera.agentId,
          siteId: camera.siteId,
          zoneId: camera.zoneId,
          previousEnabled: change.previousEnabled,
          nextEnabled: change.nextEnabled,
        },
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
        writeSource: audit.writeSource ?? 'api-gateway',
      });
    }
  }

  private async recordFlowRoleAudit(
    camera: CameraEntity,
    tenantId: string,
    actorId: string,
    audit: CameraAuditMetadata,
    change: CameraFlowRoleChange | null,
  ) {
    if (!change) {
      return;
    }
    await this.policyAudit.record({
      tenantId,
      actorId,
      action: 'camera.lpr_flow_role.update',
      decision: 'allow',
      reason: 'site_topology_camera_update',
      context: {
        cameraId: camera.id,
        agentId: camera.agentId,
        siteId: camera.siteId,
        zoneId: camera.zoneId,
        previousFlowRole: change.previousFlowRole,
        nextFlowRole: change.nextFlowRole,
      },
      requestId: audit.requestId,
      sourceIp: audit.sourceIp,
      userAgent: audit.userAgent,
      writeSource: audit.writeSource ?? 'api-gateway',
    });
  }

  private async recordAiRuleIntentAudit(
    camera: CameraEntity,
    tenantId: string,
    actorId: string,
    audit: CameraAuditMetadata,
    change: CameraAiRuleIntentChange | null,
  ) {
    if (!change) {
      return;
    }
    await this.policyAudit.record({
      tenantId,
      actorId,
      action: 'camera.ai_rule_intents.update',
      decision: 'allow',
      reason: 'site_topology_camera_update',
      context: {
        cameraId: camera.id,
        agentId: camera.agentId,
        siteId: camera.siteId,
        zoneId: camera.zoneId,
        previousIntents: change.previousIntents,
        nextIntents: change.nextIntents,
      },
      requestId: audit.requestId,
      sourceIp: audit.sourceIp,
      userAgent: audit.userAgent,
      writeSource: audit.writeSource ?? 'api-gateway',
    });
  }

  private normalizeAiRuleIntents(value: unknown): CameraAiRuleIntent[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return Array.from(
      new Set(
        value
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item): item is CameraAiRuleIntent => AI_RULE_INTENT_SET.has(item)),
      ),
    ).sort();
  }

  private sameStringArray(left: readonly string[], right: readonly string[]) {
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
}
