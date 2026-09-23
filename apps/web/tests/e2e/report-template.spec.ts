import { expect, test } from '@playwright/test';
import {
  createSparseEnterpriseReportFixture,
  enterpriseReportFixture,
} from '@/tests/e2e/helpers/enterprise-report-fixture';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const fullHtml = `<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Executive Summary</section><section>Sampled Legacy Movement (Not Auditable)</section><section>Alerts, Anomalies & Infrastructure</section><section>Methodology & Caveats</section><div>${enterpriseReportFixture.meta.siteName}</div></main></body></html>`;
const sparseHtml =
  '<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Methodology & Caveats</section></main></body></html>';

test.describe('enterprise report preview and output flows', () => {
  test('uses the linked site for the first preview request and keeps manual refresh controls', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');

    const requestUrls: string[] = [];
    await page.route('**/web-api/reports/template-data**', async (route) => {
      requestUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: enterpriseReportFixture }),
      });
    });
    await page.route('**/web-api/reports/template-html**', async (route) => {
      requestUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ html: fullHtml }),
      });
    });

    await page.goto('/en/reports/template?site=r1a-test-mall', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByText('Enterprise HTML Preview')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => requestUrls.length).toBe(2);

    const initialRequests = requestUrls.slice(0, 2);
    expect(initialRequests.map((url) => new URL(url).searchParams.get('site'))).toEqual([
      'r1a-test-mall',
      'r1a-test-mall',
    ]);

    const siteInput = page.getByPlaceholder('Site (optional)');
    await expect(siteInput).toHaveValue('r1a-test-mall');
    await siteInput.fill('manually-selected-site');
    await page.getByRole('button', { name: 'Refresh preview' }).click();
    await expect.poll(() => requestUrls.length).toBe(4);

    const refreshedRequests = requestUrls.slice(2, 4);
    expect(refreshedRequests.map((url) => new URL(url).searchParams.get('site'))).toEqual([
      'manually-selected-site',
      'manually-selected-site',
    ]);
  });

  test('renders the enterprise HTML preview and review surfaces from canonical report data', async ({
    page,
  }) => {
    expect(enterpriseReportFixture.meta.reportId).toBe('enterprise-2026-09-07');
    expect(enterpriseReportFixture.meta.generatedAt).toBe('2026-09-08T02:00:00.000Z');
    expect(enterpriseReportFixture.meta.dateFrom).toBe('2026-09-07T01:30:00.000Z');
    expect(enterpriseReportFixture.meta.dateTo).toBe('2026-09-08T01:30:00.000Z');
    expect(enterpriseReportFixture.meta.window).toBe(
      'Sep 7, 2026 07:00 to Sep 8, 2026 07:00 (Asia/Kolkata)',
    );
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

    await expect(page.getByText('Enterprise HTML Preview')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(enterpriseReportFixture.meta.reportId)).toBeVisible();
    await expect(
      page.getByText(`${enterpriseReportFixture.dataQuality.coveragePct}%`),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^print$/i })).toBeVisible();
    await expect(page.locator('iframe[title="Enterprise report preview"]')).toBeVisible();

    const frame = page.frameLocator('iframe[title="Enterprise report preview"]');
    await expect(frame.getByText('Veyviz Intelligence Report')).toBeVisible();
    await expect(frame.getByText('Sampled Legacy Movement (Not Auditable)')).toBeVisible();
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toBeVisible();
    await expect(frame.getByText('Methodology & Caveats')).toBeVisible();
    await expect(frame.getByText(enterpriseReportFixture.meta.siteName)).toBeVisible();

    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await expect(
      page.getByText(`${enterpriseReportFixture.dataQuality.coveragePct}%`),
    ).toBeVisible();
    await expect(page.getByText('Top Alert')).toBeVisible();
    await expect(page.getByText('Sampled top entry (not auditable)')).toBeVisible();
    await expect(page.getByText(/Estimated people in this place/)).toBeVisible();
    await expect(page.getByTestId('report-mall-people-estimate')).toHaveText('128');
    await expect(page.getByText('Current Occupancy')).toHaveCount(0);
    await expect(page.getByRole('tabpanel', { name: 'Review' })).not.toContainText(
      'totalOccupancy',
    );
    await expect(page.getByRole('tabpanel', { name: 'Review' })).not.toContainText('avgOccupancy');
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
    await expect(frame.getByText('Sampled Legacy Movement (Not Auditable)')).toHaveCount(0);
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await expect(page.getByText('Top Alert')).toBeVisible();
    await expect(page.getByText('Sampled top entry (not auditable)')).toBeVisible();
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
          summary: {
            occupancy: [{ avg: 42, peak: 87 }],
          },
          display: {
            text: enterpriseReportFixture.summary.text,
            status: enterpriseReportFixture.summary.status,
          },
          site: enterpriseReportFixture.meta.siteName,
          window: {
            from: Date.parse(enterpriseReportFixture.meta.dateFrom!),
            to: Date.parse(enterpriseReportFixture.meta.dateTo!),
          },
        }),
      });
    });

    await page.goto('/en/reports', { waitUntil: 'domcontentloaded' });

    const reportInputs = page.locator('form input:not([type="checkbox"])');
    await reportInputs.nth(0).fill('90');
    await reportInputs.nth(1).fill('Veyviz HQ');
    await page.locator('form input[type="checkbox"]').check();

    await page.getByRole('button', { name: /run/i }).click();
    await page.getByText('Support details').click();
    await expect(page.getByText(enterpriseReportFixture.meta.reportId)).toBeVisible();
    await expect(page.getByText('"email": true')).toHaveCount(0);
    await expect(page.getByText('Email — o***z@gmail.com')).toBeVisible();
    await expect(
      page.locator('dd').filter({ hasText: 'Submitted to messaging service' }),
    ).toBeVisible();
    await expect(page.getByText(/smtp-report-1/)).toHaveCount(0);
    await expect(page.getByText('oarlanzeraz@gmail.com')).toHaveCount(0);

    await page.getByRole('button', { name: /load summary/i }).click();
    await expect(page.getByTestId('report-summary-result')).toContainText(
      enterpriseReportFixture.summary.text ?? '',
    );
    await expect(page.getByText('"avg": 42')).toHaveCount(0);
    await expect(page.getByText('"peak": 87')).toHaveCount(0);

    const idempotencyKey = payloads[0]?.body.idempotencyKey;
    expect(idempotencyKey).toEqual(expect.any(String));
    expect(payloads[1]?.body.idempotencyKey).toBe(idempotencyKey);
    expect(payloads).toEqual([
      {
        path: '/web-api/reports/run',
        body: {
          windowMs: 5_400_000,
          site: 'Veyviz HQ',
          email: true,
          idempotencyKey,
        },
      },
      {
        path: '/web-api/reports/summary',
        body: {
          windowMs: 5_400_000,
          site: 'Veyviz HQ',
          email: true,
          idempotencyKey,
        },
      },
    ]);
  });
});
