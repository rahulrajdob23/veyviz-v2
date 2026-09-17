import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  TENANT_ID_PATTERN,
  callGateway,
  jsonResponse,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { platformTenantSummarySchema } from '@/lib/platform/operator-portal';

export const dynamic = 'force-dynamic';

const READ_FAILURE = 'Upstream platform tenant request failed';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `GET /web-api/platform/tenants/:id` — one customer, for the detail screen.
 *
 * The gateway route behind it has been merged since the control-plane lane
 * (`platform-tenants.controller.ts#getTenant`); this is the BFF half that was missing, and it is
 * gated on the same `platform.tenants.view` permission as the inventory.
 *
 * Re-projected through the INVENTORY ROW schema, never relayed. `tenancy.tenant.get` answers with
 * the whole aggregate — `createdBy`, `approvedBy`, `supportAccessPolicy`, `retentionPolicy` — and
 * pack 02 WI-3's payload discipline is a property of this boundary rather than of whatever the
 * gateway happens to send.
 *
 * A 404 FROM THE OWNER BECOMES A 410, and that is the one interesting line in this file. On this
 * area a 404 is the realm refusal, so relaying it would tell an operator who mistyped a customer
 * id that the whole console had been taken away from them. 410 says the thing that is actually
 * true: that id names nobody.
 */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);

  // WHO YOU ARE IS DECIDED BEFORE WHAT YOU SENT IS INSPECTED. A customer-realm session that names
  // `?access_token=` must meet the same 404 as one that names nothing: a 400 for a malformed
  // request is an answer only a route that EXISTS can give.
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
    path: `platform/tenants/${id}`,
    method: 'GET',
    okStatus: 200,
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind === 'rejected') {
    if (result.status === 404) {
      return jsonResponse({ error: 'Gone' }, 410, rid);
    }
    // A read has no other actionable 4xx: the id was already checked against the grammar, so a 400
    // or a 409 from upstream is a fault on our side of the wire rather than something an operator
    // typed. Never an empty customer.
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  const tenant = platformTenantSummarySchema.safeParse(result.payload);
  if (!tenant.success) {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  return jsonResponse(tenant.data, 200, rid);
}
