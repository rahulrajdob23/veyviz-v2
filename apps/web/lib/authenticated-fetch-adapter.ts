import {
  authenticatedFetch,
  getAuthenticatedRequestScope,
  isCookieSessionApiRequest,
} from './authenticated-fetch';

const nativeFetchByWrapper = new WeakMap<typeof fetch, {
  original: typeof fetch;
  bound: typeof fetch;
}>();

export function installAuthenticatedFetch(scope: string | null): () => void {
  const previous = window.fetch;
  const native = nativeFetchByWrapper.get(previous) ?? {
    original: previous,
    bound: previous.bind(window),
  };
  const wrapper: typeof fetch = async (input, init) => {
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
