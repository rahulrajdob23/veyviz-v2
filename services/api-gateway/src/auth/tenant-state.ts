import { ForbiddenException, Logger } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { Counter } from 'prom-client';
import { firstValueFrom, timeout } from 'rxjs';
import {
  PLATFORM_TENANT_ID,
  type TenantLifecycleState,
} from '@veyviz/contracts';
import { withInternalToken } from '../common/internal-payload';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { metricsRegistry } from '../common/metrics';

/**
 * Pack 06 WI-1: the runtime half of an operator suspension.
 *
 * WHAT WAS BROKEN, MEASURED RATHER THAN SUSPECTED. `POST /api/platform/tenants/:id/suspend` moved
 * the aggregate, wrote the audit row and republished the runtime catalog with the customer dropped
 * out of the `ACTIVE`-only `allowlists.keycloakAllowedTenants` — and the customer's people kept
 * signing in, because NOTHING READ THAT FIELD. Every sign-in decision read
 * `process.env.KEYCLOAK_ALLOWED_TENANTS`, which Helm renders once per deploy from a static value,
 * so a suspension could not take effect without a redeploy. The suspend saga's own header says so
 * (`tenant-operation.engine.ts`, `TENANT_SUSPEND_STEPS`) and so does the route contract
 * (`operator-lifecycle-routes.md` §1). This module is the consumer those two call-outs are waiting
 * for.
 *
 * THE DECISION IS TAKEN FROM `lifecycle[realm]`, NOT FROM THE ALLOWLIST, and that is the shape
 * `libs/shared/src/domain/tenant-catalog-projection.ts` (Surface 6) specifies: a 403 with the
 * stable code `tenant_suspended`. Reading the allowlist instead would be one field fewer, but it is
 * `ACTIVE`-only, so it would also refuse every mid-provisioning and mid-reactivation tenant as a
 * side effect of a rule that is meant to be about suspension. The lifecycle state says which of
 * those it is; the allowlist cannot.
 *
 * THE ENV ALLOWLIST IS NOT REPLACED, DELIBERATELY. `KEYCLOAK_ALLOWED_TENANTS` still selects the
 * per-tenant OIDC issuer in `OidcGuard.resolveOidcVerificationTarget` and still gates the mobile
 * doors. This check is ADDED in front of the session, so a realm the deploy has never heard of
 * gains nothing here, and a realm the catalog has never heard of loses nothing.
 */

/**
 * An unreadable state is UNRESOLVED, and unresolved SERVES. This is the RCA-2 line the billing lane
 * holds too: a lookup that failed must not lock a paying customer out, and must not be reported as
 * either "active" or "suspended". Last-known-good is served, the failure is counted, and the read
 * is retried on the next window.
 *
 * The exposure that buys is bounded and is stated rather than glossed: a customer suspended while
 * this pod cannot reach tenancy keeps working until the read succeeds. The alternative — refusing
 * on an unreadable catalog — turns a tenancy outage into a total sign-in outage for every customer
 * on the cell, which is a strictly larger fault than one unpaid invoice served one window too long.
 */
export type TenantStateDecision = 'serve' | 'stop' | 'unresolved';

export type TenantStateVerdict = {
  decision: TenantStateDecision;
  /** Present whenever the catalog named this realm. Absent means the catalog did not. */
  lifecycleState?: TenantLifecycleState;
  /** A fixed token, never a tenant identifier — it is a metric label and an audit reason. */
  reason: string;
};

/**
 * The states at which a customer's people are refused.
 *
 * `SUSPENDING` IS IN THE LIST AND THE PACK'S OWN SENTENCE ONLY NAMES `SUSPENDED`. It is here
 * because the engine leaves a suspension that spent its attempt budget at `SUSPENDING` and nothing
 * self-heals it (`operator-lifecycle-routes.md` §4: "Nothing self-heals. A stranded `SUSPENDING`
 * customer stays that way until an operator presses the button again."). Reading only `SUSPENDED`
 * would mean a stalled suspension is a suspension that never happened — the exact hole this module
 * exists to close, re-opened by a retry budget. It also matches the projection, which drops the
 * customer from the `ACTIVE`-only allowlist at the FIRST step, not the second.
 *
 * `REACTIVATING` IS DELIBERATELY NOT IN THE LIST, and the asymmetry with `SUSPENDING` is the point:
 * an operator's decision takes effect at the first step in BOTH directions. A stalled suspension
 * therefore stops the customer, and a stalled reactivation lets them back in. Both errors run the
 * way the operator was pointing, and the one that can strand a PAYING customer runs open.
 */
export const TENANT_STOPPED_LIFECYCLE_STATES = [
  'SUSPENDING',
  'SUSPENDED',
  'DELETION_REQUESTED',
  'FROZEN',
  'RETENTION_HOLD',
  'PURGE_APPROVED',
  'PURGING',
  'DELETED',
] as const satisfies readonly TenantLifecycleState[];

/**
 * The states at which a customer's people are served.
 *
 * WRITTEN OUT RATHER THAN DERIVED AS "EVERYTHING ELSE", and the reason is a standing lesson in this
 * repository: a rule keyed to a literal goes stale silently. `tenant-state.spec.ts` asserts that
 * these two lists partition `TENANT_LIFECYCLE_STATES` exactly, so adding a seventeenth state
 * upstream reddens a test here and forces somebody to say which side it falls on. Derived as a
 * complement, a new state would silently join whichever side the author of that state never
 * considered.
 */
export const TENANT_SERVING_LIFECYCLE_STATES = [
  'DRAFT',
  'VALIDATING',
  'PENDING_APPROVAL',
  'PROVISIONING',
  'VERIFYING',
  'ACTIVE',
  'PROVISIONING_FAILED',
  'REACTIVATING',
  'MIGRATING',
] as const satisfies readonly TenantLifecycleState[];

const STOPPED = new Set<string>(TENANT_STOPPED_LIFECYCLE_STATES);
const SERVING = new Set<string>(TENANT_SERVING_LIFECYCLE_STATES);

/**
 * One read per pod per window, not one per request. The window is taken BEFORE the call, so a
 * tenancy that is down is asked once per window rather than once per sign-in.
 */
const CATALOG_TTL_MS = 30_000;
const READ_TIMEOUT_MS = 2_000;

export const tenantStateDecisionsTotal = new Counter({
  name: 'veyviz_api_tenant_state_decisions_total',
  help: 'Gateway sign-in decisions taken from the published tenant lifecycle catalog.',
  labelNames: ['decision', 'reason'],
  registers: [metricsRegistry],
});

/** The alarm. A cell serving `unresolved` for longer than one window is a control-plane fault. */
export const tenantStateCatalogReadFailuresTotal = new Counter({
  name: 'veyviz_api_tenant_state_catalog_read_failures_total',
  help: 'Failed or unusable reads of the published tenant catalog, by reason.',
  labelNames: ['reason'],
  registers: [metricsRegistry],
});

const logger = new Logger('TenantState');

/** Surface 1 of the catalog, reduced to the two fields a discovery candidate needs. */
export type CatalogDiscoveryTenant = { realm: string; displayName: string };

type CatalogSnapshot = {
  revision: number;
  lifecycle: Record<string, string>;
  /**
   * The SIGN-IN ELIGIBLE roster: surface 1 intersected with surface 5's `keycloakAllowedTenants`,
   * which is `ACTIVE`-only by construction (`tenant-catalog.projection.ts`).
   *
   * NOT `discovery.tenants` RAW, and the difference is a disclosure and a permanent-outage bug.
   * Raw discovery carries every non-`DELETED` tenant, so login discovery answered `single` for a
   * SUSPENDED, `DELETION_REQUESTED` or `PURGING` workspace — the same class of fact
   * `tenantSuspendedException` below refuses to tell an unauthenticated caller. And a
   * `PROVISIONING` realm does not exist in Keycloak yet, so searching it makes `services/iam`
   * answer `degraded` on EVERY discovery for as long as one tenant sits mid-provisioning.
   * `keycloakAllowedTenants` is the surface that already means "sign-in eligible" — it is exactly
   * what `KEYCLOAK_ALLOWED_TENANTS` is the deploy-time copy of, which is also what makes it the
   * right admission list for the web app's realm fence.
   *
   * `undefined` IS A THIRD ANSWER AND IT IS NOT `[]`. An empty array is the catalog saying this
   * platform serves nobody; `undefined` is this pod saying it could not read the surface. Discovery
   * refuses on the second and answers normally on the first — collapsing them would turn an
   * unreadable control plane into "that workspace does not exist", which is the one answer a
   * customer administrator cannot argue with and cannot retry past.
   */
  discoveryTenants: CatalogDiscoveryTenant[] | undefined;
  readAt: number;
};

export type PublishedCatalogRead = () => Promise<unknown>;

let tenancyClient: ClientProxy | undefined;

/**
 * Created on first use, never at import. `createInternalTcpClient` reads its host and port from the
 * environment AT CREATION, so building it at module load would freeze whatever the environment was
 * before the process finished configuring itself.
 */
function client(): ClientProxy {
  tenancyClient ??= createInternalTcpClient({
    hostEnvKeys: ['TENANCY_SERVICE_HOST', 'TENANCY_HOST'],
    portEnvKeys: ['TENANCY_SERVICE_PORT', 'TENANCY_PORT'],
    defaultHost: 'tenancy-service',
    defaultPort: 7015,
  });
  return tenancyClient;
}

/**
 * `tenancy.catalog.get` takes no payload beyond the envelope: the document is global, and the
 * owner's `PlatformCommandGuard` pins `tenantId` to the platform literal. `withInternalToken`
 * throws when this pod mounted no internal token, and that throw is the reason a unit test never
 * opens a socket — it is raised before `send`.
 */
function readPublishedCatalog(): Promise<unknown> {
  const payload = withInternalToken({ tenantId: PLATFORM_TENANT_ID });
  return firstValueFrom(
    client()
      .send({ cmd: 'tenancy.catalog.get' }, payload)
      .pipe(timeout(READ_TIMEOUT_MS)),
  );
}

export class TenantStateCache {
  private snapshot?: CatalogSnapshot;
  private nextReadAt = 0;
  private inFlight?: Promise<void>;

  constructor(
    private readonly read: PublishedCatalogRead = readPublishedCatalog,
  ) {}

  /**
   * The whole boundary. Awaited on the request path, but the await is a cache read on all but one
   * request per window, and concurrent misses join a single in-flight read rather than fanning out.
   */
  async verdictFor(realm: string | undefined): Promise<TenantStateVerdict> {
    const key = realm?.trim() ?? '';
    if (!key)
      return this.count({ decision: 'unresolved', reason: 'no_tenant' });

    await this.refresh();

    if (!this.snapshot) {
      return this.count({
        decision: 'unresolved',
        reason: 'catalog_unavailable',
      });
    }
    const state = this.snapshot.lifecycle[key];
    if (!state) {
      // A realm the deploy serves but the control plane has never imported (pack 01 WI-2 has not
      // run for it). Not suspended, not proven active — and refusing it here would lock out every
      // customer on a cell whose tenants predate the tenancy aggregate.
      return this.count({
        decision: 'unresolved',
        reason: 'tenant_absent_from_catalog',
      });
    }
    if (STOPPED.has(state)) {
      return this.count({
        decision: 'stop',
        lifecycleState: state as TenantLifecycleState,
        reason: state,
      });
    }
    if (SERVING.has(state)) {
      return this.count({
        decision: 'serve',
        lifecycleState: state as TenantLifecycleState,
        reason: state,
      });
    }
    // A state this build does not know. Serving is the same call as an unreadable catalog, for the
    // same reason, and the counter is what makes it visible instead of silent.
    return this.count({
      decision: 'unresolved',
      reason: 'unknown_lifecycle_state',
    });
  }

  /**
   * The realms tenancy has published AND still admits to sign-in, for use both as a discovery
   * candidate set and as the web app's realm-admission answer — or `undefined` when this pod could
   * not read them. See `CatalogSnapshot.discoveryTenants` for why it is not the raw discovery list.
   *
   * THE CATALOG'S FIRST CONSUMER OF SURFACE 1. The document has been arriving in this pod every 30 s
   * since suspension enforcement landed and `discovery.tenants` was dropped on the floor at `adopt`,
   * which is why a dynamically provisioned realm was invisible to login discovery while the four
   * hand-written ones in `TENANT_DISCOVERY_CONFIG_JSON` worked: the static list is the only list
   * anybody ever consulted.
   *
   * NO EMAILS CROSS THIS BOUNDARY AND NONE ARE WANTED. `discovery.tenants[].emails` is `[]` by
   * construction (`tenant-catalog.projection.ts`) because `adminEmail` never leaves tenancy
   * (`tenant.model.ts`). The match is done where it already is — a Keycloak directory lookup per
   * realm, in `services/iam` — so this returns a realm ROSTER and the address is compared against
   * enrolment, which is also the only thing that decides whether the sign-in behind it can succeed.
   */
  async catalogDiscoveryTenants(): Promise<
    CatalogDiscoveryTenant[] | undefined
  > {
    await this.refresh();
    return this.snapshot?.discoveryTenants;
  }

  /**
   * EVERY realm the catalog names, in every lifecycle state — or `undefined` when this pod could
   * not read the document. Not a roster of who may sign in; a roster of who this cell has heard of.
   *
   * DELIBERATELY NOT `catalogDiscoveryTenants()`, and the difference is the whole point of the
   * accessor. That one is `ACTIVE`-only, so a SUSPENDED realm would vanish from it — and its
   * callers (`OidcGuard.verifiableRealms`, the mobile availability/credential doors via
   * `catalogPublishesRealm`) would then fail to recognise that realm and reject
   * the token as unverifiable. A suspended customer must be refused by `verdictFor` with the stable
   * `tenant_suspended` code the mobile client branches on, never by a 401 that says the credential
   * is bad. Issuer selection answers "is this a realm this cell knows"; lifecycle stays the single
   * authority on what that realm is allowed to do.
   */
  async catalogRealms(): Promise<string[] | undefined> {
    await this.refresh();
    return this.snapshot && Object.keys(this.snapshot.lifecycle);
  }

  /** The revision this pod is deciding from, and when it read it. `undefined` until a first read. */
  servingRevision(): { revision: number; readAt: number } | undefined {
    return this.snapshot
      ? { revision: this.snapshot.revision, readAt: this.snapshot.readAt }
      : undefined;
  }

  private count(verdict: TenantStateVerdict): TenantStateVerdict {
    tenantStateDecisionsTotal.inc({
      decision: verdict.decision,
      reason: verdict.reason,
    });
    return verdict;
  }

  /**
   * NEVER THROWS. A control-plane outage costs freshness, never a customer's sign-in.
   *
   * THE `inFlight` CHECK COMES FIRST AND THE ORDER IS THE WHOLE CORRECTNESS OF THIS METHOD. It used
   * to test the window first, which meant the FIRST caller advanced `nextReadAt` and started the
   * read, and every request racing it then failed the window test and returned WITHOUT AWAITING it.
   * On a cold pod those requests saw no snapshot at all, got `unresolved`, and were served — so a
   * suspended tenant could produce the burst that defeated the check, with no tenancy outage
   * required and no exotic timing: this cell scales each gateway group to six replicas, and every
   * new pod starts cold. The old comment claimed concurrent misses were joined. They were not.
   */
  private async refresh(now: number = Date.now()): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (now < this.nextReadAt) return;

    this.nextReadAt = now + CATALOG_TTL_MS;
    const pending = (async () => {
      try {
        this.adopt(await this.read());
      } catch (error) {
        this.refuse(
          'unreachable',
          error instanceof Error ? error.message : String(error),
        );
      } finally {
        this.inFlight = undefined;
      }
    })();
    this.inFlight = pending;
    return pending;
  }

  private adopt(reply: unknown): void {
    if (reply === null || reply === undefined) {
      // Tenancy has published nothing yet. Passed through as "keep the fallback you booted with",
      // which is what the owner's handler documents `null` to mean.
      this.refuse('never_published', 'tenancy has published no catalog yet');
      return;
    }
    const document = reply as {
      revision?: unknown;
      lifecycle?: unknown;
      discovery?: unknown;
      allowlists?: unknown;
    };
    const revision = document.revision;
    if (
      typeof revision !== 'number' ||
      !Number.isSafeInteger(revision) ||
      revision <= 0
    ) {
      // SAFE integer, not merely integer: past 2^53 the increment that orders these documents stops
      // being representable, so `n` and `n + 1` compare equal and the floor below silently stops
      // being a floor. Operationally remote, and one word.
      this.refuse('malformed', 'catalog revision is not a positive integer');
      return;
    }
    const lifecycle = readLifecycleMap(document.lifecycle);
    if (!lifecycle) {
      this.refuse('malformed', 'catalog lifecycle surface is not a string map');
      return;
    }
    if (
      this.snapshot &&
      revision === this.snapshot.revision &&
      sameLifecycle(lifecycle, this.snapshot.lifecycle)
    ) {
      // THE ORDINARY HEALTHY POLL. The publisher re-serves the same revision when nothing has
      // changed, so without this branch every successful read after the first was recorded as
      // `stale_revision` — a warning line and a catalog-read-failure increment, forever. Enforcement
      // was unaffected and the operational signal was permanently false, which is the shape that
      // teaches an operator to ignore a real alert.
      this.snapshot = { ...this.snapshot, readAt: Date.now() };
      return;
    }
    if (this.snapshot && revision <= this.snapshot.revision) {
      // An older OR EQUAL document must never replace the one being served. Older is the ordinary
      // case — two tenancy replicas mid-publish — and adopting it would resurrect a suspended
      // customer. Equal is the case that was open: the publisher's compare-and-set makes one
      // revision mean one content on the normal path, but a restore, a manual correction or a
      // faulty producer can re-issue a revision with different content, and `<` accepted it.
      //
      // KNOWN CEILING, WRITTEN DOWN RATHER THAN LEFT TO BE FOUND: a database restore that RESETS the
      // counter below what this pod is already serving leaves this pod on its old snapshot until the
      // counter climbs past it. If that snapshot says ACTIVE, a suspension published at the reset
      // revision is not enforced on this pod. A monotonic floor cannot distinguish a rollback from a
      // reset without an epoch on the document, and the document has no epoch. The floor is still
      // right — dropping it to fix the reset would reopen the far more likely replica race — so the
      // recovery is operational: restart the gateway pods after a control-plane restore.
      // ponytail: floor only. Add `epoch` to the projection if a restore ever actually happens.
      this.refuse('stale_revision', `refused revision ${revision}`);
      return;
    }
    // A DISCOVERY SURFACE THIS POD CANNOT READ DOES NOT REFUSE THE DOCUMENT, and the asymmetry with
    // `lifecycle` above is deliberate. Lifecycle decides whether a suspended customer is refused, so
    // an unreadable one must not be adopted at all. Discovery only decides which realms login search
    // covers; refusing the whole document for it would take suspension enforcement down as a side
    // effect of a defect in an unrelated surface. It is counted, so it is visible rather than quiet,
    // and `undefined` makes discovery answer "could not check" instead of "no such workspace".
    const discoveryTenants = readSignInEligibleTenants(
      document.discovery,
      document.allowlists,
    );
    if (!discoveryTenants) {
      this.refuse(
        'discovery_unreadable',
        'catalog discovery or allowlist surface is not the shape the contract promises',
      );
    }
    this.snapshot = {
      revision,
      lifecycle,
      discoveryTenants,
      readAt: Date.now(),
    };
  }

  private refuse(reason: string, detail: string): void {
    tenantStateCatalogReadFailuresTotal.inc({ reason });
    logger.warn(
      JSON.stringify({
        event: 'tenant_state_catalog_read_refused',
        reason,
        detail,
        servingRevision: this.snapshot?.revision,
      }),
    );
  }
}

/**
 * ONE INSTANCE PER POD, and it is a module singleton rather than a Nest provider on purpose.
 * `OidcGuard` is an `APP_GUARD` on `AppModule` and `MobileAuthService` is a provider of
 * `ApiDomainModule`; a class provided in both places gives the pod two independent caches, which is
 * the exact defect `app.module.ts` records against `MtlsCertificateStatusService` ("a subject
 * refused on one request path stayed admitted on the other"). The guard already imports
 * `consumeWsTicket` from a module singleton for the same reason.
 *
 * Tests spy on `verdictFor`; the cache's own tests construct `TenantStateCache` with a fake read.
 */
export const tenantState = new TenantStateCache();

/**
 * The one refusal, written once so both doors answer identically.
 *
 * `tenant_suspended` is the stable code Surface 6 of the catalog projection specifies, and it is
 * the code a client branches on — the sentence is for a human and may be translated, the code may
 * not. 403 rather than 401: the credential is genuine and re-authenticating changes nothing, which
 * is precisely the difference a mobile client needs in order to stop retrying.
 *
 * IT SAYS "SUSPENDED" FOR EVERY STOPPED STATE, INCLUDING THE DELETION CHAIN, and that is
 * deliberate. Telling an unauthenticated caller that a workspace is mid-deletion rather than
 * suspended is a fact about a customer's account, published to whoever guessed the realm name.
 */
export function tenantSuspendedException(): ForbiddenException {
  return new ForbiddenException({
    code: 'tenant_suspended',
    message: 'This workspace is suspended. Contact your Veyviz operator.',
  });
}

/**
 * Same tenants, same states. Compared on SORTED entries rather than `JSON.stringify` of the object,
 * because two documents that differ only in key order are the same catalog and must not read as a
 * revision that changed underneath us.
 */
function sameLifecycle(
  left: Record<string, string>,
  right: Record<string, string>,
): boolean {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key, index) => rightKeys[index] === key && left[key] === right[key],
  );
}

/**
 * The safe-realm charset every consumer of this document independently enforces
 * (`tenantRealmSchema` in the wire schema, `SAFE_REALM_PATTERN` in the web app). Re-stated here
 * because this pod forwards these realms into a request whose own zod schema would reject a bad
 * one — and a rejected request is a 400 for every caller, not a dropped realm for one.
 */
const SAFE_REALM = /^[A-Za-z0-9._-]+$/;

/**
 * Surface 1 narrowed to surface 5, or `undefined` if either is not the shape the contract promises.
 *
 * TWO SURFACES AND BOTH ARE REQUIRED. Discovery carries the display name; the allowlist decides
 * eligibility. A document whose allowlist names a realm discovery does not carry is INCOHERENT —
 * the projection's own `superRefine` forbids it — and it is refused rather than silently narrowed,
 * for the same all-or-nothing reason a malformed discovery entry is: a roster that quietly lost a
 * realm is a roster discovery believes is complete, and the customer behind the missing realm is
 * told their workspace does not exist.
 */
function readSignInEligibleTenants(
  discovery: unknown,
  allowlists: unknown,
): CatalogDiscoveryTenant[] | undefined {
  const tenants = readDiscoveryTenants(discovery);
  if (!tenants) return undefined;
  const allowed = readKeycloakAllowlist(allowlists);
  if (!allowed) return undefined;

  const eligible = tenants.filter((tenant) => allowed.has(tenant.realm));
  // Every allowlisted realm must have been found. `!==` rather than `<` because the filter above
  // cannot produce more than the allowlist holds, so a mismatch in either direction is a document
  // this pod does not understand.
  return eligible.length === allowed.size ? eligible : undefined;
}

/** Surface 5's `keycloakAllowedTenants`, or `undefined` when it is not a list of safe realms. */
function readKeycloakAllowlist(value: unknown): Set<string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const allowed = (value as { keycloakAllowedTenants?: unknown })
    .keycloakAllowedTenants;
  if (!Array.isArray(allowed)) return undefined;
  const realms = new Set<string>();
  for (const realm of allowed) {
    if (typeof realm !== 'string' || !SAFE_REALM.test(realm)) return undefined;
    realms.add(realm);
  }
  return realms;
}

/**
 * Surface 1, or `undefined` if it is not the shape the contract promises.
 *
 * ALL-OR-NOTHING, never a partial list. Dropping the one malformed entry and keeping the rest would
 * hand discovery a roster it believes is complete, and the customer behind the dropped realm would
 * be told their workspace does not exist. `undefined` says "could not read", which the caller turns
 * into a refusal.
 */
function readDiscoveryTenants(
  value: unknown,
): CatalogDiscoveryTenant[] | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const tenants = (value as { tenants?: unknown }).tenants;
  if (!Array.isArray(tenants)) return undefined;

  const candidates: CatalogDiscoveryTenant[] = [];
  for (const entry of tenants) {
    if (!entry || typeof entry !== 'object') return undefined;
    const { realm, displayName } = entry as {
      realm?: unknown;
      displayName?: unknown;
    };
    if (typeof realm !== 'string' || !SAFE_REALM.test(realm)) return undefined;
    if (typeof displayName !== 'string' || !displayName.trim())
      return undefined;
    candidates.push({ realm, displayName });
  }
  return candidates;
}

function readLifecycleMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  const lifecycle: Record<string, string> = {};
  for (const [realm, state] of entries) {
    if (typeof state !== 'string') return undefined;
    lifecycle[realm] = state;
  }
  return lifecycle;
}
