import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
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

type InternalMessage = {
  internalToken?: string;
};

type LiveCamerasMessage = InternalMessage & {
  tenantId: string;
  siteId?: string;
  authContext?: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
  };
};

type LiveCameraFilters = {
  siteId?: string;
};

type PtzCommand = {
  agentId: string;
  camId: string;
  action: 'up' | 'down' | 'left' | 'right' | 'zoom_in' | 'zoom_out' | 'stop';
  speed?: number;
  duration?: number;
};

type LiveCameraRow = {
  id?: string;
  cameraId?: string;
  agentId?: string;
  status?: 'online' | 'offline' | 'error';
  streams?: {
    sd?: string;
    sdH264?: string;
    hd?: string;
  };
  streamCapabilities?: Record<string, unknown>;
  streamRuntime?: {
    directFeed?: {
      active?: boolean;
      running?: boolean;
      bindHost?: string;
      rtspPort?: number;
      lastError?: string;
      lastErrorDetail?: string;
      appliedClients?: string[];
      lastTicketAcceptedAt?: number;
      lastDenyReason?: string;
      authHeartbeatAt?: number;
      authSessions?: number;
      kickedTotal?: number;
      controlPlaneAgeSec?: number;
      jwksKid?: string;
    };
  };
};

type StreamAccessTarget = {
  agentId: string;
  cameraId: string;
};

type StreamVariant = 'sd' | 'sd_h264' | 'hd_hevc' | 'hd_ai';

type RtspReadAccessTarget = StreamAccessTarget & {
  variant: StreamVariant;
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

@Injectable()
export class LiveService {
  private readonly alertsClient: ClientProxy;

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
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  async listCameras(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    filters?: LiveCameraFilters,
  ) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const cameras = await this.listAuthorizedCameras(
      resolvedTenantId,
      user,
      sourceIp,
      filters,
    );
    if (!Array.isArray(cameras) || cameras.length === 0) {
      return cameras;
    }

    if (!this.liveControl) {
      return cameras;
    }
    return await this.liveControl.project(
      this.liveControl.identity(resolvedTenantId, user),
      cameras,
    );
  }

  async listAuthorizedCameras(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    filters?: LiveCameraFilters,
  ) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const principalIds = this.getPrincipalIds(user);
    const siteId = this.normalizeValue(filters?.siteId) || undefined;
    const payload: LiveCamerasMessage = this.withInternalToken({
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
    }) as LiveCamerasMessage;
    return (await firstValueFrom(
      this.alertsClient.send(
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
  ): Promise<AuthorizedStreamAccess> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const principalIds = this.getPrincipalIds(user);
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
    const cameras = (await this.listAuthorizedCameras(
      resolvedTenantId,
      user,
      sourceIp,
    )) as LiveCameraRow[];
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

  async issueRtspReadAccess(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    target: RtspReadAccessTarget,
  ) {
    const agentId = this.requireNonEmpty(target.agentId, 'agentId');
    const cameraId = this.requireNonEmpty(target.cameraId, 'cameraId');
    const variant = this.requireStreamVariant(target.variant);
    const access = await this.authorizeStreamAccess(tenantId, user, sourceIp, {
      agentId,
      cameraId,
    });
    if (variant === 'hd_ai' && access.principalType !== 'client') {
      throw new ForbiddenException(
        'HD_AI viewing requires an authorized machine service client',
      );
    }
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
    const resolvedTenantId = this.requireTenant(tenantId);
    const agentId = this.requireNonEmpty(target.agentId, 'agentId');
    const cameraId = this.requireNonEmpty(target.cameraId, 'cameraId');
    const principalIds = this.getPrincipalIds(user);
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

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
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
    variant: StreamVariant,
  ) {
    return `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
  }

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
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

  private normalizeValue(value?: string) {
    return value?.trim() ?? '';
  }

  private requireStreamVariant(value: string): StreamVariant {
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
