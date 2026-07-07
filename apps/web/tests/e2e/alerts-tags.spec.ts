import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import { installForensicsBrowserStubs } from './helpers/forensics-fixtures';

const accessSummary = {
  principalType: 'user' as const,
  principalIds: ['alerts-admin@example.test'],
  roles: ['admin'],
  permissions: ['alerts.alerts.read'],
  scopedPermissions: [],
};

async function mockAlertsPageApis(page: Page) {
  await page.route('**/web-api/legal/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
        currentRequiredDocuments: [],
      }),
    });
  });

  await page.route('**/web-api/iam/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(accessSummary),
    });
  });

  await page.route('**/web-api/ws-ticket*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'alerts-ticket' }),
    });
  });

  await page.route('**/web-api/alerts/taxonomy*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            key: 'watchlist_match',
            label: 'Watchlist match',
            category: 'suspicious',
            enabled: true,
            isDefault: true,
          },
          {
            key: 'lpr_restricted_vehicle',
            label: 'Restricted vehicle',
            category: 'suspicious',
            enabled: true,
            isDefault: true,
          },
        ],
      }),
    });
  });

  await page.route('**/web-api/alerts*', async (route) => {
    const tag = new URL(route.request().url()).searchParams.get('tag');
    const alerts = [
      {
        id: 'alert-watchlist-1',
        ts: 1770000000000,
        cameraId: 'cam-entrance',
        cameraName: 'Entrance Camera',
        type: 'watchlist_match',
        severity: 'critical',
        category: 'suspicious',
        payloadShort: 'Watchlist match: Ava Sentinel',
        watchlistPersonId: 'person-1',
        alertTags: ['Watchlist', 'VIP entrance'],
      },
      {
        id: 'alert-lpr-1',
        ts: 1770000060000,
        cameraId: 'cam-basement',
        cameraName: 'Basement Exit',
        type: 'lpr_restricted_vehicle',
        severity: 'high',
        category: 'suspicious',
        payloadShort: 'Restricted vehicle plate match',
        alertTags: ['Restricted vehicle'],
      },
    ];
    const data = tag ? alerts.filter((alert) => alert.alertTags.includes(tag)) : alerts;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data,
        meta: { page: 1, limit: 200, total: data.length },
      }),
    });
  });

  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [{ id: 'floor-1', name: 'Ground Floor', siteId: 'site-1' }] }),
    });
  });

  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'site-1', name: 'Mall Site' }] }),
    });
  });

  await page.route('**/web-api/zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'zone-1', name: 'Entrance Zone', floorId: 'floor-1' }] }),
    });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'cam-entrance',
            cameraId: 'cam-entrance',
            name: 'Entrance Camera',
            siteId: 'site-1',
            agentId: 'floor-1',
            zoneId: 'zone-1',
          },
          {
            id: 'cam-basement',
            cameraId: 'cam-basement',
            name: 'Basement Exit',
            siteId: 'site-1',
            agentId: 'floor-1',
            zoneId: 'zone-1',
          },
        ],
      }),
    });
  });
}

test('alerts table renders alert tags and filters by tag', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await installForensicsBrowserStubs(page);
  await mockAlertsPageApis(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto('/en/alerts', { waitUntil: 'domcontentloaded' });

  const entranceAlert = page.getByTestId('alert-row-alert-watchlist-1');
  const basementAlert = page.getByTestId('alert-row-alert-lpr-1');

  await expect(page.getByRole('heading', { name: 'Alerts' })).toBeVisible();
  await expect(entranceAlert).toContainText('VIP entrance');
  await expect(basementAlert).toContainText('Restricted vehicle');

  await page.getByLabel('Toggle options panel').click();
  await page.getByRole('combobox').filter({ hasText: 'All tags' }).click();
  await page.getByRole('option', { name: 'VIP entrance' }).click();

  await expect(entranceAlert).toContainText('Watchlist match: Ava Sentinel');
  await expect(basementAlert).toHaveCount(0);
});

test('alerts table headers keep even spacing across desktop and tablet widths', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await installForensicsBrowserStubs(page);
  await mockAlertsPageApis(page);

  for (const viewport of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'tablet-landscape', width: 1024, height: 768 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/en/alerts', { waitUntil: 'domcontentloaded' });

    const headerBoxes = await page.getByTestId('alerts-table-header').evaluate((header) =>
      Array.from(header.children).map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          text: node.textContent?.trim() ?? '',
          left: rect.left,
          right: rect.right,
          width: rect.width,
        };
      }),
    );

    const visibleHeaders = headerBoxes.filter((box) => box.width > 0);
    expect(visibleHeaders.length, `${viewport.name} visible header count`).toBeGreaterThanOrEqual(
      7,
    );

    for (let index = 1; index < visibleHeaders.length; index += 1) {
      const previous = visibleHeaders[index - 1];
      const current = visibleHeaders[index];
      expect(
        current.left - previous.right,
        `${viewport.name} spacing between ${previous.text} and ${current.text}`,
      ).toBeGreaterThanOrEqual(12);
    }

    const severity = visibleHeaders.find((box) => /severity/i.test(box.text));
    const category = visibleHeaders.find((box) => /category/i.test(box.text));
    const tags = visibleHeaders.find((box) => /tags/i.test(box.text));
    expect(severity?.width, `${viewport.name} severity width`).toBeGreaterThanOrEqual(104);
    expect(category?.width, `${viewport.name} category width`).toBeGreaterThanOrEqual(124);
    expect(tags?.width, `${viewport.name} tags width`).toBeGreaterThanOrEqual(132);

    const overflow = await page.evaluate(() => ({
      body: document.body.scrollWidth - document.body.clientWidth,
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(overflow.body, `${viewport.name} body horizontal overflow`).toBeLessThanOrEqual(2);
    expect(overflow.document, `${viewport.name} document horizontal overflow`).toBeLessThanOrEqual(
      2,
    );
  }
});
