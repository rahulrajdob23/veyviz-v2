import { NextResponse, type NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import {
  isPlatformOperatorTenant,
  platformActionBodySchemas,
  platformOperationAcceptedSchema,
  type TenantLifecycleAction,
} from '@/lib/platform/operator-portal';
import { isLegalAcceptanceRequiredPayload } from '@/lib/legal';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { guardMutationRequest } from '@/app/web-api/request-guards';

/**
 * The one door between the operator console and the API gateway.
 *
 * Every `/web-api/platform/**` handler goes through here, and it exists because all of them share
 * exactly one security posture and one truthfulness rule. A private copy per handler is a place for
 * one of them to quietly stop answering 404 to a customer, or to start reading a 202 as data.
 *
 * The browser never calls `services/tenancy`. This module calls the API Gateway, which validates
 * the operator's permission and fans out over internal RPC. That is the repo invariant.
 */

const CORE_API_BASE = resolveCoreApiBase();

/**
 * The tenant aggregate id grammar, RESTATED from `services/tenancy`'s `TENANT_ID_PATTERN` — the
 * same restatement, for the same reason, that the gateway's own DTO makes. If the two disagree the
 * owner wins and this is the bug.
 *
 * Checked before the id is placed in a URL path, on EVERY route that takes one. A malformed id
 * cannot name a tenant that exists, so the round trip is wasted, and an unchecked caller-controlled
 * path segment is a path these routes have no business building. It lives here rather than in each
 * handler because a copy per route is a copy that can be forgotten on the next route.
 */
export const TENANT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The longest upstream sentence relayed to a browser. Beyond this it is not a reason. */
const MAX_RELAYED_DETAIL = 400;

/**
 * The deadline on one gateway call — the BFF half of the rule `PROGRESS_READ_TIMEOUT_MS` states.
 *
 * A `fetch` with no signal waits for the socket, and a connection that is open and silent never
 * rejects. So a gateway that accepts and then stops answering left this handler suspended, the
 * browser's own request suspended behind it, and the console's unknown-outcome copy — the entire
 * protection against a duplicate write — UNREACHABLE, because it is only reachable from a
 * rejection. Thirty seconds is longer than any of these five calls has taken and short enough that
 * the operator is told something rather than watching a spinner.
 */
const GATEWAY_TIMEOUT_MS = 30_000;

export function jsonResponse(body: unknown, status: number, rid: string): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-request-id': rid,
    },
  });
}

/**
 * The whole area answers 404 to anyone who is not an operator (pack 02 WI-3).
 *
 * 403 would confirm that a cross-tenant console exists and that this session was merely not good
 * enough for it. 404 is the same answer an unknown route gives, which is the point.
 */
export function notFound(rid: string): NextResponse {
  return jsonResponse({ error: 'Not Found' }, 404, rid);
}

/**
 * True when this area must answer 404 to the caller — decided WITHOUT changing anything.
 *
 * It decodes the session cookie and compares the realm. That is all. `requireRequestAuth` cannot be
 * used for this, because it is the mutable half of authentication: it spends the caller's rate-limit
 * budget, it can refresh the stored credential, and it stamps the session's activity. Running it in
 * front of the CSRF guard let a request from somebody else's page — rejected, 403, nothing written —
 * still extend a real operator's session and eat their rate limit.
 *
 * A caller with NO session cannot be classified, so it answers false and the authentication step
 * answers them. That is not a leak: an anonymous caller already learns the route exists from the 401
 * it used to get.
 *
 * This does not replace the realm check in {@link requirePlatformOperator}. The token and the stored
 * session are two different records, and the one that decides access is the stored one.
 */
export async function isHiddenFromPlatformArea(req: NextRequest): Promise<boolean> {
  const token = await readNextAuthToken(req);
  if (!token) {
    return false;
  }
  return !isPlatformOperatorTenant(typeof token.tenant === 'string' ? token.tenant : null);
}

/**
 * Proves the caller is on the operator realm, or hands back the response to return instead.
 *
 * Callers must return early when the value is a `NextResponse`. That branch is the only thing
 * between a customer-realm session and a cross-tenant surface.
 */
export async function requirePlatformOperator(
  req: NextRequest,
  rid: string,
): Promise<{ accessToken: string } | NextResponse> {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    auth.headers.set('x-request-id', rid);
    return auth;
  }
  if (!isPlatformOperatorTenant(auth.tenant)) {
    return notFound(rid);
  }
  return { accessToken: auth.accessToken };
}

/**
 * What the gateway answered, classified once.
 *
 * `refused` is an operator who signed in and does not hold the permission — they already know the
 * console exists, so they are refused rather than hidden from. `rejected` is the owner looking and
 * answering: a plan it does not stock, a name already taken, an approval that is not legal from
 * this state. Everything else is `failed`, including a success status that is not the one the
 * contract declares.
 *
 * `legal` is the gateway's 428 `LEGAL_ACCEPTANCE_REQUIRED`, kept apart from all three because it is
 * neither a permission problem, an owner's answer, nor a fault: it is a step the caller can take.
 * Folded into `refused` it becomes "you are not allowed", folded into `failed` it becomes "we
 * broke", and both throw away the `redirectTo` that is the entire point of a 428.
 */
export type GatewayResult =
  | { kind: 'ok'; payload: unknown }
  | { kind: 'refused' }
  | { kind: 'rejected'; status: 400 | 404 | 409; detail?: string; code?: string }
  | { kind: 'legal'; payload: unknown }
  | { kind: 'failed' };

/**
 * Relays a gateway legal refusal to the browser unchanged.
 *
 * Exported because the four handlers outside this file classify `callGateway`'s answer themselves,
 * and a hand-written copy per route is how one of them ends up rewriting a 428 into a 403.
 */
export function legalGateResponse(payload: unknown, rid: string): NextResponse {
  return jsonResponse(payload, 428, rid);
}

/** The 4xx an operator can act on. Anything else the owner says is a fault, not an answer. */
const ACTIONABLE_STATUSES = new Set([400, 404, 409]);

function relayableDetail(payload: unknown): string | undefined {
  const detail = (payload as { detail?: unknown } | null)?.detail;
  if (typeof detail !== 'string') return undefined;
  const trimmed = detail.trim();
  return trimmed ? trimmed.slice(0, MAX_RELAYED_DETAIL) : undefined;
}

/**
 * THE OWNER'S MACHINE-READABLE REASON, RELAYED — and without it the console cannot tell one 400 from
 * another.
 *
 * The gateway states twelve `tenancy_*` codes on this surface and the browser saw none of them, so a
 * missing typed confirmation, an over-long reason and a reused idempotency key were all one sentence:
 * "this customer cannot be changed this way right now". One of those needs a confirm box raised, and
 * `code` is the only thing that says which.
 *
 * SHAPE-BOUNDED, and the bound is the point rather than caution. It is the gateway's own
 * `ProblemDetailsFilter.readCode` grammar, restated here because a value that crossed a hop is checked
 * where it is consumed. It admits no whitespace, no punctuation and nothing over 64 characters, so it
 * cannot carry prose — which is exactly what makes relaying it safe where relaying an unrecognised
 * upstream BODY is not. `detail` beside it is already length-capped for the same family of reasons.
 *
 * 5xx NEVER REACHES HERE: `callGateway` classifies only 400/404/409 as actionable, and the filter
 * scrubs a code off a server error anyway, because a 5xx code can be an unwrapped syscall value.
 */
function relayableCode(payload: unknown): string | undefined {
  const code = (payload as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return undefined;
  const trimmed = code.trim();
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(trimmed) ? trimmed : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * One call to the API gateway, with the operator's session and one classification of the answer.
 *
 * `okStatus` is EXACT, never `response.ok`. `ok` spans 200-299, so a 202 ("accepted, ask again
 * later") carrying an empty body was shown as a confident, complete answer — the defect class this
 * repo has shipped repeatedly. A create's contract is 202 and an approve's is 200; reading either
 * one loosely turns "we have not done this yet" into "we did this".
 *
 * A 5xx `detail` is never carried out of this function. `ProblemDetailsFilter` already replaces a
 * 5xx detail with a generic sentence for that reason, and an unwrapped transport error can name an
 * internal host and port.
 */
export async function callGateway(
  accessToken: string,
  rid: string,
  request: {
    path: string;
    method: 'GET' | 'POST';
    okStatus: number;
    body?: string;
  },
): Promise<GatewayResult> {
  let upstream: Response;
  try {
    upstream = await fetch(new URL(`/api/${request.path}`, `${CORE_API_BASE}/`), {
      method: request.method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'x-request-id': rid,
        ...(request.body === undefined
          ? { 'Cache-Control': 'no-cache' }
          : { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }),
      },
      ...(request.body === undefined ? {} : { body: request.body }),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch {
    return { kind: 'failed' };
  }

  if (upstream.status === 401 || upstream.status === 403) {
    return { kind: 'refused' };
  }

  const text = await upstream.text();

  // Read AFTER the 401/403 branch above, so that branch keeps deciding refusals exactly as it did:
  // distinguishing a 403 from a 404 here would map which routes exist, and nothing about carrying
  // 428 is worth reopening that.
  if (upstream.status === 428) {
    const payload = parseJson(text);
    if (isLegalAcceptanceRequiredPayload(payload)) {
      return { kind: 'legal', payload };
    }
    // A 428 that is not the legal gate is something this BFF has no contract for. It stays a
    // fault rather than being relayed as one, because relaying an unrecognised upstream body is
    // how an internal sentence reaches a browser.
    return { kind: 'failed' };
  }

  if (ACTIONABLE_STATUSES.has(upstream.status)) {
    const payload = parseJson(text);
    const detail = relayableDetail(payload);
    const code = relayableCode(payload);
    const status = upstream.status as 400 | 404 | 409;
    return {
      kind: 'rejected',
      status,
      ...(detail ? { detail } : {}),
      ...(code ? { code } : {}),
    };
  }

  if (upstream.status !== request.okStatus) {
    return { kind: 'failed' };
  }

  // A redirect or an HTML body means we reached a sign-in page, not the API.
  const contentType = upstream.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    return { kind: 'failed' };
  }

  const payload = parseJson(text);
  return payload === undefined ? { kind: 'failed' } : { kind: 'ok', payload };
}

/**
 * `POST /web-api/platform/tenants/:id/{suspend,reactivate,retry,delete,accept-verification}` — one
 * handler, five routes.
 *
 * All five share ONE SECURITY POSTURE and one truthfulness rule: same guard order, same id grammar,
 * same 202 contract, same failure mapping. Five hand-written copies is four places for the CSRF guard
 * or the realm check to be dropped, and this area has exactly one posture on purpose.
 *
 * **THE BODY IS THE ONE THING THAT IS NOT SHARED, AND ASSUMING IT WAS BROKE TWO OF THE FIVE.** Every
 * route used to re-validate with one `.strict()` schema requiring `idempotencyKey`. The owner's retry
 * and accept-verification schemas REFUSE that key — a retry opens no operation, so a key nothing
 * deduplicates is a promise nothing checks — so both answered 400 for a request the operator got
 * right, and the BFF could not have dropped the key even if the browser had. `platformActionBodySchemas`
 * is per-action now, and it is the same shape the gateway's own DTO declares.
 *
 * **THE UPSTREAM CONTRACT IS MERGED FOR ALL FIVE**, which is a correction to what this note used to
 * claim. `platform-tenants.controller.ts` declares `suspend`, `reactivate`, `retry`, `delete` and
 * `accept-verification`, each `@HttpCode(ACCEPTED)` answering `{ tenantId, operationId, state }`. The
 * previous sentence — "the gateway declares list, create, get, approve and the single-operation read,
 * and none of these" — was measurably false when it was written: suspend and reactivate were already
 * declared. The 404 branch below stays, because a 404 on a route that IS declared is a deployment fault
 * rather than a customer who moved.
 */
export async function handleTenantLifecycleAction(
  req: NextRequest,
  tenantId: string,
  action: TenantLifecycleAction,
  rid: string,
): Promise<NextResponse> {
  // Realm, then CSRF, then the mutable half of authentication — the same order, for the same
  // reasons, as create and approve. A customer-realm session must not be able to tell a cross-site
  // 403 from a plain 404 here (that difference is a map of which routes exist), and the
  // classification that decides it reads the session cookie without spending or extending anything.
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

  if (!TENANT_ID_PATTERN.test(tenantId)) {
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  // PER ACTION. `action` comes from a route-file literal, never from the request, so this cannot be
  // steered into a looser schema by a caller.
  const parsed = platformActionBodySchemas[action].safeParse(body);
  if (!parsed.success) {
    // No issue list crosses back: the console asks the same questions before it sends, so a body
    // that fails here is a bug rather than something the operator typed.
    return jsonResponse({ error: 'invalid request' }, 400, rid);
  }

  const failure = `Upstream platform tenant ${action} failed`;

  const result = await callGateway(operator.accessToken, rid, {
    path: `platform/tenants/${tenantId}/${action}`,
    method: 'POST',
    okStatus: 202,
    body: JSON.stringify(parsed.data),
  });

  if (result.kind === 'refused') {
    return jsonResponse({ error: 'Forbidden' }, 403, rid);
  }
  if (result.kind === 'legal') {
    return legalGateResponse(result.payload, rid);
  }
  if (result.kind === 'rejected') {
    // A 404 SPLITS ON WHETHER THE OWNER ANSWERED IT. The gateway relays two tenancy refusals at
    // 404 WITH a `tenancy_*` code — `tenancy_tenant_not_found` and
    // `tenancy_operation_for_tenant_not_found` — and those are statements about a customer
    // ("removed in another tab", "retry pressed on a customer with no operation record") that the
    // console has sentences for. Swallowing them into 502 told the operator "the control plane
    // could not be reached" for a request they got exactly right, and left both shipped refusal
    // sentences unreachable.
    //
    // A 404 with NO code is Nest's unknown-route answer: the route is not on this gateway, which
    // is a deployment fault rather than something the operator typed, and 502 is the honest word
    // for it — the same rule the create call applies.
    if (result.status === 404 && !result.code) {
      return jsonResponse({ error: failure }, 502, rid);
    }
    // `code` beside `detail`: the console picks its sentence from the code and raises the deletion
    // confirm box from one particular value of it. Dropping it here is what left twelve owner refusals
    // sharing four sentences.
    return jsonResponse(
      {
        ...(result.detail ? { detail: result.detail } : {}),
        ...(result.code ? { code: result.code } : {}),
      },
      result.status,
      rid,
    );
  }
  if (result.kind !== 'ok') {
    return jsonResponse({ error: failure }, 502, rid);
  }

  const accepted = platformOperationAcceptedSchema.safeParse(result.payload);
  if (!accepted.success) {
    // An "accepted" answer with no operation id is not an acceptance: the console would have
    // nothing to follow, and the customer would sit in the list with no way to learn what happened.
    return jsonResponse({ error: failure }, 502, rid);
  }

  return jsonResponse(accepted.data, 202, rid);
}
