import { expect, test } from '@playwright/test';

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
