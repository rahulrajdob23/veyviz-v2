import { readInternalServiceToken } from '@/lib/auth/secret-env';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import type { TenantDiscoveryMatch, TenantDiscoveryResult } from '@/lib/auth/tenant-discovery';

/**
 * A discovery answer plus the one thing the answer alone cannot say: whether upstream could
 * actually read every realm it was asked about.
 *
 * `services/iam` answers `{status:'none', degraded:true}` when Keycloak refused to answer for a
 * realm — a realm it could not read is UNKNOWN, not a non-match. Dropped here, that arrives at a
 * caller wearing the exact shape of "this address is not enrolled", so an outage reads as a
 * negative. Optional on purpose: a healthy answer must not grow a field, because the customer path
 * returns this object verbatim to an unauthenticated caller.
 *
 * `reason` is deliberately NOT carried. Nothing consumes it, and the only use anyone would find for
 * it is printing upstream-controlled text into our logs.
 */
export type InternalDiscoveryResult = TenantDiscoveryResult & {
  degraded?: boolean;
  /**
   * The gateway could not establish which realms to search — the published catalog was unreadable,
   * or it holds more realms than one attempt may search. A DIFFERENT FACT FROM `degraded`, which
   * means a realm we did ask about would not answer, and kept separate because the customer path has
   * a settled 200/`none` contract for `degraded` (see the regression guard in `route.spec.ts`) and
   * this one must refuse.
   */
  catalogUnavailable?: boolean;
};

export async function discoverTenantFromKeycloakUsers(
  email: string,
  tenants: TenantDiscoveryMatch[],
  options: { includeCatalogTenants?: boolean } = {},
): Promise<InternalDiscoveryResult | null> {
  const includeCatalogTenants = options.includeCatalogTenants === true;
  // AN EMPTY STATIC LIST IS NO LONGER A REASON TO SKIP THE CALL. It used to be the only list there
  // was, so an empty one meant there was nothing to search. With the published catalog behind the
  // flag, a cell that configures no tenants by hand — which is every cell provisioning creates — has
  // its whole customer list on the far side of this request.
  if (!keycloakLookupEnabled() || (tenants.length === 0 && !includeCatalogTenants)) {
    return null;
  }
  const internalToken = readInternalServiceToken();
  if (!internalToken) {
    return null;
  }

  try {
    const response = await fetch(`${resolveCoreApiBase()}/api/internal/iam/tenant-discovery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-token': internalToken,
      },
      body: JSON.stringify({
        email,
        tenants,
        ...(includeCatalogTenants ? { includeCatalogTenants: true } : {}),
      }),
      cache: 'no-store',
    });
    if (!response.ok) {
      return unreachable(includeCatalogTenants);
    }
    return normalizeInternalDiscoveryResult(await response.json());
  } catch {
    return unreachable(includeCatalogTenants);
  }
}

/**
 * A request that was SENT and did not come back.
 *
 * `null` used to be the answer for every failure here, and the caller reads `null` as "the lookup
 * did not run" and falls through to the static result — which is `none`. That was survivable while
 * this call only covered the tail of addresses missing from the static email lists. It stopped being
 * survivable when the published catalog moved behind it: a gateway that is rolling, unreachable or
 * erroring now loses EVERY provisioned customer, and each one is told their workspace does not
 * exist.
 *
 * Only reported when the catalog was actually asked for. Without the flag this is the pre-existing
 * path and keeps its pre-existing answer — a cell with the lookup switched off, or one still relying
 * on static configuration alone, must not start refusing sign-ins because of a change it did not opt
 * into.
 */
function unreachable(includeCatalogTenants: boolean): InternalDiscoveryResult | null {
  return includeCatalogTenants ? { status: 'none', catalogUnavailable: true } : null;
}

function keycloakLookupEnabled() {
  return process.env.TENANT_DISCOVERY_KEYCLOAK_LOOKUP_ENABLED !== 'false';
}

/**
 * THE FLAG IS READ BEFORE THE ANSWER IS UNDERSTOOD, and that ordering is the fix.
 *
 * This used to return `null` for every body it did not recognise, and the caller reads `null` as
 * "the lookup did not run" and answers `none`. So three real shapes turned a refusal into a
 * negative: `{catalogUnavailable:true}` with no `status` at all — which is exactly what the gateway
 * builds from `{ ...(result as object), catalogUnavailable: true }` when the RPC answers
 * `undefined` — a status this build does not know, and a `single` whose tenant is malformed. Each
 * one is an unreadable control plane reported to a paying customer as "no such workspace", which is
 * the defect this whole path exists to prevent, reproduced inside it.
 *
 * `degraded` is deliberately NOT given the same treatment. It has a settled 200/`none` contract on
 * the customer path with its own regression guard, and an unrecognisable body carrying only
 * `degraded` still answers `null` exactly as it did before.
 */
function normalizeInternalDiscoveryResult(value: unknown): InternalDiscoveryResult | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const result = value as Partial<InternalDiscoveryResult>;
  const outage = {
    ...(result.degraded === true ? { degraded: true } : {}),
    ...(result.catalogUnavailable === true ? { catalogUnavailable: true } : {}),
  };
  if (result.status === 'none') {
    return { status: 'none', ...outage };
  }
  if (result.status === 'single' && isTenantMatch(result.tenant)) {
    return { status: 'single', tenant: toMatch(result.tenant), ...outage };
  }
  if (result.status === 'multiple' && Array.isArray(result.tenants)) {
    const tenants = result.tenants.filter(isTenantMatch).map(toMatch);
    if (tenants.length === 0) {
      return { status: 'none', ...outage };
    }
    if (tenants.length === 1) {
      return { status: 'single', tenant: tenants[0], ...outage };
    }
    return { status: 'multiple', tenants, ...outage };
  }
  // Unrecognisable. A body that still says the search set was incomplete is a REFUSAL we failed to
  // parse, never a "not found" — so the flag survives the parse failure and the caller refuses.
  return outage.catalogUnavailable ? { status: 'none', ...outage } : null;
}

/**
 * REBUILT, never passed through. `isTenantMatch` below only checks that `realm` and `displayName`
 * are strings, so anything else upstream attached used to ride out of `/api/auth/discovery` — a
 * public, unauthenticated endpoint. `services/iam` attaches the user's `role`, so naming a valid
 * customer address disclosed whether that user is an administrator.
 */
function toMatch({ realm, displayName }: TenantDiscoveryMatch): TenantDiscoveryMatch {
  return { realm, displayName };
}

function isTenantMatch(value: unknown): value is TenantDiscoveryMatch {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const match = value as Partial<TenantDiscoveryMatch>;
  return typeof match.realm === 'string' && typeof match.displayName === 'string';
}
