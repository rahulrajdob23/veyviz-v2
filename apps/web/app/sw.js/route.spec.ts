import { runInNewContext } from 'node:vm';
import { PWA_CLEAR_RUNTIME_CACHE, PWA_SHELL_CACHE, PWA_STATIC_CACHE } from '@/lib/pwa/cache-names';
import { GET } from './route';

const origin = 'https://pwa.test';

async function loadWorker() {
  const handlers = new Map<string, (event: unknown) => void>();
  const shell = { addAll: jest.fn().mockResolvedValue(undefined), match: jest.fn() };
  const runtime = { match: jest.fn(), put: jest.fn().mockResolvedValue(undefined) };
  const caches = {
    open: jest.fn(async (name: string) => (name === PWA_SHELL_CACHE ? shell : runtime)),
    keys: jest.fn().mockResolvedValue([PWA_SHELL_CACHE, PWA_STATIC_CACHE, 'veyviz-pwa-static-v9', 'other']),
    delete: jest.fn().mockResolvedValue(true),
  };
  const fetch = jest.fn();
  class WorkerRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, origin), init);
    }
  }

  runInNewContext(await GET().text(), {
    self: {
      location: { origin },
      addEventListener: (name: string, listener: (event: unknown) => void) => handlers.set(name, listener),
    },
    caches,
    fetch,
    Request: WorkerRequest,
    Response,
    URL,
  });

  const requestResource = (
    path: string,
    init: { mode?: RequestMode; destination?: RequestDestination; headers?: HeadersInit } = {},
  ) => {
    const respondWith = jest.fn<void, [Promise<Response>]>();
    handlers.get('fetch')?.({
      respondWith,
      request: {
        url: new URL(path, origin).href,
        method: 'GET',
        mode: init.mode ?? 'cors',
        destination: init.destination,
        headers: new Headers(init.headers),
      },
    });
    return respondWith.mock.calls[0]?.[0];
  };
  return { caches, fetch, handlers, requestResource, runtime, shell };
}

describe('PWA service worker update activation', () => {
  it('does not activate an update until the customer chooses the existing Update action', async () => {
    const response = GET();
    const source = await response.text();
    const installHandler = source.match(/self\.addEventListener\('install',[\s\S]*?\n}\);/)?.[0];

    expect(installHandler).toBeDefined();
    expect(installHandler).not.toContain('skipWaiting');
    expect(source).toContain("if (type === 'SKIP_WAITING')");
    expect(source).toContain('self.skipWaiting()');
  });

  it('keeps auth and private media requests outside the worker cache', async () => {
    const { requestResource, caches, fetch } = await loadWorker();
    for (const path of ['/login', '/en/login', '/ar/login/', '/api/auth/session', '/api', '/web-api']) {
      expect(requestResource(path, { mode: 'navigate' })).toBeUndefined();
    }
    for (const path of ['/web-api/media/alerts/example', '/_next/image?url=%2Fexample', '/media/preview', 'https://other.test/image']) {
      expect(requestResource(path, { destination: 'image' })).toBeUndefined();
    }
    expect(caches.open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fetches protected pages without the HTTP cache and falls back only to the public shell', async () => {
    const { requestResource, shell, runtime, fetch } = await loadWorker();
    const page = new Response('fresh page');
    fetch.mockResolvedValueOnce(page);
    await expect(requestResource('/ar/alerts?incident=example', { mode: 'navigate' })).resolves.toBe(page);
    expect(fetch).toHaveBeenCalledWith(expect.objectContaining({ mode: 'navigate' }), { cache: 'no-store' });

    fetch.mockRejectedValueOnce(new Error('Offline'));
    const fallback = new Response('offline shell');
    shell.match.mockResolvedValueOnce(fallback);
    await expect(requestResource('/ar/alerts?incident=example', { mode: 'navigate' })).resolves.toBe(fallback);
    expect(shell.match).toHaveBeenCalledWith('/offline.html');
    expect(runtime.put).not.toHaveBeenCalled();

    const denied = new Response(null, { status: 403 });
    fetch.mockResolvedValueOnce(denied);
    await expect(requestResource('/ar/alerts?incident=example', { mode: 'navigate' })).resolves.toBe(denied);

    fetch.mockRejectedValueOnce(new Error('Offline'));
    const minimalFallback = await requestResource('/ar/alerts', { mode: 'navigate' });
    expect(minimalFallback?.status).toBe(503);
    await expect(minimalFallback?.text()).resolves.toContain('Reconnect');
  });

  it('caches only non-private, complete, non-redirected build assets', async () => {
    const { requestResource, runtime, fetch } = await loadWorker();
    const asset = '/_next/static/chunks/example.js';
    const nonCacheable = [
      new Response('private', { headers: { 'cache-control': 'immutable, private' } }),
      new Response('no-store', { headers: { 'cache-control': 'immutable, no-store' } }),
      new Response('revalidate', { headers: { 'cache-control': 'immutable, no-cache' } }),
      new Response('mutable', { headers: { 'cache-control': 'public, max-age=0' } }),
      new Response('partial', { status: 206, headers: { 'cache-control': 'immutable' } }),
      Object.defineProperty(new Response('redirected', { headers: { 'cache-control': 'immutable' } }), 'redirected', { value: true }),
    ];
    for (const response of nonCacheable) {
      fetch.mockResolvedValueOnce(response);
      await expect(requestResource(asset)).resolves.toBe(response);
    }
    expect(requestResource(asset, { headers: { range: 'bytes=0-9' } })).toBeUndefined();
    expect(runtime.put).not.toHaveBeenCalled();

    const publicAsset = new Response('public', { headers: { 'cache-control': 'public, immutable' } });
    fetch.mockResolvedValueOnce(publicAsset);
    await expect(requestResource(asset)).resolves.toBe(publicAsset);
    expect(runtime.put).toHaveBeenCalledWith(
      expect.objectContaining({ url: origin + asset }),
      expect.any(Response),
    );
  });

  it('precaches a public shell and retains it when wiping current and old runtime caches', async () => {
    const { caches, handlers, shell } = await loadWorker();
    const waitUntil = jest.fn<void, [Promise<void>]>();
    handlers.get('install')?.({ waitUntil });
    await waitUntil.mock.calls[0]?.[0];
    const requests = shell.addAll.mock.calls[0]?.[0] as Request[];
    expect(requests.some((request) => new URL(request.url).pathname === '/offline.html')).toBe(true);
    expect(requests.every((request) => request.credentials === 'omit' && request.redirect === 'error')).toBe(true);

    handlers.get('message')?.({ data: { type: PWA_CLEAR_RUNTIME_CACHE }, waitUntil });
    await waitUntil.mock.calls[1]?.[0];
    expect(caches.delete.mock.calls.map(([name]) => name)).toEqual([PWA_STATIC_CACHE, 'veyviz-pwa-static-v9']);
  });
});
