      });
      throw new UnauthorizedException('query token parameters are not allowed');
    }

    if (
      this.isPublicPath(path) ||
      this.isInternalBypassPath(path) ||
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
      const permissions =
        (await this.certificateStatus?.assertServiceClientCertificateActive(
          tenantId,
          clientId,
          identity.fingerprint,
        )) ?? [];
      req.user = {
        sub: clientId,
        principalType: 'client',
        authnMethod: 'service-client-mtls',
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
      await this.enforceNotRevoked(
        req,
        consumed.tenantId,
        consumed.sub || 'unknown',
        consumed.sid,
        consumed.jti,
      );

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
      oidcTarget = this.resolveOidcVerificationTarget(unverifiedClaims);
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
    const permissions = this.resolvePermissions(payload as ClaimsSource);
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
      permissions,
      sid,
      jti,
      raw: payload as JWTRawClaims,
    };
    return true;
  }

  private resolveOidcVerificationTarget(
    unverifiedClaims: ClaimsSource,
  ): OidcVerificationTarget | undefined {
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
    const allowedTenants = this.parseAllowedTenants();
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

  private isInternalBypassPath(url: string): boolean {
    if (!url) return false;
    const path = url.split('?')[0]?.toLowerCase() ?? '';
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

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git diff --name-only acfde3a4..52d9e5ca' in E:\vw\review-l2-inv
 succeeded in 385ms:
artifacts/architecture/latest/architecture-inventory.json
artifacts/architecture/latest/architecture-inventory.md
docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-5.md
libs/contracts/src/generated/internal-command-catalog.ts
services/api-gateway/src/api/iam/iam.service.ts
services/api-gateway/src/api/internal/iam-bootstrap.controller.spec.ts
services/api-gateway/src/api/internal/iam-bootstrap.controller.ts
services/iam/src/clients/keycloak-admin.service.spec.ts
services/iam/src/clients/keycloak-admin.service.ts
services/iam/src/domain/tenant-invitation.service.spec.ts
services/iam/src/domain/tenant-invitation.service.ts
services/iam/src/iam.controller.ts
services/iam/src/iam.module.ts
services/iam/src/models/iam-invitation.model.ts

Changes:


2026-08-11T18:22:02.829968Z ERROR codex_models_manager::manager: failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
codex
## Verdict: `block`

The ordinary invite path does not generate, store, or send a human password. However, the lane has four HIGH-severity failures around credential-equivalent action links and invitation consistency. Most seriously, it can mint unlimited valid password-setting links, resend after acceptance, and lose all aggregate evidence of a delivered link after an ambiguous retry.

The worktree remains clean. I made no changes and did not run Jest.

## Findings

### 1. HIGH — Resend can mint unlimited password-reset links, including for an already-active administrator

Evidence:

- [`invite()`](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:105) consults only the stored invitation status.
- Only stored `accepted` or `revoked` prevents sending at [lines 115–116](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:115).
- A pending record is resent without first checking whether Keycloak has already cleared `UPDATE_PASSWORD`.
- Every resend calls `execute-actions-email` at [lines 129–135](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:129).
- `resendCount` is incremented but never bounded at [line 144](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:144).
- The internal routes have `InternalServiceGuard`, but no invitation-specific throttle or resend ceiling in [`iam-bootstrap.controller.ts`](/E:/vw/review-l2-inv/services/api-gateway/src/api/internal/iam-bootstrap.controller.ts:93).

Customer sequence:

1. The recipient redeems the first link and sets a password.
2. The database still says `pending` because nobody called `invitation.get`.
3. A retry or operator resend calls `invite`.
4. `createUser` adopts the existing account and another `UPDATE_PASSWORD` email is issued.

That second message is functionally a password-reset link for an already-working administrator, not merely an invitation reminder.

Each `UPDATE_PASSWORD` token is individually one-time because Keycloak’s `UpdatePassword` required action declares `isOneTimeAction() == true`, but issuing a new action token does not invalidate older independently issued tokens. [Keycloak `UpdatePassword` source](https://github.com/keycloak/keycloak/blob/24.0.3/services/src/main/java/org/keycloak/authentication/requiredactions/UpdatePassword.java), [Keycloak action-token handler](https://github.com/keycloak/keycloak/blob/508e6f5e500adb49aee26d61eadb763f7bf9539f/services/src/main/java/org/keycloak/authentication/actiontoken/execactions/ExecuteActionsActionTokenHandler.java).

### 2. HIGH — PUT retry can deliver multiple links, or deliver a link with no invitation record

Evidence:

- Action email is a PUT at [`sendActionsEmail()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:489).
- PUT is retryable in the generic request implementation at [`request()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:760).
- Keycloak constructs and mails a fresh action token on every invocation; the API returns no token or revocation handle. [Keycloak 24.0.4 `UserResource`](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java).
- The invitation row is written only after `sendActionsEmail` reports success, at [lines 135–151](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:135).

Counterexample:

1. Keycloak sends email A.
2. The response is lost.
3. The client retries and sends email B.
4. If the retry succeeds, the recipient has two independent links but the aggregate records one send.
5. If the retry also appears to fail, `invite()` returns failure and writes no row, despite email A already containing a valid link.

In the last case, `status` and `revoke` return `invitation_not_found`; the live link is outside the state machine entirely. This is materially worse than “the retry may mail twice.”

Corrected ceiling:

> An ambiguous `execute-actions-email` response can create multiple independently valid links, and can leave one or more delivered links with no invitation aggregate, making status and revoke unable to account for them.

### 3. HIGH — The aggregate is not linearizable; ordinary races produce false status and audit records

Evidence:

- Resend performs an unconditional upsert after external side effects at [`invite()` lines 137–151](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:137).
- Status updates with `{status: 'pending'}` but ignores whether the compare-and-set matched at [`status()` lines 198–202](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:198).
- Revoke reads first, disables the account, then unconditionally writes `revoked` at [`revoke()` lines 213–230](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:213).

Concrete interleavings:

- **Expiry versus resend:** status reads an old, expired record; resend sends a fresh link and writes a new `expiresAt`; status then matches `pending` and overwrites it with `expired`. The database says expired while a fresh link is live.
- **Revoke versus resend:** resend reads pending; revoke disables the account and writes revoked; resend then sends and upserts pending. The database says pending while the account is disabled.
- **Acceptance versus revoke:** status sees `UPDATE_PASSWORD` removed and decides accepted; revoke concurrently disables the user and writes revoked. If revoke wins first, status’s CAS misses but the result is ignored, so it returns and audits `accepted` while the stored state is `revoked`. If status wins first, stale revoke can turn an accepted administrator into revoked.
- **Two resends:** both read the same `resendCount`, both send links, and both write the same incremented value. The count understates issued links.

The unique index prevents two invitation documents, but it does not prevent two live links or contradictory side effects.

### 4. HIGH — Resending with a different role leaves durable privilege drift

Evidence:

- Every invite accepts a new `role` and calls account creation/role assignment at [lines 109–121](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:109).
- Realm-role assignment only adds missing mappings; it never removes the previous invitation role in [`keycloak-admin.service.ts`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:526).
- The invitation row overwrites `role` with the latest input at [line 140](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:140).

For example, resending an `admin` invitation as `viewer` leaves both roles on the Keycloak user while the aggregate says only `viewer`. The recorded state therefore understates actual privilege.

### 5. MEDIUM — Revoke replays an unvalidated Keycloak representation into an update request

Evidence:

- `fetchUser()` returns an unvalidated `Record<string, unknown>` at [`keycloak-admin.service.ts` lines 723–736](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:723).
- `disableUser()` spreads that entire object into the PUT body at [lines 359–368](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:359).

The pinned Keycloak version does not ordinarily include stored credential material in `GET /users/{id}`; credentials have separate administration endpoints. Therefore I did not find a current normal-server path that returns and re-sends a human password.

Nevertheless, the absolute field prohibition is not structurally enforced: if a custom provider, proxy, mock, or future representation supplied `credentials`, `password`, or `temporary`, revoke would echo it back. A whitelist body such as the minimum required `enabled` update would close this boundary.

## A–H

### A. Credential prohibition

Nominal Keycloak 24.0.4 path: confirmed.

- User creation sends email/name fields, `enabled`, `emailVerified`, and `requiredActions: ['UPDATE_PASSWORD']`; no `credentials`, `password`, or `temporary`: [`createUser()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:422).
- Action email sends only the required-action array and explicit lifespan: [`sendActionsEmail()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:489).
- No new path calls `/reset-password`.
- Role-assignment requests carry role representations, not credentials.
- The admin access-token request does contain the configured Keycloak service administrator password at [`getAccessToken()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:739); that is an existing machine/platform credential, not a human credential.
- Keycloak 4xx/5xx response bodies are not returned. Failure reasons contain fixed operation names and status codes.
- No token or link enters an RPC DTO, invitation document, or exception message.

The invited address does cross the internal request/reply boundary and is persisted in `iam_invitation` by design: [`InvitationView`](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:69), [`IamInvitation`](/E:/vw/review-l2-inv/services/iam/src/models/iam-invitation.model.ts:13). It is PII, not password/token material.

Exception: the full-object revoke replay described in Finding 5 means the prohibition is not exhaustive at the TypeScript boundary.

Could not determine read-only: actual custom user-storage representation fields, infrastructure-level request logging, or live Keycloak/SMTP behavior.

### B. Revoke behavior

The feared sequence “disabled user redeems link and sets a password” is not supported by Keycloak’s request path. Keycloak checks that the user is enabled before dispatching the action-token handler; a disabled user is rejected. [Keycloak 24.0.4 login-actions source](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/LoginActionsService.java), [validity check implementation](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/services/resources/LoginActionsServiceChecks.java).

But revoke does not destroy the token. Corrected sentence:

> Revoke prevents redemption only while the account remains disabled. Re-enabling the account before token expiry makes the still-unconsumed link redeemable again.

Could not determine read-only: whether a user who completed token validation immediately before revoke can finish an already-established required-action browser session after the disable operation. That requires a live version-matched test.

### C. Resend ceiling

Confirmed, and worse than declared:

- Stock Keycloak provides no API to enumerate or revoke existing execute-action tokens.
- Every send mints a new token.
- A token being one-time does not invalidate its independently issued siblings.
- `resendCount` has no maximum.
- There is no invitation-command rate limit in the inspected controller/service.

Therefore a caller with internal-route access can mint an unbounded number of simultaneously valid links within the 72-hour window. A stale pending record can also turn the resend facility into an unbounded password-reset facility for an active administrator.

Could not determine read-only: any out-of-repository edge or service-mesh throttling.

### D. Standing tests

Static ruling:

- The provisioner test still sweeps only requests produced while driving `KeycloakProvisionerService`; it was not narrowed.
- The role-bootstrap test still scans only `tenant-role-bootstrap.service.ts`; it was not narrowed.
- The relevant source/spec files are unchanged from the base.
- The provisioner currently references `KeycloakAdminService` for `openAdminSession`, but I found no direct or transitive path from its exercised ensure operations to `createUser`.
- `TenantRoleBootstrapService` has no current direct or transitive call to the new capability.

Thus both gates still mean what they previously meant, and there is no currently reachable path they miss. They could become blind to a future transitive helper call, especially the source-text role-bootstrap gate.

I cannot confirm that either is GREEN because Jest was explicitly prohibited and was not run.

### E. Mechanism 2

Confirmed as impossible through stock Keycloak Admin REST in the form stated by Pack 04.

The documented endpoints either:

- send the action email themselves;
- send verification/reset mail themselves; or
- set a password directly.

There is no mint-only endpoint that returns a raw execute-action token to the caller. [Official Keycloak Admin REST API](https://www.keycloak.org/docs-api/latest/rest-api/index.html), [Keycloak `UserResource`](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java).

Mechanism 2 therefore requires an extension/provider or a distinct product invitation-token design. Keycloak email themes could still provide branded and localized content while retaining mechanism 1; that is separate from product-side token wrapping.

Could not determine read-only: whether an organization-specific Keycloak extension exists outside this repository. None is present in the reviewed lane.

### F. Degraded reads, compiler guard, and state machine

Degraded-read claim: confirmed. A failed Keycloak read returns `degradedMutation()` and does not write `expired`: [`status()` lines 173–189](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:173).

Compiler claim: narrowly confirmed.

- The `createUser` failure arm uses `success: false as const`: [`degradedMutation()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:892).
- The invite caller guards `!account.success` before accessing success-only `userId` and `enabled`.
- No `any`, assertion, non-null assertion, or widened declared return type bypasses that narrowing in this path.
- Removing that account guard would make the later property accesses fail type-checking.

This guarantee does not apply to the action-email guard: the later code does not consume a success-only field from `sent`, so deleting `if (!sent.success) return sent` would still type-check and could persist a false pending state.

Transitions:

- absent → pending
- expired → pending
- pending → pending on resend
- pending → accepted
- pending → expired
- pending/expired → revoked
- accepted and revoked reject resend
- accepted rejects revoke
- revoked revoke is idempotent

The concurrency counterexamples are in Finding 3. The state machine is not concurrency-safe.

I could not verify the six claimed broken/restored mutation runs or compile the deletions. No mutation artifact was available, and running those operations would violate the read-only instruction.

### G. Retry and duplicate mail

Confirmed. PUT is retried, and the execute-actions request is a PUT.

The consequence is not merely duplicate notification noise: every successful execution creates a separate credential-equivalent link. A lost response can create two links, while repeated ambiguity can create delivered links that have no database record at all.

Could not determine read-only: actual relay deduplication, delivery timing, or the frequency of post-send network ambiguity.

### H. Scope, generation, and counts

The three generated artifacts outside the owned implementation paths have regeneration-shaped diffs:

- [`internal-command-catalog.ts`](/E:/vw/review-l2-inv/libs/contracts/src/generated/internal-command-catalog.ts:1): four sorted commands and matching handler registrations.
- [`architecture-inventory.json`](/E:/vw/review-l2-inv/artifacts/architecture/latest/architecture-inventory.json:1): the same four message patterns and generated timestamp change.
- [`architecture-inventory.md`](/E:/vw/review-l2-inv/artifacts/architecture/latest/architecture-inventory.md:1): corresponding 295→299 and IAM 31→35 summaries.

The generators derive and sort these entries, and `contracts:catalog` invokes the relevant generation path. I found no static sign of a hand edit.

I could not rerun the generator to prove byte reproduction because it writes files.

Static count ruling:

- IAM test-suite files: 22 → 23.
- Gateway test-suite files: 116 → 116.
- The diff adds 21 IAM test declarations and 2 gateway declarations.
- Therefore 211 + 21 = 232 and 921 + 2 = 923 is arithmetically consistent.
- The old 921 figure remains unmeasured as declared.
- Table-driven expansion means raw `it`/`test` source counts do not independently establish Jest totals.

I cannot verify that 232 IAM tests or 923 gateway tests pass because Jest was not run.

## Eight declared-item rulings

| # | Ruling | Reason / corrected statement |
|---|---|---|
| 1 | **Blocking** | Four commands and four routes with zero callers do not deliver the Pack 04 outcome. The capability is unreachable from the tenant saga. |
| 2 | **Blocking** | Without a first-admin address in the provisioning input, the saga cannot invoke the invitation even after wiring exists. |
| 3 | **Blocking** | Pack 04 WI-4 expressly requires branded `en` and `ar` email. Mechanism 1 does not preclude meeting this through Keycloak email themes, but this lane does not implement it. |
| 4 | **Blocking** | Corrected: `realm_access.roles` is parsed as roles, but it is not translated into product permissions. Without a principal binding or explicitly enabled bypass, the fresh admin may authenticate yet receive `insufficient permission` on protected workspace routes. See [`oidc.guard.ts`](/E:/vw/review-l2-inv/services/api-gateway/src/auth/oidc.guard.ts:588) and [`permissions.guard.ts`](/E:/vw/review-l2-inv/services/api-gateway/src/auth/permissions.guard.ts:102). |
| 5 | **Blocking** | Pack 04’s outcome says the user lands in their workspace on web and phone. The present redirect stops at Keycloak’s account surface; the required outcome remains unproved and unimplemented. |
| 6 | **Acceptable documented ceiling** | `expiresAt` is derived from the same capped lifespan explicitly supplied to Keycloak. There is no stock API for reading an individual action token’s expiry back. State races still need fixing separately. |
| 7 | **Blocking** | Corrected: a durable transition can permanently lack its required audit event, and racing status updates can audit a transition that did not win the database write. Pack 04 requires every transition to be audited. |
| 8 | **Blocking** | Corrected: the mocks prove orchestration only. There is no evidence that a real realm sends mail, refuses expired/revoked links, permits password setup, or allows subsequent web/phone sign-in. Pack 04 explicitly requires that end-to-end proof. |

The binding password rule is respected by the intended create-and-email mechanism, but the lane cannot be approved while live credential-equivalent links are unbounded, retry outcomes can escape the aggregate, and the aggregate admits the demonstrated races.
tokens used
634,304
## Verdict: `block`

The ordinary invite path does not generate, store, or send a human password. However, the lane has four HIGH-severity failures around credential-equivalent action links and invitation consistency. Most seriously, it can mint unlimited valid password-setting links, resend after acceptance, and lose all aggregate evidence of a delivered link after an ambiguous retry.

The worktree remains clean. I made no changes and did not run Jest.

## Findings

### 1. HIGH — Resend can mint unlimited password-reset links, including for an already-active administrator

Evidence:

- [`invite()`](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:105) consults only the stored invitation status.
- Only stored `accepted` or `revoked` prevents sending at [lines 115–116](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:115).
- A pending record is resent without first checking whether Keycloak has already cleared `UPDATE_PASSWORD`.
- Every resend calls `execute-actions-email` at [lines 129–135](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:129).
- `resendCount` is incremented but never bounded at [line 144](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:144).
- The internal routes have `InternalServiceGuard`, but no invitation-specific throttle or resend ceiling in [`iam-bootstrap.controller.ts`](/E:/vw/review-l2-inv/services/api-gateway/src/api/internal/iam-bootstrap.controller.ts:93).

Customer sequence:

1. The recipient redeems the first link and sets a password.
2. The database still says `pending` because nobody called `invitation.get`.
3. A retry or operator resend calls `invite`.
4. `createUser` adopts the existing account and another `UPDATE_PASSWORD` email is issued.

That second message is functionally a password-reset link for an already-working administrator, not merely an invitation reminder.

Each `UPDATE_PASSWORD` token is individually one-time because Keycloak’s `UpdatePassword` required action declares `isOneTimeAction() == true`, but issuing a new action token does not invalidate older independently issued tokens. [Keycloak `UpdatePassword` source](https://github.com/keycloak/keycloak/blob/24.0.3/services/src/main/java/org/keycloak/authentication/requiredactions/UpdatePassword.java), [Keycloak action-token handler](https://github.com/keycloak/keycloak/blob/508e6f5e500adb49aee26d61eadb763f7bf9539f/services/src/main/java/org/keycloak/authentication/actiontoken/execactions/ExecuteActionsActionTokenHandler.java).

### 2. HIGH — PUT retry can deliver multiple links, or deliver a link with no invitation record

Evidence:

- Action email is a PUT at [`sendActionsEmail()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:489).
- PUT is retryable in the generic request implementation at [`request()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:760).
- Keycloak constructs and mails a fresh action token on every invocation; the API returns no token or revocation handle. [Keycloak 24.0.4 `UserResource`](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java).
- The invitation row is written only after `sendActionsEmail` reports success, at [lines 135–151](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:135).

Counterexample:

1. Keycloak sends email A.
2. The response is lost.
3. The client retries and sends email B.
4. If the retry succeeds, the recipient has two independent links but the aggregate records one send.
5. If the retry also appears to fail, `invite()` returns failure and writes no row, despite email A already containing a valid link.

In the last case, `status` and `revoke` return `invitation_not_found`; the live link is outside the state machine entirely. This is materially worse than “the retry may mail twice.”

Corrected ceiling:

> An ambiguous `execute-actions-email` response can create multiple independently valid links, and can leave one or more delivered links with no invitation aggregate, making status and revoke unable to account for them.

### 3. HIGH — The aggregate is not linearizable; ordinary races produce false status and audit records

Evidence:

- Resend performs an unconditional upsert after external side effects at [`invite()` lines 137–151](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:137).
- Status updates with `{status: 'pending'}` but ignores whether the compare-and-set matched at [`status()` lines 198–202](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:198).
- Revoke reads first, disables the account, then unconditionally writes `revoked` at [`revoke()` lines 213–230](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:213).

Concrete interleavings:

- **Expiry versus resend:** status reads an old, expired record; resend sends a fresh link and writes a new `expiresAt`; status then matches `pending` and overwrites it with `expired`. The database says expired while a fresh link is live.
- **Revoke versus resend:** resend reads pending; revoke disables the account and writes revoked; resend then sends and upserts pending. The database says pending while the account is disabled.
- **Acceptance versus revoke:** status sees `UPDATE_PASSWORD` removed and decides accepted; revoke concurrently disables the user and writes revoked. If revoke wins first, status’s CAS misses but the result is ignored, so it returns and audits `accepted` while the stored state is `revoked`. If status wins first, stale revoke can turn an accepted administrator into revoked.
- **Two resends:** both read the same `resendCount`, both send links, and both write the same incremented value. The count understates issued links.

The unique index prevents two invitation documents, but it does not prevent two live links or contradictory side effects.

### 4. HIGH — Resending with a different role leaves durable privilege drift

Evidence:

- Every invite accepts a new `role` and calls account creation/role assignment at [lines 109–121](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:109).
- Realm-role assignment only adds missing mappings; it never removes the previous invitation role in [`keycloak-admin.service.ts`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:526).
- The invitation row overwrites `role` with the latest input at [line 140](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:140).

For example, resending an `admin` invitation as `viewer` leaves both roles on the Keycloak user while the aggregate says only `viewer`. The recorded state therefore understates actual privilege.

### 5. MEDIUM — Revoke replays an unvalidated Keycloak representation into an update request

Evidence:

- `fetchUser()` returns an unvalidated `Record<string, unknown>` at [`keycloak-admin.service.ts` lines 723–736](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:723).
- `disableUser()` spreads that entire object into the PUT body at [lines 359–368](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:359).

The pinned Keycloak version does not ordinarily include stored credential material in `GET /users/{id}`; credentials have separate administration endpoints. Therefore I did not find a current normal-server path that returns and re-sends a human password.

Nevertheless, the absolute field prohibition is not structurally enforced: if a custom provider, proxy, mock, or future representation supplied `credentials`, `password`, or `temporary`, revoke would echo it back. A whitelist body such as the minimum required `enabled` update would close this boundary.

## A–H

### A. Credential prohibition

Nominal Keycloak 24.0.4 path: confirmed.

- User creation sends email/name fields, `enabled`, `emailVerified`, and `requiredActions: ['UPDATE_PASSWORD']`; no `credentials`, `password`, or `temporary`: [`createUser()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:422).
- Action email sends only the required-action array and explicit lifespan: [`sendActionsEmail()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:489).
- No new path calls `/reset-password`.
- Role-assignment requests carry role representations, not credentials.
- The admin access-token request does contain the configured Keycloak service administrator password at [`getAccessToken()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:739); that is an existing machine/platform credential, not a human credential.
- Keycloak 4xx/5xx response bodies are not returned. Failure reasons contain fixed operation names and status codes.
- No token or link enters an RPC DTO, invitation document, or exception message.

The invited address does cross the internal request/reply boundary and is persisted in `iam_invitation` by design: [`InvitationView`](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:69), [`IamInvitation`](/E:/vw/review-l2-inv/services/iam/src/models/iam-invitation.model.ts:13). It is PII, not password/token material.

Exception: the full-object revoke replay described in Finding 5 means the prohibition is not exhaustive at the TypeScript boundary.

Could not determine read-only: actual custom user-storage representation fields, infrastructure-level request logging, or live Keycloak/SMTP behavior.

### B. Revoke behavior

The feared sequence “disabled user redeems link and sets a password” is not supported by Keycloak’s request path. Keycloak checks that the user is enabled before dispatching the action-token handler; a disabled user is rejected. [Keycloak 24.0.4 login-actions source](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/LoginActionsService.java), [validity check implementation](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/services/resources/LoginActionsServiceChecks.java).

But revoke does not destroy the token. Corrected sentence:

> Revoke prevents redemption only while the account remains disabled. Re-enabling the account before token expiry makes the still-unconsumed link redeemable again.

Could not determine read-only: whether a user who completed token validation immediately before revoke can finish an already-established required-action browser session after the disable operation. That requires a live version-matched test.

### C. Resend ceiling

Confirmed, and worse than declared:

- Stock Keycloak provides no API to enumerate or revoke existing execute-action tokens.
- Every send mints a new token.
- A token being one-time does not invalidate its independently issued siblings.
- `resendCount` has no maximum.
- There is no invitation-command rate limit in the inspected controller/service.

Therefore a caller with internal-route access can mint an unbounded number of simultaneously valid links within the 72-hour window. A stale pending record can also turn the resend facility into an unbounded password-reset facility for an active administrator.

Could not determine read-only: any out-of-repository edge or service-mesh throttling.

### D. Standing tests

Static ruling:

- The provisioner test still sweeps only requests produced while driving `KeycloakProvisionerService`; it was not narrowed.
- The role-bootstrap test still scans only `tenant-role-bootstrap.service.ts`; it was not narrowed.
- The relevant source/spec files are unchanged from the base.
- The provisioner currently references `KeycloakAdminService` for `openAdminSession`, but I found no direct or transitive path from its exercised ensure operations to `createUser`.
- `TenantRoleBootstrapService` has no current direct or transitive call to the new capability.

Thus both gates still mean what they previously meant, and there is no currently reachable path they miss. They could become blind to a future transitive helper call, especially the source-text role-bootstrap gate.

I cannot confirm that either is GREEN because Jest was explicitly prohibited and was not run.

### E. Mechanism 2

Confirmed as impossible through stock Keycloak Admin REST in the form stated by Pack 04.

The documented endpoints either:

- send the action email themselves;
- send verification/reset mail themselves; or
- set a password directly.

There is no mint-only endpoint that returns a raw execute-action token to the caller. [Official Keycloak Admin REST API](https://www.keycloak.org/docs-api/latest/rest-api/index.html), [Keycloak `UserResource`](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java).

Mechanism 2 therefore requires an extension/provider or a distinct product invitation-token design. Keycloak email themes could still provide branded and localized content while retaining mechanism 1; that is separate from product-side token wrapping.

Could not determine read-only: whether an organization-specific Keycloak extension exists outside this repository. None is present in the reviewed lane.

### F. Degraded reads, compiler guard, and state machine

Degraded-read claim: confirmed. A failed Keycloak read returns `degradedMutation()` and does not write `expired`: [`status()` lines 173–189](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:173).

Compiler claim: narrowly confirmed.

- The `createUser` failure arm uses `success: false as const`: [`degradedMutation()`](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:892).
- The invite caller guards `!account.success` before accessing success-only `userId` and `enabled`.
- No `any`, assertion, non-null assertion, or widened declared return type bypasses that narrowing in this path.
- Removing that account guard would make the later property accesses fail type-checking.

This guarantee does not apply to the action-email guard: the later code does not consume a success-only field from `sent`, so deleting `if (!sent.success) return sent` would still type-check and could persist a false pending state.

Transitions:

- absent → pending
- expired → pending
- pending → pending on resend
- pending → accepted
- pending → expired
- pending/expired → revoked
- accepted and revoked reject resend
- accepted rejects revoke
- revoked revoke is idempotent

The concurrency counterexamples are in Finding 3. The state machine is not concurrency-safe.

I could not verify the six claimed broken/restored mutation runs or compile the deletions. No mutation artifact was available, and running those operations would violate the read-only instruction.

### G. Retry and duplicate mail

Confirmed. PUT is retried, and the execute-actions request is a PUT.

The consequence is not merely duplicate notification noise: every successful execution creates a separate credential-equivalent link. A lost response can create two links, while repeated ambiguity can create delivered links that have no database record at all.

Could not determine read-only: actual relay deduplication, delivery timing, or the frequency of post-send network ambiguity.

### H. Scope, generation, and counts

The three generated artifacts outside the owned implementation paths have regeneration-shaped diffs:

- [`internal-command-catalog.ts`](/E:/vw/review-l2-inv/libs/contracts/src/generated/internal-command-catalog.ts:1): four sorted commands and matching handler registrations.
- [`architecture-inventory.json`](/E:/vw/review-l2-inv/artifacts/architecture/latest/architecture-inventory.json:1): the same four message patterns and generated timestamp change.
- [`architecture-inventory.md`](/E:/vw/review-l2-inv/artifacts/architecture/latest/architecture-inventory.md:1): corresponding 295→299 and IAM 31→35 summaries.

The generators derive and sort these entries, and `contracts:catalog` invokes the relevant generation path. I found no static sign of a hand edit.

I could not rerun the generator to prove byte reproduction because it writes files.

Static count ruling:

- IAM test-suite files: 22 → 23.
- Gateway test-suite files: 116 → 116.
- The diff adds 21 IAM test declarations and 2 gateway declarations.
- Therefore 211 + 21 = 232 and 921 + 2 = 923 is arithmetically consistent.
- The old 921 figure remains unmeasured as declared.
- Table-driven expansion means raw `it`/`test` source counts do not independently establish Jest totals.

I cannot verify that 232 IAM tests or 923 gateway tests pass because Jest was not run.

## Eight declared-item rulings

| # | Ruling | Reason / corrected statement |
|---|---|---|
| 1 | **Blocking** | Four commands and four routes with zero callers do not deliver the Pack 04 outcome. The capability is unreachable from the tenant saga. |
| 2 | **Blocking** | Without a first-admin address in the provisioning input, the saga cannot invoke the invitation even after wiring exists. |
| 3 | **Blocking** | Pack 04 WI-4 expressly requires branded `en` and `ar` email. Mechanism 1 does not preclude meeting this through Keycloak email themes, but this lane does not implement it. |
| 4 | **Blocking** | Corrected: `realm_access.roles` is parsed as roles, but it is not translated into product permissions. Without a principal binding or explicitly enabled bypass, the fresh admin may authenticate yet receive `insufficient permission` on protected workspace routes. See [`oidc.guard.ts`](/E:/vw/review-l2-inv/services/api-gateway/src/auth/oidc.guard.ts:588) and [`permissions.guard.ts`](/E:/vw/review-l2-inv/services/api-gateway/src/auth/permissions.guard.ts:102). |
| 5 | **Blocking** | Pack 04’s outcome says the user lands in their workspace on web and phone. The present redirect stops at Keycloak’s account surface; the required outcome remains unproved and unimplemented. |
| 6 | **Acceptable documented ceiling** | `expiresAt` is derived from the same capped lifespan explicitly supplied to Keycloak. There is no stock API for reading an individual action token’s expiry back. State races still need fixing separately. |
| 7 | **Blocking** | Corrected: a durable transition can permanently lack its required audit event, and racing status updates can audit a transition that did not win the database write. Pack 04 requires every transition to be audited. |
| 8 | **Blocking** | Corrected: the mocks prove orchestration only. There is no evidence that a real realm sends mail, refuses expired/revoked links, permits password setup, or allows subsequent web/phone sign-in. Pack 04 explicitly requires that end-to-end proof. |

The binding password rule is respected by the intended create-and-email mechanism, but the lane cannot be approved while live credential-equivalent links are unbounded, retry outcomes can escape the aggregate, and the aggregate admits the demonstrated races.
