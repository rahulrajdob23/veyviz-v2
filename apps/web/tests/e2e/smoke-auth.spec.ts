import { expect, test } from '@playwright/test';

test('unauthenticated dashboard request redirects to login', async ({ page }) => {
  await page.goto('/');
  await page.waitForURL(/\/login|realms|protocol\/openid-connect/i, { timeout: 30_000 });
  expect(/\/login|realms|protocol\/openid-connect/i.test(page.url())).toBeTruthy();
});

test('forbidden query token parameter is rejected', async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/alerts?access_token=forbidden`);
  expect(response.status()).toBe(400);
  await expect(response.json()).resolves.toMatchObject({
    error: 'query token parameters are not allowed',
  });
});
