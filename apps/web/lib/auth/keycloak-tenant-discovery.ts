import { existsSync, readFileSync } from 'node:fs';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import type { TenantDiscoveryMatch, TenantDiscoveryResult } from '@/lib/auth/tenant-discovery';

const INTERNAL_TOKEN_FILE_KEYS = ['INTERNAL_SERVICE_TOKEN_FILE'];

export async function discoverTenantFromKeycloakUsers(
  email: string,
  tenants: TenantDiscoveryMatch[],
): Promise<TenantDiscoveryResult | null> {
  if (!keycloakLookupEnabled() || tenants.length === 0) {
    return null;
  }
  const internalToken = readInternalToken();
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

function readInternalToken() {
  const direct = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (direct) {
    return direct;
  }
  for (const key of INTERNAL_TOKEN_FILE_KEYS) {
    const filePath = process.env[key]?.trim();
    if (!filePath || !existsSync(filePath)) {
      continue;
    }
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) {
      return value;
    }
  }
  return undefined;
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
