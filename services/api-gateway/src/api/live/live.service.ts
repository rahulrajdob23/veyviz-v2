import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS } from '../../common/mqtt-bridge-target-policy';
import { resolveAllowlistedBaseUrl } from '../../common/outbound-target-policy';
import { RtspAuthService } from '../../services/rtsp-auth.service';
import {
  indexStreamPoliciesById,
  listAuthoritativeStreamPolicies,
} from '../../common/runtime-config-stream-policy';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import { LiveControlClient } from './live-control.client';
import type { AiLiveSession } from './live-control.client';
import { siteReportingDayStart } from './site-reporting-day';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds, requireTenant } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import type { InternalAuthContext } from '../../common/request-principal';
import type { LiveCameraRow } from './live-camera-row';

type LiveCamerasMessage = InternalMessage & {
  tenantId: string;
  siteId?: string;
  authContext?: InternalAuthContext;
};

type LiveCameraFilters = {
  siteId?: string;
  includeIncidentCounts?: boolean;
  cursor?: string;
  limit?: number;
};

type PtzCommand = {
  agentId: string;
  camId: string;
  action: 'up' | 'down' | 'left' | 'right' | 'zoom_in' | 'zoom_out' | 'stop';
  speed?: number;
  duration?: number;
};

type StreamAccessTarget = {
  agentId: string;
  cameraId: string;
};

/**
 * The variants a *reader* may be authorized onto. Deliberately not the same
 * set as `MediaMtxStreamVariant` in `rtsp-auth.service.ts` (which adds the
 * publish-only `hd_source`) and deliberately not `StreamVariant` from
 * `@veyviz/shared`, whose members are a different set again. Renamed off the
 * shared name so importing that one here cannot be mistaken for this one; the
 * allowlist is kept literal on purpose, because deriving it would silently
 * admit any variant added elsewhere.
 */
type LiveReadStreamVariant = 'sd' | 'sd_h264' | 'hd_hevc' | 'hd_ai';

type RtspReadAccessTarget = StreamAccessTarget & {
  variant: LiveReadStreamVariant;
  protocol: 'rtsp' | 'webrtc';
  clientSurface?: 'web' | 'mobile' | 'machine';
};

type AuthorizedStreamAccess = {
  subject: string;
  tenantId: string;
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  agentId?: string;
  cameraId?: string;
  camera?: LiveCameraRow;
};

function publicLiveCamera(camera: LiveCameraRow): LiveCameraRow {
  const safe = { ...camera } as LiveCameraRow & { rtspUrl?: unknown };
  delete safe.rtspUrl;
  return safe;
}

@Injectable()
export class LiveService {
  private readonly logger = new Logger(LiveService.name);
  private readonly alertsClient: ClientProxy;
  private readonly incidentsClient: ClientProxy;
  private readonly topologyClient: ClientProxy;

  constructor(
    private readonly rtspAuth: RtspAuthService,
    @Optional()
    private readonly permissionsResolver?: PermissionsResolverService,
    @Optional()
    private readonly liveControl?: LiveControlClient,
  ) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
      portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
    });
    this.incidentsClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST', 'ALERTS_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT', 'ALERTS_PORT'],
    });
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  async listCameras(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    filters?: LiveCameraFilters,
  ) {
    const resolvedTenantId = requireTenant(tenantId);
    const cameras = await this.listAuthorizedCameras(
      resolvedTenantId,
      user,
      sourceIp,
      filters,
    );
    if (!Array.isArray(cameras) || cameras.length === 0) {
      return cameras;
    }

    if (cameras.length > 1000) {
      throw new BadRequestException('camera inventory requires pagination');
    }
    return this.projectCameras(resolvedTenantId, user, cameras, filters);
  }

  async listCameraPage(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    filters?: LiveCameraFilters,
  ): Promise<{ data: LiveCameraRow[]; nextCursor?: string }> {
    const resolvedTenantId = requireTenant(tenantId);
    const siteId = this.normalizeValue(filters?.siteId);
    const limit = filters?.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new BadRequestException('camera page limit is invalid');
    }
    const principalIds = getPrincipalIds(user);
    const response = await firstValueFrom(this.alertsClient.send<unknown>(
      { cmd: API_GATEWAY_INTERNAL_COMMANDS.live.cameras },
      parseApiGatewayCommandPayload(API_GATEWAY_INTERNAL_COMMANDS.live.cameras, withInternalToken({
        tenantId: resolvedTenantId,
        ...(siteId ? { siteId } : {}),
        page: { limit, ...(filters?.cursor !== undefined ? { cursor: filters.cursor } : {}) },
        authContext: principalIds.length > 0 ? {
          principalType: user?.principalType ?? 'user', principalIds,
          permissionId: 'camera.streams.read', sourceIp: sourceIp?.trim() || undefined,
        } : undefined,
      })),
    )) as { data?: unknown; nextCursor?: unknown };
    if (!Array.isArray(response?.data) || response.data.length > limit ||
        (response.nextCursor !== undefined && (typeof response.nextCursor !== 'string' || !response.nextCursor))) {
      throw new ServiceUnavailableException('camera page unavailable');
    }
    const data = await this.projectCameras(resolvedTenantId, user, response.data as LiveCameraRow[], filters);
    return { data, ...(response.nextCursor ? { nextCursor: response.nextCursor as string } : {}) };
  }

  private async projectCameras(
    resolvedTenantId: string,
    user: RequestUser | undefined,
    cameras: LiveCameraRow[],
    filters?: LiveCameraFilters,
  ): Promise<LiveCameraRow[]> {
    if (!cameras.length) return [];
    cameras = cameras.map(publicLiveCamera);
    const counted = filters?.includeIncidentCounts === false
      ? cameras.map((camera) => ({ ...camera, activeIncidentCountToday: null }))
      : await this.addActiveIncidentCounts(resolvedTenantId, cameras);
    if (!this.liveControl) return counted;
    const projected = (await this.liveControl.project(
      this.liveControl.identity(resolvedTenantId, user),
      cameras,
    )) as LiveCameraRow[];
    const countByCameraId = new Map(
      counted.map((camera) => [
        camera.cameraId ?? camera.id,
        camera.activeIncidentCountToday,
      ]),
    );
    return projected.map((camera) => ({
      ...publicLiveCamera(camera),
      activeIncidentCountToday:
        countByCameraId.get(
          typeof camera.cameraId === 'string'
            ? camera.cameraId
            : typeof camera.id === 'string'
              ? camera.id
              : '',
        ) ?? null,
    }));
  }

  private async addActiveIncidentCounts(
    tenantId: string,
    cameras: LiveCameraRow[],
  ): Promise<LiveCameraRow[]> {
    const withUnknownCounts = cameras.map((camera) => ({
      ...camera,
      activeIncidentCountToday: null,
    }));
    try {
      const siteResponse = await firstValueFrom(
        this.topologyClient.send<unknown>(
          { cmd: 'sites.list' },
          withInternalToken({ tenantId }),
        ),
      );
      const sites = Array.isArray(siteResponse)
        ? siteResponse
        : (siteResponse as { data?: unknown } | null)?.data;
      if (!Array.isArray(sites)) return withUnknownCounts;
      const policiesBySite = new Map<
        string,
        { timeZone?: string; dayStartsAt: string }
      >();
      for (const value of sites) {
        if (!value || typeof value !== 'object') continue;
        const site = value as {
          id?: unknown;
          timezone?: unknown;
          reportingTimePolicy?: {
            ianaTimezone?: unknown;
            businessDayStartsAt?: unknown;
          };
        };
        if (typeof site.id !== 'string' || !site.id.trim()) continue;
        const timeZone =
          typeof site.reportingTimePolicy?.ianaTimezone === 'string'
            ? site.reportingTimePolicy.ianaTimezone
            : typeof site.timezone === 'string'
              ? site.timezone
              : undefined;
        const dayStartsAt =
          typeof site.reportingTimePolicy?.businessDayStartsAt === 'string'
            ? site.reportingTimePolicy.businessDayStartsAt
            : '00:00';
        policiesBySite.set(site.id, { timeZone, dayStartsAt });
      }

      const now = Date.now();
      const cameraDays = withUnknownCounts.flatMap((camera) => {
        const cameraId = camera.cameraId ?? camera.id;
        const siteId = camera.siteId ?? camera.site;
        if (!cameraId || !siteId) return [];
        const policy = policiesBySite.get(siteId);
        if (!policy?.timeZone) return [];
        const dayStart = siteReportingDayStart(
          now,
          policy.timeZone,
          policy.dayStartsAt,
        );
        return dayStart === null ? [] : [{ cameraId, dayStart }];
      });
      if (!cameraDays.length) return withUnknownCounts;

      const countResponse = await firstValueFrom(
        this.incidentsClient.send<unknown>(
          { cmd: 'alerts.incidents.camera_counts' },
          withInternalToken({ tenantId, cameraDays }),
        ),
      );
      const counts = (countResponse as { counts?: unknown } | null)?.counts;
      if (!Array.isArray(counts)) return withUnknownCounts;
      const countByCamera = new Map<string, number>();
      for (const value of counts) {
        if (!value || typeof value !== 'object') continue;
        const row = value as { cameraId?: unknown; count?: unknown };
        if (
          typeof row.cameraId === 'string' &&
          typeof row.count === 'number' &&
          Number.isFinite(row.count)
        ) {
          countByCamera.set(row.cameraId, row.count);
        }
      }
      return withUnknownCounts.map((camera) => ({
        ...camera,
        activeIncidentCountToday:
          countByCamera.get(camera.cameraId ?? camera.id ?? '') ?? null,
      }));
    } catch (error) {
      this.logger.warn(
        `Could not load active incident counts for tenant ${tenantId}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return withUnknownCounts;
    }
  }

  async listAuthorizedCameras(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    filters?: LiveCameraFilters,
  ) {
    const resolvedTenantId = requireTenant(tenantId);
    const principalIds = getPrincipalIds(user);
    const siteId = this.normalizeValue(filters?.siteId) || undefined;
    const payload: LiveCamerasMessage = withInternalToken({
      tenantId: resolvedTenantId,
      ...(siteId ? { siteId } : {}),
      authContext:
        principalIds.length > 0
          ? {
              principalType: user?.principalType ?? 'user',
              principalIds,
              permissionId: 'camera.streams.read',
              sourceIp: sourceIp?.trim() || undefined,
            }
          : undefined,
    });
    return (await firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.live.cameras },
        parseApiGatewayCommandPayload(
          API_GATEWAY_INTERNAL_COMMANDS.live.cameras,
          payload,
        ),
      ),
    )) as LiveCameraRow[];
  }

  async authorizeStreamAccess(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    target?: StreamAccessTarget,
    cameraSource: 'live' | 'registry' = 'live',
  ): Promise<AuthorizedStreamAccess> {
    const resolvedTenantId = requireTenant(tenantId);
    const principalIds = getPrincipalIds(user);
    const access: AuthorizedStreamAccess = {
      subject: this.resolveAuthorizedSubject(user, principalIds),
      tenantId: resolvedTenantId,
      principalType: user?.principalType ?? 'user',
      principalIds,
    };

    if (!target) {
      return access;
    }

    const agentId = this.requireNonEmpty(target.agentId, 'agentId');
    const cameraId = this.requireNonEmpty(target.cameraId, 'cameraId');
    const cameras = cameraSource === 'registry'
      ? await this.listAuthorizedCameraReferences(access, sourceIp)
      : await this.listAuthorizedCameras(resolvedTenantId, user, sourceIp);
    const camera = Array.isArray(cameras)
      ? cameras.find((row) => this.cameraMatches(row, agentId, cameraId))
      : undefined;

    if (!camera) {
      throw new ForbiddenException('camera access denied');
    }

    return {
      ...access,
      agentId,
      cameraId,
      camera,
    };
  }

  async resolveConnectorCamera(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    target: StreamAccessTarget & { resourceId: string },
  ) {
    if (user?.principalType !== 'user' || getPrincipalIds(user).length === 0)
      throw new ForbiddenException('viewer camera binding denied');

    const cameras = await this.listAuthorizedCameras(tenantId, user, sourceIp);
    if (!Array.isArray(cameras))
      throw new ServiceUnavailableException('camera authority is temporarily unavailable');
    const candidates = cameras.filter((camera) => camera &&
      (camera.id === target.resourceId || (camera.agentId === target.agentId && camera.cameraId === target.cameraId)));
    const camera = candidates[0];
    if (candidates.length !== 1 || !camera || camera.id !== target.resourceId ||
        camera.agentId !== target.agentId || camera.cameraId !== target.cameraId)
      throw new ForbiddenException('viewer camera binding denied');

    const peer = camera.streamRuntime?.viewerPeer;
    // Projection can promote an otherwise ready connector to online when its media path is ready.
    const [selected] = camera.status !== 'online' && peer?.ready === true && peer.running === true
      ? await this.projectCameras(tenantId, user, [camera], { includeIncidentCounts: false })
      : [camera];
    if (!selected || selected.id !== camera.id || selected.agentId !== camera.agentId || selected.cameraId !== camera.cameraId)
      throw new ServiceUnavailableException('camera routing is temporarily unavailable');

    return {
      id: selected.id,
      agentId: selected.agentId,
      cameraId: selected.cameraId,
      status: selected.status,
      streamRuntime: peer ? { viewerPeer: {
        running: peer.running, ready: peer.ready, reportedAt: peer.reportedAt,
        signalingScope: peer.signalingScope,
      } } : undefined,
    };
  }

  private async listAuthorizedCameraReferences(access: AuthorizedStreamAccess, sourceIp?: string) {
    if (access.principalIds.length === 0) throw new UnauthorizedException('subject is required');
    const response = await firstValueFrom(this.topologyClient.send<{ items?: LiveCameraRow[] }>(
      { cmd: 'cameras.registry' },
      withInternalToken({
        tenantId: access.tenantId,
        authContext: {
          principalType: access.principalType,
          principalIds: access.principalIds,
          permissionId: 'camera.streams.read',
          sourceIp: sourceIp?.trim() || undefined,
        },
      }),
    )).catch(() => {
      throw new ServiceUnavailableException('camera inventory is temporarily unavailable');
    });
    return response?.items;
  }

  async issueViewerPeerAccess(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    target: StreamAccessTarget & { resourceId?: string; sessionId: string },
  ) {
    const access = await this.authorizeStreamAccess(
      tenantId,
      user,
      sourceIp,
      target,
    );
    const resourceId = access.camera?.id;
    if (
      access.principalType !== 'user' ||
      !resourceId ||
      (target.resourceId !== undefined && resourceId !== target.resourceId)
    ) {
      throw new ForbiddenException('viewer camera binding denied');
    }
    const issued = await this.rtspAuth.issueViewerPeerTicket({
      tenantId: access.tenantId,
      subject: access.subject,
      agentId: target.agentId,
      cameraId: target.cameraId,
      resourceId,
      sessionId: target.sessionId,
    });
    return {
      ...issued,
      target: {
        agentId: target.agentId,
        cameraId: target.cameraId,
        resourceId,
      },
    };
  }

  async manageAiSession(
    action: 'create' | 'renew' | 'close',
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    input: {
      agentId?: string;
      cameraId?: string;
      idempotencyKey?: string;
      sessionId?: string;
    },
  ) {
    if (
      user?.principalType !== 'client' ||
      user.authnMethod !== 'service-client-mtls'
    ) {
      throw new UnauthorizedException(
        'active service client certificate required',
      );
    }
    if (!this.liveControl)
      throw new ServiceUnavailableException('live owner unavailable');
    const identity = {
      tenantId: requireTenant(tenantId),
      clientId: user.sub,
      sessionId: input.sessionId,
    };
    let record: AiLiveSession | undefined;
    let sessionAction: 'prepare' | 'renew' | 'close' =
      action === 'create' ? 'prepare' : action;
    if (action !== 'create')
      record = await this.liveControl.aiSession('get', identity);
    const agentId =
      record?.agentId ?? this.requireNonEmpty(input.agentId ?? '', 'agentId');
    let cameraId =
      record?.cameraId ??
      this.requireNonEmpty(input.cameraId ?? '', 'cameraId');
    let directFeed: Awaited<ReturnType<LiveService['resolveDirectFeed']>>;
    if (action !== 'close') {
      const access = await this.authorizeStreamAccess(
        tenantId,
        user,
        sourceIp,
        { agentId, cameraId },
      );
      const policies = await this.listAuthoritativeStreamPolicies(tenantId);
      const policy = policies.find(
        (row) => row.id === access.camera?.id,
      )?.streamPolicy;
      if (
        !policy?.aiHdEnabled ||
        !policy.aiHdAllowedClients?.includes(user.sub) ||
        (record && record.resourceId !== access.camera?.id)
      ) {
        throw new ForbiddenException('direct AI camera permission denied');
      }
      if (policy.aiHdDelivery !== 'direct') {
        throw new ForbiddenException(
          'camera is not configured for direct AI delivery; use /api/live/rtsp-access for cloud delivery',
        );
      }
      const sourceCameraId = this.cameraSourceId(access.camera);
      if (record && record.cameraId !== sourceCameraId) {
        throw new ConflictException(
          'AI session source binding changed; create a new session with a fresh idempotency key',
        );
      }
      cameraId = sourceCameraId;
      const listener = access.camera?.streamRuntime?.directFeed;
      if (!listener?.running)
        throw new ServiceUnavailableException('direct AI listener unavailable');
      directFeed = {
        delivery: 'direct',
        running: true,
        bindHost: listener.bindHost,
        rtspPort: listener.rtspPort,
      };
      record = await this.liveControl.aiSession(
        action === 'create' ? 'prepare' : 'prepare-renew',
        {
          ...identity,
          idempotencyKey: input.idempotencyKey,
          agentId,
          cameraId,
          resourceId: access.camera?.id,
        },
      );
      // An idempotent create can return an already-applied lease whose control
      // assertion is now too old for connector admission. Advance through the
      // owner, then obtain a new connector acknowledgement before issuing a ticket.
      if (
        action === 'create' &&
        record.state === 'active' &&
        record.issuedAt + 30 <= Math.floor(Date.now() / 1000)
      ) {
        record = await this.liveControl.aiSession('prepare-renew', {
          ...identity,
          sessionId: record.sessionId,
          agentId,
          cameraId,
          resourceId: access.camera?.id,
        });
        sessionAction = 'renew';
      }
    } else {
      record = await this.liveControl.aiSession('close', identity);
    }
    const path = this.mediaPath(
      record.tenantId, record.agentId, record.cameraId, 'hd_ai',
    );
    const token = await this.rtspAuth.issueAiSessionLease({
      ...record,
      subject: user.sub,
      path,
      sessionAction,
    });
    const ack = await this.applyAiSessionControl(record, token);
    if (action === 'close')
      return { sessionId: record.sessionId, state: 'closed' as const };
    const applied = await this.liveControl.aiSession('applied', {
      ...identity,
      sessionId: record.sessionId,
      revision: record.revision,
      appliedExpiry: ack.appliedExpiry,
    });
    this.logger.log({
      event: 'ai-session-applied', tenantId: applied.tenantId,
      sessionId: applied.sessionId, revision: applied.appliedRevision,
      agentId: applied.agentId, cameraId: applied.cameraId,
      appliedExpiry: applied.appliedLeaseExpiresAt,
    });
    const result = {
      sessionId: applied.sessionId,
      revision: applied.appliedRevision,
      expiresAt: new Date(applied.appliedLeaseExpiresAt * 1000).toISOString(),
      renewAfterSec: 60,
    };
    if (action === 'renew') return result;
    const admission = await this.rtspAuth.issueReadTicket({
      tenantId,
      subject: user.sub,
      principalType: 'client',
      agentId: record.agentId,
      cameraId: record.cameraId,
      variant: 'hd_ai',
      path,
      directFeed,
      protocol: 'rtsp',
      clientSurface: 'machine',
      aiSession: {
        sessionId: record.sessionId,
        revision: record.revision,
        leaseExpiresAt: record.leaseExpiresAt,
      },
    });
    return { ...result, admission };
  }

  async revokeAiSession(identity: {
    tenantId: string;
    clientId: string;
    sessionId: string;
  }) {
    if (!this.liveControl)
      throw new ServiceUnavailableException('live owner unavailable');
    const record = await this.liveControl.aiSession('close', identity);
    const token = await this.rtspAuth.issueAiSessionLease({
      ...record,
      subject: record.clientId,
      path: this.mediaPath(
        record.tenantId,
        record.agentId,
        record.cameraId,
        'hd_ai',
      ),
      sessionAction: 'close',
    });
    await this.applyAiSessionControl(record, token);
    return { sessionId: record.sessionId, state: 'closed' as const };
  }

  private async applyAiSessionControl(record: AiLiveSession, token: string) {
    const base = resolveAllowlistedBaseUrl(
      'AI session control',
      [process.env.MQTT_BRIDGE_INTERNAL_BASE, process.env.MQTT_BRIDGE_API_BASE],
      'http://mqtt-bridge:4000',
      MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS,
    );
    const internal = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internal)
      throw new ServiceUnavailableException(
        'AI control authentication unavailable',
      );
    this.logger.log({
      event: 'ai-session-control-requested', tenantId: record.tenantId,
      sessionId: record.sessionId, revision: record.revision,
      agentId: record.agentId, cameraId: record.cameraId,
      leaseExpiresAt: record.leaseExpiresAt,
    });
    const response = await fetchWithTimeoutAndRetry(
      `${base}/bridge/ai-session`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': internal,
        },
        body: JSON.stringify({
          tenantId: record.tenantId,
          agentId: record.agentId,
          cameraId: record.cameraId,
          token,
        }),
        timeoutMs: 5_000,
        retries: 1,
        cache: 'no-store',
        policy: {
          label: 'AI session control',
          allowedBaseUrls: MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS,
        },
      },
    );
    if (!response.ok) {
      this.logger.warn({
        event: 'ai-session-control-unconfirmed', tenantId: record.tenantId,
        sessionId: record.sessionId, revision: record.revision,
        status: response.status,
      });
      throw new ServiceUnavailableException(
        'connector authorization not confirmed',
      );
    }
    const ack = (await response.json()) as {
      sessionId?: string;
      revision?: number;
      appliedExpiry?: number;
    };
    if (
      ack.sessionId !== record.sessionId ||
      ack.revision !== record.revision ||
      !Number.isSafeInteger(ack.appliedExpiry)
    ) {
      throw new ServiceUnavailableException(
        'connector authorization acknowledgement invalid',
      );
    }
    this.logger.log({
      event: 'ai-session-connector-acknowledged', tenantId: record.tenantId,
      sessionId: ack.sessionId, revision: ack.revision,
      agentId: record.agentId, cameraId: record.cameraId,
      appliedExpiry: ack.appliedExpiry,
    });
    return ack;
  }

  async issueRtspReadAccess(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    target: RtspReadAccessTarget,
  ) {
    const agentId = this.requireNonEmpty(target.agentId, 'agentId');
    const requestedCameraId = this.requireNonEmpty(target.cameraId, 'cameraId');
    const variant = this.requireLiveReadStreamVariant(target.variant);
    const access = await this.authorizeStreamAccess(tenantId, user, sourceIp, {
      agentId,
      cameraId: requestedCameraId,
    });
    if (variant === 'hd_ai' && access.principalType !== 'client') {
      throw new ForbiddenException(
        'HD_AI viewing requires an authorized machine service client',
      );
    }
    const cameraId = this.cameraSourceId(access.camera);
    const clientSurface =
      access.principalType === 'client' || access.principalType === 'device'
        ? 'machine'
        : target.clientSurface === 'mobile'
          ? 'mobile'
          : 'web';
    const path = this.mediaPath(access.tenantId, agentId, cameraId, variant);
    // Only the ai_hd feed can be served direct, so no other variant pays for the
    // authority read.
    const directFeed =
      variant === 'hd_ai'
        ? await this.resolveDirectFeed(access.tenantId, access.camera)
        : undefined;
    const issued = await this.rtspAuth.issueReadTicket({
      ...(directFeed ? { directFeed } : {}),
      tenantId: access.tenantId,
      subject: access.subject,
      principalType: access.principalType,
      principalIds: access.principalIds,
      parentSid: user?.sid,
      parentJti: user?.jti,
      authorizationRevision: this.resolveAuthorizationRevision(user),
      protocol: target.protocol,
      clientSurface,
      agentId,
      cameraId,
      variant,
      path,
    });

    return {
      transport: 'rtsp' as const,
      networkScope: 'private' as const,
      rtspUrl: issued.readUrl,
      baseUrl: issued.baseUrl,
      username: issued.username,
      password: issued.password,
      path: issued.path,
      variant,
      delivery: issued.delivery,
      expiresAt: issued.expiresAt,
      expiresInSec: issued.expiresInSec,
      principalType: access.principalType,
      protocol: target.protocol,
    };
  }

  /**
   * Combines the two halves of the direct-feed decision, which have different owners.
   *
   * The delivery decision is read from Runtime Config Controller, which owns it. It is
   * deliberately not read off the camera row: the camera projections carry a mirror that
   * is refreshed from Topology upwards, so a row can name `cloud` for a camera the
   * authority already flipped to `direct`, and the ticket would then point at a sink that
   * carries no frames. An unreachable authority therefore fails the mint rather than
   * silently taking the cloud branch.
   *
   * The listener address is the connector's own report of its direct listener, carried on
   * the camera row's `streamRuntime`. It is routing telemetry, never an authorization
   * input, and the ticket minter fails closed when it is absent or not running.
   */
  private async resolveDirectFeed(tenantId: string, camera?: LiveCameraRow) {
    const policyById = indexStreamPoliciesById(
      await this.listAuthoritativeStreamPolicies(tenantId),
    );
    const policy = [camera?.id, camera?.cameraId]
      .map((id) => (id ? policyById.get(id.trim()) : undefined))
      .find(Boolean);
    if (policy?.streamPolicy?.aiHdDelivery !== 'direct') {
      return undefined;
    }
    const reported = camera?.streamRuntime?.directFeed;
    return {
      delivery: 'direct' as const,
      running: reported?.running === true,
      bindHost: reported?.bindHost,
      rtspPort: reported?.rtspPort,
    };
  }

  /** Seam for tests; see `runtime-config-stream-policy`. */
  async listAuthoritativeStreamPolicies(tenantId: string) {
    return listAuthoritativeStreamPolicies(tenantId);
  }

  async requestPtz(
    body: PtzCommand,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const target = await this.authorizeTargetPermission(
      tenantId,
      user,
      sourceIp,
      {
        agentId: body.agentId,
        cameraId: body.camId,
      },
      'camera.ptz.control',
    );
    const baseUrl = resolveAllowlistedBaseUrl(
      'mqtt bridge ptz',
      [process.env.MQTT_BRIDGE_INTERNAL_BASE, process.env.MQTT_BRIDGE_API_BASE],
      'http://mqtt-bridge:4000',
      MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS,
    );
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }

    let response: Response;
    try {
      response = await fetchWithTimeoutAndRetry(`${baseUrl}/bridge/ptz`, {
        method: 'POST',
        policy: {
          label: 'mqtt bridge ptz',
          allowedBaseUrls: MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS,
        },
        headers: {
          'content-type': 'application/json',
          'x-internal-token': token,
        },
        body: JSON.stringify({
          tenantId: target.tenantId,
          ...body,
        }),
        cache: 'no-store',
        timeoutMs: Number(process.env.LIVE_PTZ_INTERNAL_TIMEOUT_MS ?? 3000),
        retries: Number(process.env.LIVE_PTZ_INTERNAL_RETRIES ?? 1),
      });
    } catch {
      throw new BadGatewayException('ptz request failed');
    }
    const text = await response.text();
    let payload: Record<string, unknown> = {};
    if (text) {
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        payload = {};
      }
    }
    if (!response.ok) {
      const message =
        typeof payload?.error === 'string'
          ? payload.error
          : 'ptz request failed';
      if (response.status === 400) {
        throw new BadRequestException(message);
      }
      if (response.status === 401) {
        throw new UnauthorizedException(message);
      }
      if (response.status === 403) {
        throw new ForbiddenException(message);
      }
      throw new BadGatewayException(message);
    }
    return payload;
  }

  private async authorizeTargetPermission(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    target: StreamAccessTarget,
    permissionId: string,
  ) {
    const resolvedTenantId = requireTenant(tenantId);
    const agentId = this.requireNonEmpty(target.agentId, 'agentId');
    const cameraId = this.requireNonEmpty(target.cameraId, 'cameraId');
    const principalIds = getPrincipalIds(user);
    if (!principalIds.length) {
      throw new UnauthorizedException('user context is required');
    }
    if (!this.permissionsResolver) {
      throw new ForbiddenException('camera access denied');
    }

    const allowedCameraIds =
      await this.permissionsResolver.resolveAllowedCameraIds(
        resolvedTenantId,
        user?.principalType ?? 'user',
        principalIds,
        permissionId,
        sourceIp?.trim() || undefined,
      );
    const allowed = new Set(
      allowedCameraIds
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    );
    if (!allowed.has(cameraId) && !allowed.has(`${agentId}-${cameraId}`)) {
      throw new ForbiddenException('camera access denied');
    }

    return {
      tenantId: resolvedTenantId,
      agentId,
      cameraId,
    };
  }

  private requireNonEmpty(value: string, field: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new BadRequestException(`${field} is required`);
    }
    return trimmed;
  }

  private mediaPath(
    tenantId: string,
    agentId: string,
    cameraId: string,
    variant: LiveReadStreamVariant,
  ) {
    return `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
  }

  private resolveAuthorizedSubject(
    user: RequestUser | undefined,
    principalIds: string[],
  ) {
    if (!user) {
      throw new UnauthorizedException('user context is required');
    }

    if (user.principalType === 'client') {
      const stableClientId =
        principalIds.find(
          (principalId) =>
            principalId !== user.sub &&
            !principalId.startsWith('service-account-'),
        ) ?? principalIds.find((principalId) => principalId !== user.sub);
      if (stableClientId) {
        return stableClientId;
      }
    }

    const subject = user.sub?.trim();
    if (subject) {
      return subject;
    }

    const fallback = principalIds.find(Boolean);
    if (fallback) {
      return fallback;
    }

    throw new UnauthorizedException('subject is required');
  }

  private cameraMatches(row: LiveCameraRow, agentId: string, cameraId: string) {
    const rowAgentId = this.normalizeValue(row.agentId);
    const rowCameraId = this.normalizeValue(row.cameraId);
    const rowId = this.normalizeValue(row.id);
    return (
      rowAgentId === agentId &&
      (rowCameraId === cameraId ||
        rowId === `${agentId}-${cameraId}` ||
        rowId === cameraId)
    );
  }

  private cameraSourceId(camera?: LiveCameraRow) {
    const sourceId = this.normalizeValue(camera?.cameraId);
    if (!sourceId) {
      throw new ServiceUnavailableException('camera source identity unavailable');
    }
    return sourceId;
  }

  private normalizeValue(value?: string) {
    return value?.trim() ?? '';
  }

  private requireLiveReadStreamVariant(value: string): LiveReadStreamVariant {
    if (
      value === 'sd' ||
      value === 'sd_h264' ||
      value === 'hd_hevc' ||
      value === 'hd_ai'
    ) {
      return value;
    }
    throw new BadRequestException(
      'variant must be one of sd|sd_h264|hd_hevc|hd_ai',
    );
  }

  private resolveAuthorizationRevision(user?: RequestUser) {
    const raw = user?.raw as Record<string, unknown> | undefined;
    const value =
      raw?.authorizationRevision ??
      raw?.authorization_revision ??
      raw?.authzVersion ??
      raw?.authz_version;
    return typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0
      ? value
      : undefined;
  }
}
