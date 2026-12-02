import { getServiceWorkerBrandPrecacheUrls } from '@/lib/brand-assets';
import {
  PWA_CACHE_PREFIX,
  PWA_CLEAR_RUNTIME_CACHE,
  PWA_SHELL_CACHE,
  PWA_STATIC_CACHE,
} from '@/lib/pwa/cache-names';

const OFFLINE_URL = '/offline.html';
const LOGIN_PATHS = ['/login', '/en/login', '/ar/login'];

export const dynamic = 'force-static';

function renderServiceWorker() {
  const precacheUrls = [OFFLINE_URL, ...getServiceWorkerBrandPrecacheUrls()];

  return `const CACHE_PREFIX = ${JSON.stringify(PWA_CACHE_PREFIX)};
const SHELL_CACHE = ${JSON.stringify(PWA_SHELL_CACHE)};
const STATIC_CACHE = ${JSON.stringify(PWA_STATIC_CACHE)};
const CLEAR_RUNTIME_CACHE = ${JSON.stringify(PWA_CLEAR_RUNTIME_CACHE)};
const OFFLINE_URL = ${JSON.stringify(OFFLINE_URL)};
const LOGIN_PATHS = ${JSON.stringify(LOGIN_PATHS)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener('install', (event) => {
  // Keep an update waiting until the operator chooses the existing Update action. Activating an
  // update here triggers controllerchange while someone may be typing or signing in, and the
  // resulting document reload can discard a form or split the CSRF token from its cookie.
  // The public shell is the only cache we keep across sign-out.
  const shellRequests = PRECACHE_URLS.map((url) =>
    new Request(url, { credentials: 'omit', redirect: 'error' }),
  );
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(shellRequests)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter(
              (name) =>
                name.startsWith(CACHE_PREFIX) && ![SHELL_CACHE, STATIC_CACHE].includes(name),
            )
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (type === CLEAR_RUNTIME_CACHE || type === 'CLEAR_RUNTIME_CACHE') {
    event.waitUntil(
      caches
        .keys()
        .then((cacheNames) =>
          Promise.all(
            cacheNames
              .filter((name) => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE)
              .map((name) => caches.delete(name)),
          ),
        ),
    );
  }
});

function isSameOrigin(url) {
  return url.origin === self.location.origin;
}

function isProtectedPath(pathname) {
  return (
    pathname === '/api' || pathname.startsWith('/api/') ||
    pathname === '/web-api' || pathname.startsWith('/web-api/')
  );
}

function isAuthNavigationPath(pathname) {
  return LOGIN_PATHS.includes(pathname.replace(/\\/$/, ''));
}

function staticCacheFor(url) {
  if (url.pathname.startsWith('/_next/static/')) return STATIC_CACHE;
  if (url.pathname !== '/manifest.webmanifest' && PRECACHE_URLS.includes(url.pathname + url.search)) {
    return SHELL_CACHE;
  }
  return null;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!isSameOrigin(url)) return;
  if (isProtectedPath(url.pathname)) return;
  if (isAuthNavigationPath(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request, { cache: 'no-store' });
        } catch {
          const cachedOffline = await caches
            .open(SHELL_CACHE)
            .then((cache) => cache.match(OFFLINE_URL))
            .catch(() => undefined);
          return cachedOffline ?? new Response('Veyviz is offline. Reconnect and reload this page.', {
            status: 503,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  const cacheName = staticCacheFor(url);
  if (!cacheName || request.headers.has('range')) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName).catch(() => null);
      const cached = await cache?.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      const cacheControl = response.headers.get('cache-control') ?? '';
      if (
        cacheName === STATIC_CACHE &&
        response.status === 200 &&
        !response.redirected &&
        /(?:^|,)\\s*immutable\\b/i.test(cacheControl) &&
        !/(?:^|,)\\s*(?:private|no-cache|no-store)\\b/i.test(cacheControl)
      ) {
        await cache?.put(request, response.clone()).catch(() => undefined);
      }
      return response;
    })().catch(() => Response.error()),
  );
});
`;
}

export function GET() {
  return new Response(renderServiceWorker(), {
    headers: {
      'cache-control': 'public, max-age=0, must-revalidate',
      'content-type': 'application/javascript; charset=utf-8',
      'service-worker-allowed': '/',
    },
  });
}
