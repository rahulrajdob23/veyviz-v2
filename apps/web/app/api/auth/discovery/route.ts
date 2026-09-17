import { NextRequest, NextResponse } from 'next/server';
import {
  discoverTenantForEmail,
  listTenantDiscoveryCandidates,
  normalizeDiscoveryEmail,
  parseTenantDiscoveryConfig,
} from '@/lib/auth/tenant-discovery';
import { discoverTenantFromKeycloakUsers } from '@/lib/auth/keycloak-tenant-discovery';
import { platformOperatorRealm } from '@/lib/auth/tenant';
import {
  authRateLimitConfig,
  consumeWebRateLimit,
  nextRequestRateLimitIdentifiers,
} from '@/lib/server/rate-limit';

export const dynamic = 'force-dynamic';

function jsonNoStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('cache-control', 'no-store');
  return response;
}

export async function POST(req: NextRequest) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return jsonNoStore({ error: 'invalid_email' }, { status: 400 });
  }

  const rawEmail =
    payload && typeof payload === 'object' && 'email' in payload
      ? (payload as { email?: unknown }).email
      : undefined;
  const email = normalizeDiscoveryEmail(rawEmail);
  if (!email) {
    return jsonNoStore({ error: 'invalid_email' }, { status: 400 });
  }

  const rateLimitConfig = authRateLimitConfig();
  if (rateLimitConfig.enabled) {
    const rateLimit = await consumeWebRateLimit({
      scope: 'auth',
      identifiers: [...nextRequestRateLimitIdentifiers(req), `email:${email}`],
      limit: rateLimitConfig.limit,
      windowMs: rateLimitConfig.windowMs,
    });
    if (!rateLimit.allowed) {
      const response = jsonNoStore({ error: 'Too Many Requests' }, { status: 429 });
      if (rateLimit.retryAfterSeconds) {
        response.headers.set('Retry-After', String(rateLimit.retryAfterSeconds));
      }
      response.headers.set('X-RateLimit-Limit', String(rateLimit.limit));
      response.headers.set('X-RateLimit-Remaining', String(rateLimit.remaining));
      return response;
    }
  }

  const operator = await discoverOperatorRealm(email);
  if (operator.outcome === 'operator') {
    return jsonNoStore({ status: 'single' as const, tenant: operator.tenant });
  }
  if (operator.outcome === 'unavailable') {
    // AN UNREADABLE ANSWER IS UNRESOLVED, NEVER A NEGATIVE. Continuing to customer discovery here
    // would answer a question we could not read: a staff address that also exists in a customer
    // realm resolves to the customer, so the operator types their password into a customer realm's
    // Keycloak and the console they were reaching for is unreachable — silently, and only while
    // the operator lookup is having a bad day.
    //
    // 503 rather than a distinct 200 status because `login-redirect-client.tsx` treats EVERY body
    // it does not recognise as workspaceNotFound — so a new status would render as "We could not
    // find a workspace for that email", which is the exact false negative this branch exists to
    // stop. A refusal cannot be mistaken for an answer, and it is visible to monitoring where a
    // 200 is not. The client now carries a 503 branch of its own and says "Secure sign-in could
    // not be started", so it no longer blames the address for an outage of ours.
    return jsonNoStore({ error: 'discovery_unavailable' }, { status: 503 });
  }

  const config = parseTenantDiscoveryConfig(process.env.TENANT_DISCOVERY_CONFIG_JSON);
  const result = discoverTenantForEmail(email, config, process.env.KEYCLOAK_ALLOWED_TENANTS);
  if (result.status !== 'none') {
    return jsonNoStore(result);
  }

  // `includeCatalogTenants` is what makes a provisioned customer findable. The static config above
  // is four realms somebody typed into a Helm value; every realm provisioning has created since —
  // and every one it creates from now on — exists only in the catalog tenancy publishes, so without
  // this flag a customer administrator whose workspace was built by the product is told no such
  // workspace exists while `/en/login?tenant=<slug>` works perfectly.
  const keycloakResult = await discoverTenantFromKeycloakUsers(
    email,
    listTenantDiscoveryCandidates(config, process.env.KEYCLOAK_ALLOWED_TENANTS),
    { includeCatalogTenants: true },
  );

  // COULD NOT CHECK IS NOT NO — the same rule as the operator branch above, applied to the realm
  // SET rather than to one realm's answer. A `none` reached without the published catalog is "not
  // found among the realms we managed to ask about", and printing that as "we could not find a
  // workspace for that email" tells a paying customer their workspace does not exist because our
  // control plane was unreadable. A POSITIVE answer still stands: the catalog could only have added
  // realms to the search, so a realm that already matched is still theirs.
  //
  // `degraded` is deliberately NOT treated this way here. It has a settled contract on this path
  // (200 with an unchanged body, pinned by its own regression guard) and reversing that is a
  // decision about a different failure, taken in a different lane. Recorded rather than quietly
  // widened.
  if (keycloakResult?.catalogUnavailable && keycloakResult.status === 'none') {
    console.warn('[auth-discovery] tenant catalog unavailable; refusing rather than guessing');
    return jsonNoStore({ error: 'discovery_unavailable' }, { status: 503 });
  }

  if (keycloakResult) {
    // `degraded` and `catalogUnavailable` exist for the classifications above and nowhere else. The
    // customer path answers an unauthenticated caller, so its body stays exactly the shape it was
    // before either flag existed.
    const body = { ...keycloakResult };
    delete body.degraded;
    delete body.catalogUnavailable;
    return jsonNoStore(body);
  }

  return jsonNoStore(result);
}

type OperatorLookup =
  /** The lookup answered, and this address is an operator. */
  | { outcome: 'operator'; tenant: { realm: string; displayName: string } }
  /** The lookup answered, and this address is not an operator — or this cell has no console. */
  | { outcome: 'absent' }
  /** The lookup could not answer. NOT a negative. */
  | { outcome: 'unavailable' };

/**
 * The operator realm, asked FIRST and asked ALONE.
 *
 * ALONE, because the candidate list handed to the customer lookup below is the only membership
 * fence between an unauthenticated POST and a Keycloak directory search — `services/iam`'s
 * discovery handler validates the SHAPE of that list and nothing else. Appending the operator realm
 * there would let one answer carry both realms, i.e. a `multiple` picker printing the operator
 * realm's name on a public login screen. A separate one-element call cannot merge.
 *
 * FIRST, because otherwise a staff address that also exists in a customer realm resolves to the
 * customer: the operator's password is then typed into a customer realm's Keycloak with their email
 * prefilled, and the console they were reaching for is unreachable. Nobody has measured whether
 * that collision exists on the cell; asking first means nobody has to.
 *
 * The answer is rebuilt from the CONFIGURED realm rather than echoed from upstream, so no upstream
 * answer can name a realm this cell did not configure. The realm enters no catalogue, no allowlist
 * and no picker — `listTenantDiscoveryCandidates` below is untouched.
 *
 * THE COST OF ASKING FIRST, kept deliberately: one Keycloak admin search per login attempt on a
 * cell that HAS a console, including for addresses the static config alone used to resolve. Asking
 * only after the static config misses would be cheaper and would reverse the paragraph above — a
 * dual-role address would resolve to the customer. The cost is bounded by this route's own auth
 * rate limiter (20 attempts / 60 s per IP AND per email, `DEFAULT_AUTH_RATE_LIMIT`), which runs
 * before this function; and it is exactly zero on a cell with `PLATFORM_OPERATOR_REALM` unset,
 * because no request is made at all.
 */
async function discoverOperatorRealm(email: string): Promise<OperatorLookup> {
  const realm = platformOperatorRealm(process.env);
  if (!realm) {
    // No console configured. Not an outage — nobody can be an operator here.
    return { outcome: 'absent' };
  }

  const result = await discoverTenantFromKeycloakUsers(email, [{ realm, displayName: realm }]);
  if (result?.degraded) {
    // Upstream could not read every realm it was asked about, so `none` here means "we did not
    // find out", not "not an operator". Checked BEFORE the status, because the shape it arrives in
    // is the shape of a negative.
    console.warn('[auth-discovery] operator realm lookup degraded; refusing rather than guessing');
    return { outcome: 'unavailable' };
  }
  if (result?.status === 'none') {
    return { outcome: 'absent' };
  }
  if (result?.status === 'single' && result.tenant.realm === realm) {
    return { outcome: 'operator', tenant: { realm, displayName: realm } };
  }

  // Everything else is UNREADABLE, not negative:
  //   `null`     — lookup switched off, no internal service token, upstream unreachable or !ok.
  //   any other  — an answer naming a realm nobody asked about, or a `multiple` built out of
  //                realms that were never candidates. Upstream is not answering this question.
  //
  // The fourth case — `services/iam` answering `{status:'none', degraded:true}` because Keycloak
  // refused to answer for the realm — is caught by the `degraded` check at the top of this
  // function. It used to be stripped by `lib/auth/keycloak-tenant-discovery.ts` and land here as a
  // plain `none`, i.e. an outage classified as "not an operator".
  console.warn('[auth-discovery] operator realm lookup unavailable; refusing rather than guessing');
  return { outcome: 'unavailable' };
}
