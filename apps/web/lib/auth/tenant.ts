type TenantResolutionInput = {
  queryTenant?: string | null | undefined;
  headerTenant?: string | null | undefined;
  cookieTenant?: string | null | undefined;
};

export function resolveStaticTenant(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const candidate =
    env.NEXT_PUBLIC_DEFAULT_TENANT ?? env.KEYCLOAK_DEFAULT_TENANT ?? env.KEYCLOAK_REALM;
  const normalized = candidate?.trim();
  return normalized ? normalized : null;
}

function resolveAllowedTenants(env: Record<string, string | undefined> = process.env): Set<string> {
  const raw = env.KEYCLOAK_ALLOWED_TENANTS ?? env.NEXT_PUBLIC_ALLOWED_TENANTS ?? '';
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

function normalizeTenant(value: string | null | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

/**
 * The realm a Veyviz operator signs in to, or null when the console is switched off.
 *
 * Deliberately a second copy of `lib/platform/operator-portal.ts`'s reader rather than an import.
 * That module pulls `zod` and the whole tenant-inventory schema, and this one sits in the auth leaf
 * every single request goes through — the bundle cost is not worth the DRY. `tenant.spec.ts`
 * asserts the two answer identically for the same inputs, which is the arrangement
 * `operator-portal.ts` already documents for its own restated list.
 *
 * `trim()` only, never `toLowerCase()`: a Keycloak realm name is a case-sensitive identifier, and
 * folding here would admit `Veyviz-Operators` alongside `veyviz-operators` — both creatable — on
 * one configured value. Widening is the wrong default for the highest-privilege name in the system.
 * `services/iam` and `PlatformRealmGuard` both make the same choice, and all three must agree or an
 * operator is admitted by one and refused by another.
 */
export function platformOperatorRealm(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const configured = env.PLATFORM_OPERATOR_REALM?.trim();
  if (!configured) return null;
  // URL-SAFE OR NOTHING, matching what the gateway does with the same value. This realm reaches
  // UNESCAPED interpolation in `lib/auth/keycloak.ts` — the issuer, the `.well-known` discovery
  // URL and the authorization URL are all built by string concatenation — so a malformed value
  // does not merely fail, it sends the browser toward a realm nobody configured.
  //
  // Dropped rather than thrown, deliberately and for the same reason the gateway drops it: a
  // malformed operator realm must refuse the operator, not take customer sign-in down with it.
  // The two halves must agree, because a value web admits and the gateway silently rejects is
  // exactly the drift this whole lane exists to remove.
  return SAFE_REALM_NAME.test(configured) ? configured : null;
}

/** Keycloak realm names, as `OidcGuard.isSafeRealmName` spells the same rule. */
const SAFE_REALM_NAME = /^[A-Za-z0-9._-]+$/u;

/**
 * True only for a session signed in against the configured operator realm.
 *
 * Stamped onto the NextAuth session server-side, where this env is readable, and read by the
 * browser console to keep staff out of the CUSTOMER legal gate (LEGAL-001). It is a UI signal and
 * never an authorisation one: `PlatformRealmGuard` still confines this realm to `/api/platform/**`
 * and IAM still refuses `platform.*` outside it, so the worst a wrong answer can do is render a
 * console whose every call is then refused.
 *
 * `realm !== null` is not defensive — it is the whole fail-closed. `platformOperatorRealm` returns
 * null for an unset, blank or non-URL-safe value, and without this clause the comparison becomes
 * `tenant === null`, so a session carrying no tenant on a cell with no operator console would read
 * as an operator.
 *
 * EXACT EQUALITY, where `isPlatformOperatorTenant` in `lib/platform/operator-portal.ts` trims its
 * argument. That is the one divergence and it is deliberate: strictly stricter can only withhold
 * the exemption and gate the console, never admit somebody the gateway refuses. It is also
 * unreachable rather than merely safe — every branch of `resolveTenantFromRequestState` returns a
 * trimmed value and that is the only thing `token.tenant` is ever set from. Both halves are pinned
 * in `tenant.spec.ts`. Case is NOT folded, for the reason `platformOperatorRealm` states above.
 */
export function isPlatformOperatorSession(
  tenant: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const realm = platformOperatorRealm(env);
  return realm !== null && tenant === realm;
}

/**
 * The realm this request asked for, by the precedence the fence has always used, or null.
 *
 * Extracted so the caller can ask WHICH realm was requested before finding out what the fence did
 * with it — the substitution below is silent by construction, and a caller that cannot see the
 * request cannot tell "you asked for kgf-studio" from "you asked for something we replaced with
 * kgf-studio". Those are the same string and opposite facts.
 */
export function requestedTenant(input: TenantResolutionInput): string | null {
  return (
    normalizeTenant(input.queryTenant) ??
    normalizeTenant(input.cookieTenant) ??
    normalizeTenant(input.headerTenant)
  );
}

/**
 * Is this realm admitted by this pod's own configuration — the customer allowlist, or the operator
 * realm? True means no catalog lookup is needed, which is the common path and costs nothing.
 *
 * The operator realm is admitted here and NOT by being added to KEYCLOAK_ALLOWED_TENANTS, which is
 * the customer catalogue: the rollout validator demands a discovery entry, a workspace catalogue
 * entry, a reports catalogue entry and an operations-ledger config for every name in that list, and
 * signaling reads it too while the public edge routes /signaling past the gateway. Adding it there
 * fails the deploy and widens a customer live-video surface — it was tried and reverted, and a
 * chart test now fails if it comes back.
 *
 * Exact equality against the single configured value. This decides which REALM the request is for;
 * it grants nothing. `isPlatformOperatorTenant` still gates the console, PlatformRealmGuard still
 * gates every /api/platform call, and IAM still refuses platform.* outside this realm.
 */
export function isTenantAdmittedByConfiguration(
  realm: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return resolveAllowedTenants(env).has(realm) || realm === platformOperatorRealm(env);
}

/**
 * Whether the published catalog admits a realm this pod's own configuration does not name.
 *
 * `unavailable` IS NOT `absent`, and keeping them apart is the whole point: an unreadable control
 * plane must not read as "no such workspace". The caller refuses on both, but only one of them is a
 * fact about the realm.
 */
export type CatalogRealmAdmission = 'admitted' | 'absent' | 'unavailable';

/**
 * @param catalogAdmission the published catalog's verdict on `requestedTenant(input)`, for a realm
 * this pod's configuration does not admit. Omitted — the default everywhere except the sign-in door
 * — this function behaves exactly as it did before the catalog existed.
 *
 * WHAT THE `staticTenant` FALLBACK DOES TO A REALM IT DOES NOT ADMIT, stated plainly because it is
 * the defect this parameter exists to close: it SUBSTITUTES. A request for realm `test` came back
 * as `kgf-studio`, so once login discovery started naming catalog realms, a customer administrator
 * was told their workspace had been found and was then sent to a DIFFERENT customer's Keycloak with
 * their own address prefilled as `login_hint`. The fence and discovery have to be fed from the same
 * source; `catalogAdmission` is that source reaching this function.
 *
 * The substitution is LEFT IN PLACE for callers that pass no admission — `app/[locale]/layout.tsx`,
 * which picks a menu configuration. That is a synchronous render path and the cost of a wrong
 * answer there is cosmetic. The sign-in door does not substitute at all: it refuses. See
 * `pages/api/auth/[...nextauth].ts`.
 *
 * `app/api/tenant/route.ts` used to be named here as the second such caller. It was deleted with
 * this line: it echoed the resolved name to nobody — no page, no client, no service worker.
 */
export function resolveTenantFromRequestState(
  input: TenantResolutionInput,
  env: Record<string, string | undefined> = process.env,
  catalogAdmission?: CatalogRealmAdmission,
): string {
  const requestTenant = requestedTenant(input);

  if (
    requestTenant &&
    (isTenantAdmittedByConfiguration(requestTenant, env) || catalogAdmission === 'admitted')
  ) {
    return requestTenant;
  }

  const staticTenant = resolveStaticTenant(env);
  if (staticTenant) {
    return staticTenant;
  }

  if (requestTenant) {
    return requestTenant;
  }

  return 'master';
}
