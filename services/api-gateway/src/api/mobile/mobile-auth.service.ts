import { readFileSync } from 'node:fs';
import {
  ForbiddenException,
  Logger,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  MobileV1AuthCodeInput,
  MobileV1AuthLoginInput,
  MobileV1AuthRefreshInput,
  MobileV1NativeCredentialInput,
  MobileV1LogoutInput,
  MobileV1TenantDiscoveryInput,
  MobileV1TenantDiscoveryResponse,
} from '@veyviz/contracts';
import type { RequestUser } from '../../auth/types';
import { JwtAssertionVerifierService } from '../../security/jwt-assertion-verifier.service';
import { IamService } from '../iam/iam.service';

type KeycloakTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  id_token?: string;
  session_state?: string;
};

type TenantDiscoveryCandidate = { realm: string; displayName: string };
type TenantDiscoveryOwnerResult = {
  status?: unknown;
  tenant?: unknown;
  tenants?: unknown;
};

@Injectable()
export class MobileAuthService {
  private readonly logger = new Logger(MobileAuthService.name);

  constructor(
    private readonly iamService: IamService,
    private readonly jwtVerifier: JwtAssertionVerifierService,
  ) {}

  config(tenantId: string) {
    this.assertAllowedTenant(tenantId);
    return {
      tenantId,
      issuer: this.publicIssuer(tenantId),
      clientId: this.clientId(),
      redirectUri: this.redirectUris()[0],
      scopes: ['openid', 'profile', 'email', 'offline_access'],
      pkceMethod: 'S256' as const,
    };
  }

  async discoverTenants(
    input: MobileV1TenantDiscoveryInput,
  ): Promise<MobileV1TenantDiscoveryResponse> {
    const candidates = this.discoveryCandidates();
    if (!candidates.length) {
      return { tenants: [] };
    }

    let result: TenantDiscoveryOwnerResult;
    try {
      result = (await this.iamService.discoverTenantsByUserEmail(
        input.email,
        candidates,
      )) as TenantDiscoveryOwnerResult;
    } catch {
      throw new ServiceUnavailableException(
        'mobile tenant discovery unavailable',
      );
    }

    const matchedRealms = this.discoveryResultRealms(result);
    return {
      tenants: candidates
        .filter((candidate) => matchedRealms.has(candidate.realm))
        .map((candidate) => ({
          tenantId: candidate.realm,
          displayLabel: candidate.displayName,
        })),
    };
  }

  login(input: MobileV1AuthLoginInput) {
    return 'code' in input
      ? this.exchangeAuthorizationCode(input)
      : this.loginWithNativeCredential(input);
  }

  exchangeAuthorizationCode(input: MobileV1AuthCodeInput) {
    return this.exchangeCode(input);
  }

  async exchangeCode(input: MobileV1AuthCodeInput) {
    this.assertAllowedTenant(input.tenantId);
    this.assertRedirectUri(input.redirectUri);
    const token = await this.requestToken(input.tenantId, {
      grant_type: 'authorization_code',
      client_id: this.clientId(),
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: input.redirectUri,
    });
    const idTokenSubject = await this.verifyAuthorizationIdToken(
      token,
      input.tenantId,
      this.clientId(),
      input.nonce,
    );
    return this.sessionFromToken(
      token,
      input.tenantId,
      input.device.deviceId,
      this.clientId(),
      'pkce',
      idTokenSubject,
    );
  }

  loginWithNativeCredential(input: MobileV1NativeCredentialInput) {
    return this.loginWithCredentials(input);
  }

  async loginWithCredentials(input: MobileV1NativeCredentialInput) {
    if (process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED !== 'true') {
      throw new ServiceUnavailableException(
        'mobile authentication unavailable',
      );
    }
    this.assertAllowedTenant(input.tenantId);
    this.assertNativeCredentialTenantEnabled(input.tenantId);
    const nativeClientId = this.nativeClientId();
    try {
      const token = await this.requestToken(
        input.tenantId,
        {
          grant_type: 'password',
          client_id: nativeClientId,
          username: input.email ?? input.operatorId!,
          password: input.password,
          scope: 'openid profile email offline_access',
        },
        this.nativeClientSecret(),
      );
      const session = await this.sessionFromToken(
        token,
        input.tenantId,
        input.device.deviceId,
        nativeClientId,
        'native-credential',
      );
      this.logger.log(
        JSON.stringify({
          event: 'mobile_native_auth_success',
          tenantId: input.tenantId,
        }),
      );
      return session;
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'mobile_native_auth_failed',
          tenantId: input.tenantId,
        }),
      );
      throw error;
    }
  }

  async refresh(input: MobileV1AuthRefreshInput) {
    this.assertAllowedTenant(input.tenantId);
    const authMode = input.authMode ?? 'pkce';
    const clientId =
      authMode === 'native-credential'
        ? this.nativeClientId()
        : this.clientId();
    if (
      authMode === 'native-credential' &&
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED !== 'true'
    ) {
      throw new UnauthorizedException('mobile authentication failed');
    }
    if (authMode === 'native-credential') {
      this.assertNativeCredentialTenantEnabled(input.tenantId);
    }
    const token = await this.requestToken(
      input.tenantId,
      {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: input.refreshToken,
      },
      authMode === 'native-credential' ? this.nativeClientSecret() : undefined,
    );
    const session = await this.sessionFromToken(
      token,
      input.tenantId,
      input.deviceId,
      clientId,
      authMode,
    );
    if (session.sessionId !== input.sessionId) {
      throw new UnauthorizedException('mobile refresh session mismatch');
    }
    return session;
  }

  async logout(input: MobileV1LogoutInput, user?: RequestUser) {
    if (!user?.sub || !user.tenantId) {
      throw new UnauthorizedException('authenticated mobile session required');
    }
    const sessionId = user.sid;
    if ((input.mode === 'session' || input.mode === 'others') && !sessionId) {
      throw new UnauthorizedException('current mobile session id is required');
    }
    const result = await this.iamService.logoutOwnSessions(
      user.tenantId,
      user.sub,
      input.mode,
      sessionId,
    );
    if (!logoutResultSucceeded(result)) {
      throw new ServiceUnavailableException(
        'mobile session termination incomplete',
      );
    }
    return {
      success: true,
      deletedSessionCount: nonNegativeCount(result.deletedSessionCount),
      revokedSessionCount: nonNegativeCount(result.revokedSessionCount),
    };
  }

  private async requestToken(
    tenantId: string,
    fields: Record<string, string>,
    clientSecret?: string,
  ) {
    const body = new URLSearchParams(fields);
    let response: Response;
    if (clientSecret) body.set('client_secret', clientSecret);
    try {
      response = await fetch(this.tokenUrl(tenantId), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new ServiceUnavailableException(
        'mobile identity service unavailable',
      );
    }
    if (!response.ok) {
      throw new UnauthorizedException('mobile authentication failed');
    }
    const token = (await response.json()) as KeycloakTokenResponse;
    if (!token.access_token || !token.refresh_token) {
      throw new ServiceUnavailableException(
        'mobile identity response incomplete',
      );
    }
    return token;
  }

  private async verifyAuthorizationIdToken(
    token: KeycloakTokenResponse,
    expectedTenantId: string,
    expectedClientId: string,
    expectedNonce: string,
  ) {
    if (!token.id_token) {
      throw new UnauthorizedException('mobile authentication failed');
    }
    const issuer = this.publicIssuer(expectedTenantId);
    const verification = await this.jwtVerifier.verifyAssertion({
      token: token.id_token,
      issuer,
      audience: expectedClientId,
      jwksUrl: `${issuer}/protocol/openid-connect/certs`,
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'id',
    });
    if (!verification.ok) {
      throw new UnauthorizedException('mobile authentication failed');
    }
    const claims = verification.payload;
    const subject = typeof claims.sub === 'string' ? claims.sub.trim() : '';
    if (
      !subject ||
      claims.iss !== issuer ||
      claims.nonce !== expectedNonce ||
      (typeof claims.azp === 'string' && claims.azp !== expectedClientId)
    ) {
      throw new UnauthorizedException('mobile authentication failed');
    }
    return subject;
  }

  private async sessionFromToken(
    token: KeycloakTokenResponse,
    expectedTenantId: string,
    deviceId: string,
    expectedClientId: string,
    authMode: 'pkce' | 'native-credential',
    expectedSubject?: string,
  ) {
    const verification = await this.jwtVerifier.verifyAssertion({
      token: token.access_token!,
      issuer: this.publicIssuer(expectedTenantId),
      audience: process.env.KEYCLOAK_CLIENT_ID_API?.trim() || 'hub-api',
      jwksUrl: `${this.publicIssuer(expectedTenantId)}/protocol/openid-connect/certs`,
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'access',
    });
    if (!verification.ok) {
      throw new ServiceUnavailableException('mobile identity response invalid');
    }
    const claims = verification.payload;
    const issuer = typeof claims.iss === 'string' ? claims.iss : '';
    const tenantId =
      typeof claims.tenant_id === 'string'
        ? claims.tenant_id
        : issuer.split('/realms/').at(-1);
    if (
      tenantId !== expectedTenantId ||
      issuer !== this.publicIssuer(expectedTenantId)
    ) {
      throw new ForbiddenException('mobile identity tenant mismatch');
    }
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const authorizedParty =
      typeof claims.azp === 'string' ? claims.azp : undefined;
    if (
      typeof claims.sub !== 'string' ||
      !claims.sub.trim() ||
      !audience.includes('hub-api') ||
      authorizedParty !== expectedClientId ||
      (expectedSubject !== undefined &&
        claims.sub.trim() !== expectedSubject)
    ) {
      throw new ForbiddenException('mobile identity token scope mismatch');
    }
    const sessionId =
      (typeof claims.sid === 'string' && claims.sid.trim()) ||
      token.session_state?.trim();
    if (!sessionId) {
      throw new ServiceUnavailableException(
        'mobile identity session id missing',
      );
    }
    const now = Date.now();
    const accessSeconds = positiveSeconds(token.expires_in, 900);
    const refreshSeconds = positiveSeconds(token.refresh_expires_in, 0);
    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresAt: new Date(now + accessSeconds * 1000).toISOString(),
      refreshExpiresAt: refreshSeconds
        ? new Date(now + refreshSeconds * 1000).toISOString()
        : undefined,
      sessionId,
      deviceId,
      tenantId,
      principalId: claims.sub.trim(),
      authMode,
    };
  }

  private assertAllowedTenant(tenantId: string) {
    if (!this.allowedTenants().includes(tenantId)) {
      throw new ForbiddenException('mobile tenant is not enabled');
    }
  }

  private assertNativeCredentialTenantEnabled(tenantId: string) {
    const allowedTenants = String(
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS ?? '',
    )
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!allowedTenants.includes(tenantId)) {
      throw new ForbiddenException('mobile tenant is not enabled');
    }
  }

  private allowedTenants() {
    const tenants = String(process.env.KEYCLOAK_ALLOWED_TENANTS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (tenants.some((value) => !/^[A-Za-z0-9._-]+$/.test(value))) {
      throw new ServiceUnavailableException(
        'mobile tenant configuration invalid',
      );
    }
    return [...new Set(tenants)];
  }

  private discoveryCandidates(): TenantDiscoveryCandidate[] {
    const labels = this.configuredTenantLabels();
    const mobileTenants = new Set(
      String(process.env.MOBILE_API_V1_ALLOWED_TENANTS ?? '')
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean),
    );
    return this.allowedTenants()
      .filter((realm) => mobileTenants.has(realm.toLowerCase()))
      .map((realm) => ({
        realm,
        displayName: labels.get(realm) ?? realm,
      }));
  }

  private configuredTenantLabels() {
    const labels = new Map<string, string>();
    const raw = process.env.TENANT_DISCOVERY_CONFIG_JSON?.trim();
    if (!raw) {
      return labels;
    }
    try {
      const value = JSON.parse(raw) as { tenants?: unknown };
      if (!Array.isArray(value?.tenants)) {
        return labels;
      }
      for (const tenant of value.tenants) {
        if (!tenant || typeof tenant !== 'object') {
          continue;
        }
        const entry = tenant as { realm?: unknown; displayName?: unknown };
        const realm = typeof entry.realm === 'string' ? entry.realm.trim() : '';
        const displayName =
          typeof entry.displayName === 'string' ? entry.displayName.trim() : '';
        if (
          /^[A-Za-z0-9._-]+$/.test(realm) &&
          realm.length <= 100 &&
          displayName &&
          displayName.length <= 200
        ) {
          labels.set(realm, displayName);
        }
      }
    } catch {
      return new Map<string, string>();
    }
    return labels;
  }

  private discoveryResultRealms(result: TenantDiscoveryOwnerResult) {
    const matches =
      result.status === 'single'
        ? [result.tenant]
        : result.status === 'multiple' && Array.isArray(result.tenants)
          ? result.tenants
          : [];
    return new Set(
      matches.flatMap((match) => {
        if (!match || typeof match !== 'object') {
          return [];
        }
        const realm = (match as { realm?: unknown }).realm;
        return typeof realm === 'string' ? [realm] : [];
      }),
    );
  }

  private clientId() {
    const value = process.env.MOBILE_OIDC_CLIENT_ID?.trim();
    if (!value || !/^[A-Za-z0-9._-]{1,200}$/.test(value)) {
      throw new ServiceUnavailableException(
        'mobile identity client configuration invalid',
      );
    }
    return value;
  }

  private nativeClientId() {
    const value = process.env.MOBILE_OIDC_NATIVE_CLIENT_ID?.trim();
    if (!value || !/^[A-Za-z0-9._-]{1,200}$/.test(value)) {
      throw new ServiceUnavailableException(
        'mobile identity client configuration invalid',
      );
    }
    return value;
  }

  private nativeClientSecret() {
    const filePath = process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET_FILE?.trim();
    if (!filePath) {
      if (process.env.NODE_ENV === 'test') {
        const testSecret = process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET?.trim();
        if (testSecret) return testSecret;
      }
      throw new ServiceUnavailableException(
        'mobile identity service unavailable',
      );
    }
    try {
      const secret = readFileSync(filePath, 'utf8').trim();
      if (!secret) throw new Error('empty secret');
      return secret;
    } catch {
      throw new ServiceUnavailableException(
        'mobile identity service unavailable',
      );
    }
  }

  private redirectUris() {
    const values = String(
      process.env.MOBILE_OIDC_REDIRECT_URIS ?? '',
    )
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!values.length || values.some((value) => !isSafeAppRedirect(value))) {
      throw new ServiceUnavailableException(
        'mobile redirect configuration invalid',
      );
    }
    return values;
  }

  private assertRedirectUri(redirectUri: string) {
    if (!this.redirectUris().includes(redirectUri)) {
      throw new ForbiddenException('mobile redirect URI is not allowed');
    }
  }

  private publicIssuer(tenantId: string) {
    const configured = process.env.KEYCLOAK_PUBLIC_BASE_URL?.trim();
    const issuer = process.env.KEYCLOAK_ISSUER?.trim();
    const base = configured || issuer?.split('/realms/')[0];
    if (!base || !base.startsWith('https://')) {
      throw new ServiceUnavailableException(
        'mobile identity issuer unavailable',
      );
    }
    return `${base.replace(/\/+$/, '')}/realms/${tenantId}`;
  }

  private tokenUrl(tenantId: string) {
    const base =
      process.env.MOBILE_OIDC_TOKEN_BASE_URL?.trim() ||
      process.env.KEYCLOAK_PUBLIC_BASE_URL?.trim() ||
      process.env.KEYCLOAK_BASE_URL?.trim();
    if (!base) {
      throw new ServiceUnavailableException(
        'mobile identity service unavailable',
      );
    }
    let url: URL;
    try {
      url = new URL(base);
    } catch {
      throw new ServiceUnavailableException(
        'mobile identity service unavailable',
      );
    }
    const developmentHttpAllowed =
      process.env.NODE_ENV === 'development' &&
      process.env.MOBILE_OIDC_ALLOW_INSECURE_HTTP_FOR_DEVELOPMENT === 'true';
    if (
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && developmentHttpAllowed)) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !['', '/', '/keycloak', '/keycloak/'].includes(url.pathname)
    ) {
      throw new ServiceUnavailableException(
        'mobile identity service unavailable',
      );
    }
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}/realms/${tenantId}/protocol/openid-connect/token`;
  }
}

function positiveSeconds(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function isSafeAppRedirect(value: string) {
  try {
    const url = new URL(value);
    return (
      !['http:', 'https:', 'file:', 'javascript:', 'data:'].includes(
        url.protocol,
      ) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function logoutResultSucceeded(result: unknown) {
  if (!result || typeof result !== 'object') return false;
  const value = result as Record<string, unknown>;
  return value.success === true && value.degraded !== true;
}

function nonNegativeCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}
