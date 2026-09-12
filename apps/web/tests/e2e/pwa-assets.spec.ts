import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { GET as getServiceWorker } from '../../app/sw.js/route';
import { createServiceWorkerUpdateCoordinator } from '../../lib/pwa/service-worker-update';

test('manifest exposes install metadata', async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/manifest.webmanifest`);
  expect(response.ok()).toBeTruthy();
  expect(response.headers()['content-type']).toContain('application/manifest+json');

  const manifest = (await response.json()) as {
    display: string;
    icons?: Array<{ sizes?: string; src?: string }>;
    name: string;
    short_name: string;
    start_url: string;
  };

  expect(manifest.name).toBe('Veyviz Hub');
  expect(manifest.short_name).toBe('Veyviz');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(
    manifest.icons?.some((icon) => icon.src?.startsWith('/veyviz-icon-light-192.png?v=')),
  ).toBeTruthy();
  expect(
    manifest.icons?.some((icon) => icon.src?.startsWith('/veyviz-icon-light-512.png?v=')),
  ).toBeTruthy();
  expect(manifest.icons?.some((icon) => icon.src?.startsWith('/pwa-'))).toBeFalsy();
});

test('service worker and offline fallback are published', async ({ request, baseURL }) => {
  const [serviceWorker, offlinePage] = await Promise.all([
    request.get(`${baseURL}/sw.js`),
    request.get(`${baseURL}/offline.html`),
  ]);

  expect(serviceWorker.ok()).toBeTruthy();
  expect(await serviceWorker.text()).toContain('OFFLINE_URL');

  expect(offlinePage.ok()).toBeTruthy();
  expect(await offlinePage.text()).toContain('offline');
});

test('global layout advertises the PWA manifest', async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/login`);
  expect(response.ok()).toBeTruthy();

  const html = await response.text();
  expect(html).toContain('rel="manifest"');
  expect(html).toContain('/manifest.webmanifest');
  expect(html).toContain('name="theme-color"');
  expect(html).toContain('#0f62fe');
});

test('offline shell is cached while auth entry stays network-only', async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.goto('/offline.html');
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) {
      throw new Error('Service workers are not supported in this browser context.');
    }

    const registration = await navigator.serviceWorker.register('/sw.js');
    if (registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }

    await navigator.serviceWorker.ready;
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), undefined, {
    timeout: 20_000,
  });

  const readCachedAuthEntry = async () =>
    page.evaluate(async () => {
      const cacheNames = await caches.keys();
      const shellCacheName = cacheNames.find((name) => name.startsWith('veyviz-pwa-shell-'));
      if (!shellCacheName) return null;
      const cache = await caches.open(shellCacheName);
      for (const path of ['/en/login', '/login']) {
        const response = await cache.match(path);
        if (response) {
          return {
            path,
            text: await response.text(),
          };
        }
      }
      return null;
    });

  const readCachedOfflineShell = async () =>
    page.evaluate(async () => {
      const cacheNames = await caches.keys();
      const shellCacheName = cacheNames.find((name) => name.startsWith('veyviz-pwa-shell-'));
      if (!shellCacheName) return null;
      const cache = await caches.open(shellCacheName);
      const response = await cache.match('/offline.html');
      return response ? response.text() : null;
    });

  await expect.poll(readCachedOfflineShell).not.toBeNull();
  await expect.poll(readCachedAuthEntry).toBeNull();

  await context.setOffline(true);
  const offlineShell = await readCachedOfflineShell();
  expect(offlineShell).toMatch(/offline/i);
  expect(await readCachedAuthEntry()).toBeNull();

  await context.setOffline(false);
});

test('a waiting update preserves an ongoing login until explicit activation reloads once', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const serviceWorker = await getServiceWorker().text();
  const updateCoordinatorSource = createServiceWorkerUpdateCoordinator.toString();
  let workerVersion = 1;
  let documentRequests = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/sw.js') {
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'application/javascript; charset=utf-8',
        'service-worker-allowed': '/',
      });
      response.end(`${serviceWorker}\n// browser-update-fixture-v${workerVersion}`);
      return;
    }
    if (url.pathname === '/csrf') {
      response.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': 'fixture-csrf=paired; Path=/; SameSite=Lax',
      });
      response.end(JSON.stringify({ csrfToken: 'paired' }));
      return;
    }
    if (url.pathname !== '/') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('fixture asset');
      return;
    }

    documentRequests += 1;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html>
      <html><body>
        <form id="login-form">
          <label for="email">Work email</label>
          <input id="email" name="email" type="email">
          <button type="submit">Continue to Secure Sign In</button>
        </form>
        <script>
          const updateCoordinator = (${updateCoordinatorSource})();
          navigator.serviceWorker.addEventListener('controllerchange', () => {
            updateCoordinator.handleControllerChange(() => {
              sessionStorage.setItem(
                'fixture-reloads',
                String(Number(sessionStorage.getItem('fixture-reloads') || '0') + 1),
              );
              window.location.reload();
            });
          });
          window.acceptWaitingUpdate = (worker) => {
            updateCoordinator.requestActivation(worker);
          };
          document.querySelector('#login-form').addEventListener('submit', async (event) => {
            event.preventDefault();
            const response = await fetch('/csrf');
            const payload = await response.json();
            document.body.dataset.authStarted = 'true';
            document.body.dataset.csrfPaired = String(
              payload.csrfToken === 'paired' && document.cookie.includes('fixture-csrf=paired'),
            );
          });
        </script>
      </body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${address.port}`;
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await context.newPage();
  try {
    await page.goto(origin);
    const email = page.getByLabel('Work email');
    await email.fill('Alice@Example.COM');
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      if (!registration.active) {
        throw new Error('Initial service worker did not activate.');
      }
    });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    // A first install claims the page. It must not silently reload and discard the form.
    expect(documentRequests).toBe(1);
    await expect(email).toHaveValue('Alice@Example.COM');

    await page.getByRole('button', { name: /continue/i }).click();
    await expect.poll(() => page.locator('body').getAttribute('data-auth-started')).toBe('true');
    await expect(page.locator('body')).toHaveAttribute('data-csrf-paired', 'true');

    workerVersion = 2;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) throw new Error('Missing service worker registration.');
      await registration.update();
    });
    await page.waitForFunction(async () =>
      Boolean((await navigator.serviceWorker.getRegistration())?.waiting),
    );

    // Installing the changed worker leaves it waiting: login state and the paired CSRF state stay
    // in the same document until the customer explicitly accepts the update.
    expect(documentRequests).toBe(1);
    await expect(email).toHaveValue('Alice@Example.COM');
    await expect(page.locator('body')).toHaveAttribute('data-csrf-paired', 'true');

    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration?.waiting) throw new Error('Missing waiting service worker.');
        (
          window as typeof window & { acceptWaitingUpdate(worker: ServiceWorker): void }
        ).acceptWaitingUpdate(registration.waiting);
      }),
    ]);
    expect(documentRequests).toBe(2);
    expect(await page.evaluate(() => sessionStorage.getItem('fixture-reloads'))).toBe('1');
  } finally {
    await context.close();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
