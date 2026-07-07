import { expect, test } from '@playwright/test';
import type { InventoryCamera } from '@veyviz/shared';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

function createAccessSummary(permissions: string[]) {
  return {
    principalType: 'user' as const,
    principalIds: ['inventory-admin'],
    roles: ['admin'],
    permissions,
    scopedPermissions: [],
  };
}

test('site topology camera settings persist LNPR and gate control flags', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');

  const accessSummary = createAccessSummary(['camera.registry.write']);
  const agents = [
    {
      id: 'agent-01',
      name: 'Floor 1',
      siteId: 'site-1',
      lastSeen: Date.now(),
      version: '1.0.0',
    },
  ];
  const sites = [{ id: 'site-1', name: 'Main Site' }];
  const zones = [{ id: 'zone-1', floorId: 'agent-01', name: 'Gate Lane' }];
  let currentCamera: InventoryCamera = {
    id: 'agent-01-cam-01',
    name: 'Gate Camera 01',
    agentId: 'agent-01',
    cameraId: 'cam-01',
    zoneId: 'zone-1',
    site: 'site-1',
    streamStatus: 'up',
    rtspUrl: 'rtsp://gate',
    lnprEnabled: false,
    gateControlEnabled: false,
    enabledAiRuleIntents: [],
    lnprConfig: {
      enabled: false,
      updatedAt: 1_700_000_000_000,
      updatedBy: 'ops-user',
    },
  };
  let savedPayload: Record<string, unknown> | null = null;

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

  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: agents }),
    });
  });

  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: sites }),
    });
  });

  await page.route('**/web-api/zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: zones }),
    });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [currentCamera] }),
    });
  });

  await page.route('**/web-api/cameras/register', async (route) => {
    savedPayload = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    currentCamera = {
      ...currentCamera,
      lnprEnabled: savedPayload?.lnprEnabled === true,
      gateControlEnabled: savedPayload?.gateControlEnabled === true,
      enabledAiRuleIntents: Array.isArray(savedPayload?.enabledAiRuleIntents)
        ? (savedPayload.enabledAiRuleIntents as InventoryCamera['enabledAiRuleIntents'])
        : [],
      lnprConfig: {
        enabled: savedPayload?.lnprEnabled === true,
        updatedAt: 1_717_171_717_000,
        updatedBy: 'inventory-admin',
      },
      gateControlConfig: {
        enabled: savedPayload?.gateControlEnabled === true,
        updatedAt: 1_717_171_717_000,
        updatedBy: 'inventory-admin',
      },
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentCamera),
    });
  });

  await page.goto('/en/inventory#cameras');

  await expect(page.getByText('Gate Camera 01')).toBeVisible();
  await page.getByRole('button', { name: 'Edit Gate Camera 01' }).click();

  await expect(page.getByText(/Last changed by ops-user/i)).toBeVisible();

  await page.getByLabel('LNPR monitor').click();
  await page.getByLabel('Gate control').click();
  await page.getByRole('button', { name: /Queue zone Disabled/ }).click();
  await page.getByRole('button', { name: /LPR gate Disabled/ }).click();
  await page.getByRole('button', { name: 'Save' }).click();

  await expect.poll(() => savedPayload).not.toBeNull();
  expect(savedPayload).toMatchObject({
    id: 'agent-01-cam-01',
    lnprEnabled: true,
    gateControlEnabled: true,
    enabledAiRuleIntents: ['lpr_gate', 'queue_zone'],
  });

  await expect(page.getByText('LNPR Enabled')).toBeVisible();
  await expect(page.getByText('Gate Enabled')).toBeVisible();
  await expect(page.getByText('AI rules 2')).toBeVisible();
});
