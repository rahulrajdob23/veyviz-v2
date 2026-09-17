import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { NextRequest } from 'next/server';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { isPlatformOperatorTenant } from '@/lib/platform/operator-portal';

/**
 * Server-side realm fence for `/platform/**`. Call it first in every page under that area.
 *
 * Kept out of `operator-portal.ts` on purpose: that module is reached by a client component, and
 * `next/headers` is server-only. The dependency runs one way — page → this → operator-portal —
 * and `operator-portal.spec.ts` walks the require graph to keep it that way.
 *
 * Why the page needs its own check when `/web-api/platform/**` already has one: fencing only the
 * API still serves the console shell, its copy and its layout to a customer-realm session, which
 * answers "does Veyviz run a cross-tenant console?" without a single API call — and would leave
 * the answer resting on whichever status the BFF happened to return first (a login redirect, a
 * 400 on a stray query parameter, a 401, a 503 from the auth service) rather than on the realm.
 *
 * The tenant comes from `readNextAuthToken`, which verifies the signed next-auth cookie. It is
 * deliberately not `resolveTenantFromRequestState` and not the `vv_tenant` cookie or the
 * `x-veyviz-tenant` header the middleware also consults for locale and login hints: those are
 * client-settable, and this is an authorization decision.
 *
 * A server component has no `NextRequest`, so one is built from the inbound headers. That is all
 * the reader needs — it takes cookies off the `cookie` header.
 *
 * `notFound()` throws, so this returns `never` on refusal; nothing after the call runs.
 */
export async function requirePlatformOperatorSession(): Promise<void> {
  const headerStore = await headers();
  const token = await readNextAuthToken(
    new NextRequest('https://veyviz.internal/platform', { headers: headerStore }),
  );
  const sessionTenant = typeof token?.tenant === 'string' ? token.tenant : null;

  if (!isPlatformOperatorTenant(sessionTenant)) {
    notFound();
  }
}
