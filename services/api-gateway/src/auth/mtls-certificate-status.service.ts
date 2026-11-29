import {
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import {
  DEVICE_IDENTITY_COMMANDS,
  SERVICE_CLIENT_IDENTITY_COMMANDS,
} from '@veyviz/contracts';
import { firstValueFrom } from 'rxjs';
import { requireOwnerInternalToken } from '../common/owner-internal-token';
import { createInternalTcpClient } from '../common/internal-tcp-client';

type CertificateRow = {
  fingerprint?: string | null;
  revokedAt?: string | Date | null;
  validTo?: string | Date | null;
};

type DeviceCertificateMessage = {
  tenantId: string;
  id: string;
  internalToken?: string;
};

type ServiceClientCertificateMessage = {
  tenantId: string;
  clientId: string;
  internalToken?: string;
};

type ServiceClientRegistryRow = {
  adminStatus?: string;
  aiDelivery?: { mode?: unknown };
  effectiveRuntimePermissions?: unknown;
  grantedRuntimePermissions?: unknown;
};

type CheckType = 'device' | 'service-client';

type StatusContext = {
  checkType: CheckType;
  tenantId: string;
  subjectId: string;
  fingerprint: string;
};

/**
 * A confirmed-good certificate status. Only positive results are stored --
 * see NEGATIVE RESULTS below.
 *
 * `verifiedAt` is the last moment Device Identity actually confirmed this
 * certificate. Every freshness and grace bound in this file is measured from
 * that instant, never from "when the entry was last read", so a busy caller
 * cannot keep a stale entry alive by using it.
 */
type StatusCacheEntry = {
  permissions: string[];
  verifiedAt: number;
  /** Do not call the authority again before this instant (outage backoff). */
  retryAfter: number;
};

const DEFAULT_TTL_MS = 30_000;
const HARD_MAX_TTL_MS = 300_000;
const DEFAULT_GRACE_MS = 600_000;
const HARD_MAX_GRACE_MS = 900_000;
const DEFAULT_MAX_ENTRIES = 5_000;
const HARD_MAX_ENTRIES = 100_000;

/**
 * Certificate status caching for the mTLS admission path.
 *
 * WHY THIS EXISTS (production incident, 2026-07-28)
 * -------------------------------------------------
 * device-identity-service lost its Postgres connection at 10:12:13 and was
 * back at 10:17:29 -- five minutes. During exactly that window the gateway
 * returned ~500 x 503 "mTLS certificate authority unavailable" across every
 * tenant, because this service asked Device Identity about every single
 * request (twice, for service clients) and had nowhere to fall back to. A
 * five-minute database blip became a total certificate-backed outage.
 *
 * CACHE SEMANTICS
 * ---------------
 * Key: (checkType, tenantId, subjectId, normalized fingerprint). The
 * fingerprint is normalized first, so the hex and base64 spellings of the same
 * certificate share one entry, and a different certificate is always a
 * different key -- a rotated or re-issued certificate can never ride on the
 * predecessor's cached result.
 *
 * POSITIVE RESULTS are cached for MTLS_CERT_STATUS_CACHE_TTL_MS (default 30s,
 * hard maximum 300s). Setting the TTL to 0 disables caching entirely and
 * restores the pre-incident behaviour; it is the escape hatch, not a mode we
 * expect to use.
 *
 * NEGATIVE RESULTS ARE NOT CACHED AT ALL. This is deliberate. A revoked,
 * expired, unknown or mismatched certificate is re-checked on its very next
 * request, so revocation is never masked by a negative cache. Caching
 * negatives would also create the mirror image of the bug being fixed here: a
 * certificate re-issued or un-revoked at second 1 would keep being refused for
 * the rest of its TTL. Rejections are the rare path on a healthy estate, so
 * paying one RPC for each costs nothing worth having. Any cached positive for
 * a key is dropped the moment that key produces a rejection.
 *
 * WHAT COUNTS AS A REJECTION rather than an outage is decided by
 * isConfirmedMissingCertificate and isAuthorityRefusal at the foot of this
 * file, and those two lines are what keep the paragraph below honest. Two
 * different things are rejections, and neither may serve stale:
 *
 *   - Every NotFound-shaped answer: no active certificate, no such device, no
 *     such service client. Deleting a device or a service client keeps that
 *     subject out of the serve-stale path entirely.
 *   - Every other 4xx the authority answers with. A 4xx is a DECISION -- the
 *     call reached Device Identity and came back with a stated reason -- so it
 *     is not an outage however inconvenient it is. A 401 'invalid internal
 *     service token' from a half-applied token rotation is the case that
 *     actually happens, and it is an authentication failure, so it fails
 *     closed. Serving cached trust on an authorization failure would turn this
 *     cache from something that costs availability into an authentication
 *     bypass.
 *
 * Either way the subject's exposure stays bounded by the TTL instead of
 * widening to the grace window. Only a call that produced no answer at all
 * (transport failure, timeout, connection refused) or a 5xx is an outage.
 *
 * It is NOT refused instantly, and an earlier draft of this comment said it
 * was. Read resolveStatus in order. A positive entry younger than the TTL is
 * returned before any RPC is attempted, so a subject deleted at second 1 is
 * still admitted until that entry expires -- the authority is never asked, so
 * its rejection cannot be seen. Worse, if the previous probe failed the
 * `retryAfter` backoff below serves the same entry for one further TTL without
 * contacting anyone. So the honest bound on a deletion is up to two TTLs (60s
 * on defaults), not zero. What the rejection/outage split buys is that the
 * bound stays a small multiple of the TTL rather than becoming the 10-minute
 * grace window.
 *
 * SERVE-STALE ON AUTHORITY OUTAGE, BOUNDED. If the authority call failed with
 * ServiceUnavailable (never a rejection, never an authority refusal, and never
 * a local failure such as a missing internal service token) and we hold a
 * positive result
 * confirmed within MTLS_CERT_STATUS_CACHE_GRACE_MS (default 600s, hard maximum
 * 900s), the request is admitted on cached trust and logged at WARN as
 * `mtls_certificate_status_stale_served`. Past the grace window the entry is
 * dropped, `mtls_certificate_status_grace_expired` is logged at ERROR, and the
 * request fails closed with the same 503 as before. A blip must not be an
 * outage; an authority that is genuinely gone must still stop admitting
 * traffic. The default grace exceeds the 5m16s observed outage on purpose -- a
 * 5-minute grace would have expired 16 seconds before recovery.
 *
 * While inside the grace window, a failed upstream call also sets a backoff of
 * one TTL on that key, so a sustained outage costs one probe per key per TTL
 * instead of one per request. The original incident's stampede plausibly
 * lengthened the database recovery.
 *
 * That backoff is a SECOND serve-stale path and it is the one that is easy to
 * miss, because it fires on the cache lookup rather than in the catch block:
 * once retryAfter is set, every request for that key inside the next TTL is
 * answered from the stale entry with no call to Device Identity at all. The
 * comment on that branch says "an authority we know is down", which is a claim
 * about the past -- the authority may have recovered, and a revocation or a
 * deletion recorded during the backoff window is invisible until it lapses.
 * Bounded, deliberate, and not the same thing as "the authority is down".
 *
 * MAXIMUM REVOCATION DELAY (the figure a security reviewer will ask for)
 * ---------------------------------------------------------------------
 * Measured from the moment a certificate is revoked in Device Identity to the
 * moment this gateway refuses it:
 *
 *   Healthy, no recent probe failure:  <= TTL      -- 30s with defaults.
 *   Healthy, one probe failed first:   <= 2 x TTL  -- 60s with defaults; the
 *     retryAfter backoff answers the next TTL from cache without asking.
 *   Authority call keeps failing:      <= GRACE    -- 600s with defaults,
 *                                                     900s at the hard cap,
 *     measured from the last successful confirmation, not from the outage.
 *
 * Absolute worst case = max(TTL, GRACE) = GRACE = 10 minutes on defaults, and
 * that ceiling is unconditional: the cache-hit path requires age < TTL and both
 * stale paths require age <= GRACE, so no entry is ever served past the larger
 * of the two however the two are configured.
 *
 * There is no consolation clause here, and an earlier draft of this comment had
 * one. It claimed that while Device Identity is unreachable no new revocation
 * can be recorded either, so the only exposure is a revocation landing in the
 * final seconds before the authority went down. That is false, and it is the
 * kind of false that a security reviewer would have taken at face value.
 * "Unreachable" means unreachable FROM THIS PROCESS, which is not the same as
 * Device Identity being down: the 2026-07-12 incident was a NetworkPolicy that
 * allowed 7001/8080 and not 7012 with the service healthy throughout. An
 * operator can record a revocation perfectly normally in that state. Assume the
 * whole grace window is exposed.
 *
 * The service-client runtime permission list is cached alongside the status,
 * so a permission grant or removal is subject to the same delay.
 *
 * KNOWN LIMIT, narrowed but not gone. sendIdentity used to turn EVERY error it
 * could not read as NotFound-shaped into ServiceUnavailable, so a healthy
 * Device Identity refusing THIS gateway's internal service token (a rotation
 * mid-flight, answered 401 'invalid internal service token') was classified as
 * an outage and served stale for the whole grace window. That was an
 * authentication failure being answered from cached trust, and it is fixed: any
 * 4xx now fails closed, immediately, with no stale serving.
 *
 * What remains is the 5xx case. A Device Identity that answers 500 on a bug of
 * its own is still classified as an outage here and still serves stale inside
 * the grace window. That is deliberate: a 5xx carries no decision about this
 * subject, it only says the authority could not complete the question, which is
 * the same information a timeout carries. The grace bound applies, so the
 * exposure is the same ten minutes as a real outage rather than an open door.
 * So the serve-stale branch still does not mean "Device Identity was
 * unreachable" -- it means "the call produced no usable answer". Do not read a
 * stale_served log as evidence that the authority was down.
 *
 * Distinct from the above, and correctly handled: a token missing on OUR side
 * never reaches that branch at all. requireOwnerInternalToken throws a plain
 * Error while the RPC payload is still being built, before sendIdentity is
 * entered, so it is neither Unauthorized nor ServiceUnavailable and takes the
 * fail-closed branch in resolveStatus with the cached positive left intact.
 *
 * MULTI-REPLICA: this cache is PER PROVIDER INSTANCE. It is a plain Map in heap
 * memory; nothing is shared between gateway pods. That is intentional -- a
 * shared cache (Redis) would add a dependency on exactly the kind of
 * availability this exists to survive. The consequence is that each instance
 * holds its own entries and pays its own cold miss. It does NOT widen the
 * revocation delay above: every instance is independently bounded by the same
 * TTL and grace.
 *
 * "PER PROCESS" is now true again, and it was not always. The class used to be
 * listed in the providers array of BOTH app.module.ts and api-domain.module.ts
 * while app.module.ts also imports ApiDomainModule. A Nest module that declares
 * a provider in its own providers array gets its own instance even when an
 * imported module exports the same token, so one pod held TWO of these Maps:
 * the app.module copy that the APP_GUARD chain (OidcGuard) resolved, and the
 * ApiDomainModule copy that its controllers and DeviceMtlsGuard resolved. Every
 * key was fetched and cold-missed twice, the hit rate was roughly halved, and
 * -- the reason it mattered beyond cost -- the `cache.delete(key)` that a
 * rejection performs only emptied the Map of whichever instance saw the
 * rejection, so a subject refused on one request path stayed admitted on the
 * other until that second Map's own TTL lapsed. The duplicate registration in
 * app.module.ts is gone; ApiDomainModule declares and exports it, and AppModule
 * resolves that one instance through its import. Do not re-add it: a provider
 * belongs in exactly one providers array. mtls-certificate-status.module-wiring
 * .spec.ts fails if it comes back.
 *
 * MEMORY: bounded by MTLS_CERT_STATUS_CACHE_MAX_ENTRIES (default 5000, hard
 * maximum 100000). An entry is a few hundred bytes, so the default ceiling is
 * low single-digit megabytes. On overflow, entries older than the grace window
 * are dropped first (they can no longer be served at all), then the
 * oldest-confirmed entries until the cache is under its ceiling.
 */
@Injectable()
export class MtlsCertificateStatusService {
  private readonly logger = new Logger(MtlsCertificateStatusService.name);
  private readonly identityClient: ClientProxy;
  private readonly cache = new Map<string, StatusCacheEntry>();
  private readonly inFlight = new Map<string, Promise<string[]>>();
  private readonly ttlMs = readBudget(
    'MTLS_CERT_STATUS_CACHE_TTL_MS',
    DEFAULT_TTL_MS,
    HARD_MAX_TTL_MS,
  );
  private readonly graceMs = readBudget(
    'MTLS_CERT_STATUS_CACHE_GRACE_MS',
    DEFAULT_GRACE_MS,
    HARD_MAX_GRACE_MS,
  );
  private readonly maxEntries = Math.max(
    1,
    readBudget(
      'MTLS_CERT_STATUS_CACHE_MAX_ENTRIES',
      DEFAULT_MAX_ENTRIES,
      HARD_MAX_ENTRIES,
    ),
  );
  /** Overridable in tests; production always uses the wall clock. */
  private now: () => number = Date.now;

  constructor() {
    this.identityClient = createInternalTcpClient({
      hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'],
      portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'],
      defaultHost: 'device-identity-service',
      defaultPort: 7012,
    });
  }

  async assertDeviceCertificateActive(
    tenantId: string,
    deviceId: string,
    fingerprint: string,
  ) {
    await this.resolveStatus(
      {
        checkType: 'device',
        tenantId,
        subjectId: deviceId,
        fingerprint,
      },
      async () => {
        const response = (await this.sendIdentity(
          DEVICE_IDENTITY_COMMANDS.activeCertificate,
          {
            tenantId,
            id: deviceId,
            internalToken: this.requireInternalToken(),
          } satisfies DeviceCertificateMessage,
        )) as { data?: CertificateRow };

        this.assertActiveFingerprint(response?.data, fingerprint, {
          checkType: 'device',
        });
        return [];
      },
    );
  }

  async assertServiceClientCertificateActive(
    tenantId: string,
    clientId: string,
    fingerprint: string,
    verification: boolean | 'legacy-topology' = false,
  ) {
    const requireFresh = verification !== false;
    const legacyTopologyRead = verification === 'legacy-topology';
    return this.resolveStatus(
      {
        checkType: 'service-client',
        tenantId,
        subjectId: clientId,
        fingerprint,
      },
      async () => {
        const response = (await this.sendIdentity(
          SERVICE_CLIENT_IDENTITY_COMMANDS.listCertificates,
          {
            tenantId,
            clientId,
            internalToken: this.requireInternalToken(),
          } satisfies ServiceClientCertificateMessage,
        )) as { data?: CertificateRow[] };
        const normalizedFingerprint = this.normalizeFingerprint(fingerprint);
        const rows = response?.data ?? [];
        const matching = rows.find(
          (row) =>
            this.normalizeFingerprint(row.fingerprint) ===
            normalizedFingerprint,
        );

        this.assertActiveFingerprint(matching, fingerprint, {
          certificateCount: rows.length,
          matchedFingerprint: Boolean(matching),
          checkType: 'service-client',
        });

        const registry = (await this.sendIdentity(
          SERVICE_CLIENT_IDENTITY_COMMANDS.registryGet,
          {
            tenantId,
            clientId,
            internalToken: this.requireInternalToken(),
          } satisfies ServiceClientCertificateMessage,
        )) as { data?: ServiceClientRegistryRow };
        if (requireFresh && registry?.data?.adminStatus !== 'active') {
          throw new UnauthorizedException('active service client registration required');
        }
        if (legacyTopologyRead && registry?.data?.aiDelivery?.mode === 'mqtt')
          throw new ForbiddenException('MQTT clients must use their camera-scoped Topology projection');
        return this.permissionList(
          registry?.data?.effectiveRuntimePermissions ??
            registry?.data?.grantedRuntimePermissions,
        );
      },
      requireFresh,
    );
  }

  private async resolveStatus(
    context: StatusContext,
    load: () => Promise<string[]>,
    requireFresh = false,
  ): Promise<string[]> {
    // A new five-minute authorization lease must never be minted from cached trust.
    if (requireFresh || this.ttlMs <= 0) {
      return load();
    }
    const key = this.cacheKey(context);
    const now = this.now();
    const cached = this.cache.get(key);
    if (cached) {
      const age = now - cached.verifiedAt;
      if (age < this.ttlMs) {
        this.logger.debug(
          this.cacheEvent('mtls_certificate_status_cache_hit', context, {
            ageMs: age,
          }),
        );
        return [...cached.permissions];
      }
      // The authority failed within the last TTL and this entry is still inside
      // its grace window: serve it without re-probing. Note "failed recently",
      // not "is down" -- it may already have recovered, and a revocation or a
      // deletion recorded during this backoff is not seen until retryAfter
      // lapses. That is the second of the two serve-stale paths.
      if (now < cached.retryAfter && age <= this.graceMs) {
        this.logStaleServe(context, age, 'authority_backoff');
        return [...cached.permissions];
      }
    }
    this.logger.debug(
      this.cacheEvent('mtls_certificate_status_cache_miss', context, {
        hadExpiredEntry: Boolean(cached),
      }),
    );

    try {
      const permissions = await this.singleFlight(key, load);
      this.store(key, permissions);
      // Copy: single-flight hands one array to every joined caller, and this
      // list becomes req.user.permissions on each of their requests.
      return [...permissions];
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        // A confirmed rejection. Never cached, and it invalidates anything we
        // were still holding for this exact certificate.
        this.cache.delete(key);
        throw error;
      }
      if (!(error instanceof ServiceUnavailableException)) {
        // Not a rejection, and not "the authority could not answer" either --
        // so it is a failure on our side of the wire: a missing internal
        // service token, or a bug in this path. We have verified nothing and
        // learned nothing about the authority, so there is no cached trust to
        // fall back on. Fail closed.
        throw error;
      }
      const stale = this.cache.get(key);
      if (!stale) {
        throw error;
      }
      const age = this.now() - stale.verifiedAt;
      if (age <= this.graceMs) {
        stale.retryAfter = this.now() + this.ttlMs;
        this.logStaleServe(context, age, 'authority_unavailable');
        return [...stale.permissions];
      }
      this.cache.delete(key);
      this.logger.error(
        this.cacheEvent('mtls_certificate_status_grace_expired', context, {
          ageMs: age,
          graceMs: this.graceMs,
        }),
      );
      throw error;
    }
  }

  /**
   * Collapse concurrent lookups of the same key onto one upstream call. On a
   * cold cache a busy estate would otherwise open one RPC per in-flight
   * request against the authority we are trying to protect.
   */
  private singleFlight(key: string, load: () => Promise<string[]>) {
    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }
    const pending = load().finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, pending);
    return pending;
  }

  private store(key: string, permissions: string[]) {
    const now = this.now();
    // Delete first so a refresh moves the key to the end of the Map's
    // insertion order, which is what eviction below walks.
    this.cache.delete(key);
    if (this.cache.size >= this.maxEntries) {
      this.evict(now);
    }
    this.cache.set(key, {
      permissions: [...permissions],
      verifiedAt: now,
      retryAfter: 0,
    });
  }

  private evict(now: number) {
    for (const [key, entry] of this.cache) {
      if (now - entry.verifiedAt > this.graceMs) {
        this.cache.delete(key);
      }
    }
    // ponytail: eviction order is oldest-confirmation-first, not true LRU --
    // a hot key that is never refreshed can be evicted ahead of a colder one
    // confirmed more recently. Move to a read-order Map if that ever shows up
    // as a miss-rate problem; it costs a delete/set on every cache hit.
    for (const key of this.cache.keys()) {
      if (this.cache.size < this.maxEntries) {
        break;
      }
      this.cache.delete(key);
    }
  }

  private cacheKey(context: StatusContext) {
    return JSON.stringify([
      context.checkType,
      context.tenantId,
      context.subjectId,
      this.normalizeFingerprint(context.fingerprint),
    ]);
  }

  private cacheEvent(
    event: string,
    context: StatusContext,
    extra?: Record<string, unknown>,
  ) {
    return JSON.stringify({
      event,
      checkType: context.checkType,
      tenantId: context.tenantId,
      subjectId: context.subjectId,
      ...extra,
    });
  }

  private logStaleServe(context: StatusContext, ageMs: number, reason: string) {
    // Loud on purpose: "we are running on cached trust" must be a first-class
    // operator signal, not something inferred from an absence of errors.
    this.logger.warn(
      this.cacheEvent('mtls_certificate_status_stale_served', context, {
        reason,
        ageMs,
        graceMs: this.graceMs,
        graceRemainingMs: Math.max(0, this.graceMs - ageMs),
      }),
    );
  }

  private async sendIdentity(cmd: string, payload: Record<string, unknown>) {
    try {
      return await firstValueFrom(
        this.identityClient.send<unknown>({ cmd }, payload),
      );
    } catch (error) {
      const upstream = readUpstreamError(error);
      if (isConfirmedMissingCertificate(upstream)) {
        this.logger.warn(
          JSON.stringify({
            event: 'mtls_certificate_status_rejected',
            reason: 'active_certificate_missing',
            checkType: cmd,
          }),
        );
        throw new UnauthorizedException('mTLS certificate is not active');
      }
      if (isAuthorityRefusal(upstream)) {
        // The authority ANSWERED and refused us. Not an outage, so it must not
        // reach the serve-stale path -- an authorization failure served from
        // cached trust is an authentication bypass. ERROR, not WARN: this one
        // is nearly always our own internal service token, and nothing else in
        // the system will tell an operator that.
        this.logger.error(
          JSON.stringify({
            event: 'mtls_certificate_status_authority_refused',
            reason: 'authority_refused_this_gateway',
            status: upstream.status,
            checkType: cmd,
          }),
        );
        throw new UnauthorizedException(
          'mTLS certificate status check was refused',
        );
      }
      this.logger.warn(
        JSON.stringify({
          event: 'mtls_certificate_authority_unavailable',
          checkType: cmd,
        }),
      );
      throw new ServiceUnavailableException(
        'mTLS certificate authority is unavailable',
      );
    }
  }

  private assertActiveFingerprint(
    row: CertificateRow | undefined,
    fingerprint: string,
    context?: {
      certificateCount?: number;
      matchedFingerprint?: boolean;
      checkType?: string;
    },
  ) {
    if (!row) {
      this.logInactiveCertificate('missing', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
    const expected = this.normalizeFingerprint(fingerprint);
    const actual = this.normalizeFingerprint(row.fingerprint);
    if (!actual || actual !== expected) {
      this.logInactiveCertificate('fingerprint_mismatch', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
    if (row.revokedAt) {
      this.logInactiveCertificate('revoked', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
    if (this.isExpired(row.validTo)) {
      this.logInactiveCertificate('expired', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
  }

  private logInactiveCertificate(
    reason: string,
    context?: {
      certificateCount?: number;
      matchedFingerprint?: boolean;
      checkType?: string;
    },
  ) {
    this.logger.warn(
      JSON.stringify({
        event: 'mtls_certificate_status_rejected',
        reason,
        checkType: context?.checkType ?? 'unknown',
        certificateCount: context?.certificateCount,
        matchedFingerprint: context?.matchedFingerprint,
      }),
    );
  }

  private requireInternalToken() {
    const token = requireOwnerInternalToken(
      'Device Identity',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
    );
    if (!token) {
      throw new UnauthorizedException(
        'mTLS certificate status check unavailable',
      );
    }
    return token;
  }

  private normalizeFingerprint(value?: string | null) {
    const compact = value?.replace(/:/g, '').trim() ?? '';
    if (!compact) {
      return '';
    }
    if (/^[0-9a-f]{64}$/i.test(compact)) {
      return compact.toLowerCase();
    }
    const base64 = compact.replace(/-/g, '+').replace(/_/g, '/');
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
      const decoded = Buffer.from(base64, 'base64');
      if (decoded.length === 32) {
        return decoded.toString('hex');
      }
    }
    return compact.toLowerCase();
  }

  private permissionList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return Array.from(
      new Set(
        value
          .filter((entry): entry is string => typeof entry === 'string')
          .map((entry) => entry.trim())
          .filter(Boolean),
      ),
    );
  }

  private isExpired(value?: string | Date | null) {
    if (!value) {
      return false;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) && date <= new Date();
  }
}

/**
 * Read a non-negative integer budget from the environment, clamped to a hard
 * maximum that configuration cannot exceed. A malformed or negative value
 * falls back to the default rather than disabling a safety bound by typo.
 */
function readBudget(envKey: string, fallback: number, hardMax: number) {
  const raw = process.env[envKey]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return Math.min(Math.floor(parsed), hardMax);
}

/**
 * Every NotFound-shaped rejection Device Identity can answer this path with.
 * All three mean the same thing to us -- the subject cannot be confirmed, so
 * it must not be admitted -- and all three must land on 401, never 503.
 *
 *   'active certificate not found'  device-identity-authority.service.ts
 *   'device not found'              device-identity.store.ts (requireDevice)
 *   'register the client first ...' device-identity.store.ts (requireServiceClient)
 *
 * Deleting a device or a service client raises the last two. Classifying
 * either as "authority unavailable" would send the caller down the serve-stale
 * path and keep admitting a deleted subject for the whole grace window, which
 * turns a cache that was meant to cost availability into one that costs
 * authorization.
 */
const NOT_FOUND_REJECTION_MESSAGES = [
  'active certificate not found',
  'device not found',
  'register the client first',
];

function hasNotFoundMessage(value: string) {
  const text = value.toLowerCase();
  return NOT_FOUND_REJECTION_MESSAGES.some((fragment) =>
    text.includes(fragment),
  );
}

/**
 * Every 4xx-shaped refusal that is NOT a NotFound, in the shapes it reaches us
 * in when the Nest envelope carries no numeric status to read. Same fallback
 * the NotFound list above relies on, for the same reason: over Nest TCP an
 * error the framework could not classify arrives as `{ status: 'error',
 * message }`, and the message is then the only evidence left.
 *
 * 'internal service token' is the one that actually happens -- a token rotation
 * half-applied, with Device Identity answering 401 'invalid internal service
 * token' while it is otherwise perfectly healthy.
 */
const AUTHORITY_REFUSAL_MESSAGES = [
  'internal service token',
  'unauthorized',
  'forbidden',
];

type UpstreamError = { status?: number; message: string };

/**
 * Everything worth reading off an error that came back from Device Identity,
 * read ONCE so the two classification tests below cannot disagree about the
 * same error.
 *
 * Only a NUMERIC candidate counts as the status. Nest's own RPC error envelope
 * carries `status: 'error'` (a string) for anything it could not classify, and
 * a plain `??` chain would stop on that string and never look at a numeric
 * `statusCode` sitting beside it -- reading a stated 404 as an outage.
 */
function readUpstreamError(error: unknown): UpstreamError {
  if (typeof error === 'string') {
    return { message: error };
  }
  if (!error || typeof error !== 'object') {
    return { message: '' };
  }
  const candidate = error as {
    getStatus?: () => number;
    status?: unknown;
    statusCode?: unknown;
    message?: string;
    error?: string;
    response?: { statusCode?: unknown; message?: string };
  };
  const status = [
    typeof candidate.getStatus === 'function'
      ? candidate.getStatus()
      : undefined,
    candidate.status,
    candidate.statusCode,
    candidate.response?.statusCode,
  ].find((value): value is number => typeof value === 'number');
  return {
    status,
    message: `${candidate.message ?? ''} ${candidate.error ?? ''} ${candidate.response?.message ?? ''}`,
  };
}

function isConfirmedMissingCertificate({ status, message }: UpstreamError) {
  return status === 404 || hasNotFoundMessage(message);
}

/**
 * The authority answered and refused THIS gateway. A 4xx is a decision, not an
 * outage: the call reached Device Identity and came back with a stated reason,
 * so there is nothing to wait out and no cached trust that may stand in for it.
 * 401 'invalid internal service token' (a half-applied token rotation) and a
 * semantic 400 both land here and both must fail closed.
 *
 * 5xx deliberately does NOT land here. A 5xx carries no decision about this
 * subject -- it says only that the authority could not complete the question,
 * which is the same information a timeout carries -- so it stays an outage and
 * may still serve stale inside the grace window.
 */
function isAuthorityRefusal({ status, message }: UpstreamError) {
  if (typeof status === 'number') {
    return status >= 400 && status < 500;
  }
  const text = message.toLowerCase();
  return AUTHORITY_REFUSAL_MESSAGES.some((fragment) => text.includes(fragment));
}
