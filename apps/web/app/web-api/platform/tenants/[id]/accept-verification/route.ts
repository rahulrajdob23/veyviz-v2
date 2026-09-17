import { type NextRequest, type NextResponse } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import { handleTenantLifecycleAction } from '@/app/web-api/platform/_upstream';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/accept-verification` — the only door out of a parked verification.
 *
 * THIS IS THE ROUTE THE ONE LIVE CUSTOMER ON THE CELL NEEDS. Measured: `manga` is `VERIFYING` with its
 * operation `WAITING_CONFIGURATION` at `verify`, re-driven every thirty seconds, costing no attempt, for
 * ever. Retry refuses a parked operation by design and deletion is not a fix, so before this route
 * existed the console's only honest sentence was "wait" — about a customer that will never move. No
 * customer has ever reached `ACTIVE`.
 *
 * A REASON IS REQUIRED AND NO IDEMPOTENCY KEY IS ACCEPTED, and both are the owner's rules rather than
 * this file's. The reason is required because this command records a customer as good on a human's word
 * instead of on a machine check, so the word IS the record; the key is refused because the command opens
 * no operation, it settles the one already on the tenant. `platformActionBodySchemas` carries both, and a
 * body with a key is a 400 here rather than a 400 one hop later.
 *
 * IT IS AN ACCEPTANCE, NOT A PASS, and the console must never render it as one. The step is stamped
 * `verification_accepted_by_operator` with no evidence reference, because nothing answered — and the
 * timeline has its own sentence for that code in both locales.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);
  const { id } = await ctx.params;
  return handleTenantLifecycleAction(req, id, 'accept-verification', rid);
}
