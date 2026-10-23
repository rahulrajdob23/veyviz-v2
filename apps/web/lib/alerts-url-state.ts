const LAST_URL_PREFIX = 'veyviz:alerts:last-url:';
const ACTIVE_TENANT_KEY = 'veyviz:alerts:active-tenant';

const SCOPE_PARAMS = [
  'alertId',
  'cameraId',
  'category',
  'floorId',
  'from',
  'query',
  'severity',
  'siteId',
  'tag',
  'timeBasis',
  'to',
  'type',
  'view',
  'zoneId',
];

function tenantKey(tenant: string) {
  return `${LAST_URL_PREFIX}${encodeURIComponent(tenant.trim().toLowerCase())}`;
}

export function resolveAlertsTenant(sessionTenant?: string | null) {
  const authenticatedTenant = sessionTenant?.trim();
  if (authenticatedTenant) return authenticatedTenant;
  if (typeof document === 'undefined') return null;
  const cookie = document.cookie
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith('vv_tenant='))
    ?.slice('vv_tenant='.length);
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie) || null;
  } catch {
    return null;
  }
}

export function hasExplicitAlertsScope(params: URLSearchParams) {
  return SCOPE_PARAMS.some((key) => params.has(key));
}

export function clearLinkedAlertSearch(search: string) {
  const params = new URLSearchParams(search);
  params.delete('alertId');
  return params.toString();
}

export function resolveAlertsSearch(currentSearch: string, rememberedSearch?: string | null) {
  const current = new URLSearchParams(currentSearch);
  if (hasExplicitAlertsScope(current) || !rememberedSearch) return currentSearch;

  const resolved = new URLSearchParams(rememberedSearch);
  for (const key of ['page', 'limit', 'sort', 'sortDirection']) {
    const value = current.get(key);
    if (value !== null) resolved.set(key, value);
  }
  current.forEach((value, key) => {
    if (!SCOPE_PARAMS.includes(key) && !['page', 'limit', 'sort', 'sortDirection'].includes(key)) {
      resolved.set(key, value);
    }
  });
  return resolved.toString();
}

export function readRememberedAlertsUrl(tenant: string) {
  try {
    return localStorage.getItem(tenantKey(tenant));
  } catch {
    return null;
  }
}

export function rememberAlertsUrl(tenant: string, search: string) {
  try {
    if (search) localStorage.setItem(tenantKey(tenant), search);
    else localStorage.removeItem(tenantKey(tenant));
  } catch {
    // URL state still works when browser storage is unavailable.
  }
}

export function clearRememberedAlertsUrl(tenant: string) {
  try {
    localStorage.removeItem(tenantKey(tenant));
    if (sessionStorage.getItem(ACTIVE_TENANT_KEY) === tenant) {
      sessionStorage.removeItem(ACTIVE_TENANT_KEY);
    }
  } catch {
    // Logout remains best-effort when browser storage is unavailable.
  }
}

export function clearPreviousTenantAlertsUrl(tenant: string) {
  try {
    const previousTenant = sessionStorage.getItem(ACTIVE_TENANT_KEY);
    if (previousTenant && previousTenant !== tenant) {
      localStorage.removeItem(tenantKey(previousTenant));
    }
    sessionStorage.setItem(ACTIVE_TENANT_KEY, tenant);
  } catch {
    // Tenant isolation still follows the authenticated URL scope.
  }
}
