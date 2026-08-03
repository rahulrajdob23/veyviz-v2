import { Logger } from '@nestjs/common';

const logger = new Logger('TenantLabels');
// One line per distinct bad document. This is read on every mobile request, so a
// per-call log would drown the pod for a defect that is the same every time.
let reportedMalformedConfig = '';

/**
 * Realm -> human display label, parsed from TENANT_DISCOVERY_CONFIG_JSON.
 * Malformed or oversized entries are dropped; a malformed document yields an
 * empty map so callers fall back to omitting the name rather than failing.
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
      reportMalformedConfig(
        raw,
        'TENANT_DISCOVERY_CONFIG_JSON has no `tenants` array',
      );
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
  } catch (error) {
    reportMalformedConfig(
      raw,
      error instanceof Error ? error.message : String(error),
    );
    return new Map<string, string>();
  }
  return labels;
}

/**
 * An empty map is also what a correctly-configured deployment with no labels
 * returns, so a broken document is indistinguishable from "none configured"
 * unless it says so. The symptom customers see is every business showing as its
 * realm slug, or as nothing at all, across every phone at once.
 */
function reportMalformedConfig(raw: string, detail: string) {
  if (reportedMalformedConfig === raw) {
    return;
  }
  reportedMalformedConfig = raw;
  logger.error(
    JSON.stringify({
      event: 'tenant_discovery_config_unreadable',
      detail,
      consequence: 'no tenant display names are available on any mobile client',
    }),
  );
}

/** Configured label for one realm, or undefined when none is configured. */
export function tenantDisplayName(realm?: string) {
  return realm ? configuredTenantLabels().get(realm) : undefined;
}
