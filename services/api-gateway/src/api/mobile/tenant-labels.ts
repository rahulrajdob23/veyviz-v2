/**
 * Realm -> human display label, parsed from TENANT_DISCOVERY_CONFIG_JSON.
 * Malformed or oversized entries are dropped; a malformed document yields an
 * empty map so callers fall back to the realm slug instead of failing.
 */
export function configuredTenantLabels(): Map<string, string> {
  const labels = new Map<string, string>();
  const raw = process.env.TENANT_DISCOVERY_CONFIG_JSON?.trim();
  if (!raw) {
    return labels;
  }
  try {
    const value = JSON.parse(raw) as { tenants?: unknown };
    if (!Array.isArray(value?.tenants)) {
      return labels;
    }
    for (const tenant of value.tenants) {
      if (!tenant || typeof tenant !== 'object') {
        continue;
      }
      const entry = tenant as { realm?: unknown; displayName?: unknown };
      const realm = typeof entry.realm === 'string' ? entry.realm.trim() : '';
      const displayName =
        typeof entry.displayName === 'string' ? entry.displayName.trim() : '';
      if (
        /^[A-Za-z0-9._-]+$/.test(realm) &&
        realm.length <= 100 &&
        displayName &&
        displayName.length <= 200
      ) {
        labels.set(realm, displayName);
      }
    }
  } catch {
    return new Map<string, string>();
  }
  return labels;
}

/** Configured label for one realm, or undefined when none is configured. */
export function tenantDisplayName(realm?: string) {
  return realm ? configuredTenantLabels().get(realm) : undefined;
}
