import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const scopedViewerAccess = {
  principalType: 'user' as const,
  principalIds: ['scoped-viewer@example.test'],
  roles: ['admin'],
  permissions: [],
  scopedPermissions: [
    'dashboard.snapshots.read',
    'dashboard.history.read',
    'dashboard.events.read',
    'camera.streams.read',
  ],
};

async function mockScopedViewerAccess(page: Page) {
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
      body: JSON.stringify(scopedViewerAccess),
    });
  });
}

test('scoped dashboard access does not subscribe to unfiltered occupancy realtime data', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockScopedViewerAccess(page);

  let wsTicketRequests = 0;
  await page.route('**/web-api/ws-ticket', async (route) => {
    wsTicketRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'dashboard-ticket' }),
    });
  });
  await page.route('**/web-api/dashboard/snapshot', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          ts: Date.parse('2026-05-08T08:00:00.000Z'),
          mallName: 'Scoped Mall',
          mallCapacity: 10,
          peopleCount: 1,
          camerasOnline: 1,
          camerasTotal: 1,
          floors: [
            {
              floorId: 'floor-1',
              name: 'Allowed Floor',
              capacity: 10,
              peopleCount: 1,
              camerasLive: 1,
              camerasTotal: 1,
              zones: [
                {
                  zoneId: 'zone-1',
                  floorId: 'floor-1',
                  name: 'Allowed Zone',
                  peopleCount: 1,
                  cameras: [
                    {
                      cameraId: 'allowed-camera-1',
                      agentId: 'floor-1',
                      floorId: 'floor-1',
                      zoneId: 'zone-1',
                      name: 'Allowed Camera',
                      peopleCount: 1,
                      overcrowd: false,
                      series: [],
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
    });
  });
  await page.route('**/web-api/dashboard/history', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { mall: [], floors: {}, zones: {}, cameras: {} } }),
    });
  });
  await page.route('**/web-api/dashboard/events*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });
  await page.route('**/web-api/alerts/stats*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ total: 0, byFloor: [] }),
    });
  });
  await page.route('**/web-api/alerts/taxonomy', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });
  await page.route('**/web-api/alerts*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], meta: { page: 1, limit: 200, total: 0 } }),
    });
  });
  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [{ id: 'floor-1', name: 'Allowed Floor', siteId: 'site-1', status: 'online' }],
      }),
    });
  });
  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'site-1', name: 'Allowed Site' }],
      }),
    });
  });
  await page.route('**/web-api/zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'zone-1', name: 'Allowed Zone', floorId: 'floor-1' }],
      }),
    });
  });
  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            id: 'allowed-camera-1',
            cameraId: 'allowed-camera-1',
            name: 'Allowed Camera',
            agentId: 'floor-1',
            zoneId: 'zone-1',
            site: 'site-1',
            streamStatus: 'up',
          },
        ],
      }),
    });
  });

  await page.goto('/en', { waitUntil: 'domcontentloaded' });

  await expect(page.getByText('Cameras Online')).toBeVisible();
  await expect(page.getByText('1/1')).toBeVisible();
  await page.waitForTimeout(750);
  expect(wsTicketRequests).toBe(0);
});

test('admin drawing tool requires IAM topology write permission, not only Keycloak admin role', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockScopedViewerAccess(page);

  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });

  await expect(page.getByText('Access Denied')).toBeVisible();
  await expect(page.getByText('Feature Drawing Tool')).toHaveCount(0);
});
