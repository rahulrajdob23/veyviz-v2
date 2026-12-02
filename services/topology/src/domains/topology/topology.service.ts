import {RuntimeConfigDeviceIdentitySource} from '../../services/runtime-config-device-identity.source';
import {MeasurementConfigDeliveryService} from '../../services/measurement-config-delivery.service';
import {measurementWorkCanonical} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CameraRegistryCursor } from './camera-registry-cursor';
import { TaxonomyFenceService, type TaxonomyMutation } from '../../services/taxonomy-fence.service';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { AiCameraScopeCheckSchema, MeasurementWorkTopologyScopeSchema, MeasurementWorkTopologyProofSchema,
  MeasurementWorkDiscoveryScopeSchema, MeasurementWorkDiscoveryProofSchema,
  CameraMeasurementWorkSnapshotRequestSchema } from '@veyviz/contracts';
import { AgentsService } from '../../services/agents.service';
import { CamerasService } from '../../services/cameras.service';
import { FeaturesService } from '../../services/features.service';
import { PolygonsService } from '../../services/polygons.service';
import { CameraCalibrationsService } from '../../services/camera-calibrations.service';
import { CameraCalibrationFramesService } from '../../services/camera-calibration-frames.service';
import { CameraCalibrationReadinessService } from '../../services/camera-calibration-readiness.service';
import { AiRuleCriteriaService } from '../../services/ai-rule-criteria.service';
import {
  DrawingRevisionsService,
  type ResolvedAlertType,
} from '../../services/drawing-revisions.service';
import { TenantPurgeService } from '../../services/tenant-purge.service';
import { SitesService, type SitePolicyActor } from '../../services/sites.service';
import { ZonesService } from '../../services/zones.service';
import { IamAuthorizationClient } from '../../services/iam-authorization.client';
import { TopologySyncService } from '../../services/topology-sync.service';
import {
  requireDeviceIdentityServiceToken,
  requireInternalServiceToken,
  type InternalMessage,
} from '../internal-auth';
import { TopologyReferenceValidationService } from '../../services/topology-reference-validation.service';
import { RuntimeConfigRefreshService } from '../../services/runtime-config-refresh.service';
import {
  SiteOperatorFactConfigurationService,
  type SiteOperatorFactApprovalActor,
} from '../../services/site-operator-fact-configuration.service';

type AgentsListMessage = InternalMessage & {
  query: Record<string, unknown>;
  authContext?: PermissionScopeAuthContext;
};

type AgentsCommandMessage = InternalMessage & {
  id?: string;
  body?: Record<string, unknown>;
  thresholdMs?: number;
  actorId?: string;
  authContext?: PermissionScopeAuthContext;
};

type CameraCommandMessage = InternalMessage & {
  siteId?: string;
  page?: { limit?: number; cursor?: string };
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
  actorId?: string;
  body?: Record<string, unknown>;
  authContext?: PermissionScopeAuthContext;
};

type SiteCommandMessage = InternalMessage & {
  id?: string;
  body?: Record<string, unknown>;
  authContext?: PermissionScopeAuthContext;
  actor?: SitePolicyActor;
};

type OperatorFactConfigurationMessage = InternalMessage & {
  siteId?: string;
  allowedCameraIds?: string[];
};

type OperatorFactConfigurationAdminMessage = OperatorFactConfigurationMessage & {
  body?: Record<string, unknown>;
  authContext?: PermissionScopeAuthContext;
  actor?: SitePolicyActor;
};

type TopologySyncMessage = InternalMessage & {
  includeMeasurementConfig?: boolean;
  after?: string;
  limit?: number;
  entityTypes?: string[] | string;
};

type CameraReferenceMessage = InternalMessage & {
  body?: Record<string, unknown>;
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
  resolvedAlertTypes?: Record<string, ResolvedAlertType | null>;
  publishRequestId?: string;
  calibrationVersion?: number;
};

type CameraCalibrationReadinessMessage = InternalMessage & {
  registryId?: string;
  body?: Record<string, unknown>;
  assignmentAuthority?:unknown;
  view?:string;
};

type AiRuleCriteriaMessage = InternalMessage & {
  registryId?: string;
  body?: Record<string, unknown>;
  calibrationVersion?: number;
  query?: Record<string, unknown>;
  actorId?: string;
  alertType?: ResolvedAlertType | null;
};

/**
 * Pack-14 Phase B. `ruleId` and `measurementBindingId` are path parameters on the gateway, so they
 * arrive as their own fields rather than inside `body` â€” a deactivate carries no body at all.
 */
type DrawingRevisionMessage = InternalMessage & {
  registryId?: string;
  expectedCameraRef?: string;
  includeReadinessContext?: boolean;
  ruleId?: string;
  measurementBindingId?: string;
  alertTypeKey?: string;
  calibrationVersion?: number;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  actorId?: string;
  /** Resolved by the gateway from the Alert Type owner â€” see `assertAlertTypeUsable`. */
  alertType?: ResolvedAlertType | null;
};

type AiRuleMeasurementMessage = InternalMessage & {
  body?: Record<string, unknown>;
};

type PermissionScopeAuthContext = {
  principalType?: 'user' | 'client' | 'device';
  principalIds?: string[];
  permissionId?: string;
  sourceIp?: string;
};

type DeviceMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  id?: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
};

@Injectable()
export class TopologyDomainService {
  private readonly cameraRegistryCursor = new CameraRegistryCursor();
  constructor(
    private readonly agents: AgentsService,
    private readonly cameras: CamerasService,
    private readonly sites: SitesService,
    private readonly zones: ZonesService,
    private readonly polygons: PolygonsService,
    private readonly cameraCalibrations: CameraCalibrationsService,
    private readonly features: FeaturesService,
    private readonly iam: IamAuthorizationClient,
    private readonly referenceValidation: TopologyReferenceValidationService,
    private readonly topologySync: TopologySyncService,
    private readonly cameraCalibrationFrames: CameraCalibrationFramesService,
    private readonly cameraCalibrationReadiness: CameraCalibrationReadinessService,
    private readonly aiRuleCriteria: AiRuleCriteriaService,
    private readonly drawingRevisions: DrawingRevisionsService,
    private readonly runtimeConfigRefresh: RuntimeConfigRefreshService,
    private readonly tenantPurgeService: TenantPurgeService,
    private readonly siteOperatorFacts: SiteOperatorFactConfigurationService,
    private readonly taxonomyFences: TaxonomyFenceService = undefined!,
    @Optional() private readonly measurementWorkIdentity?:RuntimeConfigDeviceIdentitySource,
    @Optional() private readonly measurementOutput?:MeasurementConfigDeliveryService,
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
    const auth=payload.authContext,actorId=typeof payload.actorId==='string'?payload.actorId.trim():'';
    if(auth?.principalType!=='user'||auth.permissionId!=='topology.agents.write'||!Array.isArray(auth.principalIds)||!actorId||!auth.principalIds.includes(actorId))throw new ForbiddenException('Agent write requires the authenticated actor');
    const siteId=typeof payload.body.siteId==='string'?payload.body.siteId.trim():'';if(!siteId)throw new BadRequestException('Agent site is required');
    const id=typeof payload.body.id==='string'?payload.body.id.trim():'';const existing=id?await this.agents.getForWrite(tenantId,id):null;
    const sites=[...new Set([siteId,...(existing?[existing.siteId]:[])])];
    const authorize=async()=>{try{const checks=await Promise.all(sites.map(siteId=>this.iam.hasAgentWritePermission({tenantId,siteId,principalIds:auth.principalIds!,sourceIp:auth.sourceIp,requestId:this.readRequestId(payload)})));return checks.length>0&&checks.every(Boolean);}catch{throw new ServiceUnavailableException('Agent write permission unavailable');}};
    if(!await authorize())throw new ForbiddenException('Agent write not permitted');
    return this.agents.create(payload.body,tenantId,{principalType:'user',actorId,authorize,expectedAgentSite:existing?.siteId??null});
  }

  async agentsDelete(payload: AgentsCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    const auth=payload.authContext,actorId=typeof payload.actorId==='string'?payload.actorId.trim():'';
    if(auth?.principalType!=='user'||auth.permissionId!=='topology.agents.delete'||!Array.isArray(auth.principalIds)||!actorId||!auth.principalIds.includes(actorId))throw new ForbiddenException('Agent delete requires the authenticated actor');
    const agent=await this.sites.assertActiveAgent(payload.id,tenantId);
    const authorize=async()=>{try{return await this.iam.hasAgentDeletePermission({tenantId,siteId:agent.siteId,principalIds:auth.principalIds!,sourceIp:auth.sourceIp,requestId:this.readRequestId(payload)});}catch{throw new ServiceUnavailableException('Agent delete permission unavailable');}};
    if(!await authorize())throw new ForbiddenException('Agent delete not permitted');
    return this.agents.delete(payload.id,tenantId,{principalType:'user',actorId,authorize,expectedAgentSite:agent.siteId});
  }

  async agentsReferenceTouch(payload: AgentsCommandMessage) {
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
    return this.agents.touchHeartbeatReference(
      {
        agentId,
        ts: tsRaw,
      },
      tenantId,
    );
  }

  async cameraLiveReferenceResolve(payload: CameraReferenceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.referenceValidation.resolveCamera({ ...payload.body, tenantId });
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
    if (payload.page !== undefined) {
      if (!payload.page || typeof payload.page !== 'object' || Array.isArray(payload.page) ||
          Object.keys(payload.page).some((key) => key !== 'limit' && key !== 'cursor')) {
        throw new BadRequestException('camera page is invalid');
      }
      const siteId = typeof payload.siteId === 'string' ? payload.siteId.trim() : '';
      const limit = payload.page?.limit ?? 1000;
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new BadRequestException('camera page limit is invalid');
      const auth = this.parsePermissionScopeAuthContext(payload.authContext);
      if (!auth) throw new ForbiddenException('camera page requires authorization context');
      const cursorScope = { tenantId, siteId, ...auth };
      let after = '';
      if (payload.page?.cursor !== undefined) {
        after = this.cameraRegistryCursor.open(cursorScope, payload.page.cursor);
      }
      const registry = await this.cameras.registryPage(tenantId, siteId, after, limit);
      const scope = await this.resolveParsedScopedTopologyView(tenantId, auth, registry.items);
      const data = registry.items.filter((camera) => scope.cameraIds.has(camera.id));
      const last = registry.items[registry.items.length - 1];
      return { data, ...(registry.hasMore && last ? { nextCursor: this.cameraRegistryCursor.seal(cursorScope, last.id) } : {}) };
    }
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
    const auth = payload.authContext;
    if (auth?.principalType !== 'user' || auth.permissionId !== 'camera.registry.write' ||
      !Array.isArray(auth.principalIds) || !auth.principalIds.length ||
      auth.principalIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      (auth.sourceIp !== undefined && typeof auth.sourceIp !== 'string'))
      throw new ForbiddenException('Camera write not permitted');
    const scope = await this.cameras.resolveWriteScope(payload.body, tenantId);
    const contexts: Array<{ siteId: string; zoneId?: string; cameraId?: string }> = [];
    if (scope.current) contexts.push({ siteId: scope.current.siteId, zoneId: scope.current.zoneId, cameraId: scope.id });
    if (!scope.current || scope.current.siteId !== scope.destination.siteId ||
      scope.current.agentId !== scope.destination.agentId || scope.current.zoneId !== scope.destination.zoneId)
      contexts.push({ siteId: scope.destination.siteId, zoneId: scope.destination.zoneId });
    let allowed: boolean[];
    try {
      allowed = await Promise.all(contexts.map((context) => this.iam.hasCameraWritePermission({
        tenantId, ...context, principalIds: auth.principalIds!, sourceIp: auth.sourceIp,
        requestId: this.readRequestId(payload),
      })));
    } catch {
      throw new ServiceUnavailableException('Camera write permission unavailable');
    }
    if (!allowed.length || !allowed.every(Boolean)) throw new ForbiddenException('Camera write not permitted');
    const actorId = typeof payload.actorId === 'string' ? payload.actorId.trim() : '';
    if(!actorId||!auth.principalIds.includes(actorId))throw new ForbiddenException('Camera write requires the authenticated actor');
    const authorize=async()=>{try{const current=await Promise.all(contexts.map(context=>this.iam.hasCameraWritePermission({tenantId,...context,principalIds:auth.principalIds!,sourceIp:auth.sourceIp,requestId:this.readRequestId(payload)})));return current.length>0&&current.every(Boolean);}catch{throw new ServiceUnavailableException('Camera write permission unavailable');}};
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
      scope,
      {principalType:'user',actorId,authorize},
    );
  }

  async camerasDelete(payload: CameraCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    const auth=payload.authContext,actorId=typeof payload.actorId==='string'?payload.actorId.trim():'';
    if(auth?.principalType!=='user'||auth.permissionId!=='camera.registry.delete'||!Array.isArray(auth.principalIds)||!actorId||!auth.principalIds.includes(actorId))
      throw new ForbiddenException('Camera delete requires the authenticated actor');
    const camera=await this.sites.assertActiveCamera(payload.id,tenantId);
    const authorize=async()=>{try{return await this.iam.hasCameraDeletePermission({tenantId,siteId:camera.siteId,zoneId:camera.zoneId,cameraId:camera.id,principalIds:auth.principalIds!,sourceIp:auth.sourceIp,requestId:this.readRequestId(payload)});}catch{throw new ServiceUnavailableException('Camera delete permission unavailable');}};
    if(!await authorize())throw new ForbiddenException('Camera delete not permitted');
    return this.cameras.delete(payload.id,tenantId,{principalType:'user',actorId,authorize,expectedCamera:{id:camera.id,siteId:camera.siteId,agentId:camera.agentId,cameraId:camera.cameraId,...(camera.zoneId?{zoneId:camera.zoneId}:{})}});
  }

  async sitesList(payload: SiteCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const context = payload.authContext;
    // Trusted internal inventory callers intentionally omit actor authority.
    if (context === undefined) return this.sites.list(tenantId);
    if (
      !context || typeof context !== 'object' || Array.isArray(context) ||
      (Object.getPrototypeOf(context) !== Object.prototype && Object.getPrototypeOf(context) !== null) ||
      !['user', 'client', 'device'].includes(context.principalType ?? '') ||
      !Array.isArray(context.principalIds) || !context.principalIds.length ||
      Array.from(context.principalIds).some((id) => typeof id !== 'string' || !id.trim()) ||
      context.permissionId !== 'topology.sites.read' ||
      (context.sourceIp !== undefined && typeof context.sourceIp !== 'string')
    ) {
      throw new ForbiddenException('Site read requires valid authorization context');
    }
    const auth = this.parsePermissionScopeAuthContext(context);
    if (!auth) throw new ForbiddenException('Site read requires valid authorization context');
    const data = await this.sites.list(tenantId);
    const scope = await this.resolveParsedScopedTopologyView(tenantId, auth);

    // Empty sites have no camera selector, so resolve their exact site-read permission.
    const registry = await this.cameras.registry(tenantId);
    const siteIdsWithCameras = new Set(
      (registry.items ?? [])
        .map((camera) => (typeof camera.site === 'string' ? camera.site.trim() : ''))
        .filter(Boolean),
    );
    const readableEmptySiteIds = new Set<string>();
    for (const site of data.data ?? []) {
      if (!site.id || siteIdsWithCameras.has(site.id)) continue;
      if (
        await this.iam.hasSiteReadPermission({
          tenantId,
          siteId: site.id,
          principalType: auth.principalType,
          principalIds: auth.principalIds,
          sourceIp: auth.sourceIp,
          requestId: payload.requestId,
        })
      ) {
        readableEmptySiteIds.add(site.id);
      }
    }
    return {
      ...data,
      data: (data.data ?? []).filter((site: { id?: string }) =>
        site.id ? scope.siteIds.has(site.id) || readableEmptySiteIds.has(site.id) : false,
      ),
    };
  }

  async operatorFactConfiguration(payload: OperatorFactConfigurationMessage) {
    requireInternalServiceToken(payload, 'topology service');
    const tenantId = this.requireTenant(payload);
    if (
      typeof payload?.siteId !== 'string' ||
      !payload.siteId.trim() ||
      payload.siteId !== payload.siteId.trim()
    ) {
      throw new BadRequestException('siteId is required');
    }
    return this.siteOperatorFacts.ownerSnapshot(tenantId, payload.siteId, payload.allowedCameraIds);
  }

  async floorIdentityRead(payload: OperatorFactConfigurationAdminMessage) {
    requireInternalServiceToken(payload, 'topology service');
    const tenantId = this.requireTenant(payload);
    const siteId = this.requireOperatorFactSiteId(payload.siteId);
    await this.requireOperatorFactAdmin(payload, tenantId, siteId, 'topology.sites.read');
    return this.sites.readFloors(tenantId, siteId);
  }

  async floorIdentityCreate(payload: OperatorFactConfigurationAdminMessage) {
    requireInternalServiceToken(payload, 'topology service');
    const tenantId = this.requireTenant(payload);
    const siteId = this.requireOperatorFactSiteId(payload.siteId);
    const actor = await this.requireOperatorFactAdmin(payload, tenantId, siteId);
    return this.sites.createFloor(tenantId, siteId, payload.body, actor);
  }

  async operatorFactConfigurationAdminRead(payload: OperatorFactConfigurationAdminMessage) {
    requireInternalServiceToken(payload, 'topology service');
    const tenantId = this.requireTenant(payload);
    const siteId = this.requireOperatorFactSiteId(payload.siteId);
    await this.requireOperatorFactAdmin(payload, tenantId, siteId);
    return this.siteOperatorFacts.readAdmin(tenantId, siteId);
  }

  async operatorFactConfigurationAdminSave(payload: OperatorFactConfigurationAdminMessage) {
    requireInternalServiceToken(payload, 'topology service');
    const tenantId = this.requireTenant(payload);
    const siteId = this.requireOperatorFactSiteId(payload.siteId);
    if (!payload.body || typeof payload.body !== 'object' || Array.isArray(payload.body)) {
      throw new BadRequestException('body is required');
    }
    const actor = await this.requireOperatorFactAdmin(payload, tenantId, siteId);
    await this.sites.assertActive(siteId, tenantId);
    return this.siteOperatorFacts.save(
      tenantId,
      siteId,
      payload.body,
      actor,
      this.readRequestId(payload),
    );
  }

  async sitesUpsert(payload: SiteCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    {
      const auth = payload.authContext;
      const actor = payload.actor;
      if (
        auth?.principalType !== 'user' ||
        auth.permissionId !== 'topology.sites.write' ||
        !Array.isArray(auth.principalIds) ||
        !auth.principalIds.length ||
        auth.principalIds.some((id) => typeof id !== 'string' || !id.trim()) ||
        !actor ||
        actor.principalType !== 'user' ||
        actor.tenantId !== tenantId ||
        typeof actor.id !== 'string' ||
        !actor.id.trim() ||
        !auth.principalIds.map((id) => id.trim()).includes(actor.id.trim()) ||
        (auth.sourceIp !== undefined && typeof auth.sourceIp !== 'string')
      ) {
        throw new ForbiddenException('Reporting time requires authenticated user authorization');
      }
      const bodyId = payload.body.id;
      if (
        (bodyId !== undefined && (typeof bodyId !== 'string' || !bodyId.trim())) ||
        (payload.id !== undefined && (typeof payload.id !== 'string' || !payload.id.trim())) ||
        (payload.id !== undefined &&
          bodyId !== undefined &&
          payload.id !== (bodyId as string).trim())
      ) {
        throw new BadRequestException('site target mismatch or invalid id');
      }
      // Resolve a generated POST id once so authorization and persistence use the
      // exact same site. PUT retains its path id and update-only semantics.
      const siteId = payload.id ?? (typeof bodyId === 'string' ? bodyId.trim() : randomUUID());
      let allowed: boolean;
      try {
        allowed = await this.iam.hasSiteWritePermission({
          tenantId,
          siteId,
          ...(payload.id === undefined ? { siteUpsert: true as const } : {}),
          principalIds: [...new Set(auth.principalIds.map((id) => id.trim()))],
          sourceIp: auth.sourceIp,
          requestId: payload.requestId,
        });
      } catch {
        throw new ServiceUnavailableException('Site authorization is unavailable');
      }
      if (!allowed) throw new ForbiddenException('Site reporting-time write is not permitted');
      const body =
        payload.id === undefined && bodyId === undefined
          ? { ...payload.body, id: siteId }
          : payload.body;
      const expectedSite=await this.sites.getForWrite(tenantId,siteId);
      const authorize=async()=>{try{return await this.iam.hasSiteWritePermission({tenantId,siteId,...(payload.id===undefined?{siteUpsert:true as const}:{}),principalIds:[...new Set(auth.principalIds!.map(id=>id.trim()))],sourceIp:auth.sourceIp,requestId:payload.requestId});}catch{throw new ServiceUnavailableException('Site authorization is unavailable');}};
      return this.sites.upsert(body,tenantId,actor,payload.id,{principalType:'user',actorId:actor.id.trim(),authorize,expectedSite});
    }
  }

  async sitesDelete(payload: SiteCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    const actor = payload.actor;
    const auth = payload.authContext;
    if (!actor || actor.principalType !== 'user' || actor.tenantId !== tenantId || !actor.id?.trim() ||
        auth?.principalType !== 'user' || auth.permissionId !== 'topology.sites.delete' ||
        !Array.isArray(auth.principalIds) || !auth.principalIds.includes(actor.id))
      throw new ForbiddenException('Site archive requires authenticated administrator authorization');
    let allowed: boolean;
    try {
      allowed = await this.iam.hasSiteArchivePermission({ tenantId, siteId: payload.id, principalIds: auth.principalIds, sourceIp: auth.sourceIp, requestId: payload.requestId });
    } catch { throw new ServiceUnavailableException('Site authorization is unavailable'); }
    if (!allowed) throw new ForbiddenException('Site archive is not permitted for this site');
    const expectedSite=await this.sites.getForWrite(tenantId,payload.id);
    const authorize=async()=>{try{return await this.iam.hasSiteArchivePermission({tenantId,siteId:payload.id!,principalIds:auth.principalIds!,sourceIp:auth.sourceIp,requestId:payload.requestId});}catch{throw new ServiceUnavailableException('Site authorization is unavailable');}};
    return this.sites.delete(payload.id,tenantId,actor,{principalType:'user',actorId:actor.id.trim(),authorize,expectedSite});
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
    const auth = payload.authContext;
    if (auth?.principalType !== 'user' || auth.permissionId !== 'topology.zones.write' ||
        !Array.isArray(auth.principalIds) || !auth.principalIds.length ||
        auth.principalIds.some((id) => typeof id !== 'string' || !id.trim()) ||
        (auth.sourceIp !== undefined && typeof auth.sourceIp !== 'string'))
      throw new ForbiddenException('Zone write requires authenticated user authorization');
    const principalIds = [...new Set(auth.principalIds.map((id) => id.trim()))];
    const actorId=typeof payload.actorId==='string'?payload.actorId.trim():'';if(!actorId||!principalIds.includes(actorId))throw new ForbiddenException('Zone write requires the authenticated actor');
    const scope = await this.zones.resolveUpsertScope(payload.body, tenantId);
    const siteIds = [...new Set([scope.siteId, ...(scope.current ? [scope.current.siteId] : [])])];
    let allowed: boolean;
    try {
      const checks = await Promise.all(siteIds.map((siteId) => this.iam.hasZoneWritePermission({
        tenantId, siteId, principalIds,
        sourceIp: auth.sourceIp, requestId: payload.requestId,
      })));
      allowed = checks.every(Boolean);
    } catch { throw new ServiceUnavailableException('Zone authorization is unavailable'); }
    if (!allowed) throw new ForbiddenException('Zone write is not permitted for every affected site');
    const authorize=async()=>{try{const checks=await Promise.all(siteIds.map(siteId=>this.iam.hasZoneWritePermission({tenantId,siteId,principalIds,sourceIp:auth.sourceIp,requestId:payload.requestId})));return checks.length>0&&checks.every(Boolean);}catch{throw new ServiceUnavailableException('Zone authorization is unavailable');}};
    return this.zones.upsert(payload.body,tenantId,scope,{principalType:'user',actorId,authorize});
  }

  async zonesDelete(payload: ZoneCommandMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    const auth=payload.authContext,actorId=typeof payload.actorId==='string'?payload.actorId.trim():'';
    if(auth?.principalType!=='user'||auth.permissionId!=='topology.zones.delete'||!Array.isArray(auth.principalIds)||!actorId||!auth.principalIds.includes(actorId))throw new ForbiddenException('Zone delete requires the authenticated actor');
    const zone=await this.sites.assertActiveZone(payload.id,tenantId);if(!zone)throw new BadRequestException('Zone unavailable');
    const agent=await this.sites.assertActiveAgent(zone.floorId,tenantId);
    const authorize=async()=>{try{return await this.iam.hasZoneDeletePermission({tenantId,siteId:agent.siteId,principalIds:auth.principalIds!,sourceIp:auth.sourceIp,requestId:payload.requestId});}catch{throw new ServiceUnavailableException('Zone authorization is unavailable');}};
    if(!await authorize())throw new ForbiddenException('Zone delete not permitted');
    return this.zones.delete(payload.id,tenantId,{principalType:'user',actorId,authorize,expectedZoneFloor:zone.floorId});
  }

  async topologySyncSnapshot(payload: TopologySyncMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.topologySync.getSnapshot(tenantId, payload.includeMeasurementConfig === true);
  }

  async topologySyncChanges(payload: TopologySyncMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const entityTypes = this.normalizeTopologySyncEntityTypes(payload.entityTypes);
    return this.topologySync.listChanges(
      tenantId,
      payload.after,
      payload.limit,
      entityTypes,
      payload.includeMeasurementConfig === true,
    );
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
    await this.sites.assertActiveCamera(payload.cameraId, tenantId);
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
    await this.sites.assertActiveCamera(payload.cameraId, tenantId);
    return this.polygons.saveOne(tenantId, payload.cameraId, payload.payload);
  }

  async polygonsDelete(payload: PolygonMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    await this.sites.assertActiveCamera(payload.cameraId, tenantId);
    return this.polygons.remove(tenantId, payload.cameraId, payload.id);
  }

  async cameraCalibrationGet(payload: CameraCalibrationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    if (payload.calibrationVersion !== undefined) {
      if (payload.publishRequestId !== undefined) throw new BadRequestException('Conflicting calibration selectors');
      return this.cameraCalibrations.getHistoricalRevision(tenantId, registryId, payload.calibrationVersion);
    }
    return this.cameraCalibrations.getForCamera(tenantId, registryId, payload.publishRequestId);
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
    return this.cameraCalibrations.publishDraft(
      tenantId,
      registryId,
      {
        actorId: payload.actorId,
      },
      payload.resolvedAlertTypes,
      payload.body,
    );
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
    await this.sites.assertActiveCamera(registryId, tenantId);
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
    await this.sites.assertActiveCamera(String(payload.body.registryId ?? ''), tenantId);
    return payload.assignmentAuthority!==undefined?this.cameraCalibrationReadiness.ingest(tenantId,payload.body,payload.assignmentAuthority):this.cameraCalibrationReadiness.ingest(tenantId,payload.body);
  }

  async cameraCalibrationReadinessGet(payload: CameraCalibrationReadinessMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    if(payload.view!==undefined&&payload.view!=='assignments-v1'&&payload.view!=='output-v1')throw new BadRequestException('Invalid readiness view');
    await this.sites.assertActiveCamera(registryId,tenantId);
    const {data:projection}=await this.drawingRevisions.readProjection(tenantId,registryId);
    if(!projection||!this.measurementWorkIdentity)throw new ServiceUnavailableException('Current readiness assignment configuration unavailable');
    const ids=projection.bindings.filter(binding=>binding.enabled).map(binding=>binding.measurementBindingId).sort();
    const snapshot=await this.measurementWorkIdentity.loadMeasurementWorkSnapshot(tenantId,registryId,ids);
    if(snapshot.data.projectionSeq!==projection.projectionSeq||snapshot.data.calibrationVersion!==projection.calibrationVersion)
      throw new ServiceUnavailableException('Readiness configuration changed; refresh');
    if(payload.view==='output-v1'){
      if(!this.measurementOutput)throw new ServiceUnavailableException('Current measurement output unavailable');
      let issued:Awaited<ReturnType<MeasurementConfigDeliveryService['readIssuedProjection']>>;
      let result:Awaited<ReturnType<MeasurementConfigDeliveryService['readCurrentOutput']>>;
      try{
        issued=await this.measurementOutput.readIssuedProjection(tenantId,registryId,projection.calibrationVersion,projection.projectionSeq);
        if(measurementWorkCanonical({...projection,projectedAt:issued.projectedAt})!==measurementWorkCanonical(issued))throw new Error('projection_changed');
        result=await this.measurementOutput.readCurrentOutput(snapshot,issued);
      }catch{throw new ServiceUnavailableException('Current measurement output unavailable');}
      await this.sites.assertActiveCamera(registryId,tenantId);
      const {data:afterProjection}=await this.drawingRevisions.readProjection(tenantId,registryId);
      const after=await this.measurementWorkIdentity.loadMeasurementWorkSnapshot(tenantId,registryId,ids);
      const afterIssued=await this.measurementOutput.readIssuedProjection(tenantId,registryId,projection.calibrationVersion,projection.projectionSeq);
      if(!afterProjection||measurementWorkCanonical({...afterProjection,projectedAt:afterIssued.projectedAt})!==measurementWorkCanonical(afterIssued)||measurementWorkCanonical(afterIssued)!==measurementWorkCanonical(issued)||measurementWorkCanonical(after)!==measurementWorkCanonical(snapshot))throw new ServiceUnavailableException('Current measurement output changed; refresh');
      if(result.data.bindings.some(binding=>binding.status==='observed'&&!after.data.assignments.some(member=>member.status==='active'&&member.measurementBindingIds.includes(binding.measurementBindingId)&&member.authority&&Date.parse(member.authority.fence.expiresAt)>Date.now())))throw new ServiceUnavailableException('Current measurement output changed; refresh');
      return result;
    }
    if(payload.view==='assignments-v1')return this.cameraCalibrationReadiness.getForCurrentAssignmentSnapshot(tenantId,registryId,snapshot);
    if(snapshot.data.legacyEligible === true)return this.cameraCalibrationReadiness.getForCamera(tenantId,registryId);
    return snapshot.data.hasRetainedMembership ? this.cameraCalibrationReadiness.getForManagedCamera(tenantId,registryId,snapshot) : this.cameraCalibrationReadiness.getForCamera(tenantId,registryId,true);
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
    return this.aiRuleCriteria.activateRevision(
      tenantId,
      registryId,
      payload.body,
      {
        actorId: payload.actorId,
      },
      payload.alertType,
    );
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

  // --- pack-14 Phase B: geometry, measurement binding and rule revisions ---

  async drawingGeometryList(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    return this.drawingRevisions.listGeometryRevisions(
      tenantId,
      registryId,
      this.drawingCalibrationVersion(payload),
    );
  }

  async drawingGeometryActivate(payload: DrawingRevisionMessage) {
    const { tenantId, registryId, body } = this.drawingScope(payload, { requireBody: true });
    await this.sites.assertActiveCamera(registryId, tenantId);
    return this.drawingRevisions.activateGeometryRevision(tenantId, registryId, body, {
      actorId: payload.actorId,
    });
  }

  async measurementBindingList(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    return this.drawingRevisions.listBindings(
      tenantId,
      registryId,
      this.drawingCalibrationVersion(payload),
    );
  }

  async measurementBindingActivate(payload: DrawingRevisionMessage) {
    const { tenantId, registryId, body } = this.drawingScope(payload, { requireBody: true });
    await this.sites.assertActiveCamera(registryId, tenantId);
    return this.drawingRevisions.activateBinding(tenantId, registryId, body, {
      actorId: payload.actorId,
    });
  }

  async measurementBindingDeactivate(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    await this.sites.assertActiveCamera(registryId, tenantId);
    return this.drawingRevisions.deactivateBinding(
      tenantId,
      registryId,
      this.requireIdentifier(payload.measurementBindingId, 'measurementBindingId'),
      { actorId: payload.actorId },
    );
  }

  async drawingPresentationList(payload: InternalMessage & { registryIds?: unknown }) {
    requireInternalServiceToken(payload);
    this.requireTenant(payload);
    const request = { ...payload };
    delete request.internalToken;
    delete request.requestId;
    return this.drawingRevisions.listPresentation(request);
  }

  async drawingRuleList(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    return this.drawingRevisions.listRules(
      tenantId,
      registryId,
      this.drawingCalibrationVersion(payload),
    );
  }

  async drawingRuleRevisionList(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    return this.drawingRevisions.listRuleRevisions(
      tenantId,
      registryId,
      this.requireIdentifier(payload.ruleId, 'ruleId'),
    );
  }

  async drawingRuleActivate(payload: DrawingRevisionMessage) {
    const { tenantId, registryId, body } = this.drawingScope(payload, { requireBody: true });
    await this.sites.assertActiveCamera(registryId, tenantId);
    return this.drawingRevisions.activateRule(
      tenantId,
      registryId,
      body,
      { actorId: payload.actorId },
      // Forwarded exactly as the gateway resolved it, `undefined` included: the service refuses a
      // mapped rule whose alert type nobody looked up, so a caller that drops this field fails
      // closed rather than activating an unchecked mapping.
      payload.alertType,
    );
  }

  async drawingRuleAlertTypeReferences(payload: DrawingRevisionMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.drawingRevisions.listRulesReferencingAlertType(
      tenantId,
      this.requireIdentifier(payload.alertTypeKey, 'alertTypeKey'),
    );
  }

  async taxonomyMutationReserve(payload: InternalMessage & TaxonomyMutation) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.taxonomyFences.reserve({
      tenantId,
      operationId: payload.operationId,
      keys: payload.keys,
    });
  }

  async taxonomyMutationFinish(payload: InternalMessage & TaxonomyMutation) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.taxonomyFences.finish({
      tenantId,
      operationId: payload.operationId,
      keys: payload.keys,
    });
  }

  async drawingRuleDeactivate(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    await this.sites.assertActiveCamera(registryId, tenantId);
    return this.drawingRevisions.deactivateRule(
      tenantId,
      registryId,
      this.requireIdentifier(payload.ruleId, 'ruleId'),
      { actorId: payload.actorId },
    );
  }

  async drawingRuleDelete(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    await this.sites.assertActiveCamera(registryId, tenantId);
    return this.drawingRevisions.deleteRule(
      tenantId,
      registryId,
      this.requireIdentifier(payload.ruleId, 'ruleId'),
      { actorId: payload.actorId },
    );
  }

  async measurementConfigProjectionRead(payload: DrawingRevisionMessage) {
    const { tenantId, registryId } = this.drawingScope(payload);
    if (payload.expectedCameraRef !== undefined && payload.expectedCameraRef !== registryId)
      throw new ForbiddenException('Camera projection scope changed');
    if (payload.expectedCameraRef !== undefined) {
      const camera = await this.referenceValidation.resolveMeasurementWorkCamera(tenantId, registryId);
      if (payload.includeReadinessContext === true) return this.topologySync.getManagedProjection(tenantId, camera);
    }
    const result = await this.drawingRevisions.readProjection(tenantId, registryId, this.drawingCalibrationVersion(payload));
    if (payload.expectedCameraRef !== undefined && result.data && result.data.registryId !== registryId)
      throw new ForbiddenException('Camera projection scope changed');
    return result;
  }

  /** One place where every Phase B command proves the token and resolves the tenant, so a new
   * command cannot be added that forgets one of the two. */
  private drawingScope(payload: DrawingRevisionMessage, options: { requireBody?: boolean } = {}) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const registryId = this.requireRegistryId(payload.registryId);
    if (options.requireBody && (!payload?.body || typeof payload.body !== 'object')) {
      throw new BadRequestException('body is required');
    }
    return { tenantId, registryId, body: payload.body };
  }

  private drawingCalibrationVersion(payload: DrawingRevisionMessage) {
    return this.readOptionalPositiveInteger(
      payload.calibrationVersion ?? payload.query?.calibrationVersion,
      'calibrationVersion',
    );
  }

  private requireIdentifier(value: string | undefined, field: string) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) {
      throw new BadRequestException(`${field} is required`);
    }
    return trimmed;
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

  async topologyIamCameraReferencesList(
    payload: InternalMessage & {
      context?: { siteId?: string; zoneId?: string; cameraId?: string; zoneCreation?: { floorId: string }; cameraRegistration?: { agentId: string }; siteUpsert?: true };
      principalType?: 'user' | 'client' | 'device';
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (payload.context !== undefined) {
      if (
        !payload.context ||
        typeof payload.context !== 'object' ||
        Array.isArray(payload.context) ||
        !['user', 'client', 'device'].includes(payload.principalType ?? '')
      ) {
        throw new BadRequestException('invalid permission context');
      }
      const startedAt = performance.now();
      try {
        return await this.referenceValidation.resolvePermissionContext(
          tenantId,
          payload.context,
          payload.principalType!,
        );
      } finally {
        const requestId = this.readRequestId(payload);
        if (requestId && /^[a-f0-9-]{36}$/u.test(requestId)) {
          console.info(JSON.stringify({
            ts: new Date().toISOString(),
            event: 'topology_iam_context_complete',
            requestId,
            durationMs: Math.round(performance.now() - startedAt),
          }));
        }
      }
    }
    const registry = await this.cameras.registry(tenantId);
    return {
      data: (registry.items ?? []).map((camera) => ({
        id: camera.id,
        cameraId: camera.cameraId,
        siteId: camera.site,
        zoneId: camera.zoneId,
      })),
    };
  }

  async deviceIdentityReferencesValidate(payload: DeviceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const body = payload?.body ?? {};
    if (body.measurementWorkScope !== undefined || body.measurementWorkDiscovery !== undefined) {
      const discovery = body.measurementWorkDiscovery !== undefined;
      if (discovery && (body.measurementWorkScope !== undefined || body.measurementWorkCompleteCurrentSet !== undefined))
        throw new BadRequestException('Measurement discovery requires camera scope only');
      const discoveryVersion = body.measurementWorkDiscoveryVersion;
      if (discoveryVersion !== undefined && (!discovery || discoveryVersion !== 2))
        throw new BadRequestException('Invalid measurement work discovery version');
      if (body.measurementWorkCompleteCurrentSet !== undefined && typeof body.measurementWorkCompleteCurrentSet !== 'boolean')
        throw new BadRequestException('invalid measurement work completeness selector');
      const complete = body.measurementWorkCompleteCurrentSet === true;
      const schema = complete ? CameraMeasurementWorkSnapshotRequestSchema : MeasurementWorkTopologyScopeSchema;
      const parsed = discovery ? MeasurementWorkDiscoveryScopeSchema.safeParse(body.measurementWorkDiscovery)
        : schema.safeParse(body.measurementWorkScope);
      if (!parsed.success || parsed.data.tenantId !== tenantId)
        throw new BadRequestException('invalid measurement work scope');
      const scope = parsed.data;
      const suppliedIds: string[] = 'measurementBindingIds' in scope && Array.isArray(scope.measurementBindingIds)
        ? scope.measurementBindingIds : [];
      const camera = await this.referenceValidation.resolveMeasurementWorkCamera(tenantId, scope.registryId);
      const { data: projection } = await this.drawingRevisions.readProjection(tenantId, camera.id);
      if (!projection || projection.tenantId !== tenantId || projection.registryId !== camera.id ||
          projection.siteId !== camera.siteId || projection.cameraId !== camera.cameraId || suppliedIds.some(id =>
            projection.bindings.filter(binding => binding.measurementBindingId === id && binding.enabled &&
              binding.tenantId === tenantId && binding.registryId === camera.id && binding.siteId === camera.siteId &&
              binding.calibrationVersion === projection.calibrationVersion).length !== 1))
        throw new BadRequestException('Measurement work configuration is unavailable or changed');
      const enabledBindings = projection.bindings.filter(binding => binding.enabled);
      const enabledIds = enabledBindings.map(binding => binding.measurementBindingId).sort();
      const countingEnabled = camera.enabledAiRuleIntents?.includes('count_zone') === true;
      if (complete && (enabledIds.length !== suppliedIds.length || enabledIds.some((id, i) => id !== suppliedIds[i])))
        throw new BadRequestException('Measurement work snapshot omits current enabled bindings');
      if (!complete && !discovery && !countingEnabled &&
          enabledBindings.some(binding => binding.intent === 'count_zone' && suppliedIds.includes(binding.measurementBindingId)))
        throw new ForbiddenException('Camera counting capability is disabled');
      const proof = { tenantId, registryId: camera.id,
        measurementBindingIds: discovery ? enabledIds : suppliedIds, cameraRef: camera.cameraId, connectorAgentId: camera.agentId,
        siteId: camera.siteId, calibrationVersion: projection.calibrationVersion,
        projectionSeq: projection.projectionSeq, enabled: true };
      if (discovery) {
        if (!this.measurementOutput) throw new ServiceUnavailableException('Issued measurement configuration is unavailable');
        const issued = await this.measurementOutput.readIssuedProjection(tenantId, camera.id, projection.calibrationVersion, projection.projectionSeq);
        if (measurementWorkCanonical({ ...projection, projectedAt: issued.projectedAt }) !== measurementWorkCanonical(issued))
          throw new ConflictException('Measurement configuration changed; retry discovery');
        const countingBindingIds = countingEnabled
          ? enabledBindings.filter(binding => binding.intent === 'count_zone' && binding.measurementKind === 'occupancy')
            .map(binding => binding.measurementBindingId).sort()
          : [];
        const queueBindingIds = discoveryVersion === 2 && camera.enabledAiRuleIntents?.includes('queue_zone')
          ? enabledBindings.filter(binding => binding.intent === 'queue_zone' &&
              (binding.measurementKind === 'queue_depth' || binding.measurementKind === 'occupancy'))
            .map(binding => binding.measurementBindingId)
          : [];
        return MeasurementWorkDiscoveryProofSchema.parse({ ...proof, countingBindingIds,
          ...(discoveryVersion === 2 && { eligibleBindingIds: [...countingBindingIds, ...queueBindingIds].sort() }) });
      }
      return MeasurementWorkTopologyProofSchema.parse(proof);
    }
    const agents = Array.isArray(body.agents)
      ? body.agents.filter((value): value is string => typeof value === 'string')
      : [];
    const cameras = Array.isArray(body.cameras)
      ? body.cameras.filter(
          (value): value is { cameraId: string; agentId?: string; siteId?: string } =>
            Boolean(value) &&
            typeof value === 'object' &&
            typeof (value as { cameraId?: unknown }).cameraId === 'string',
        )
      : [];
    if (body.resolveCanonicalCameraIds !== undefined && typeof body.resolveCanonicalCameraIds !== 'boolean')
      throw new BadRequestException('Invalid canonical camera resolution selector');
    const result = body.resolveCanonicalCameraIds
      ? await this.referenceValidation.validateIdentityMappings(tenantId, agents, cameras, true)
      : await this.referenceValidation.validateIdentityMappings(tenantId, agents, cameras);
    if (body.aiScopeCheck === undefined) return result;
    const scopeCheck = AiCameraScopeCheckSchema.safeParse(body.aiScopeCheck);
    if (!scopeCheck.success) throw new BadRequestException('invalid AI camera scope check');
    const scope = await this.referenceValidation.validateAiCameraScope(tenantId, scopeCheck.data);
    return { ...result, aiScopeValid: scope.valid };
  }

  async runtimeConfigAclDeviceIdentityProjection(payload: DeviceMessage) {
    requireDeviceIdentityServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const eventId = typeof payload?.body?.eventId === 'string' ? payload.body.eventId.trim() : '';
    if (!eventId) {
      throw new BadRequestException('eventId is required');
    }
    const state = await this.runtimeConfigRefresh.requestAclRefresh(
      'device_identity.runtime_projection_requested.v1',
      tenantId,
      eventId,
    );
    return {
      data: {
        tenantId,
        eventId,
        generation: state.generation,
      },
    };
  }

  /**
   * `topology.tenant.purge` â€” the driver sends `{tenantId, purgeId}`, no `body`, no `authContext`.
   * `purgeId` is not used: every collection is purged unconditionally on `tenantId`, and the resume
   * behaviour that key exists for is `TenantPurgeService`'s idempotent `deleteMany` re-running clean.
   */
  async tenantPurge(payload: InternalMessage & { purgeId?: string }): Promise<TenantPurgeResult> {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.tenantPurgeService.purgeTenant(tenantId);
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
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

  private async resolveScopedTopologyView(
    tenantId: string,
    authContext?: PermissionScopeAuthContext,
  ) {
    const auth = this.parsePermissionScopeAuthContext(authContext);
    return auth ? this.resolveParsedScopedTopologyView(tenantId, auth) : undefined;
  }

  private async resolveParsedScopedTopologyView(
    tenantId: string,
    auth: NonNullable<ReturnType<TopologyDomainService['parsePermissionScopeAuthContext']>>,
    pageItems?: Awaited<ReturnType<CamerasService['registry']>>['items'],
  ): Promise<{
    cameraIds: Set<string>;
    agentIds: Set<string>;
    siteIds: Set<string>;
    zoneIds: Set<string>;
  }> {
    const items = pageItems ?? (await this.cameras.registry(tenantId)).items ?? [];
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

  private readRequestId(payload: { requestId?: string }) {
    const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';
    return requestId || undefined;
  }

  private requireOperatorFactSiteId(value: unknown) {
    if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
      throw new BadRequestException('siteId is required');
    }
    return value;
  }

  private async requireOperatorFactAdmin(
    payload: OperatorFactConfigurationAdminMessage,
    tenantId: string,
    siteId: string,
    permissionId: 'topology.sites.read' | 'topology.sites.write' = 'topology.sites.write',
  ): Promise<SiteOperatorFactApprovalActor> {
    const auth = payload.authContext;
    const actor = payload.actor;
    if (
      auth?.principalType !== 'user' ||
      auth.permissionId !== permissionId ||
      !Array.isArray(auth.principalIds) ||
      !auth.principalIds.length ||
      auth.principalIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      !actor ||
      actor.principalType !== 'user' ||
      actor.tenantId !== tenantId ||
      typeof actor.id !== 'string' ||
      !actor.id.trim() ||
      !auth.principalIds.map((id) => id.trim()).includes(actor.id.trim()) ||
      (auth.sourceIp !== undefined && typeof auth.sourceIp !== 'string')
    ) {
      throw new ForbiddenException(
        'People-count setup requires authenticated administrator authorization',
      );
    }
    let allowed: boolean;
    try {
      const input = {
        tenantId,
        siteId,
        principalIds: [...new Set(auth.principalIds.map((id) => id.trim()))],
        sourceIp: auth.sourceIp,
        requestId: payload.requestId,
      };
      allowed = permissionId === 'topology.sites.read'
        ? await this.iam.hasSiteReadPermission({ ...input, principalType: 'user' })
        : await this.iam.hasSiteWritePermission(input);
    } catch {
      throw new ServiceUnavailableException('Site authorization is unavailable');
    }
    if (!allowed) throw new ForbiddenException('People-count setup is not permitted for this site');
    return { id: actor.id.trim(), tenantId, principalType: 'user' };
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
