import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type {
  ServiceClientAdminStatus,
  ServiceClientCertificateStatus,
  ServiceClientOnboardingState,
  ServiceClientPermissionModel,
  ServiceClientRegistryEntry,
  ServiceClientRequestedPurpose,
} from '../../../../../libs/shared/src/types';
import { AgentsService } from '../../services/agents.service';
import { CamerasService } from '../../services/cameras.service';
import { DashboardService } from '../../services/dashboard.service';
import { FeaturesService } from '../../services/features.service';
import { LiveStateService } from '../../services/live-state.service';
import { PolygonsService } from '../../services/polygons.service';
import { CameraCalibrationsService } from '../../services/camera-calibrations.service';
import { CameraCalibrationFramesService } from '../../services/camera-calibration-frames.service';
import { CameraCalibrationReadinessService } from '../../services/camera-calibration-readiness.service';
import { AiRuleCriteriaService } from '../../services/ai-rule-criteria.service';
import { SitesService } from '../../services/sites.service';
import { ZonesService } from '../../services/zones.service';
import { IamService } from '../../services/iam.service';
import type { PermissionResolveContext } from '../../services/iam.service';
import { LegalService } from '../../services/legal.service';
import { DevicesService } from '../../services/devices.service';
import { PolicyAuditService } from '../../services/policy-audit.service';
import { SessionRevocationsService } from '../../services/session-revocations.service';
import { MobileSessionsService } from '../../services/mobile-sessions.service';
import { TopologySyncService } from '../../services/topology-sync.service';
import { IntegrationSubscriptionsService } from '../../services/integration-subscriptions.service';
import { ServiceClientsService } from '../../services/service-clients.service';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';
import { ServiceClientBootstrapTokenEntity } from '../../models/service-client-bootstrap-token.model';
import { ServiceClientCertificateEntity } from '../../models/service-client-certificate.model';
import { ServiceClientRegistryEntity } from '../../models/service-client-registry.model';
import { MobileNotificationEntity } from '../../models/mobile-notification.model';

type AgentsListMessage = InternalMessage & {
  query: Record<string, unknown>;
  authContext?: PermissionScopeAuthContext;
};

type AgentsCommandMessage = InternalMessage & {
  id?: string;
  body?: Record<string, unknown>;
  thresholdMs?: number;
};

type CameraCommandMessage = InternalMessage & {
  query?: Record<string, unknown>;
  id?: string;
  body?: Record<string, unknown>;
  actorId?: string;
  actorDisplayName?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
  authContext?: PermissionScopeAuthContext;
};

type ZoneCommandMessage = InternalMessage & {
  id?: string;
  body?: Record<string, unknown>;
  authContext?: PermissionScopeAuthContext;
};

type SiteCommandMessage = InternalMessage & {
  id?: string;
  body?: Record<string, unknown>;
  authContext?: PermissionScopeAuthContext;
};

type TopologySyncMessage = InternalMessage & {
  after?: string;
  limit?: number;
  entityTypes?: string[] | string;
};

type IntegrationSubscriptionMessage = InternalMessage & {
  clientId?: string;
  domain?: string;
  body?: Record<string, unknown>;
};

type ServiceClientRegistryMessage = InternalMessage & {
  clientId?: string;
  body?: Record<string, unknown>;
  actorId?: string;
};

type LiveStateMessage = InternalMessage & {
  body?: Record<string, unknown>;
};

type LiveCamerasMessage = InternalMessage & {
  tenantId?: string;
  siteId?: string;
  authContext?: PermissionScopeAuthContext;
};

type LiveHdMessage = InternalMessage & {
  tenantId: string;
  agentId: string;
  cameraId: string;
  hdForward: boolean;
  ttlSec?: number;
  reason?: string;
};

type FeatureMessage = InternalMessage & {
  id?: string;
  payload?: Record<string, unknown>;
};

type PolygonMessage = InternalMessage & {
  cameraId?: string;
  id?: string;
  payload?: Record<string, unknown>;
  rois?: unknown[];
};

type CameraCalibrationMessage = InternalMessage & {
  registryId?: string;
  body?: Record<string, unknown>;
  actorId?: string;
  frameId?: string;
};

type CameraCalibrationReadinessMessage = InternalMessage & {
  registryId?: string;
  body?: Record<string, unknown>;
};

type AiRuleCriteriaMessage = InternalMessage & {
  registryId?: string;
  body?: Record<string, unknown>;
  calibrationVersion?: number;
  query?: Record<string, unknown>;
  actorId?: string;
};

type AiRuleMeasurementMessage = InternalMessage & {
  body?: Record<string, unknown>;
};

type DashboardMessage = InternalMessage & {
  tenantId: string;
  authContext?: PermissionScopeAuthContext;
};

type PermissionScopeAuthContext = {
  principalType?: 'user' | 'client' | 'device';
  principalIds?: string[];
  permissionId?: string;
  sourceIp?: string;
};

type IamMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  id?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
};

type DeviceMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  id?: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
};

type RevocationMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  body?: {
    sid?: string;
    jti?: string;
    reason?: string;
    expiresAt?: string | number;
  };
};

type LegalMessage = InternalMessage & {
  tenantId?: string;
  principalType?: 'user' | 'client' | 'device';
  principalId?: string;
  email?: string;
  locale?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  sessionId?: string;
  query?: Record<string, unknown>;
};

type Level = 'info' | 'error';

const DEFAULT_IAM_TRACE_SLOW_MS = 250;

function log(level: Level, event: string, details: Record<string, unknown>) {
  const payload = {
    ts: new Date().toISOString(),
    service: 'topology-service',
    level,
    event,
    ...details,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

function elapsedDurationMs(startedAt: bigint) {
  const elapsedNs = Number(process.hrtime.bigint() - startedAt);
  return Number((elapsedNs / 1_000_000).toFixed(3));
}

function readIamTraceSlowMs() {
  const parsed = Number(process.env.IAM_TRACE_SLOW_MS?.trim() ?? '');
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  return DEFAULT_IAM_TRACE_SLOW_MS;
}

function shouldTrace(durationMs: number) {
  return process.env.IAM_TRACE_VERBOSE === 'true' || durationMs >= readIamTraceSlowMs();
}

const SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP = {
  alerts_ingest: 'alerts.ingest.write',
  recordings_ingest: 'recordings.ingest.write',
  lpr_recognitions_ingest: 'lpr.recognitions.ingest',
  watchlist_sync: 'watchlist.sync.read',
  topology_sync: 'topology.sync.read',
  calibration_readiness: 'topology.calibration_readiness.write',
  ai_rule_measurements_ingest: 'topology.ai_rule_measurements.ingest',
  forensics_callbacks: 'forensics.callbacks.write',
  self_cert_rotation: 'service_identity.cert_rotation.execute',
} as const;

const SERVICE_CLIENT_RUNTIME_PERMISSION_KEYS = [
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.self_cert_rotation,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.alerts_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.recordings_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.lpr_recognitions_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.watchlist_sync,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.topology_sync,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.calibration_readiness,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.ai_rule_measurements_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.forensics_callbacks,
] as const;

const SERVICE_CLIENT_PERMISSION_MODELS = {
  legacy_full_runtime_bundle_v1: {
    code: 'legacy_full_runtime_bundle_v1',
    label: 'Legacy full runtime bundle (v1)',
    capabilitiesEnforced: false,
    state: 'legacy' as const,
  },
  scoped_runtime_bundle_v2: {
    code: 'scoped_runtime_bundle_v2',
    label: 'Scoped runtime bundle (v2)',
    capabilitiesEnforced: true,
    state: 'scoped' as const,
  },
} as const;

type ServiceClientBootstrapTokenRecord = ServiceClientBootstrapTokenEntity & {
  createdAt?: Date;
  updatedAt?: Date;
};

@Injectable()
export class TopologyDomainService {
  constructor(
    private readonly agents: AgentsService,
    private readonly cameras: CamerasService,
    private readonly sites: SitesService,
    private readonly zones: ZonesService,
    private readonly polygons: PolygonsService,
    private readonly cameraCalibrations: CameraCalibrationsService,
    private readonly features: FeaturesService,
    private readonly dashboard: DashboardService,
    private readonly liveState: LiveStateService,
    private readonly iam: IamService,
    private readonly devices: DevicesService,
    private readonly serviceClients: ServiceClientsService,
    @InjectModel(ServiceClientRegistryEntity.name)
    private readonly serviceClientRegistryModel: import('mongoose').Model<ServiceClientRegistryEntity>,
    @InjectModel(ServiceClientCertificateEntity.name)
    private readonly serviceClientCertificateModel: import('mongoose').Model<ServiceClientCertificateEntity>,
    @InjectModel(ServiceClientBootstrapTokenEntity.name)
    private readonly serviceClientBootstrapTokenModel: import('mongoose').Model<ServiceClientBootstrapTokenEntity>,
    @InjectModel(MobileNotificationEntity.name)
    private readonly mobileNotificationModel: import('mongoose').Model<MobileNotificationEntity>,
    private readonly policyAudit: PolicyAuditService,
    private readonly revocations: SessionRevocationsService = undefined as unknown as SessionRevocationsService,
    private readonly mobileSessions: MobileSessionsService = undefined as unknown as MobileSessionsService,
    private readonly topologySync: TopologySyncService = undefined as unknown as TopologySyncService,
    private readonly integrationSubscriptions: IntegrationSubscriptionsService = undefined as unknown as IntegrationSubscriptionsService,
    private readonly cameraCalibrationFrames: CameraCalibrationFramesService = undefined as unknown as CameraCalibrationFramesService,
    private readonly cameraCalibrationReadiness: CameraCalibrationReadinessService = undefined as unknown as CameraCalibrationReadinessService,
    private readonly legal: LegalService = undefined as unknown as LegalService,
    private readonly aiRuleCriteria: AiRuleCriteriaService = undefined as unknown as AiRuleCriteriaService,
  ) {}

  async agentsList(payload: AgentsListMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const data = await this.agents.list(payload.query ?? {}, tenantId);
    const scope = await this.resolveScopedTopologyView(tenantId, payload.authContext);
    if (!scope) {
      return data;
    }

    const registry = await this.cameras.registry(tenantId);
    const agentIdsWithCameras = new Set(
      (registry.items ?? [])
        .map((camera) => (typeof camera.agentId === 'string' ? camera.agentId.trim() : ''))
        .filter(Boolean),
    );
    return {
      ...data,
      data: (data.data ?? []).filter((agent: { id?: string }) =>
        agent.id ? scope.agentIds.has(agent.id) || !agentIdsWithCameras.has(agent.id) : false,
      ),
    };
  }

  async agentsCreate(payload: AgentsCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.agents.create(payload.body, tenantId);
  }

  async agentsDelete(payload: AgentsCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.agents.delete(payload.id, tenantId);
  }

  async agentsHealth(payload: AgentsCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.agents.health(Number(payload?.thresholdMs ?? 15000), tenantId);
  }

  async agentsHeartbeatIngest(payload: AgentsCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const agentId = typeof payload.body.agentId === 'string' ? payload.body.agentId.trim() : '';
    const tsRaw =
      typeof payload.body.ts === 'number' || typeof payload.body.ts === 'string'
        ? Number(payload.body.ts)
        : Date.now();
    const live =
      payload.body.live && typeof payload.body.live === 'object'
        ? (payload.body.live as {
            camerasOnline?: number;
            status?: 'online' | 'degraded' | 'offline';
          })
        : undefined;
    const deviceId =
      typeof payload.body.deviceId === 'string' ? payload.body.deviceId.trim() : undefined;
    const userPropertyDeviceId =
      typeof payload.body.userPropertyDeviceId === 'string'
        ? payload.body.userPropertyDeviceId.trim()
        : undefined;
    const originProducerPrincipal =
      typeof payload.body.originProducerPrincipal === 'string'
        ? payload.body.originProducerPrincipal.trim()
        : undefined;
    return this.agents.ingestHeartbeat(
      {
        agentId,
        ts: tsRaw,
        live,
        deviceId,
        userPropertyDeviceId,
        originProducerPrincipal,
      },
      tenantId,
    );
  }

  async camerasList(payload: CameraCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const data = await this.cameras.list(payload.query ?? {}, tenantId);
    const scope = await this.resolveScopedTopologyView(tenantId, payload.authContext);
    if (!scope) {
      return data;
    }
    return {
      ...data,
      data: (data.data ?? []).filter((camera: { id?: string }) =>
        camera.id ? scope.cameraIds.has(camera.id) : false,
      ),
    };
  }

  async camerasRegistry(payload: CameraCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registry = await this.cameras.registry(tenantId);
    const scope = await this.resolveScopedTopologyView(tenantId, payload.authContext);
    if (!scope) {
      return registry;
    }
    return {
      ...registry,
      items: (registry.items ?? []).filter((camera) => scope.cameraIds.has(camera.id)),
    };
  }

  async camerasUpsert(payload: CameraCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : 'system';
    const actorDisplayName =
      typeof payload.actorDisplayName === 'string' ? payload.actorDisplayName.trim() : undefined;
    return this.cameras.upsert(
      payload.body,
      tenantId,
      actorId,
      {
        requestId: this.readRequestId(payload),
        sourceIp: typeof payload.sourceIp === 'string' ? payload.sourceIp.trim() : undefined,
        userAgent: typeof payload.userAgent === 'string' ? payload.userAgent.trim() : undefined,
        writeSource:
          typeof payload.writeSource === 'string' ? payload.writeSource.trim() : undefined,
      },
      actorDisplayName,
    );
  }

  async camerasDelete(payload: CameraCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.cameras.delete(payload.id, tenantId);
  }

  async camerasStreamPolicySet(payload: CameraCommandMessage & { actorId?: string }) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('cameraId is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    if (typeof payload.body.aiHdEnabled !== 'boolean') {
      throw new BadRequestException('aiHdEnabled (boolean) is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : 'system';
    return this.cameras.setStreamPolicy(
      tenantId,
      payload.id,
      payload.body as { aiHdEnabled: boolean },
      actorId,
    );
  }

  async sitesList(payload: SiteCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const data = await this.sites.list(tenantId);
    const scope = await this.resolveScopedTopologyView(tenantId, payload.authContext);
    if (!scope) {
      return data;
    }

    // Scoped views are derived from camera access. That means newly created sites with no cameras
    // would otherwise disappear from the list, even for users who can manage sites. Keep scope
    // filtering for sites with cameras, but always include "empty" sites (no cameras registered).
    const registry = await this.cameras.registry(tenantId);
    const siteIdsWithCameras = new Set(
      (registry.items ?? [])
        .map((camera) => (typeof camera.site === 'string' ? camera.site.trim() : ''))
        .filter(Boolean),
    );
    return {
      ...data,
      data: (data.data ?? []).filter((site: { id?: string }) =>
        site.id ? scope.siteIds.has(site.id) || !siteIdsWithCameras.has(site.id) : false,
      ),
    };
  }

  async sitesUpsert(payload: SiteCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.sites.upsert(payload.body, tenantId);
  }

  async sitesDelete(payload: SiteCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.sites.delete(payload.id, tenantId);
  }

  async zonesList(payload: ZoneCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const data = await this.zones.list(tenantId);
    const scope = await this.resolveScopedTopologyView(tenantId, payload.authContext);
    if (!scope) {
      return data;
    }

    const registry = await this.cameras.registry(tenantId);
    const zoneIdsWithCameras = new Set(
      (registry.items ?? [])
        .map((camera) => (typeof camera.zoneId === 'string' ? camera.zoneId.trim() : ''))
        .filter(Boolean),
    );
    return data.filter(
      (zone) =>
        scope.zoneIds.has(zone.id) ||
        scope.agentIds.has(zone.floorId) ||
        !zoneIdsWithCameras.has(zone.id),
    );
  }

  async zonesUpsert(payload: ZoneCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.zones.upsert(payload.body, tenantId);
  }

  async zonesDelete(payload: ZoneCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.zones.delete(payload.id, tenantId);
  }

  async topologySyncSnapshot(payload: TopologySyncMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.topologySync.getSnapshot(tenantId);
  }

  async topologySyncChanges(payload: TopologySyncMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const entityTypes = this.normalizeTopologySyncEntityTypes(payload.entityTypes);
    return this.topologySync.listChanges(tenantId, payload.after, payload.limit, entityTypes);
  }

  async serviceClientRegistryList(payload: InternalMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    await this.backfillServiceClientsFromKnownRecords(tenantId);
    const rows = (await this.serviceClientRegistryModel
      .find({ tenantId })
      .sort({ updatedAt: -1, clientId: 1 })
      .lean()
      .exec()) as ServiceClientRegistryEntity[];
    return {
      data: await Promise.all(rows.map((row) => this.toServiceClientView(tenantId, row))),
    };
  }

  async serviceClientRegistryGet(payload: ServiceClientRegistryMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = this.requireServiceClientId(payload.clientId);
    const row = await this.backfillServiceClientRegistryEntry(tenantId, clientId);
    if (!row) {
      throw new NotFoundException('service client not found');
    }
    return {
      data: await this.toServiceClientView(tenantId, row),
    };
  }

  async serviceClientRegistryCreate(payload: ServiceClientRegistryMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = this.requireServiceClientId(payload.clientId);
    const backfilled = await this.backfillServiceClientRegistryEntry(tenantId, clientId);
    if (backfilled) {
      throw new ConflictException('service client already exists');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }

    const now = new Date();
    const row = (await this.serviceClientRegistryModel.create({
      tenantId,
      clientId,
      displayName: this.normalizeOptionalString(payload.body.displayName) ?? clientId,
      description: this.normalizeOptionalString(payload.body.description),
      vendor: this.normalizeOptionalString(payload.body.vendor),
      owner: this.normalizeOptionalString(payload.body.owner),
      contactEmail: this.normalizeOptionalString(payload.body.contactEmail),
      environment: this.normalizeOptionalString(payload.body.environment),
      requestedPurposes: this.normalizeRequestedPurposes(payload.body),
      permissionModel: 'scoped_runtime_bundle_v2',
      adminStatus: this.normalizeAdminStatus(payload.body.adminStatus),
      createdBy: this.normalizeOptionalString(payload.actorId) ?? 'system',
      updatedBy: this.normalizeOptionalString(payload.actorId) ?? 'system',
      lastBootstrapIssuedAt: this.parseDateLike(payload.body.lastBootstrapIssuedAt) ?? undefined,
    })) as ServiceClientRegistryEntity;

    await this.policyAudit.record({
      tenantId,
      actorId: this.normalizeOptionalString(payload.actorId) ?? 'system',
      action: 'service-client.registry.create',
      decision: 'allow',
      context: {
        clientId,
        createdAt: now.toISOString(),
      },
    });

    await this.serviceClients.ensureRuntimePermissionsForClient(tenantId, clientId);

    return {
      data: await this.toServiceClientView(tenantId, row),
    };
  }

  async serviceClientRegistryUpdate(payload: ServiceClientRegistryMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = this.requireServiceClientId(payload.clientId);
    const row = await this.backfillServiceClientRegistryEntry(tenantId, clientId);
    if (!row) {
      throw new NotFoundException('service client not found');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const providedClientId = this.normalizeOptionalString(payload.body.clientId);
    if (providedClientId && providedClientId !== clientId) {
      throw new BadRequestException('clientId is immutable');
    }

    const patch: Record<string, unknown> = {
      updatedBy: this.normalizeOptionalString(payload.actorId) ?? 'system',
    };
    for (const key of [
      'displayName',
      'description',
      'vendor',
      'owner',
      'contactEmail',
      'environment',
    ] as const) {
      const value = this.normalizeOptionalString(payload.body[key]);
      if (value !== undefined) {
        patch[key] = value;
      }
    }
    const requestedPurposes = this.normalizeRequestedPurposes(payload.body.requestedPurposes);
    if (payload.body.requestedPurposes !== undefined) {
      patch.requestedPurposes = requestedPurposes;
    }
    if (Object.prototype.hasOwnProperty.call(payload.body, 'permissionModel')) {
      patch.permissionModel = this.normalizePermissionModel(
        payload.body.permissionModel,
        row.permissionModel ?? 'legacy_full_runtime_bundle_v1',
      );
    }
    const adminStatus = this.normalizeAdminStatus(payload.body.adminStatus);
    if (payload.body.adminStatus !== undefined) {
      patch.adminStatus = adminStatus;
    }
    const lastBootstrapIssuedAt = this.parseDateLike(payload.body.lastBootstrapIssuedAt);
    if (payload.body.lastBootstrapIssuedAt !== undefined) {
      patch.lastBootstrapIssuedAt = lastBootstrapIssuedAt;
    }

    const updated = (await this.serviceClientRegistryModel
      .findOneAndUpdate({ tenantId, clientId }, { $set: patch }, { new: true })
      .lean()
      .exec()) as ServiceClientRegistryEntity | null;
    if (!updated) {
      throw new NotFoundException('service client not found');
    }

    await this.policyAudit.record({
      tenantId,
      actorId: this.normalizeOptionalString(payload.actorId) ?? 'system',
      action: 'service-client.registry.update',
      decision: 'allow',
      context: {
        clientId,
        updatedFields: Object.keys(patch).filter((key) => key !== 'updatedBy'),
      },
    });

    return {
      data: await this.toServiceClientView(tenantId, updated),
    };
  }

  async serviceClientCertificatesList(payload: ServiceClientRegistryMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = this.requireServiceClientId(payload.clientId);
    const row = await this.backfillServiceClientRegistryEntry(tenantId, clientId);
    if (!row) {
      throw new NotFoundException('service client not found');
    }
    return this.serviceClients.listCertificates(tenantId, clientId);
  }

  async serviceClientCertificateRevokeActive(payload: ServiceClientRegistryMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = this.requireServiceClientId(payload.clientId);
    const row = await this.backfillServiceClientRegistryEntry(tenantId, clientId);
    if (!row) {
      throw new NotFoundException('service client not found');
    }

    const active = await this.findActiveServiceClientCertificate(tenantId, clientId);
    if (!active?.serial) {
      throw new NotFoundException('active certificate not found');
    }

    const revoked = await this.serviceClients.revokeActiveCertificate(
      tenantId,
      clientId,
      payload.actorId ?? 'system',
    );
    await this.policyAudit.record({
      tenantId,
      actorId: this.normalizeOptionalString(payload.actorId) ?? 'system',
      action: 'service-client.certificate.revoke-active',
      decision: 'allow',
      context: {
        clientId,
        serial: active.serial,
      },
    });

    return revoked;
  }

  async integrationSubscriptionGet(payload: IntegrationSubscriptionMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = typeof payload.clientId === 'string' ? payload.clientId.trim() : '';
    const domain = this.normalizeIntegrationDomain(payload.domain);
    if (!clientId) {
      throw new BadRequestException('clientId is required');
    }
    if (domain === 'watchlist') {
      return this.integrationSubscriptions.getWatchlistConfig(tenantId, clientId);
    }
    return this.integrationSubscriptions.get(tenantId, clientId, domain);
  }

  async integrationSubscriptionActive(payload: IntegrationSubscriptionMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const domain = this.normalizeIntegrationDomain(payload.domain);
    return this.integrationSubscriptions.getActive(tenantId, domain);
  }

  async integrationSubscriptionUpsert(payload: IntegrationSubscriptionMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const clientId = typeof payload.clientId === 'string' ? payload.clientId.trim() : '';
    const domain = this.normalizeIntegrationDomain(payload.domain);
    if (!clientId) {
      throw new BadRequestException('clientId is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    if (domain === 'watchlist') {
      return this.integrationSubscriptions.upsertWatchlistConfig(tenantId, clientId, payload.body);
    }
    return this.integrationSubscriptions.upsert(tenantId, clientId, domain, payload.body);
  }

  private async ensureServiceClientRegistryEntry(tenantId: string, clientId: string) {
    const backfilled = await this.backfillServiceClientRegistryEntry(tenantId, clientId);
    if (backfilled) {
      return backfilled;
    }
    return null;
  }

  private async backfillServiceClientsFromKnownRecords(tenantId: string) {
    const [certificateClientIds, bootstrapClientIds, watchlistClientIds] = await Promise.all([
      this.serviceClientCertificateModel.distinct('clientId', { tenantId }).exec(),
      this.serviceClientBootstrapTokenModel.distinct('clientId', { tenantId }).exec(),
      this.integrationSubscriptions.listClientIds(tenantId),
    ]);
    const clientIds = Array.from(
      new Set(
        [...certificateClientIds, ...bootstrapClientIds, ...watchlistClientIds]
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter(Boolean),
      ),
    );
    await Promise.all(
      clientIds.map((clientId) => this.backfillServiceClientRegistryEntry(tenantId, clientId)),
    );
  }

  private async backfillServiceClientRegistryEntry(tenantId: string, clientId: string) {
    const normalizedTenantId = tenantId.trim();
    const normalizedClientId = clientId.trim();
    if (!normalizedTenantId || !normalizedClientId) {
      throw new BadRequestException('tenantId and clientId are required');
    }

    const existing = (await this.serviceClientRegistryModel
      .findOne({ tenantId: normalizedTenantId, clientId: normalizedClientId })
      .lean()
      .exec()) as ServiceClientRegistryEntity | null;
    const latestCertificate = await this.findLatestServiceClientCertificate(
      normalizedTenantId,
      normalizedClientId,
    );
    const latestBootstrapToken = await this.findLatestBootstrapToken(
      normalizedTenantId,
      normalizedClientId,
    );
    const watchlistConfig = await this.integrationSubscriptions.getWatchlistConfig(
      normalizedTenantId,
      normalizedClientId,
    );

    if (!existing && !latestCertificate && !latestBootstrapToken && !watchlistConfig.data) {
      return null;
    }

    if (!existing) {
      await this.serviceClientRegistryModel.create({
        tenantId: normalizedTenantId,
        clientId: normalizedClientId,
        displayName: normalizedClientId,
        requestedPurposes: watchlistConfig.data ? ['watchlist_sync'] : [],
        permissionModel: 'legacy_full_runtime_bundle_v1',
        adminStatus: 'active',
        createdBy:
          typeof latestBootstrapToken?.issuedBy === 'string' && latestBootstrapToken.issuedBy.trim()
            ? latestBootstrapToken.issuedBy.trim()
            : 'system',
        updatedBy:
          typeof latestBootstrapToken?.issuedBy === 'string' && latestBootstrapToken.issuedBy.trim()
            ? latestBootstrapToken.issuedBy.trim()
            : 'system',
        lastBootstrapIssuedAt: latestBootstrapToken?.createdAt,
      });
      return (await this.serviceClientRegistryModel
        .findOne({ tenantId: normalizedTenantId, clientId: normalizedClientId })
        .lean()
        .exec()) as ServiceClientRegistryEntity | null;
    }

    const requestedPurposes = this.mergeRequestedPurposes(
      existing.requestedPurposes,
      Boolean(watchlistConfig.data),
    );
    const patch: Record<string, unknown> = {};
    if (!existing.displayName?.trim()) {
      patch.displayName = normalizedClientId;
    }
    if (
      requestedPurposes.length !== (existing.requestedPurposes?.length ?? 0) ||
      requestedPurposes.some((value, index) => value !== existing.requestedPurposes?.[index])
    ) {
      patch.requestedPurposes = requestedPurposes;
    }
    if (!existing.adminStatus) {
      patch.adminStatus = 'active';
    }
    if (!existing.permissionModel) {
      patch.permissionModel = 'legacy_full_runtime_bundle_v1';
    }
    if (!existing.lastBootstrapIssuedAt && latestBootstrapToken?.createdAt) {
      patch.lastBootstrapIssuedAt = latestBootstrapToken.createdAt;
    }
    if (Object.keys(patch).length > 0) {
      await this.serviceClientRegistryModel
        .updateOne({ tenantId: normalizedTenantId, clientId: normalizedClientId }, { $set: patch })
        .exec();
    }

    return (await this.serviceClientRegistryModel
      .findOne({ tenantId: normalizedTenantId, clientId: normalizedClientId })
      .lean()
      .exec()) as ServiceClientRegistryEntity | null;
  }

  private async findLatestServiceClientCertificate(tenantId: string, clientId: string) {
    return (await this.serviceClientCertificateModel
      .findOne({ tenantId, clientId })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientCertificateEntity | null;
  }

  private async findLatestBootstrapToken(tenantId: string, clientId: string) {
    return (await this.serviceClientBootstrapTokenModel
      .findOne({ tenantId, clientId })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientBootstrapTokenRecord | null;
  }

  private async findIssuableBootstrapToken(tenantId: string, clientId: string) {
    const now = new Date();
    return (await this.serviceClientBootstrapTokenModel
      .findOne({
        tenantId,
        clientId,
        consumedAt: { $exists: false },
        invalidatedAt: { $exists: false },
        expiresAt: { $gt: now },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientBootstrapTokenRecord | null;
  }

  private async findActiveServiceClientCertificate(tenantId: string, clientId: string) {
    const now = new Date();
    return (await this.serviceClientCertificateModel
      .findOne({
        tenantId,
        clientId,
        revokedAt: { $exists: false },
        validTo: { $gt: now },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientCertificateEntity | null;
  }

  private async listServiceClientCertificates(tenantId: string, clientId: string) {
    return this.serviceClients.listCertificates(tenantId, clientId);
  }

  private async toServiceClientView(
    tenantId: string,
    row: ServiceClientRegistryEntity,
  ): Promise<ServiceClientRegistryEntry> {
    const normalizedTenantId = tenantId.trim();
    const clientId = row.clientId.trim();
    const requestedPurposes = this.normalizeRequestedPurposes(row.requestedPurposes);
    const permissionModel = this.resolvePermissionModelDescriptor(row.permissionModel);
    const requestedCapabilities = requestedPurposes.map(
      (purpose) => SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP[purpose],
    );
    const effectiveRuntimePermissions =
      permissionModel.code === 'legacy_full_runtime_bundle_v1'
        ? [...SERVICE_CLIENT_RUNTIME_PERMISSION_KEYS]
        : [...requestedCapabilities];
    const [activeCertificate, latestCertificate, issuableBootstrapToken, latestBootstrapToken] =
      await Promise.all([
        this.findActiveServiceClientCertificate(normalizedTenantId, clientId),
        this.findLatestServiceClientCertificate(normalizedTenantId, clientId),
        this.findIssuableBootstrapToken(normalizedTenantId, clientId),
        this.findLatestBootstrapToken(normalizedTenantId, clientId),
      ]);
    const watchlistEnabled = Boolean(
      (await this.integrationSubscriptions.getWatchlistConfig(normalizedTenantId, clientId)).data
        ?.enabled,
    );
    const certificateSummary = this.toCertificateSummary(
      activeCertificate ?? latestCertificate,
      activeCertificate ? 'active' : this.resolveCertificateStatus(latestCertificate),
    );
    return {
      tenantId: normalizedTenantId,
      clientId,
      displayName: row.displayName?.trim() || clientId,
      description: this.normalizeOptionalString(row.description),
      vendor: this.normalizeOptionalString(row.vendor),
      owner: this.normalizeOptionalString(row.owner),
      contactEmail: this.normalizeOptionalString(row.contactEmail),
      environment: this.normalizeOptionalString(row.environment),
      requestedPurposes,
      requestedCapabilities,
      adminStatus: this.normalizeAdminStatus(row.adminStatus),
      createdAt: this.toIsoString((row as { createdAt?: Date }).createdAt),
      createdBy: this.normalizeOptionalString(row.createdBy),
      updatedAt: this.toIsoString((row as { updatedAt?: Date }).updatedAt),
      updatedBy: this.normalizeOptionalString(row.updatedBy),
      lastBootstrapIssuedAt: this.toIsoString(
        row.lastBootstrapIssuedAt ?? latestBootstrapToken?.createdAt,
      ),
      onboardingState: this.resolveOnboardingState({
        activeCertificate,
        latestCertificate,
        bootstrapToken: issuableBootstrapToken,
      }),
      permissionModel: permissionModel.code,
      permissionModelLabel: permissionModel.label,
      permissionModelState: permissionModel.state,
      capabilitiesEnforced: permissionModel.capabilitiesEnforced,
      grantedRuntimePermissions: effectiveRuntimePermissions,
      effectiveRuntimePermissions,
      certificateSummary,
      watchlistSyncEnabled: watchlistEnabled,
    };
  }

  private resolveOnboardingState(input: {
    activeCertificate: ServiceClientCertificateEntity | null;
    latestCertificate: ServiceClientCertificateEntity | null;
    bootstrapToken: ServiceClientBootstrapTokenRecord | null;
  }): ServiceClientOnboardingState {
    if (input.activeCertificate) {
      return 'certificate_active';
    }
    if (input.bootstrapToken) {
      return 'bootstrap_issued';
    }
    if (!input.latestCertificate) {
      return 'not_onboarded';
    }
    if (input.latestCertificate.revokedAt) {
      return 'certificate_revoked';
    }
    if (input.latestCertificate.validTo.getTime() <= Date.now()) {
      return 'certificate_expired';
    }
    return 'not_onboarded';
  }

  private resolveCertificateStatus(
    certificate: ServiceClientCertificateEntity | null,
  ): ServiceClientCertificateStatus | undefined {
    if (!certificate) {
      return undefined;
    }
    if (certificate.revokedAt) {
      return 'revoked';
    }
    if (certificate.validTo.getTime() <= Date.now()) {
      return 'expired';
    }
    return 'active';
  }

  private toCertificateSummary(
    certificate: ServiceClientCertificateEntity | null,
    status?: ServiceClientCertificateStatus,
  ): ServiceClientRegistryEntry['certificateSummary'] {
    if (!certificate || !status) {
      return null;
    }
    return {
      clientId: certificate.clientId,
      serial: certificate.serial,
      issuer: certificate.issuer,
      validFrom: this.toIsoString(certificate.validFrom) ?? '',
      validTo: this.toIsoString(certificate.validTo) ?? '',
      fingerprint: certificate.fingerprint,
      csrFingerprint: certificate.csrFingerprint,
      publicKeyFingerprint: certificate.publicKeyFingerprint,
      revokedAt: this.toIsoString(certificate.revokedAt),
      status,
    };
  }

  private mergeRequestedPurposes(existing: string[] | undefined, includeWatchlistPurpose: boolean) {
    const purposes = this.normalizeRequestedPurposes(existing);
    if (includeWatchlistPurpose && !purposes.includes('watchlist_sync')) {
      purposes.push('watchlist_sync');
    }
    return purposes;
  }

  private normalizeRequestedPurposes(raw: unknown): ServiceClientRequestedPurpose[] {
    const allowed = new Set<ServiceClientRequestedPurpose>([
      'alerts_ingest',
      'recordings_ingest',
      'lpr_recognitions_ingest',
      'watchlist_sync',
      'topology_sync',
      'calibration_readiness',
      'ai_rule_measurements_ingest',
      'forensics_callbacks',
      'self_cert_rotation',
    ]);
    const values = Array.isArray(raw)
      ? raw
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter((value): value is ServiceClientRequestedPurpose =>
            allowed.has(value as ServiceClientRequestedPurpose),
          )
      : raw && typeof raw === 'object'
        ? [
            ...(((raw as { requestedPurposes?: unknown[] }).requestedPurposes ?? []) as unknown[]),
            ...(((raw as { requestedCapabilities?: unknown[] }).requestedCapabilities ??
              []) as unknown[]),
          ]
            .map((value) => (typeof value === 'string' ? value.trim() : ''))
            .filter((value): value is ServiceClientRequestedPurpose =>
              allowed.has(value as ServiceClientRequestedPurpose),
            )
        : [];
    return Array.from(new Set(values));
  }

  private normalizePermissionModel(
    raw: unknown,
    fallback: ServiceClientPermissionModel,
  ): ServiceClientPermissionModel {
    if (
      raw === 'legacy_full_runtime_bundle_v1' ||
      raw === 'standard_runtime_permission_bundle_v1'
    ) {
      return 'legacy_full_runtime_bundle_v1';
    }
    if (raw === 'scoped_runtime_bundle_v2') {
      return 'scoped_runtime_bundle_v2';
    }
    return fallback;
  }

  private resolvePermissionModelDescriptor(raw: unknown) {
    const code = this.normalizePermissionModel(raw, 'legacy_full_runtime_bundle_v1');
    return SERVICE_CLIENT_PERMISSION_MODELS[code];
  }

  private normalizeAdminStatus(raw: unknown): ServiceClientAdminStatus {
    return raw === 'bootstrap_blocked' ? 'bootstrap_blocked' : 'active';
  }

  private normalizeOptionalString(raw: unknown) {
    if (typeof raw !== 'string') {
      return undefined;
    }
    const value = raw.trim();
    return value || undefined;
  }

  private parseDateLike(raw: unknown) {
    if (!raw) {
      return undefined;
    }
    const value = raw instanceof Date ? raw : new Date(String(raw));
    return Number.isFinite(value.getTime()) ? value : undefined;
  }

  private toIsoString(value?: Date | string | null) {
    if (!value) {
      return undefined;
    }
    if (typeof value === 'string') {
      return value;
    }
    return value.toISOString();
  }

  async polygonsList(payload: PolygonMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    return this.polygons.list(tenantId, payload.cameraId);
  }

  async polygonsReplace(payload: PolygonMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    const rois = Array.isArray(payload?.rois) ? payload.rois : [];
    return this.polygons.replace(tenantId, payload.cameraId, rois);
  }

  async polygonsUpsert(payload: PolygonMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    if (!payload?.payload || typeof payload.payload !== 'object') {
      throw new BadRequestException('payload is required');
    }
    return this.polygons.saveOne(tenantId, payload.cameraId, payload.payload);
  }

  async polygonsDelete(payload: PolygonMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    return this.polygons.remove(tenantId, payload.cameraId, payload.id);
  }

  async cameraCalibrationGet(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    return this.cameraCalibrations.getForCamera(tenantId, registryId);
  }

  async cameraCalibrationSaveDraft(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.cameraCalibrations.saveDraft(tenantId, registryId, payload.body, {
      actorId: payload.actorId,
    });
  }

  async cameraCalibrationPublish(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    return this.cameraCalibrations.publishDraft(tenantId, registryId, {
      actorId: payload.actorId,
    });
  }

  async cameraCalibrationDelete(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    return this.cameraCalibrations.deletePublished(tenantId, registryId, {
      actorId: payload.actorId,
    });
  }

  async cameraCalibrationFrameCreate(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.cameraCalibrationFrames.create(tenantId, registryId, payload.body, {
      actorId: payload.actorId,
    });
  }

  async cameraCalibrationFrameGet(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    return this.cameraCalibrationFrames.get(tenantId, registryId, payload.frameId);
  }

  async cameraCalibrationFrameImage(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    return this.cameraCalibrationFrames.getImage(tenantId, registryId, payload.frameId);
  }

  async cameraCalibrationReadinessIngest(payload: CameraCalibrationReadinessMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.cameraCalibrationReadiness.ingest(tenantId, payload.body);
  }

  async cameraCalibrationReadinessGet(payload: CameraCalibrationReadinessMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    return this.cameraCalibrationReadiness.getForCamera(tenantId, registryId);
  }

  async aiRuleCriteriaList(payload: AiRuleCriteriaMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    const calibrationVersion = this.readOptionalPositiveInteger(
      payload.calibrationVersion ?? payload.query?.calibrationVersion,
      'calibrationVersion',
    );
    return this.aiRuleCriteria.list(tenantId, registryId, calibrationVersion);
  }

  async aiRuleCriteriaActivate(payload: AiRuleCriteriaMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.aiRuleCriteria.activateRevision(tenantId, registryId, payload.body, {
      actorId: payload.actorId,
    });
  }

  async aiRuleCriteriaActiveForCalibration(payload: AiRuleCriteriaMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    const calibrationVersion = this.readRequiredPositiveInteger(
      payload.calibrationVersion ??
        payload.query?.calibrationVersion ??
        payload.body?.calibrationVersion,
      'calibrationVersion',
    );
    return this.aiRuleCriteria.getActiveForCalibration(tenantId, registryId, calibrationVersion);
  }

  async aiRuleMeasurementsValidate(payload: AiRuleMeasurementMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.aiRuleCriteria.validateMeasurementIngest(tenantId, payload.body);
  }

  async featuresList(payload: FeatureMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.features.list(tenantId);
  }

  async featuresCreate(payload: FeatureMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.payload || typeof payload.payload !== 'object') {
      throw new BadRequestException('payload is required');
    }
    return this.features.create(tenantId, payload.payload);
  }

  async featuresDelete(payload: FeatureMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.features.delete(tenantId, payload.id);
  }

  async dashboardSnapshot(payload: DashboardMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const auth = this.parsePermissionScopeAuthContext(payload.authContext);
    const allowedCameraIds = auth ? await this.resolveAllowedCameraIds(tenantId, auth) : undefined;
    return this.dashboard.getSnapshot(tenantId, allowedCameraIds);
  }

  async dashboardHistory(payload: DashboardMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const auth = this.parsePermissionScopeAuthContext(payload.authContext);
    const allowedCameraIds = auth ? await this.resolveAllowedCameraIds(tenantId, auth) : undefined;
    return this.dashboard.getHistory(tenantId, allowedCameraIds);
  }

  async dashboardEvents(payload: DashboardMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const auth = this.parsePermissionScopeAuthContext(payload.authContext);
    const allowedCameraIds = auth ? await this.resolveAllowedCameraIds(tenantId, auth) : undefined;
    return this.dashboard.snapshotStream(tenantId, allowedCameraIds);
  }

  async liveCameras(payload: LiveCamerasMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const siteId = this.normalizeOptionalString(payload.siteId);
    const auth = this.parsePermissionScopeAuthContext(payload.authContext);
    const data = await this.liveState.list(tenantId);
    const filterBySite = <T extends { site?: string }>(items: T[]) =>
      siteId ? items.filter((camera) => camera.site?.trim() === siteId) : items;
    if (!auth || !data.length) {
      return filterBySite(data);
    }
    const allowedCameraIds = await this.iam.resolveAllowedCameraIdsForPermission({
      tenantId,
      principalType: auth.principalType,
      principalIds: auth.principalIds,
      permissionId: auth.permissionId,
      sourceIp: auth.sourceIp,
      cameras: data.flatMap((camera) =>
        this.toPermissionScopeCameras(
          {
            id: camera.id,
            cameraId: camera.cameraId,
            siteId: camera.site,
            zoneId: camera.zoneId,
          },
          auth.principalType,
        ),
      ),
    });
    return filterBySite(
      data.filter((camera) =>
        this.hasAllowedCameraAccess(allowedCameraIds, camera.id, camera.cameraId),
      ),
    );
  }

  async liveHd(payload: LiveHdMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.agentId) {
      throw new BadRequestException('agentId is required');
    }
    if (!payload?.cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    if (typeof payload.hdForward !== 'boolean') {
      throw new BadRequestException('hdForward is required');
    }
    return this.liveState.liveHd({
      tenantId,
      agentId: payload.agentId,
      cameraId: payload.cameraId,
      hdForward: payload.hdForward,
      ttlSec: payload.ttlSec,
      reason: payload.reason,
    });
  }

  async liveStateUpsert(payload: LiveStateMessage) {
    requireInternalServiceToken(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.liveState.upsert(payload.body as never);
  }

  async iamPermissionsList(payload: IamMessage) {
    requireInternalServiceToken(payload);
    this.requireTenant(payload);
    return this.iam.listPermissions();
  }

  async iamPermissionsUpsert(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.upsertPermission(payload.body, tenantId, actorId);
  }

  async iamPermissionsDelete(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id || !payload.id.trim()) {
      throw new BadRequestException('id is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.deletePermission(payload.id, tenantId, actorId);
  }

  async iamPermissionsResolve(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const principalId =
      typeof payload?.body?.principalId === 'string' ? payload.body.principalId : '';
    const principalType =
      typeof payload?.body?.principalType === 'string' ? payload.body.principalType : 'user';
    if (!principalId.trim()) {
      throw new BadRequestException('principalId is required');
    }
    await this.ensureServiceClientRuntimePermissionsForPrincipal(
      tenantId,
      principalType,
      principalId,
    );
    const context = this.parsePermissionResolveContext(payload?.body?.context);
    return this.iam.resolvePrincipalPermissions(
      tenantId,
      principalId,
      principalType,
      context,
      this.readRequestId(payload),
    );
  }

  async iamPermissionsResolveAnyScope(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const principalId =
      typeof payload?.body?.principalId === 'string' ? payload.body.principalId.trim() : '';
    const principalTypeRaw =
      typeof payload?.body?.principalType === 'string'
        ? payload.body.principalType.trim().toLowerCase()
        : 'user';
    const principalType =
      principalTypeRaw === 'client' || principalTypeRaw === 'device' ? principalTypeRaw : 'user';
    if (!principalId) {
      throw new BadRequestException('principalId is required');
    }
    await this.ensureServiceClientRuntimePermissionsForPrincipal(
      tenantId,
      principalType,
      principalId,
    );
    const requiredPermissions = Array.isArray(payload?.body?.requiredPermissions)
      ? payload.body.requiredPermissions
          .map((value) => (typeof value === 'string' ? value.trim().toLowerCase() : ''))
          .filter(Boolean)
      : [];
    if (!requiredPermissions.length) {
      throw new BadRequestException('requiredPermissions is required');
    }
    const sourceIp =
      typeof payload?.body?.sourceIp === 'string' && payload.body.sourceIp.trim()
        ? payload.body.sourceIp.trim()
        : undefined;
    const allowed = await this.iam.hasPrincipalPermissionInAnyScope({
      tenantId,
      principalType,
      principalId,
      requiredPermissions,
      sourceIp,
      requestId: this.readRequestId(payload),
    });
    return { data: allowed };
  }

  async iamPermissionsResolveAllowedInAnyScope(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const principalId =
      typeof payload?.body?.principalId === 'string' ? payload.body.principalId.trim() : '';
    const principalTypeRaw =
      typeof payload?.body?.principalType === 'string'
        ? payload.body.principalType.trim().toLowerCase()
        : 'user';
    const principalType =
      principalTypeRaw === 'client' || principalTypeRaw === 'device' ? principalTypeRaw : 'user';
    if (!principalId) {
      throw new BadRequestException('principalId is required');
    }
    await this.ensureServiceClientRuntimePermissionsForPrincipal(
      tenantId,
      principalType,
      principalId,
    );
    const requiredPermissions = Array.isArray(payload?.body?.requiredPermissions)
      ? payload.body.requiredPermissions
          .map((value) => (typeof value === 'string' ? value.trim().toLowerCase() : ''))
          .filter(Boolean)
      : [];
    if (!requiredPermissions.length) {
      throw new BadRequestException('requiredPermissions is required');
    }
    const sourceIp =
      typeof payload?.body?.sourceIp === 'string' && payload.body.sourceIp.trim()
        ? payload.body.sourceIp.trim()
        : undefined;
    return this.iam.resolvePrincipalPermissionsInAnyScope({
      tenantId,
      principalType,
      principalId,
      requiredPermissions,
      sourceIp,
      requestId: this.readRequestId(payload),
    });
  }

  async iamAllowedCamerasResolve(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const requestId = this.readRequestId(payload);
    const startedAt = process.hrtime.bigint();
    let registryReadMs = 0;
    let permissionResolveMs = 0;
    const auth = this.parsePermissionScopeAuthContext(payload?.body as PermissionScopeAuthContext);
    if (!auth) {
      throw new BadRequestException('principalType, principalIds, and permissionId are required');
    }
    const { allowedCameraIds, registryItems } = await this.resolveAllowedCameraScope(
      tenantId,
      auth,
      requestId,
      (timings) => {
        registryReadMs = timings.registryReadMs;
        permissionResolveMs = timings.permissionResolveMs;
      },
    );
    const expandedCameraIds = new Set<string>();
    const responseExpandStartedAt = process.hrtime.bigint();
    for (const camera of registryItems) {
      if (
        this.hasAllowedCameraAccess(
          allowedCameraIds,
          camera.id,
          typeof camera.cameraId === 'string' ? camera.cameraId : undefined,
        )
      ) {
        if (typeof camera.id === 'string' && camera.id.trim()) {
          expandedCameraIds.add(camera.id);
        }
        if (
          this.shouldIncludeCameraAlias(auth.principalType) &&
          typeof camera.cameraId === 'string' &&
          camera.cameraId.trim()
        ) {
          expandedCameraIds.add(camera.cameraId.trim());
        }
      }
    }
    const responseExpandMs = elapsedDurationMs(responseExpandStartedAt);
    const totalMs = elapsedDurationMs(startedAt);
    if (shouldTrace(totalMs)) {
      log('info', 'iam_allowed_cameras_resolve_complete', {
        requestId,
        tenantId,
        durationMs: totalMs,
        registryReadMs,
        permissionResolveMs,
        responseExpandMs,
        registryItemCount: registryItems.length,
        allowedCameraCount: allowedCameraIds.size,
        expandedCameraCount: expandedCameraIds.size,
      });
    }
    return { data: [...expandedCameraIds] };
  }

  async iamRolesList(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.iam.listRoles(tenantId);
  }

  async iamRolesUpsert(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.upsertRole(payload.body, tenantId, actorId, payload.id);
  }

  async iamRolesSeedBuiltIn(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.seedBuiltInRoles(tenantId, actorId, payload.requestId);
  }

  async iamRolesDelete(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.deleteRole(payload.id, tenantId, actorId);
  }

  async iamRolesMigrateLegacyPermissions(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.migrateLegacyRolePermissions(tenantId, actorId);
  }

  async iamBindingsList(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.iam.listBindings(tenantId);
  }

  async iamBindingsUpsert(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.upsertBinding(payload.body, tenantId, actorId, payload.id);
  }

  async iamBindingsDelete(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    return this.iam.deleteBinding(payload.id, tenantId, actorId);
  }

  async iamAuditList(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const limitRaw = payload?.query?.limit;
    const limit =
      typeof limitRaw === 'number'
        ? limitRaw
        : typeof limitRaw === 'string'
          ? Number(limitRaw)
          : 100;
    return this.policyAudit.list(tenantId, limit);
  }

  async iamAuditRecord(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const actorId = typeof payload.body.actorId === 'string' ? payload.body.actorId.trim() : '';
    const action = typeof payload.body.action === 'string' ? payload.body.action.trim() : '';
    const decision = payload.body.decision;
    if (!actorId) {
      throw new BadRequestException('actorId is required');
    }
    if (!action) {
      throw new BadRequestException('action is required');
    }
    if (decision !== 'allow' && decision !== 'deny') {
      throw new BadRequestException('decision must be allow|deny');
    }
    const reason = typeof payload.body.reason === 'string' ? payload.body.reason.trim() : undefined;
    const context =
      payload.body.context && typeof payload.body.context === 'object'
        ? (payload.body.context as Record<string, unknown>)
        : undefined;

    await this.policyAudit.record({
      tenantId,
      actorId,
      action,
      decision,
      reason,
      context,
      requestId: typeof payload.requestId === 'string' ? payload.requestId.trim() : undefined,
      sourceIp: typeof payload.sourceIp === 'string' ? payload.sourceIp.trim() : undefined,
      userAgent: typeof payload.userAgent === 'string' ? payload.userAgent.trim() : undefined,
      writeSource: typeof payload.writeSource === 'string' ? payload.writeSource.trim() : undefined,
    });

    return { ok: true };
  }

  async iamSessionHistoryList(payload: IamMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const limitRaw = payload?.query?.limit;
    const limit =
      typeof limitRaw === 'number'
        ? limitRaw
        : typeof limitRaw === 'string'
          ? Number(limitRaw)
          : 100;
    const actorId =
      typeof payload?.query?.actorId === 'string' && payload.query.actorId.trim()
        ? payload.query.actorId.trim()
        : undefined;
    return this.policyAudit.listByActions(
      tenantId,
      ['auth.', 'iam.session.', 'iam.revocations.', 'auth.service_client_mtls.', 'device.mtls.'],
      limit,
      actorId,
    );
  }

  async mobileSessionCreate(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.mobileSessions.createSession({
      tenantId,
      principalSub: payload.body.principalSub as string,
      sessionId: payload.body.sessionId as string,
      refreshTokenHash: payload.body.refreshTokenHash as string,
      refreshExpiresAt: payload.body.refreshExpiresAt as string | undefined,
      device: payload.body.device as Record<string, unknown>,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileSessionVerifyRefresh(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.mobileSessions.verifyRefreshSession({
      tenantId,
      sessionId: payload.body.sessionId as string,
      deviceId: payload.body.deviceId as string,
      presentedRefreshTokenHash: payload.body.presentedRefreshTokenHash as string,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileSessionRotateRefresh(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.mobileSessions.rotateRefreshSession({
      tenantId,
      sessionId: payload.body.sessionId as string,
      deviceId: payload.body.deviceId as string,
      nextRefreshTokenHash: payload.body.nextRefreshTokenHash as string,
      refreshExpiresAt: payload.body.refreshExpiresAt as string | undefined,
      accessExpiresAt: payload.body.accessExpiresAt as string | undefined,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileSessionRevoke(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      actorId?: string;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.mobileSessions.revokeSession({
      tenantId,
      sessionId: payload.body.sessionId as string,
      deviceId: payload.body.deviceId as string | undefined,
      actorId: payload.actorId,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileSessionRevokePrincipal(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      actorId?: string;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.mobileSessions.revokeAllSessions({
      tenantId,
      principalSub: payload.body.principalSub as string,
      exceptSessionId: payload.body.exceptSessionId as string | undefined,
      actorId: payload.actorId,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileDevicesList(
    payload: InternalMessage & {
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.listDevices({
      tenantId,
      principalSub: payload.query?.principalSub as string,
      limit: payload.query?.limit,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePushRecipientsList(
    payload: InternalMessage & {
      id?: string;
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.listPushRecipientsForNotification({
      tenantId,
      notificationId: payload.id,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePushDeliveryRequest(
    payload: InternalMessage & {
      id?: string;
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.requestPushDelivery({
      tenantId,
      notificationId: payload.id,
      idempotencyKey: payload.body?.idempotencyKey,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePushDeliveryClaim(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    return this.mobileSessions.claimPushDelivery({
      workerId: payload.body?.workerId as string | undefined,
      leaseSeconds: payload.body?.leaseSeconds,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePushDeliveryComplete(
    payload: InternalMessage & {
      id?: string;
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.completePushDelivery({
      tenantId,
      jobId: payload.id,
      workerId: payload.body?.workerId as string | undefined,
      recipientCount: payload.body?.recipientCount,
      fcmCount: payload.body?.fcmCount,
      apnsCount: payload.body?.apnsCount,
      sentCount: payload.body?.sentCount,
      failedCount: payload.body?.failedCount,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePushDeliveryFail(
    payload: InternalMessage & {
      id?: string;
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.failPushDelivery({
      tenantId,
      jobId: payload.id,
      workerId: payload.body?.workerId as string | undefined,
      reason: payload.body?.reason,
      retryable: payload.body?.retryable,
      retryAfterSeconds: payload.body?.retryAfterSeconds,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileDeviceRegister(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.mobileSessions.registerDevice({
      tenantId,
      principalSub: payload.body.principalSub as string,
      device: payload.body.device as Record<string, unknown>,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileDeviceUnregister(
    payload: InternalMessage & {
      id?: string;
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.unregisterDevice({
      tenantId,
      principalSub: payload.body?.principalSub as string,
      deviceId: payload.id,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePreferenceGet(
    payload: InternalMessage & {
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.getPreference({
      tenantId,
      principalSub: payload.query?.principalSub as string,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePreferenceUpsert(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.upsertPreference({
      tenantId,
      principalSub: payload.body?.principalSub as string,
      selectedSiteId: payload.body?.selectedSiteId,
      selectedFloorId: payload.body?.selectedFloorId,
      notificationPrefs: payload.body?.notificationPrefs,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePinsList(
    payload: InternalMessage & {
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.listPins({
      tenantId,
      principalSub: payload.query?.principalSub as string,
      targetType: payload.query?.targetType,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePinUpsert(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.upsertPin({
      tenantId,
      principalSub: payload.body?.principalSub as string,
      targetType: payload.body?.targetType,
      targetId: payload.body?.targetId,
      displayOrder: payload.body?.displayOrder,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobilePinDelete(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.deletePin({
      tenantId,
      principalSub: payload.body?.principalSub as string,
      targetType: payload.body?.targetType,
      targetId: payload.body?.targetId,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileNotificationsList(
    payload: InternalMessage & {
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.listNotifications({
      tenantId,
      principalSub: payload.query?.principalSub as string,
      limit: payload.query?.limit,
      cursor: payload.query?.cursor,
      unreadOnly: payload.query?.unreadOnly,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileNotificationUpsert(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body || typeof payload.body !== 'object' || Array.isArray(payload.body)) {
      throw new BadRequestException('body is required');
    }

    const body = payload.body;
    this.assertMobileNotificationUpsertFields(body);
    const recipientTenantId = this.requireBoundedString(
      body.recipientTenantId,
      'recipientTenantId',
      128,
    );
    if (recipientTenantId !== tenantId) {
      throw new BadRequestException('recipient tenant does not match notification tenant');
    }

    const principalSub = this.requireBoundedString(body.principalSub, 'principalSub', 256);
    const dedupeKey = this.requireBoundedString(body.dedupeKey, 'dedupeKey', 256);
    const type = this.requireBoundedString(body.type, 'type', 96);
    this.assertMobileNotificationOpaqueValueSafe(dedupeKey, 'dedupeKey');
    if (!/^[a-z][a-z0-9._-]*$/i.test(type)) {
      throw new BadRequestException('type is invalid');
    }
    const title = this.requireBoundedString(body.title, 'title', 160);
    const notificationBody = this.optionalBoundedString(body.body, 'body', 500);
    const resourceType = this.requireMobileNotificationResourceType(body.resourceType);
    const resourceId = this.requireBoundedString(body.resourceId, 'resourceId', 256);
    this.assertMobileNotificationResourceIdSafe(resourceId);
    const expiresAt = this.readMobileNotificationExpiry(body.expiresAt);
    this.assertMobileNotificationTextSafe(title, 'title');
    if (notificationBody) {
      this.assertMobileNotificationTextSafe(notificationBody, 'body');
    }

    const notificationId = `mob_notif_${randomUUID()}`;
    const filter = { tenantId, principalSub, dedupeKey };
    let row: MobileNotificationEntity | null;
    try {
      row = (await this.mobileNotificationModel
        .findOneAndUpdate(
          filter,
          {
            $setOnInsert: {
              tenantId,
              principalSub,
              notificationId,
              type,
              title,
              ...(notificationBody ? { body: notificationBody } : {}),
              resourceType,
              resourceId,
              dedupeKey,
              expiresAt,
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
        .lean()
        .exec()) as MobileNotificationEntity | null;
    } catch (error) {
      const mongoError = error as { code?: number };
      if (mongoError.code !== 11000) {
        throw error;
      }
      row = (await this.mobileNotificationModel
        .findOne(filter)
        .lean()
        .exec()) as MobileNotificationEntity | null;
    }
    if (!row?.notificationId?.trim()) {
      throw new ConflictException('notification upsert did not resolve a row');
    }

    const deduplicated = row.notificationId !== notificationId;
    await this.policyAudit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.notification.upsert',
      decision: 'allow',
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
      writeSource: 'topology-service',
      context: {
        notificationId: row.notificationId,
        resourceType,
        resourceId,
        deduplicated,
      },
    });

    return {
      data: {
        notificationId: row.notificationId,
        type: row.type,
        title: row.title,
        body: row.body,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        deduplicated,
      },
    };
  }

  async mobileNotificationGet(
    payload: InternalMessage & {
      id?: string;
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.getNotification({
      tenantId,
      principalSub: payload.query?.principalSub as string,
      notificationId: payload.id,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileNotificationsRead(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.markNotificationsRead({
      tenantId,
      principalSub: payload.body?.principalSub as string,
      notificationIds: payload.body?.notificationIds,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileRecordingExportRequest(
    payload: InternalMessage & {
      id?: string;
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.requestRecordingExport({
      tenantId,
      principalSub: payload.body?.principalSub as string,
      recordingId: payload.id,
      cameraId: payload.body?.cameraId,
      idempotencyKey: payload.body?.idempotencyKey,
      format: payload.body?.format,
      includeWatermark: payload.body?.includeWatermark,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileRecordingExportGet(
    payload: InternalMessage & {
      id?: string;
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.getRecordingExport({
      tenantId,
      principalSub: payload.query?.principalSub as string,
      recordingId: payload.query?.recordingId as string,
      jobId: payload.id,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileRecordingExportDownload(
    payload: InternalMessage & {
      id?: string;
      query?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.mobileSessions.getRecordingExportDownload({
      tenantId,
      principalSub: payload.query?.principalSub as string,
      recordingId: payload.query?.recordingId as string,
      jobId: payload.id,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileRecordingExportClaim(
    payload: InternalMessage & {
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    return this.mobileSessions.claimRecordingExport({
      workerId: payload.body?.workerId as string,
      leaseSeconds: payload.body?.leaseSeconds,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileRecordingExportComplete(
    payload: InternalMessage & {
      id?: string;
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    return this.mobileSessions.completeRecordingExport({
      tenantId: payload.body?.tenantId as string,
      recordingId: payload.body?.recordingId as string,
      jobId: payload.id,
      workerId: payload.body?.workerId as string,
      exportObjectRef: payload.body?.exportObjectRef,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async mobileRecordingExportFail(
    payload: InternalMessage & {
      id?: string;
      body?: Record<string, unknown>;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    return this.mobileSessions.failRecordingExport({
      tenantId: payload.body?.tenantId as string,
      recordingId: payload.body?.recordingId as string,
      jobId: payload.id,
      workerId: payload.body?.workerId as string,
      reason: payload.body?.reason,
      retryable: payload.body?.retryable,
      retryAfterSeconds: payload.body?.retryAfterSeconds,
      requestId: payload.requestId,
      sourceIp: payload.sourceIp,
      userAgent: payload.userAgent,
    });
  }

  async deviceEnroll(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.enroll(tenantId, payload.body, payload.actorId ?? 'system');
  }

  async deviceList(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const rawLimit = payload?.query?.limit;
    const limit =
      typeof rawLimit === 'number'
        ? rawLimit
        : typeof rawLimit === 'string'
          ? Number(rawLimit)
          : undefined;
    return this.devices.list(tenantId, limit);
  }

  async deviceGet(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    return this.devices.get(tenantId, deviceId);
  }

  async deviceMappingsGet(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    return this.devices.getMappings(tenantId, deviceId);
  }

  async deviceMappingsReplace(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.replaceMappings(
      tenantId,
      deviceId,
      payload.body,
      payload.actorId ?? 'system',
    );
  }

  async deviceMappingsAddAgents(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.addAgentMappings(
      tenantId,
      deviceId,
      payload.body,
      payload.actorId ?? 'system',
    );
  }

  async deviceMappingsAddCameras(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.addCameraMappings(
      tenantId,
      deviceId,
      payload.body,
      payload.actorId ?? 'system',
    );
  }

  async deviceMappingsRemoveAgent(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    const agentId = typeof payload?.body?.agentId === 'string' ? payload.body.agentId.trim() : '';
    if (!deviceId || !agentId) {
      throw new BadRequestException('deviceId and agentId are required');
    }
    return this.devices.removeAgentMapping(
      tenantId,
      deviceId,
      agentId,
      payload.actorId ?? 'system',
    );
  }

  async deviceMappingsRemoveCamera(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    const cameraId =
      typeof payload?.body?.cameraId === 'string' ? payload.body.cameraId.trim() : '';
    if (!deviceId || !cameraId) {
      throw new BadRequestException('deviceId and cameraId are required');
    }
    return this.devices.removeCameraMapping(
      tenantId,
      deviceId,
      cameraId,
      payload.actorId ?? 'system',
    );
  }

  async deviceMappingsResolve(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const agentId =
      typeof payload?.query?.agentId === 'string' ? payload.query.agentId.trim() : undefined;
    const cameraId =
      typeof payload?.query?.cameraId === 'string' ? payload.query.cameraId.trim() : undefined;
    return this.devices.resolveMappings(tenantId, { agentId, cameraId });
  }

  async deviceMappingViolations(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const rawLimit = payload?.query?.limit;
    const limit =
      typeof rawLimit === 'number'
        ? rawLimit
        : typeof rawLimit === 'string'
          ? Number(rawLimit)
          : undefined;
    return this.devices.listMappingViolations(tenantId, limit);
  }

  async deviceMappingConflicts(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.devices.listCameraOwnershipConflicts(tenantId);
  }

  async deviceCsr(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.submitCsr(tenantId, payload.body, payload.actorId ?? 'system');
  }

  async deviceBootstrapTokenIssue(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.issueBootstrapToken(tenantId, payload.body, payload.actorId ?? 'system');
  }

  async deviceBootstrapCert(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.bootstrapCertificate(payload.body, payload.actorId ?? 'bootstrap');
  }

  async deviceRtspPublishAuthorize(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.authorizeRtspPublish(
      tenantId,
      deviceId,
      payload.body,
      payload.actorId ?? deviceId,
    );
  }

  async deviceRtspPublishPaths(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    return this.devices.listRtspPublishPaths(tenantId, deviceId);
  }

  async deviceRotateCert(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.devices.rotateCertificate(tenantId, payload.body, payload.actorId ?? 'system');
  }

  async deviceCertificateRevokeActive(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    return this.devices.revokeActiveCertificate(tenantId, deviceId, payload.actorId ?? 'system');
  }

  async deviceDelete(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    return this.devices.deleteDevice(tenantId, deviceId, payload.actorId ?? 'system');
  }

  async deviceCertificateActive(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    return this.devices.getActiveCertificate(tenantId, deviceId);
  }

  async deviceCertificatesList(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const deviceId = typeof payload.id === 'string' ? payload.id.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    const includeRevokedRaw = payload?.query?.includeRevoked;
    const includeRevoked =
      includeRevokedRaw === undefined ? true : String(includeRevokedRaw).toLowerCase() !== 'false';
    return this.devices.listCertificates(tenantId, deviceId, includeRevoked);
  }

  async deviceCertificateAuthority(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.devices.getCertificateAuthorityBundle(tenantId);
  }

  async serviceClientBootstrapTokenIssue(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const clientId = typeof payload.body.clientId === 'string' ? payload.body.clientId.trim() : '';
    if (!clientId) {
      throw new BadRequestException('clientId is required');
    }
    const registry = await this.ensureServiceClientRegistryEntry(tenantId, clientId);
    if (!registry) {
      throw new NotFoundException('register the client first in /setup/service-clients');
    }
    if (registry?.adminStatus === 'bootstrap_blocked') {
      throw new BadRequestException('service client bootstrap is blocked');
    }
    return this.serviceClients.issueBootstrapToken(
      tenantId,
      payload.body,
      payload.actorId ?? 'system',
    );
  }

  async serviceClientBootstrapCert(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const clientId = typeof payload.body.clientId === 'string' ? payload.body.clientId.trim() : '';
    if (clientId) {
      await this.ensureServiceClientRegistryEntry(tenantId, clientId);
    }
    return this.serviceClients.bootstrapCertificate(payload.body, payload.actorId ?? 'bootstrap');
  }

  async serviceClientRotateCert(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    const clientId = typeof payload.body.clientId === 'string' ? payload.body.clientId.trim() : '';
    if (clientId) {
      await this.ensureServiceClientRegistryEntry(tenantId, clientId);
    }
    return this.serviceClients.rotateCertificate(
      tenantId,
      payload.body,
      payload.actorId ?? 'system',
    );
  }

  async iamRevocationsCreate(payload: RevocationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const body = payload?.body ?? {};
    const expiresAt =
      body.expiresAt === undefined || body.expiresAt === null
        ? undefined
        : new Date(body.expiresAt);
    const revoked = await this.revocations.revoke({
      tenantId,
      sid: body.sid,
      jti: body.jti,
      revokedBy: payload.actorId ?? 'system',
      reason: body.reason,
      expiresAt,
    });
    await this.policyAudit.record({
      tenantId,
      actorId: payload.actorId ?? 'system',
      action: 'iam.revocation.create',
      decision: 'allow',
      context: { sid: body.sid, jti: body.jti, reason: body.reason },
    });
    return revoked;
  }

  async iamRevocationsCheck(payload: RevocationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const body = payload?.body ?? {};
    const revoked = await this.revocations.isRevoked(tenantId, body.sid, body.jti);
    return { revoked };
  }

  async iamRevocationsList(payload: RevocationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.revocations.list(tenantId);
  }

  async legalDocumentsCurrent(payload: LegalMessage) {
    requireInternalServiceToken(payload);
    return this.legal.getCurrentRequiredDocuments(payload.locale);
  }

  async legalAcceptanceStatus(payload: LegalMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.legal.getUserAcceptanceStatus(
      {
        tenantId,
        principalType: payload.principalType ?? 'user',
        principalId: payload.principalId,
        email: payload.email,
      },
      payload.locale,
    );
  }

  async legalAcceptanceAccept(payload: LegalMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.legal.acceptRequiredDocuments(
      {
        tenantId,
        principalType: payload.principalType ?? 'user',
        principalId: payload.principalId,
        email: payload.email,
        ipAddress: payload.sourceIp,
        userAgent: payload.userAgent,
        requestId: this.readRequestId(payload),
        sessionId: payload.sessionId,
      },
      payload.locale,
    );
  }

  async legalAcceptanceAuditList(payload: LegalMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const rawLimit = payload.query?.limit;
    const limit =
      typeof rawLimit === 'number'
        ? rawLimit
        : typeof rawLimit === 'string'
          ? Number(rawLimit)
          : undefined;
    return this.legal.listAcceptanceAudit({
      tenantId,
      principalId:
        typeof payload.query?.principalId === 'string' ? payload.query.principalId : undefined,
      documentType:
        typeof payload.query?.documentType === 'string' ? payload.query.documentType : undefined,
      documentVersion:
        typeof payload.query?.documentVersion === 'string'
          ? payload.query.documentVersion
          : undefined,
      limit,
    });
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private requireServiceClientId(value: string | undefined): string {
    const clientId = typeof value === 'string' ? value.trim() : '';
    if (!clientId) {
      throw new BadRequestException('clientId is required');
    }
    return clientId;
  }

  private requireRegistryId(value: string | undefined): string {
    const registryId = typeof value === 'string' ? value.trim() : '';
    if (!registryId) {
      throw new BadRequestException('registryId is required');
    }
    return registryId;
  }

  private normalizeTopologySyncEntityTypes(value: string[] | string | undefined) {
    const rawValues = Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? value.split(',')
        : [];
    return Array.from(
      new Set(
        rawValues
          .map((item) => item.trim())
          .filter(
            (item): item is 'site' | 'zone' | 'camera' | 'cameraCalibration' =>
              item === 'site' ||
              item === 'zone' ||
              item === 'camera' ||
              item === 'cameraCalibration',
          ),
      ),
    );
  }

  private normalizeIntegrationDomain(value: string | undefined) {
    const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (normalized !== 'watchlist' && normalized !== 'topology' && normalized !== 'forensics') {
      throw new BadRequestException('domain must be one of: watchlist, topology, forensics');
    }
    return normalized as 'watchlist' | 'topology' | 'forensics';
  }

  private parsePermissionResolveContext(value: unknown): PermissionResolveContext | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const record = value as Record<string, unknown>;
    const siteId =
      typeof record.siteId === 'string' && record.siteId.trim() ? record.siteId.trim() : undefined;
    const zoneId =
      typeof record.zoneId === 'string' && record.zoneId.trim() ? record.zoneId.trim() : undefined;
    const cameraId =
      typeof record.cameraId === 'string' && record.cameraId.trim()
        ? record.cameraId.trim()
        : undefined;
    const sourceIp =
      typeof record.sourceIp === 'string' && record.sourceIp.trim()
        ? record.sourceIp.trim()
        : undefined;
    if (!siteId && !zoneId && !cameraId && !sourceIp) return undefined;
    return { siteId, zoneId, cameraId, sourceIp };
  }

  private parsePermissionScopeAuthContext(value: PermissionScopeAuthContext | undefined):
    | {
        principalType: 'user' | 'client' | 'device';
        principalIds: string[];
        permissionId: string;
        sourceIp?: string;
      }
    | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const principalTypeRaw =
      typeof value.principalType === 'string' ? value.principalType.trim().toLowerCase() : 'user';
    const principalType =
      principalTypeRaw === 'client' || principalTypeRaw === 'device' ? principalTypeRaw : 'user';
    const principalIds = Array.from(
      new Set(
        (Array.isArray(value.principalIds) ? value.principalIds : [])
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean),
      ),
    );
    const permissionId =
      typeof value.permissionId === 'string' ? value.permissionId.trim().toLowerCase() : '';
    const sourceIp =
      typeof value.sourceIp === 'string' && value.sourceIp.trim()
        ? value.sourceIp.trim()
        : undefined;

    if (!principalIds.length || !permissionId) {
      return undefined;
    }
    return {
      principalType,
      principalIds,
      permissionId,
      sourceIp,
    };
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    auth: {
      principalType: 'user' | 'client' | 'device';
      principalIds: string[];
      permissionId: string;
      sourceIp?: string;
    },
  ): Promise<Set<string>> {
    const result = await this.resolveAllowedCameraScope(tenantId, auth);
    return result.allowedCameraIds;
  }

  private async resolveAllowedCameraScope(
    tenantId: string,
    auth: {
      principalType: 'user' | 'client' | 'device';
      principalIds: string[];
      permissionId: string;
      sourceIp?: string;
    },
    requestId?: string,
    onTimings?: (timings: { registryReadMs: number; permissionResolveMs: number }) => void,
  ): Promise<{
    allowedCameraIds: Set<string>;
    registryItems: Array<{
      id?: string;
      cameraId?: string;
      site?: string;
      zoneId?: string;
    }>;
  }> {
    const registryStartedAt = process.hrtime.bigint();
    const registry = await this.cameras.registry(tenantId);
    const registryItems = registry.items ?? [];
    const registryReadMs = elapsedDurationMs(registryStartedAt);
    const cameras = registryItems.flatMap((camera) =>
      this.toPermissionScopeCameras(
        {
          id: camera.id,
          cameraId: camera.cameraId,
          siteId: camera.site,
          zoneId: camera.zoneId,
        },
        auth.principalType,
      ),
    );
    const permissionResolveStartedAt = process.hrtime.bigint();
    const allowedCameraIds = await this.iam.resolveAllowedCameraIdsForPermission({
      tenantId,
      principalType: auth.principalType,
      principalIds: auth.principalIds,
      permissionId: auth.permissionId,
      sourceIp: auth.sourceIp,
      cameras,
      requestId,
    });
    onTimings?.({
      registryReadMs,
      permissionResolveMs: elapsedDurationMs(permissionResolveStartedAt),
    });
    return {
      allowedCameraIds,
      registryItems,
    };
  }

  private async resolveScopedTopologyView(
    tenantId: string,
    authContext?: PermissionScopeAuthContext,
  ): Promise<
    | {
        cameraIds: Set<string>;
        agentIds: Set<string>;
        siteIds: Set<string>;
        zoneIds: Set<string>;
      }
    | undefined
  > {
    const auth = this.parsePermissionScopeAuthContext(authContext);
    if (!auth) {
      return undefined;
    }

    const registry = await this.cameras.registry(tenantId);
    const items = registry.items ?? [];
    if (!items.length) {
      return {
        cameraIds: new Set<string>(),
        agentIds: new Set<string>(),
        siteIds: new Set<string>(),
        zoneIds: new Set<string>(),
      };
    }

    const cameraIds = await this.iam.resolveAllowedCameraIdsForPermission({
      tenantId,
      principalType: auth.principalType,
      principalIds: auth.principalIds,
      permissionId: auth.permissionId,
      sourceIp: auth.sourceIp,
      cameras: items.flatMap((camera) =>
        this.toPermissionScopeCameras(
          {
            id: camera.id,
            cameraId: camera.cameraId,
            siteId: camera.site,
            zoneId: camera.zoneId,
          },
          auth.principalType,
        ),
      ),
    });

    const agentIds = new Set<string>();
    const siteIds = new Set<string>();
    const zoneIds = new Set<string>();

    for (const camera of items) {
      if (
        !this.hasAllowedCameraAccess(
          cameraIds,
          camera.id,
          typeof camera.cameraId === 'string' ? camera.cameraId : undefined,
        )
      ) {
        continue;
      }
      if (camera.agentId?.trim()) agentIds.add(camera.agentId.trim());
      if (camera.site?.trim()) siteIds.add(camera.site.trim());
      if (camera.zoneId?.trim()) zoneIds.add(camera.zoneId.trim());
    }

    return {
      cameraIds,
      agentIds,
      siteIds,
      zoneIds,
    };
  }

  private toPermissionScopeCameras(
    camera: {
      id?: string;
      cameraId?: string;
      siteId?: string;
      zoneId?: string;
    },
    principalType: 'user' | 'client' | 'device',
  ) {
    const siteId = camera.siteId?.trim() || undefined;
    const zoneId = camera.zoneId?.trim() || undefined;
    const includeAlias = this.shouldIncludeCameraAlias(principalType);
    const identifiers = Array.from(
      new Set(
        [camera.id, includeAlias ? camera.cameraId : undefined]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    return identifiers.map((cameraId) => ({
      cameraId,
      siteId,
      zoneId,
    }));
  }

  private hasAllowedCameraAccess(
    allowedCameraIds: Set<string>,
    cameraId?: string,
    cameraAlias?: string,
  ) {
    return [cameraId, cameraAlias]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value))
      .some((value) => allowedCameraIds.has(value));
  }

  private shouldIncludeCameraAlias(principalType: 'user' | 'client' | 'device') {
    return principalType !== 'client';
  }

  private async ensureServiceClientRuntimePermissionsForPrincipal(
    tenantId: string,
    principalType: string,
    principalId: string,
  ) {
    if (principalType.trim().toLowerCase() !== 'client') {
      return;
    }
    await this.serviceClients.ensureRuntimePermissionsForClient(tenantId, principalId);
  }

  private readRequestId(payload: { requestId?: string }) {
    const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';
    return requestId || undefined;
  }

  private assertMobileNotificationUpsertFields(body: Record<string, unknown>) {
    const allowedFields = new Set([
      'recipientTenantId',
      'principalSub',
      'dedupeKey',
      'type',
      'title',
      'body',
      'resourceType',
      'resourceId',
      'expiresAt',
    ]);
    const unsupported = Object.keys(body).filter((field) => !allowedFields.has(field));
    if (unsupported.length > 0) {
      throw new BadRequestException(`unsupported notification fields: ${unsupported.join(', ')}`);
    }
  }

  private requireBoundedString(value: unknown, fieldName: string, maxLength: number) {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!normalized) {
      throw new BadRequestException(`${fieldName} is required`);
    }
    if (normalized.length > maxLength || /[\u0000-\u001f\u007f]/.test(normalized)) {
      throw new BadRequestException(`${fieldName} is invalid`);
    }
    return normalized;
  }

  private optionalBoundedString(value: unknown, fieldName: string, maxLength: number) {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    return this.requireBoundedString(value, fieldName, maxLength);
  }

  private requireMobileNotificationResourceType(
    value: unknown,
  ): MobileNotificationEntity['resourceType'] {
    if (
      value !== 'alert' &&
      value !== 'camera' &&
      value !== 'recording' &&
      value !== 'lnpr' &&
      value !== 'site'
    ) {
      throw new BadRequestException('resourceType is invalid');
    }
    return value;
  }

  private readMobileNotificationExpiry(value: unknown) {
    const now = Date.now();
    const expiresAt =
      value === undefined
        ? new Date(now + 30 * 24 * 60 * 60 * 1000)
        : new Date(
            typeof value === 'string' || typeof value === 'number' || value instanceof Date
              ? value
              : Number.NaN,
          );
    const maxExpiry = now + 90 * 24 * 60 * 60 * 1000;
    if (
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= now ||
      expiresAt.getTime() > maxExpiry
    ) {
      throw new BadRequestException('expiresAt must be in the future and within 90 days');
    }
    return expiresAt;
  }

  private assertMobileNotificationResourceIdSafe(resourceId: string) {
    this.assertMobileNotificationOpaqueValueSafe(resourceId, 'resourceId');
  }

  private assertMobileNotificationOpaqueValueSafe(value: string, fieldName: string) {
    if (
      /(?:https?|rtsp|rtsps|gs|s3):\/\//i.test(value) ||
      /\/(?:web-api|api\/media)\//i.test(value)
    ) {
      throw new BadRequestException(`${fieldName} must be an opaque identifier`);
    }
  }

  private assertMobileNotificationTextSafe(value: string, fieldName: string) {
    const containsUrlOrMediaPath =
      /(?:https?|rtsp|rtsps|gs|s3):\/\//i.test(value) || /\/(?:web-api|api\/media)\//i.test(value);
    const containsLabeledPlate =
      /\b(?:license\s+plate|plate)\s*(?:number|no\.?|text|id)?\s*[:=#-]\s*[a-z0-9-]{3,}/i.test(
        value,
      );
    if (containsUrlOrMediaPath || containsLabeledPlate) {
      throw new BadRequestException(`${fieldName} contains forbidden notification data`);
    }
  }

  private readOptionalPositiveInteger(value: unknown, fieldName: string) {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    return this.readRequiredPositiveInteger(value, fieldName);
  }

  private readRequiredPositiveInteger(value: unknown, fieldName: string) {
    const parsed =
      typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new BadRequestException(`${fieldName} must be a positive integer`);
    }
    return parsed;
  }
}
