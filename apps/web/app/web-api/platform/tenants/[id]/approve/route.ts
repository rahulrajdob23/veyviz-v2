import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  TENANT_ID_PATTERN,
  callGateway,
  isHiddenFromPlatformArea,
  jsonResponse,
  notFound,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { platformTenantSummarySchema } from '@/lib/platform/operator-portal';

export const dynamic = 'force-dynamic';

const WRITE_FAILURE = 'Upstream platform tenant approval failed';

// The id grammar moved to `_upstream.ts` when the third and fourth routes needed the same check.
// One copy, so a future route cannot ship without it.

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/approve` — the operator authorises a provision
 * (register T2-1, playbook § 1 step 3).
 *
 * 200, not 202: unlike create, the thing has already happened by the time the owner replies —
 * `approvedBy` is written before it answers. The gateway mints a signed operator assertion bound
 * to this id and to a HUMAN principal; nothing about that is this route's business except that it
 * carries the operator's own session and never a machine identity.
 *
 * No request body. The gateway takes the approver from the verified session, and a body here could
 * only ever be a caller trying to name somebody else.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);

  // Realm, then CSRF, then the mutable half of authentication — see the create route. A
  // customer-realm session must not be able to tell a cross-site 403 from a plain 404 here (that
  // difference is a map of which routes exist), and the classification that decides it reads the
  // session cookie without spending or extending anything.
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

  const { id } = await ctx.params;
  if (!TENANT_ID_PATTERN.test(id)) {
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const result = await callGateway(operator.accessToken, rid, {
    path: `platform/tenants/${id}/approve`,
    method: 'POST',
    okStatus: 200,
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind === 'rejected') {
    // A 404 from the owner means the tenant is gone since the list was read. It is reported as a
    // CONFLICT rather than relayed as a 404, because on this area a 404 means "no such console for
    // you" — the realm refusal — and an operator staring at a row must not be told the console
    // does not exist. What is stale is their list, and that is what a conflict says.
    const status = result.status === 404 ? 409 : result.status;
    return jsonResponse(result.detail ? { detail: result.detail } : {}, status, rid);
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  // Re-projected through the inventory row schema, not relayed: the approval answer is the whole
  // tenant aggregate, which carries `createdBy`, `supportAccessPolicy` and `retentionPolicy` — all
  // of them outside what pack 02 WI-3 lets cross to a browser.
  const tenant = platformTenantSummarySchema.safeParse(result.payload);
  if (!tenant.success) {
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  return jsonResponse(tenant.data, 200, rid);
}
