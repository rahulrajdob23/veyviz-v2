import { isExplicitOnlyPermission } from '@veyviz/shared/dist/domain/explicit-permission-policy';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import { consumeWsTicket } from '../ws/ws-ticket-store';
import {
  getRequestAuditMetadata,
  readRequestPath,
} from '../common/request-audit';
import { JwtAssertionVerifierService } from '../security/jwt-assertion-verifier.service';
import { PermissionsResolverService } from './permissions-resolver.service';
import { RevocationsResolverService } from './revocations-resolver.service';
import type { RequestUser } from './types';
import { resolveDeviceMtlsIdentity } from './device-mtls-identity';
import { MtlsCertificateStatusService } from './mtls-certificate-status.service';
import { resolveServiceClientMtlsIdentity } from './service-client-mtls-identity';
import { tenantState, tenantSuspendedException } from './tenant-state';
import { tenantCapabilityAccess } from './tenant-capability-access';
// The same reader PlatformRealmGuard uses. Imported rather than re-spelled: a second reading of
// PLATFORM_OPERATOR_REALM is how the issuer this guard trusts and the realm that guard demands
// drift apart, and they must be the same string or an operator is admitted by one and refused by
// the other.
import { readPlatformOperatorRealm } from '../api/platform/platform-realm.guard';

type ClaimsSource = JWTRawClaims | undefined | null;

type OidcVerificationTarget = {
  issuer: string;
  audience: string;
  jwksUrl: string;
};

type JWTRawClaims = {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  azp?: string;
  client_id?: string;
  clientId?: string;
  email?: string;
  preferred_username?: string;
  sid?: string;
  jti?: string;
  tenant_id?: string;
  realm_access?: { roles?: unknown };
  resource_access?: Record<string, { roles?: unknown }>;
  permissions?: unknown;
  scope?: string;
};

const FORBIDDEN_QUERY_KEYS = new Set([
  'access_token',
  'id_token',
  'token',
  'ticket',
  'jwt',
  'authorization',
  'assertion',
  'bearer',
]);

const DASHBOARD_TICKET_HEADER = 'x-dashboard-ticket';
const DASHBOARD_EVENTS_PATH = '/api/dashboard/events';
const INGEST_EDGE_PROOF_HEADER = 'x-veyviz-ingest-edge-proof';
const PUBLIC_PATHS = new Set([
  '/health/live',
  '/health/ready',
  '/health/deep',
  '/api/health',
  '/api/healthz',
  // The post-deploy smoke reads this with no credentials. Deliberate: an unauthenticated caller
  // can read the failing check NAMES and reason codes (never tenant data, never metadata beyond
  // the closed HealthSafeMetadataKey allowlist). Accepted so deploy verification can see a dead
  // downstream at all - the alternative is a smoke that must hold an operator credential.
  '/api/healthz/deep',
  '/api/device/bootstrap-cert',
  '/api/legal/public/current',
  '/api/service-clients/bootstrap-cert',
  '/api/mobile/v1/auth/config',
  '/api/mobile/v1/auth/login',
  '/api/mobile/v1/auth/exchange',
  '/api/mobile/v1/auth/login-internal',
  '/api/mobile/v1/auth/refresh',
  '/api/alerts/provider-delivery-callbacks/v1',
  '/api/alerts/meta-webhook',
  '/api/reports/provider-delivery-callbacks/v1',
]);
const INTERNAL_BYPASS_PATHS = new Set([
  '/api/service-clients/internal/ai-delivery/mqtt-grant',
  '/api/service-clients/internal/ai-delivery/mqtt-notices',
  '/internal/policy-coverage/observe',
  // Reports authenticates this exact HTTPS bridge with x-internal-token; the handler still
  // enforces InternalServiceGuard because this path is reachable through public ingress.
  '/api/internal/reports/forensics/site-summary',
  '/api/internal/reports/camera-status',
  '/api/internal/reports/generation-authority',
  '/api/internal/forensics/evidence-disposal',
  '/api/internal/live/ai-sessions/revoke',
  '/api/internal/audit',
  '/api/internal/iam/demo-access-bootstrap',
  '/api/internal/iam/tenant-discovery',
  // The web app's realm fence, asked before any session exists. Same guard as the line above
  // (`InternalServiceGuard`, `x-internal-token`) and it cannot be session-gated for the same
  // reason: it is consulted while deciding which realm a sign-in is even for.
  '/api/internal/iam/tenant-realm-admission',
  '/api/internal/live-transcoder/read-ticket',
  '/api/internal/live-preview/read-ticket',
  '/api/internal/live-transcoder/publish-ticket',
  '/api/internal/live-transcoder/ready-sources',
  '/api/internal/media-proof/publish-tickets',
  '/api/internal/rtsp-auth/jwks.json',
  '/api/internal/rtsp-auth/mediamtx',
]);
const MTLS_DEVICE_PATHS = [
  '/api/device/viewer-config',
  '/api/device/csr',
  '/api/device/rotate-cert',
  '/api/device/publish-ticket',
  '/api/device/recording-historical/capabilities',
  '/api/device/recording-historical/acknowledgements',
  '/api/device/recording-historical/commands',
];
const MTLS_SERVICE_CLIENT_PATHS = [
  '/api/ai-jobs',
  '/api/service-clients/ai-delivery/mqtt',
  '/api/service-clients/ai-delivery/mqtt-receipts',
  '/api/service-clients/rotate-cert',
  '/api/service-clients/measurement-runtime/session',
  '/api/media/alerts',
  '/api/media/recordings',
  '/api/lpr/recognitions',
  '/api/lpr/snapshot-uploads',
  '/api/watchlist/snapshot',
  '/api/watchlist/changes',
  '/api/watchlist/recognitions',
  '/api/topology/snapshot',
  '/api/topology/changes',
  '/api/topology/calibration-readiness',
  '/api/topology/ai-rule-measurements',
  '/api/topology/measurement-frames/v2',
  '/api/topology/crossing-observations/v1',
  '/api/topology/ai-sync',
  '/api/live/rtsp-access',
  '/api/live/ai-sessions',
  '/api/forensics/webhook',
  '/api/forensics/callbacks/search-results',
  '/api/forensics/evidence/upload-url',
  '/api/forensics/evidence/upload-complete',
];
const FRESH_MEDIA_CAPTURE_PATHS = new Set([
  '/api/media/alerts', '/api/media/alerts/upload-url', '/api/media/recordings', '/api/media/recordings/upload-url',
  '/api/lpr/recognitions', '/api/lpr/snapshot-uploads',
  '/api/watchlist/recognitions',
  '/api/service-clients/measurement-runtime/session',
  '/api/service-clients/ai-delivery/mqtt-receipts',
  '/api/forensics/callbacks/search-results',
  '/api/forensics/evidence/upload-url',
  '/api/forensics/evidence/upload-complete',
]);

@Injectable()
export class OidcGuard implements CanActivate {
  private readonly logger = new Logger(OidcGuard.name);

  constructor(
    private readonly revocations: RevocationsResolverService,
    private readonly audit: PermissionsResolverService,
    private readonly jwtAssertionVerifier: JwtAssertionVerifierService,
    @Optional()
    private readonly certificateStatus?: MtlsCertificateStatusService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser }>();
    // Routed path, never `req.url`/`req.originalUrl`. Under an absolute-form request line those
    // two hold `http://host/...`, so every classifier below missed. Most of those misses were
    // over-refusals (a public path, an internal bypass, a device- or service-client mTLS path or
    // the dashboard ticket path stopped being recognised and fell through to bearer verification),
    // but `isBrowserBffViolation` failed OPEN: its `!path.startsWith('/api/')` short-circuit let a
    // browser call `/api/*` directly and skip the BFF-only rule.
    const path = readRequestPath(req);

    // Fail CLOSED, the same way `PlatformRealmGuard` does, and for the same reason: a request whose
    // route cannot be determined cannot be shown to be exempt from anything decided below. Express
    // always populates `req.path`, so this is a guard against a future adapter, not a live branch.
    if (path === undefined) {
      this.auditAuthRejection(req, {
        action: 'auth.request_path.reject',
        reason: 'request_path_could_not_be_determined',
      });
      throw new UnauthorizedException('request path could not be determined');
    }

    // Stays on `req.url`: this one wants the QUERY STRING, not the path, and `new URL()` parses
    // the absolute form correctly, so it was never affected.
    if (this.hasForbiddenQueryParams(req.url ?? '')) {
      this.auditAuthRejection(req, {
        action: 'auth.query_token.reject',
        reason: 'query_token_parameters_not_allowed',
      });
      throw new UnauthorizedException('query token parameters are not allowed');
    }

    if (
      this.isPublicPath(path) ||
      this.isInternalBypassPath(path, req.method) ||
      req.method === 'OPTIONS'
    ) {
      return true;
    }

    if (this.isMtlsDevicePath(path)) {
      if (!this.isTrustedIngestEdge(req.headers)) {
        this.auditAuthRejection(req, {
          action: 'auth.device_mtls.reject',
          reason: 'untrusted_device_mtls_ingress',
        });
        throw new UnauthorizedException(
          'device mTLS is only accepted from the trusted ingest edge',
        );
      }
      const identity = resolveDeviceMtlsIdentity(req.headers);
      const tenantId = identity.tenantId;
      const deviceId = identity.deviceId;
      const hasVerifiedDeviceIdentity =
        identity.verified &&
        Boolean(identity.fingerprint) &&
        Boolean(tenantId) &&
        Boolean(deviceId);
      if (!hasVerifiedDeviceIdentity) {
        this.logger.warn(
          JSON.stringify({
            event: 'device_mtls_identity_incomplete',
            path,
            verified: identity.verified,
            hasFingerprint: Boolean(identity.fingerprint),
            fingerprintSource: identity.fingerprintSource,
            fingerprintPrefix: identity.fingerprint?.slice(0, 12),
            hasTenantId: Boolean(tenantId),
            hasDeviceId: Boolean(deviceId),
            hasForwardedUriSansHeader: Boolean(
              req.headers['x-client-cert-uri-sans'],
            ),
            hasForwardedDerHeader: Boolean(
              req.headers['x-client-cert-der-base64'],
            ),
            hasForwardedSubjectHeader: Boolean(
              req.headers['x-client-cert-subject'],
            ),
          }),
        );
        this.auditAuthRejection(req, {
          action: 'auth.device_mtls.reject',
          reason: 'verified_device_mtls_certificate_required',
          tenantId: tenantId ?? 'unattributed',
          actorId: deviceId ?? 'anonymous',
          context: {
            verified: identity.verified,
            hasFingerprint: Boolean(identity.fingerprint),
            fingerprintSource: identity.fingerprintSource,
            hasTenantId: Boolean(tenantId),
            hasDeviceId: Boolean(deviceId),
          },
        });
        throw new UnauthorizedException(
          'verified device mTLS certificate is required',
        );
      }
      await this.certificateStatus?.assertDeviceCertificateActive(
        tenantId!,
        deviceId!,
        identity.fingerprint!,
      );
      req.user = {
        sub: deviceId!,
        principalType: 'device',
        authnMethod: 'device-mtls',
        tenantId: tenantId!,
        roles: ['device'],
        permissions: [],
        principalIds: [deviceId!],
        raw: {},
      };
      return true;
    }

    if (this.isMtlsServiceClientPath(path, req.headers)) {
      const freshMediaCapture = FRESH_MEDIA_CAPTURE_PATHS.has(path.toLowerCase().replace(/\/+$/, ''));
      if ((path === '/api/topology/crossing-observations/v1' || freshMediaCapture) && !this.certificateStatus) {
        throw new UnauthorizedException('Current service client certificate status is required');
      }
      const identity = resolveServiceClientMtlsIdentity(req.headers);
      const tenantId = identity.tenantId;
      const clientId = identity.clientId;
      if (
        !identity.verified ||
        !identity.fingerprint ||
        !tenantId ||
        !clientId
      ) {
        this.auditAuthRejection(req, {
          action: 'auth.service_client_mtls.reject',
          reason: 'verified_service_client_certificate_required',
        });
        throw new UnauthorizedException(
          'verified service client mTLS certificate is required',
        );
      }
      this.logger.log(
        JSON.stringify({
          event: 'service_client_mtls_identity_received',
          verified: identity.verified,
          hasFingerprint: Boolean(identity.fingerprint),
          fingerprintSource: identity.fingerprintSource,
          hasTenantId: Boolean(tenantId),
          hasClientId: Boolean(clientId),
          path,
        }),
      );
      const legacyTopologyRead = /^\/api\/topology\/(?:snapshot|changes)\/?$/u.test(path);
      if (legacyTopologyRead && !this.certificateStatus)
        throw new UnauthorizedException('Current service client delivery mode is required');
      const permissions =
        (await this.certificateStatus?.assertServiceClientCertificateActive(
          tenantId,
          clientId,
          identity.fingerprint,
          legacyTopologyRead ? 'legacy-topology' : freshMediaCapture || path === '/api/live/ai-sessions' ||
            path.startsWith('/api/live/ai-sessions/'),
        )) ?? [];
      req.user = {
        sub: clientId,
        principalType: 'client',
        authnMethod: 'service-client-mtls',
        verifiedClientCertificateFingerprint: identity.fingerprint,
        tenantId,
        roles: ['client'],
        permissions,
        principalIds: [clientId],
        raw: {},
      };
      return true;
    }

    if (this.isBrowserBffViolation(req, path)) {
      this.auditAuthRejection(req, {
        action: 'auth.browser_bff.reject',
        reason: 'browser_direct_api_request_blocked',
      });
      throw new ForbiddenException(
        'browser must use /web-api/* for protected operations',
      );
    }

    const dashboardTicket = this.extractDashboardTicket(req.headers);
    if (this.isDashboardEventsPath(path)) {
      if (!dashboardTicket) {
        this.auditAuthRejection(req, {
          action: 'auth.dashboard_ticket.reject',
          reason: 'missing_dashboard_ticket',
        });
        throw new UnauthorizedException('missing dashboard ticket');
      }

      const consumed = await consumeWsTicket(dashboardTicket, 'dashboard');
      if (!consumed) {
        this.auditAuthRejection(req, {
          action: 'auth.dashboard_ticket.reject',
          reason: 'invalid_dashboard_ticket',
        });
        throw new UnauthorizedException('invalid dashboard ticket');
      }
      await this.enforceTenantNotStopped(
        req,
        consumed.tenantId,
        consumed.sub || 'unknown',
      );
      await this.enforceNotRevoked(
        req,
        consumed.tenantId,
        consumed.sub || 'unknown',
        consumed.sid,
        consumed.jti,
      );
      if (!(await tenantCapabilityAccess.scopeAllowed(consumed.tenantId, consumed.scope))) {
        throw new ForbiddenException('Workspace feature is not enabled');
      }

      req.user = {
        sub: consumed.sub,
        principalType: 'user',
        authnMethod: 'dashboard-ticket',
        email: undefined,
        principalIds: [consumed.sub].filter(Boolean),
        tenantId: consumed.tenantId,
        roles: consumed.roles,
        permissions: [],
        sid: consumed.sid,
        jti: consumed.jti,
        raw: {
          sub: consumed.sub,
          iss: process.env.KEYCLOAK_ISSUER ?? undefined,
          aud: process.env.KEYCLOAK_CLIENT_ID_API ?? undefined,
          tenant_id: consumed.tenantId,
        },
      };
      return true;
    }

    return await this.validateBearer(req);
  }

  private async validateBearer(
    req: Request & { user?: RequestUser },
  ): Promise<boolean> {
    const auth = this.extractBearer(req.headers);
    if (!auth) {
      this.auditAuthRejection(req, {
        action: 'auth.bearer.reject',
        reason: 'missing_authorization_token',
      });
      throw new UnauthorizedException('missing authorization token');
    }

    const unverifiedClaims = this.decodeTokenClaims(auth);
    let oidcTarget: OidcVerificationTarget | undefined;
    try {
      oidcTarget = await this.resolveOidcVerificationTarget(unverifiedClaims);
    } catch {
      this.auditAuthRejection(req, {
        action: 'auth.bearer.reject',
        reason: 'oidc_tenant_allowlist_invalid',
        claims: unverifiedClaims,
      });
      throw new UnauthorizedException('OIDC environment is not configured');
    }
    if (!oidcTarget) {
      this.auditAuthRejection(req, {
        action: 'auth.bearer.reject',
        reason: 'oidc_environment_not_configured',
      });
      throw new UnauthorizedException('OIDC environment is not configured');
    }

    const verification = await this.jwtAssertionVerifier.verifyAssertion({
      token: auth,
      issuer: oidcTarget.issuer,
      audience: oidcTarget.audience,
      jwksUrl: oidcTarget.jwksUrl,
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'access',
    });
    if (!verification.ok) {
      this.auditAuthRejection(req, {
        action: 'auth.bearer.reject',
        reason: `jwt_${verification.reason}`,
        claims: unverifiedClaims,
        context: {
          jwtReason: verification.reason,
          jwtDetail: verification.detail,
          jwtAlg: verification.protectedHeaderAlg,
        },
      });
      throw new UnauthorizedException('invalid authorization token');
    }
    const payload = verification.payload;
    const payloadClaims = payload as JWTRawClaims;

    const issuerRealm = this.resolveTenantId({
      iss: typeof payload.iss === 'string' ? payload.iss : undefined,
    });
    const tenantClaim =
      typeof payloadClaims.tenant_id === 'string'
        ? payloadClaims.tenant_id.trim()
        : '';
    if (issuerRealm && tenantClaim && issuerRealm !== tenantClaim) {
      this.auditAuthRejection(req, {
        action: 'auth.bearer.reject',
        reason: 'tenant_claim_issuer_mismatch',
        claims: payload as ClaimsSource,
        context: {
          issuerRealm,
          tenantClaim,
        },
      });
      throw new ForbiddenException(
        'tenantId claim does not match issuer realm',
      );
    }

    const tenantId = this.resolveTenantId(payload as ClaimsSource);
    const roles = this.resolveRoles(payload as ClaimsSource);
    const permissions = this.resolvePermissions(payload as ClaimsSource).filter(permission => !isExplicitOnlyPermission(permission));
    const email = this.resolveEmail(payload as ClaimsSource);
    const principalType = this.resolvePrincipalType(payload as ClaimsSource);
    const principalIds = this.resolvePrincipalIds(
      payload as ClaimsSource,
      principalType,
      email,
    );
    const sid = this.resolveSid(payload as ClaimsSource);
    const jti = this.resolveJti(payload as ClaimsSource);
    if (!tenantId) {
      this.auditAuthRejection(req, {
        action: 'auth.bearer.reject',
        reason: 'tenant_claim_missing',
        claims: payload as ClaimsSource,
      });
      throw new ForbiddenException('tenantId claim is required');
    }

    this.enforceTenantHostMatch(req.headers, tenantId);

    await this.enforceTenantNotStopped(
      req,
      tenantId,
      typeof payload.sub === 'string' ? payload.sub : 'unknown',
    );

    await this.enforceNotRevoked(
      req,
      tenantId,
      typeof payload.sub === 'string' ? payload.sub : 'unknown',
      sid,
      jti,
    );

    req.user = {
      sub: typeof payload.sub === 'string' ? payload.sub : 'unknown',
      principalType,
      authnMethod: 'bearer',
      email,
      principalIds,
      tenantId,
      roles,
      permissions: await tenantCapabilityAccess.filterPermissions(tenantId, principalType, permissions),
      sid,
      jti,
      verifiedOidcIssuer: oidcTarget.issuer,
      raw: payload as JWTRawClaims,
    };
    return true;
  }

  private async resolveOidcVerificationTarget(
    unverifiedClaims: ClaimsSource,
  ): Promise<OidcVerificationTarget | undefined> {
    const issuer = process.env.KEYCLOAK_ISSUER?.trim();
    const audience = process.env.KEYCLOAK_CLIENT_ID_API?.trim();
    const jwksUrl = process.env.KEYCLOAK_JWKS_URL?.trim();
    if (!issuer || !audience || !jwksUrl) {
      return undefined;
    }

    const candidateIssuer =
      typeof unverifiedClaims?.iss === 'string'
        ? unverifiedClaims.iss.trim()
        : '';
    const candidateTenant = this.resolveTenantId({ iss: candidateIssuer });
    const allowedTenants = await this.verifiableRealms();
    if (
      candidateIssuer &&
      candidateTenant &&
      allowedTenants.includes(candidateTenant)
    ) {
      const expectedIssuer = this.expectedIssuerForTenant(
        issuer,
        candidateTenant,
      );
      if (expectedIssuer && candidateIssuer === expectedIssuer) {
        return {
          issuer: candidateIssuer,
          audience,
          jwksUrl: this.jwksUrlForTenant(jwksUrl, candidateTenant),
        };
      }
    }

    return { issuer, audience, jwksUrl };
  }

  /**
   * The realms this gateway will select a per-realm issuer and JWKS for: the static customer
   * allowlist, plus the Veyviz operator realm when one is configured, plus every realm the
   * PUBLISHED TENANT CATALOG names.
   *
   * WHY THE CATALOG IS IN HERE AT ALL. `KEYCLOAK_ALLOWED_TENANTS` is rendered once per deploy, so a
   * customer provisioned after the last rollout was in no list this method consulted — the branch
   * below never matched, the token silently fell back to the PRIMARY realm's issuer, and the
   * verifier rejected it as `JWKSNoMatchingKey`. A brand-new customer's first sign-in returned 401
   * `jwt_verification_failed`, and the only cure was a redeploy. The catalog is already in this pod
   * on a 30 s cache for suspension enforcement, so this costs no network on the hot path.
   *
   * THE UNION IS AGAINST THE LIFECYCLE MAP'S KEYS — EVERY STATE — AND NOT AGAINST THE `ACTIVE`-only
   * sign-in roster (`catalogDiscoveryTenants`). That is a decision, taken deliberately, and it is
   * the difference between two refusals that look alike and are not:
   *   - Against the ACTIVE-only roster, a SUSPENDED customer's token would fail to select its own
   *     issuer, fall back to the primary realm, and come back 401 "invalid authorization token" —
   *     a lie. The credential is genuine; the workspace is stopped.
   *   - Against the lifecycle keys, that same token selects the correct issuer, verifies, and is
   *     then refused by `enforceTenantNotStopped` with the stable 403 `tenant_suspended` code the
   *     mobile client branches on (`apps/web/lib/auth/tenant-suspension.ts`).
   * A realm in the DELETION chain rides the same rule. Issuer selection answers only "is this a
   * realm this cell has heard of"; `enforceTenantNotStopped` stays the SINGLE lifecycle authority,
   * and admitting a realm here grants it nothing.
   *
   * AN UNREADABLE CATALOG CONTRIBUTES NOTHING — `catalogRealms()` returns `undefined`, not `[]`,
   * and `undefined` adds no names. So a control-plane outage leaves the static list and the
   * operator realm exactly as they were: every existing customer keeps signing in, and a realm this
   * deploy has never heard of fails closed until the read succeeds.
   *
   * THE OPERATOR REALM IS DELIBERATELY NOT IN `KEYCLOAK_ALLOWED_TENANTS`, and adding it there is
   * the wrong repair. That variable is the CUSTOMER catalogue — the rollout validator requires a
   * discovery entry, a workspace-catalog entry, a reports-catalog entry and an operations-ledger
   * tenant config for every name in it, and `signaling-config` carries the same list while the
   * public edge routes `/signaling` past this gateway entirely. Putting the operator realm there
   * fails the deploy and exposes operator tokens on a customer live-video surface. It was tried
   * on this lane and reverted; `tools/deploy/helm-runtime-chart.test.mjs` now fails if it returns.
   *
   * So the two lists are joined HERE, at the one place that needs both, and nowhere else.
   *
   * This admits the realm to ISSUER SELECTION ONLY. It grants no permission and bypasses nothing:
   * `PlatformRealmGuard` still requires the caller's realm to equal the operator realm on
   * `/api/platform/*`, IAM still refuses `platform.*` outside it, and the tenant-claim/issuer
   * agreement check above is unchanged. Without this, a valid operator token was verified against
   * the PRIMARY realm's issuer and rejected — the console rendered and refused every call it made.
   *
   * Exact match, never case-folded, for the reason `platformOperatorRealm()` records: folding
   * admits a whole family of realms on one configured value.
   */
  private async verifiableRealms(): Promise<string[]> {
    const realms = new Set(this.parseAllowedTenants());
    // Same refusal the customer list gets, and for the same reason: these values are interpolated
    // into a JWKS URL. Dropped rather than thrown so a malformed operator realm — or one bad row
    // in a published catalog — cannot take customer sign-in down with it. The bad name is refused,
    // everyone else is unaffected.
    const operatorRealm = readPlatformOperatorRealm();
    if (operatorRealm && this.isSafeRealmName(operatorRealm)) {
      realms.add(operatorRealm);
    }
    for (const realm of (await tenantState.catalogRealms()) ?? []) {
      if (this.isSafeRealmName(realm)) realms.add(realm);
    }
    return [...realms];
  }

  private parseAllowedTenants(): string[] {
    const entries = String(process.env.KEYCLOAK_ALLOWED_TENANTS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const invalidEntries = entries.filter(
      (entry) => !this.isSafeRealmName(entry),
    );
    if (invalidEntries.length > 0) {
      throw new Error('KEYCLOAK_ALLOWED_TENANTS contains unsafe realm names');
    }
    return [...new Set(entries)];
  }

  private expectedIssuerForTenant(
    primaryIssuer: string,
    tenantId: string,
  ): string | undefined {
    const publicBase = this.keycloakRealmBase(primaryIssuer);
    if (!publicBase) return undefined;
    return `${publicBase}/realms/${tenantId}`;
  }

  private jwksUrlForTenant(primaryJwksUrl: string, tenantId: string): string {
    const internalBase =
      this.trimTrailingSlash(process.env.KEYCLOAK_BASE_URL?.trim() ?? '') ||
      this.keycloakRealmBase(primaryJwksUrl);
    if (!internalBase) return primaryJwksUrl;
    return `${internalBase}/realms/${tenantId}/protocol/openid-connect/certs`;
  }

  private keycloakRealmBase(value: string): string | undefined {
    const marker = '/realms/';
    const markerIndex = value.indexOf(marker);
    if (markerIndex < 0) return undefined;
    return this.trimTrailingSlash(value.slice(0, markerIndex));
  }

  private trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, '');
  }

  private isSafeRealmName(value: string): boolean {
    return /^[A-Za-z0-9._-]+$/.test(value);
  }

  private enforceTenantHostMatch(
    headers: IncomingHttpHeaders,
    tenantId: string,
  ) {
    const suffix = process.env.TENANT_HOST_SUFFIX?.trim().toLowerCase();
    if (!suffix) return;

    const hostHeader =
      this.headerValue(headers['x-forwarded-host']) ??
      this.headerValue(headers.host);
    if (!hostHeader) return;

    const host = hostHeader.split(',')[0]?.trim().toLowerCase() ?? '';
    const normalizedHost = host.split(':')[0]?.trim() ?? '';
    if (!normalizedHost) return;

    if (normalizedHost === suffix) return;
    if (!normalizedHost.endsWith(`.${suffix}`)) return;

    const tenantFromHost = normalizedHost.slice(0, -`.${suffix}`.length).trim();
    if (!tenantFromHost) return;

    const normalizedTenantId = tenantId.trim().toLowerCase();
    if (tenantFromHost !== normalizedTenantId) {
      throw new ForbiddenException('tenantId does not match host tenant');
    }
  }

  private resolveRoles(claims: ClaimsSource): string[] {
    const roles: string[] = [];
    const realmRoles = this.toStringArray(
      (claims as { realm_access?: { roles?: unknown } })?.realm_access?.roles,
    );
    roles.push(...realmRoles);

    const resourceAccess = (
      claims as { resource_access?: Record<string, { roles?: unknown }> }
    ).resource_access;
    const apiClientId = process.env.KEYCLOAK_CLIENT_ID_API?.trim();
    if (apiClientId && resourceAccess && typeof resourceAccess === 'object') {
      roles.push(...this.toStringArray(resourceAccess[apiClientId]?.roles));
    }

    const deduped = new Set(roles.filter(Boolean));
    return [...deduped];
  }

  private resolveTenantId(claims: ClaimsSource): string | undefined {
    const tenantClaim =
      typeof claims?.tenant_id === 'string' ? claims.tenant_id.trim() : '';
    if (tenantClaim) {
      return tenantClaim;
    }

    const iss = typeof claims?.iss === 'string' ? claims.iss : '';
    if (!iss.includes('/realms/')) return undefined;

    const tenantFromIssuer = iss.split('/realms/').at(-1)?.trim();
    return tenantFromIssuer && tenantFromIssuer.length > 0
      ? tenantFromIssuer
      : undefined;
  }

  private resolvePermissions(claims: ClaimsSource): string[] {
    const permissions: string[] = [];
    permissions.push(
      ...this.toStringArray((claims as { permissions?: unknown })?.permissions),
    );

    return [...new Set(permissions.filter(Boolean))];
  }

  private resolveSid(claims: ClaimsSource): string | undefined {
    const sid = typeof claims?.sid === 'string' ? claims.sid.trim() : '';
    return sid || undefined;
  }

  private resolveJti(claims: ClaimsSource): string | undefined {
    const jti = typeof claims?.jti === 'string' ? claims.jti.trim() : '';
    return jti || undefined;
  }

  private resolveEmail(claims: ClaimsSource): string | undefined {
    const email =
      typeof claims?.email === 'string'
        ? claims.email.trim().toLowerCase()
        : '';
    return email || undefined;
  }

  private resolvePrincipalType(
    claims: ClaimsSource,
  ): 'user' | 'client' | 'device' {
    const preferredUsername =
      typeof claims?.preferred_username === 'string'
        ? claims.preferred_username.trim().toLowerCase()
        : '';
    const sub =
      typeof claims?.sub === 'string' ? claims.sub.trim().toLowerCase() : '';
    const email =
      typeof claims?.email === 'string'
        ? claims.email.trim().toLowerCase()
        : '';
    const sid = typeof claims?.sid === 'string' ? claims.sid.trim() : '';
    const clientId =
      typeof claims?.client_id === 'string'
        ? claims.client_id.trim().toLowerCase()
        : typeof claims?.clientId === 'string'
          ? claims.clientId.trim().toLowerCase()
          : typeof claims?.azp === 'string'
            ? claims.azp.trim().toLowerCase()
            : '';
    if (
      preferredUsername.startsWith('service-account-') ||
      sub.startsWith('service-account-')
    ) {
      return 'client';
    }
    if (clientId && !preferredUsername && !email && !sid) {
      return 'client';
    }
    return 'user';
  }

  private resolvePrincipalIds(
    claims: ClaimsSource,
    principalType: 'user' | 'client' | 'device',
    email?: string,
  ): string[] {
    const values = new Set<string>();
    const sub = typeof claims?.sub === 'string' ? claims.sub.trim() : '';
    if (sub) values.add(sub);
    if (email) values.add(email);
    if (principalType === 'client') {
      const preferredUsername =
        typeof claims?.preferred_username === 'string'
          ? claims.preferred_username.trim()
          : '';
      if (preferredUsername.startsWith('service-account-')) {
        values.add(preferredUsername.substring('service-account-'.length));
      }
      const authorizedParty =
        typeof claims?.azp === 'string' ? claims.azp.trim() : '';
      if (authorizedParty) values.add(authorizedParty);
      const clientId =
        typeof claims?.client_id === 'string'
          ? claims.client_id.trim()
          : typeof claims?.clientId === 'string'
            ? claims.clientId.trim()
            : '';
      if (clientId) values.add(clientId);
    }
    return [...values];
  }

  /**
   * Pack 06 WI-1. An operator-suspended customer is refused HERE, on every request, which is what
   * makes it cover a session that was already open when the suspension landed — a token minted
   * before the operator pressed the button is still cryptographically valid and always will be.
   * Nothing is revoked and no certificate is touched: suspension is not deletion.
   *
   * IT RUNS BEFORE `enforceNotRevoked` because that one calls IAM over the network and this one is
   * an in-memory cache read. A stopped customer should not cost the cell an owner round-trip.
   *
   * The mTLS device and service-client branches above return before reaching this line, and that is
   * a ruling rather than an omission: `TENANT_SUSPEND_STEPS` states that suspension touches no
   * device and no certificate, because revoking a lapsed site's hardware means an engineer visit to
   * every camera before the customer can be brought back. Cutting a machine identity here would be
   * that revocation by another route. What suspension stops is PEOPLE.
   */
  private async enforceTenantNotStopped(
    req: Request & { user?: RequestUser; id?: string },
    tenantId: string,
    actorId: string,
  ) {
    const verdict = await tenantState.verdictFor(tenantId);
    if (verdict.decision !== 'stop') return;

    this.auditAuthRejection(req, {
      tenantId,
      actorId,
      action: 'auth.tenant_state.reject',
      reason: 'tenant_suspended',
      context: { lifecycleState: verdict.lifecycleState },
    });
    throw tenantSuspendedException();
  }

  private async enforceNotRevoked(
    req: Request & { user?: RequestUser; id?: string },
    tenantId: string,
    actorId: string,
    sid?: string,
    jti?: string,
  ) {
    try {
      const revoked = await this.revocations.isRevoked(tenantId, sid, jti);
      if (revoked) {
        this.auditAuthRejection(req, {
          tenantId,
          actorId,
          action: 'auth.session.reject',
          reason: 'session_revoked',
          context: { sid, jti },
        });
        throw new UnauthorizedException('session revoked');
      }
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      this.auditAuthRejection(req, {
        tenantId,
        actorId,
        action: 'auth.session.reject',
        reason: 'revocation_check_failed',
        context: { sid, jti },
      });
      throw new UnauthorizedException('revocation check failed');
    }
  }

  private auditAuthRejection(
    req: Request & { id?: string; user?: RequestUser },
    input: {
      action: string;
      reason: string;
      actorId?: string;
      tenantId?: string;
      claims?: ClaimsSource;
      context?: Record<string, unknown>;
    },
  ) {
    const metadata = getRequestAuditMetadata(req);
    const claims = input.claims;
    const resolvedActorId =
      input.actorId ??
      this.resolveSubject(claims) ??
      req.user?.sub ??
      'anonymous';
    const resolvedTenantId =
      input.tenantId ??
      this.resolveTenantId(claims) ??
      req.user?.tenantId ??
      'unattributed';

    void this.audit.recordAuditEvent({
      tenantId: resolvedTenantId,
      actorId: resolvedActorId,
      action: input.action,
      decision: 'deny',
      reason: input.reason,
      requestId: metadata.requestId,
      sourceIp: metadata.sourceIp,
      userAgent: metadata.userAgent,
      context: {
        method: metadata.method,
        path: metadata.path,
        ...input.context,
      },
      writeSource: 'api-gateway-auth',
    });
  }

  private resolveSubject(claims: ClaimsSource): string | undefined {
    const subject = typeof claims?.sub === 'string' ? claims.sub.trim() : '';
    return subject || undefined;
  }

  private decodeTokenClaims(token: string): ClaimsSource {
    const parts = token.split('.');
    if (parts.length < 2) return undefined;
    try {
      const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padding = normalized.length % 4;
      const padded =
        padding === 0 ? normalized : `${normalized}${'='.repeat(4 - padding)}`;
      const decoded = Buffer.from(padded, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      return parsed && typeof parsed === 'object'
        ? (parsed as JWTRawClaims)
        : undefined;
    } catch {
      return undefined;
    }
  }

  private extractDashboardTicket(
    headers: IncomingHttpHeaders,
  ): string | undefined {
    const value = headers[DASHBOARD_TICKET_HEADER];
    if (!value) return undefined;
    if (Array.isArray(value)) return value[0]?.trim();
    return String(value).trim();
  }

  private extractBearer(headers: IncomingHttpHeaders): string | undefined {
    const header = headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return undefined;
    }
    const token = header.slice(7).trim();
    return token || undefined;
  }

  private hasForbiddenQueryParams(url: string): boolean {
    if (!url.includes('?')) return false;
    try {
      const parsed = new URL(url, 'http://localhost');
      for (const [key] of parsed.searchParams) {
        if (FORBIDDEN_QUERY_KEYS.has(key.toLowerCase())) {
          return true;
        }
      }
    } catch {
      return true;
    }
    return false;
  }

  private isPublicPath(url: string): boolean {
    if (!url) return false;
    const path = url.split('?')[0]?.toLowerCase() ?? '';
    return PUBLIC_PATHS.has(path);
  }

  private isInternalBypassPath(url: string, method?: string): boolean {
    if (!url) return false;
    const path = url.split('?')[0]?.toLowerCase() ?? '';
    if (path === '/internal/policy-coverage/observe') return method?.toUpperCase() === 'POST';
    if (path === '/api/internal/reports/generation-authority' || path === '/api/internal/forensics/evidence-disposal')
      return method?.toUpperCase() === 'POST';
    return INTERNAL_BYPASS_PATHS.has(path);
  }

  private isDashboardEventsPath(url: string): boolean {
    if (!url) return false;
    const path = url.split('?')[0]?.toLowerCase() ?? '';
    return (
      path === DASHBOARD_EVENTS_PATH ||
      path.startsWith(`${DASHBOARD_EVENTS_PATH}/`)
    );
  }

  private toStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is string => typeof entry === 'string');
  }

  private isMtlsDevicePath(path: string): boolean {
    if (process.env.DEVICE_MTLS_ENFORCE !== 'true') return false;
    return MTLS_DEVICE_PATHS.includes(path);
  }

  private isMtlsServiceClientPath(
    path: string,
    headers: IncomingHttpHeaders,
  ): boolean {
    if (
      !MTLS_SERVICE_CLIENT_PATHS.some(
        (candidate) => path === candidate || path.startsWith(`${candidate}/`),
      )
    ) {
      return false;
    }
    return (
      this.isTrustedIngestEdge(headers) &&
      this.hasVerifiedServiceClientMtlsHeaders(headers)
    );
  }

  private hasVerifiedServiceClientMtlsHeaders(
    headers: IncomingHttpHeaders,
  ): boolean {
    const identity = resolveServiceClientMtlsIdentity(headers);
    return (
      identity.verified &&
      Boolean(identity.fingerprint) &&
      Boolean(identity.tenantId) &&
      Boolean(identity.clientId)
    );
  }

  private isConfiguredIngestHost(headers: IncomingHttpHeaders): boolean {
    const expectedHost = this.configuredIngestHostname();
    if (!expectedHost) return false;

    const hostHeader =
      this.headerValue(headers.host) ??
      this.headerValue(headers['x-forwarded-host']);
    if (!hostHeader) return false;

    const host = this.normalizeHostname(hostHeader);
    return host === expectedHost;
  }

  private isTrustedIngestEdge(headers: IncomingHttpHeaders): boolean {
    if (!this.isConfiguredIngestHost(headers)) return false;

    const expectedProof = this.configuredIngestEdgeProof();
    if (!expectedProof) return false;

    const suppliedProof = this.headerValue(headers[INGEST_EDGE_PROOF_HEADER]);
    if (!suppliedProof) return false;

    return this.safeEqual(suppliedProof, expectedProof);
  }

  private configuredIngestEdgeProof(): string | undefined {
    const inlineProof = process.env.INGEST_EDGE_PROOF?.trim();
    if (inlineProof) return inlineProof;

    const proofFile = process.env.INGEST_EDGE_PROOF_FILE?.trim();
    if (!proofFile) return undefined;

    try {
      const fileProof = readFileSync(proofFile, 'utf8').trim();
      return fileProof || undefined;
    } catch {
      return undefined;
    }
  }

  private safeEqual(a: string, b: string): boolean {
    const aBytes = Buffer.from(a);
    const bBytes = Buffer.from(b);
    return aBytes.length === bBytes.length && timingSafeEqual(aBytes, bBytes);
  }

  private configuredIngestHostname(): string | undefined {
    const ingestApiBase = process.env.INGEST_API_BASE?.trim();
    if (!ingestApiBase) return undefined;
    try {
      return new URL(ingestApiBase).hostname.toLowerCase();
    } catch {
      return undefined;
    }
  }

  private normalizeHostname(value: string): string {
    const first = value.split(',')[0]?.trim().toLowerCase() ?? '';
    return first.split(':')[0]?.trim() ?? '';
  }

  private isBrowserBffViolation(
    req: Request & { headers: IncomingHttpHeaders },
    path: string,
  ): boolean {
    const enforce = process.env.BFF_ENFORCE_BROWSER_ONLY !== 'false';
    if (!enforce) return false;
    if (!path.startsWith('/api/')) return false;
    if (this.isPublicPath(path)) return false;

    const secFetchMode = this.headerValue(req.headers['sec-fetch-mode']);
    const secFetchSite = this.headerValue(req.headers['sec-fetch-site']);
    const userAgent = this.headerValue(req.headers['user-agent']) ?? '';
    const looksLikeBrowser =
      Boolean(secFetchMode || secFetchSite) &&
      /(mozilla|chrome|safari|edg)/i.test(userAgent);

    return looksLikeBrowser;
  }

  private headerValue(
    value: string | string[] | undefined,
  ): string | undefined {
    if (Array.isArray(value)) return value[0]?.trim();
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed || undefined;
  }
}
