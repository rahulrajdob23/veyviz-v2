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
  /**
   * "Does the platform admit this bearer's realm?", asked only when the static `allowedTenants`
   * list does NOT name it.
   *
   * WHY IT EXISTS. `allowedTenants` is `KEYCLOAK_ALLOWED_TENANTS`, which Helm renders once per
   * deploy from a static four-name list. A customer the operator console provisioned an hour ago
   * is not in it, so `resolveKeycloakVerificationTarget` fell back to the primary realm, `jwtVerify`
   * failed on the issuer, and live video answered a flat 401 to a fully signed-in customer.
   *
   * IT ADMITS A REALM, IT DOES NOT VERIFY A TOKEN. A `true` answer only decides WHICH realm's JWKS
   * this service may legitimately consult; the RS256 signature, issuer and audience are still
   * checked here, against that realm's keys on our own Keycloak. A compromised or lying admission
   * source can therefore point this at a different realm of OURS and nothing else — it cannot make
   * an unsigned or foreign-signed token verify.
   *
   * ABSENT, `false` OR THROWING ALL MEAN THE SAME THING: not admitted, fall back to the primary
   * target, i.e. exactly today's refusal. A control-plane outage cannot widen this door, and it
   * cannot narrow one either — the static list is consulted first and always wins.
   */
  admitRealm?: (bearer: string) => Promise<boolean>;
};

/** How long one realm's admission answer is held. Exported so the tests pin the real number. */
export const ADMISSION_TTL_MS = 30_000;

/** How many realms may be held at once. Exported so the bound test cannot drift from the bound. */
export const ADMISSION_CACHE_MAX = 256;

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

  private readonly admissionCache = new Map<string, { ok: boolean; expiresAt: number }>();

  constructor(options: TenantTokenVerifierOptions) {
    this.options = options;
  }

  async verifyBearerJwt(bearer: string): Promise<VerifiedUser> {
    const unverifiedClaims = decodeJwt(bearer) as ClaimsSource;
    const staticTarget = resolveKeycloakVerificationTarget({
      primaryIssuer: this.options.primaryIssuer,
      primaryJwksUrl: this.options.primaryJwksUrl,
      keycloakBaseUrl: this.options.keycloakBaseUrl,
      allowedTenants: this.options.allowedTenants,
      unverifiedClaims,
    });
    const target = await this.admittedTarget(bearer, unverifiedClaims, staticTarget);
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

  /**
   * The catalog half of realm selection, reached ONLY when the static list did not name this realm.
   *
   * THE FOUR CHECKS BEFORE ANYTHING IS ASKED, AND THE ORDER IS THE POINT. The token must name a
   * tenant, that tenant must be a safe realm name, the static list must NOT already name it, and
   * its `iss` must be byte-equal to the issuer this cell's own Keycloak would mint for that realm.
   * Only then is the gateway asked.
   *
   * WHAT THAT BUYS AND WHAT IT DOES NOT. The hot path — a realm this cell was deployed with —
   * makes no extra request at all, ever. The junk path does NOT reach zero: a token an
   * unauthenticated caller minted for free, carrying a well-formed `iss` on THIS cell's own public
   * Keycloak base, passes all four and is asked about. Before the memo below that was one outbound
   * gateway request per inbound request on a public edge with no Cloud Armor in front of it.
   *
   * THE STATIC CHECK IS AGAINST THE LIST, NOT AGAINST THE RESOLVED TARGET. Comparing the resolved
   * target's issuer to `primaryIssuer` looks equivalent and is not: for the PRIMARY realm's own
   * callers the two are equal on the static hit as well, so every ordinary session paid a gateway
   * round trip. Measured by the hot-path test, not reasoned about.
   *
   * THE SAFE-NAME CHECK IS NOT REDUNDANT WITH THE ISSUER COMPARISON. `expectedIssuerForTenant`
   * builds its expectation FROM the candidate name, so `../master` produces an expectation that
   * `../master` matches. Only this check keeps the traversal out of the JWKS URL below.
   */
  private async admittedTarget(
    bearer: string,
    unverifiedClaims: ClaimsSource,
    fallback: VerificationTarget,
  ): Promise<VerificationTarget> {
    const admit = this.options.admitRealm;
    if (!admit) return fallback;
    const candidateIssuer =
      typeof unverifiedClaims.iss === 'string' ? unverifiedClaims.iss.trim() : '';
    const candidateTenant = resolveTenantId(unverifiedClaims);
    if (!candidateTenant || !isSafeRealmName(candidateTenant)) return fallback;
    if (this.options.allowedTenants.includes(candidateTenant)) return fallback;
    if (candidateIssuer !== expectedIssuerForTenant(this.options.primaryIssuer, candidateTenant)) {
      return fallback;
    }
    if (!(await this.admitRealmMemoized(admit, candidateTenant, bearer))) return fallback;
    return {
      issuer: candidateIssuer,
      jwksUrl: jwksUrlForTenant(
        this.options.primaryJwksUrl,
        this.options.keycloakBaseUrl,
        candidateTenant,
      ),
    };
  }

  /**
   * One realm's admission answer, held for `ADMISSION_TTL_MS`, NEGATIVE ANSWERS INCLUDED.
   *
   * WHAT IS HELD, EXACTLY: at most one upstream `/api/iam/me` per realm per 30 seconds. Not zero.
   * `/signaling` is its own public edge backend, so the flood this bounds is a caller posting the
   * same free-to-mint junk token over and over: measured at 25 inbound requests -> 25 upstream
   * calls before this, 25 -> 1 after. CACHING THE NEGATIVE IS THE WHOLE FIX — the flood is made
   * entirely of misses, so holding only the positive answers would leave it exactly as it was.
   *
   * A REALM-NAME SPRAY IS STILL 1:1 AND IS NOT CLAIMED OTHERWISE. Distinct names each cost one
   * call. The bound is what keeps that a call-rate problem only and not also a memory one: past
   * `ADMISSION_CACHE_MAX` the oldest entry is evicted rather than the map growing.
   *
   * WHY HOLDING A `true` IS SAFE. This answers "may this service consult that realm's JWKS", never
   * "may this caller in". The RS256 signature, issuer and audience are re-checked on every single
   * request, and `verifySignalingBearerJwt` re-resolves suspension on every single request — so a
   * customer suspended inside the window is refused there, by the check that owns that refusal.
   *
   * A THROWING ADMISSION SOURCE IS A NON-ADMISSION, never an exception out of token verification:
   * this is the one bearer choke point for live video and it must fail the way it already failed,
   * not in a new shape three callers have never handled. That `false` is held like any other.
   */
  private async admitRealmMemoized(
    admit: (bearer: string) => Promise<boolean>,
    realm: string,
    bearer: string,
  ): Promise<boolean> {
    const now = Date.now();
    const held = this.admissionCache.get(realm);
    if (held && held.expiresAt > now) return held.ok;

    const ok = await admit(bearer).catch(() => false);
    // Delete before set so a refreshed realm moves to the END of the Map's insertion order, which
    // is what makes "the first key" below reliably the oldest one.
    this.admissionCache.delete(realm);
    if (this.admissionCache.size >= ADMISSION_CACHE_MAX) {
      const oldest = this.admissionCache.keys().next().value;
      if (oldest !== undefined) this.admissionCache.delete(oldest);
    }
    this.admissionCache.set(realm, { ok, expiresAt: now + ADMISSION_TTL_MS });
    return ok;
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

/**
 * The charset alone is not enough: `.` and `..` are inside it, and a name made only of dots is a
 * path segment rather than a realm. `..` collapses the JWKS URL out of the `/realms/<name>/` shape
 * entirely once `new URL()` normalises it, which is how this service would end up fetching keys
 * from a path nobody named.
 */
function isSafeRealmName(value: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(value) && !/^\.+$/.test(value);
}
