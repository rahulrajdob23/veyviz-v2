import { NextResponse, type NextRequest } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import {
  TENANT_ID_PATTERN,
  callGateway,
  isHiddenFromPlatformArea,
  jsonResponse,
  legalGateResponse,
  notFound,
  requirePlatformOperator,
} from '@/app/web-api/platform/_upstream';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { composeRequestSchema, planFeaturesSchema } from '@/lib/platform/plan-features';

export const dynamic = 'force-dynamic';

const WRITE_FAILURE = 'Upstream platform module composition failed';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/modules` — owner decision D15's compose.
 *
 * 200, not 202, and the status is part of the contract: this write opens no operation. The
 * composition is on the aggregate by the time the gateway answers and the reply IS the new state, so
 * the console renders it rather than following a timeline. Reading it loosely — accepting any 2xx —
 * would let a 202 be shown as a saved composition, which is the defect class this area keeps
 * writing down.
 *
 * THE BODY IS RE-VALIDATED HERE AND THE VALIDATED COPY IS WHAT IS FORWARDED. `expectedModuleRevision`
 * is required and is never filled in on the caller's behalf: it is the whole of the anti-clobber, and
 * a BFF that supplied it would answer the concurrency question for the operator and defeat the check.
 * The module ids are shape-bounded here; only `services/tenancy` holds the capability-pack catalogue
 * that decides which are SELLABLE, and that refusal comes back by name with a `tenancy_*` code the
 * screen has a sentence for.
 *
 * A 409 IS RELAYED AS A 409 WITH ITS CODE. That is the one answer this route exists to carry
 * faithfully: it is how the screen learns another operator saved first, so it can re-read and show
 * the operator what changed instead of silently overwriting it.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);

  // Realm, then CSRF, then the mutable half of authentication — the same order as every write in
  // this area, and for the same reason: a customer-realm session must not be able to tell a
  // cross-site 403 from a plain 404, because that difference is a map of which routes exist.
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

  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const parsed = composeRequestSchema.safeParse(body);
  if (!parsed.success) {
    // No issue list crosses back: the console asks the same questions before it sends, so a body
    // that fails here is a bug rather than something the operator typed.
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const result = await callGateway(operator.accessToken, rid, {
    path: `platform/tenants/${id}/modules`,
    method: 'POST',
    okStatus: 200,
    body: JSON.stringify(parsed.data),
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind === 'legal') {
    return legalGateResponse(result.payload, rid);
  }
  if (result.kind === 'rejected') {
    // A 404 WITH NO CODE is Nest's unknown-route answer — a deployment fault rather than anything
    // the operator typed — and 502 is the honest word for it. A 404 WITH a `tenancy_*` code is the
    // owner saying this customer is gone, which is a statement about a customer and is reported as a
    // conflict: on this area a bare 404 means "no such console for you", and an operator looking at a
    // customer must never be told the console has been taken away.
    if (result.status === 404 && !result.code) {
      return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
    }
    const status = result.status === 404 ? 409 : result.status;
    return jsonResponse(
      {
        ...(result.detail ? { detail: result.detail } : {}),
        ...(result.code ? { code: result.code } : {}),
      },
      status,
      rid,
    );
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  // The reply is the new state, parsed through the same schema as the read. A saved composition the
  // console cannot parse is not a saved composition it may render: it would draw the operator's own
  // ticks back at them and call them stored.
  const features = planFeaturesSchema.safeParse(result.payload);
  if (!features.success) {
    return jsonResponse({ error: WRITE_FAILURE }, 502, rid);
  }

  return jsonResponse(features.data, 200, rid);
}
