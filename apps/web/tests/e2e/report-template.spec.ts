import { expect, test } from '@playwright/test';
import {
  createSparseEnterpriseReportFixture,
  enterpriseReportFixture,
} from '@/tests/e2e/helpers/enterprise-report-fixture';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const fullHtml = `<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Executive Summary</section><section>Traffic & Occupancy</section><section>Alerts, Anomalies & Infrastructure</section><section>Methodology & Caveats</section><div>${enterpriseReportFixture.meta.siteName}</div></main></body></html>`;
const sparseHtml =
  '<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Methodology & Caveats</section></main></body></html>';

test.describe('enterprise report preview and output flows', () => {
  test('renders the enterprise HTML preview and review surfaces from canonical report data', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');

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
        body: JSON.stringify({ html: fullHtml }),
      });
    });

    await page.goto('/en/reports/template?headless=1', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Enterprise HTML Preview')).toBeVisible();
    await expect(page.getByText(enterpriseReportFixture.meta.reportId)).toBeVisible();
    await expect(
      page.getByText(`${enterpriseReportFixture.dataQuality.coveragePct}%`),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^print$/i })).toBeVisible();
    await expect(page.locator('iframe[title="Enterprise report preview"]')).toBeVisible();

    const frame = page.frameLocator('iframe[title="Enterprise report preview"]');
    await expect(frame.getByText('Veyviz Intelligence Report')).toBeVisible();
    await expect(frame.getByText('Traffic & Occupancy')).toBeVisible();
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toBeVisible();
    await expect(frame.getByText('Methodology & Caveats')).toBeVisible();
    await expect(frame.getByText(enterpriseReportFixture.meta.siteName)).toBeVisible();

    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await expect(
      page.getByText(`${enterpriseReportFixture.dataQuality.coveragePct}%`),
    ).toBeVisible();
    await expect(page.getByText('Top Alert')).toBeVisible();
    await expect(page.getByText('Top Entry')).toBeVisible();
    await expect(page.getByText('Current Occupancy')).toBeVisible();
    await expect(page.locator('pre')).toContainText(enterpriseReportFixture.meta.reportId);
  });

  test('keeps sparse enterprise previews useful without empty placeholder sections', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');

    const sparseFixture = createSparseEnterpriseReportFixture();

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
        body: JSON.stringify({ html: sparseHtml }),
      });
    });

    await page.goto('/en/reports/template?headless=1', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Enterprise HTML Preview')).toBeVisible();
    await expect(page.getByText('Coverage')).toBeVisible();
    await expect(page.getByText(`${sparseFixture.dataQuality.coveragePct}%`)).toBeVisible();
    await expect(page.locator('iframe[title="Enterprise report preview"]')).toBeVisible();

    const frame = page.frameLocator('iframe[title="Enterprise report preview"]');
    await expect(frame.getByText('Methodology & Caveats')).toBeVisible();
    await expect(frame.getByText('Traffic & Occupancy')).toHaveCount(0);
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await expect(page.getByText('Top Alert')).toBeVisible();
    await expect(page.getByText('Top Entry')).toBeVisible();
  });

  test('submits report review and output requests with deterministic payloads', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');

    const payloads: Array<{ path: string; body: Record<string, unknown> }> = [];

    await page.route('**/web-api/reports/run', async (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
      payloads.push({ path: '/web-api/reports/run', body });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          reportId: enterpriseReportFixture.meta.reportId,
          generatedAt: enterpriseReportFixture.meta.generatedAt,
          email: true,
        }),
      });
    });
    await page.route(
      `**/web-api/reports/${enterpriseReportFixture.meta.reportId}/deliveries`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'report-delivery-1',
                channel: 'email',
                provider: 'smtp',
                status: 'sent',
                recipientMasked: 'o***z@gmail.com',
                providerMessageId: 'smtp-report-1',
                acceptedAt: enterpriseReportFixture.meta.generatedAt,
              },
            ],
          }),
        });
      },
    );

    await page.route('**/web-api/reports/summary', async (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
      payloads.push({ path: '/web-api/reports/summary', body });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          summary: enterpriseReportFixture.summary.text,
          status: enterpriseReportFixture.summary.status,
          reportId: enterpriseReportFixture.meta.reportId,
        }),
      });
    });

    await page.goto('/en/reports', { waitUntil: 'domcontentloaded' });

    const reportInputs = page.locator('form input:not([type="checkbox"])');
    await reportInputs.nth(0).fill('90');
    await reportInputs.nth(1).fill('Veyviz HQ');
    await page.locator('form input[type="checkbox"]').check();

    await page.getByRole('button', { name: /run/i }).click();
    await expect(page.locator('pre')).toContainText(enterpriseReportFixture.meta.reportId);
    await expect(page.locator('pre')).toContainText('"email": true');
    await expect(page.getByText(/email \/ smtp/i)).toBeVisible();
    await expect(page.getByText(/smtp-report-1/)).toBeVisible();
    await expect(page.getByText('oarlanzeraz@gmail.com')).toHaveCount(0);

    await page.getByRole('button', { name: /load summary/i }).click();
    await expect(page.locator('pre')).toContainText(enterpriseReportFixture.summary.text ?? '');

    expect(payloads).toEqual([
      {
        path: '/web-api/reports/run',
        body: {
          windowMs: 5_400_000,
          site: 'Veyviz HQ',
          email: true,
        },
      },
      {
        path: '/web-api/reports/summary',
        body: {
          windowMs: 5_400_000,
          site: 'Veyviz HQ',
          email: true,
        },
      },
    ]);
  });
});
