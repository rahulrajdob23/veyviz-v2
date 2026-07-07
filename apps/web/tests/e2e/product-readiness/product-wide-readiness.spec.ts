import { expect, test } from '@playwright/test';

type FeatureCheck = {
  feature: string;
  route: string;
  readApis: string[];
};

const FEATURE_CHECKS: FeatureCheck[] = [
  { feature: 'dashboard', route: '/dashboard', readApis: ['/web-api/dashboard/summary'] },
  { feature: 'alerts', route: '/alerts', readApis: ['/web-api/alerts'] },
  { feature: 'recordings', route: '/recordings', readApis: ['/web-api/recordings'] },
  { feature: 'analytics', route: '/analytics', readApis: ['/web-api/analytics/kpis'] },
  { feature: 'lpr', route: '/analytics/lpr', readApis: ['/web-api/analytics/lpr'] },
  {
    feature: 'drawing-calibration',
    route: '/admin/tools/drawing',
    readApis: ['/web-api/topology/cameras'],
  },
  { feature: 'access-control', route: '/iam', readApis: ['/web-api/iam/me'] },
  { feature: 'site-topology', route: '/inventory', readApis: ['/web-api/topology/sites'] },
  { feature: 'settings', route: '/settings', readApis: ['/web-api/features'] },
  { feature: 'watchlist', route: '/watchlist', readApis: ['/web-api/watchlist'] },
  { feature: 'forensics', route: '/forensics', readApis: ['/web-api/forensics/searches'] },
  { feature: 'reports', route: '/reports', readApis: ['/web-api/reports/summary'] },
  { feature: 'live-video', route: '/live', readApis: ['/web-api/live/cameras'] },
  {
    feature: 'external-ai-service-client-ingest',
    route: '/devices',
    readApis: ['/web-api/service-clients'],
  },
];

const runEnabled = process.env.E2E_PRODUCT_READINESS_RUN === '1';
const authReady = process.env.E2E_PRODUCT_READINESS_AUTH_READY === '1';
const blocker = 'QA web/auth route unavailable for non-mutating E2E';

test.describe('product-wide non-mutating E2E readiness', () => {
  test.setTimeout(120_000);

  test.beforeEach(() => {
    test.skip(!runEnabled || !authReady, blocker);
  });

  for (const check of FEATURE_CHECKS) {
    test(`${check.feature} has non-mutating route and read API readiness`, async ({
      page,
      request,
      baseURL,
    }) => {
      const routeResponse = await page.goto(`/en${check.route}`, {
        waitUntil: 'domcontentloaded',
      });
      expect(routeResponse?.status() ?? 200, `${check.feature} route response`).toBeLessThan(500);

      const bodyText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
      expect(bodyText, `${check.feature} rendered a blank page`).not.toEqual('');
      expect(bodyText, `${check.feature} surfaced a runtime error`).not.toMatch(
        /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i,
      );

      for (const apiPath of check.readApis) {
        const response = await request.get(`${baseURL}${apiPath}`);
        expect(response.status(), `${check.feature} read API ${apiPath}`).toBeLessThan(500);
      }
    });
  }
});
