import { createRemoteJWKSet, decodeJwt, jwtVerify, type JWTPayload } from 'jose';

export type VerifiedUser = {
  sub: string;
  tenantId: string;
  roles: string[];
};

type ClaimsSource = Record<string, unknown>;

type VerificationTarget = {
  issuer: string;
  jwksUrl: string;
};

type ResolveTargetInput = {
  primaryIssuer: string;
  primaryJwksUrl: string;
  keycloakBaseUrl?: string;
  allowedTenants: string[];
  unverifiedClaims: ClaimsSource;
};

type TenantTokenVerifierOptions = {
  primaryIssuer: string;
  primaryJwksUrl: string;
  keycloakBaseUrl?: string;
  audience: string;
  allowedTenants: string[];
};

export function parseAllowedTenants(raw: string | undefined): string[] {
  const entries = String(raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const invalidEntries = entries.filter((entry) => !isSafeRealmName(entry));
  if (invalidEntries.length > 0) {
    throw new Error('KEYCLOAK_ALLOWED_TENANTS contains unsafe realm names');
  }
  return [...new Set(entries)];
}

export function resolveKeycloakVerificationTarget(input: ResolveTargetInput): VerificationTarget {
  const candidateIssuer =
    typeof input.unverifiedClaims.iss === 'string' ? input.unverifiedClaims.iss.trim() : '';
  const candidateTenant = resolveTenantId(input.unverifiedClaims);
  if (candidateIssuer && candidateTenant && input.allowedTenants.includes(candidateTenant)) {
    const expectedIssuer = expectedIssuerForTenant(input.primaryIssuer, candidateTenant);
    if (expectedIssuer && candidateIssuer === expectedIssuer) {
      return {
        issuer: candidateIssuer,
        jwksUrl: jwksUrlForTenant(input.primaryJwksUrl, input.keycloakBaseUrl, candidateTenant),
      };
    }
  }

  return {
    issuer: input.primaryIssuer,
    jwksUrl: input.primaryJwksUrl,
  };
}

export class KeycloakTenantTokenVerifier {
  private readonly options: TenantTokenVerifierOptions;

  private readonly jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

  constructor(options: TenantTokenVerifierOptions) {
    this.options = options;
  }

  async verifyBearerJwt(bearer: string): Promise<VerifiedUser> {
    const unverifiedClaims = decodeJwt(bearer) as ClaimsSource;
    const target = resolveKeycloakVerificationTarget({
      primaryIssuer: this.options.primaryIssuer,
      primaryJwksUrl: this.options.primaryJwksUrl,
      keycloakBaseUrl: this.options.keycloakBaseUrl,
      allowedTenants: this.options.allowedTenants,
      unverifiedClaims,
    });
    const { payload } = await jwtVerify(bearer, this.resolveJwks(target), {
      issuer: target.issuer,
      audience: this.options.audience,
      algorithms: ['RS256'],
    });
    const record = payload as JWTPayload & ClaimsSource;
    return {
      sub: typeof record.sub === 'string' ? record.sub : 'unknown',
      tenantId: resolveTenantId(record),
      roles: resolveRoles(record),
    };
  }

  private resolveJwks(target: VerificationTarget) {
    const cached = this.jwksCache.get(target.jwksUrl);
    if (cached) return cached;
    const jwks = createRemoteJWKSet(new URL(target.jwksUrl));
    this.jwksCache.set(target.jwksUrl, jwks);
    return jwks;
  }
}

export function resolveTenantId(payload: ClaimsSource): string {
  if (typeof payload.tenant_id === 'string' && payload.tenant_id.trim()) {
    return payload.tenant_id.trim();
  }
  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  if (iss.includes('/realms/')) {
    const realm = iss.split('/realms/').at(-1)?.trim();
    if (realm) {
      return realm;
    }
  }
  return '';
}

export function resolveRoles(payload: ClaimsSource): string[] {
  const roles = new Set<string>();
  const realmAccess = payload.realm_access as { roles?: unknown } | undefined;
  if (Array.isArray(realmAccess?.roles)) {
    for (const role of realmAccess.roles) {
      if (typeof role === 'string' && role.trim()) roles.add(role.trim());
    }
  }
  const scope = typeof payload.scope === 'string' ? payload.scope : '';
  if (scope) {
    for (const role of scope
      .split(' ')
      .map((value) => value.trim())
      .filter(Boolean)) {
      roles.add(role);
    }
  }
  return [...roles];
}

function expectedIssuerForTenant(primaryIssuer: string, tenantId: string): string | undefined {
  const publicBase = keycloakRealmBase(primaryIssuer);
  if (!publicBase) return undefined;
  return `${publicBase}/realms/${tenantId}`;
}

function jwksUrlForTenant(
  primaryJwksUrl: string,
  keycloakBaseUrl: string | undefined,
  tenantId: string,
): string {
  const internalBase =
    trimTrailingSlash(keycloakBaseUrl?.trim() ?? '') || keycloakRealmBase(primaryJwksUrl);
  if (!internalBase) return primaryJwksUrl;
  return `${internalBase}/realms/${tenantId}/protocol/openid-connect/certs`;
}

function keycloakRealmBase(value: string): string | undefined {
  const marker = '/realms/';
  const markerIndex = value.indexOf(marker);
  if (markerIndex < 0) return undefined;
  return trimTrailingSlash(value.slice(0, markerIndex));
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function isSafeRealmName(value: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(value);
}
