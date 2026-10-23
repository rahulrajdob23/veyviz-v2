import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

test.use({ serviceWorkers: 'block' });

test('mobile navigation closes after following a link and restores focus after Escape', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDashboardApis(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en', { waitUntil: 'domcontentloaded' });
  const trigger = page.getByRole('button', { name: 'Toggle navigation', exact: true });
  await trigger.click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.locator('a[href="/en/alerts"]').click();
  await expect(page).toHaveURL(/\/en\/alerts/);
  await expect(drawer).toBeHidden();
  await page.locator('main').getByRole('button', { name: 'All', exact: true }).click();
});

const access = {
  principalType: 'user' as const,
  principalIds: ['dashboard-admin@example.test'],
  roles: ['admin'],
  permissions: [
    'dashboard.snapshots.read',
    'alerts.alerts.read',
    'alerts.stats.read',
    'topology.agents.read',
  ],
  scopedPermissions: [],
};

const longSummary = 'X'.repeat(220);

type IncidentFixture = {
  id: string;
  incidentId: string;
  ts: number;
  firstSeenAt: number;
  lastSeenAt: number;
  detectionCount: number;
  cameraId: string;
  cameraName: string;
  siteId: string;
  floorId: string;
  floorName: string;
  zoneId: string;
  zoneName: string;
  type: string;
  severity: 'medium' | 'high' | 'critical';
  category: 'operational' | 'suspicious';
  incidentSummary: string;
  payloadShort: string;
  payload: Record<string, unknown>;
};

function incidentsForWindow(from: number, to: number): IncidentFixture[] {
  const alert = (
    id: string,
    siteId: string,
    severity: IncidentFixture['severity'],
    type: string,
    category: IncidentFixture['category'],
    ts: number,
    detectionCount = 1,
    summary = `Incident ${id}`,
  ): IncidentFixture => ({
    id,
    incidentId: id,
    ts,
    firstSeenAt: ts - (detectionCount - 1) * 60_000,
    lastSeenAt: ts,
    detectionCount,
    cameraId: siteId === 'site-alpha' ? 'cam-alpha' : 'cam-beta',
    cameraName: siteId === 'site-alpha' ? 'Alpha Gate Camera' : 'Beta Lobby Camera',
    siteId,
    floorId: siteId === 'site-alpha' ? 'floor-alpha' : 'floor-beta',
    floorName: siteId === 'site-alpha' ? 'Alpha Floor' : 'Beta Floor',
    zoneId: siteId === 'site-alpha' ? 'zone-alpha' : 'zone-beta',
    zoneName: siteId === 'site-alpha' ? 'Alpha Gate' : 'Beta Lobby',
    type,
    severity,
    category,
    incidentSummary: summary,
    payloadShort: summary,
    payload: {
      aiRule: {
        ruleId: `rule-${id}`,
        ruleName: `Rule ${id}`,
        intent: 'restricted_zone',
      },
    },
  });

  return [
    alert(
      'incident-alpha-critical',
      'site-alpha',
      'critical',
      'restricted_zone',
      'suspicious',
      from + 300_000,
      3,
      longSummary,
    ),
    alert(
      'incident-alpha-high',
      'site-alpha',
      'high',
      'queue_threshold_exceeded',
      'operational',
      to,
      2,
    ),
    alert(
      'incident-alpha-medium',
      'site-alpha',
      'medium',
      'suspicious_activity',
      'suspicious',
      from,
    ),
    alert(
      'incident-beta-high',
      'site-beta',
      'high',
      'queue_threshold_exceeded',
      'operational',
      from + 60_000,
    ),
    alert(
      'incident-before-window',
      'site-alpha',
      'high',
      'queue_threshold_exceeded',
      'operational',
      from - 1,
    ),
    alert(
      'incident-after-window',
      'site-alpha',
      'critical',
      'restricted_zone',
      'suspicious',
      to + 1,
    ),
  ];
}

function selectIncidents(items: IncidentFixture[], params: URLSearchParams) {
  const from = Number(params.get('from'));
  const to = Number(params.get('to'));
  const severities = params.get('severity')?.split(',').filter(Boolean);
  return items.filter(
    (incident) =>
      (!Number.isFinite(from) || incident.ts >= from) &&
      (!Number.isFinite(to) || incident.ts <= to) &&
      (!params.get('siteId') || incident.siteId === params.get('siteId')) &&
      (!severities?.length || severities.includes(incident.severity)) &&
      (!params.get('category') || incident.category === params.get('category')) &&
      (!params.get('cameraId') || incident.cameraId === params.get('cameraId')),
  );
}

async function mockDashboardApis(page: Page) {
  await page.route('**/web-api/legal/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
      }),
    }),
  );
  await page.route('**/web-api/iam/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(access) }),
  );
  await page.route('**/web-api/ws-ticket*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'dashboard-test' }),
    }),
  );
  await page.route('**/web-api/sites*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { id: 'site-alpha', name: 'Site Alpha' },
          { id: 'site-beta', name: 'Site Beta' },
        ],
      }),
    }),
  );
  await page.route('**/web-api/agents*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { id: 'floor-alpha', name: 'Alpha Floor', siteId: 'site-alpha', lastSeen: Date.now() },
          { id: 'floor-beta', name: 'Beta Floor', siteId: 'site-beta', lastSeen: Date.now() },
        ],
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
            id: 'camera-alpha',
            cameraId: 'cam-alpha',
            name: 'Alpha Gate Camera',
            agentId: 'floor-alpha',
            zoneId: 'zone-alpha',
            site: 'site-alpha',
            streamStatus: 'up',
          },
          {
            id: 'camera-beta',
            cameraId: 'cam-beta',
            name: 'Beta Lobby Camera',
            agentId: 'floor-beta',
            zoneId: 'zone-beta',
            site: 'site-beta',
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
  await page.route('**/web-api/cameras?limit=200*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    }),
  );
  await page.route('**/web-api/zones*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    }),
  );
  await page.route('**/web-api/dashboard/snapshot*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          ts: Date.now(),
          workspaceName: 'Test',
          mallName: 'Test',
          mallCapacity: 100,
          peopleCount: 0,
          camerasOnline: 2,
          camerasTotal: 2,
          floors: [],
        },
      }),
    }),
  );
  await page.route('**/web-api/alerts/taxonomy*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            key: 'restricted_zone',
            label: 'Restricted zone',
            category: 'suspicious',
            enabled: true,
          },
          {
            key: 'suspicious_activity',
            label: 'Suspicious activity',
            category: 'suspicious',
            enabled: true,
          },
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
  await page.route(/\/web-api\/alerts\/stats(?:\?.*)?$/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = Number(params.get('from'));
    const to = Number(params.get('to'));
    const rows = selectIncidents(incidentsForWindow(from, to), params);
    const total =
      params.get('view') === 'detections'
        ? rows.reduce((count, row) => count + row.detectionCount, 0)
        : rows.length;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        total,
        byFloor: [],
        from,
        to,
        severity: params.get('severity')?.split(',') ?? [],
        metric: params.get('view') === 'incidents' ? 'grouped_incidents' : 'detections',
      }),
    });
  });
  await page.route(/\/web-api\/alerts(?:\?.*)?$/, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = Number(params.get('from'));
    const to = Number(params.get('to'));
    const rows = selectIncidents(incidentsForWindow(from, to), params);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: rows, meta: { page: 1, limit: 200, total: rows.length } }),
    });
  });
}

test('Dashboard System Incidents opens the same all-severity incident set and preserves camera/rule/recording context', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-09-30T12:00:00.000Z') });
  await seedLocalSession(page.context(), 'admin');
  await mockDashboardApis(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/en', { waitUntil: 'domcontentloaded' });

  const systemIncidents = page.getByRole('link').filter({ hasText: 'System Incidents' });
  await expect(systemIncidents).toContainText('4');
  const sitePicker = page.getByRole('combobox').first();
  await expect(sitePicker).toBeEnabled();
  await sitePicker.click();
  await page.getByRole('option', { name: 'Site Alpha' }).click();
  await expect(systemIncidents).toContainText('3');

  const destination = new URL((await systemIncidents.getAttribute('href'))!, page.url());
  expect(destination.pathname).toBe('/en/alerts');
  expect(destination.searchParams.get('view')).toBe('incidents');
  expect(destination.searchParams.get('timeBasis')).toBe('detection_event_time');
  expect(destination.searchParams.get('siteId')).toBe('site-alpha');
  expect(destination.searchParams.has('severity')).toBe(false);
  expect(destination.searchParams.has('category')).toBe(false);
  expect(destination.searchParams.has('cameraId')).toBe(false);
  const from = Number(destination.searchParams.get('from'));
  const to = Number(destination.searchParams.get('to'));
  expect(Number.isFinite(from)).toBe(true);
  expect(Number.isFinite(to)).toBe(true);
  expect(to - from).toBeLessThan(24 * 60 * 60 * 1000);

  await systemIncidents.click();
  await expect(page).toHaveURL(/\/en\/alerts\?/);
  const incidentRows = page.getByRole('button', { name: 'Open the alert from Alpha Gate Camera' });
  await expect(incidentRows).toHaveCount(3);
  await expect(incidentRows.filter({ hasText: 'Restricted zone' })).toHaveCount(1);
  await expect(incidentRows.filter({ hasText: 'Queue threshold exceeded' })).toHaveCount(1);
  await expect(incidentRows.filter({ hasText: 'Suspicious activity' })).toHaveCount(1);
  await expect(incidentRows.filter({ hasText: 'incident-before-window' })).toHaveCount(0);
  await expect(incidentRows.filter({ hasText: 'incident-after-window' })).toHaveCount(0);
  await expect(page.getByText('Beta Lobby Camera', { exact: true })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get('siteId')).toBe('site-alpha');
  expect(new URL(page.url()).searchParams.get('from')).toBe(String(from));
  expect(new URL(page.url()).searchParams.get('to')).toBe(String(to));
  expect(new URL(page.url()).searchParams.has('severity')).toBe(false);

  await page.goBack();
  await expect(systemIncidents).toContainText('3');
  const longAlert = page.getByText(longSummary, { exact: true }).first();
  await expect(longAlert).toBeVisible();
  const alertCard = longAlert.locator('xpath=ancestor::button[1]');
  await alertCard.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(longSummary, { exact: true })).toBeVisible();
  const liveLink = dialog.getByRole('link', { name: 'Open Live Feed' });
  const recordingLink = dialog.getByRole('link', { name: 'Find recording near this alert' });
  const ruleLink = dialog.getByRole('link', { name: 'Rule incident-alpha-critical' });
  const liveUrl = new URL((await liveLink.getAttribute('href'))!, page.url());
  const recordingUrl = new URL((await recordingLink.getAttribute('href'))!, page.url());
  const ruleUrl = new URL((await ruleLink.getAttribute('href'))!, page.url());
  expect(liveUrl.searchParams.get('cameraId')).toBe('cam-alpha');
  expect(recordingUrl.searchParams.get('cameraId')).toBe('cam-alpha');
  expect(recordingUrl.searchParams.get('siteId')).toBe('site-alpha');
  expect(recordingUrl.searchParams.get('from')).toBe(String(Math.max(0, from + 300_000 - 90_000)));
  expect(recordingUrl.searchParams.get('to')).toBe(String(from + 300_000 + 90_000));
  expect(ruleUrl.searchParams.get('cameraId')).toBe('cam-alpha');
  expect(ruleUrl.searchParams.get('siteId')).toBe('site-alpha');
  expect(ruleUrl.searchParams.get('ruleId')).toBe('rule-incident-alpha-critical');

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await alertCard.click();
  await expect(dialog.getByText(longSummary, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  const summary = dialog.locator('p').filter({ hasText: longSummary });
  await expect
    .poll(async () =>
      summary.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          element.clientWidth > 0 &&
          element.scrollWidth <= element.clientWidth + 1 &&
          element.getBoundingClientRect().height > parseFloat(style.lineHeight) * 1.5
        );
      }),
    )
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test('Arabic Dashboard opens incidents and the long alert sheet by keyboard without RTL overflow at 320px', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-09-30T12:00:00.000Z') });
  await seedLocalSession(page.context(), 'admin');
  await mockDashboardApis(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/ar', { waitUntil: 'domcontentloaded' });

  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const systemIncidents = page.getByRole('link').filter({ hasText: 'حوادث النظام' });
  await expect(systemIncidents).toContainText('4');
  const sitePicker = page.getByRole('combobox').first();
  await sitePicker.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option', { name: 'Site Alpha' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(sitePicker).toContainText('Site Alpha');
  await expect(systemIncidents).toContainText('3');

  await systemIncidents.focus();
  await expect(systemIncidents).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/ar\/alerts\?/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  const alertRow = page.getByRole('button').filter({ hasText: longSummary }).first();
  await expect(alertRow).toBeVisible();
  await alertRow.focus();
  await expect(alertRow).toBeFocused();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(longSummary, { exact: true })).toBeVisible();
  const liveLink = dialog.getByRole('link', { name: 'فتح البث المباشر' });
  const recordingLink = dialog.getByRole('link', {
    name: 'ابحث عن تسجيل قريب من هذا التنبيه',
  });
  const ruleLink = dialog.getByRole('link', { name: 'Rule incident-alpha-critical' });
  await expect(liveLink).toBeVisible();
  await expect(recordingLink).toBeVisible();
  await expect(ruleLink).toBeVisible();

  const alertParams = new URL(page.url()).searchParams;
  const liveUrl = new URL((await liveLink.getAttribute('href'))!, page.url());
  const recordingUrl = new URL((await recordingLink.getAttribute('href'))!, page.url());
  const ruleUrl = new URL((await ruleLink.getAttribute('href'))!, page.url());
  expect(liveUrl.searchParams.get('cameraId')).toBe('cam-alpha');
  expect(recordingUrl.searchParams.get('cameraId')).toBe('cam-alpha');
  expect(recordingUrl.searchParams.get('siteId')).toBe('site-alpha');
  const alertTimestamp = Number(alertParams.get('from')) + 300_000;
  expect(recordingUrl.searchParams.get('from')).toBe(String(Math.max(0, alertTimestamp - 90_000)));
  expect(recordingUrl.searchParams.get('to')).toBe(String(alertTimestamp + 90_000));
  expect(ruleUrl.pathname).toBe('/ar/admin/tools/drawing');
  expect(ruleUrl.searchParams.get('cameraId')).toBe('cam-alpha');
  expect(ruleUrl.searchParams.get('siteId')).toBe('site-alpha');
  expect(ruleUrl.searchParams.get('ruleId')).toBe('rule-incident-alpha-critical');
  for (const key of ['from', 'to', 'view', 'timeBasis']) {
    expect(ruleUrl.searchParams.get(key)).toBe(alertParams.get(key));
  }
  expect(ruleUrl.searchParams.has('severity')).toBe(false);

  const summary = dialog.locator('p').filter({ hasText: longSummary });
  await expect
    .poll(async () =>
      summary.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          element.clientWidth > 0 &&
          element.scrollWidth <= element.clientWidth + 1 &&
          element.getBoundingClientRect().height > parseFloat(style.lineHeight) * 1.5
        );
      }),
    )
    .toBe(true);
  await expect
    .poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});
