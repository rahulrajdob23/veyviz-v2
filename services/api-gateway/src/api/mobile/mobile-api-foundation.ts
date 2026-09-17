import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { tenantState } from '../../auth/tenant-state';
import type { RequestUser } from '../../auth/types';

/**
 * The safe-realm charset every consumer of the published catalog independently enforces. Re-stated
 * here because `lifecycle` is a raw string map — the cache validates its VALUES, not its KEYS — so
 * an unsafe realm published upstream must not be admitted by the door below and become a path
 * segment in a Keycloak URL this pod builds.
 */
const SAFE_REALM = /^[A-Za-z0-9._-]+$/;

/**
 * THE CATALOG HALF OF EVERY MOBILE TENANT DOOR. Owner decision, 2026-08-19, in his own words:
 * "THE phone app MUST switch on automatically for every ACTIVE customer" — the phone works for
 * every customer the control plane publishes, with no per-customer list edit anywhere.
 *
 * This SUPERSEDES the per-tenant allowlist half of AUTH-001 (`context/DECISIONS.md`): the two env
 * lists — `MOBILE_API_V1_ALLOWED_TENANTS` and `MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS` —
 * stop being the only way in. AUTH-001's GLOBAL kill switch
 * (`MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED`) is untouched and remains the emergency stop; nothing
 * here can open a door that switch has closed.
 *
 * EVERY LIFECYCLE STATE, NOT THE `ACTIVE`-ONLY ROSTER, and that is the whole quality of the refusal
 * a stopped customer sees. Keyed on the `ACTIVE` roster a suspended customer would be told
 * "mobile_api_unavailable" — a 404 that reads as our misconfiguration and cannot be argued with.
 * Admitting them here hands the refusal to `TenantStateCache.verdictFor`, the single lifecycle
 * authority, which answers the stable 403 `tenant_suspended` the mobile client branches on. The
 * deletion chain rides the same rule and is refused by that same authority.
 *
 * ADDITIVE AND FAIL-CLOSED. Every caller consults its own env list FIRST, so this can only ever ADD
 * a realm. An unreadable, never-published or malformed catalog yields `undefined`, which is `false`
 * here — a control-plane outage leaves exactly today's env-list behaviour and cannot open a door.
 */
export async function catalogPublishesRealm(
  tenantId: string,
): Promise<boolean> {
  if (!SAFE_REALM.test(tenantId)) return false;
  return (await tenantState.catalogRealms())?.includes(tenantId) ?? false;
}

/**
 * The request shape every mobile controller reads: express plus the request id
 * the tracing interceptor stamps on and the principal the auth guard resolves.
 * Three controllers each carried an identical private copy.
 */
export type MobileRequest = Request & { id?: string; user?: RequestUser };

export type MobileMeta = {
  requestId?: string;
  generatedAt: string;
  page?: number;
  limit?: number;
  total?: number;
  warnings?: string[];
};

export function mobileEnvelope<T>(
  data: T,
  req?: Request & { id?: string },
  meta: Omit<MobileMeta, 'requestId' | 'generatedAt'> = {},
) {
  return {
    data,
    meta: {
      requestId: req?.id,
      generatedAt: new Date().toISOString(),
      ...meta,
    },
  };
}

export function requestIp(req: Request) {
  return req.ip ?? req.socket?.remoteAddress;
}

/** Trimmed, de-duplicated, empty entries dropped. Order of first appearance. */
export function unique(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/**
 * Fails closed on the mobile tenant boundary: no principal (or no tenant in
 * scope) is 401, a principal whose token names a different tenant is 403.
 */
export function requireMobileUser(
  tenantId: string | undefined,
  user?: RequestUser,
) {
  if (!user?.sub || !tenantId) {
    throw new UnauthorizedException('Authenticated mobile principal required');
  }
  if (user.tenantId.trim().toLowerCase() !== tenantId.trim().toLowerCase()) {
    throw new ForbiddenException('Mobile tenant context mismatch');
  }
  return user;
}
