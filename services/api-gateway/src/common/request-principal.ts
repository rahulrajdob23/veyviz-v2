import { UnauthorizedException } from '@nestjs/common';
import type { RequestUser } from '../auth/types';

/**
 * Object-authorization context carried on internal RPC payloads. Six gateway
 * services each declared a private, byte-identical copy inline; they now share
 * this one, so the owner services and the gateway cannot disagree about the
 * shape silently.
 */
export type InternalAuthContext = {
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  permissionId: string;
  sourceIp?: string;
};

/**
 * The principal identifiers an object-authorization lookup is allowed to match
 * on: the subject plus any group/role principals the token carries. Order is
 * preserved and duplicates are dropped so the owner sees a stable key.
 */
export function getPrincipalIds(user?: RequestUser): string[] {
  if (!user) return [];
  return Array.from(
    new Set(
      [user.sub, ...(Array.isArray(user.principalIds) ? user.principalIds : [])]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  );
}

type AllowedCameraIdsResolver = {
  resolveAllowedCameraIds(
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalIds: string[],
    permissionId: string,
    sourceIp?: string,
  ): Promise<string[]>;
};

/**
 * Object-level camera scope for the calling principal. `undefined` means "do
 * not narrow" — an unauthenticated or principal-less call is left to the
 * route's own guard rather than silently scoped to nothing.
 *
 * The alerts, analytics and LPR routes each carried their own copy of this.
 * `tenantId` is taken already-resolved because those routes disagree on the
 * blank-tenant policy (alerts calls `requireTenant`, the others trim), and that
 * disagreement is a security decision, not a formatting one.
 */
export function resolvePrincipalCameraScope(
  resolver: AllowedCameraIdsResolver,
  tenantId: string,
  permissionId: string,
  user?: RequestUser,
  sourceIp?: string,
): Promise<string[] | undefined> {
  const principalIds = getPrincipalIds(user);
  if (!user || principalIds.length === 0) {
    return Promise.resolve(undefined);
  }
  return resolver.resolveAllowedCameraIds(
    tenantId,
    user.principalType ?? 'user',
    principalIds,
    permissionId,
    sourceIp?.trim() || undefined,
  );
}

/**
 * Tenant scope is part of the application boundary: an unscoped call must fail
 * closed rather than reach an owner service with a blank tenant.
 */
export function requireTenant(tenantId?: string): string {
  const resolvedTenantId = tenantId?.trim();
  if (!resolvedTenantId) {
    throw new UnauthorizedException('tenantId is required');
  }
  return resolvedTenantId;
}
