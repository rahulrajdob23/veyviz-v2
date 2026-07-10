import { expect, test, type APIRequestContext } from '@playwright/test';

test.describe('auth entry surfaces', () => {
  test.setTimeout(120_000);

  async function fetchPublicAsset(path: string, request: APIRequestContext) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await request.get(path);
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, attempt * 250));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${path}`);
  }

  test('protected routes redirect fresh browsers to tenant discovery login', async ({
    request,
    baseURL,
  }) => {
    const localizeRoute = (route: string) => (route === '/' ? '/en' : `/en${route}`);
    const routes = ['/', '/alerts?severity=high', '/analytics?foo=1', '/settings', '/inventory'];

    for (const route of routes) {
      const response = await request.get(`${baseURL}${route}`, { maxRedirects: 0 });
      expect(response.status()).toBe(307);

      const location = response.headers().location;
      expect(location, `Missing redirect location for ${route}`).toBeTruthy();
      const localizedUrl = new URL(location!, baseURL);
      expect(`${localizedUrl.pathname}${localizedUrl.search}`).toBe(localizeRoute(route));

      const localizedResponse = await request.get(location!, { maxRedirects: 0 });
      expect(localizedResponse.status()).toBe(307);

      const localizedRedirect = localizedResponse.headers().location;
      expect(localizedRedirect, `Missing localized redirect for ${route}`).toBeTruthy();

      const redirectedUrl = new URL(localizedRedirect!, baseURL);
      expect(redirectedUrl.pathname).toBe('/en/login');
      expect(redirectedUrl.searchParams.get('callbackUrl')).toBe(localizeRoute(route));
      expect(redirectedUrl.searchParams.get('tenant')).toBeNull();
    }
  });

  test('login without tenant shows tenant discovery instead of direct Keycloak redirect', async ({
    page,
  }) => {
    await page.goto('/en/login', { waitUntil: 'domcontentloaded' });

    await expect(page.getByLabel(/work email/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /continue/i })).toBeVisible();
  });

  test('workspace discovery forwards the entered email as Keycloak login hint', async ({
    page,
  }) => {
    await page.route('**/api/auth/discovery', async (route) => {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'single',
          tenant: { realm: 'tenant-a', displayName: 'Tenant A' },
        }),
      });
    });
    await page.route('**/api/auth/csrf', async (route) => {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ csrfToken: 'csrf-token' }),
      });
    });
    await page.route('**/api/auth/signin/keycloak**', async (route) => {
      await route.fulfill({ status: 200, body: 'ok' });
    });

    await page.goto('/en/login?callbackUrl=%2Falerts', { waitUntil: 'domcontentloaded' });
    const emailInput = page.locator('#tenant-email');
    await emailInput.click();
    await emailInput.pressSequentially('Alice@Example.COM');
    await expect(emailInput).toHaveValue('Alice@Example.COM');

    const signInRequestPromise = page.waitForRequest('**/api/auth/signin/keycloak**');
    await page.getByRole('button', { name: /continue/i }).click();
    const signInRequest = await signInRequestPromise;
    const signInUrl = new URL(signInRequest.url());

    expect(signInUrl.searchParams.get('tenant')).toBe('tenant-a');
    expect(signInUrl.searchParams.get('login_hint')).toBe('alice@example.com');
    expect(signInRequest.postData()).toContain('callbackUrl=%2Falerts');
  });

  test('remembered workspace email prepopulates, updates, and clears from the checkbox', async ({
    page,
  }) => {
    await page.route('**/api/auth/discovery', async (route) => {
      let body: { email?: string } = {};
      try {
        body = route.request().postDataJSON() as { email?: string };
      } catch {
        body = {};
      }
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'single',
          tenant: {
            realm: body.email === 'bob@example.com' ? 'tenant-b' : 'tenant-a',
            displayName: body.email === 'bob@example.com' ? 'Tenant B' : 'Tenant A',
          },
        }),
      });
    });
    await page.route('**/api/auth/csrf', async (route) => {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ csrfToken: 'csrf-token' }),
      });
    });
    await page.route('**/api/auth/signin/keycloak**', async (route) => {
      await route.fulfill({ status: 200, body: 'ok' });
    });

    await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
    await page.locator('#tenant-email').click();
    await page.locator('#tenant-email').pressSequentially('alice@example.com');
    await expect(page.locator('#tenant-email')).toHaveValue('alice@example.com');
    await page.getByLabel(/remember this email on this device/i).check();
    await Promise.all([
      page.waitForRequest('**/api/auth/signin/keycloak**'),
      page.getByRole('button', { name: /continue/i }).click(),
    ]);

    await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
    await expect(page.getByLabel(/work email/i)).toHaveValue('alice@example.com');
    await expect(page.getByLabel(/remember this email on this device/i)).toBeChecked();

    await page.locator('#tenant-email').click();
    await page.locator('#tenant-email').fill('');
    await page.locator('#tenant-email').pressSequentially('bob@example.com');
    await expect(page.locator('#tenant-email')).toHaveValue('bob@example.com');
    await Promise.all([
      page.waitForRequest('**/api/auth/signin/keycloak**'),
      page.getByRole('button', { name: /continue/i }).click(),
    ]);

    await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
    await expect(page.getByLabel(/work email/i)).toHaveValue('bob@example.com');
    await page.getByLabel(/remember this email on this device/i).uncheck();
    await Promise.all([
      page.waitForRequest('**/api/auth/signin/keycloak**'),
      page.getByRole('button', { name: /continue/i }).click(),
    ]);
    await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
    await expect(page.getByLabel(/work email/i)).toHaveValue('');
    await expect(page.getByLabel(/remember this email on this device/i)).not.toBeChecked();
  });

  test('direct tenant login uses saved email only for the matching tenant', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'vv_login_identifier_pref',
        JSON.stringify({
          email: 'alice@example.com',
          tenantRealm: 'tenant-a',
          updatedAt: Date.now(),
        }),
      );
    });
    await page.route('**/api/auth/csrf', async (route) => {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ csrfToken: 'csrf-token' }),
      });
    });
    await page.route('**/api/auth/signin/keycloak**', async (route) => {
      await route.fulfill({ status: 200, body: 'ok' });
    });

    const matchingRequestPromise = page.waitForRequest('**/api/auth/signin/keycloak**');
    await page.goto('/en/login?tenant=tenant-a', { waitUntil: 'domcontentloaded' });
    const matchingRequest = await matchingRequestPromise;
    expect(new URL(matchingRequest.url()).searchParams.get('login_hint')).toBe('alice@example.com');

    const mismatchedRequestPromise = page.waitForRequest('**/api/auth/signin/keycloak**');
    await page.goto('/en/login?tenant=tenant-b', { waitUntil: 'domcontentloaded' });
    const mismatchedRequest = await mismatchedRequestPromise;
    expect(new URL(mismatchedRequest.url()).searchParams.get('login_hint')).toBeNull();
  });

  test('login error clears stale auth cookies and explains session expiry', async ({
    page,
    context,
    baseURL,
  }) => {
    const cookieUrl = baseURL ?? 'http://127.0.0.1:3100';
    await context.addCookies([
      {
        name: 'next-auth.session-token',
        value: 'stale-session',
        url: cookieUrl,
      },
      {
        name: 'vv_tenant',
        value: 'legacy-tenant',
        url: cookieUrl,
      },
    ]);

    await page.goto('/en/login?error=SessionExpired&tenant=demo', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByText('Your secure session expired. Sign in again to continue.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /continue to secure sign in/i })).toBeVisible();

    const cookies = await context.cookies();
    expect(cookies.find((cookie) => cookie.name === 'next-auth.session-token')).toBeUndefined();
  });

  test('login page reaches Keycloak or shows a retryable sign-in error', async ({ browser }) => {
    const keycloakUrlPattern = /keycloak|realms|protocol\/openid-connect/i;
    const tenant = process.env.E2E_DEFAULT_TENANT ?? 'demo';

    const runAttempt = async () => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      try {
        await page.goto(`/en/login?tenant=${encodeURIComponent(tenant)}`, {
          waitUntil: 'domcontentloaded',
        });

        const retryButton = page.getByRole('button', { name: /continue to secure sign in/i });

        const assertRetryableLoginFailure = async () => {
          await expect(retryButton).toBeVisible();
          const errorParam = new URL(page.url()).searchParams.get('error');
          if (!errorParam) {
            await expect(page.getByText(/secure sign-in could not be started/i)).toBeVisible();
          }
        };

        const assertReachedKeycloak = async () => {
          await page.waitForURL(keycloakUrlPattern, { timeout: 10_000 });
          await expect(page.locator('input[name="username"]').first()).toBeVisible();
          await expect(page.locator('input[name="password"]').first()).toBeVisible();
        };

        try {
          await assertReachedKeycloak();
          return true;
        } catch {
          const landedOnDiscovery = await page.getByLabel(/work email/i).isVisible().catch(() => false);
          if (landedOnDiscovery && !new URL(page.url()).searchParams.get('tenant')) {
            return false;
          }
          await assertRetryableLoginFailure();
          await retryButton.click();
          await Promise.race([assertReachedKeycloak(), assertRetryableLoginFailure()]);
          return true;
        }
      } finally {
        await context.close();
      }
    };

    if (await runAttempt()) return;
    expect(await runAttempt()).toBe(true);
  });
  test('public PWA assets remain available without auth in dev smoke mode', async ({
    request,
    baseURL,
  }) => {
    const manifest = await fetchPublicAsset(`${baseURL}/manifest.webmanifest`, request);
    const serviceWorker = await fetchPublicAsset(`${baseURL}/sw.js`, request);
    const offlinePage = await fetchPublicAsset(`${baseURL}/offline.html`, request);

    expect(manifest.ok()).toBeTruthy();
    expect(serviceWorker.ok()).toBeTruthy();
    expect(offlinePage.ok()).toBeTruthy();
  });
});





