import {
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
} from 'crypto';
import { readFileSync } from 'node:fs';
import { BlockList } from 'node:net';
import {
  importPKCS8,
  importSPKI,
  jwtVerify,
  SignJWT,
  type JWTPayload,
} from 'jose';
// Deep import on purpose: this module uses `node:crypto`, so the contracts barrel does not
// re-export it (the barrel is bundled for the browser and React Native).
import {
  directReadAudience,
  streamTicketJwk,
} from '@veyviz/contracts/dist/direct-feed-ticket';
import { fetchWithTimeoutAndRetry } from '../common/internal-fetch';
import { PermissionsResolverService } from '../auth/permissions-resolver.service';
import { LiveControlClient } from '../api/live/live-control.client';
import { CamerasService } from '../api/cameras/cameras.service';
import type { HistoricalControlGrant } from '@veyviz/contracts';
import { historicalTicketClaims } from '../api/recordings/historical/historical-ticket-claims';
import { RecordingManualActorSchema, type RecordingManualActor } from '@veyviz/contracts';

type MediaMtxStreamVariant =
  | 'sd'
  | 'sd_h264'
  | 'hd_hevc'
  | 'hd_ai'
  | 'hd_source';

type PublishGrant = {
  tenantId: string;
  agentId: string;
  cameraId: string;
  variant: MediaMtxStreamVariant;
  path: string;
  deviceId?: string;
  subject?: string;
  workloadKind?: 'live-transcoder';
  workloadSourceVariant?: 'sd' | 'hd_source';
  transcoderOwnerId?: string;
  transcoderClaimId?: string;
  transcoderFence?: number;
};

/**
 * Connector-reported direct-feed state for one camera, plus the hub's own delivery
 * decision for it. The address is routing telemetry the connector self-reports; it is
 * never an authorization input (B9 is closed as won't-fix), so it needs no registry.
 */
type DirectFeedState = {
  delivery?: 'cloud' | 'direct';
  running?: boolean;
  bindHost?: string;
  rtspPort?: number;
};

type ReadGrant = {
  tenantId: string;
  subject: string;
  principalType: 'user' | 'client' | 'device';
  principalIds?: string[];
  parentSid?: string;
  parentJti?: string;
  authorizationRevision?: number;
  protocol?: 'rtsp' | 'webrtc';
  clientSurface?: 'web' | 'mobile' | 'machine';
  readerQuota?: number;
  workloadKind?: 'live-transcoder' | 'sd-preview';
  workloadTargetVariant?: 'sd_h264' | 'hd_hevc';
  agentId: string;
  cameraId: string;
  variant: MediaMtxStreamVariant;
  path: string;
  directFeed?: DirectFeedState;
  aiSession?: { sessionId: string; revision: number; leaseExpiresAt: number };
};

type MediaMtxPermission = {
  action: 'publish' | 'read' | 'playback';
  path: string;
};

type MediaMtxTokenClaims = JWTPayload & {
  tenant: string;
  deviceId?: string;
  principalType?: 'user' | 'client' | 'device';
  agentId: string;
  cameraId: string;
  variant: MediaMtxStreamVariant;
  mediamtx_permissions: MediaMtxPermission[];
  ticketKind?: 'read';
  grantProtocol?: 'rtsp' | 'webrtc';
  principalIds?: string[];
  parentSidHash?: string;
  parentJtiHash?: string;
  authorizationRevision?: number;
  clientSurface?: 'web' | 'mobile' | 'machine';
  readerQuota?: number;
  workloadKind?: 'live-transcoder' | 'sd-preview';
  workloadSourceVariant?: 'sd' | 'hd_source';
  workloadTargetVariant?: 'sd_h264' | 'hd_hevc';
  transcoderOwnerId?: string;
  transcoderClaimId?: string;
  transcoderFence?: number;
};

type MediaMtxAuthRequest = {
  user?: string;
  password?: string;
  token?: string;
  ip?: string;
  action?: string;
  path?: string;
  protocol?: string;
  id?: string;
  query?: string;
};

type RtspSessionListResponse = {
  items?: Array<{
    id?: string;
    state?: string;
    path?: string;
  }>;
};

type MediaMtxPathListResponse = {
  items?: Array<{
    name?: string;
    ready?: boolean;
    tracks?: string[];
  }>;
};

type MediaMtxRequestResult = {
  response?: Response;
  failures: string[];
};

export type ReadyPublishPathDetails = {
  tracks: string[];
};

const RTSP_PUBLISH_TRANSPORT = 'tcp' as const;
const READ_TICKET_AUDIENCE = 'mediamtx-read';
// Per-connector audience: a cloud ticket cannot be replayed at any connector, and a
// connector ticket cannot be replayed at the cloud or at another site. The cloud hook
// below only ever accepts READ_TICKET_AUDIENCE, so the second direction is free.
// The direct-read audience is built by `directReadAudience` in @veyviz/contracts, the same
// function the device-identity courier and the golden fixture call. It used to be a local
// prefix constant here, which is the identical drift the shared `kid` derivation exists to
// prevent: two spellings that happen to agree until one of them changes.
const SHA256_HEX = /^[a-f0-9]{64}$/;
const DIRECT_BIND_HOST =
  /^(?:\[[0-9a-f:]{2,45}\]|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)$/i;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class RtspAuthService {
  private readonly logger = new Logger(RtspAuthService.name);
  private readonly issuer =
    process.env.RTSP_PUBLISH_JWT_ISSUER?.trim() || 'veyviz-hub';
  private readonly ttlSec = clampNumber(
    process.env.RTSP_PUBLISH_JWT_TTL_SEC,
    21_600,
    300,
    86_400,
  );
  private readonly readTtlSec = clampNumber(
    process.env.RTSP_READ_JWT_TTL_SEC,
    120,
    15,
    120,
  );
  // The ticket TTL is the single freshness bound on the direct feed: it is the longest a
  // revoked client can keep an already-open stream at a site whose MQTT link is down.
  private readonly directReadTtlSec = clampNumber(
    process.env.DIRECT_READ_JWT_TTL_SEC,
    30,
    15,
    120,
  );
  private readonly publishBase = (
    process.env.RTSP_PUBLISH_PUBLIC_BASE ||
    process.env.RTSP_PUBLISH_BASE ||
    'rtsp://127.0.0.1:8554'
  ).replace(/\/$/, '');
  private readonly readBase = (
    process.env.MEDIA_MTX_RTSP_PUBLIC_BASE ||
    process.env.RTSP_PUBLISH_PUBLIC_BASE ||
    process.env.RTSP_PUBLISH_BASE ||
    'rtsp://127.0.0.1:8554'
  ).replace(/\/$/, '');
  private readonly mediamtxApiBases = this.resolveMediamtxApiBases();
  private readonly staticViewerCredentialsEnabled =
    this.resolveStaticViewerCredentialsEnabled();
  private readonly viewerUsername =
    process.env.MEDIA_MTX_VIEWER_USERNAME?.trim() || 'viewer';
  private readonly viewerPassword = this.resolveViewerPassword();
  private readonly internalReadBypassEnabled = parseBooleanEnv(
    process.env.MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED,
  );
  private readonly internalReadAllowlist = this.buildInternalReadAllowlist();
  private readonly privateKeyPem = this.resolvePrivateKeyPem();
  private readonly publicKeyPem = this.resolvePublicKeyPem();
  private readonly privateKeyPromise = importPKCS8(this.privateKeyPem, 'RS256');
  private readonly publicKeyPromise = importSPKI(this.publicKeyPem, 'RS256');
  private readonly jwksPromise = this.buildJwks();

  constructor(
    @Optional()
    private readonly permissionsResolver?: PermissionsResolverService,
    @Optional()
    private readonly liveControl?: LiveControlClient,
    @Optional()
    private readonly cameras?: CamerasService,
  ) {}

  async issuePublishTicket(grant: PublishGrant) {
    const path = requireTenantStreamPath(grant);
    const subject =
      grant.subject?.trim() || grant.deviceId?.trim() || 'internal-publisher';
    const isTranscoderSubject = subject === 'veyviz-live-transcoder';
    const validTranscoderGrant =
      grant.workloadKind === 'live-transcoder' &&
      isTranscoderSubject &&
      ((grant.workloadSourceVariant === 'sd' && grant.variant === 'sd_h264') ||
        (grant.workloadSourceVariant === 'hd_source' &&
          grant.variant === 'hd_hevc'));
    if (
      (isTranscoderSubject ||
        grant.workloadKind !== undefined ||
        grant.workloadSourceVariant !== undefined) &&
      !validTranscoderGrant
    ) {
      throw new ForbiddenException('invalid live transcoder workload grant');
    }
    const hasAnyClaim = [
      grant.transcoderOwnerId,
      grant.transcoderClaimId,
      grant.transcoderFence,
    ].some((value) => value !== undefined);
    const hasCompleteClaim =
      Boolean(grant.transcoderOwnerId?.trim()) &&
      Boolean(grant.transcoderClaimId?.trim()) &&
      Number.isSafeInteger(grant.transcoderFence) &&
      Number(grant.transcoderFence) > 0;
    const ownershipRequired =
      process.env.LIVE_TRANSCODER_OWNERSHIP_REQUIRED?.trim().toLowerCase() ===
      'true';
    if (
      validTranscoderGrant &&
      (hasAnyClaim !== hasCompleteClaim ||
        (ownershipRequired && !hasCompleteClaim))
    ) {
      throw new ForbiddenException('current transcoder ownership is required');
    }
    if (validTranscoderGrant && hasCompleteClaim) {
      if (!this.liveControl) {
        throw new ServiceUnavailableException(
          'live transcoder authorization authority unavailable',
        );
      }
      await this.liveControl.assertTranscoderTargetClaim({
        ownerId: grant.transcoderOwnerId!,
        targetPath: path,
        claimId: grant.transcoderClaimId!,
        fence: grant.transcoderFence!,
      });
    }
    const key = await this.privateKeyPromise;
    const jwks = await this.jwksPromise;
    const kid = jwks.keys[0]?.kid;
    const now = Math.floor(Date.now() / 1000);
    const ticketTtlSec = validTranscoderGrant ? this.readTtlSec : this.ttlSec;
    const exp = now + ticketTtlSec;
    const claims: MediaMtxTokenClaims = {
      tenant: grant.tenantId,
      deviceId: grant.deviceId,
      agentId: grant.agentId,
      cameraId: grant.cameraId,
      variant: grant.variant,
      workloadKind: grant.workloadKind,
      workloadSourceVariant: grant.workloadSourceVariant,
      transcoderOwnerId: grant.transcoderOwnerId,
      transcoderClaimId: grant.transcoderClaimId,
      transcoderFence: grant.transcoderFence,
      mediamtx_permissions: [{ action: 'publish', path }],
    };

    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
      .setIssuer(this.issuer)
      .setSubject(subject)
      .setJti(randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(key);

    return {
      token,
      path,
      publishUrl: this.buildPublishUrl(path),
      rtspTransport: RTSP_PUBLISH_TRANSPORT,
      expiresAt: new Date(exp * 1000).toISOString(),
      refreshAt: new Date(
        Math.max(now + 5, exp - Math.min(30, Math.floor(ticketTtlSec / 3))) *
          1000,
      ).toISOString(),
    };
  }

  async issueAiSessionLease(grant: {
    tenantId: string;
    subject: string;
    agentId: string;
    cameraId: string;
    path: string;
    sessionId: string;
    revision: number;
    leaseExpiresAt: number;
    issuedAt: number;
    sessionAction: 'prepare' | 'renew' | 'close';
  }) {
    const now = Math.floor(Date.now() / 1000);
    if (
      !Number.isSafeInteger(grant.revision) ||
      grant.revision < 1 ||
      !Number.isSafeInteger(grant.leaseExpiresAt) ||
      grant.leaseExpiresAt <= now ||
      !Number.isSafeInteger(grant.issuedAt) ||
      grant.issuedAt > now + 5 ||
      grant.issuedAt + 30 <= now ||
      grant.leaseExpiresAt > grant.issuedAt + 300
    ) {
      throw new ForbiddenException('invalid AI session lease');
    }
    const path = requireTenantStreamPath({ ...grant, variant: 'hd_ai' });
    const jwks = await this.jwksPromise;
    return new SignJWT({
      tenant: grant.tenantId,
      agentId: grant.agentId,
      cameraId: grant.cameraId,
      variant: 'hd_ai',
      principalType: 'client',
      ticketKind: 'lease',
      sessionId: grant.sessionId,
      revision: grant.revision,
      leaseExpiresAt: grant.leaseExpiresAt,
      sessionAction: grant.sessionAction,
      mediamtx_permissions: [{ action: 'read', path }],
    })
      .setProtectedHeader({ alg: 'RS256', kid: jwks.keys[0]?.kid, typ: 'JWT' })
      .setIssuer(this.issuer)
      .setSubject(grant.subject)
      .setAudience(directReadAudience(grant.tenantId, grant.agentId))
      .setJti(`${grant.sessionId}:${grant.revision}:${grant.sessionAction}`)
      .setIssuedAt(grant.issuedAt)
      .setExpirationTime(grant.issuedAt + 30)
      .sign(await this.privateKeyPromise);
  }

  async issueViewerPeerTicket(grant: {
    tenantId: string;
    subject: string;
    agentId: string;
    cameraId: string;
    resourceId: string;
    sessionId: string;
  }) {
    const now = Math.floor(Date.now() / 1000);
    const jwks = await this.jwksPromise;
    const ticket = await new SignJWT({
      ticketKind: 'viewer_peer',
      principalType: 'user',
      variant: 'sd',
      tenant: grant.tenantId,
      agentId: grant.agentId,
      cameraId: grant.cameraId,
      resourceId: grant.resourceId,
      sessionId: grant.sessionId,
    })
      .setProtectedHeader({ alg: 'RS256', kid: jwks.keys[0]?.kid, typ: 'JWT' })
      .setIssuer(this.issuer)
      .setSubject(grant.subject)
      .setAudience(`veyviz-viewer-peer:${grant.tenantId}:${grant.agentId}`)
      .setJti(randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(now + 30)
      .sign(await this.privateKeyPromise);
    return { ticket, expiresAt: new Date((now + 30) * 1000).toISOString() };
  }

  async issueHistoricalSessionTicket(input: HistoricalControlGrant) {
    const grant = historicalTicketClaims(input);
    const jwks = await this.jwksPromise;
    const ticket = await new SignJWT(grant.payload)
      .setProtectedHeader({ alg: 'RS256', kid: jwks.keys[0]?.kid, typ: 'JWT' })
      .setIssuer(this.issuer).setSubject(grant.subject)
      .setAudience(grant.audience).setJti(grant.jti)
      .setIssuedAt(grant.issuedAt).setExpirationTime(grant.expiresAt)
      .sign(await this.privateKeyPromise);
    return { ticket, expiresAt: new Date(grant.expiresAt * 1000).toISOString() };
  }

  async issueRecordingManualActionTicket(input: {
    tenantId: string;
    resourceId: string;
    purpose: 'recording.delete' | 'recording.retention.configure';
    actor: Omit<RecordingManualActor, 'assertion'>;
    requestedBy: { sub: string; principalType: 'user'; sid?: string; jti?: string };
  }): Promise<string> {
    if (!RecordingManualActorSchema.omit({ assertion: true }).safeParse(input.actor).success ||
      !['recording.delete', 'recording.retention.configure'].includes(input.purpose) ||
      typeof input.tenantId !== 'string' || input.tenantId.trim() !== input.tenantId || !input.tenantId || input.tenantId.length > 256 ||
      typeof input.resourceId !== 'string' || input.resourceId.trim() !== input.resourceId || !input.resourceId || input.resourceId.length > 256) {
      throw new ForbiddenException('Invalid recording action context');
    }
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = input.actor.authorizedUntil / 1000;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 30 ||
      input.requestedBy.principalType !== 'user' || input.requestedBy.sub !== input.actor.principalId ||
      !input.tenantId || !input.resourceId || !input.actor.principalId) {
      throw new ForbiddenException('Invalid recording action authority');
    }
    const jwks = await this.jwksPromise;
    return new SignJWT({
      ticketKind: 'recording_manual_action', purpose: input.purpose,
      tenantId: input.tenantId, resourceId: input.resourceId,
      sourceIp: input.actor.sourceIp,
      principalIds: [...new Set([input.actor.principalId, ...(input.actor.principalIds ?? [])])].sort(),
      idempotencyKey: input.actor.idempotencyKey ?? 'default', requestedBy: input.requestedBy,
    }).setProtectedHeader({ alg: 'RS256', kid: jwks.keys[0]?.kid, typ: 'JWT' })
      .setIssuer(this.issuer).setSubject(input.actor.principalId)
      .setAudience('veyviz-recording-actions').setJti(randomUUID())
      .setIssuedAt(now).setExpirationTime(expiresAt).sign(await this.privateKeyPromise);
  }

  async issueReadTicket(grant: ReadGrant) {
    if (grant.variant === 'hd_ai' && grant.principalType !== 'client') {
      throw new ForbiddenException(
        'HD_AI viewing requires an authorized machine service client',
      );
    }
    const isTranscoderSubject = grant.subject === 'veyviz-live-transcoder';
    const isPreviewSubject = grant.subject === 'veyviz-processor';
    const validTranscoderGrant =
      grant.workloadKind === 'live-transcoder' &&
      isTranscoderSubject &&
      grant.principalType === 'client' &&
      (grant.clientSurface === undefined ||
        grant.clientSurface === 'machine') &&
      ((grant.variant === 'sd' && grant.workloadTargetVariant === 'sd_h264') ||
        (grant.variant === 'hd_source' &&
          grant.workloadTargetVariant === 'hd_hevc'));
    const validPreviewGrant =
      isPreviewSubject && grant.workloadKind === 'sd-preview' &&
      grant.principalType === 'client' && grant.clientSurface === 'machine' &&
      grant.protocol === 'rtsp' && grant.variant === 'sd' &&
      grant.workloadTargetVariant === undefined && grant.aiSession === undefined &&
      grant.directFeed === undefined;
    if (
      (isTranscoderSubject || isPreviewSubject ||
        grant.workloadKind !== undefined ||
        grant.workloadTargetVariant !== undefined) &&
      !validTranscoderGrant && !validPreviewGrant
    ) {
      throw new ForbiddenException('invalid live transcoder workload grant');
    }
    const path = requireTenantStreamPath(grant);
    if (validPreviewGrant) {
      await this.requireCurrentSdPreviewDemand({
        tenant: grant.tenantId, agentId: grant.agentId, cameraId: grant.cameraId,
      });
    }
    const direct = this.resolveDirectReadTarget(grant);
    if (
      grant.aiSession &&
      (!direct || grant.variant !== 'hd_ai' || grant.principalType !== 'client')
    ) {
      throw new ForbiddenException(
        'AI session admission requires direct HD AI',
      );
    }
    const key = await this.privateKeyPromise;
    const jwks = await this.jwksPromise;
    const kid = jwks.keys[0]?.kid;
    const now = Math.floor(Date.now() / 1000);
    const exp = now + (direct?.ttlSec ?? this.readTtlSec);
    const grantJti = randomUUID();
    // Machine work (including the internal HD transcoder) has no browser SID.
    // Bind each such reader to its one-time grant so it is registrable and can
    // be revoked without exposing any raw machine credential.
    const parentJti =
      grant.parentJti ??
      (grant.principalType === 'client' || grant.principalType === 'device'
        ? `reader:${grantJti}`
        : undefined);
    const principalIds = normalizePrincipalIds([
      grant.subject,
      ...(grant.principalIds ?? []),
    ]);
    const claims: MediaMtxTokenClaims = {
      tenant: grant.tenantId,
      principalType: grant.principalType,
      principalIds,
      ticketKind: 'read',
      grantProtocol: grant.protocol ?? 'rtsp',
      parentSidHash: hashOptionalIdentity(grant.parentSid),
      parentJtiHash: hashOptionalIdentity(parentJti),
      authorizationRevision: normalizeAuthorizationRevision(
        grant.authorizationRevision,
      ),
      clientSurface:
        grant.principalType === 'client' || grant.principalType === 'device'
          ? 'machine'
          : grant.clientSurface === 'mobile'
            ? 'mobile'
            : 'web',
      readerQuota: normalizeReaderQuota(grant.readerQuota),
      workloadKind: grant.workloadKind,
      workloadTargetVariant: grant.workloadTargetVariant,
      agentId: grant.agentId,
      cameraId: grant.cameraId,
      variant: grant.variant,
      mediamtx_permissions: [{ action: 'read', path }],
      ...(grant.aiSession ?? {}),
    };

    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
      .setIssuer(this.issuer)
      .setSubject(grant.subject)
      .setAudience(direct?.audience ?? READ_TICKET_AUDIENCE)
      .setJti(grantJti)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(key);

    const baseUrl = direct?.baseUrl ?? this.readBase;
    return {
      token,
      path,
      readUrl: `${baseUrl}/${path}`,
      username: 'jwt',
      password: token,
      baseUrl,
      delivery: direct ? ('direct' as const) : ('cloud' as const),
      expiresAt: new Date(exp * 1000).toISOString(),
      expiresInSec: Math.max(0, exp - now),
    };
  }

  /**
   * Returns the direct-feed minting parameters when the camera's policy says the ai_hd
   * feed is served from the connector, and `undefined` when it is served from the cloud.
   *
   * Fails closed with 503 when the connector is not reporting a running direct listener:
   * a direct camera is served direct or it is not served at all. There is deliberately no
   * fallback to the cloud URL, because the cloud sink is dead in direct mode, so a
   * fallback would hand out an address that silently never carries frames.
   */
  private resolveDirectReadTarget(grant: ReadGrant) {
    if (grant.variant !== 'hd_ai' || grant.directFeed?.delivery !== 'direct') {
      return undefined;
    }
    const bindHost = normalizeDirectBindHost(grant.directFeed.bindHost);
    const rtspPort = grant.directFeed.rtspPort;
    if (
      grant.directFeed.running !== true ||
      !bindHost ||
      !Number.isSafeInteger(rtspPort) ||
      Number(rtspPort) < 1 ||
      Number(rtspPort) > 65_535
    ) {
      this.logger.warn(
        `direct read ticket denied: listener not ready tenant="${grant.tenantId}" agentId="${grant.agentId}" cameraId="${grant.cameraId}" running=${grant.directFeed.running === true} hasBindHost=${bindHost.length > 0} hasPort=${Number.isSafeInteger(rtspPort)}`,
      );
      throw new ServiceUnavailableException(
        'direct stream listener is not reporting ready',
      );
    }
    return {
      audience: directReadAudience(grant.tenantId.trim(), grant.agentId.trim()),
      baseUrl: `rtsp://${bindHost}:${rtspPort}`,
      ttlSec: this.directReadTtlSec,
    };
  }

  async getJwks() {
    return this.jwksPromise;
  }

  async authorizeMediamtxRequest(input: MediaMtxAuthRequest) {
    const action = normalizeAction(input.action);
    const requestedPath = normalizePath(input.path);
    if (action === 'publish') {
      const directToken =
        typeof input.token === 'string' ? input.token.trim() : '';
      const passwordToken =
        typeof input.password === 'string' ? input.password.trim() : '';
      const queryToken = extractJwtTicketFromQuery(input.query);
      const token = directToken || passwordToken || queryToken;
      if (!token) {
        this.logger.warn(
          `mediamtx publish auth denied: missing publish ticket path="${requestedPath}" user="${typeof input.user === 'string' ? input.user.trim() : ''}" hasDirectToken=${directToken.length > 0} hasPasswordToken=${passwordToken.length > 0} hasQueryJwt=${queryToken.length > 0} protocol="${typeof input.protocol === 'string' ? input.protocol.trim() : ''}" rawQueryPresent=${typeof input.query === 'string' && input.query.trim().length > 0}`,
        );
        throw new UnauthorizedException('missing publish ticket');
      }
      let claims: MediaMtxTokenClaims;
      try {
        claims = await this.verifyMediamtxTicket(token);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `mediamtx publish auth denied: invalid publish ticket path="${requestedPath}" user="${typeof input.user === 'string' ? input.user.trim() : ''}" hasDirectToken=${directToken.length > 0} hasPasswordToken=${passwordToken.length > 0} hasQueryJwt=${queryToken.length > 0} verifyError="${message}"`,
        );
        throw new UnauthorizedException('invalid publish ticket');
      }
      const allowed = this.hasPermission(claims, requestedPath, ['publish']);
      if (!allowed) {
        const grantedPaths = Array.isArray(claims.mediamtx_permissions)
          ? claims.mediamtx_permissions
              .filter((permission) => permission?.action === 'publish')
              .map((permission) => normalizePath(permission.path))
              .filter(Boolean)
              .join(',')
          : '';
        this.logger.warn(
          `mediamtx publish auth denied: publish path not authorized path="${requestedPath}" subject="${claims.sub ?? ''}" deviceId="${claims.deviceId ?? ''}" tenant="${claims.tenant}" grantedPublishPaths="${grantedPaths}"`,
        );
        throw new UnauthorizedException('publish path not authorized');
      }
      await this.requireCurrentTranscoderPublishDemand(claims);
      this.logger.log(
        `mediamtx publish auth granted path="${requestedPath}" subject="${claims.sub ?? ''}" deviceId="${claims.deviceId ?? ''}" tenant="${claims.tenant}"`,
      );
      return {
        ok: true,
        tenantId: claims.tenant,
        deviceId: claims.deviceId,
        path: requestedPath,
      };
    }

    if (action === 'read' || action === 'playback') {
      const username = typeof input.user === 'string' ? input.user.trim() : '';
      const password =
        typeof input.password === 'string' ? input.password.trim() : '';
      const explicitToken =
        (typeof input.token === 'string' ? input.token.trim() : '') ||
        extractJwtTicketFromQuery(input.query);
      const passwordTicket =
        !username || username.toLowerCase() === 'jwt' ? password : '';
      const token = explicitToken || passwordTicket;
      if (token) {
        return await this.authorizeSignedReadTicket(input, token, false);
      }
      if (
        this.staticViewerCredentialsEnabled &&
        username === this.viewerUsername &&
        password === this.viewerPassword
      ) {
        return { ok: true, action };
      }
      if (this.isInternalReadAllowed(input.ip)) {
        return { ok: true, action, internal: true };
      }
      throw new UnauthorizedException('invalid viewer credentials');
    }

    throw new UnauthorizedException('unsupported MediaMTX action');
  }

  async authorizeMediamtxHttpCallback(input: MediaMtxAuthRequest) {
    const action = normalizeAction(input.action);
    const protocol = normalizeProtocol(input.protocol);
    if (action !== 'read' || (protocol !== 'webrtc' && protocol !== 'rtsp')) {
      return await this.authorizeMediamtxRequest(input);
    }
    const readerId = normalizeReaderId(input.id);
    if (!readerId) {
      throw new UnauthorizedException('invalid MediaMTX reader session id');
    }
    const token = this.extractReadToken(input);
    if (!token) {
      throw new UnauthorizedException('missing read ticket');
    }
    return await this.authorizeSignedReadTicket(input, token, true);
  }

  private async authorizeSignedReadTicket(
    input: MediaMtxAuthRequest,
    token: string,
    registerReader: boolean,
  ) {
    const requestedPath = normalizePath(input.path);
    let claims: MediaMtxTokenClaims;
    try {
      claims = await this.verifyMediamtxTicket(token);
      this.requireExactReadClaims(claims, requestedPath, input.protocol);
    } catch (error) {
      // Keep the reason. `requireExactReadClaims` tests twenty-two conditions and
      // `verifyMediamtxTicket` can fail on signature, issuer or expiry; collapsing
      // all of that to the fixed string "invalid read grant" is why a dead Live
      // wall leaves nothing to act on. The publish path five hundred lines up has
      // logged its verify error all along.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `mediamtx read auth denied: invalid read grant path="${requestedPath}" protocol="${normalizeProtocol(input.protocol)}" verifyError="${message}"`,
      );
      throw new UnauthorizedException('invalid read ticket');
    }
    const readerId =
      registerReader && normalizeProtocol(input.protocol) === 'rtsp'
        ? await this.resolveRtspConnectionId(input.id)
        : input.id;
    await this.requireCurrentCameraAuthorization(claims, input.ip, readerId);
    if (registerReader) {
      await this.registerAuthorizedReader(claims, requestedPath, readerId);
    }
    return {
      ok: true,
      action: 'read' as const,
      tenantId: claims.tenant,
      subject: claims.sub,
      principalType: claims.principalType,
      path: requestedPath,
      ...(registerReader ? { readerId: normalizeReaderId(readerId) } : {}),
    };
  }

  private async resolveRtspConnectionId(callbackId?: string): Promise<string> {
    const id = normalizeReaderId(callbackId);
    if (!id) throw new UnauthorizedException('invalid RTSP reader identity');
    const read = async (family: string, key: string) => {
      const result = await this.fetchFromMediamtx(
        `/v3/${family}/get/${encodeURIComponent(key)}`,
        {
          cache: 'no-store',
          timeoutMs: 3000,
          retries: 0,
        },
      );
      return result.response ? await result.response.json() : null;
    };
    // MediaMTX 1.19 uses a session UUID for SETUP but a connection UUID for
    // DESCRIBE. Keep one grant bound to the same verified connection in both.
    const connection = await read('rtspconns', id);
    if (connection?.id === id) return id;
    const session = await read('rtspsessions', id);
    const ids = Array.isArray(session?.conns) ? session.conns : [];
    const connectionId =
      ids.length === 1 ? normalizeReaderId(ids[0]) : undefined;
    if (session?.id === id && connectionId) {
      const owner = await read('rtspconns', connectionId);
      // gortsplib assigns the reverse connection.session only AFTER SETUP
      // returns. During authorization, the idle session's sole conns member
      // is already authoritative; a conflicting reverse link is never valid.
      if (
        owner?.id === connectionId &&
        (owner.session === id ||
          (owner.session == null && session.state === 'idle'))
      )
        return connectionId;
    }
    throw new ServiceUnavailableException(
      'RTSP reader connection could not be verified',
    );
  }

  private extractReadToken(input: MediaMtxAuthRequest) {
    const username = typeof input.user === 'string' ? input.user.trim() : '';
    const password =
      typeof input.password === 'string' ? input.password.trim() : '';
    const explicitToken =
      (typeof input.token === 'string' ? input.token.trim() : '') ||
      extractJwtTicketFromQuery(input.query);
    const passwordTicket =
      !username || username.toLowerCase() === 'jwt' ? password : '';
    return explicitToken || passwordTicket;
  }

  private async registerAuthorizedReader(
    claims: MediaMtxTokenClaims,
    requestedPath: string,
    callbackId?: string,
  ) {
    const readerId = normalizeReaderId(callbackId);
    if (!readerId || !this.liveControl) {
      throw new ServiceUnavailableException(
        'live reader registration authority unavailable',
      );
    }
    await this.liveControl.registerReader({
      tenantId: claims.tenant,
      subjectHash: hashIdentity(String(claims.sub)),
      principalType: claims.principalType!,
      ...(claims.parentSidHash ? { parentSidHash: claims.parentSidHash } : {}),
      ...(claims.parentJtiHash ? { parentJtiHash: claims.parentJtiHash } : {}),
      ...(claims.authorizationRevision !== undefined
        ? { authorizationRevision: claims.authorizationRevision }
        : {}),
      grantJti: claims.jti!,
      expiresAt: new Date(claims.exp! * 1000).toISOString(),
      agentId: claims.agentId,
      cameraId: claims.cameraId,
      variant: claims.variant,
      path: requestedPath,
      protocol: claims.grantProtocol!,
      clientSurface: claims.clientSurface!,
      ...(claims.readerQuota === undefined
        ? {}
        : { readerQuota: claims.readerQuota }),
      readerId,
    });
  }

  private requireExactReadClaims(
    claims: MediaMtxTokenClaims,
    requestedPath: string,
    requestedProtocol: string | undefined,
  ) {
    const pathIdentity = parseTenantStreamPath(requestedPath);
    const protocol = normalizeProtocol(requestedProtocol);
    const principalIds = normalizePrincipalIds(claims.principalIds ?? []);
    const permissions = Array.isArray(claims.mediamtx_permissions)
      ? claims.mediamtx_permissions
      : [];
    const exactPermission =
      permissions.length === 1 &&
      permissions[0]?.action === 'read' &&
      normalizePath(permissions[0].path) === requestedPath;
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const principalTypeValid = ['user', 'client', 'device'].includes(
      claims.principalType ?? '',
    );
    const clientSurfaceValid =
      (claims.principalType === 'user' &&
        (claims.clientSurface === 'web' ||
          claims.clientSurface === 'mobile')) ||
      ((claims.principalType === 'client' ||
        claims.principalType === 'device') &&
        claims.clientSurface === 'machine');
    const workloadClaimsValid =
      (claims.workloadKind === undefined &&
        claims.workloadTargetVariant === undefined &&
        claims.sub !== 'veyviz-live-transcoder' && claims.sub !== 'veyviz-processor') ||
      (claims.workloadKind === 'sd-preview' && claims.sub === 'veyviz-processor' &&
        claims.principalType === 'client' && claims.clientSurface === 'machine' &&
        claims.grantProtocol === 'rtsp' && claims.variant === 'sd' &&
        claims.workloadSourceVariant === undefined && claims.workloadTargetVariant === undefined &&
        claims.transcoderOwnerId === undefined && claims.transcoderClaimId === undefined &&
        claims.transcoderFence === undefined) ||
      (claims.workloadKind === 'live-transcoder' &&
        claims.sub === 'veyviz-live-transcoder' &&
        claims.principalType === 'client' &&
        claims.clientSurface === 'machine' &&
        ((claims.variant === 'sd' &&
          claims.workloadTargetVariant === 'sd_h264') ||
          (claims.variant === 'hd_source' &&
            claims.workloadTargetVariant === 'hd_hevc')));
    if (
      !requestedPath ||
      !pathIdentity ||
      claims.ticketKind !== 'read' ||
      claims.grantProtocol !== (protocol || 'rtsp') ||
      !audience.includes(READ_TICKET_AUDIENCE) ||
      !claims.sub?.trim() ||
      !UUID.test(claims.jti ?? '') ||
      typeof claims.exp !== 'number' ||
      !principalTypeValid ||
      !clientSurfaceValid ||
      !workloadClaimsValid ||
      (claims.variant === 'hd_ai' && claims.principalType !== 'client') ||
      (claims.readerQuota !== undefined &&
        normalizeReaderQuota(claims.readerQuota) !== claims.readerQuota) ||
      principalIds.length === 0 ||
      !principalIds.includes(claims.sub.trim()) ||
      claims.tenant !== pathIdentity.tenantId ||
      claims.agentId !== pathIdentity.agentId ||
      claims.cameraId !== pathIdentity.cameraId ||
      claims.variant !== pathIdentity.variant ||
      !exactPermission
    ) {
      throw new UnauthorizedException('read grant claims do not match');
    }
    if (
      (claims.parentSidHash !== undefined &&
        !SHA256_HEX.test(claims.parentSidHash)) ||
      (claims.parentJtiHash !== undefined &&
        !SHA256_HEX.test(claims.parentJtiHash)) ||
      (claims.authorizationRevision !== undefined &&
        normalizeAuthorizationRevision(claims.authorizationRevision) !==
          claims.authorizationRevision)
    ) {
      throw new UnauthorizedException('invalid read grant authority claims');
    }
  }

  private async requireCurrentCameraAuthorization(
    claims: MediaMtxTokenClaims,
    sourceIp?: string,
    requestId?: string,
  ) {
    if (claims.workloadKind === 'sd-preview') {
      await this.requireCurrentSdPreviewDemand(claims);
      return;
    }
    if (claims.workloadKind === 'live-transcoder') {
      await this.requireCurrentTranscoderDemand(
        claims,
        claims.variant === 'sd' ? 'sd_h264' : 'hd',
      );
      return;
    }
    if (!this.permissionsResolver) {
      throw new ServiceUnavailableException(
        'camera authorization authority unavailable',
      );
    }
    const allowed = await this.permissionsResolver.resolveAllowedCameraIds(
      claims.tenant,
      claims.principalType!,
      normalizePrincipalIds(claims.principalIds ?? []),
      'camera.streams.read',
      sourceIp?.trim() || undefined,
      requestId?.trim() || undefined,
    );
    const ids = new Set(allowed.map((value) => value.trim()).filter(Boolean));
    if (
      !ids.has(claims.cameraId) &&
      !ids.has(claims.agentId + '-' + claims.cameraId)
    ) {
      throw new UnauthorizedException('camera access denied');
    }
  }

  private async requireCurrentSdPreviewDemand(
    identity: { tenant: string; agentId: string; cameraId: string },
  ) {
    if (!this.liveControl || !this.cameras) {
      throw new ServiceUnavailableException('SD preview authorization authority unavailable');
    }
    let registry: {
      tenantId?: unknown; items?: Array<Record<string, unknown>>;
    };
    try {
      registry = await this.cameras.registry(identity.tenant) as typeof registry;
    } catch {
      throw new ServiceUnavailableException('SD preview camera authority unavailable');
    }
    if (registry?.tenantId !== identity.tenant || !Array.isArray(registry.items)) {
      throw new ServiceUnavailableException('camera registry owner returned an invalid response');
    }
    if (!registry.items.some(row =>
      row && row.tenantId === identity.tenant && row.agentId === identity.agentId &&
      row.cameraId === identity.cameraId && row.permitted === true,
    )) {
      throw new UnauthorizedException('SD preview camera access denied');
    }
    const entry = { tenantId: identity.tenant, agentId: identity.agentId, cameraId: identity.cameraId };
    const demand = await this.liveControl.sdDemand([entry]);
    if (!demand.entries.some(row =>
      row.tenantId === entry.tenantId && row.agentId === entry.agentId && row.cameraId === entry.cameraId &&
      Number.isSafeInteger(row.fallbackClients) && row.fallbackClients > 0,
    )) {
      throw new UnauthorizedException('SD preview fallback demand is no longer active');
    }
  }

  private async requireCurrentTranscoderPublishDemand(
    claims: MediaMtxTokenClaims,
  ) {
    const isTranscoderSubject = claims.sub === 'veyviz-live-transcoder';
    if (
      !isTranscoderSubject &&
      claims.workloadKind === undefined &&
      claims.workloadSourceVariant === undefined
    ) {
      return;
    }
    const valid =
      isTranscoderSubject &&
      claims.workloadKind === 'live-transcoder' &&
      ((claims.workloadSourceVariant === 'sd' &&
        claims.variant === 'sd_h264') ||
        (claims.workloadSourceVariant === 'hd_source' &&
          claims.variant === 'hd_hevc'));
    if (!valid) {
      throw new UnauthorizedException('invalid live transcoder workload grant');
    }
    await this.requireCurrentTranscoderDemand(
      claims,
      claims.workloadSourceVariant === 'sd' ? 'sd_h264' : 'hd',
      claims.workloadSourceVariant,
    );
    const ownershipRequired =
      process.env.LIVE_TRANSCODER_OWNERSHIP_REQUIRED?.trim().toLowerCase() ===
      'true';
    const hasClaim =
      Boolean(claims.transcoderOwnerId?.trim()) &&
      Boolean(claims.transcoderClaimId?.trim()) &&
      Number.isSafeInteger(claims.transcoderFence) &&
      Number(claims.transcoderFence) > 0;
    if (ownershipRequired && !hasClaim) {
      throw new UnauthorizedException(
        'current transcoder ownership is required',
      );
    }
    if (hasClaim) {
      await this.liveControl!.assertTranscoderTargetClaim({
        ownerId: claims.transcoderOwnerId!,
        targetPath: `tenants/${claims.tenant}/agents/${claims.agentId}/${claims.cameraId}/${claims.variant}`,
        claimId: claims.transcoderClaimId!,
        fence: claims.transcoderFence!,
      });
    } else if (
      claims.transcoderOwnerId !== undefined ||
      claims.transcoderClaimId !== undefined ||
      claims.transcoderFence !== undefined
    ) {
      throw new UnauthorizedException('invalid transcoder ownership claims');
    }
  }

  private async requireCurrentTranscoderDemand(
    claims: MediaMtxTokenClaims,
    demandKind: 'hd' | 'sd_h264',
    sourceVariant: 'sd' | 'hd_source' = claims.variant === 'sd'
      ? 'sd'
      : 'hd_source',
  ) {
    if (!this.liveControl) {
      throw new ServiceUnavailableException(
        'live transcoder authorization authority unavailable',
      );
    }
    const sourcePath = `tenants/${claims.tenant}/agents/${claims.agentId}/${claims.cameraId}/${sourceVariant}`;
    const result = await this.liveControl.demand(demandKind, [
      {
        tenantId: claims.tenant,
        agentId: claims.agentId,
        cameraId: claims.cameraId,
        sourcePath,
      },
    ]);
    if (!result.paths.map(normalizePath).includes(sourcePath)) {
      throw new UnauthorizedException('transcoder demand is no longer active');
    }
  }

  async kickPublishersForPaths(paths: string[]) {
    const uniquePaths = Array.from(
      new Set(paths.map((path) => normalizePath(path)).filter(Boolean)),
    );
    if (!uniquePaths.length) {
      return { ok: true, kicked: 0, paths: [] as string[] };
    }

    const result = await this.fetchFromMediamtx('/v3/rtspsessions/list', {
      cache: 'no-store',
      timeoutMs: clampNumber(
        process.env.MEDIA_MTX_CONTROL_TIMEOUT_MS,
        3000,
        500,
        10000,
      ),
      retries: 1,
    });

    if (!result.response) {
      this.logger.warn(
        `mediamtx control list failed: ${result.failures.join('; ')}`,
      );
      throw new ServiceUnavailableException('MediaMTX control API unavailable');
    }

    const payload = (await result.response.json()) as RtspSessionListResponse;
    const sessions = Array.isArray(payload?.items) ? payload.items : [];
    const matching = sessions.filter((item) => {
      const path = normalizePath(item.path);
      const state =
        typeof item.state === 'string' ? item.state.trim().toLowerCase() : '';
      return path && uniquePaths.includes(path) && state === 'publish';
    });

    let kicked = 0;
    for (const item of matching) {
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      if (!id) {
        continue;
      }
      try {
        const kick = await this.fetchFromMediamtx(
          `/v3/rtspsessions/kick/${encodeURIComponent(id)}`,
          {
            method: 'POST',
            cache: 'no-store',
            timeoutMs: clampNumber(
              process.env.MEDIA_MTX_CONTROL_TIMEOUT_MS,
              3000,
              500,
              10000,
            ),
            retries: 0,
          },
        );
        if (kick.response) {
          kicked += 1;
        } else {
          this.logger.warn(
            `mediamtx control kick rejected for ${id}: ${kick.failures.join('; ')}`,
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`mediamtx control kick failed for ${id}: ${message}`);
      }
    }

    return {
      ok: true,
      kicked,
      paths: uniquePaths,
    };
  }

  async listReadyPublishPaths(): Promise<Set<string>> {
    const details = await this.listReadyPublishPathDetails();
    return new Set(details.keys());
  }

  async listReadyPublishPathDetails(): Promise<
    Map<string, ReadyPublishPathDetails>
  > {
    const result = await this.fetchFromMediamtx('/v3/paths/list', {
      cache: 'no-store',
      timeoutMs: clampNumber(
        process.env.MEDIA_MTX_CONTROL_TIMEOUT_MS,
        3000,
        500,
        10000,
      ),
      retries: 1,
    });

    if (!result.response) {
      this.logger.warn(
        `mediamtx path list failed: ${result.failures.join('; ')}`,
      );
      throw new ServiceUnavailableException('MediaMTX control API unavailable');
    }

    const payload = (await result.response.json()) as MediaMtxPathListResponse;
    const items = Array.isArray(payload?.items) ? payload.items : [];
    const ready = new Map<string, ReadyPublishPathDetails>();
    for (const item of items) {
      if (item?.ready !== true) {
        continue;
      }
      const path =
        typeof item?.name === 'string' ? normalizePath(item.name) : '';
      if (!path) {
        continue;
      }
      const tracks = Array.isArray(item.tracks)
        ? item.tracks
            .map((track) => (typeof track === 'string' ? track.trim() : ''))
            .filter(Boolean)
        : [];
      ready.set(path, { tracks });
    }
    return ready;
  }

  private async fetchFromMediamtx(
    path: string,
    init: RequestInit & { timeoutMs?: number; retries?: number },
  ): Promise<MediaMtxRequestResult> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const failures: string[] = [];

    for (const base of this.mediamtxApiBases) {
      try {
        const response = await fetchWithTimeoutAndRetry(
          `${base}${normalizedPath}`,
          init,
        );
        if (response.ok) {
          return { response, failures };
        }
        failures.push(`${base}${normalizedPath} -> HTTP ${response.status}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push(`${base}${normalizedPath} -> ${message}`);
      }
    }

    return { failures };
  }

  private resolveMediamtxApiBases() {
    const configured = (
      process.env.MEDIA_MTX_CONTROL_API_BASE || 'https://mediamtx:9997'
    )
      .trim()
      .replace(/\/$/, '');
    const bases = [configured];

    try {
      const url = new URL(configured);
      if (url.protocol === 'http:') {
        url.protocol = 'https:';
        bases.push(url.toString().replace(/\/$/, ''));
      }
    } catch {
      // Ignore invalid base URLs and fall back to defaults below.
    }

    bases.push('https://mediamtx:9997');

    return Array.from(new Set(bases.filter(Boolean)));
  }

  private buildPublishUrl(path: string) {
    return `${this.publishBase}/${normalizePath(path)}`;
  }

  private resolvePrivateKeyPem() {
    const fromEnv = readFirstSecretValue([
      'RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM',
      'RTSP_PUBLISH_JWT_PRIVATE_KEY',
    ]);
    if (fromEnv) {
      return normalizePem(fromEnv);
    }

    if (isProductionRuntime()) {
      throw new Error(
        'RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM is required in production',
      );
    }

    const generated = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = generated.privateKey.export({
      format: 'pem',
      type: 'pkcs8',
    });
    const normalized = typeof pem === 'string' ? pem : pem.toString('utf8');
    this.logger.warn(
      'RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM not set; generated ephemeral RTSP signing key',
    );
    return normalized;
  }

  private resolvePublicKeyPem() {
    const publicKey = createPublicKey(this.privateKeyPem).export({
      format: 'pem',
      type: 'spki',
    });
    return typeof publicKey === 'string'
      ? publicKey
      : publicKey.toString('utf8');
  }

  private async buildJwks() {
    // Shared with device-identity, which ships this same JWK to connectors so they can verify a
    // ticket this service signed. Two copies of the derivation is what shipped a `kid` no ticket
    // named; `streamTicketJwk` is the one copy. Measured: jose's `exportJWK` and node's
    // `KeyObject.export({format:'jwk'})` serialise an RSA public key byte-identically, so moving
    // off jose here does not move the published `kid`.
    return {
      keys: [streamTicketJwk(this.publicKeyPem)],
    };
  }

  private async verifyMediamtxTicket(token: string) {
    const key = await this.publicKeyPromise;
    const { payload } = await jwtVerify(token, key, {
      issuer: this.issuer,
      algorithms: ['RS256'],
    });
    return payload as MediaMtxTokenClaims;
  }

  private hasPermission(
    claims: MediaMtxTokenClaims,
    requestedPath: string,
    actions: Array<MediaMtxPermission['action']>,
  ) {
    const permissions = Array.isArray(claims.mediamtx_permissions)
      ? claims.mediamtx_permissions
      : [];
    return permissions.some((permission) => {
      return (
        actions.includes(permission?.action) &&
        normalizePath(permission.path) === requestedPath
      );
    });
  }

  private resolveStaticViewerCredentialsEnabled() {
    const enabled = parseBooleanEnv(
      process.env.MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED,
    );
    if (enabled && isProductionRuntime()) {
      throw new Error(
        'MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED is not allowed in production; use signed RTSP read tickets instead',
      );
    }
    return enabled;
  }

  private resolveViewerPassword() {
    if (!this.staticViewerCredentialsEnabled) {
      return '';
    }
    const password = process.env.MEDIA_MTX_VIEWER_PASSWORD?.trim();
    if (!password) {
      throw new Error(
        'MEDIA_MTX_VIEWER_PASSWORD is required when MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED=true',
      );
    }
    return password;
  }

  private buildInternalReadAllowlist() {
    if (!this.internalReadBypassEnabled) {
      return null;
    }

    if (isProductionRuntime()) {
      throw new Error(
        'MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED is not allowed in production',
      );
    }

    const raw = process.env.MEDIA_MTX_INTERNAL_READ_CIDRS?.trim();
    if (!raw) {
      return null;
    }

    const blockList = new BlockList();
    for (const entry of raw.split(',')) {
      const cidr = entry.trim();
      if (!cidr) {
        continue;
      }
      const [address, prefixRaw] = cidr.split('/');
      const normalizedAddress = normalizeAuthIp(address);
      const prefix = Number(prefixRaw);
      if (!normalizedAddress || !Number.isFinite(prefix)) {
        this.logger.warn(
          `Ignoring invalid MEDIA_MTX_INTERNAL_READ_CIDRS entry: ${cidr}`,
        );
        continue;
      }
      blockList.addSubnet(
        normalizedAddress,
        prefix,
        normalizedAddress.includes(':') ? 'ipv6' : 'ipv4',
      );
    }
    return blockList;
  }

  private isInternalReadAllowed(ip: string | undefined) {
    const normalizedIp = normalizeAuthIp(ip);
    if (!normalizedIp || !this.internalReadAllowlist) {
      return false;
    }
    return this.internalReadAllowlist.check(
      normalizedIp,
      normalizedIp.includes(':') ? 'ipv6' : 'ipv4',
    );
  }
}

function normalizePem(value: string) {
  const normalized = `${value.replace(/\\n/g, '\n').trim()}\n`;
  if (!normalized.includes('BEGIN RSA PRIVATE KEY')) {
    return normalized;
  }

  const pkcs8 = createPrivateKey(normalized).export({
    format: 'pem',
    type: 'pkcs8',
  });
  return typeof pkcs8 === 'string' ? pkcs8 : pkcs8.toString('utf8');
}

function clampNumber(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function readFirstSecretValue(keys: string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) {
      return value;
    }
    const filePath = process.env[`${key}_FILE`]?.trim();
    if (!filePath) {
      continue;
    }
    try {
      const fileValue = readFileSync(filePath, 'utf8').trim();
      if (fileValue) {
        return fileValue;
      }
    } catch {
      continue;
    }
  }
  return '';
}

function parseBooleanEnv(value: string | undefined) {
  const normalized =
    typeof value === 'string' ? value.trim().toLowerCase() : '';
  return ['1', 'true', 'yes', 'on'].includes(normalized);
}

function isProductionRuntime() {
  return process.env.NODE_ENV === 'production';
}

function normalizeAction(value: string | undefined) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function normalizeProtocol(value: string | undefined) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function normalizeReaderId(value: string | undefined) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return UUID.test(normalized) ? normalized : '';
}

function normalizePrincipalIds(values: string[]) {
  return Array.from(
    new Set(
      values
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter((value) => value.length > 0 && value.length <= 256),
    ),
  ).slice(0, 32);
}

function hashIdentity(value: string) {
  return createHash('sha256').update(value.trim(), 'utf8').digest('hex');
}

function hashOptionalIdentity(value: string | undefined) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized ? hashIdentity(normalized) : undefined;
}

function normalizeAuthorizationRevision(value: number | undefined) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function normalizeReaderQuota(value: number | undefined) {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 10_000
    ? value
    : undefined;
}

function normalizeDirectBindHost(value: string | undefined) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 255 || !DIRECT_BIND_HOST.test(raw)) {
    return '';
  }
  return raw;
}

function normalizeAuthIp(value: string | undefined) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    return '';
  }
  return raw.startsWith('::ffff:') ? raw.slice('::ffff:'.length) : raw;
}

function normalizePath(value: string | undefined) {
  return typeof value === 'string'
    ? value.trim().replace(/^\/+/, '').replace(/\/+$/, '')
    : '';
}

function parseTenantStreamPath(path: string) {
  const parts = normalizePath(path).split('/');
  if (
    parts.length !== 6 ||
    parts[0] !== 'tenants' ||
    parts[2] !== 'agents' ||
    parts.some((part) => !part)
  ) {
    return undefined;
  }
  const variant = parts[5] as MediaMtxStreamVariant;
  if (!['sd', 'sd_h264', 'hd_hevc', 'hd_ai', 'hd_source'].includes(variant)) {
    return undefined;
  }
  return {
    tenantId: parts[1],
    agentId: parts[3],
    cameraId: parts[4],
    variant,
  };
}

function requireTenantStreamPath(grant: {
  tenantId: string;
  agentId: string;
  cameraId: string;
  variant: MediaMtxStreamVariant;
  path: string;
}) {
  const tenantId = grant.tenantId?.trim();
  const agentId = grant.agentId?.trim();
  const cameraId = grant.cameraId?.trim();
  const variant = grant.variant?.trim();
  const path = normalizePath(grant.path);
  const expected = `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
  if (!tenantId || !agentId || !cameraId || !variant || path !== expected) {
    throw new UnauthorizedException(
      'RTSP grant path must match the authenticated tenant stream identity',
    );
  }
  return path;
}

function extractJwtTicketFromQuery(query: string | undefined) {
  if (typeof query !== 'string' || !query.trim()) {
    return '';
  }
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  return params.get('jwt')?.trim() ?? '';
}
