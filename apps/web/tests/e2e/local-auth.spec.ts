import { expect, test } from '@playwright/test';
import { createLocalSession, signInAs, TEST_BASE_URL } from '@/tests/e2e/helpers/local-auth';

test.describe('local authenticated regression', () => {
  test('authenticated user has visible logout access', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.getByLabel('Open profile menu').click();
    await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible();
  });

  test('admin can access admin-only routes', async ({ page, request }) => {
    await signInAs(page, 'admin');

    await page.goto('/settings', { waitUntil: 'commit' });
    await expect(page).not.toHaveURL(/\/login/);
    await expect(page).toHaveURL(/\/settings(?:\?.*)?$/);

    const { user, target, sessionToken } = await createLocalSession('admin');
    const cookieName =
      target.protocol === 'https:' ? '__Secure-next-auth.session-token' : 'next-auth.session-token';
    const cookieHeader = `vv_tenant=${user.tenant}; ${cookieName}=${sessionToken}`;

    const inventoryResponse = await request.get(`${TEST_BASE_URL}/inventory`, {
      headers: { Cookie: cookieHeader },
      maxRedirects: 1,
    });
    expect(inventoryResponse.status()).toBe(200);
    expect(inventoryResponse.headers().location).toBeUndefined();
  });

  test('operator is redirected away from admin-only routes', async ({ request }) => {
    const { user, target, sessionToken } = await createLocalSession('operator');
    const cookieName =
      target.protocol === 'https:' ? '__Secure-next-auth.session-token' : 'next-auth.session-token';
    const cookieHeader = `vv_tenant=${user.tenant}; ${cookieName}=${sessionToken}`;

    const settingsResponse = await request.get(`${TEST_BASE_URL}/settings`, {
      headers: { Cookie: cookieHeader },
      maxRedirects: 0,
    });
    expect(settingsResponse.status()).toBe(307);
    expect(new URL(settingsResponse.headers().location!, TEST_BASE_URL).pathname).toBe(
      '/en/settings',
    );

    const inventoryResponse = await request.get(`${TEST_BASE_URL}/inventory`, {
      headers: { Cookie: cookieHeader },
      maxRedirects: 0,
    });
    expect(inventoryResponse.status()).toBe(307);
    expect(new URL(inventoryResponse.headers().location!, TEST_BASE_URL).pathname).toBe(
      '/en/inventory',
    );
  });

  test('viewer is redirected away from admin-only routes on direct navigation', async ({
    request,
  }) => {
    const { user, target, sessionToken } = await createLocalSession('viewer');
    const cookieName =
      target.protocol === 'https:' ? '__Secure-next-auth.session-token' : 'next-auth.session-token';
    const cookieHeader = `vv_tenant=${user.tenant}; ${cookieName}=${sessionToken}`;

    for (const route of ['/settings', '/inventory']) {
      const response = await request.get(`${TEST_BASE_URL}${route}`, {
        headers: { Cookie: cookieHeader },
        maxRedirects: 0,
      });
      expect(response.status()).toBe(307);
      expect(new URL(response.headers().location!, TEST_BASE_URL).pathname).toBe(`/en${route}`);
    }
  });

  test('cleared local session is redirected back to login', async ({ page, browser }) => {
    await signInAs(page, 'admin');
    await page.goto('/settings', { waitUntil: 'commit' });
    await expect(page).not.toHaveURL(/\/login/);

    await page.context().clearCookies();
    const freshContext = await browser.newContext({
      baseURL: TEST_BASE_URL,
      ignoreHTTPSErrors: TEST_BASE_URL.startsWith('https://'),
    });
    const freshPage = await freshContext.newPage();
    await freshPage.goto('/settings', { waitUntil: 'commit' }).catch(() => undefined);
    await freshPage.waitForURL(/\/login|realms|protocol\/openid-connect/i, { timeout: 30_000 });
    expect(/\/login|realms|protocol\/openid-connect/i.test(freshPage.url())).toBeTruthy();
    await freshContext.close();
  });
});
