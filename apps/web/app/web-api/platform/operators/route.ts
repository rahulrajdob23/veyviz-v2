import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  callGateway,
  isHiddenFromPlatformArea,
  jsonResponse,
  legalGateResponse,
  notFound,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { guardMutationRequest, hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import {
  platformOperatorInviteSchema,
  platformOperatorInvitedSchema,
  platformStaffListSchema,
} from '@/lib/platform/operator-portal';

export const dynamic = 'force-dynamic';

const UPSTREAM_PATH = 'platform/operators';
const READ_FAILURE = 'Upstream platform staff request failed';
const WRITE_FAILURE = 'Upstream platform operator invite failed';

/**
 * `GET /web-api/platform/operators` — who we invited to this console, and where each one got to.
 *
 * Same seam and same order as `platform/tenants` next door, deliberately: identity is decided before
 * anything the caller sent is inspected, so a customer-realm session that names `?access_token=`
 * meets the same 404 as one that names nothing. A 400 is an answer only a route that EXISTS can give.
 *
 * The body is re-projected through `platformStaffListSchema` rather than relayed. That matters more
 * on this route than on the inventory: upstream rows carry the Keycloak user id, and a relay would
 * make the payload discipline a property of whatever the gateway happens to send next.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const rid = requestId(req);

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

  // An operator who signed in but holds no `platform.operators.view` is REFUSED, not hidden from:
  // they are looking at the console, so pretending the screen is not there would be a lie they can
  // already disprove. The screen names the permission they are missing.
  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  // A 428 IS A STEP THE CALLER CAN TAKE, and with no branch for it, it fell through to the 502
  // below — "the control plane could not be reached" for a gateway that answered precisely, and the
  // `redirectTo` that is the entire point of a 428 thrown away. Latent today, because an operator is
  // exempt from the customer legal gate (LEGAL-001); live the day staff terms exist, which is the
  // day nobody will be reading this route.
  if (result.kind === 'legal') {
    return legalGateResponse(result.payload, rid);
  }
  // A read has no actionable 4xx. "No such staff list" is not something an operator can act on, so
  // it is a failed read like any other — never an empty list, which would read as "nobody works
  // here" on the one screen where that sentence is most obviously wrong.
  if (result.kind !== 'ok') {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  const staff = platformStaffListSchema.safeParse(result.payload);
  if (!staff.success) {
    return jsonResponse({ error: READ_FAILURE }, 502, rid);
  }

  return jsonResponse(staff.data, 200, rid);
}

/**
 * `POST /web-api/platform/operators` — invite a colleague, or send an already-invited one a new link.
 *
 * ONE ROUTE FOR BOTH, because the gateway and the owner beneath it already make them one operation:
 * a pending address is recycled and re-mailed, so at most one link is ever redeemable. A separate
 * resend route would be a second spelling of one operation, and the console would have to choose
 * between them from state it read a moment ago.
 *
 * 202, matching the gateway exactly. What has certainly happened is that a row was claimed and a
 * link was mailed; what has NOT happened is that anybody can do anything, which needs the human to
 * open the link. `writeOutcomeFromResponse` is given this 202 rather than `response.ok`.
 *
 * `.strict()` on the body refuses a caller that named `tenantId`, `realm` or `role`. The gateway
 * pins all three regardless — that is the load-bearing half — but a browser that believed it set one
 * and was quietly overridden is the defect class this repo keeps paying for, so it is refused loudly.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const rid = requestId(req);

  // Realm first (it only READS the session cookie), then CSRF, then the mutable half of
  // authentication — so a request driven from somebody else's page cannot spend an operator's rate
  // limit or extend their session on its way to being refused.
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

  const invite = platformOperatorInviteSchema.safeParse(body);
  if (!invite.success) {
    // No issue list crosses back: a zod path names our own field spelling, and the dialog asks the
    // same question before it sends, so a body that fails here is a bug rather than a typo.
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const result = await callGateway(operator.accessToken, rid, {
    path: UPSTREAM_PATH,
    method: 'POST',
    okStatus: 202,
    body: JSON.stringify(invite.data),
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind === 'rejected') {
    // An invite cannot legitimately 404 — the route exists on this gateway or it does not, which is
    // a deployment fault rather than something the operator typed.
    if (result.status === 404) {
      return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
    }
    // The owner's refusal vocabulary is relayed rather than flattened: "that address already accepted"
    // and "this invitation was withdrawn" are different sentences and different next actions.
    return jsonResponse(result.detail ? { detail: result.detail } : {}, result.status, rid);
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  const invited = platformOperatorInvitedSchema.safeParse(result.payload);
  if (!invited.success) {
    // An acceptance with no expiry is not an acceptance this screen can report: the deadline is the
    // one fact the operator did not already know, and inventing one would invent a promise.
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  return jsonResponse(invited.data, 202, rid);
}
