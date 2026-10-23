import { readFileSync } from 'node:fs';
import {
  ForbiddenException,
  Logger,
  Injectable,
  NotFoundException,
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
import {
  tenantState,
  tenantSuspendedException,
  type TenantStateVerdict,
} from '../../auth/tenant-state';
import type { RequestUser } from '../../auth/types';
import { JwtAssertionVerifierService } from '../../security/jwt-assertion-verifier.service';
import { IamService, type TenantDiscoveryCandidate } from '../iam/iam.service';
import { mergeMobileDiscoveryCandidates } from '../internal/iam-bootstrap.controller';
import { catalogPublishesRealm } from './mobile-api-foundation';
import { configuredTenantLabels } from './tenant-labels';

type KeycloakTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  id_token?: string;
  session_state?: string;
};

type TenantDiscoveryOwnerResult = {
  status?: unknown;
  degraded?: unknown;
  incomplete?: unknown;
  tenant?: unknown;
  tenants?: unknown;
};
// `role` only. The Product Owner also approved a site count, but no owner
// reachable from this pre-authenticated path holds one: IAM knows Keycloak,
// not topology, and calling topology here would let an unauthenticated caller
// fan out to a second domain service. Raised for a decision rather than faked.
type TenantDiscoveryFacts = { role?: string };

/** The safe-realm charset the mobile wire schemas already pin every `tenantId` to. */
const SAFE_REALM = /^[A-Za-z0-9._-]+$/;

/**
 * The two STOPPED states a mobile caller is ever told about — at EVERY door, which is the whole
 * reason this set is shared rather than local to `config`.
 *
 * `config` SERVES them, so a suspended customer's app can draw its sign-in screen and SAY
 * "suspended" instead of failing to start; the token doors REFUSE them with the honest 403
 * `tenant_suspended` the client branches on. Every other stopped state — the deletion chain,
 * `FROZEN`, `RETENTION_HOLD` — answers the availability guard's own 404 `mobile_api_unavailable` at
 * all of them, indistinguishable from a realm this cell has never heard of.
 *
 * `config` ALONE DID NOT CLOSE THE ORACLE, IT MOVED IT. A 404 at `config` beside a 403
 * `tenant_suspended` at `login` — or at `exchange`, reachable with a junk code — still separates
 * "a realm that exists and is mid-deletion" from "no such realm", for an unauthenticated caller who
 * did nothing but guess a name. Two doors that answer differently ARE the oracle; closing one is
 * not closing it.
 *
 * NAMED AS THE EXCEPTION RATHER THAN AS A SERVED LIST, deliberately. A future serving state serves
 * `config` without an edit here, and a future STOPPED state — which is where a new deletion or hold
 * state would land — is refused without one. Both directions default the safe way round.
 */
const SUSPENSION_LIFECYCLE_STATES = new Set<string>([
  'SUSPENDING',
  'SUSPENDED',
]);

const DISCOVERY_SCAN_BUDGET_MS = 12_000;
const DISCOVERY_BATCH_BUDGET_MS = 5_000;
const DISCOVERY_BATCH_SIZE = 50;
const DISCOVERY_MAX_ACTIVE_SCANS = 4;
const DISCOVERY_CACHE_TTL_MS = 30_000;
const DISCOVERY_CACHE_MAX_TTL_MS = 300_000;
const DISCOVERY_CACHE_MAX_ENTRIES = 500;

@Injectable()
export class MobileAuthService {
  private readonly logger = new Logger(MobileAuthService.name);
  // ponytail: per-pod bounded map, not Redis. This only shields the IAM owner
  // from repeated probes of the same address on an unauthenticated path; a miss
  // costs exactly one owner call, so per-pod hit rate is good enough.
  private readonly discoveryCache = new Map<
    string,
    { expiresAt: number; result: TenantDiscoveryOwnerResult }
  >();
  // A cache alone only dedupes probes that arrive after the first one has
  // answered. Concurrent probes for the same address all miss, so they are
  // joined onto the one in-flight owner call instead of fanning out.
  private readonly discoveryInFlight = new Map<
    string,
    Promise<TenantDiscoveryOwnerResult>
  >();

  private activeDiscoveryScans = 0;

  constructor(
    private readonly iamService: IamService,
    private readonly jwtVerifier: JwtAssertionVerifierService,
  ) {}

  /**
   * THE CATALOG-MEMBERSHIP ORACLE, CLOSED — this is the day the note two methods down predicted.
   *
   * `GET /auth/config` is the one UNAUTHENTICATED door of the four and it answers
   * `Cache-Control: public, max-age=60`. Now that `MobileAvailabilityGuard` admits catalog realms,
   * a 200 here for a realm in the deletion chain and a 404 for a name the catalog does not carry
   * would be a probe for which customers exist — and worse, for which of them are mid-deletion.
   *
   * THE RULE: serve for every SERVING state and for the two SUSPENSION states; refuse the rest with
   * the SAME 404 `mobile_api_unavailable` the guard gives an unknown realm, so the two answers are
   * indistinguishable from outside. A suspended customer keeps their configuration on purpose — it
   * is what lets their app draw the sign-in screen and receive the honest `tenant_suspended` from
   * the token doors. THE TOKEN DOORS NOW ANSWER THAT SAME 404 FOR EVERY OTHER STOPPED STATE, because
   * one door refusing while another discloses is still an oracle — it just takes two requests.
   *
   * A realm the catalog does not name, an unreadable catalog and a lifecycle state this build does
   * not know all leave `decision` other than `stop`, so all three fall through to exactly today's
   * behaviour: the env list alone decided, and a control-plane outage changes no answer here.
   * `assertAllowedTenant` still runs FIRST, so an unsafe realm never reaches the catalog at all —
   * and it now hands its verdict back rather than this method taking a second one.
   */
  async config(tenantId: string) {
    // ONE catalog read per request, not two. `assertAllowedTenant` hands back the verdict it had to
    // take for a catalog realm, and an env-list realm short-circuits before reading anything — so
    // the `??` is that path's only read. Two reads was a double increment of
    // `veyviz_api_tenant_state_decisions_total` for exactly the catalog customers this lane admits.
    // The TOKEN doors deliberately keep taking their own: `requestToken` is the single choke point
    // precisely because no caller can hand it an answer.
    const verdict =
      (await this.assertAllowedTenant(tenantId)) ??
      (await tenantState.verdictFor(tenantId));
    if (
      verdict.decision === 'stop' &&
      !SUSPENSION_LIFECYCLE_STATES.has(verdict.lifecycleState ?? '')
    ) {
      throw new NotFoundException('mobile_api_unavailable');
    }
    return {
      tenantId,
      issuer: this.publicIssuer(tenantId),
      clientId: this.clientId(),
      redirectUri: this.redirectUris()[0],
      scopes: ['openid', 'profile', 'email', 'offline_access'],
      pkceMethod: 'S256' as const,
    };
  }

  /**
   * "COULD NOT CHECK" MUST NOT READ AS "NO SUCH WORKSPACE", and until this it did: an unreadable
   * catalog left the env list alone deciding, so a catalog customer on a perfectly healthy cell was
   * measured `{"tenants":[]}` — the one answer a customer administrator cannot argue with and
   * cannot retry past — with nothing anywhere saying a surface had been skipped.
   *
   * The DATA shape is untouched: the warning travels in `meta.warnings`, the channel
   * `MobileMeta.warnings` already ships on the dashboard read, and the controller lifts it out of
   * this return. Every trusted candidate is checked in bounded owner batches; incomplete scans
   * carry a warning rather than presenting a confident empty result.
   */
  async discoverTenants(
    input: MobileV1TenantDiscoveryInput,
  ): Promise<MobileV1TenantDiscoveryResponse & { warnings?: string[] }> {
    const deadlineAt = Date.now() + DISCOVERY_SCAN_BUDGET_MS;
    const email = input.email.trim().toLowerCase();
    const { tenants: candidates, complete } = await this.discoveryBeforeDeadline(
      this.discoveryCandidates(), deadlineAt,
    );
    const cacheKey = JSON.stringify([email, candidates.map(({ realm, displayName }) => [realm, displayName])]);
    const result = this.cachedDiscovery(cacheKey) ?? await this.discoveryBeforeDeadline(
      this.lookupDiscovery(cacheKey, email, candidates, deadlineAt, complete), deadlineAt,
    );
    const matched = this.discoveryResultFacts(result);
    const incomplete = !complete || result.incomplete === true || result.degraded === true || Date.now() >= deadlineAt;
    if (incomplete && !matched.size) {
      throw new ServiceUnavailableException('mobile tenant discovery unavailable');
    }
    return {
      tenants: candidates.filter((candidate) => matched.has(candidate.realm)).map((candidate) => {
        const facts = matched.get(candidate.realm) ?? {};
        return {
          tenantId: candidate.realm,
          displayLabel: candidate.displayName,
          ...(facts.role === undefined ? {} : { role: facts.role }),
        };
      }),
      ...(incomplete ? { warnings: [
        ...(!complete ? ['catalog_unavailable'] : []),
        'discovery_incomplete',
      ] } : {}),
    };
  }

  private async lookupDiscovery(
    cacheKey: string,
    email: string,
    candidates: TenantDiscoveryCandidate[],
    deadlineAt: number,
    catalogComplete: boolean,
  ): Promise<TenantDiscoveryOwnerResult> {
    const joined = this.discoveryInFlight.get(cacheKey);
    if (joined) return joined;
    if (this.activeDiscoveryScans >= DISCOVERY_MAX_ACTIVE_SCANS) {
      throw new ServiceUnavailableException('mobile tenant discovery unavailable');
    }
    this.activeDiscoveryScans += 1;
    const pending = this.scanDiscovery(email, candidates, deadlineAt).then((result) => {
      if (catalogComplete && result.incomplete !== true && Date.now() < deadlineAt) {
        this.cacheDiscovery(cacheKey, result);
      }
      return result;
    }).finally(() => {
      this.activeDiscoveryScans -= 1;
      this.discoveryInFlight.delete(cacheKey);
    });
    this.discoveryInFlight.set(cacheKey, pending);
    return pending;
  }

  private async scanDiscovery(
    email: string,
    candidates: TenantDiscoveryCandidate[],
    deadlineAt: number,
  ): Promise<TenantDiscoveryOwnerResult> {
    const found = new Map<string, TenantDiscoveryFacts>();
    let incomplete = false;
    for (let offset = 0; offset < candidates.length; offset += DISCOVERY_BATCH_SIZE) {
      if (Date.now() >= deadlineAt) { incomplete = true; break; }
      const batch = candidates.slice(offset, offset + DISCOVERY_BATCH_SIZE);
      const batchDeadline = Math.min(deadlineAt, Date.now() + DISCOVERY_BATCH_BUDGET_MS);
      try {
        const result = await this.discoveryBeforeDeadline(
          this.iamService.discoverTenantsByUserEmail(email, batch, batchDeadline), batchDeadline,
        ) as TenantDiscoveryOwnerResult;
        if (!result || typeof result !== 'object' || !['none', 'single', 'multiple'].includes(String(result.status))) {
          throw new Error('invalid discovery reply');
        }
        if (result.degraded !== undefined && typeof result.degraded !== 'boolean') {
          throw new Error('invalid discovery state');
        }
        if (result.status === 'none' && (result.tenant !== undefined || result.tenants !== undefined)) {
          throw new Error('invalid empty discovery reply');
        }
        const rows = result.status === 'single' ? [result.tenant]
          : result.status === 'multiple' && Array.isArray(result.tenants) ? result.tenants
            : result.status === 'none' ? [] : undefined;
        const allowed = new Set(batch.map((candidate) => candidate.realm));
        if (!rows || rows.length > DISCOVERY_BATCH_SIZE || (result.status === 'multiple' && !rows.length)) {
          throw new Error('invalid discovery membership');
        }
        if (rows.some((row) => !row || typeof row !== 'object' ||
          typeof (row as Record<string, unknown>).realm !== 'string' ||
          !allowed.has((row as Record<string, unknown>).realm as string))) incomplete = true;
        for (const [realm, facts] of this.discoveryResultFacts(result)) {
          if (allowed.has(realm) && !found.has(realm)) found.set(realm, facts);
        }
        if (result.degraded === true || Date.now() >= batchDeadline) incomplete = true;
      } catch {
        incomplete = true;
        if (Date.now() >= batchDeadline) break;
      }
    }
    const matches = [...found].map(([realm, facts]) => ({ realm, ...facts }));
    return {
      status: matches.length === 1 ? 'single' : matches.length ? 'multiple' : 'none',
      ...(matches.length === 1 ? { tenant: matches[0] } : matches.length ? { tenants: matches } : {}),
      ...(incomplete || Date.now() >= deadlineAt ? { incomplete: true } : {}),
    };
  }

  private discoveryBeforeDeadline<T>(pending: Promise<T>, deadlineAt: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new ServiceUnavailableException('mobile tenant discovery unavailable')),
        Math.max(0, deadlineAt - Date.now()));
    });
    return Promise.race([pending, expired]).finally(() => clearTimeout(timer));
  }

  private cachedDiscovery(key: string) {
    const hit = this.discoveryCache.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.discoveryCache.delete(key);
      return undefined;
    }
    return hit.result;
  }

  private cacheDiscovery(key: string, result: TenantDiscoveryOwnerResult) {
    // A degraded answer is an outage, not a fact — caching it would hide recovery.
    if (result?.degraded === true || result?.incomplete === true) return;
    const ttlMs = discoveryCacheTtlMs();
    if (ttlMs <= 0) return;
    const now = Date.now();
    for (const [entryKey, entry] of this.discoveryCache) {
      if (entry.expiresAt <= now) this.discoveryCache.delete(entryKey);
    }
    // The path is unauthenticated, so probing must not grow memory without bound.
    while (this.discoveryCache.size >= DISCOVERY_CACHE_MAX_ENTRIES) {
      const oldest = this.discoveryCache.keys().next();
      if (oldest.done) break;
      this.discoveryCache.delete(oldest.value);
    }
    this.discoveryCache.set(key, { expiresAt: now + ttlMs, result });
  }

  // One endpoint serves both approved sign-in shapes: a PKCE authorization code
  // from the retained browser flow, or the tenant/account/password body the
  // product app sends (AUTH-001). The body decides, not the route.
  login(input: MobileV1AuthLoginInput) {
    return 'code' in input
      ? this.exchangeCode(input)
      : this.loginWithCredentials(input);
  }

  async exchangeCode(input: MobileV1AuthCodeInput) {
    await this.assertAllowedTenant(input.tenantId);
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

  async loginWithCredentials(input: MobileV1NativeCredentialInput) {
    if (process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED !== 'true') {
      throw new ServiceUnavailableException(
        'mobile authentication unavailable',
      );
    }
    await this.assertAllowedTenant(input.tenantId);
    await this.assertNativeCredentialTenantEnabled(input.tenantId);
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
    await this.assertAllowedTenant(input.tenantId);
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
      await this.assertNativeCredentialTenantEnabled(input.tenantId);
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

  /**
   * Pack 06 WI-1's second door, and it is placed here rather than beside `assertAllowedTenant` in
   * each caller BECAUSE this is the single choke point.
   *
   * Every path that mints or renews a mobile session — `exchangeCode`, `loginWithCredentials` and
   * `refresh` — passes through this method and nothing else does, so a future fourth path cannot
   * forget the check. It is also the last line before a credential leaves this pod: a suspended
   * customer's password is never presented to Keycloak, and their refresh token is never renewed.
   *
   * `config` is deliberately NOT covered by the SUSPENSION half of this check. It returns the
   * issuer and client id a device needs to draw a sign-in form; it mints nothing and grants
   * nothing, and refusing it would replace a clear "this workspace is suspended" at sign-in with an
   * app that cannot start. It IS covered by the deletion half, and both doors read one set — see
   * `SUSPENSION_LIFECYCLE_STATES`.
   */
  private async requestToken(
    tenantId: string,
    fields: Record<string, string>,
    clientSecret?: string,
  ) {
    const verdict = await tenantState.verdictFor(tenantId);
    if (verdict.decision === 'stop') {
      this.logger.warn(
        JSON.stringify({ event: 'mobile_auth_tenant_stopped', tenantId }),
      );
      // The deletion chain answers here exactly what `config` and the availability guard answer, so
      // no pair of doors can be correlated into "that realm exists and is being erased". The
      // suspension pair keeps the 403 the client branches on to stop retrying.
      throw SUSPENSION_LIFECYCLE_STATES.has(verdict.lifecycleState ?? '')
        ? tenantSuspendedException()
        : new NotFoundException('mobile_api_unavailable');
    }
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
      if (response.status === 429 || response.status >= 500) {
        throw new ServiceUnavailableException(
          'mobile identity service unavailable',
        );
      }
      let error: unknown;
      try {
        error = (await response.json())?.error;
      } catch {
        // A malformed error body must not replace the HTTP failure or expose it.
      }
      if (error === 'invalid_client' || error === 'unauthorized_client') {
        throw new ServiceUnavailableException(
          'mobile identity service unavailable',
        );
      }
      throw new UnauthorizedException('mobile authentication failed');
    }
    let token: KeycloakTokenResponse;
    try {
      token = (await response.json()) as KeycloakTokenResponse;
    } catch {
      throw new ServiceUnavailableException('mobile identity response invalid');
    }
    if (!token?.access_token || !token.refresh_token) {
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
      (expectedSubject !== undefined && claims.sub.trim() !== expectedSubject)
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

  /**
   * "Is this a realm this cell knows at all?" — the deploy-time list, UNIONED with the realms the
   * control plane has published.
   *
   * WHAT WAS BROKEN. `KEYCLOAK_ALLOWED_TENANTS` is rendered once per deploy from a static
   * four-name list, so a customer the operator console provisioned and activated an hour ago was
   * refused `mobile tenant is not enabled` at every mobile auth door — `config`, `exchange`,
   * `login` and `refresh` — with a perfectly good Keycloak realm behind them. Same root cause as
   * the gateway's OIDC issuer selection and signaling's token verifier; three copies of one stale
   * list.
   *
   * PRESENCE IN `lifecycle`, NOT `catalogDiscoveryTenants()`, and the difference is the whole
   * quality of the refusal a suspended customer sees. Discovery is `ACTIVE`-only, so keying on it
   * would answer a suspended customer "mobile tenant is not enabled" — a sentence about the
   * PRODUCT that reads as a misconfiguration and cannot be argued with. Keying on presence admits
   * them here, and `requestToken`'s existing suspension check then answers the honest 403
   * `tenant_suspended`. This method is asking whether the realm exists, not whether it may sign in.
   *
   * THE CATALOG-MEMBERSHIP ORACLE IS LIVE AND IS CLOSED IN `config()` ABOVE. This block used to
   * record it as unreachable-but-coming: keying on presence means `GET /auth/config`, the one
   * unauthenticated door of the four, answers 200 for a STOPPED catalog realm and refuses a name
   * the catalog does not carry — a probe for which customers exist, and for which are mid-deletion.
   * It was unreachable only because `MobileAvailabilityGuard` 404'd every tenant outside the static
   * `MOBILE_API_V1_ALLOWED_TENANTS`, and the named trigger was the day that list was opened to
   * catalog realms. That day is 2026-08-19 and this lane is what opened it.
   *
   * The fix took the narrower of the two shapes the note offered. `config` is NOT keyed on the
   * `ACTIVE`-only roster — that would refuse a suspended customer's sign-in screen and cost them
   * the clear suspension message — it serves every SERVING state plus the two suspension states and
   * refuses the deletion chain with the guard's own 404. The three authenticated token doors keep
   * keying on presence here, unchanged, for the refusal-quality reason above.
   *
   * ADDITIVE BY CONSTRUCTION, AND FAIL-CLOSED. The env list is consulted first and always wins, so
   * the catalog can only ever ADD a realm. `verdictFor` carries `lifecycleState` only when a
   * snapshot exists AND names the realm, so a cold pod, an unreachable tenancy, a malformed
   * document and an unknown realm all leave it `undefined` — every one of which lands on exactly
   * today's refusal. A control-plane outage cannot open this door.
   *
   * RETURNS THE VERDICT IT HAD TO TAKE, or `undefined` when the env list decided and nothing was
   * read. Only `config` uses it, so that a catalog realm costs one catalog decision per request
   * rather than two.
   */
  private async assertAllowedTenant(
    tenantId: string,
  ): Promise<TenantStateVerdict | undefined> {
    if (this.allowedTenants().includes(tenantId)) return undefined;
    // Belt to the wire schemas' braces. Every mobile input already pins `tenantId` to this
    // charset, but `lifecycle` is a raw string map — `readLifecycleMap` validates the VALUES and
    // not the KEYS — so an unsafe realm published upstream must not reach `tokenUrl`/`publicIssuer`
    // and become a path segment on a Keycloak URL this pod builds. Checked BEFORE the catalog is
    // consulted at all, so an unsafe name is never looked up.
    if (SAFE_REALM.test(tenantId)) {
      const verdict = await tenantState.verdictFor(tenantId);
      if (verdict.lifecycleState !== undefined) return verdict;
    }
    throw new ForbiddenException('mobile tenant is not enabled');
  }

  /**
   * WALL 4: may this customer sign in with the in-app credential form? The AUTH-001 per-tenant
   * allowlist, UNIONED with the realms the control plane publishes.
   *
   * THIS IS THE HALF OF AUTH-001 THE OWNER SUPERSEDED on 2026-08-19: "THE phone app MUST switch on
   * automatically for every ACTIVE customer". The allowlist was written when the flow was a
   * two-studio pilot, and it made every new customer's sign-in a manual config edit — the exact
   * per-customer step the decision removes. The list is still read first, so an operator can still
   * pre-name a realm the catalog has not published yet.
   *
   * WHAT IS *NOT* SUPERSEDED, and it is the whole safety of this change: AUTH-001's GLOBAL kill
   * switch `MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED` is byte-untouched and is checked by both
   * callers BEFORE this method. Switch it off and every tenant fails closed — catalog realms
   * included — which is the emergency stop the decision explicitly keeps.
   */
  private async assertNativeCredentialTenantEnabled(tenantId: string) {
    const allowedTenants = String(
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS ?? '',
    )
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (allowedTenants.includes(tenantId)) return;
    if (await catalogPublishesRealm(tenantId)) return;
    throw new ForbiddenException('mobile tenant is not enabled');
  }

  private allowedTenants() {
    const tenants = String(process.env.KEYCLOAK_ALLOWED_TENANTS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (tenants.some((value) => !SAFE_REALM.test(value))) {
      throw new ServiceUnavailableException(
        'mobile tenant configuration invalid',
      );
    }
    return [...new Set(tenants)];
  }

  /**
   * WALL 6: which workspaces may an address be searched for? The two env lists intersected, then
   * UNIONED with the realms the catalog publishes — so a customer provisioned after the last deploy
   * appears in the phone's workspace picker under their real business name.
   *
   * `catalogDiscoveryTenants()` RATHER THAN `catalogRealms()`, matching the sibling web discovery
   * path (`iam-bootstrap.controller.ts`, `discoverTenantByKeycloakUser`) exactly rather than
   * inventing a fourth roster. It carries the display name, so a catalog customer is never shown
   * their realm id as a business name; and it excludes realms that do not exist in Keycloak yet,
   * which is load-bearing — searching a `PROVISIONING` realm makes `services/iam` answer `degraded`
   * for EVERY discovery on the cell for as long as one tenant sits mid-provisioning
   * (`tenant-state.ts`, `CatalogSnapshot.discoveryTenants`). One customer mid-setup would otherwise
   * break the workspace picker for everybody.
   *
   * THE CONSEQUENCE, STATED RATHER THAN GLOSSED: a suspended CATALOG realm is not offered in the
   * picker, while a suspended ENV realm still is — that asymmetry is inherited from the roster and
   * is not introduced here. It costs nothing a customer can hit: wall 1 admits every catalog realm,
   * so a suspended customer who types or remembers their workspace reaches `config` and then the
   * honest 403 `tenant_suspended` at sign-in.
   *
   * The mobile-only merge keeps the complete trusted roster for sequential bounded owner batches.
   * Its `complete` flag is carried out rather than dropped. Dropping it was this
   * method's own defect: `catalogDiscoveryTenants()` answering `undefined` — a control-plane
   * outage, not a fact about any customer — collapsed into a silent env-only answer, so a catalog
   * customer's phone was told nothing was found. It needs no wire change, because
   * `MobileMeta.warnings` already exists and `discoverTenants` sends it there. Incomplete membership scans are disclosed by that same existing warning mechanism.
   */
  private async discoveryCandidates(): Promise<{
    tenants: TenantDiscoveryCandidate[];
    complete: boolean;
  }> {
    const labels = configuredTenantLabels();
    const mobileTenants = new Set(
      String(process.env.MOBILE_API_V1_ALLOWED_TENANTS ?? '')
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean),
    );
    const configured = this.allowedTenants()
      .filter((realm) => mobileTenants.has(realm.toLowerCase()))
      .map((realm) => {
        const displayName = labels.get(realm);
        if (!displayName) {
          // The realm id then reaches the phone as a business name. The fallback
          // stays - a multi-tenant picker needs distinct rows and inventing a
          // literal would make every row read the same - but the silent
          // degradation becomes a pod-log signal. Do not log the realm or email.
          this.logger.warn(
            'tenant discovery has no configured display name; falling back to the realm id (TENANT_DISCOVERY_CONFIG_JSON not delivered to this pod)',
          );
        }
        return { realm, displayName: displayName ?? realm };
      });
    return mergeMobileDiscoveryCandidates(
      configured,
      await tenantState.catalogDiscoveryTenants(),
    );
  }

  private discoveryResultFacts(result: TenantDiscoveryOwnerResult) {
    const matches =
      result.status === 'single'
        ? [result.tenant]
        : result.status === 'multiple' && Array.isArray(result.tenants)
          ? result.tenants
          : [];
    const facts = new Map<string, TenantDiscoveryFacts>();
    for (const match of matches) {
      if (!match || typeof match !== 'object') continue;
      const row = match as Record<string, unknown>;
      if (typeof row.realm !== 'string') continue;
      facts.set(row.realm, { role: boundedRoleName(row.role) });
    }
    return facts;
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
    const values = String(process.env.MOBILE_OIDC_REDIRECT_URIS ?? '')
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

function discoveryCacheTtlMs() {
  const parsed = Number(
    process.env.MOBILE_TENANT_DISCOVERY_CACHE_TTL_MS?.trim(),
  );
  if (!Number.isInteger(parsed) || parsed < 0) return DISCOVERY_CACHE_TTL_MS;
  return Math.min(parsed, DISCOVERY_CACHE_MAX_TTL_MS);
}

// Owner-supplied values are bounded here because the discovery response is
// returned without a schema parse.
function boundedRoleName(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const role = value.trim();
  return role.length && role.length <= 60 && /^[A-Za-z0-9 ._-]+$/.test(role)
    ? role
    : undefined;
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
