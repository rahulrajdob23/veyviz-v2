import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  callGateway,
  isHiddenFromPlatformArea,
  jsonResponse,
  notFound,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { guardMutationRequest, hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import {
  platformOperationAcceptedSchema,
  platformTenantCreateSchema,
  platformTenantInventorySchema,
} from '@/lib/platform/operator-portal';

export const dynamic = 'force-dynamic';

const UPSTREAM_PATH = 'platform/tenants';
const READ_FAILURE = 'Upstream platform inventory request failed';
const WRITE_FAILURE = 'Upstream platform tenant create failed';

/**
 * `GET /web-api/platform/tenants` — the operator inventory (pack 02 WI-3).
 *
 * The browser never calls `services/tenancy`: this route is the only path, and it goes through the
 * API Gateway, which validates the operator's `platform.tenants.view` permission (WI-4) and fans
 * out `tenancy.tenant.list` over internal RPC.
 *
 * The body is re-projected through `platformTenantInventorySchema` rather than relayed verbatim:
 * relaying would make the payload discipline a property of whatever the gateway happens to send,
 * and this is the boundary the browser is on the other side of.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const rid = requestId(req);

  // WHO YOU ARE IS DECIDED BEFORE WHAT YOU SENT IS INSPECTED, on all four handlers in this area.
  // A customer-realm session that names `?access_token=` must meet the same 404 as one that names
  // nothing: a 400 for a malformed request is an answer only a route that EXISTS can give, and the
  // whole posture of this area (pack 02 WI-3) is that it does not exist for them.
  const operator = await requirePlatformOperator(req, rid);
  if (operator instanceof NextResponse) {
    return operator;
  }

  if (hasForbiddenQueryParams(req.nextUrl.searchParams)) {
    return jsonResponse({ error: 'query token parameters are not allowed' }, 400, rid);
  }

  const result = await callGateway(operator.accessToken, rid, {
    path: UPSTREAM_PATH,
    method: 'GET',
    okStatus: 200,
  });

  // An operator who signed in but was never granted `platform.tenants.view` is refused, not
  // hidden from: they already know the console exists.
  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  // A read has no actionable 4xx. "No such inventory" is not an answer an operator can act on, so
  // it is a failed read like any other — never an empty cell.
  if (result.kind !== 'ok') {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  const inventory = platformTenantInventorySchema.safeParse(result.payload);
  if (!inventory.success) {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  return jsonResponse(inventory.data, 200, rid);
}

/**
 * `POST /web-api/platform/tenants` — create a customer (register T2-1, playbook § 1).
 *
 * 202, not 201, and that is the contract rather than a preference: `tenancy.tenant.create` mints
 * an aggregate and enqueues an operation. Nothing is provisioned by the time this answers, so the
 * console gets an operation id and follows it.
 *
 * The body is validated HERE and not merely forwarded, for two reasons that are not the same one.
 * `.strict()` refuses a browser that named `actorId` or `tenantId` — the acting operator comes
 * from the verified session at the gateway, and a caller that believed it set one and was quietly
 * overridden is the defect class this repo keeps paying for. And the bounds are the owner's own:
 * `services/tenancy` claims the caller's idempotency key on its FIRST WRITE, so a value it refuses
 * one write later leaves that key durably poisoned. Refusing here costs nothing.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const rid = requestId(req);

  // Three steps, in this order, and the order is the whole point.
  //
  // The realm is classified first so that a customer-realm session meets 404 rather than a 403 that
  // would tell them this route is there to be defended — but that classification only READS the
  // session cookie. The CSRF guard runs next. Only then does the mutable half of authentication run,
  // so a request driven from somebody else's page cannot spend an operator's rate limit or extend
  // their session on its way to being refused.
  if (await isHiddenFromPlatformArea(req)) {
    return notFound(rid);
  }

  const blocked = await guardMutationRequest(req);
  if (blocked) {
    blocked.headers.set('x-request-id', rid);
    return blocked;
  }

  const operator = await requirePlatformOperator(req, rid);
  if (operator instanceof NextResponse) {
    return operator;
  }

  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const create = platformTenantCreateSchema.safeParse(body);
  if (!create.success) {
    // No issue list crosses back. A zod path names our own field spelling, and the console asks
    // the same questions before it sends — a body that fails here is a bug, not an operator error.
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const result = await callGateway(operator.accessToken, rid, {
    path: UPSTREAM_PATH,
    method: 'POST',
    okStatus: 202,
    body: JSON.stringify(create.data),
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind === 'rejected') {
    // A create cannot legitimately 404 — the route either exists on this gateway or it does not,
    // and that is a deployment fault rather than something the operator typed.
    if (result.status === 404) {
      return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
    }
    return jsonResponse(result.detail ? { detail: result.detail } : {}, result.status, rid);
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  const accepted = platformOperationAcceptedSchema.safeParse(result.payload);
  if (!accepted.success) {
    // An "accepted" answer with no operation id is not an acceptance: the console would have
    // nothing to follow, and a customer would sit in the list with no way to learn what happened.
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  return jsonResponse(accepted.data, 202, rid);
}
