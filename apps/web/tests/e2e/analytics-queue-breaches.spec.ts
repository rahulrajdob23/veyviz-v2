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
  'camera.streams.read',
]);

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

  await page.route('**/web-api/live/cameras*', async (route) => {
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
        topStores: [],
        directAreaReadings: [
          { name: 'Area zero', value: 0, unit: 'people' },
          { name: 'Area unavailable', value: null, unit: 'people' },
        ],
        topPassages: [],
        topDwell: [],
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
            dwellMinutes: null,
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
      body: JSON.stringify({
        total: 3,
        openTotal: 2,
        from: Date.parse('2026-07-02T00:00:00.000Z'),
        to: Date.parse('2026-07-02T11:00:00.000Z'),
        byFloor: [{ id: 'floor-a', name: 'Floor A', count: 3 }],
        byZone: [{ id: 'zone-east', name: 'Queue East', count: 3 }],
        byCamera: [{ id: 'cam-queue-1', name: 'Queue Camera 1', count: 3 }],
        byRule: [{ id: 'rule-queue-1', name: 'Checkout Queue', count: 3 }],
        items: [
          {
            id: 'alert-queue-1',
            ts: Date.parse('2026-07-02T10:15:00.000Z'),
            status: 'open',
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
            queueDepth: 9,
            directReading: 14,
            subjectCount: 10,
          },
        ],
      }),
    });
  });
}

test('Analytics shows entry-only history and source-backed queue breaches', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await page.setViewportSize({ width: 1440, height: 900 });
  const queueRequests: Request[] = [];
  await mockAnalyticsWorkspace(page, (request) => queueRequests.push(request));

  await page.goto('/en/analytics', { waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'Historical entry crossings' })).toBeVisible();
  await expect(page.getByText('Avg Occupancy', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Avg Dwell Time', { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Queue breaches in selected range' }),
  ).toBeVisible();
  await expect(page.getByText('Open breaches')).toBeVisible();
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

  await page.getByRole('button', { name: 'Stores' }).click();
  await expect(page.getByRole('table').getByText('Zero Store')).toBeVisible();
  await expect(page.getByRole('table').getByText('Unavailable Store')).toBeVisible();
  await expect(page.getByText('Monitored Density', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Occupancy', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Floor A' }).click();
  await page.getByRole('textbox', { name: 'Site' }).fill('site-1');
  await page.getByRole('textbox', { name: 'Zone' }).fill('zone-east');
  await page.getByRole('combobox', { name: 'Camera' }).selectOption('cam-queue-1');
  await page.getByRole('textbox', { name: 'Rule intent' }).fill('queue_zone');
  await page.getByRole('textbox', { name: 'Rule ID' }).fill('rule-queue-1');
  await page.getByRole('textbox', { name: 'Geometry ID' }).fill('geom-queue-1');
  await page.getByRole('textbox', { name: 'Calibration' }).fill('12');
  await page.getByRole('button', { name: 'Apply queue filters' }).click();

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
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAnalyticsWorkspace(page, () => undefined);

  await page.goto('/ar/analytics', { waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'مركز تحليلات العمليات' })).toBeVisible();
  await expect(page.getByText('قراءات المناطق المباشرة').first()).toBeVisible();
  await expect(page.getByText('٢ من ٣ قراءات حالية')).toBeVisible();
  await page.screenshot({
    path: path.join(EVIDENCE_DIR, '04-after-ar-mobile.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'أعلى القراءات المباشرة' }).click();
  await expect(page.getByTestId('leaderboard-direct-0')).toContainText('Area zero');
  await expect(page.getByTestId('leaderboard-direct-0')).toContainText('٠');
  await expect(page.getByTestId('leaderboard-direct-1')).toContainText('Area unavailable');
  await expect(page.getByTestId('leaderboard-direct-1')).toContainText('غير متاح');
  await expect(page.getByText('Monitored Density', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Occupancy', { exact: true })).toHaveCount(0);
});
