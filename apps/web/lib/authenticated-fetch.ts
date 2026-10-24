import { AUTHENTICATED_SCOPE_HEADER, AUTHENTICATED_SCOPE_CHANGED_EVENT } from './authenticated-scope';

export function getRequestHeaders(input: RequestInfo | URL, init?: RequestInit) {
  const headers: Record<string, string> = {};
  const copy = (source?: HeadersInit) => {
    if (Array.isArray(source)) {
      source.forEach(([key, value]) => { headers[key.toLowerCase()] = value; });
    } else if (source && typeof (source as Headers).forEach === 'function') {
      (source as Headers).forEach((value, key) => { headers[key.toLowerCase()] = value; });
    } else if (source) {
      Object.entries(source).forEach(([key, value]) => { headers[key.toLowerCase()] = value; });
    }
  };
  if (typeof input === 'object' && 'headers' in input) copy(input.headers);
  copy(init?.headers);
  return headers;
}

function requestUrl(input: RequestInfo | URL) {
  const value = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
  return { url: new URL(value, origin), origin };
}

export function getAuthenticatedRequestScope(input: RequestInfo | URL, init?: RequestInit) {
  return getRequestHeaders(input, init)[AUTHENTICATED_SCOPE_HEADER];
}

export function isCookieSessionApiRequest(input: RequestInfo | URL) {
  const { url, origin } = requestUrl(input);
  return url.origin === origin &&
    /^\/(web-api(?:\/|$)|api\/live(?:\/|$))/.test(url.pathname) &&
    !/^\/web-api\/live\/client(?:\/|$)/.test(url.pathname);
}

/** Bind a protected request to the login that created it, even if another tab changes cookies. */
export async function authenticatedFetch(
  scope: string | null,
  input: RequestInfo | URL,
  init?: RequestInit,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (!scope) throw new Error('Authenticated session is not available.');
  const { url, origin } = requestUrl(input);
  if (url.origin !== origin || !/^\/(web-api|api)\//.test(url.pathname)) {
    throw new Error('Authenticated requests must use the same-origin Hub API.');
  }
  const headers = getRequestHeaders(input, init);
  headers[AUTHENTICATED_SCOPE_HEADER] = scope;
  const response = await fetcher(input, { ...init, headers });
  if (response.status === 409 && response.headers?.get(AUTHENTICATED_SCOPE_HEADER) === 'changed' &&
      typeof window !== 'undefined') {
    window.dispatchEvent(new Event(AUTHENTICATED_SCOPE_CHANGED_EVENT));
  }
  return response;
}
