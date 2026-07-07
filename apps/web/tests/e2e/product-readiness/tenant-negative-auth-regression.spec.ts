import { expect, test } from '@playwright/test';

type FeatureCheck = {
  feature: string;
  route: string;
  readApi: string;
  restrictedRoute: string;
};

const FEATURE_CHECKS: FeatureCheck[] = [
  {
    feature: 'dashboard',
    route: '/dashboard',
    readApi: '/web-api/dashboard/summary',
    restrictedRoute: '/settings/users',
  },
  {
    feature: 'alerts',
    route: '/alerts',
    readApi: '/web-api/alerts',
    restrictedRoute: '/alerts/rules',
  },
  {
    feature: 'recordings',
    route: '/recordings',
    readApi: '/web-api/recordings',
    restrictedRoute: '/recordings/storage',
  },
  {
    feature: 'analytics',
    route: '/analytics',
    readApi: '/web-api/analytics/kpis',
    restrictedRoute: '/analytics/admin',
  },
  {
    feature: 'lpr',
    route: '/analytics/lpr',
    readApi: '/web-api/analytics/lpr',
    restrictedRoute: '/analytics/lpr/settings',
  },
  {
    feature: 'drawing-calibration',
    route: '/admin/tools/drawing',
    readApi: '/web-api/topology/cameras',
    restrictedRoute: '/admin/tools/calibration',
  },
  {
    feature: 'access-control',
    route: '/iam',
    readApi: '/web-api/iam/me',
    restrictedRoute: '/iam/roles',
  },
  {
    feature: 'site-topology',
    route: '/inventory',
    readApi: '/web-api/topology/sites',
    restrictedRoute: '/inventory/admin',
  },
  {
    feature: 'settings',
    route: '/settings',
    readApi: '/web-api/features',
    restrictedRoute: '/settings/tenants',
  },
  {
    feature: 'watchlist',
    route: '/watchlist',
    readApi: '/web-api/watchlist',
    restrictedRoute: '/watchlist/sync',
  },
  {
    feature: 'forensics',
    route: '/forensics',
    readApi: '/web-api/forensics/searches',
    restrictedRoute: '/forensics/processors',
  },
  {
    feature: 'reports',
    route: '/reports',
    readApi: '/web-api/reports/summary',
    restrictedRoute: '/reports/settings',
  },
  {
    feature: 'live-video',
    route: '/live',
    readApi: '/web-api/live/cameras',
    restrictedRoute: '/live/admin',
  },
  {
    feature: 'external-ai-service-client-ingest',
    route: '/devices',
    readApi: '/web-api/service-clients',
    restrictedRoute: '/devices/service-clients/admin',
  },
];

const runEnabled = process.env.E2E_PRODUCT_READINESS_RUN === '1';
const tenantAReady = process.env.E2E_TENANT_A_STORAGE_STATE_READY === '1';
const tenantBReady = process.env.E2E_TENANT_B_STORAGE_STATE_READY === '1';
const nonMutatingMode = process.env.E2E_NON_MUTATING_MODE === '1';
const tenantAStorageState = process.env.E2E_TENANT_A_STORAGE_STATE;
const tenantBStorageState = process.env.E2E_TENANT_B_STORAGE_STATE;
const blocker = 'approved QA web/auth tenant pair unavailable';

test.describe('tenant-negative auth regression packet', () => {
  test.setTimeout(120_000);

  test.beforeEach(() => {
    test.skip(
      !runEnabled ||
        !tenantAReady ||
        !tenantBReady ||
        !nonMutatingMode ||
        !tenantAStorageState ||
        !tenantBStorageState,
      blocker,
    );
  });

  for (const check of FEATURE_CHECKS) {
    test(`${check.feature} tenant isolation and permission regression`, async ({
      browser,
      request,
      baseURL,
    }) => {
      const tenantAContext = await browser.newContext({ storageState: tenantAStorageState });
      const tenantBContext = await browser.newContext({ storageState: tenantBStorageState });
      const tenantAPage = await tenantAContext.newPage();
      const tenantBPage = await tenantBContext.newPage();

      try {
        const tenantAResponse = await tenantAPage.goto(`/en${check.route}`, {
          waitUntil: 'domcontentloaded',
        });
        expect(tenantAResponse?.status() ?? 200, `${check.feature} tenant A route`).toBeLessThan(
          500,
        );

        const tenantAText = (await tenantAPage.locator('body').innerText())
          .replace(/\s+/g, ' ')
          .trim();
        expect(tenantAText, `${check.feature} tenant A rendered blank`).not.toEqual('');
        expect(tenantAText, `${check.feature} tenant A runtime error`).not.toMatch(
          /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i,
        );

        const tenantBResponse = await tenantBPage.goto(`/en${check.route}`, {
          waitUntil: 'domcontentloaded',
        });
        expect(tenantBResponse?.status() ?? 200, `${check.feature} tenant B route`).toBeLessThan(
          500,
        );

        const readResponse = await request.get(`${baseURL}${check.readApi}`);
        expect(readResponse.status(), `${check.feature} read API`).toBeLessThan(500);

        const restrictedResponse = await tenantBPage.goto(`/en${check.restrictedRoute}`, {
          waitUntil: 'domcontentloaded',
        });
        const restrictedStatus = restrictedResponse?.status() ?? 200;
        const restrictedText = (await tenantBPage.locator('body').innerText())
          .replace(/\s+/g, ' ')
          .trim();

        expect(
          restrictedStatus === 401 ||
            restrictedStatus === 403 ||
            restrictedStatus === 404 ||
            /forbidden|permission|unauthorized|not found|access denied/i.test(restrictedText),
          `${check.feature} read-only tenant B restricted route`,
        ).toEqual(true);
      } finally {
        await tenantAContext.close();
        await tenantBContext.close();
      }
    });
  }
});
