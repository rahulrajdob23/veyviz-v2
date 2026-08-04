import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  MobileLiveTargetSchema,
  type MobileLiveTarget,
} from '@veyviz/contracts';
import type { RequestUser } from '../../auth/types';
import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { resolveAllowlistedBaseUrl } from '../../common/outbound-target-policy';
import { LiveService } from '../live/live.service';
import { RtspAuthService } from '../../services/rtsp-auth.service';
import { LiveSdTranscodeLeaseService } from '../live/live-sd-transcode-lease.service';
import type { LiveCameraRow } from '../live/live-camera-row';

type MobileVideoCodec = 'h265' | 'h264' | 'vp9' | 'vp8' | 'av1';
type MobilePlaybackCapabilities = {
  transport: 'webrtc';
  videoCodecs: MobileVideoCodec[];
  adaptiveDecoderFallback: boolean;
  hardwareVideoCodecs?: MobileVideoCodec[];
  softwareVideoCodecs?: MobileVideoCodec[];
  maxDecodeWidth?: number;
  maxDecodeHeight?: number;
};

type MobileLiveTargetRequest = {
  cameraId: string;
  agentId?: string;
  resourceId?: string;
  surfaceId?: string;
  playbackCapabilities?: MobilePlaybackCapabilities;
};

type WhepTarget = {
  tenantId: string;
  agentId: string;
  cameraId: string;
  mediaPath: string;
  upstreamPath: string;
  variant: 'sd' | 'sd_h264';
};

export type MobileWhepProxyResponse = {
  status: number;
  contentType?: string;
  etag?: string;
  location?: string;
  body: Buffer;
};

const MOBILE_WHEP_PROXY_PREFIX = '/api/mobile/v1/live/whep/';
const MOBILE_WHEP_ALLOWED_BASE_URLS = [
  'http://mediamtx:8889',
  'https://mediamtx:8889',
];
const MOBILE_WHEP_MAX_RESPONSE_BYTES = 1_000_000;

@Injectable()
export class MobileLiveService {
  constructor(
    private readonly liveService: LiveService,
    private readonly rtspAuth: RtspAuthService,
    private readonly sdH264Leases: LiveSdTranscodeLeaseService,
  ) {}

  async listCameras(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    siteId?: string,
  ) {
    const cameras = (await this.liveService.listCameras(
      tenantId,
      user,
      sourceIp,
      siteId ? { siteId } : undefined,
    )) as LiveCameraRow[];
    if (!Array.isArray(cameras)) return [];
    const generatedAt = new Date().toISOString();
    return cameras.flatMap((camera) => {
      const resourceId = camera.id?.trim();
      const cameraId = camera.cameraId?.trim();
      const agentId = camera.agentId?.trim();
      const cameraName = camera.name?.trim();
      if (!resourceId || !cameraId || !agentId || !cameraName) return [];
      const status = camera.status?.trim().toLowerCase();
      const sourceStatus =
        status === 'online'
          ? 'online'
          : status === 'offline'
            ? 'offline'
            : 'unknown';
      const reasonCode =
        sourceStatus === 'unknown' ? 'live_status_unknown' : undefined;
      return [
        MobileLiveTargetSchema.parse({
          identity: {
            resourceId,
            cameraId,
            agentId,
            siteId: camera.siteId?.trim() || camera.site?.trim() || undefined,
            floorId: camera.floorId?.trim() || undefined,
            zoneId: camera.zoneId?.trim() || undefined,
          },
          location: {
            cameraName,
            siteName: camera.siteName?.trim() || undefined,
            floorName:
              camera.floorName?.trim() ||
              camera.floorLabel?.trim() ||
              undefined,
            zoneName:
              camera.zoneName?.trim() || camera.zoneLabel?.trim() || undefined,
          },
          sourceStatus,
          availability:
            sourceStatus === 'online'
              ? 'available'
              : sourceStatus === 'offline'
                ? 'unavailable'
                : 'stale',
          capabilities: {
            live: sourceStatus === 'online',
            qualitySelection: false,
            snapshot: false,
            recordings: false,
            audio: false,
            diagnostics: false,
            reboot: false,
          },
          freshness: {
            generatedAt,
            completeness: 'complete',
            ...(reasonCode ? { reasonCode } : {}),
          },
          ...(Number.isInteger(camera.displayOrder) &&
          Number(camera.displayOrder) >= 0
            ? { displayOrder: Number(camera.displayOrder) }
            : {}),
          ...(reasonCode ? { reasonCode } : {}),
        }) satisfies MobileLiveTarget,
      ];
    });
  }

  async issueWhepSession(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    requestedTarget: string | MobileLiveTargetRequest,
  ) {
    const target = await this.resolveTarget(
      tenantId,
      user,
      sourceIp,
      requestedTarget,
    );
    const selection = nativePlaybackSelection(
      target,
      typeof requestedTarget === 'string'
        ? undefined
        : requestedTarget.playbackCapabilities,
    );
    const { variant } = selection;
    const compatibilityLease =
      variant === 'sd_h264'
        ? await this.sdH264Leases.createLease(
            {
              agentId: target.agentId,
              cameraId: target.cameraId,
              ttlSec: 90,
              surfaceId:
                typeof requestedTarget === 'string'
                  ? `mobile:${target.cameraId}`
                  : requestedTarget.surfaceId?.trim() ||
                    `mobile:${target.cameraId}`,
              tabId: 'native',
              reason: 'native_h264_compatibility',
            },
            tenantId,
            user,
            sourceIp,
          )
        : undefined;
    let issued;
    try {
      if (compatibilityLease) {
        await this.sdH264Leases.waitForPlaybackReady(
          compatibilityLease.playback.targetPath,
        );
      }
      issued = await this.liveService.issueRtspReadAccess(
        tenantId,
        user,
        sourceIp,
        {
          agentId: target.agentId,
          cameraId: target.cameraId,
          variant,
          protocol: 'webrtc',
          clientSurface: 'mobile',
        },
      );
    } catch (error) {
      if (compatibilityLease) {
        await this.sdH264Leases
          .releaseLease(
            compatibilityLease.leaseId,
            { reason: 'playback_failed' },
            tenantId,
            user,
            sourceIp,
          )
          .catch(() => undefined);
      }
      throw error;
    }

    return {
      resourceId: target.resourceId,
      agentId: target.agentId,
      cameraId: target.cameraId,
      transport: 'whep' as const,
      variant,
      codec: selection.codec,
      selectionReason: selection.reason,
      decoderFallback:
        selection.codec === 'h265' &&
        selection.direct &&
        (typeof requestedTarget !== 'string'
          ? requestedTarget.playbackCapabilities?.adaptiveDecoderFallback
          : false)
          ? 'hardware_then_software'
          : 'none',
      whepEndpoint: `${MOBILE_WHEP_PROXY_PREFIX}${this.whepPath(tenantId, target, variant)}`,
      streamToken: issued.password,
      expiresAt: issued.expiresAt,
      expiresInSec: issued.expiresInSec,
      // Route is 'relay' here as a fact, not a guess: this endpoint proxies to
      // the cloud MediaMTX, whose webrtcLocalUDPAddress/webrtcLocalTCPAddress
      // are pinned blank by tools/deploy/validate-helm-runtime-chart.mjs, so it
      // can never offer a host candidate and every session it serves is relayed
      // through coturn. Quality is 'sd' because this path only ever issues the
      // sd / sd_h264 variants - an HD viewer arrives by a different route and
      // must ask for its own lease.
      viewerLease: this.resolveViewerLease({
        route: 'relay',
        quality: 'sd',
        nowMs: Date.now(),
      }),
      ...(compatibilityLease
        ? {
            compatibilityLease: {
              leaseId: compatibilityLease.leaseId,
              expiresAt: compatibilityLease.expiresAt,
              renewAfterMs: compatibilityLease.renewAfterMs,
            },
          }
        : {}),
    };
  }

  /**
   * How long a viewer session may run.
   *
   * Only the relayed path is capped: every byte of it is billed as internet
   * egress, and a forgotten tab is otherwise an open tap. A direct session
   * costs nothing, so capping it would make the cheap path feel worse than the
   * expensive one. An unknown route is treated as relayed, because assuming
   * "direct" on an unsettled negotiation is how an uncapped relay session gets
   * created.
   */
  resolveViewerLease(input: {
    route: 'host' | 'srflx' | 'relay' | 'unknown';
    quality: 'sd' | 'hd';
    nowMs: number;
  }): { expiresAtMs: number | null } {
    if (input.route === 'host' || input.route === 'srflx') {
      return { expiresAtMs: null };
    }
    const minutes = input.quality === 'hd' ? 3 : 5;
    return { expiresAtMs: input.nowMs + minutes * 60 * 1_000 };
  }

  async renewCompatibilityLease(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    leaseId: string,
  ) {
    const lease = await this.sdH264Leases.renewLease(
      leaseId,
      { ttlSec: 90, reason: 'native_live_renew' },
      tenantId,
      user,
      sourceIp,
    );
    return {
      leaseId: lease.leaseId,
      state: lease.state,
      expiresAt: lease.expiresAt,
      renewAfterMs: lease.renewAfterMs,
    };
  }

  async releaseCompatibilityLease(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    leaseId: string,
    reason: string,
  ) {
    const lease = await this.sdH264Leases.releaseLease(
      leaseId,
      { reason },
      tenantId,
      user,
      sourceIp,
    );
    return { leaseId: lease.leaseId, state: lease.state };
  }

  async proxyWhep(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    rawPath: string,
    streamToken: string | undefined,
    request: {
      method: 'POST' | 'PATCH' | 'DELETE';
      body?: Buffer;
      accept?: string;
      contentType?: string;
      ifMatch?: string;
    },
  ): Promise<MobileWhepProxyResponse> {
    const target = this.parseWhepTarget(rawPath);
    if (target.tenantId !== tenantId.trim()) {
      throw new ForbiddenException('stream tenant mismatch');
    }
    const token = streamToken?.trim();
    if (!token) {
      throw new UnauthorizedException('stream token is required');
    }

    // Permission changes take effect on every SDP operation, not only issuance.
    await this.liveService.authorizeStreamAccess(tenantId, user, sourceIp, {
      agentId: target.agentId,
      cameraId: target.cameraId,
    });
    await this.rtspAuth.authorizeMediamtxRequest({
      action: 'read',
      path: target.mediaPath,
      token,
      protocol: 'webrtc',
    });

    const upstreamBase = this.whepBase();
    const upstreamUrl = new URL(`${upstreamBase}/${target.upstreamPath}`);
    let upstream: Response;
    try {
      upstream = await fetchWithTimeoutAndRetry(upstreamUrl.toString(), {
        method: request.method,
        headers: {
          authorization: `Basic ${Buffer.from(`jwt:${token}`).toString('base64')}`,
          ...(request.accept ? { accept: request.accept } : {}),
          ...(request.contentType
            ? { 'content-type': request.contentType }
            : {}),
          ...(request.ifMatch ? { 'if-match': request.ifMatch } : {}),
        },
        // Buffer is a valid BodyInit at runtime; @types/node models it as
        // Buffer<ArrayBufferLike>, which undici's BodyInit union does not name.
        // A single assertion still requires the types to overlap - do not widen
        // this back to `as unknown as`, which would accept anything at all.
        body: request.body as BodyInit | undefined,
        cache: 'no-store',
        redirect: 'manual',
        timeoutMs: 15_000,
        retries: 0,
        policy: {
          label: 'mobile WHEP MediaMTX',
          allowedBaseUrls: MOBILE_WHEP_ALLOWED_BASE_URLS,
        },
      });
    } catch {
      throw new BadGatewayException('mobile WHEP upstream is unavailable');
    }

    const body = await readBoundedResponseBody(
      upstream,
      MOBILE_WHEP_MAX_RESPONSE_BYTES,
    );
    const rawLocation = upstream.headers.get('location');
    const location = this.proxyLocation(rawLocation, target);
    if (rawLocation && !location) {
      // WHEP carries the session handle in Location: it is how the phone sends
      // its ICE updates and how it tears the session down. Refusing to proxy a
      // Location we cannot verify is correct - it may point off-origin or at
      // another tenant's stream - but silently returning the upstream's 201
      // without it handed the phone a created session it had no way to reach.
      // The stream then dies with no error on either side.
      throw new BadGatewayException(
        'mobile WHEP upstream returned a session location that cannot be proxied',
      );
    }
    // Same unreachable session, arrived at from the other side: a successful
    // POST with no Location header at all. WHEP only requires one on the verb
    // that CREATES the session - PATCH (trickle ICE) and DELETE legitimately
    // answer without it - so only POST is held to it, and only when the
    // upstream reports success. Errors pass through untouched.
    if (request.method === 'POST' && upstream.ok && !location) {
      throw new BadGatewayException(
        'mobile WHEP upstream created a session without a location',
      );
    }
    return {
      status:
        request.method === 'DELETE' &&
        (upstream.status === 401 || upstream.status === 404)
          ? 204
          : upstream.status,
      contentType: upstream.headers.get('content-type') ?? undefined,
      etag: upstream.headers.get('etag') ?? undefined,
      location,
      body,
    };
  }

  private async resolveTarget(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    requestedTarget: string | MobileLiveTargetRequest,
  ) {
    const request =
      typeof requestedTarget === 'string'
        ? { cameraId: requestedTarget }
        : requestedTarget;
    const cameraId = this.requiredPart(request.cameraId, 'cameraId');
    const requestedAgentId = request.agentId?.trim();
    const requestedResourceId = request.resourceId?.trim();
    if (Boolean(requestedAgentId) !== Boolean(requestedResourceId)) {
      throw new ForbiddenException('camera access denied');
    }
    const cameras = (await this.liveService.listCameras(
      tenantId,
      user,
      sourceIp,
    )) as LiveCameraRow[];
    const matches = cameras.filter((camera) => {
      const rowCameraId = camera.cameraId?.trim() ?? '';
      const rowId = camera.id?.trim() ?? '';
      const rowAgentId = camera.agentId?.trim() ?? '';
      if (requestedAgentId && requestedResourceId) {
        return (
          rowCameraId === cameraId &&
          rowAgentId === requestedAgentId &&
          rowId === requestedResourceId
        );
      }
      return rowCameraId === cameraId || rowId === cameraId;
    });
    const target = matches.length === 1 ? matches[0] : undefined;
    const resourceId = target?.id?.trim();
    const agentId = target?.agentId?.trim();
    const resolvedCameraId = target?.cameraId?.trim();
    if (!target || !resourceId || !agentId || !resolvedCameraId) {
      throw new ForbiddenException('camera access denied');
    }
    return {
      resourceId,
      agentId,
      cameraId: resolvedCameraId,
      streamCapabilities: target.streamCapabilities,
    };
  }

  private parseWhepTarget(rawPath: string): WhepTarget {
    let decoded: string[];
    try {
      decoded = rawPath
        .split('/')
        .map((part) => decodeURIComponent(part).trim())
        .filter(Boolean);
    } catch {
      throw new BadRequestException('invalid mobile WHEP session path');
    }
    if (
      decoded.length < 7 ||
      decoded[0] !== 'tenants' ||
      decoded[2] !== 'agents' ||
      (decoded[5] !== 'sd' && decoded[5] !== 'sd_h264') ||
      decoded[6] !== 'whep'
    ) {
      throw new BadRequestException('invalid mobile WHEP session path');
    }
    const tenantId = this.requiredPart(decoded[1], 'tenantId');
    const agentId = this.requiredPart(decoded[3], 'agentId');
    const cameraId = this.requiredPart(decoded[4], 'cameraId');
    const variant = decoded[5] as 'sd' | 'sd_h264';
    const tail = decoded.slice(7);
    if (tail.some((part) => !/^[A-Za-z0-9._-]{1,255}$/.test(part))) {
      throw new BadRequestException('invalid mobile WHEP session path');
    }
    const mediaPath = `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
    return {
      tenantId,
      agentId,
      cameraId,
      mediaPath,
      upstreamPath: `${mediaPath}/whep${tail.length ? `/${tail.join('/')}` : ''}`,
      variant,
    };
  }

  private whepPath(
    tenantId: string,
    target: { agentId: string; cameraId: string },
    variant: 'sd' | 'sd_h264',
  ) {
    return `tenants/${this.requiredPart(tenantId, 'tenantId')}/agents/${this.requiredPart(target.agentId, 'agentId')}/${this.requiredPart(target.cameraId, 'cameraId')}/${variant}/whep`;
  }

  private proxyLocation(location: string | null, expected: WhepTarget) {
    if (!location) return undefined;
    try {
      const resolved = new URL(location, `${this.whepBase()}/`);
      if (resolved.origin !== new URL(this.whepBase()).origin) return undefined;
      if (!resolved.pathname.startsWith('/')) return undefined;
      const target = this.parseWhepTarget(resolved.pathname);
      if (
        target.tenantId !== expected.tenantId ||
        target.agentId !== expected.agentId ||
        target.cameraId !== expected.cameraId ||
        target.variant !== expected.variant
      ) {
        return undefined;
      }
      return `${MOBILE_WHEP_PROXY_PREFIX}${target.upstreamPath}`;
    } catch {
      return undefined;
    }
  }

  private whepBase() {
    return resolveAllowlistedBaseUrl(
      'mobile WHEP MediaMTX',
      [process.env.MEDIA_MTX_WHEP_BASE],
      'http://mediamtx:8889',
      MOBILE_WHEP_ALLOWED_BASE_URLS,
    );
  }

  private requiredPart(value: string, field: string) {
    const normalized = value?.trim();
    if (!normalized || !/^[A-Za-z0-9._:-]{1,255}$/.test(normalized)) {
      throw new BadRequestException(`${field} is invalid`);
    }
    return normalized;
  }
}

function nativePlaybackSelection(
  camera: LiveCameraRow,
  client: MobilePlaybackCapabilities | undefined,
): {
  variant: 'sd' | 'sd_h264';
  codec: 'h265' | 'h264' | 'unknown';
  reason: 'direct_source_codec' | 'h264_compatibility';
  direct: boolean;
} {
  const sourceCodec = normalizeSourceCodec(
    camera.streamCapabilities?.sd?.codec,
  );

  // A client that declares no codec list is assumed to decode H.264 only, so an
  // H.265 source is transcoded rather than sent to a player that may show a
  // black frame with no error. Guessing wrong the other way is silent failure.
  if (!client) {
    return sourceCodec === 'h265'
      ? {
          variant: 'sd_h264',
          codec: 'h264',
          reason: 'h264_compatibility',
          direct: false,
        }
      : {
          variant: 'sd',
          codec: sourceCodec,
          reason: 'direct_source_codec',
          direct: true,
        };
  }

  const supported = new Set(client.videoCodecs);
  if (sourceCodec === 'h265' && supported.has('h265')) {
    return {
      variant: 'sd',
      codec: 'h265',
      reason: 'direct_source_codec',
      direct: true,
    };
  }
  if (sourceCodec === 'h264' && supported.has('h264')) {
    return {
      variant: 'sd',
      codec: 'h264',
      reason: 'direct_source_codec',
      direct: true,
    };
  }
  if (supported.has('h264')) {
    return {
      variant: 'sd_h264',
      codec: 'h264',
      reason: 'h264_compatibility',
      direct: false,
    };
  }
  throw new BadRequestException(
    'no compatible mobile video codec is available',
  );
}

function normalizeSourceCodec(
  codec: string | undefined,
): 'h265' | 'h264' | 'unknown' {
  const value = codec?.trim().toLowerCase();
  if (value === 'h265' || value === 'hevc') return 'h265';
  if (value === 'h264' || value === 'avc') return 'h264';
  return 'unknown';
}

async function readBoundedResponseBody(response: Response, limit: number) {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > limit) {
    throw new BadGatewayException('mobile WHEP upstream response is too large');
  }
  if (!response.body) return Buffer.alloc(0);

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    length += chunk.length;
    if (length > limit) {
      await reader.cancel();
      throw new BadGatewayException(
        'mobile WHEP upstream response is too large',
      );
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}
