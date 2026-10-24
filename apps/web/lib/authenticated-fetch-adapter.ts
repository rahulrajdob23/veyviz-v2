import {
  authenticatedFetch,
  getAuthenticatedRequestScope,
  isCookieSessionApiRequest,
  getRequestHeaders,
} from './authenticated-fetch';

const nativeFetchByWrapper = new WeakMap<typeof fetch, {
  original: typeof fetch;
  bound: typeof fetch;
}>();

export function installAuthenticatedFetch(scope: string | null, locale?: string): () => void {
  const previous = window.fetch;
  const native = nativeFetchByWrapper.get(previous) ?? {
    original: previous,
    bound: previous.bind(window),
  };
  const wrapper: typeof fetch = async (input, init) => {
    if (locale) {
      const headers = getRequestHeaders(input, init);
      if (!headers['accept-language']) headers['accept-language'] = locale;
      init = { ...init, headers };
    }
    if (!isCookieSessionApiRequest(input)) return native.bound(input, init);
    return authenticatedFetch(
      getAuthenticatedRequestScope(input, init) ?? scope,
      input,
      init,
      native.bound,
    );
  };
  nativeFetchByWrapper.set(wrapper, native);
  window.fetch = wrapper;
  return () => {
    if (window.fetch === wrapper) window.fetch = native.original;
  };
}
