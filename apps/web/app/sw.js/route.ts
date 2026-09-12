import { BRAND_ASSET_VERSION, getServiceWorkerBrandPrecacheUrls } from '@/lib/brand-assets';

const SHELL_CACHE = 'veyviz-pwa-shell-v9';
const STATIC_CACHE = 'veyviz-pwa-static-v9';
const OFFLINE_URL = '/offline.html';
const LOGIN_PATHS = ['/login', '/en/login', '/ar/login'];

export const dynamic = 'force-static';

function renderServiceWorker() {
  const precacheUrls = [OFFLINE_URL, ...getServiceWorkerBrandPrecacheUrls()];

  return `const SHELL_CACHE = ${JSON.stringify(SHELL_CACHE)};
const STATIC_CACHE = ${JSON.stringify(STATIC_CACHE)};
const BRAND_ASSET_VERSION = ${JSON.stringify(BRAND_ASSET_VERSION)};
const OFFLINE_URL = ${JSON.stringify(OFFLINE_URL)};
const LOGIN_PATHS = ${JSON.stringify(LOGIN_PATHS)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener('install', (event) => {
  // Keep an update waiting until the operator chooses the existing Update action. Activating an
  // update here triggers controllerchange while someone may be typing or signing in, and the
  // resulting document reload can discard a form or split the CSRF token from its cookie.
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)));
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
                name.startsWith('veyviz-pwa-') && ![SHELL_CACHE, STATIC_CACHE].includes(name),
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
  if (type === 'CLEAR_RUNTIME_CACHE') {
    event.waitUntil(
      caches
        .keys()
        .then((cacheNames) =>
          Promise.all(
            cacheNames
              .filter((name) => name.startsWith('veyviz-pwa-'))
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
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/web-api/') ||
    pathname.startsWith('/api/')
  );
}

function isAuthNavigationPath(pathname) {
  return LOGIN_PATHS.includes(pathname);
}

function isStaticAsset(request, url) {
  return (
    request.destination === 'style' ||
    request.destination === 'script' ||
    request.destination === 'font' ||
    request.destination === 'image' ||
    url.pathname.startsWith('/_next/static/')
  );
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
        const shellCache = await caches.open(SHELL_CACHE);

        try {
          const response = await fetch(request);
          return response;
        } catch {
          const cachedOffline = await caches.match(OFFLINE_URL);
          return cachedOffline || Response.error();
        }
      })(),
    );
    return;
  }

  if (isStaticAsset(request, url)) {
    event.respondWith(
      caches.match(request).then(async (cached) => {
        const cache = await caches.open(STATIC_CACHE);
        const network = fetch(request)
          .then((response) => {
            if (response.ok) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached);

        return cached || network;
      }),
    );
  }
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
