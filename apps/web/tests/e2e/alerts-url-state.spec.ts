import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

test.use({ serviceWorkers: 'block' });

const eventTime = Date.UTC(2026, 8, 30, 6, 0, 0);
const alerts = [
  {
    id: 'incident-gate-queue',
    incidentId: 'incident-gate-queue',
    ts: eventTime,
    cameraId: 'cam-05',
    cameraName: 'Main Gate Camera',
    siteId: 'kgf-studio',
    floorId: 'ground-floor',
    floorName: 'Ground Floor',
    zoneId: 'entrance',
    zoneName: 'Entrance',
    type: 'queue_threshold_exceeded',
    severity: 'critical',
    category: 'operational',
    payloadShort: 'Gate queue exceeded its limit',
    payload: { aiRule: { ruleId: 'queue-rule', ruleName: 'Gate queue rule' } },
  },
];

async function mockAlertsApis(page: Page, analyticsNavigation = false) {
  await page.route('**/web-api/legal/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
        currentRequiredDocuments: [],
      }),
    }),
  );
  await page.route('**/web-api/iam/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        principalType: 'user',
        principalIds: ['e2e-admin'],
        roles: ['admin'],
        permissions: [
          'alerts.alerts.read',
          'alerts.stats.read',
          'topology.agents.read',
          ...(analyticsNavigation ? ['analytics.infrastructure.read'] : []),
        ],
        scopedPermissions: [],
      }),
    }),
  );
  await page.route('**/web-api/ws-ticket*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'alerts-url-state' }),
    }),
  );
  await page.route('**/web-api/sites*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'kgf-studio', name: 'Kgf Studio' }] }),
    }),
  );
  await page.route('**/web-api/agents*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'ground-floor', name: 'Ground Floor', siteId: 'kgf-studio' }],
      }),
    }),
  );
  await page.route('**/web-api/zones*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'entrance', name: 'Entrance', floorId: 'ground-floor' }],
      }),
    }),
  );
  await page.route('**/web-api/cameras/registry*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'registry-cam-05',
            cameraId: 'cam-05',
            name: 'Main Gate Camera',
            agentId: 'ground-floor',
            zoneId: 'entrance',
            site: 'kgf-studio',
            streamStatus: 'up',
          },
        ],
      }),
    }),
  );
  await page.route('**/web-api/live/cameras*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    }),
  );
  await page.route('**/web-api/alerts/taxonomy*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            key: 'queue_threshold_exceeded',
            label: 'Queue threshold exceeded',
            category: 'operational',
            enabled: true,
          },
        ],
      }),
    }),
  );
  await page.route(/\/web-api\/alerts\/stats(?:\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ total: 26, byFloor: [], from: 0, to: 0 }),
    }),
  );
  await page.route(/\/web-api\/alerts(?:\?.*)?$/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const cameraId = params.get('cameraId');
    const filteredAlerts = cameraId
      ? alerts.filter((alert) => alert.cameraId === cameraId)
      : alerts;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: filteredAlerts,
        meta: {
          page: Number(params.get('page') ?? 1),
          limit: Number(params.get('limit') ?? 50),
          total: cameraId && filteredAlerts.length === 0 ? 0 : 26,
        },
      }),
    });
  });
  await page.route('**/web-api/alerts/incident-gate-queue/deliveries*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    }),
  );
  if (analyticsNavigation) {
    // UI navigation fixture only; connected owner evidence is collected separately.
    await page.route('**/web-api/analytics/infrastructure*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          floors: 1,
          stores: 0,
          storesPerFloor: 0,
          alertsByFloor: [],
          alertsByZone: [],
        }),
      }),
    );
    await page.route('**/web-api/analytics/queue-breaches*', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: '{}' }),
    );
    await page.route('**/web-api/analytics/operator-facts*', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: '{}' }),
    );
  }
}

test('explicit Dashboard scopes override remembered state; unscoped entry restores this tenant', async ({
  page,
}) => {
  const { user } = await seedLocalSession(page.context(), 'admin');
  const rememberedUrlKey = `veyviz:alerts:last-url:${encodeURIComponent(user.tenant.trim().toLowerCase())}`;
  await mockAlertsApis(page);
  await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ key }) => localStorage.setItem(key, 'siteId=site-old&severity=high'), {
    key: rememberedUrlKey,
  });

  await page.goto('/en/alerts?siteId=kgf-studio&severity=critical', {
    waitUntil: 'domcontentloaded',
  });
  await expect.poll(() => new URL(page.url()).searchParams.get('siteId')).toBe('kgf-studio');
  await expect.poll(() => new URL(page.url()).searchParams.get('severity')).toBe('critical');
  await expect(page.getByTestId('alerts-site-scope')).toHaveText('Site: Kgf Studio');
  // The local list scope is independent of the global context selector.
  await expect(page.getByRole('combobox').filter({ hasText: 'All sites' })).toBeVisible();

  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), rememberedUrlKey))
    .toContain('siteId=kgf-studio');
  await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ key }) => localStorage.setItem(key, 'siteId=site-remembered&severity=high'),
    { key: rememberedUrlKey },
  );
  await page.goto('/en/alerts', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => new URL(page.url()).searchParams.get('siteId')).toBe('site-remembered');
  await expect.poll(() => new URL(page.url()).searchParams.get('severity')).toBe('high');
});

test('local site scope survives cold unknown scope and browser history without changing global context', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockAlertsApis(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/en/alerts?siteId=site-unavailable&severity=critical', {
    waitUntil: 'domcontentloaded',
  });
  const siteScope = page.getByTestId('alerts-site-scope');
  await expect(siteScope).toHaveText('Site: site-unavailable (Site unavailable)');
  await expect(siteScope).toHaveAttribute('role', 'alert');
  const localSite = page.getByRole('combobox', { name: 'Site', exact: true });
  await expect(localSite).toContainText('site-unavailable');
  await localSite.click();
  await page.getByRole('option', { name: 'Kgf Studio', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('siteId')).toBe('kgf-studio');
  await expect(siteScope).toHaveText('Site: Kgf Studio');
  await expect(page.getByRole('combobox').filter({ hasText: 'All sites' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('severity')).toBe('critical');
  await page.goBack();
  await expect(siteScope).toHaveText('Site: site-unavailable (Site unavailable)');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(siteScope).toHaveText('Site: site-unavailable (Site unavailable)');
  expect(new URL(page.url()).searchParams.get('siteId')).toBe('site-unavailable');
});

test('explicit Analytics navigation carries chosen list scope and overrides remembered Alerts filters', async ({
  page,
}) => {
  const { user } = await seedLocalSession(page.context(), 'admin');
  await mockAlertsApis(page, true);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/en/analytics', { waitUntil: 'domcontentloaded' });
  const rememberedUrlKey = `veyviz:alerts:last-url:${encodeURIComponent(user.tenant.trim().toLowerCase())}`;
  await page.evaluate((key) => localStorage.setItem(key, 'siteId=old-site&severity=critical&query=old&page=9'), rememberedUrlKey);
  await page.getByRole('combobox').filter({ hasText: 'All sites' }).click();
  await page.getByRole('option', { name: 'Kgf Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Ground Floor', exact: true }).click();
  await page.getByRole('button', { name: 'Operational', exact: true }).click();
  const link = page.getByRole('link', { name: 'Open Alerts', exact: true });
  await expect(link).toBeVisible();
  const target = new URL((await link.getAttribute('href'))!, page.url());
  for (const [key, value] of Object.entries({
    siteId: 'kgf-studio',
    floorId: 'ground-floor',
    category: 'operational',
    view: 'incidents',
    timeBasis: 'detection_event_time',
  })) {
    expect(target.searchParams.get(key)).toBe(value);
  }
  expect(Number(target.searchParams.get('from'))).toBeLessThan(Number(target.searchParams.get('to')));
  await expect(link).toHaveAttribute('title', /separate from the aggregate count/);
  await link.click();
  await expect(page.getByTestId('alerts-site-scope')).toHaveText('Site: Kgf Studio');
  const actual = new URL(page.url());
  for (const key of ['siteId', 'floorId', 'category', 'view', 'timeBasis', 'from', 'to']) {
    expect(actual.searchParams.get(key)).toBe(target.searchParams.get(key));
  }
  for (const key of ['severity', 'query', 'page']) expect(actual.searchParams.get(key)).toBeNull();
});

test('distinct registry and canonical camera IDs show one named option and preserve the canonical URL', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await mockAlertsApis(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/en/alerts?cameraId=cam-05', { waitUntil: 'domcontentloaded' });
  const camera = page.locator('label').filter({ hasText: /^Camera$/i }).locator('..').getByRole('combobox');
  await expect(camera).toHaveText('Main Gate Camera');
  await camera.click();
  await expect(page.getByRole('option', { name: 'Main Gate Camera', exact: true })).toHaveCount(1);
  await page.getByRole('option', { name: 'All cameras', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('cameraId')).toBeNull();
  await camera.click();
  await page.getByRole('option', { name: 'Main Gate Camera', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('cameraId')).toBe('cam-05');
  await expect(camera).toHaveText('Main Gate Camera');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(camera).toHaveText('Main Gate Camera');
  expect(new URL(page.url()).searchParams.get('cameraId')).toBe('cam-05');
});

test('an unavailable camera scope stays selected and reports an error', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await mockAlertsApis(page);

  await page.goto('/en/alerts?cameraId=camera-from-another-site', {
    waitUntil: 'domcontentloaded',
  });

  await expect(page.locator('p[role="alert"]')).toContainText('camera-from-another-site');
  expect(new URL(page.url()).searchParams.get('cameraId')).toBe('camera-from-another-site');
  await expect(page.getByTestId('alert-row-incident-gate-queue')).toHaveCount(0);
});

test('direct Alerts links and browser history restore filters, sort and pagination', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockAlertsApis(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto(
    `/en/alerts?category=operational&severity=critical&siteId=kgf-studio&cameraId=cam-05&type=queue_threshold_exceeded&from=${eventTime - 3_600_000}&to=${eventTime + 3_600_000}&query=Gate&page=1&limit=25&sort=severity&sortDirection=asc`,
    { waitUntil: 'domcontentloaded' },
  );

  const alertRow = page.getByTestId('alert-row-incident-gate-queue');
  await expect(alertRow).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Sort alerts by Severity descending' }),
  ).toHaveAttribute('aria-pressed', 'true');
  const directUrl = new URL(page.url());
  for (const [key, value] of Object.entries({
    category: 'operational',
    severity: 'critical',
    siteId: 'kgf-studio',
    cameraId: 'cam-05',
    type: 'queue_threshold_exceeded',
    query: 'Gate',
    limit: '25',
    sort: 'severity',
    sortDirection: 'asc',
  })) {
    expect(directUrl.searchParams.get(key)).toBe(value);
  }
  expect(directUrl.searchParams.get('page') ?? '1').toBe('1');

  await page.getByRole('button', { name: 'Go to the next page of alerts' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('2');
  await page.goBack();
  await expect.poll(() => new URL(page.url()).searchParams.get('page') ?? '1').toBe('1');
  await expect(page.getByTestId('alert-row-incident-gate-queue')).toBeVisible();
  await page.goForward();
  await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('2');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('2');

  await page.getByRole('button', { name: 'Sort alerts by Severity descending' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('sortDirection')).toBeNull();
  await expect(
    page.getByRole('button', { name: 'Sort alerts by Severity ascending' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect.poll(() => new URL(page.url()).searchParams.get('sortDirection')).toBe('asc');
  await page.goForward();
  await expect.poll(() => new URL(page.url()).searchParams.get('sortDirection')).toBeNull();
});

test('alert actions keep filter context and link to the exact event recording window', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockAlertsApis(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(
    `/en/alerts?category=operational&severity=critical&siteId=kgf-studio&cameraId=cam-05&type=queue_threshold_exceeded&from=${eventTime - 3_600_000}&to=${eventTime + 3_600_000}&query=Gate`,
    { waitUntil: 'domcontentloaded' },
  );

  await page.getByTestId('alert-row-incident-gate-queue').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const cameraHref = await dialog
    .getByRole('link', { name: 'Open Live Feed' })
    .getAttribute('href');
  const recordingHref = await dialog
    .getByRole('link', { name: 'Find recording near this alert' })
    .getAttribute('href');
  const ruleHref = await dialog.getByRole('link', { name: 'Gate queue rule' }).getAttribute('href');
  expect(cameraHref).toBeTruthy();
  expect(recordingHref).toBeTruthy();
  expect(ruleHref).toBeTruthy();

  const cameraUrl = new URL(cameraHref!, page.url());
  const recordingUrl = new URL(recordingHref!, page.url());
  const ruleUrl = new URL(ruleHref!, page.url());
  expect(cameraUrl.searchParams.get('cameraId')).toBe('cam-05');
  expect(cameraUrl.searchParams.get('siteId')).toBe('kgf-studio');
  for (const [key, value] of Object.entries({
    category: 'operational',
    severity: 'critical',
    siteId: 'kgf-studio',
    cameraId: 'cam-05',
    type: 'queue_threshold_exceeded',
    query: 'Gate',
    from: String(eventTime - 90_000),
    to: String(eventTime + 90_000),
  })) {
    expect(recordingUrl.searchParams.get(key)).toBe(value);
  }
  expect(ruleUrl.searchParams.get('ruleId')).toBe('queue-rule');
  expect(ruleUrl.searchParams.get('siteId')).toBe('kgf-studio');
});
