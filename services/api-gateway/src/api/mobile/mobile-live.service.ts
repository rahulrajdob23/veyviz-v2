import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  MobileLiveTargetSchema,
  type MobileLiveTarget,
} from '@veyviz/contracts';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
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

/**
 * Why a camera has no connector to play from.
 *
 * Every one of these is a fact about this tenant's own enrolment, never a
 * guess: the phone falls back to the cloud path on any of them, and an operator
 * asking "why is this camera not direct?" gets an answer instead of silence.
 */
export type MobileConnectorUnavailableReason =
  | 'connector_not_reporting'
  | 'connector_listener_not_running'
  | 'connector_room_id_unsupported'
  | 'signaling_not_configured';

export type MobileConnectorPeer =
  | { available: true; room: string; signalingUrl: string }
  | { available: false; reason: MobileConnectorUnavailableReason };

export type MobileIceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

export type MobileLivePeerResponse = {
  resourceId: string;
  agentId: string;
  cameraId: string;
  connector: MobileConnectorPeer;
  iceServers: MobileIceServer[];
  turnCredentialExpiresAt: number | null;
  relay: { maxDurationMs: number };
};

const MOBILE_WHEP_PROXY_PREFIX = '/api/mobile/v1/live/whep/';
const MOBILE_WHEP_ALLOWED_BASE_URLS = [
  'http://mediamtx:8889',
  'https://mediamtx:8889',
];
const MOBILE_WHEP_MAX_RESPONSE_BYTES = 1_000_000;
const MEDIAMTX_CONTROL_ALLOWED_BASE_URLS = [
  'http://mediamtx:9997',
  'https://mediamtx:9997',
];

/**
 * PRODUCT OWNER DECISION, 2026-08-04: a RELAYED viewer session runs for at most
 * five minutes. Every byte of a relayed session is billed to us as internet
 * egress, and a phone left on a camera is otherwise an open tap.
 *
 * This is a product decision, not a tuning knob. Do not move it into runtime
 * config, do not widen it and do not "tidy" it into a shared timeout constant
 * without the owner. A DIRECT session costs us nothing and is deliberately
 * uncapped - see `resolveViewerLease`.
 */
const RELAY_SESSION_SD_CAP_MS = 5 * 60 * 1_000;

/**
 * HD relays at roughly three times the bitrate of SD, so the same egress budget
 * buys a shorter session. Predates the owner's five-minute decision and is left
 * stricter rather than relaxed on our own initiative.
 */
const RELAY_SESSION_HD_CAP_MS = 3 * 60 * 1_000;

/**
 * How long an ended session is remembered after its cap fires.
 *
 * Long enough that a phone which reconnects gets "your relay time is up"
 * instead of a bare upstream 404 that reads as "the stream broke".
 */
const ENDED_RELAY_SESSION_RETENTION_MS = 10 * 60 * 1_000;

/**
 * MediaMTX assigns the WHEP session id and answers 400 on `/kick/{id}` for
 * anything that is not a UUID, so a malformed tail is dropped here rather than
 * turned into a failing control call every time a session expires.
 */
const MEDIAMTX_SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The signalling room namespace is colon-delimited, so `connector-peer-authority.ts`
 * in the signalling service refuses any identifier outside this set. The gateway
 * checks the same shape before advertising a room, because advertising one that
 * signalling will refuse produces a stall the operator reads as a broken camera.
 */
const SIGNALING_SAFE_IDENTIFIER = /^[A-Za-z0-9._-]+$/;

type RelaySession = {
  /** Upstream WHEP session path; also the map key. */
  upstreamPath: string;
  sessionId: string;
  expiresAtMs: number;
  endedAtMs?: number;
  timer: ReturnType<typeof setTimeout>;
};

@Injectable()
export class MobileLiveService implements OnModuleDestroy {
  private readonly logger = new Logger(MobileLiveService.name);

  /**
   * Live relayed sessions this replica created, keyed by upstream WHEP session
   * path.
   *
   * ponytail: in-process map, per replica. A pod restart forgets the caps it
   * was holding, so those sessions run uncapped until the phone hangs up. That
   * is a cost control failing open, not an authorization one. Upgrade path is
   * the Redis the gateway already runs for rate limiting, if restarts ever turn
   * out to matter.
   */
  private readonly relaySessions = new Map<string, RelaySession>();

  constructor(
    private readonly liveService: LiveService,
    private readonly rtspAuth: RtspAuthService,
    private readonly sdH264Leases: LiveSdTranscodeLeaseService,
  ) {}

  onModuleDestroy() {
    for (const session of this.relaySessions.values()) {
      clearTimeout(session.timer);
    }
    this.relaySessions.clear();
  }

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

  /**
   * Answers "which peer do I play this camera from, and what do I need to
   * reach it?" for one camera the caller is already authorized to see.
   *
   * The connector half is resolved from the camera's OWN enrolment - the box
   * that serves it reports whether its direct relay is running, and that report
   * arrives on the camera row the tenant-scoped inventory already returns.
   * Nothing here names a site, a box or a tenant, so a customer enrolled
   * tomorrow works with no code change. It fails closed: no report, no running
   * listener, or no place to be introduced means `available: false` with the
   * reason, never a bare object and never an optimistic yes.
   *
   * The ICE half fails LOUDLY instead, because there is no honest fallback: a
   * viewer handed an empty ICE list gets a generic connection failure minutes
   * later that reads as a bad customer network, which is the exact silent
   * no-video path this product has shipped before.
   */
  async resolveLivePeer(
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    requestedTarget: string | MobileLiveTargetRequest,
  ): Promise<MobileLivePeerResponse> {
    const target = await this.resolveTarget(
      tenantId,
      user,
      sourceIp,
      requestedTarget,
    );
    const turn = this.mintTurnCredentials(user);
    return {
      resourceId: target.resourceId,
      agentId: target.agentId,
      cameraId: target.cameraId,
      connector: this.resolveConnectorPeer(tenantId, target),
      iceServers: buildIceServers(turn),
      turnCredentialExpiresAt: turn.expiresAt,
      relay: { maxDurationMs: RELAY_SESSION_SD_CAP_MS },
    };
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
  }): { expiresAtMs: number | null; maxDurationMs: number | null } {
    if (input.route === 'host' || input.route === 'srflx') {
      return { expiresAtMs: null, maxDurationMs: null };
    }
    const maxDurationMs =
      input.quality === 'hd'
        ? RELAY_SESSION_HD_CAP_MS
        : RELAY_SESSION_SD_CAP_MS;
    return { expiresAtMs: input.nowMs + maxDurationMs, maxDurationMs };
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

    // The relay cap, refusing to keep an over-run session alive. Answered after
    // authorization so it cannot be used to probe which sessions exist. A
    // DELETE is the phone hanging up on a session the cap may already have
    // ended, so it is answered as done rather than refused - a teardown that
    // errors leaves the phone retrying a session that is already gone.
    if (this.relaySessions.get(target.upstreamPath)?.endedAtMs) {
      this.relaySessions.delete(target.upstreamPath);
      if (request.method === 'DELETE') {
        return { status: 204, body: Buffer.alloc(0) };
      }
      throw new GoneException(
        'relay session time limit reached; start a new session to keep watching',
      );
    }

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
    if (request.method === 'POST' && upstream.ok && location) {
      this.startRelaySessionCap(
        location.slice(MOBILE_WHEP_PROXY_PREFIX.length),
      );
    }
    if (request.method === 'DELETE') {
      this.releaseRelaySession(target.upstreamPath);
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

  /**
   * Starts the clock on one relayed viewer session.
   *
   * Scope matters more than anything else here, because the last attempt at a
   * viewer cap gated a stream SINK the hub itself consumes and would have taken
   * the camera dark for recording and AI. This ends exactly one WebRTC READER
   * session, addressed by the id MediaMTX assigned to that one phone. The
   * publisher, the sd sink the hub reads, and every other viewer of the same
   * camera are untouched, and there is no path from here to any of them.
   */
  private startRelaySessionCap(upstreamSessionPath: string) {
    const sessionId = upstreamSessionPath.split('/').pop()?.trim() ?? '';
    if (!MEDIAMTX_SESSION_ID.test(sessionId)) {
      // Nothing kickable, so nothing to promise. Recording a session we could
      // never end would report a cap that does not exist.
      this.logger.warn(
        'mobile relay session cap skipped: MediaMTX returned a session id that cannot be kicked',
      );
      return;
    }
    this.pruneRelaySessions();
    const existing = this.relaySessions.get(upstreamSessionPath);
    if (existing) clearTimeout(existing.timer);
    const expiresAtMs = Date.now() + RELAY_SESSION_SD_CAP_MS;
    const timer = setTimeout(() => {
      void this.endRelaySession(upstreamSessionPath);
    }, RELAY_SESSION_SD_CAP_MS);
    // The cap must not be the reason a process refuses to exit.
    timer.unref?.();
    this.relaySessions.set(upstreamSessionPath, {
      upstreamPath: upstreamSessionPath,
      sessionId,
      expiresAtMs,
      timer,
    });
  }

  /** The phone hung up: the cap has nothing left to end. */
  private releaseRelaySession(upstreamSessionPath: string) {
    const session = this.relaySessions.get(upstreamSessionPath);
    if (!session) return;
    clearTimeout(session.timer);
    this.relaySessions.delete(upstreamSessionPath);
  }

  private async endRelaySession(upstreamSessionPath: string) {
    const session = this.relaySessions.get(upstreamSessionPath);
    if (!session || session.endedAtMs) return;
    // Marked ended BEFORE the kick, and left marked even if the kick fails.
    // The mark is what makes the phone's next call say "your relay time is up"
    // rather than surface a bare upstream error as a broken stream.
    session.endedAtMs = Date.now();
    try {
      const response = await fetchWithTimeoutAndRetry(
        `${this.mediamtxControlBase()}/v3/webrtcsessions/kick/${encodeURIComponent(
          session.sessionId,
        )}`,
        {
          method: 'POST',
          cache: 'no-store',
          redirect: 'manual',
          timeoutMs: 5_000,
          retries: 1,
          policy: {
            label: 'mobile relay session kick',
            allowedBaseUrls: MEDIAMTX_CONTROL_ALLOWED_BASE_URLS,
          },
        },
      );
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (error) {
      // Logged at error level because the customer is still being billed for a
      // session the product believes it stopped.
      this.logger.error(
        `mobile relay session cap could not end session ${session.sessionId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private pruneRelaySessions() {
    const cutoff = Date.now() - ENDED_RELAY_SESSION_RETENTION_MS;
    for (const [key, session] of this.relaySessions) {
      if (session.expiresAtMs < cutoff) {
        clearTimeout(session.timer);
        this.relaySessions.delete(key);
      }
    }
  }

  private mediamtxControlBase() {
    return resolveAllowlistedBaseUrl(
      'mobile relay session kick',
      [process.env.MEDIA_MTX_CONTROL_API_BASE],
      'https://mediamtx:9997',
      MEDIAMTX_CONTROL_ALLOWED_BASE_URLS,
    );
  }

  /**
   * Whether this camera's own connector can be introduced to the phone.
   *
   * `streamRuntime.directFeed` is the connector's own report of its direct
   * relay, carried on the tenant-scoped camera row. It is routing telemetry and
   * never an authorization input: the introduction itself is authorized by
   * signalling against `camera.streams.read`, and the media by the connector's
   * own ticket check. Same fail-closed reading as `resolveDirectReadTarget` in
   * `rtsp-auth.service.ts` - a connector that is not reporting a running
   * listener is not offered - except that a refusal here is a normal answer the
   * phone acts on by using the cloud, not an outage, so it is reported rather
   * than thrown.
   *
   * The connector's address is deliberately NOT returned. The phone reaches the
   * connector by being introduced in a signalling room, so a bind host on the
   * wire would leak the customer's internal addressing for nothing.
   */
  private resolveConnectorPeer(
    tenantId: string,
    target: {
      cameraId: string;
      streamRuntime?: LiveCameraRow['streamRuntime'];
    },
  ): MobileConnectorPeer {
    const reported = target.streamRuntime?.directFeed;
    if (!reported) {
      return { available: false, reason: 'connector_not_reporting' };
    }
    if (reported.running !== true) {
      return { available: false, reason: 'connector_listener_not_running' };
    }
    const trimmedTenantId = tenantId.trim();
    if (
      !SIGNALING_SAFE_IDENTIFIER.test(trimmedTenantId) ||
      !SIGNALING_SAFE_IDENTIFIER.test(target.cameraId)
    ) {
      return { available: false, reason: 'connector_room_id_unsupported' };
    }
    const signalingUrl = this.resolveSignalingUrl();
    if (!signalingUrl) {
      return { available: false, reason: 'signaling_not_configured' };
    }
    // Byte-identical to `resolveConnectorPeer` in the signalling service's
    // connector-peer-authority.ts, which owns this format. Pinned by a test:
    // a room this gateway invents is a room no connector ever joins.
    return {
      available: true,
      room: `connector:${trimmedTenantId}:${target.cameraId}`,
      signalingUrl,
    };
  }

  private resolveSignalingUrl() {
    const configured = process.env.MOBILE_LIVE_SIGNALING_PUBLIC_URL?.trim();
    if (!configured) return undefined;
    try {
      const parsed = new URL(configured);
      if (parsed.protocol !== 'wss:') {
        throw new Error(`protocol ${parsed.protocol} is not wss:`);
      }
      return parsed.toString();
    } catch (error) {
      // Reported once at error level rather than swallowed: a deployment that
      // sets this wrongly would otherwise look identical to one that never set
      // it, and every camera would silently stay on the relay.
      this.logger.error(
        `MOBILE_LIVE_SIGNALING_PUBLIC_URL is not a usable wss:// URL: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  /**
   * The same coturn credential the browser is issued, minted here because a
   * service cannot import the Next.js BFF that owns `lib/live/turn-credentials.ts`.
   * Keep the HMAC recipe identical to that file - coturn only accepts
   * `sha1(secret, "<unixExpiry>:<subject>")`, so a drift is a total relay
   * outage on one client and not the other.
   */
  private mintTurnCredentials(user: RequestUser | undefined): TurnCredentials {
    const host = (
      process.env.TURN_EXTERNAL_IP ||
      process.env.APP_HOST ||
      ''
    ).trim();
    const staticAuthSecret = resolveSecretEnvValue({
      fileKeys: ['TURN_STATIC_AUTH_SECRET_FILE'],
      valueKeys: ['TURN_STATIC_AUTH_SECRET'],
      readFile: safeReadFile,
      rejectSentinel: true,
    });
    const fallbackUser = process.env.TURN_USER?.trim();
    const fallbackPass = resolveSecretEnvValue({
      fileKeys: ['TURN_PASS_FILE'],
      valueKeys: ['TURN_PASS'],
      readFile: safeReadFile,
      rejectSentinel: true,
    });
    if (!host || (!staticAuthSecret && (!fallbackUser || !fallbackPass))) {
      throw new ServiceUnavailableException(
        'live relay credentials are not configured',
      );
    }
    if (staticAuthSecret) {
      const subject =
        (user?.sub?.trim() || '')
          .replace(/[^A-Za-z0-9_.@-]/g, '_')
          .slice(0, 80) || 'viewer';
      const expiresAt =
        Math.floor(Date.now() / 1_000) + TURN_CREDENTIAL_TTL_SEC;
      const username = `${expiresAt}:${subject}`;
      return {
        host,
        username,
        credential: createHmac('sha1', staticAuthSecret)
          .update(username)
          .digest('base64'),
        expiresAt,
      };
    }
    return {
      host,
      username: fallbackUser as string,
      credential: fallbackPass,
      expiresAt: null,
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
      streamRuntime: target.streamRuntime,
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

type TurnCredentials = {
  host: string;
  username: string;
  credential: string;
  expiresAt: number | null;
};

/**
 * Matches the browser's TTL in `apps/web/lib/live/turn-credentials.ts`. coturn
 * rejects a refresh once the timestamp in the username has passed, so this is
 * also the outer bound on how long a stolen credential is worth anything.
 */
const TURN_CREDENTIAL_TTL_SEC = 5 * 60;

/**
 * The ICE list handed to the phone: our own coturn for STUN and for TURN, never
 * a public third party. A public STUN server has no SLA and would be told the
 * IP address of every viewer for no benefit.
 *
 * There is deliberately no empty-list path and deliberately no second guard
 * here: `mintTurnCredentials` is the only caller and refuses to return an
 * incomplete credential, so a check in this function would be an untestable
 * branch that reads like protection. A viewer handed no ICE servers fails to
 * connect several seconds later with a generic error that reads as a bad
 * customer network, which is why the refusal happens at the source.
 */
function buildIceServers(turn: TurnCredentials): MobileIceServer[] {
  return [
    { urls: [`stun:${turn.host}:3478`] },
    {
      urls: [
        `turn:${turn.host}:3478?transport=udp`,
        `turn:${turn.host}:3478?transport=tcp`,
      ],
      username: turn.username,
      credential: turn.credential,
    },
  ];
}

function safeReadFile(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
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
