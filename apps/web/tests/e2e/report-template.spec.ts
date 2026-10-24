import { expect, test } from '@playwright/test';
import {
  createSparseEnterpriseReportFixture,
  enterpriseReportFixture,
} from '@/tests/e2e/helpers/enterprise-report-fixture';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import { createAccessSummary, mockForensicsApis } from '@/tests/e2e/helpers/forensics-fixtures';

test.use({ serviceWorkers: 'block' });

const fullHtml = `<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Executive Summary</section><section>Sampled Legacy Movement (Not Auditable)</section><section>Alerts, Anomalies & Infrastructure</section><section>Methodology & Caveats</section><div>${enterpriseReportFixture.meta.siteName}</div></main></body></html>`;
const sparseHtml =
  '<!doctype html><html><body><main><h1>Veyviz Intelligence Report</h1><section>Methodology & Caveats</section></main></body></html>';

test.describe('isolated report UI preview and output flows', () => {
  test('loads history for the global logical site and ignores an older site response', async ({ page }) => {
    await seedLocalSession(page.context(), 'admin');
    await mockForensicsApis(page, {accessSummary: createAccessSummary(['report.summary.read', 'topology.sites.read'])});
    const requestedSites: string[] = [];
    let releaseOld: (() => void) | undefined;
    const oldResponse = new Promise<void>(resolve => { releaseOld = resolve; });
    await page.route('**/web-api/reports/history**', async route => {
      const site = new URL(route.request().url()).searchParams.get('site') ?? 'all';
      requestedSites.push(site);
      if (site === 'site-1') await oldResponse;
      await route.fulfill({json: {data: [{reportId: `${site}-saved`, filename: `${site}.pdf`,
        contentType: 'application/pdf', version: 'a'.repeat(64), sizeBytes: 12,
        generatedAt: '2026-10-02T00:00:00.000Z', siteId: site,
        siteName: site === 'site-1' ? 'HQ' : 'Annex'}]}}).catch(() => undefined);
    });
    await page.goto('/en/reports?site=site-1');
    await expect.poll(() => requestedSites.includes('site-1')).toBe(true);
    await page.getByRole('combobox', {name: 'HQ', exact: true}).click();
    await page.getByRole('option', {name: 'Annex', exact: true}).click();
    await expect(page.getByTestId('report-artifact-history').locator('[data-report-id="site-2-saved"]')).toBeVisible();
    releaseOld?.();
    await expect(page.getByTestId('report-artifact-history').locator('[data-report-id="site-1-saved"]')).toHaveCount(0);
    expect(requestedSites).toContain('site-2');
  });

  test('ignores a preview from the previous global site after the header changes', async ({ page }) => {
    await seedLocalSession(page.context(), 'admin');
    await mockForensicsApis(page, { accessSummary: createAccessSummary(['report.template_data.read', 'topology.sites.read']) });
    let releaseOld: (() => void) | undefined;
    const oldResponse = new Promise<void>(resolve => { releaseOld = resolve; });
    const scopes: string[] = [];
    await page.route('**/web-api/reports/template-data**', async route => {
      const site = new URL(route.request().url()).searchParams.get('site')!;
      scopes.push(site);
      if (site === 'site-1') await oldResponse;
      const data = { ...enterpriseReportFixture, meta: { ...enterpriseReportFixture.meta, reportId: `${site}-report` } };
      await route.fulfill({ json: { data, html: fullHtml } }).catch(() => undefined);
    });
    await page.goto('/en/reports/template?site=site-1');
    await expect.poll(() => scopes.includes('site-1')).toBe(true);
    await page.getByRole('combobox', { name: 'HQ', exact: true }).click();
    await page.getByRole('option', { name: 'Annex', exact: true }).click();
    await expect(page.getByText('site-2-report', { exact: true })).toBeVisible();
    releaseOld?.();
    await expect(page.getByText('site-1-report', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('report-global-site')).toContainText('Annex');
  });

  test('uses the linked site for the first preview request and keeps manual refresh controls', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');
    await mockForensicsApis(page, { accessSummary: createAccessSummary(['report.template_data.read', 'report.jobs.execute', 'report.summary.read', 'topology.sites.read']) });

    const requestUrls: string[] = [];
    await page.route('**/web-api/reports/template-data**', async (route) => {
      requestUrls.push(route.request().url());
      const query = new URL(route.request().url()).searchParams;
      const to = Date.parse(enterpriseReportFixture.meta.dateTo!);
      const data = { ...enterpriseReportFixture, meta: { ...enterpriseReportFixture.meta,
        runContext: { site: query.get('site')!, from: new Date(to - Number(query.get('windowMs'))).toISOString(),
          to: new Date(to).toISOString() } } };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data, html: fullHtml }),
      });
    });
    await page.route('**/web-api/reports/template-html**', async (route) => {
      throw new Error('Preview must use the HTML paired with its frozen data');
    });

    await page.goto('/en/reports/template?site=site-1', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('heading', { name: 'Report preview', level: 1 })).toBeVisible({
      timeout: 60_000,
    });
    await expect.poll(() => requestUrls.length).toBe(1);

    const initialRequests = requestUrls.slice(0, 1);
    expect(initialRequests.map((url) => new URL(url).searchParams.get('site'))).toEqual([
      'site-1',
    ]);

    await expect(page.getByPlaceholder('Site name (leave empty for every site)')).toHaveCount(0);
    await expect(page.getByTestId('report-global-site')).toContainText('HQ');
    await page.getByRole('combobox', { name: 'HQ', exact: true }).click();
    await page.getByRole('option', { name: 'Annex', exact: true }).click();
    await expect.poll(() => requestUrls.length).toBe(2);
    expect(new URL(requestUrls[1]).searchParams.get('site')).toBe('site-2');
    await expect(page.getByTestId('report-global-site')).toContainText('Annex');
    await page.getByRole('button', { name: 'Refresh preview' }).click();
    await expect.poll(() => requestUrls.length).toBe(3);

    const refreshedRequests = requestUrls.slice(2, 3);
    expect(refreshedRequests.map((url) => new URL(url).searchParams.get('site'))).toEqual([
      'site-2',
    ]);
    const firstKey = new URL(requestUrls[0]).searchParams.get('idempotencyKey');
    const refreshedKey = new URL(requestUrls[2]).searchParams.get('idempotencyKey');
    expect(firstKey).toBeTruthy();
    expect(refreshedKey).not.toBe(firstKey);
    const back = page.getByRole('link', { name: 'Back to reports' });
    const backUrl = new URL(await back.getAttribute('href') ?? '', 'http://example.test');
    expect(backUrl.searchParams.get('idempotencyKey')).toBe(refreshedKey);
    expect(backUrl.searchParams.get('site')).toBe('site-2');
    expect(backUrl.searchParams.get('windowMs')).toBe('3600000');
    let runBody: Record<string, unknown> | undefined;
    await page.route('**/web-api/reports/recipients', route => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ emails: [] }),
    }));
    await page.route('**/web-api/reports/run', async route => {
      runBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reportId: 'fixture-run' }) });
    });
    await back.click();
    await expect(page.locator('form input:not([type="checkbox"])').nth(0)).toHaveValue('60');
    await page.getByRole('button', { name: /run/i }).click();
    await expect.poll(() => runBody?.idempotencyKey).toBe(refreshedKey);
    expect(runBody).toMatchObject({ site: 'site-2', windowMs: 3_600_000, email: false });
  });

  test('keeps the pending preview key after a lost response and allows retry controls', async ({ page }) => {
    await seedLocalSession(page.context(), 'admin');
    const keys: Array<string | null> = [];
    await page.route('**/web-api/reports/template-data**', async route => {
      keys.push(new URL(route.request().url()).searchParams.get('idempotencyKey'));
      if (keys.length === 1) { await route.abort('failed'); return; }
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ data: enterpriseReportFixture, html: fullHtml }) });
    });
    await page.goto('/en/reports/template');
    const previewError = page.locator('main [role="alert"]');
    await expect(previewError).toBeVisible();
    await page.getByRole('button', { name: 'Refresh preview' }).click();
    await expect(previewError).toHaveCount(0);
    await expect.poll(() => keys.length).toBe(2);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[0]).toBeTruthy();
  });

  test('renders the enterprise HTML preview and review surfaces from canonical report data', async ({
    page,
  }) => {
    const alertTotal = enterpriseReportFixture.alerts.total;
    expect(enterpriseReportFixture.alerts.byCategory.reduce((sum, row) => sum + row.count, 0)).toBe(
      alertTotal,
    );
    expect(enterpriseReportFixture.alerts.byType.reduce((sum, row) => sum + row.count, 0)).toBe(
      alertTotal,
    );
    expect(enterpriseReportFixture.alerts.byZone.reduce((sum, row) => sum + row.count, 0)).toBe(
      alertTotal,
    );
    expect(enterpriseReportFixture.alerts.byFloor!.reduce((sum, row) => sum + row.count, 0)).toBe(
      alertTotal,
    );
    expect(
      enterpriseReportFixture.analytics.footfall.entries!.reduce(
        (sum, row) => sum + row.totalIn,
        0,
      ),
    ).toBe(enterpriseReportFixture.analytics.footfall.totalIn);
    expect(
      enterpriseReportFixture.analytics.footfall.entries!.reduce(
        (sum, row) => sum + row.totalOut,
        0,
      ),
    ).toBe(enterpriseReportFixture.analytics.footfall.totalOut);
    expect(enterpriseReportFixture.analytics.footfall.netTally).toBe(
      enterpriseReportFixture.analytics.footfall.totalIn! -
        enterpriseReportFixture.analytics.footfall.totalOut!,
    );
    expect(
      enterpriseReportFixture.cameraHealthBreakdown.online +
        enterpriseReportFixture.cameraHealthBreakdown.offline,
    ).toBe(enterpriseReportFixture.kpis.cameraTotal);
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
        body: JSON.stringify({ data: enterpriseReportFixture, html: fullHtml }),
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

    await expect(
      page.getByRole('heading', { name: 'The report as it will be sent', level: 2 }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(enterpriseReportFixture.meta.reportId)).toBeVisible();
    await expect(
      page.getByText(`${enterpriseReportFixture.dataQuality.coveragePct}%`),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^print$/i })).toBeVisible();
    await expect(page.locator('iframe[title="Report preview"]')).toBeVisible();

    const frame = page.frameLocator('iframe[title="Report preview"]');
    await expect(frame.getByText('Veyviz Intelligence Report')).toBeVisible();
    await expect(frame.getByText('Sampled Legacy Movement (Not Auditable)')).toBeVisible();
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toBeVisible();
    await expect(frame.getByText('Methodology & Caveats')).toBeVisible();
    await expect(frame.getByText(enterpriseReportFixture.meta.siteName)).toBeVisible();

    await page.getByRole('tab', { name: 'Check the figures', exact: true }).click();
    await expect(
      page.getByText(`${enterpriseReportFixture.dataQuality.coveragePct}%`),
    ).toBeVisible();
    await expect(page.getByText('Most common alert')).toBeVisible();
    await expect(page.getByText('Operational', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Busiest entrance')).toBeVisible();
    await expect(page.getByText('Main Lobby', { exact: true })).toBeVisible();
    await expect(page.getByText(/Estimated people in this place/)).toBeVisible();
    await expect(page.getByTestId('report-mall-people-estimate')).toHaveText('128');
    await expect(page.getByText('Current Occupancy')).toHaveCount(0);
    await expect(page.getByRole('tabpanel', { name: 'Check the figures' })).not.toContainText(
      'totalOccupancy',
    );
    await expect(page.getByRole('tabpanel', { name: 'Check the figures' })).not.toContainText(
      'avgOccupancy',
    );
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
        body: JSON.stringify({ data: sparseFixture, html: sparseHtml }),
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

    await expect(
      page.getByRole('heading', { name: 'The report as it will be sent', level: 2 }),
    ).toBeVisible();
    await expect(page.getByText('Data completeness')).toBeVisible();
    await expect(page.getByText(`${sparseFixture.dataQuality.coveragePct}%`)).toBeVisible();
    await expect(page.locator('iframe[title="Report preview"]')).toBeVisible();

    const frame = page.frameLocator('iframe[title="Report preview"]');
    await expect(frame.getByText('Methodology & Caveats')).toBeVisible();
    await expect(frame.getByText('Sampled Legacy Movement (Not Auditable)')).toHaveCount(0);
    await expect(frame.getByText('Alerts, Anomalies & Infrastructure')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Check the figures', exact: true }).click();
    await expect(page.getByText('Most common alert')).toBeVisible();
    await expect(page.getByText('Busiest entrance')).toBeVisible();
  });

  test('submits report review and output requests with deterministic payloads', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');
    await mockForensicsApis(page, { accessSummary: createAccessSummary([
      'report.jobs.execute', 'report.summary.read', 'report.recipients.read', 'report.template_data.read', 'topology.sites.read',
    ]) });

    const payloads: Array<{ path: string; body: Record<string, unknown> }> = [];

    await page.route('**/web-api/reports/recipients', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ emails: ['report-qa@example.test'], delivery: { email: {
          enabled: true, recipientSites: [{ email: 'report-qa@example.test', siteIds: ['site-1'] }],
        } } }),
      });
    });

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
          delivery: { email: { requested: true, jobs: [{
            id: 'report-delivery-1', channel: 'email', provider: 'smtp', state: 'submitted',
            status: 'sent', providerAcceptanceState: 'accepted', recipientMasked: 'o***z@gmail.com',
          }] } },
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
                state: 'submitted',
                providerAcceptanceState: 'accepted',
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

    await page.goto('/en/reports?site=site-1', { waitUntil: 'domcontentloaded' });

    const reportInputs = page.locator('form input:not([type="checkbox"])');
    await reportInputs.nth(0).fill('90');
    await expect(reportInputs).toHaveCount(2);
    await expect(page.getByTestId('report-global-site')).toContainText('HQ');
    await page.locator('form input[type="checkbox"]').check();

    await page.getByRole('button', { name: /run/i }).click();
    await page.getByText('Support details').click();
    await expect(page.getByText(enterpriseReportFixture.meta.reportId)).toBeVisible();
    await expect(page.getByText('"email": true')).toHaveCount(0);
    await expect(page.getByText('Email — o***z@gmail.com')).toBeVisible();
    await expect(
      page.locator('dd').filter({ hasText: 'Sent — waiting for confirmation it arrived' }),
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
    expect(payloads[1]?.body).not.toHaveProperty('idempotencyKey');
    expect(payloads).toEqual([
      {
        path: '/web-api/reports/run',
        body: {
          windowMs: 5_400_000,
          site: 'site-1',
          email: true,
          idempotencyKey,
        },
      },
      {
        path: '/web-api/reports/summary',
        body: {
          windowMs: 5_400_000,
          site: 'site-1',
        },
      },
    ]);
  });

  test('rechecks recipients before submit and prevents the empty-recipient email 400', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');
    await mockForensicsApis(page, { accessSummary: createAccessSummary([
      'report.jobs.execute', 'report.summary.read', 'report.recipients.read', 'report.template_data.read', 'topology.sites.read',
    ]) });

    let recipientChecks = 0;
    let recipientsDisappearOnRefresh = false;
    const runPayloads: Array<Record<string, unknown>> = [];
    const runStatuses: number[] = [];
    await page.route('**/web-api/reports/recipients', async (route) => {
      recipientChecks += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          emails: recipientsDisappearOnRefresh ? [] : ['report-qa@example.test'],
          delivery: { email: { enabled: true,
            recipientSites: recipientsDisappearOnRefresh ? [] : [{ email: 'report-qa@example.test', siteIds: ['site-1'] }],
          } },
        }),
      });
    });
    await page.route('**/web-api/reports/run', async (route) => {
      const payload = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
      runPayloads.push(payload);
      const status = payload.email === true ? 400 : 200;
      runStatuses.push(status);
      await route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(
          status === 400
            ? { message: 'Report email delivery requires at least one configured recipient' }
            : {
                reportId: 'report-empty-recipient-qa',
                generatedAt: enterpriseReportFixture.meta.generatedAt,
                email: false,
              },
        ),
      });
    });
    await page.route('**/web-api/reports/report-empty-recipient-qa/deliveries', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.goto('/en/reports?site=site-1', { waitUntil: 'domcontentloaded' });

    const emailCheckbox = page.locator('form input[type="checkbox"]');
    await expect(emailCheckbox).toBeEnabled();
    await emailCheckbox.check();
    const initialRecipientChecks = recipientChecks;
    recipientsDisappearOnRefresh = true;
    await page.getByRole('button', { name: /run/i }).click();

    await expect.poll(() => recipientChecks).toBeGreaterThan(initialRecipientChecks);
    await expect(
      page.getByText(
        'Email delivery requires a report recipient assigned to this site.',
      ),
    ).toBeVisible();
    await expect(emailCheckbox).toBeDisabled();
    expect(runPayloads).toEqual([]);
    expect(runStatuses).toEqual([]);

    await page.getByRole('button', { name: /run/i }).click();
    await expect.poll(() => runStatuses.length).toBe(1);
    expect(runStatuses).toEqual([200]);
    expect(runPayloads[0]).toMatchObject({ email: false, windowMs: 3_600_000 });
    await page.getByText('Support details').click();
    await expect(page.getByText('report-empty-recipient-qa')).toBeVisible();
  });
});

for (const locale of ['en', 'ar'] as const) {
  test(`${locale} saved report site labels reject unregistered frozen names and never fall back to site IDs`, async ({ page }) => {
    await seedLocalSession(page.context(), 'admin');
    await mockForensicsApis(page, { accessSummary: createAccessSummary(['report.summary.read', 'topology.sites.read']) });
    let siteName: string | undefined = 'North-East Campus';
    await page.route('**/web-api/reports/history**', route => route.fulfill({ json: { data: [{
      reportId: 'operator-report', filename: 'operator-report.pdf', contentType: 'application/pdf',
      version: 'a'.repeat(64), sizeBytes: 12, generatedAt: '2026-10-02T00:00:00.000Z',
      siteId: 'raw-private-site', siteName,
    }] } }));
    await page.goto(`/${locale}/reports?site=site-1`);
    const row = page.getByTestId('report-artifact-history').locator('[data-report-id="operator-report"]');
    await expect(row).toContainText(locale === 'ar' ? 'اسم الموقع غير متاح' : 'Site name unavailable');
    await expect(row).not.toContainText('North-East Campus');
    await expect(row).not.toContainText('raw-private-site');
    siteName = undefined;
    await page.reload();
    await expect(row).toContainText(locale === 'ar' ? 'اسم الموقع غير متاح' : 'Site name unavailable');
    await expect(row).not.toContainText('raw-private-site');
  });
}
