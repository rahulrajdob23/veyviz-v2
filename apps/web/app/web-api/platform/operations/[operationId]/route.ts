import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  callGateway,
  jsonResponse,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { platformOperationSchema } from '@/lib/platform/operator-portal';

export const dynamic = 'force-dynamic';

const READ_FAILURE = 'Upstream platform operation request failed';

/**
 * Bounded and non-blank, and deliberately NOT pinned to a UUID — the same choice, for the same
 * reason, that the gateway's `PlatformOperationParamsSchema` makes: no shared contract declares an
 * operation-id grammar, so a regex here would be inventing a rule about somebody else's
 * identifier. The bound is the part that is genuinely ours; it stops an unbounded caller-controlled
 * string being pasted into a URL path.
 */
const OPERATION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

type RouteContext = { params: Promise<{ operationId: string }> };

/**
 * `GET /web-api/platform/operations/:operationId` — why a customer is still being set up.
 *
 * This is the read behind the honest list state the operator playbook (§ 13) requires: a tenant
 * parked on this deployment's own configuration must show as *Waiting (needs operator attention)*
 * and never as an indefinite "provisioning" spinner. The tenant aggregate cannot say that — a
 * parked operation leaves `lifecycleState` at `PROVISIONING` — so the operation record is the only
 * place the truth lives.
 *
 * Gated on `platform.tenants.view` at the gateway, the same permission as the inventory: an
 * operator who can list tenants but could not learn why one is stuck would be holding half a
 * console.
 */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);

  // Realm first, then request shape. Answering 400 to a caller this area is meant to be invisible
  // to tells them the route is there to be malformed.
  const operator = await requirePlatformOperator(req, rid);
  if (operator instanceof NextResponse) {
    return operator;
  }

  if (hasForbiddenQueryParams(req.nextUrl.searchParams)) {
    return jsonResponse({ error: 'query token parameters are not allowed' }, 400, rid);
  }

  const { operationId } = await ctx.params;
  if (!OPERATION_ID_PATTERN.test(operationId)) {
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const result = await callGateway(operator.accessToken, rid, {
    path: `platform/operations/${operationId}`,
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
  // `stepResults` is required, so an operation with no timeline is a failed read rather than a
  // customer whose provisioning has silently done nothing.
  const operation = platformOperationSchema.safeParse(result.payload);
  if (!operation.success) {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  return jsonResponse(operation.data, 200, rid);
}
