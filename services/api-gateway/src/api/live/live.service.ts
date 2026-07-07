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
};

type StreamAccessTarget = {
  agentId: string;
  cameraId: string;
};

type StreamVariant = 'sd' | 'sd_h264' | 'hd_hevc' | 'hd_ai';

type RtspReadAccessTarget = StreamAccessTarget & {
  variant: StreamVariant;
};

type AuthorizedStreamAccess = {
  subject: string;
  tenantId: string;
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  agentId?: string;
  cameraId?: string;
};

@Injectable()
export class LiveService {
  private readonly alertsClient: ClientProxy;
  private readonly maxHdTtlSec = Math.max(
    1,
    Number(process.env.LIVE_HD_MAX_TTL_SEC ?? 600),
  );

  constructor(
    private readonly rtspAuth: RtspAuthService,
    @Optional()
    private readonly permissionsResolver?: PermissionsResolverService,
  ) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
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
    const cameras = (await firstValueFrom(
      this.alertsClient.send({ cmd: 'live.cameras' }, payload),
    )) as LiveCameraRow[];
    if (!Array.isArray(cameras) || cameras.length === 0) {
      return cameras;
    }

    const readyPathDetails =
      typeof this.rtspAuth.listReadyPublishPathDetails === 'function'
        ? await this.rtspAuth.listReadyPublishPathDetails()
        : new Map(
            Array.from(await this.rtspAuth.listReadyPublishPaths()).map(
              (path) => [path, { tracks: [] }],
            ),
          );
    if (!readyPathDetails.size) {
      return cameras;
    }
    const readyPaths = new Set(readyPathDetails.keys());

    return cameras.map((camera) => {
      const agentId = this.normalizeValue(camera.agentId);
      const cameraId = this.normalizeValue(camera.cameraId);
      if (!agentId || !cameraId) {
        return camera;
      }
      const sdPath = this.mediaPath(resolvedTenantId, agentId, cameraId, 'sd');
      const sdH264Path = this.mediaPath(
        resolvedTenantId,
        agentId,
        cameraId,
        'sd_h264',
      );
      const hdPath = this.mediaPath(
        resolvedTenantId,
        agentId,
        cameraId,
        'hd_hevc',
      );
      const existingSdStream = this.normalizeValue(camera.streams?.sd);
      const sdReady = readyPaths.has(sdPath);
      const sdH264Ready = readyPaths.has(sdH264Path);
      const hdReady = readyPaths.has(hdPath);
      const sdCapability = this.buildSdPlaybackCapability(
        sdReady,
        readyPathDetails.get(sdPath)?.tracks ?? [],
      );
      const streamCapabilities = sdCapability
        ? {
            ...(camera.streamCapabilities ?? {}),
            sd: sdCapability,
            ...(sdH264Ready
              ? {
                  sdH264: {
                    codec: 'h264',
                    ready: true,
                    browserPlayable: true,
                    preferredPlayback: 'whep',
                  },
                }
              : {}),
          }
        : camera.streamCapabilities;
      return {
        ...camera,
        status: sdReady || hdReady ? 'online' : camera.status,
        streams: {
          sd: sdReady ? sdPath : existingSdStream,
          hd: hdReady ? hdPath : '',
          ...(sdH264Ready ? { sdH264: sdH264Path } : {}),
        },
        ...(streamCapabilities ? { streamCapabilities } : {}),
      };
    });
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
    const cameras = (await this.listCameras(
      resolvedTenantId,
      user,
      sourceIp,
    )) as LiveCameraRow[];
    const allowed = Array.isArray(cameras)
      ? cameras.some((row) => this.cameraMatches(row, agentId, cameraId))
      : false;

    if (!allowed) {
      throw new ForbiddenException('camera access denied');
    }

    return {
      ...access,
      agentId,
      cameraId,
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
    const path = this.mediaPath(access.tenantId, agentId, cameraId, variant);
    const issued = await this.rtspAuth.issueReadTicket({
      tenantId: access.tenantId,
      subject: access.subject,
      principalType: access.principalType,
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
      expiresAt: issued.expiresAt,
      expiresInSec: issued.expiresInSec,
      principalType: access.principalType,
    };
  }

  async requestHdForward(
    body: {
      agentId: string;
      cameraId: string;
      hdForward: boolean;
      ttlSec?: number;
      reason?: string;
      leaseId?: string;
      surfaceId?: string;
      tabId?: string;
      activeLeaseCount?: number;
      warmLeaseCount?: number;
      targetWarmLevel?: 'source' | 'hevc';
    },
    tenantId: string,
  ) {
    const baseUrl = resolveAllowlistedBaseUrl(
      'mqtt bridge live hd',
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
      response = await fetchWithTimeoutAndRetry(`${baseUrl}/bridge/live-hd`, {
        method: 'POST',
        policy: {
          label: 'mqtt bridge live hd',
          allowedBaseUrls: MQTT_BRIDGE_INTERNAL_ALLOWED_BASE_URLS,
        },
        headers: {
          'content-type': 'application/json',
          'x-internal-token': token,
        },
        body: JSON.stringify({
          tenantId: this.requireTenant(tenantId),
          ...body,
          ttlSec: this.normalizeHdTtlSec(body.hdForward, body.ttlSec),
        }),
        cache: 'no-store',
        timeoutMs: Number(process.env.LIVE_HD_INTERNAL_TIMEOUT_MS ?? 3000),
        retries: Number(process.env.LIVE_HD_INTERNAL_RETRIES ?? 1),
      });
    } catch {
      throw new BadGatewayException('live hd request failed');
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
          : 'live hd request failed';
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

  private buildSdPlaybackCapability(sdReady: boolean, tracks: string[]) {
    if (!sdReady || tracks.length === 0) {
      return null;
    }
    const codec = this.normalizeCodec(tracks[0]);
    if (!codec) {
      return null;
    }
    const browserPlayable = this.isBrowserPlayableWhepCodec(codec);
    return {
      codec,
      ready: true,
      browserPlayable,
      preferredPlayback: 'whep',
      fallbackPlayback: 'mqtt_jpeg',
      requiresPlaybackProbe: !browserPlayable,
    };
  }

  private normalizeCodec(track: string) {
    const normalized = track.trim().toLowerCase();
    if (normalized === 'h264') return 'h264';
    if (normalized === 'h265' || normalized === 'hevc') return 'h265';
    return normalized;
  }

  private isBrowserPlayableWhepCodec(codec: string) {
    return ['h264', 'vp8', 'vp9', 'av1'].includes(codec);
  }

  private normalizeHdTtlSec(hdForward: boolean, ttlSec?: number) {
    if (!hdForward) {
      return 0;
    }
    const normalizedTtl = Number(ttlSec);
    if (!Number.isFinite(normalizedTtl)) {
      return undefined;
    }
    return Math.max(1, Math.min(this.maxHdTtlSec, Math.floor(normalizedTtl)));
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
}
