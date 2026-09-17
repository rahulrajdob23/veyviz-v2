import { type NextRequest, type NextResponse } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import { handleTenantLifecycleAction } from '@/app/web-api/platform/_upstream';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/retry` — try a failed setup again.
 *
 * The owner's words: "There is no retry button and no delete button. Both need building." Three
 * customers on the cell are `PROVISIONING_FAILED` with their attempt budget spent, and the engine's
 * claim query never selects a `FAILED` operation, so nothing moves them without a new command.
 *
 * `PROVISIONING_FAILED -> PROVISIONING` is already a legal edge in the owner's own lifecycle table, so
 * this asks for a transition rather than proposing a state. The whole handler is shared with the
 * other lifecycle actions — see `handleTenantLifecycleAction`, which validates each action's body
 * against the merged upstream contract.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);
  const { id } = await ctx.params;
  return handleTenantLifecycleAction(req, id, 'retry', rid);
}
