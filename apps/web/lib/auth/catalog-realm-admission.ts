import { readInternalServiceToken } from '@/lib/auth/secret-env';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import type { CatalogRealmAdmission } from '@/lib/auth/tenant';

/** The same realm charset `tenant-discovery.ts` and the gateway both enforce. */
const SAFE_REALM_PATTERN = /^[A-Za-z0-9._-]+$/u;

/**
 * Does the published catalog admit this realm to sign-in?
 *
 * ASKED OF THE GATEWAY, WHICH IS WHERE THE CATALOG ALREADY LIVES, over the same internal,
 * token-guarded path discovery uses. That is the point of the whole change: discovery and realm
 * admission now have one source, so a realm discovery can name is a realm sign-in will honour.
 * Reading a roster into this pod instead would put a list of every customer this platform serves
 * into the process that answers unauthenticated login POSTs — the gateway answers one realm's
 * verdict and keeps the roster.
 *
 * EVERY FAILURE IS `unavailable`, NEVER `absent`. A missing token, an unreachable gateway, a
 * non-2xx, an unparseable body and an unrecognised shape are all "we could not check", and the
 * caller refuses rather than substituting somebody else's realm. The one thing that yields `absent`
 * is the gateway saying so.
 */
export async function admitRealmFromCatalog(realm: string): Promise<CatalogRealmAdmission> {
  // Refused here rather than at the gateway's zod schema: an unsafe name can only ever be absent
  // from a roster that holds safe names, so the call would be a round trip to learn nothing — and
  // a 400 would arrive as `unavailable`, turning a malformed realm into an apparent outage.
  if (!SAFE_REALM_PATTERN.test(realm)) {
    return 'absent';
  }

  const internalToken = readInternalServiceToken();
  if (!internalToken) {
    return 'unavailable';
  }

  try {
    const response = await fetch(
      `${resolveCoreApiBase()}/api/internal/iam/tenant-realm-admission`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-token': internalToken,
        },
        body: JSON.stringify({ realm }),
        cache: 'no-store',
      },
    );
    if (!response.ok) {
      return 'unavailable';
    }
    const body = (await response.json()) as {
      admitted?: unknown;
      catalogUnavailable?: unknown;
    } | null;
    if (!body || typeof body !== 'object' || body.catalogUnavailable === true) {
      return 'unavailable';
    }
    if (body.admitted === true) return 'admitted';
    if (body.admitted === false) return 'absent';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}
