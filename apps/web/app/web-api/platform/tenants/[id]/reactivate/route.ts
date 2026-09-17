import { type NextRequest, type NextResponse } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import { handleTenantLifecycleAction } from '@/app/web-api/platform/_upstream';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/reactivate` — undo a suspension (playbook § 5.3).
 *
 * Shares its whole handler with suspend; see `handleTenantLifecycleAction`, which also records that
 * the upstream contract is assumed rather than merged.
 *
 * A separate route from suspend rather than one route with a direction flag, because they are
 * separate acts with separate audit records — and because a flag makes "suspend" reachable from a
 * request that meant "reactivate" by flipping one character.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);
  const { id } = await ctx.params;
  return handleTenantLifecycleAction(req, id, 'reactivate', rid);
}
