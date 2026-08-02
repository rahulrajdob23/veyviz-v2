import { readInternalServiceToken } from '@/lib/auth/secret-env';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import type { TenantDiscoveryMatch, TenantDiscoveryResult } from '@/lib/auth/tenant-discovery';

export async function discoverTenantFromKeycloakUsers(
  email: string,
  tenants: TenantDiscoveryMatch[],
): Promise<TenantDiscoveryResult | null> {
  if (!keycloakLookupEnabled() || tenants.length === 0) {
    return null;
  }
  const internalToken = readInternalServiceToken();
  if (!internalToken) {
    return null;
  }

  try {
    const response = await fetch(`${resolveCoreApiBase()}/api/internal/iam/tenant-discovery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-token': internalToken,
      },
      body: JSON.stringify({ email, tenants }),
      cache: 'no-store',
    });
    if (!response.ok) {
      return null;
    }
    return normalizeInternalDiscoveryResult(await response.json());
  } catch {
    return null;
  }
}

function keycloakLookupEnabled() {
  return process.env.TENANT_DISCOVERY_KEYCLOAK_LOOKUP_ENABLED !== 'false';
}

function normalizeInternalDiscoveryResult(value: unknown): TenantDiscoveryResult | null {
  if (!value || typeof value !== 'object' || !('status' in value)) {
    return null;
  }
  const result = value as Partial<TenantDiscoveryResult>;
  if (result.status === 'none') {
    return { status: 'none' };
  }
  if (result.status === 'single' && isTenantMatch(result.tenant)) {
    return { status: 'single', tenant: result.tenant };
  }
  if (result.status === 'multiple' && Array.isArray(result.tenants)) {
    const tenants = result.tenants.filter(isTenantMatch);
    if (tenants.length === 0) {
      return { status: 'none' };
    }
    if (tenants.length === 1) {
      return { status: 'single', tenant: tenants[0] };
    }
    return { status: 'multiple', tenants };
  }
  return null;
}

function isTenantMatch(value: unknown): value is TenantDiscoveryMatch {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const match = value as Partial<TenantDiscoveryMatch>;
  return typeof match.realm === 'string' && typeof match.displayName === 'string';
}
