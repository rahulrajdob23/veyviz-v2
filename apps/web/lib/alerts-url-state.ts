const LAST_URL_PREFIX = 'veyviz:alerts:last-url:v2:';
const ACTIVE_SCOPE_KEY = 'veyviz:alerts:active-scope';

const SCOPE_PARAMS = [
  'alertId',
  'incidentId',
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

function scopeKey(scope: string) {
  return `${LAST_URL_PREFIX}${encodeURIComponent(scope)}`;
}

export function hasExplicitAlertsScope(params: URLSearchParams) {
  return SCOPE_PARAMS.some((key) => params.has(key));
}

export function clearLinkedAlertSearch(search: string) {
  const params = new URLSearchParams(search);
  params.delete('alertId');
  params.delete('incidentId');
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

export function readRememberedAlertsUrl(scope: string | null) {
  if (!scope) return null;
  try {
    return localStorage.getItem(scopeKey(scope));
  } catch {
    return null;
  }
}

export function rememberAlertsUrl(scope: string | null, search: string) {
  if (!scope) return;
  try {
    if (search) localStorage.setItem(scopeKey(scope), search);
    else localStorage.removeItem(scopeKey(scope));
  } catch {
    // URL state still works when browser storage is unavailable.
  }
}

export function clearRememberedAlertsUrl(legacyTenant?: string) {
  try {
    const activeScope = sessionStorage.getItem(ACTIVE_SCOPE_KEY);
    if (activeScope) localStorage.removeItem(scopeKey(activeScope));
    sessionStorage.removeItem(ACTIVE_SCOPE_KEY);
    if (legacyTenant) {
      localStorage.removeItem(`veyviz:alerts:last-url:${encodeURIComponent(legacyTenant.trim().toLowerCase())}`);
    }
    sessionStorage.removeItem('veyviz:alerts:active-tenant');
  } catch {
    // Logout remains best-effort when browser storage is unavailable.
  }
}

export function clearPreviousAlertsScope(scope: string) {
  try {
    const previousScope = sessionStorage.getItem(ACTIVE_SCOPE_KEY);
    if (previousScope && previousScope !== scope) {
      localStorage.removeItem(scopeKey(previousScope));
    }
    sessionStorage.setItem(ACTIVE_SCOPE_KEY, scope);
    return Boolean(previousScope && previousScope !== scope);
  } catch {
    // Storage is optional; the authenticated scope still gates reads.
    return false;
  }
}
