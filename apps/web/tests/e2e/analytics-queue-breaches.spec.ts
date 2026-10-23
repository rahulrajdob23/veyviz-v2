import { expect, test, type Page, type Request } from '@playwright/test';
import path from 'node:path';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const EVIDENCE_DIR = path.resolve(
  __dirname,
  '../../../../docs/Veyviz_Operator_First_Programme/execution/evidence/r1a-web-analytics-meaning',
);

function createAccessSummary(permissions: string[]) {
  return {
    principalType: 'user' as const,
    principalIds: ['analytics-operator@example.test'],
    roles: ['admin'],
    permissions,
    scopedPermissions: [],
  };
}

const analyticsAccess = createAccessSummary([
  'analytics.global_kpis.read',
  'analytics.infrastructure.read',
  'analytics.trends.read',
  'analytics.leaderboards.read',
  'analytics.hot_cold_zones.read',
  'analytics.directory.read',
  'analytics.conversion.read',
  'analytics.history.read',
  'analytics.lnpr.read',
  'topology.agents.read',
  'camera.registry.read',
  'camera.streams.read',
]);

type KnownQueueDetectionEvent = {
  incidentId: string;
  ts: number;
  status: 'active' | 'new';
  severity: string;
  floorId: string;
  floorName: string;
  zoneId: string;
  zoneName: string;
  cameraId: string;
  cameraName: string;
  ruleId: string;
  ruleName: string;
  ruleIntent: string;
  geometryId: string;
  calibrationVersion: number;
  criteriaHash: string;
  queueDepth: number;
  directReading: number;
  subjectCount: number;
};

function queueDetection(
  incidentId: string,
  timestamp: string,
  status: KnownQueueDetectionEvent['status'],
  queueDepth: number,
  directReading: number,
  subjectCount: number,
): KnownQueueDetectionEvent {
  return {
    incidentId,
    ts: Date.parse(timestamp),
    status,
    severity: 'high',
    floorId: 'floor-a',
    floorName: 'Floor A',
    zoneId: 'zone-east',
    zoneName: 'Queue East',
    cameraId: 'cam-queue-1',
    cameraName: 'Queue Camera 1',
    ruleId: 'rule-queue-1',
    ruleName: 'Checkout Queue',
    ruleIntent: 'queue_zone',
    geometryId: 'geom-queue-1',
    calibrationVersion: 12,
    criteriaHash: 'sha256:queue',
    queueDepth,
    directReading,
    subjectCount,
  };
}

const knownQueueDetectionEvents: KnownQueueDetectionEvent[] = [
  queueDetection('incident-queue-1', '2026-07-02T10:00:00.000Z', 'active', 7, 12, 8),
  queueDetection('incident-queue-1', '2026-07-02T10:08:00.000Z', 'active', 8, 13, 9),
  queueDetection('incident-queue-1', '2026-07-02T10:15:00.000Z', 'active', 9, 14, 10),
  queueDetection('incident-queue-2', '2026-07-02T09:30:00.000Z', 'active', 7, 12, 8),
  queueDetection('incident-queue-2', '2026-07-02T09:45:00.000Z', 'active', 8, 13, 9),
  queueDetection('incident-queue-3', '2026-07-02T08:30:00.000Z', 'new', 7, 12, 8),
];

function buildKnownQueueBreachFixture() {
  const detectionsByIncident = new Map<string, KnownQueueDetectionEvent[]>();
  for (const event of knownQueueDetectionEvents) {
    const events = detectionsByIncident.get(event.incidentId) ?? [];
    events.push(event);
    detectionsByIncident.set(event.incidentId, events);
  }

  const items = [...detectionsByIncident.entries()].map(([incidentId, detections]) => {
    const latest = detections.reduce((current, event) => (event.ts > current.ts ? event : current));
    const { incidentId: _incidentId, ...latestEvent } = latest;
    return {
      ...latestEvent,
      id: incidentId,
      latestDetectionAt: latest.ts,
      detectionCountInRange: detections.length,
    };
  });
  const incidentTotal = items.length;
  const newTotal = items.filter((item) => item.status === 'new').length;
  const ongoingTotal = items.filter((item) => item.status === 'active').length;
  const facet = (id: string, name: string) => [{ id, name, count: incidentTotal }];

  return {
    total: incidentTotal,
    detectionTotal: knownQueueDetectionEvents.length,
    newTotal,
    ongoingTotal,
    openTotal: ongoingTotal,
    metric: 'grouped_incidents',
    timeBasis: 'detection_event_time',
    from: Date.parse('2026-07-02T00:00:00.000Z'),
    to: Date.parse('2026-07-02T11:00:00.000Z'),
    byFloor: facet('floor-a', 'Floor A'),
    byZone: facet('zone-east', 'Queue East'),
    byCamera: facet('cam-queue-1', 'Queue Camera 1'),
    byRule: facet('rule-queue-1', 'Checkout Queue'),
    items,
  };
}

async function mockAnalyticsWorkspace(page: Page, onQueueRequest: (request: Request) => void) {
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
      body: JSON.stringify(analyticsAccess),
    });
  });

  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'floor-a', name: 'Floor A', siteId: 'site-1' }],
      }),
    });
  });

  await page.route(/\/web-api\/(?:live\/cameras|cameras\/registry)(?:\?|$)/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'cam-queue-1',
            cameraId: 'cam-queue-1',
            name: 'Queue Camera 1',
            agentId: 'floor-a',
            site: 'site-1',
            zoneId: 'zone-east',
            status: 'online',
          },
        ],
      }),
    });
  });

  await page.route('**/web-api/ws-ticket*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'analytics-ticket' }),
    });
  });

  await page.route('**/web-api/analytics/global-kpis*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        directAreaReadings: {
          configured: 3,
          available: 2,
          unavailable: 1,
          stores: { configured: 2, available: 1, unavailable: 1 },
          commonAreas: { configured: 1, available: 1, unavailable: 0 },
        },
      }),
    });
  });

  await page.route('**/web-api/analytics/infrastructure*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        floors: 1,
        stores: 1,
        storesPerFloor: 1,
        alertsByFloor: [{ name: 'Floor A', count: 3, category: 'operational' }],
        alertsByZone: [{ name: 'Queue East', count: 3, category: 'operational' }],
      }),
    });
  });

  await page.route('**/web-api/analytics/trends*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ range: 'day', data: [{ _id: 10, avg_occupancy: 7, entries: 12 }] }),
    });
  });

  await page.route('**/web-api/analytics/leaderboards*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        topStores: [{ name: 'Shoe Store', value: 36, unit: 'crossings' }],
        directAreaReadings: [
          { name: 'Area zero', value: 0, unit: 'people' },
          { name: 'Area unavailable', value: null, unit: 'people' },
        ],
        topPassages: [],
        topDwell: [{ name: 'Lift lobby', value: 1440, unit: 'minutes' }],
      }),
    });
  });

  await page.route('**/web-api/analytics/hot-cold-zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ hot: null, cold: null }),
    });
  });

  await page.route('**/web-api/analytics/directory*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        stores: [
          {
            id: 'store-zero',
            name: 'Zero Store',
            floor: 'Floor A',
            storeEntries: 0,
            directReading: 0,
            dwellMinutes: 125,
            cameraId: 'cam-queue-1',
          },
          {
            id: 'store-unavailable',
            name: 'Unavailable Store',
            floor: 'Floor A',
            storeEntries: null,
            directReading: null,
            dwellMinutes: null,
            cameraId: 'cam-queue-1',
          },
        ],
        passages: [],
        perimeters: [],
      }),
    });
  });

  await page.route('**/web-api/analytics/lnpr-stats*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        totalDetections: 0,
        watchlistHits: 0,
        authorityFlags: 0,
        uniquePlates: 0,
        cameraCount: 0,
      }),
    });
  });

  await page.route('**/web-api/analytics/lpr-visit-summary*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        totalVisits: 0,
        uniqueVehicles: 0,
        monitoredHits: 0,
        restrictedHits: 0,
        averageDwellMinutes: 0,
      }),
    });
  });

  await page.route('**/web-api/analytics/queue-breaches*', async (route) => {
    onQueueRequest(route.request());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildKnownQueueBreachFixture()),
    });
  });
}

test('Analytics shows entry-only history and source-backed queue breaches', async ({ page }) => {
  const queueFixture = buildKnownQueueBreachFixture();
  expect(queueFixture.total).toBe(3);
  expect(queueFixture.detectionTotal).toBe(6);
  expect(queueFixture.newTotal).toBe(1);
  expect(queueFixture.ongoingTotal).toBe(2);
  expect(queueFixture.detectionTotal).toBe(
    queueFixture.items.reduce((total, item) => total + item.detectionCountInRange, 0),
  );

  await seedLocalSession(page.context(), 'admin');
  await page.setViewportSize({ width: 1440, height: 900 });
  const queueRequests: Request[] = [];
  await mockAnalyticsWorkspace(page, (request) => queueRequests.push(request));

  await page.goto('/en/analytics', { waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'Historical entry crossings' })).toBeVisible();
  await expect(page.getByText('Avg Occupancy', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Avg Dwell Time', { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Queue incidents in selected range' }),
  ).toBeVisible();
  const incidentMetric = page.getByText('Queue incidents', { exact: true }).locator('..');
  await expect(incidentMetric).toContainText('3');
  await expect(incidentMetric).toContainText('1 new · 2 ongoing');
  await expect(page.getByText('Detections', { exact: true }).locator('..')).toContainText('6');
  await expect(page.getByText('Cameras involved', { exact: true }).locator('..')).toContainText(
    '1',
  );
  await expect(page.getByText('Rules involved', { exact: true }).locator('..')).toContainText('1');
  await expect(page.getByText('Checkout Queue').first()).toBeVisible();
  await expect(page.getByText('Queue depth 9')).toBeVisible();
  await expect(page.getByText('Direct reading 14 / Subjects 10')).toBeVisible();

  await expect(page.getByText('Direct area readings').first()).toBeVisible();
  await expect(page.getByText('2 of 3 current')).toBeVisible();
  await page.screenshot({
    path: path.join(EVIDENCE_DIR, '03-after-en-desktop.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Top direct readings' }).click();
  await expect(page.getByText('Area zero')).toBeVisible();
  await expect(page.getByText('Area unavailable')).toBeVisible();
  await expect(page.getByTestId('leaderboard-direct-1')).toContainText('Unavailable');

  await page.getByRole('button', { name: 'Top store entry crossings' }).click();
  await expect(page.getByTestId('leaderboard-conversion-0')).toContainText('Shoe Store');
  await expect(page.getByTestId('leaderboard-conversion-0')).toContainText('36');
  await expect(page.getByTestId('leaderboard-conversion-0')).toContainText('Store entry crossings');

  await page.getByRole('button', { name: 'Top dwell' }).click();
  await expect(page.getByTestId('leaderboard-dwell-0')).toContainText('Lift lobby');
  await expect(page.getByTestId('leaderboard-dwell-0')).toContainText('1,440');
  await expect(page.getByTestId('leaderboard-dwell-0')).toContainText('min');

  await page.getByRole('button', { name: 'Stores' }).click();
  await expect(page.getByRole('table').getByText('Zero Store')).toBeVisible();
  await expect(page.getByRole('table').getByText('Unavailable Store')).toBeVisible();
  await expect(page.getByText('Monitored Density', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Occupancy', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('table').getByText('125 min')).toBeVisible();

  await page.getByRole('button', { name: 'Floor A' }).click();
  await page.getByRole('textbox', { name: 'Site' }).fill('site-1');
  await page.getByRole('textbox', { name: 'Zone' }).fill('zone-east');
  await page.getByRole('combobox', { name: 'Camera' }).selectOption('cam-queue-1');
  await page.getByRole('textbox', { name: 'Rule type' }).fill('queue_zone');
  await page.getByRole('textbox', { name: 'Rule', exact: true }).fill('rule-queue-1');
  await page.getByRole('textbox', { name: 'Drawn area' }).fill('geom-queue-1');
  await page.getByRole('textbox', { name: 'Calibration version' }).fill('12');
  await page.getByRole('button', { name: 'Apply filters' }).click();

  await expect.poll(() => queueRequests.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

  const filteredUrl = new URL(queueRequests.at(-1)!.url());
  expect(filteredUrl.searchParams.get('siteId')).toBe('site-1');
  expect(filteredUrl.searchParams.get('floorId')).toBe('floor-a');
  expect(filteredUrl.searchParams.get('zoneId')).toBe('zone-east');
  expect(filteredUrl.searchParams.get('cameraId')).toBe('cam-queue-1');
  expect(filteredUrl.searchParams.get('ruleIntent')).toBe('queue_zone');
  expect(filteredUrl.searchParams.get('ruleId')).toBe('rule-queue-1');
  expect(filteredUrl.searchParams.get('geometryId')).toBe('geom-queue-1');
  expect(filteredUrl.searchParams.get('calibrationVersion')).toBe('12');
  expect(Number(filteredUrl.searchParams.get('from'))).toBeGreaterThan(0);
  expect(Number(filteredUrl.searchParams.get('to'))).toBeGreaterThan(0);
});

test('Arabic Analytics preserves zero and unavailable direct-reading states', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await page.setViewportSize({ width: 320, height: 844 });
  await mockAnalyticsWorkspace(page, () => undefined);

  await page.goto('/ar/analytics', { waitUntil: 'domcontentloaded' });

  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'مركز تحليلات العمليات' })).toBeVisible();
  await expect(page.getByText('قراءات المناطق المباشرة').first()).toBeVisible();
  await expect(page.getByText('٢ من ٣ قراءات حالية')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await page.screenshot({
    path: path.join(EVIDENCE_DIR, '04-after-ar-mobile.png'),
    fullPage: true,
  });

  const topReadings = page.getByRole('button', { name: 'أعلى القراءات المباشرة' });
  await topReadings.focus();
  await expect(topReadings).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('leaderboard-direct-0')).toContainText('Area zero');
  await expect(page.getByTestId('leaderboard-direct-0')).toContainText('٠');
  await expect(page.getByTestId('leaderboard-direct-1')).toContainText('Area unavailable');
  await expect(page.getByTestId('leaderboard-direct-1')).toContainText('غير متاح');
  await expect(page.getByText('Monitored Density', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Occupancy', { exact: true })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});
test('A10 history pane excludes closed controls and restores its actual opener', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAnalyticsWorkspace(page, () => undefined);
  await page.route('**/web-api/analytics/unit-history*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  );
  await page.goto('/ar/analytics', { waitUntil: 'domcontentloaded' });
  const pane = page.locator('div.fixed.inset-y-0.z-50');
  const opener = page.getByRole('button').filter({ hasText: 'Zone East - Camera 1' });
  await expect(opener).toBeVisible();
  await expect(pane).toHaveAttribute('inert', '');
  const closedButtons = pane.locator('button');
  for (let index = 0; index < await closedButtons.count(); index += 1) {
    await closedButtons.nth(index).evaluate((button: HTMLElement) => button.focus());
    await expect(closedButtons.nth(index)).not.toBeFocused();
  }
  for (const closeBy of ['Escape', 'button', 'backdrop'] as const) {
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(pane).not.toHaveAttribute('inert', '');
    await expect(pane.locator('button').first()).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect.poll(() => pane.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
    await expect(pane.locator('button').first()).toBeFocused();
    if (closeBy === 'Escape') await page.keyboard.press('Escape');
    else if (closeBy === 'button') await pane.locator('button').first().click();
    else await page.locator('div.fixed.inset-0.z-40').dispatchEvent('click');
    await expect(pane).toHaveAttribute('inert', '');
    await expect(opener).toBeFocused();
    await page.keyboard.press('Tab');
    await expect.poll(() => pane.evaluate((element) => element.contains(document.activeElement))).toBe(false);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const row = page.getByRole('row').filter({ hasText: 'Zone East - Camera 1' });
  await row.click();
  await expect(pane.locator('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute('tabindex', '-1');
});

for (const locale of ['en', 'ar'] as const) {
  test(`${locale} queue incidents keep configured names and hide unknown machine terms`, async ({ page }) => {
    await mockAnalyticsWorkspace(page, () => undefined);
    const fixture = buildKnownQueueBreachFixture();
    await page.route('**/web-api/analytics/queue-breaches*', route => route.fulfill({ json: {
      ...fixture,
      items: fixture.items.map(item => ({ ...item,
        ruleName: 'North-East Gate Rule', cameraName: undefined, zoneName: undefined, floorName: undefined,
        status: 'private_unrecognized_state', ruleIntent: 'private_unrecognized_intent',
      })),
    } }));
    await seedLocalSession(page.context(), 'admin');
    await page.goto(`/${locale}/analytics`, { waitUntil: 'domcontentloaded' });
    const incident = page.getByText('North-East Gate Rule', { exact: true }).first().locator('..').locator('..');
    await expect(incident).toContainText(locale === 'ar' ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable');
    await expect(incident).toContainText(locale === 'ar' ? 'الحالة غير متاحة' : 'Status unavailable');
    await expect(incident).not.toContainText(/private_unrecognized|cam-queue-1|zone-east|floor-a|geom-queue-1/);
  });
}
