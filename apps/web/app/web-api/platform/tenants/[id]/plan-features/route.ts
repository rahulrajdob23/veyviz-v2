import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  TENANT_ID_PATTERN,
  callGateway,
  jsonResponse,
  legalGateResponse,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { planFeaturesSchema } from '@/lib/platform/plan-features';

export const dynamic = 'force-dynamic';

const READ_FAILURE = 'Upstream platform plan features request failed';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `GET /web-api/platform/tenants/:id/plan-features` — owner decision D15's Plan & Features read.
 *
 * Gated on the same `platform.tenants.view` as the customer detail read this section renders
 * inside: an operator entitled to open a customer is entitled to see what that customer is entitled
 * to. The split that matters is on the compose route next door, which carries
 * `platform.entitlements.manage`.
 *
 * RE-PARSED THROUGH THE SCREEN'S OWN SCHEMA, never relayed. The owner's payload is the source of
 * truth, and this boundary still states what it will carry: a shape it cannot parse becomes a 502
 * rather than an empty section, because "this customer has no modules" and "we could not read this
 * customer's modules" are different sentences with different remedies.
 *
 * A 404 FROM THE OWNER BECOMES A 410, exactly as on the tenant read beside it. On this area a 404 is
 * the realm refusal, so relaying it would tell an operator who mistyped an id that the console had
 * been taken away from them.
 */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);

  // WHO YOU ARE IS DECIDED BEFORE WHAT YOU SENT IS INSPECTED, the same order as every route in this
  // area: a 400 for a malformed request is an answer only a route that EXISTS can give.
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
    path: `platform/tenants/${id}/plan-features`,
    method: 'GET',
    okStatus: 200,
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind === 'legal') {
    return legalGateResponse(result.payload, rid);
  }
  if (result.kind === 'rejected') {
    if (result.status === 404) {
      return jsonResponse({ error: 'Gone' }, 410, rid);
    }
    // A read has no other actionable 4xx: the id was checked against the grammar before the call, so
    // a 400 or a 409 from upstream is a fault on our side of the wire rather than something an
    // operator typed. Never an empty section.
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  const features = planFeaturesSchema.safeParse(result.payload);
  if (!features.success) {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  return jsonResponse(features.data, 200, rid);
}
