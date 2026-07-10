import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

function createAccessSummary(permissions: string[]) {
  return {
    principalType: 'user' as const,
    principalIds: ['e2e-admin'],
    roles: ['admin'],
    permissions,
    scopedPermissions: [],
  };
}

const inventoryAdminAccessSummary = createAccessSummary([
  'topology.sites.write',
  'topology.agents.write',
  'topology.zones.write',
  'camera.registry.write',
  'analytics.perimeters.read',
]);

const inventoryWithoutAnalyticsAccessSummary = createAccessSummary([
  'topology.sites.write',
  'topology.agents.write',
  'topology.zones.write',
  'camera.registry.write',
]);

const noInventoryAccessSummary = createAccessSummary([]);

const inventoryWithForensicsReadOnlyAccessSummary = createAccessSummary([
  'topology.sites.write',
  'topology.agents.write',
  'topology.zones.write',
  'camera.registry.write',
  'analytics.perimeters.read',
  'forensics.searches.read',
]);

const forensicsAccessSummary = createAccessSummary([
  'forensics.searches.read',
  'forensics.searches.execute',
  'watchlist.people.read',
  'watchlist.people.write',
  'watchlist.people.delete',
  'watchlist.matches.read',
]);

const inventoryFixtures = {
  sites: [{ id: 'site-1', name: 'QA Site' }],
  agents: [
    {
      id: 'floor-1',
      name: 'Level 1',
      siteId: 'site-1',
      lastSeen: new Date('2026-04-09T10:00:00.000Z').toISOString(),
      version: '1.0.0',
      status: 'online',
    },
  ],
  cameras: [
    {
      id: 'cam-1',
      cameraId: 'cam-1',
      name: 'Entrance Camera',
      agentId: 'floor-1',
      siteId: 'site-1',
      zoneId: 'zone-1',
      health: { status: 'healthy' },
      rtspUrl: 'rtsp://example.local/stream',
    },
  ],
  zones: [
    {
      id: 'zone-1',
      name: 'Entrance Zone',
      floorId: 'floor-1',
      bounds: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
    },
  ],
  analyticsItems: [
    {
      id: 'perimeter-1',
      label: 'Entrance Perimeter',
      slug: 'entrance-perimeter',
      type: 'perimeter',
      cameraId: 'cam-1',
      agentId: 'floor-1',
      zoneId: 'zone-1',
      zoneName: 'Entrance Zone',
      category: 'mall_entry',
      totalIn: 12,
      totalOut: 9,
      latestCount: 3,
    },
  ],
};

const watchlistFixtures = {
  items: [
    {
      id: 'person-1',
      name: 'Ada Watch',
      riskLevel: 'high',
      enabled: true,
      tags: ['vip'],
      createdAt: new Date('2026-04-08T10:00:00.000Z').toISOString(),
      lastSeenAt: new Date('2026-04-09T09:30:00.000Z').toISOString(),
      notes: 'Primary subject forensics watchlist entry.',
      similarityThreshold: 82,
      photoCount: 2,
      attachments: [
        {
          id: 'attach-1',
          url: 'https://cdn.example.test/watchlist/person-1-face-1.jpg',
          label: 'Face 1',
          uploadedAt: new Date('2026-04-08T11:00:00.000Z').toISOString(),
        },
      ],
    },
    {
      id: 'person-2',
      name: 'Grace Hold',
      riskLevel: 'medium',
      enabled: true,
      tags: ['monitor'],
      createdAt: new Date('2026-04-08T12:00:00.000Z').toISOString(),
      lastSeenAt: new Date('2026-04-09T10:15:00.000Z').toISOString(),
      notes: 'Secondary evidence target for mixed search outcomes.',
      similarityThreshold: 75,
      photoCount: 1,
      attachments: [
        {
          id: 'attach-2',
          url: 'https://cdn.example.test/watchlist/person-2-face-1.jpg',
          label: 'Face 2',
          uploadedAt: new Date('2026-04-08T12:15:00.000Z').toISOString(),
        },
      ],
    },
    {
      id: 'person-3',
      name: 'Mia Alert',
      riskLevel: 'low',
      enabled: true,
      tags: ['audit'],
      createdAt: new Date('2026-04-08T13:00:00.000Z').toISOString(),
      lastSeenAt: new Date('2026-04-09T10:45:00.000Z').toISOString(),
      notes: 'Used to exercise error states in the task list.',
      similarityThreshold: 70,
      photoCount: 1,
      attachments: [
        {
          id: 'attach-3',
          url: 'https://cdn.example.test/watchlist/person-3-face-1.jpg',
          label: 'Face 3',
          uploadedAt: new Date('2026-04-08T13:15:00.000Z').toISOString(),
        },
      ],
    },
  ],
  matches: [
    {
      id: 'match-1',
      personId: 'person-1',
      cameraId: 'cam-1',
      cameraName: 'Entrance Camera',
      site: 'QA Site',
      ts: new Date('2026-04-09T08:45:00.000Z').toISOString(),
      similarity: 91,
      snapshotUrl: 'https://cdn.example.test/watchlist/match-1.jpg',
    },
  ],
  whatsapp: [],
  summary: {
    total: 3,
    active: 3,
    flaggedToday: 1,
  },
};

const mixedForensicsSearchResponse = {
  id: 'search-1',
  status: 'done',
  submittedAt: new Date('2026-04-09T10:30:00.000Z').toISOString(),
  createdAt: new Date('2026-04-09T10:30:00.000Z').toISOString(),
  updatedAt: new Date('2026-04-09T10:35:00.000Z').toISOString(),
  completedAt: new Date('2026-04-09T10:35:00.000Z').toISOString(),
  requestId: 'req-forensics-1',
  requestedBy: {
    sub: 'e2e-admin',
    email: 'operator@example.test',
    principalType: 'user',
  },
  source: {
    type: 'approvedUrl' as const,
    url: 'https://approved.example.test/forensics-source.mp4',
    label: 'Approved footage',
    cameraId: 'cam-1',
    zoneId: 'zone-1',
    siteId: 'site-1',
  },
  people: [
    {
      personId: 'person-1',
      personName: 'Ada Watch',
      faceUrl: 'https://cdn.example.test/watchlist/person-1-face-1.jpg',
      faceLabel: 'Face 1',
      riskLevel: 'high' as const,
      similarityThreshold: 0.82,
    },
    {
      personId: 'person-2',
      personName: 'Grace Hold',
      faceUrl: 'https://cdn.example.test/watchlist/person-2-face-1.jpg',
      faceLabel: 'Face 2',
      riskLevel: 'medium' as const,
      similarityThreshold: 0.75,
    },
    {
      personId: 'person-3',
      personName: 'Mia Alert',
      faceUrl: 'https://cdn.example.test/watchlist/person-3-face-1.jpg',
      faceLabel: 'Face 3',
      riskLevel: 'low' as const,
      similarityThreshold: 0.7,
    },
  ],
  tasks: [
    {
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Ada Watch',
      status: 'done' as const,
      submittedAt: new Date('2026-04-09T10:30:00.000Z').toISOString(),
      updatedAt: new Date('2026-04-09T10:31:00.000Z').toISOString(),
      completedAt: new Date('2026-04-09T10:31:00.000Z').toISOString(),
      processorJobId: 'job-1',
      results: [
        {
          id: 'result-1',
          taskId: 'task-1',
          personId: 'person-1',
          personName: 'Ada Watch',
          confidence: 0.99,
          capturedAt: new Date('2026-04-09T10:30:30.000Z').toISOString(),
          cameraId: 'cam-1',
          cameraName: 'Entrance Camera',
          zoneId: 'zone-1',
          siteId: 'site-1',
          frameUrl: 'https://cdn.example.test/forensics/result-1.jpg',
          snippetUrl: 'https://cdn.example.test/forensics/snippet-1.mp4',
          recordingUrl: 'https://cdn.example.test/forensics/recording-1.mp4',
          description: 'Confirmed processor match for Ada Watch.',
        },
      ],
    },
    {
      taskId: 'task-2',
      personId: 'person-2',
      personName: 'Grace Hold',
      status: 'done' as const,
      submittedAt: new Date('2026-04-09T10:30:00.000Z').toISOString(),
      updatedAt: new Date('2026-04-09T10:32:00.000Z').toISOString(),
      completedAt: new Date('2026-04-09T10:32:00.000Z').toISOString(),
      processorJobId: 'job-2',
      results: [
        {
          id: 'result-2',
          taskId: 'task-2',
          personId: 'person-2',
          personName: 'Grace Hold',
          confidence: 0.87,
          capturedAt: new Date('2026-04-09T10:31:30.000Z').toISOString(),
          cameraId: 'cam-1',
          cameraName: 'Entrance Camera',
          zoneId: 'zone-1',
          siteId: 'site-1',
          frameUrl: 'https://cdn.example.test/forensics/result-2.jpg',
          snippetUrl: 'https://cdn.example.test/forensics/snippet-2.mp4',
          recordingUrl: 'https://cdn.example.test/forensics/recording-2.mp4',
          description: 'Secondary evidence frame for Grace Hold.',
        },
      ],
    },
    {
      taskId: 'task-3',
      personId: 'person-3',
      personName: 'Mia Alert',
      status: 'error' as const,
      submittedAt: new Date('2026-04-09T10:30:00.000Z').toISOString(),
      updatedAt: new Date('2026-04-09T10:33:00.000Z').toISOString(),
      completedAt: new Date('2026-04-09T10:33:00.000Z').toISOString(),
      processorJobId: 'job-3',
      error: 'Processor timeout for Mia Alert.',
      results: [],
    },
  ],
  results: [
    {
      id: 'result-1',
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Ada Watch',
      confidence: 0.99,
      capturedAt: new Date('2026-04-09T10:30:30.000Z').toISOString(),
      cameraId: 'cam-1',
      cameraName: 'Entrance Camera',
      zoneId: 'zone-1',
      siteId: 'site-1',
      frameUrl: 'https://cdn.example.test/forensics/result-1.jpg',
      snippetUrl: 'https://cdn.example.test/forensics/snippet-1.mp4',
      recordingUrl: 'https://cdn.example.test/forensics/recording-1.mp4',
      description: 'Confirmed processor match for Ada Watch.',
    },
    {
      id: 'result-2',
      taskId: 'task-2',
      personId: 'person-2',
      personName: 'Grace Hold',
      confidence: 0.87,
      capturedAt: new Date('2026-04-09T10:31:30.000Z').toISOString(),
      cameraId: 'cam-1',
      cameraName: 'Entrance Camera',
      zoneId: 'zone-1',
      siteId: 'site-1',
      frameUrl: 'https://cdn.example.test/forensics/result-2.jpg',
      snippetUrl: 'https://cdn.example.test/forensics/snippet-2.mp4',
      recordingUrl: 'https://cdn.example.test/forensics/recording-2.mp4',
      description: 'Secondary evidence frame for Grace Hold.',
    },
  ],
  errors: [
    {
      taskId: 'task-3',
      personId: 'person-3',
      message: 'Processor timeout for Mia Alert.',
    },
  ],
};

const TENANT_MENU_NAV_TIMEOUT_MS = 20_000;

async function installForensicsWebSocketStub(page: Page) {
  await page.addInitScript(() => {
    class FakeWebSocket {
      readyState = 0;
      onopen: ((event: Event) => void) | null = null;
      onclose: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;

      constructor() {
        window.setTimeout(() => {
          this.readyState = 1;
          this.onopen?.(new Event('open'));
        }, 0);
      }

      close() {
        this.readyState = 3;
        this.onclose?.(new Event('close'));
      }

      send() {}
    }

    Object.defineProperty(window, 'WebSocket', {
      configurable: true,
      value: FakeWebSocket,
    });
  });
}

async function mockTenantMenuApis(page: Page, accessSummary = inventoryAdminAccessSummary) {
  let analyticsRequests = 0;
  await installForensicsWebSocketStub(page);

  await page.route('**/web-api/iam/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(accessSummary),
    });
  });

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

  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: inventoryFixtures.sites }),
    });
  });

  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: inventoryFixtures.agents }),
    });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: inventoryFixtures.cameras }),
    });
  });

  await page.route('**/web-api/watchlist*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(watchlistFixtures),
    });
  });

  await page.route('**/web-api/zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: inventoryFixtures.zones }),
    });
  });

  await page.route('**/web-api/analytics/perimeters*', async (route) => {
    analyticsRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: inventoryFixtures.analyticsItems }),
    });
  });

  await page.route('**/web-api/ws-ticket*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'forensics-e2e-ticket' }),
    });
  });

  return {
    getAnalyticsRequestCount() {
      return analyticsRequests;
    },
  };
}

async function openInventory(page: Page) {
  const mocks = await mockTenantMenuApis(page);
  await seedLocalSession(page.context(), 'admin');
  await page.goto('/inventory#zones', { waitUntil: 'domcontentloaded' });
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'Site Topology' })).toBeVisible({
    timeout: TENANT_MENU_NAV_TIMEOUT_MS,
  });
  return mocks;
}

async function mockForensicsSearchApis(page: Page) {
  await page.route('**/web-api/forensics/searches', async (route) => {
    const method = route.request().method();
    if (method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mixedForensicsSearchResponse }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: mixedForensicsSearchResponse }),
    });
  });

  await page.route('**/web-api/forensics/searches/*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: mixedForensicsSearchResponse }),
    });
  });
}

test.describe('tenant menu configuration', () => {
  test('sidebar shows the top-level routes available to the current tenant and permissions', async ({
    page,
  }) => {
    await openInventory(page);

    const nav = page.getByRole('navigation', { name: /main navigation/i });
    await expect(nav.locator('ul a[aria-label="Site Topology"]')).toHaveCount(1);
    await expect(nav.locator('ul a[aria-label="Analytics"]')).toHaveCount(1);
    await expect(nav.locator('ul a[aria-label="Forensics"]')).toHaveCount(0);
    await expect(nav.locator('ul a[aria-label="Dashboard"]')).toHaveCount(0);
    await expect(nav.locator('ul a[aria-label="Alert Notifications"]')).toHaveCount(0);
    await expect(nav.locator('ul a[aria-label="Live Feed"]')).toHaveCount(0);
    await expect(nav.locator('ul a[aria-label="Recordings"]')).toHaveCount(0);
    await expect(nav.locator('ul a[aria-label="Access Control"]')).toHaveCount(0);
    await expect(nav.locator('ul a[aria-label="System Settings"]')).toHaveCount(0);
  });

  test('sidebar hides Forensics when result-read access lacks workspace permissions', async ({
    page,
  }) => {
    await mockTenantMenuApis(page, inventoryWithForensicsReadOnlyAccessSummary);
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/inventory#zones', { waitUntil: 'domcontentloaded' });

    const nav = page.getByRole('navigation', { name: /main navigation/i });
    await expect(nav.locator('ul a[aria-label="Site Topology"]')).toHaveCount(1);
    await expect(nav.locator('ul a[aria-label="Forensics"]')).toHaveCount(0);
  });

  test('direct navigation to alerts keeps the alerts workspace when the route remains exposed', async ({
    page,
  }) => {
    await mockTenantMenuApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/alerts', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/alerts$/, {
      timeout: TENANT_MENU_NAV_TIMEOUT_MS,
    });
    await expect(page.getByRole('heading', { name: 'Alerts' })).toBeVisible();
  });

  test('direct navigation to forensics falls back to analytics when the user lacks Forensics access', async ({
    page,
  }) => {
    await mockTenantMenuApis(page, inventoryAdminAccessSummary);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/forensics', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/analytics$/, {
      timeout: TENANT_MENU_NAV_TIMEOUT_MS,
    });
    await expect(page.getByText('You are not allowed to access Analytics')).toBeVisible();
  });

  test('Site Topology tabs honor hashes for enabled tabs in the default tenant config', async ({
    page,
  }) => {
    await mockTenantMenuApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/inventory#zones', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/inventory#zones$/, {
      timeout: TENANT_MENU_NAV_TIMEOUT_MS,
    });
    await expect(page.getByRole('tab', { name: 'Zones' })).toHaveAttribute('data-state', 'active');
    await expect(page.getByRole('tab', { name: 'Floors' })).toHaveCount(1);

    await page.goto('/inventory#agents', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/inventory#agents$/, {
      timeout: TENANT_MENU_NAV_TIMEOUT_MS,
    });
    await expect(page.getByRole('tab', { name: 'Floors' })).toHaveAttribute('data-state', 'active');
  });

  test('analytics data stays lazy until the tab is selected through the UI', async ({ page }) => {
    const mocks = await openInventory(page);

    await expect(page.getByRole('tab', { name: 'Analytics Data' })).toBeVisible();
    await expect.poll(() => mocks.getAnalyticsRequestCount()).toBe(0);

    await page.getByRole('tab', { name: 'Analytics Data' }).click();

    await expect(page).toHaveURL(/\/inventory#analyticsData$/);
    await expect(page.getByRole('tab', { name: 'Analytics Data' })).toHaveAttribute(
      'data-state',
      'active',
    );
    await expect.poll(() => mocks.getAnalyticsRequestCount()).toBe(1);
    await expect(page.getByText('Entrance Perimeter')).toBeVisible();
  });

  test('forensics loads when tenant config and permissions allow it', async ({ page }) => {
    await mockTenantMenuApis(page, forensicsAccessSummary);
    await seedLocalSession(page.context(), 'admin');

    await page.goto(
      '/forensics?recordingId=seg-1&cameraId=cam-1&siteId=site-1&zoneId=zone-1&timeFrom=2026-04-09T08:00:00.000Z&timeTo=2026-04-09T09:00:00.000Z',
      { waitUntil: 'domcontentloaded' },
    );

    await expect(page.getByRole('heading', { name: 'Forensics' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'View in Watchlist' })).toBeVisible();
    await expect(page.getByLabel('Recording library')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run Backward Search' })).toBeVisible();
  });

  test('forensics shows mixed task outcomes and result inspection details', async ({ page }) => {
    await mockTenantMenuApis(page, forensicsAccessSummary);
    await mockForensicsSearchApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/forensics?recordingId=seg-1&cameraId=cam-1&siteId=site-1&zoneId=zone-1', {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByTestId('forensics-workspace')).toBeVisible();
    await expect(page.getByTestId('forensics-selected-person-person-1')).toBeVisible();

    await page.getByRole('button', { name: 'Approved HTTP/HTTPS Link' }).click();
    await expect(page.getByLabel('Approved HTTPS URL')).toBeVisible();
    await page
      .getByLabel('Approved HTTPS URL')
      .fill('https://approved.example.test/forensics-source.mp4');
    await page.getByLabel('Source label').fill('Approved footage');

    await page.getByRole('checkbox').nth(0).check();
    await page.getByRole('checkbox').nth(1).check();
    await page.getByRole('checkbox').nth(2).check();

    await page.getByRole('button', { name: 'Run Backward Search' }).click();

    await expect(page.getByTestId('forensics-search-summary')).toContainText('Needs attention');
    await expect(page.getByTestId('forensics-task-counts')).toContainText('Ready');
    await expect(page.getByTestId('forensics-task-counts')).toContainText('Complete');
    await expect(page.getByTestId('forensics-task-counts')).toContainText('Needs attention');
    await expect(page.getByTestId('forensics-search-audit')).toContainText('Approved footage');
    await expect(page.getByTestId('forensics-search-audit')).toContainText('Camera cam-1');
    await expect(page.getByTestId('forensics-search-audit')).toContainText('operator@example.test');
    await expect(page.getByTestId('forensics-search-roster')).toContainText('Ada Watch');
    await expect(page.getByTestId('forensics-task-task-3')).toContainText('This item needs attention.');

    await page.getByTestId('forensics-result-preview-result-2').click();
    await expect(page.getByTestId('forensics-evidence-inspector')).toContainText('Grace Hold');
    await expect(page.getByTestId('forensics-evidence-inspector')).toContainText('Open recording');
  });

  test('analytics data remains hidden when permission is missing even if tenant config enables it', async ({
    page,
  }) => {
    const mocks = await mockTenantMenuApis(page, inventoryWithoutAnalyticsAccessSummary);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/inventory#analytics', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/inventory#sites$/);
    await expect(page.getByRole('tab', { name: 'Analytics Data' })).toHaveCount(0);
    await expect.poll(() => mocks.getAnalyticsRequestCount()).toBe(0);
  });

  test('site topology stays hidden in the sidebar when tenant config enables it but permissions do not', async ({
    page,
  }) => {
    await mockTenantMenuApis(page, noInventoryAccessSummary);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/inventory', { waitUntil: 'domcontentloaded' });

    const nav = page.getByRole('navigation', { name: /main navigation/i });
    await expect(nav.locator('ul a[aria-label="Site Topology"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Inventory access denied' })).toBeVisible();
  });
});

