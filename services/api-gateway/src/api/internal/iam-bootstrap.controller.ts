import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import {
  BindingUpsertSchema,
  PermissionUpsertSchema,
  RoleUpsertSchema,
} from '../../dto/iam.dto';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { tenantState } from '../../auth/tenant-state';
import { IamService, type TenantDiscoveryCandidate } from '../iam/iam.service';

const InternalIamDemoAccessBootstrapSchema = z.object({
  tenantId: z.string().trim().min(1).max(200),
  actorId: z.string().trim().min(1).max(200),
  permissions: z.array(PermissionUpsertSchema).max(500),
  roles: z.array(RoleUpsertSchema).max(100),
  bindings: z.array(BindingUpsertSchema).max(100),
});

type InternalIamDemoAccessBootstrapInput = z.infer<
  typeof InternalIamDemoAccessBootstrapSchema
>;

/**
 * The most realms one discovery attempt may search.
 *
 * `services/iam` walks the candidates SERIALLY, one or two Keycloak admin calls each
 * (`keycloak-admin.service.ts`), so this number is the fan-out ceiling of an endpoint reachable from
 * an unauthenticated POST — bounded further upstream only by the web app's 20-per-minute auth rate
 * limit. It is the same 50 the request array already allowed, so admitting the published catalog
 * below cannot make one attempt search more realms than one attempt could always search.
 *
 * IT DOES WIDEN THE ORDINARY CASE, AND AN EARLIER VERSION OF THIS COMMENT DENIED IT ("without
 * widening the worst case by one call", true of the schema ceiling and false of the actual
 * fan-out). Staging's static list is four realms; with the catalog it is four plus every
 * provisioned customer, so both latency and Keycloak load grow with the customer count on a path
 * an unauthenticated POST reaches. That is what `DISCOVERY_CACHE` below is for: a repeat of the
 * same question inside the window costs no admin call at all.
 *
 * ponytail: a linear directory sweep, capped. It is the mechanism that already serves the four
 * hand-written realms, reused rather than replaced. If a cell ever carries more customers than this,
 * the upgrade is to ask tenancy to resolve the address directly — one indexed lookup instead of N
 * directory searches — which needs a new owner command and moves the match off Keycloak enrolment,
 * so it is not worth doing before the cap is actually reached. Crossing the cap does NOT silently
 * shrink the search: it reports `catalogUnavailable` and the front door refuses.
 */
const MAX_DISCOVERY_CANDIDATES = 50;

/**
 * The same short-lived answer cache `MobileAuthService` already keeps, for the same reason and with
 * the same refusals, on the path that now fans out over every provisioned customer.
 *
 * 30 s, matching both the mobile cache and `TenantStateCache`'s own window: with the web app's
 * 20-attempts-per-minute-per-email limit in front, a repeated address costs at most two real
 * searches a minute instead of twenty. THE KEY CARRIES THE SEARCHED REALMS, not just the address —
 * a catalog that gains or loses a realm asks a different question and must not be answered from an
 * entry built before it changed.
 *
 * ponytail: a Map with a TTL and a size bound, no single-flight. Two simultaneous first attempts on
 * one address still both search; the rate limiter bounds that at 20 and the window collapses the
 * rest. Add in-flight joining if a measured p95 ever asks for it.
 */
const DISCOVERY_CACHE_TTL_MS = 30_000;
const DISCOVERY_CACHE_MAX_ENTRIES = 500;
const DISCOVERY_CACHE = new Map<
  string,
  { expiresAt: number; result: unknown }
>();

/** Test seam. Module state outlives a test file; nothing in production calls this. */
export function resetTenantDiscoveryCache(): void {
  DISCOVERY_CACHE.clear();
}

function cachedDiscovery(key: string): unknown | undefined {
  const hit = DISCOVERY_CACHE.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    DISCOVERY_CACHE.delete(key);
    return undefined;
  }
  return hit.result;
}

function cacheDiscovery(key: string, result: unknown): void {
  // AN OUTAGE IS NOT A FACT. `degraded` means a realm would not answer and `catalogUnavailable`
  // means we could not establish which realms to ask about; caching either would hold a refusal
  // open for a window after the thing that caused it recovered.
  const flags = (result ?? {}) as {
    degraded?: unknown;
    catalogUnavailable?: unknown;
  };
  if (flags.degraded === true || flags.catalogUnavailable === true) return;

  const now = Date.now();
  for (const [entryKey, entry] of DISCOVERY_CACHE) {
    if (entry.expiresAt <= now) DISCOVERY_CACHE.delete(entryKey);
  }
  // The path is reachable from an unauthenticated POST, so probing must not grow memory unbounded.
  while (DISCOVERY_CACHE.size >= DISCOVERY_CACHE_MAX_ENTRIES) {
    const oldest = DISCOVERY_CACHE.keys().next();
    if (oldest.done) break;
    DISCOVERY_CACHE.delete(oldest.value);
  }
  DISCOVERY_CACHE.set(key, { expiresAt: now + DISCOVERY_CACHE_TTL_MS, result });
}

const InternalTenantDiscoverySchema = z.object({
  email: z.string().trim().email().max(320),
  tenants: z
    .array(
      z.object({
        realm: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9._-]+$/)
          .max(200),
        displayName: z.string().trim().min(1).max(200),
      }),
    )
    .max(MAX_DISCOVERY_CANDIDATES),
  /**
   * Opt-in, and it must stay opt-in. The web app's operator branch asks about the platform operator
   * realm ALONE and reads the answer only if it names exactly that realm; merging the customer
   * catalogue into that call would make it answer `multiple` and the operator would be refused on
   * every cell that has customers. Defaulting this to true would therefore break the console
   * sign-in, silently, on the one code path with no static configuration to fall back on.
   */
  includeCatalogTenants: z.boolean().optional(),
});

/**
 * The realm-charset every consumer of the catalog independently enforces. Matching it here means a
 * malformed value is refused at the door rather than compared against the roster — the roster only
 * ever holds safe names, so an unsafe one could only ever answer `false`, and answering it at all
 * would let a caller use this route to probe how we parse realm names.
 */
const InternalTenantRealmAdmissionSchema = z.object({
  realm: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]+$/)
    .max(200),
});

type InternalTenantDiscoveryInput = z.infer<
  typeof InternalTenantDiscoverySchema
>;

/**
 * Pack 04 WI-2. THE CHICKEN-AND-EGG THESE ROUTES EXIST TO SOLVE, recorded so nobody "fixes" it
 * by moving them behind a tenant permission guard: at the moment the first administrator is
 * created, nobody in that tenant can authenticate, so there is no principal to hold a
 * tenant-scoped permission. The internal service seam is the only caller that can exist yet,
 * which is why `demo-access-bootstrap` above sits behind the same guard.
 *
 * `email` is bounded at 320 characters (RFC 5321's maximum path length) and `role` matches the
 * realm-role grammar the IAM owner enforces, so a malformed value is refused here rather than at
 * a Keycloak URL.
 */
const InternalInvitationTargetSchema = z.object({
  tenantId: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
});

const InternalInviteSchema = InternalInvitationTargetSchema.extend({
  role: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
  createdByOperationId: z.string().trim().max(200).optional(),
  actorId: z.string().trim().max(200).optional(),
});

// Exported so the wire contract is testable as a contract. The controller methods take already
// validated bodies, so a test that calls them directly proves nothing about what the route
// accepts — and what this route REFUSES is the whole of the fix below.
export const InternalCreateUserSchema = InternalInvitationTargetSchema.extend({
  // `.min(1)`, so an EMPTY array is refused at the door. IAM converges an account's product realm
  // roles to exactly the set it is given, which makes `[]` mean "strip every role this account
  // holds" — a destructive request that is far too easy to send by accident from a caller that
  // merely built an empty list. Omitting the field means "not specified" and leaves roles alone;
  // there is no way to express the destructive one here at all.
  roles: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
    )
    .min(1)
    .max(20)
    .optional(),
  firstName: z.string().trim().max(200).optional(),
  lastName: z.string().trim().max(200).optional(),
});

const InternalRevokeInvitationSchema = InternalInvitationTargetSchema.extend({
  actorId: z.string().trim().max(200).optional(),
});

@ApiTags('internal')
@Controller('/api/internal/iam')
export class InternalIamBootstrapController {
  constructor(private readonly iamService: IamService) {}

  @Post('users/create')
  @UseGuards(InternalServiceGuard)
  async createTenantUser(
    @Body(new ZodValidationPipe(InternalCreateUserSchema))
    body: z.infer<typeof InternalCreateUserSchema>,
  ) {
    const { tenantId, ...rest } = body;
    return this.iamService.createTenantUser(tenantId, rest);
  }

  @Post('users/invite')
  @UseGuards(InternalServiceGuard)
  async inviteTenantUser(
    @Body(new ZodValidationPipe(InternalInviteSchema))
    body: z.infer<typeof InternalInviteSchema>,
  ) {
    const { tenantId, actorId, ...rest } = body;
    return this.iamService.inviteTenantUser(tenantId, rest, actorId);
  }

  @Post('users/invitation')
  @UseGuards(InternalServiceGuard)
  async getTenantInvitation(
    @Body(new ZodValidationPipe(InternalInvitationTargetSchema))
    body: z.infer<typeof InternalInvitationTargetSchema>,
  ) {
    return this.iamService.getTenantInvitation(body.tenantId, body.email);
  }

  @Post('users/invitation/revoke')
  @UseGuards(InternalServiceGuard)
  async revokeTenantInvitation(
    @Body(new ZodValidationPipe(InternalRevokeInvitationSchema))
    body: z.infer<typeof InternalRevokeInvitationSchema>,
  ) {
    return this.iamService.revokeTenantInvitation(
      body.tenantId,
      body.email,
      body.actorId,
    );
  }

  @Post('demo-access-bootstrap')
  @UseGuards(InternalServiceGuard)
  async bootstrapDemoAccess(
    @Body(new ZodValidationPipe(InternalIamDemoAccessBootstrapSchema))
    body: InternalIamDemoAccessBootstrapInput,
  ) {
    return this.iamService.bootstrapDemoAccess(body);
  }

  /**
   * THE CATALOG'S CONSUMER, AT THE ONE POINT WHERE IT CHANGES AN ANSWER.
   *
   * The caller sends the realms its own configuration knows about; when `includeCatalogTenants` is
   * set this pod appends the realms tenancy has published, so a customer provisioned after the last
   * deploy is searched exactly like one written into `TENANT_DISCOVERY_CONFIG_JSON` by hand.
   *
   * THE MERGE HAPPENS HERE RATHER THAN IN THE CALLER, and that is the privacy decision. Handing the
   * roster back would put a list of every customer realm this platform serves into the pod that
   * answers unauthenticated discovery POSTs. Merging it here means the roster never leaves the
   * gateway and the reply still names only the realms the address actually matched — which is the
   * property that stops this endpoint being an enumeration oracle.
   *
   * `catalogUnavailable` IS NOT `degraded`. `degraded` means Keycloak would not answer for a realm
   * we asked about; this means we could not establish WHICH realms to ask about — unreadable, or
   * more published realms than one attempt may search. Both make a `none` untrustworthy, but the
   * caller already has a settled contract for `degraded` on the customer path, so a distinct name is
   * what lets the new failure be refused without reopening that decision.
   */
  @Post('tenant-discovery')
  @UseGuards(InternalServiceGuard)
  async discoverTenantByKeycloakUser(
    @Body(new ZodValidationPipe(InternalTenantDiscoverySchema))
    body: InternalTenantDiscoveryInput,
  ) {
    if (!body.includeCatalogTenants) {
      return this.iamService.discoverTenantsByUserEmail(
        body.email,
        body.tenants,
      );
    }

    const published = await tenantState.catalogDiscoveryTenants();
    const merged = mergeDiscoveryCandidates(body.tenants, published);
    const cacheKey = `${body.email}\n${merged.tenants
      .map((tenant) => tenant.realm)
      .join(',')}`;
    const cached = cachedDiscovery(cacheKey);
    if (cached !== undefined && merged.complete) {
      return cached;
    }

    const result = await this.iamService.discoverTenantsByUserEmail(
      body.email,
      merged.tenants,
    );
    const answer = merged.complete
      ? result
      : { ...(result as object), catalogUnavailable: true };
    cacheDiscovery(cacheKey, answer);
    return answer;
  }

  /**
   * IS THIS REALM ONE THIS PLATFORM ADMITS TO SIGN-IN? A verdict, never a roster.
   *
   * The web app's realm fence (`apps/web/lib/auth/tenant.ts`) used to admit only
   * `KEYCLOAK_ALLOWED_TENANTS` and the operator realm, and SILENTLY SUBSTITUTED the cell's static
   * tenant for anything else. Once discovery started naming catalog realms, that turned a found
   * workspace into a sign-in against a DIFFERENT customer's Keycloak with the administrator's
   * address prefilled — a false success, strictly worse than the "no workspace" it replaced. The
   * fence and discovery must be fed from the same source, and this is that source: the same
   * `TenantStateCache` roster, narrowed to the same `ACTIVE`-only allowlist.
   *
   * ONE REALM IN, ONE BOOLEAN OUT, deliberately. Handing back the roster would put a list of every
   * customer this platform serves into the pod that answers unauthenticated POSTs — the same
   * privacy decision that keeps the discovery merge on this side of the wire. A caller who already
   * knows a realm name learns only whether sign-in would work, which the sign-in attempt itself
   * tells them.
   *
   * `catalogUnavailable` rather than `admitted: false` when the roster is unreadable: could not
   * check is not no. The caller refuses the request either way, but only one of the two is a fact
   * about the realm.
   */
  @Post('tenant-realm-admission')
  @UseGuards(InternalServiceGuard)
  async admitTenantRealm(
    @Body(new ZodValidationPipe(InternalTenantRealmAdmissionSchema))
    body: z.infer<typeof InternalTenantRealmAdmissionSchema>,
  ) {
    const published = await tenantState.catalogDiscoveryTenants();
    if (!published) {
      return { admitted: false, catalogUnavailable: true };
    }
    return {
      admitted: published.some((tenant) => tenant.realm === body.realm),
    };
  }
}

/**
 * The requested realms, then the published ones, deduped, capped.
 *
 * REQUESTED FIRST so a cell whose catalog is empty or unreadable searches exactly what it searched
 * before this existed — the change can add realms and can never remove one.
 *
 * `complete` is false whenever the searched set is not the whole published set: the catalog could
 * not be read, or the cap dropped realms. Either way a `none` from the search below means "not found
 * among the realms we managed to ask about", which is a different fact from "not found", and the
 * caller must not print the second when only the first is true.
 */
export function mergeDiscoveryCandidates(
  requested: readonly TenantDiscoveryCandidate[],
  published: readonly TenantDiscoveryCandidate[] | undefined,
): { tenants: TenantDiscoveryCandidate[]; complete: boolean } {
  const tenants = [...requested].slice(0, MAX_DISCOVERY_CANDIDATES);
  if (!published) return { tenants, complete: false };

  const seen = new Set(tenants.map((tenant) => tenant.realm));
  let dropped = false;
  for (const tenant of published) {
    if (seen.has(tenant.realm)) continue;
    if (tenants.length >= MAX_DISCOVERY_CANDIDATES) {
      dropped = true;
      continue;
    }
    seen.add(tenant.realm);
    tenants.push(tenant);
  }
  return {
    tenants,
    complete: !dropped && requested.length <= MAX_DISCOVERY_CANDIDATES,
  };
}

/** Mobile alone scans the full trusted roster in bounded owner batches. */
export function mergeMobileDiscoveryCandidates(
  configured: readonly TenantDiscoveryCandidate[],
  published: readonly TenantDiscoveryCandidate[] | undefined,
): { tenants: TenantDiscoveryCandidate[]; complete: boolean } {
  const seen = new Set<string>();
  const tenants = [...configured, ...(published ?? [])].filter((candidate) => {
    if (seen.has(candidate.realm)) return false;
    seen.add(candidate.realm);
    return true;
  });
  return { tenants, complete: published !== undefined };
}
