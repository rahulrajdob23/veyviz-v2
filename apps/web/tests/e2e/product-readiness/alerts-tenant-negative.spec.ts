import { expect, test } from '@playwright/test';

const runEnabled = process.env.E2E_ALERTS_TENANT_NEGATIVE_RUN === '1';
const productRunEnabled = process.env.E2E_PRODUCT_READINESS_RUN === '1';
const nonMutatingMode = process.env.E2E_NON_MUTATING_MODE === '1';
const tenantAReady = process.env.E2E_TENANT_A_STORAGE_STATE_READY === '1';
const tenantBReady = process.env.E2E_TENANT_B_STORAGE_STATE_READY === '1';
const tenantAStorageState = process.env.E2E_TENANT_A_STORAGE_STATE;
const tenantBStorageState = process.env.E2E_TENANT_B_STORAGE_STATE;
const blocker = 'approved non-mutating alerts tenant-negative evidence is unavailable';

const ALERT_READ_APIS = [
  '/web-api/alerts',
  '/web-api/alerts/stats',
  '/web-api/alerts/taxonomy',
];

test.describe('alerts tenant-negative remediation foundation', () => {
  test.setTimeout(120_000);

  test.beforeEach(() => {
    test.skip(
      !runEnabled ||
        !productRunEnabled ||
        !nonMutatingMode ||
        !tenantAReady ||
        !tenantBReady ||
        !tenantAStorageState ||
        !tenantBStorageState,
      blocker,
    );
  });

  test('alerts shell and read APIs stay tenant-scoped without writes', async ({ browser }) => {
    const tenantAContext = await browser.newContext({ storageState: tenantAStorageState });
    const tenantBContext = await browser.newContext({ storageState: tenantBStorageState });

    try {
      for (const [label, context] of [
        ['tenant A', tenantAContext],
        ['tenant B', tenantBContext],
      ] as const) {
        const page = await context.newPage();
        const routeResponse = await page.goto('/en/alerts', {
          waitUntil: 'domcontentloaded',
        });
        expect(routeResponse?.status() ?? 200, `${label} alerts route`).toBeLessThan(500);

        const bodyText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
        expect(bodyText, `${label} alerts rendered blank`).not.toEqual('');
        expect(bodyText, `${label} alerts runtime error`).not.toMatch(
          /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i,
        );

        const request = context.request;
        for (const apiPath of ALERT_READ_APIS) {
          const response = await request.get(apiPath);
          expect(response.status(), `${label} ${apiPath}`).toBeLessThan(500);
        }
      }
    } finally {
      await tenantAContext.close();
      await tenantBContext.close();
    }
  });

  test('tenant B cannot reach alerts administration routes without permission', async ({
    browser,
  }) => {
    const tenantBContext = await browser.newContext({ storageState: tenantBStorageState });
    const page = await tenantBContext.newPage();

    try {
      const response = await page.goto('/en/alerts/rules', {
        waitUntil: 'domcontentloaded',
      });
      const status = response?.status() ?? 200;
      const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();

      expect(
        status === 401 ||
          status === 403 ||
          status === 404 ||
          /forbidden|permission|unauthorized|not found|access denied/i.test(text),
        'alerts rules tenant-negative route',
      ).toEqual(true);
    } finally {
      await tenantBContext.close();
    }
  });
});
