import { selectConnectorScope, type ConnectorSignalingScope } from './connector-mqtt-routing.js';
/**
 * Resolves the canonical permission set a signed-in principal holds in their
 * tenant, so a connector introduction can be authorised against something real
 * instead of refused unconditionally.
 *
 * WHY THE GATEWAY AND NOT IAM DIRECTLY. IAM owns the answer, but it only speaks
 * the Nest TCP internal-command protocol (`iam.permissions.resolve` and its two
 * scope-aware siblings). This service is a plain Node process with no NestJS
 * and no @veyviz/internal-rpc, so it cannot send that command. The api-gateway
 * already fans `GET /api/iam/me` out to exactly those commands and expands
 * permission aliases before answering, so asking the gateway IS asking IAM, one
 * hop further out, with no second copy of the resolution rules here to drift
 * away from the one the rest of the product is judged by.
 *
 * WHAT IS SENT. The caller's own bearer, unchanged, and nothing else. This
 * service holds no credential of its own on this path, so it cannot ask about
 * any principal other than the one already at the door.
 *
 * WHAT IS READ. `permissions` only, which is the tenant-wide grant set.
 * `/api/iam/me` deliberately reports a permission held only inside some site
 * scope in a separate `scopedPermissions` field, and that field is NOT read
 * here: the connector authority's guarantee is tenant-wide (see
 * connector-peer-authority.ts), so feeding it a site-scoped grant would
 * silently widen that grant to every camera in the tenant.
 *
 * EVERY FAILURE REFUSES. No path through this file turns an unreachable,
 * unauthorised or unparseable answer into a permission set. The reason is
 * returned rather than swallowed so the caller can log which of the four it
 * was: an outage and a genuinely empty grant must never read alike.
 */
export type PrincipalPermissionsFailure =
  | 'permission_source_unconfigured'
  | 'permission_source_unauthorized'
  | 'permission_source_unavailable'
  | 'permission_source_malformed'
  /**
   * The gateway refused this bearer because the customer is SUSPENDED (pack 06 WI-1).
   *
   * IT IS ITS OWN REASON AND NOT `unauthorized`, AND THAT DISTINCTION IS A SECURITY BOUNDARY RATHER
   * THAN A LOG NICETY. `unauthorized` degrades to an empty permission set here — deliberately, so
   * that one refused connector introduction does not take live video down for every tenant. A
   * suspended customer collapsed into it inherited that same graceful degradation and kept their
   * ticket. This reason must REFUSE at every caller.
   */
  | 'tenant_suspended';

export type PrincipalPermissionsResult =
  | { ok: true; permissions: string[] }
  | { ok: false; reason: PrincipalPermissionsFailure };

type ConnectorTarget = { resourceId: string; agentId: string; cameraId: string };
export type ConnectorTargetResult =
  | { ok: true; target: ConnectorTarget; scope: ConnectorSignalingScope }
  | { ok: false; reason: 'camera_access_denied' | 'tenant_suspended' | 'permission_source_unavailable' | 'connector_not_ready' };

type Options = {
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
};

export class PrincipalPermissionResolver {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string | null;
  private readonly timeoutMs: number;

  constructor(options: Options = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    // A misconfigured base URL disables this source rather than crashing the
    // process. Signalling also carries live video for every tenant, and taking
    // that down over one malformed environment variable would trade a refused
    // connector introduction for a full outage. Disabled still refuses.
    this.baseUrl = httpOriginOrNull(
      options.baseUrl ?? process.env.SIGNALING_LIVE_GATEWAY_BASE ?? process.env.API_GATEWAY_BASE ??
        'http://api-gateway-core:3001',
    );
    this.timeoutMs = Math.max(100, Math.min(Math.floor(options.timeoutMs ?? 2_000), 5_000));
  }

  async resolve(bearer: string | undefined): Promise<PrincipalPermissionsResult> {
    if (!this.baseUrl) return { ok: false, reason: 'permission_source_unconfigured' };
    const token = (bearer ?? '').trim();
    if (!token) return { ok: false, reason: 'permission_source_unauthorized' };

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/api/iam/me`, {
        method: 'GET',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return { ok: false, reason: 'permission_source_unavailable' };
    }

    if (response.status === 403 && (await readsAsTenantSuspended(response))) {
      return { ok: false, reason: 'tenant_suspended' };
    }
    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: 'permission_source_unauthorized' };
    }
    if (!response.ok) return { ok: false, reason: 'permission_source_unavailable' };

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { ok: false, reason: 'permission_source_malformed' };
    }
    return readPermissions(body);
  }

  /** Fetch current canonical authorization and readiness in the same Gateway request. */
  async resolveConnectorTarget(bearer: string, input: unknown): Promise<ConnectorTargetResult> {
    const target = readConnectorTarget(input);
    if (!target || !bearer.trim()) return { ok: false, reason: 'camera_access_denied' };
    if (!this.baseUrl) return { ok: false, reason: 'permission_source_unavailable' };
    try {
      const query = new URLSearchParams(target);
      const response = await this.fetchImpl(`${this.baseUrl}/api/live/cameras?${query}`, {
        headers: { authorization: `Bearer ${bearer}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status === 403 && await readsAsTenantSuspended(response))
        return { ok: false, reason: 'tenant_suspended' };
      if ([401, 403, 404].includes(response.status))
        return { ok: false, reason: 'camera_access_denied' };
      if (!response.ok) return { ok: false, reason: 'permission_source_unavailable' };
      const { data } = (await response.json()) as { data?: Record<string, unknown> };
      if (!data || data.id !== target.resourceId || data.cameraId !== target.cameraId || data.agentId !== target.agentId)
        return { ok: false, reason: 'permission_source_unavailable' };
      const scope = selectConnectorScope(data, target);
      return scope ? { ok: true, target, scope } : { ok: false, reason: 'connector_not_ready' };
    } catch {
      return { ok: false, reason: 'permission_source_unavailable' };
    }
  }

  async resolveCamera(
    bearer: string,
    target: unknown,
  ): Promise<ConnectorTarget | null> {
    const requested = readConnectorTarget(target);
    if (!this.baseUrl || !bearer.trim() || !requested) return null;
    try {
      const query = new URLSearchParams({
        agentId: requested.agentId,
        cameraId: requested.cameraId,
      });
      const response = await this.fetchImpl(`${this.baseUrl}/api/live/stream-access?${query}`, {
        headers: { authorization: `Bearer ${bearer}`, accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as {
        data?: { camera?: { id?: unknown; agentId?: unknown; cameraId?: unknown } };
      };
      const camera = body.data?.camera;
      if (
        !camera ||
        camera.id !== requested.resourceId ||
        camera.agentId !== requested.agentId ||
        camera.cameraId !== requested.cameraId
      )
        return null;
      return {
        resourceId: requested.resourceId,
        agentId: requested.agentId,
        cameraId: requested.cameraId,
      };
    } catch {
      return null;
    }
  }
}

function readConnectorTarget(value: unknown): ConnectorTarget | null {
  if (!value || typeof value !== 'object') return null;
  const { resourceId, agentId, cameraId } = value as Record<string, unknown>;
  const isIdentifier = (part: unknown): part is string =>
    typeof part === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(part);
  return isIdentifier(resourceId) && isIdentifier(agentId) && isIdentifier(cameraId)
    ? { resourceId, agentId, cameraId }
    : null;
}

/**
 * The `admitRealm` port `KeycloakTenantTokenVerifier` takes, wired to this resolver.
 *
 * IT LIVES HERE RATHER THAN AT ITS CALL SITE BECAUSE NOTHING TESTS `index.ts`. As an inline arrow
 * there, replacing the entire mapping with `async () => true` — every realm on the internet
 * admitted, suspended customers included — left all 160 tests green. A one-line call to a named
 * function in a module that has a suite is the difference between a rule and a hope.
 *
 * ONLY `ok` ADMITS. Every failure reason is a non-admission, `tenant_suspended` among them, which
 * is what keeps a suspended catalog customer out of the verifier in the first place.
 */
export function realmAdmissionFrom(resolver: {
  resolve(bearer: string): Promise<PrincipalPermissionsResult>;
}): (bearer: string) => Promise<boolean> {
  return async (bearer) => (await resolver.resolve(bearer)).ok;
}

/**
 * Is this 403 the gateway saying "that customer is suspended"?
 *
 * READ FROM THE STABLE `code`, NEVER THE SENTENCE. `ProblemDetailsFilter` carries `code` through to
 * the body verbatim and the sentence beside it is translated. A body that cannot be read at all is
 * NOT a suspension: an unreadable 403 stays `unauthorized`, which is the availability-safe answer
 * and the one this service already had.
 */
async function readsAsTenantSuspended(response: Response): Promise<boolean> {
  try {
    const body = await response.clone().json();
    return (
      !!body && typeof body === 'object' && (body as { code?: unknown }).code === 'tenant_suspended'
    );
  } catch {
    return false;
  }
}

/**
 * A 200 whose shape we do not recognise is malformed, never empty.
 *
 * Both answers end in a refusal, so this distinction buys nothing at the door.
 * It buys everything in the log: "the permission source answered something we
 * cannot read" and "this operator holds nothing" are different incidents, and
 * collapsing them is how a broken wire shape gets read for months as a correct
 * empty result.
 */
function readPermissions(body: unknown): PrincipalPermissionsResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, reason: 'permission_source_malformed' };
  }
  const claimed = (body as { permissions?: unknown }).permissions;
  if (!Array.isArray(claimed)) return { ok: false, reason: 'permission_source_malformed' };
  if (!claimed.every((entry) => typeof entry === 'string')) {
    return { ok: false, reason: 'permission_source_malformed' };
  }
  return {
    ok: true,
    permissions: claimed.map((entry) => entry.trim()).filter(Boolean),
  };
}

function httpOriginOrNull(value: string): string | null {
  const normalized = value.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== '' && parsed.pathname !== '/')
  ) {
    return null;
  }
  return normalized;
}

/**
 * The permissions carried by a live websocket, or none once they have gone
 * stale.
 *
 * THE STALENESS WINDOW, STATED EXACTLY: the permission set is read once, when
 * the websocket ticket is minted, and is honoured only until that same ticket's
 * own expiry -- SIGNALING_WS_TICKET_TTL_MS, 60 seconds by default and clamped
 * to five minutes. It is deliberately NOT honoured for the life of the
 * websocket, which has no bound at all: an operator whose grant is revoked
 * keeps it for the remainder of the ticket window and no longer, rather than
 * for as long as they can hold a socket open.
 *
 * There is no cache behind this and none should be added. The ticket IS the
 * cache, it is single-use, and a client that wants a connector introduction
 * after the window has passed simply asks for another ticket.
 */
export function activePrincipalPermissions(
  state: { permissions?: string[]; expiresAtMs?: number },
  nowMs: number = Date.now(),
): string[] {
  const permissions = Array.isArray(state.permissions) ? state.permissions : [];
  if (permissions.length === 0) return [];
  // A missing or unreadable expiry reads as "already stale", never as "never
  // expires". Otherwise a claim that failed to carry an expiry would become the
  // one grant that outlives every revocation.
  if (typeof state.expiresAtMs !== 'number' || !Number.isFinite(state.expiresAtMs)) return [];
  if (state.expiresAtMs <= nowMs) return [];
  return permissions;
}
