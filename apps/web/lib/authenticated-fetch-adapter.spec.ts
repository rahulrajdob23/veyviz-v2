import { installAuthenticatedFetch } from './authenticated-fetch-adapter';
import { AUTHENTICATED_SCOPE_HEADER, AUTHENTICATED_SCOPE_CHANGED_EVENT } from './authenticated-scope';

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const nativeFetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
  new Response('{}', { status: 200 }),
);

beforeEach(() => {
  nativeFetch.mockClear();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { origin: 'http://localhost' }, fetch: nativeFetch, dispatchEvent: jest.fn(),
  } });
});
afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

it.each(['/web-api/sites', '/api/live/control', 'http://localhost/web-api/cameras'])(
  'binds a protected request to the installed lifetime: %s', async (path) => {
    const cleanup = installAuthenticatedFetch('scope-a');
    await window.fetch(path);
    expect(nativeFetch).toHaveBeenCalledTimes(1);
    expect(nativeFetch).toHaveBeenCalledWith(path, expect.objectContaining({
      headers: { [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' },
    }));
    expect(nativeFetch.mock.contexts[0]).toBe(window);
    cleanup();
    expect(window.fetch).toBe(nativeFetch);
  },
);

it.each(([
  { 'X-Veyviz-Auth-Scope': 'scope-a', accept: 'application/json' },
  [['X-Veyviz-Auth-Scope', 'scope-a'], ['accept', 'application/json']],
  new Headers({ 'X-Veyviz-Auth-Scope': 'scope-a', accept: 'application/json' }),
] as HeadersInit[]).map((headers) => [headers] as const))('preserves an explicit retired scope so the BFF can reject it', async (headers) => {
  installAuthenticatedFetch('scope-b');
  await window.fetch('/web-api/sites', { headers });
  expect(nativeFetch).toHaveBeenCalledWith('/web-api/sites', expect.objectContaining({
    headers: { [AUTHENTICATED_SCOPE_HEADER]: 'scope-a', accept: 'application/json' },
  }));
});

it('fails closed with unresolved authority and permits an explicitly captured scope', async () => {
  installAuthenticatedFetch(null);
  await expect(window.fetch('/web-api/sites')).rejects.toThrow('Authenticated session is not available');
  expect(nativeFetch).not.toHaveBeenCalled();
  await window.fetch('/web-api/sites', { headers: { [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' } });
  expect(nativeFetch).toHaveBeenCalledTimes(1);
});

it('keeps a BFF cookie-change denial bound to the old installed scope', async () => {
  installAuthenticatedFetch('scope-a');
  nativeFetch.mockImplementationOnce(async () => new Response('{}', {
    status: 409, headers: { [AUTHENTICATED_SCOPE_HEADER]: 'changed' },
  }));
  const response = await window.fetch('/web-api/sites');
  expect(response.status).toBe(409);
  expect(nativeFetch.mock.calls[0][1]?.headers).toEqual({ [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' });
  expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: AUTHENTICATED_SCOPE_CHANGED_EVENT }));
});

it('retains a scope already captured in a Request object', async () => {
  installAuthenticatedFetch('scope-b');
  const request = new Request('http://localhost/web-api/sites', {
    headers: { [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' },
  });
  await window.fetch(request);
  expect(nativeFetch.mock.calls[0][0]).toBe(request);
  expect(nativeFetch.mock.calls[0][1]?.headers).toEqual({ [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' });
});

it('preserves Request bodies, credentials, signals and headers, with init scope taking precedence', async () => {
  installAuthenticatedFetch('scope-current');
  const request = new Request('http://localhost/web-api/reports', {
    method: 'POST', body: '{"requested":true}', credentials: 'include',
    headers: { [AUTHENTICATED_SCOPE_HEADER]: 'scope-request', 'content-type': 'application/json' },
  });
  const controller = new AbortController();
  await window.fetch(request, { signal: controller.signal,
    headers: [[AUTHENTICATED_SCOPE_HEADER.toUpperCase(), 'scope-init']] });
  const [forwarded, init] = nativeFetch.mock.calls[0];
  expect(forwarded).toBe(request);
  expect(request.bodyUsed).toBe(false);
  expect(request.credentials).toBe('include');
  expect(init?.signal).toBe(controller.signal);
  expect(init?.headers).toEqual({ [AUTHENTICATED_SCOPE_HEADER]: 'scope-init', 'content-type': 'application/json' });
  expect(await request.text()).toBe('{"requested":true}');
});

it('handles a URL object without rewriting it', async () => {
  installAuthenticatedFetch('scope-a');
  const url = new URL('http://localhost/web-api/sites');
  await window.fetch(url);
  expect(nativeFetch.mock.calls[0][0]).toBe(url);
  expect(nativeFetch.mock.calls[0][1]?.headers).toEqual({ [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' });
});

it.each([
  'https://other.example.invalid/web-api/sites', '/api/auth/session', '/api/auth/signout',
  '/api/public/config', '/api/live-other/control', '/web-apiary/sites',
  '/web-api/live/client/cameras', '/web-api/live/client', '/assets/camera.png',
])('forwards an incompatible or public path without injecting a scope: %s', async (path) => {
  installAuthenticatedFetch(null);
  const init = { credentials: 'omit' as const, headers: { accept: 'application/json' } };
  await window.fetch(path, init);
  expect(nativeFetch).toHaveBeenCalledWith(path, init);
  expect(nativeFetch.mock.calls[0][1]).toBe(init);
});

it('does not stack adapters or restore a retired wrapper during out-of-order cleanup', async () => {
  const cleanupA = installAuthenticatedFetch('scope-a');
  const cleanupB = installAuthenticatedFetch('scope-b');
  const wrapperB = window.fetch;
  cleanupA();
  expect(window.fetch).toBe(wrapperB);
  await window.fetch('/web-api/sites');
  expect(nativeFetch).toHaveBeenCalledTimes(1);
  expect(nativeFetch.mock.calls[0][1]?.headers).toEqual({ [AUTHENTICATED_SCOPE_HEADER]: 'scope-b' });
  cleanupB();
  expect(window.fetch).toBe(nativeFetch);
  cleanupA();
  expect(window.fetch).toBe(nativeFetch);
});

it('supports StrictMode setup-cleanup-setup and preserves unrelated fetch replacements', async () => {
  const cleanupFirst = installAuthenticatedFetch('scope-a');
  cleanupFirst();
  const cleanupSecond = installAuthenticatedFetch('scope-a');
  await window.fetch('/web-api/sites');
  expect(nativeFetch).toHaveBeenCalledTimes(1);
  cleanupSecond();
  expect(window.fetch).toBe(nativeFetch);
  const cleanupThird = installAuthenticatedFetch('scope-b');
  const replacement = jest.fn(async () => new Response('{}'));
  window.fetch = replacement;
  cleanupThird();
  expect(window.fetch).toBe(replacement);
});
