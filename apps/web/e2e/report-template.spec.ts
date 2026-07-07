import { expect, test, type Page } from '@playwright/test';
import {
  createSparseEnterpriseReportFixture,
  enterpriseReportFixture,
} from './helpers/enterprise-report-fixture';

async function seedLocalSession(page: Page) {
  await page.context().addCookies([
    {
      name: 'auth_token',
      value: 'dummy-admin-token',
      domain: '127.0.0.1',
      path: '/',
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
    },
    {
      name: 'tenant',
      value: 'demo',
      domain: '127.0.0.1',
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax',
    },
  ]);
}

test.describe('enterprise report preview and review flows', () => {
  test('renders the enterprise HTML preview and review surfaces', async ({ page }) => {
    await seedLocalSession(page);

    await page.route('**/api/v1/auth/profile*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            sub: 'admin-user',
            username: 'admin',
            roles: ['admin'],
            permissions: ['report.template_data.read'],
          },
          tenant: { id: 'demo', slug: 'demo' },
        }),
      });
    });

    await page.route('**/web-api/reports/template-data**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: enterpriseReportFixture }),
      });
    });

    await page.route('**/web-api/reports/template-html**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          html: '<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Traffic & Occupancy</section><section>Alerts, Anomalies & Infrastructure</section><section>Methodology & Caveats</section><div>Veyviz HQ</div></main></body></html>',
        }),
      });
    });

    await page.goto('/en/reports/template?headless=1', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Enterprise HTML Preview')).toBeVisible();
    await expect(page.getByText(enterpriseReportFixture.meta.reportId)).toBeVisible();
    await expect(page.getByRole('button', { name: /^print$/i })).toBeVisible();

    const frame = page.frameLocator('iframe[title="Enterprise report preview"]');
    await expect(frame.getByText('Veyviz Intelligence Report')).toBeVisible();
    await expect(frame.getByText('Traffic & Occupancy')).toBeVisible();
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toBeVisible();
    await expect(frame.getByText('Methodology & Caveats')).toBeVisible();
    await expect(frame.getByText('Veyviz HQ')).toBeVisible();

    await page.getByRole('tab', { name: /review/i }).click();
    await expect(page.getByText('Top Alert')).toBeVisible();
    await expect(page.getByText('Top Entry')).toBeVisible();
    await expect(page.locator('pre')).toContainText(enterpriseReportFixture.meta.reportId);
  });

  test('keeps sparse enterprise previews useful without empty placeholder sections', async ({ page }) => {
    await seedLocalSession(page);
    const sparseFixture = createSparseEnterpriseReportFixture();

    await page.route('**/api/v1/auth/profile*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            sub: 'admin-user',
            username: 'admin',
            roles: ['admin'],
            permissions: ['report.template_data.read'],
          },
          tenant: { id: 'demo', slug: 'demo' },
        }),
      });
    });

    await page.route('**/web-api/reports/template-data**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: sparseFixture }),
      });
    });

    await page.route('**/web-api/reports/template-html**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          html: '<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Methodology & Caveats</section></main></body></html>',
        }),
      });
    });

    await page.goto('/en/reports/template?headless=1', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Enterprise HTML Preview')).toBeVisible();
    const frame = page.frameLocator('iframe[title="Enterprise report preview"]');
    await expect(frame.getByText('Methodology & Caveats')).toBeVisible();
    await expect(frame.getByText('Traffic & Occupancy')).toHaveCount(0);
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toHaveCount(0);
  });
});
