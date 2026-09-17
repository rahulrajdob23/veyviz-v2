import { type NextRequest, type NextResponse } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import { handleTenantLifecycleAction } from '@/app/web-api/platform/_upstream';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/suspend` — stop a customer for abuse (playbook § 5).
 *
 * The whole handler is shared with reactivate: the two differ by one path segment and nothing else,
 * and a second hand-written copy is a second place for the CSRF guard or the realm check to go
 * missing. See `handleTenantLifecycleAction`, which also records that the upstream contract is
 * assumed rather than merged.
 *
 * Not the same act as a billing stop, and deliberately a different route and a different record:
 * "auditors and customers see the difference" (playbook § 5.3).
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);
  const { id } = await ctx.params;
  return handleTenantLifecycleAction(req, id, 'suspend', rid);
}
