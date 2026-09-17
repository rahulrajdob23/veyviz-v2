import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  TENANT_ID_PATTERN,
  callGateway,
  jsonResponse,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { platformOperationListSchema } from '@/lib/platform/operator-portal';

export const dynamic = 'force-dynamic';

const READ_FAILURE = 'Upstream platform tenant operations request failed';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `GET /web-api/platform/tenants/:id/operations` — this customer's setup records.
 *
 * **THE UPSTREAM ROUTE IS ASSUMED AND IS NOT MERGED YET.** `tenancy.operation.list` with a
 * `forTenantId` filter IS registered in the owner (`tenancy-command.controller.ts`) and IS declared
 * in `libs/contracts`, but no gateway route reaches it — `mtp/l1-tenant-lifecycle` is building
 * `GET /api/platform/tenants/:id/operations` in a worktree this lane cannot see. The envelope
 * assumed is `{ items: [...] }`, which is the one `GET /api/platform/tenants` already uses.
 *
 * WHAT HAPPENS UNTIL IT LANDS, stated rather than left to be discovered: the gateway answers 404
 * for an unknown route, which classifies as `rejected` and falls into the 502 below, and the detail
 * screen says the setup record could not be read. That is a true sentence. It never degrades into
 * an empty timeline, which would read as "this customer's setup has done nothing" — a different
 * and false statement, and the exact class of defect (RCA class 2) this area keeps closing.
 *
 * This is why a 404 from upstream is NOT turned into a 410 here as it is on the tenant read: on
 * that route a 404 is the owner saying the tenant is unknown; on this one, today, it is far more
 * likely to be the gateway saying the route is unknown, and reporting a missing deployment as a
 * purged customer would be worse than reporting it as a failed read.
 */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);

  const operator = await requirePlatformOperator(req, rid);
  if (operator instanceof NextResponse) {
    return operator;
  }

  if (hasForbiddenQueryParams(req.nextUrl.searchParams)) {
    return jsonResponse({ error: 'query token parameters are not allowed' }, 400, rid);
  }

  const { id } = await ctx.params;
  if (!TENANT_ID_PATTERN.test(id)) {
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const result = await callGateway(operator.accessToken, rid, {
    path: `platform/tenants/${id}/operations`,
    method: 'GET',
    okStatus: 200,
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  // Re-projected, never relayed: the operation record carries `actorId`, `idempotencyKey`,
  // `traceId` and `evidenceRefs`, none of which an operator screen has any business painting.
  // `items` is REQUIRED, so a body without it is a failed read rather than a customer whose setup
  // has silently done nothing.
  const operations = platformOperationListSchema.safeParse(result.payload);
  if (!operations.success) {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  return jsonResponse(operations.data, 200, rid);
}
