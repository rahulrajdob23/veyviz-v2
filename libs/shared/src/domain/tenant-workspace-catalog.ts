export type TenantWorkspaceCatalogEntry = {
  displayName: string;
  siteName?: string;
};

export type TenantWorkspaceCatalog = Record<string, TenantWorkspaceCatalogEntry>;

const SAFE_REALM_KEY = /^[A-Za-z0-9._-]+$/;

export function parseTenantWorkspaceCatalog(
  rawCatalog: string | null | undefined,
): TenantWorkspaceCatalog {
  if (!rawCatalog?.trim()) {
    return {};
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(rawCatalog);
  } catch {
    return {};
  }

  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    return {};
  }

  const catalog: TenantWorkspaceCatalog = {};
  for (const [realm, value] of Object.entries(decoded)) {
    const normalizedRealm = realm.trim();
    if (!SAFE_REALM_KEY.test(normalizedRealm)) {
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      continue;
    }
    const entry = value as Record<string, unknown>;
    const displayName = typeof entry.displayName === 'string' ? entry.displayName.trim() : '';
    if (!displayName) {
      continue;
    }
    const siteName = typeof entry.siteName === 'string' ? entry.siteName.trim() : '';
    catalog[normalizedRealm] = siteName ? { displayName, siteName } : { displayName };
  }

  return catalog;
}

export function resolveTenantWorkspaceEntry(
  tenantId: string | null | undefined,
  rawCatalog: string | null | undefined,
): TenantWorkspaceCatalogEntry | undefined {
  const normalizedTenantId = tenantId?.trim();
  if (!normalizedTenantId) {
    return undefined;
  }

  const catalog = parseTenantWorkspaceCatalog(rawCatalog);
  return catalog[normalizedTenantId] ?? catalog[normalizedTenantId.toLowerCase()];
}

export function resolveTenantWorkspaceName(
  tenantId: string | null | undefined,
  rawCatalog: string | null | undefined,
  fallback: string,
): string {
  const workspaceName = resolveTenantWorkspaceEntry(tenantId, rawCatalog)?.displayName?.trim();
  return workspaceName || fallback;
}
