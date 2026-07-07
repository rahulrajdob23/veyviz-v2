import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const targetUser = {
  id: 'user-rahul',
  sub: 'user-rahul',
  firstName: 'Rahul',
  lastName: 'Raj',
  email: 'ops@quadbridge.in',
  enabled: true,
};

const viewerRole = {
  id: 'demo.bootstrap.viewer',
  name: 'demo.bootstrap.viewer',
  description: 'Viewer',
  permissionIds: ['camera.streams.read', 'alerts.alerts.read', 'recordings.recordings.read'],
};

const sites = [
  { id: 'demo', name: 'Demo Site' },
  { id: 'full_screen_cinemas', name: 'Full Screen Cinemas' },
];

const cameras = [
  {
    id: 'demo_feed_01',
    cameraId: 'demo_feed_01',
    name: 'Demo Camera 1',
    agentId: 'demo_agent_01',
    site: 'demo',
    siteId: 'demo',
    zoneId: 'demo_agent_01-demo-zone',
    streamStatus: 'up',
    permitted: true,
    rtspUrl: '',
  },
  {
    id: 'full_screen_cinemas_ground-Gate-cam-01',
    cameraId: 'Gate-cam-01',
    name: 'Gate Entrance camera',
    agentId: 'full_screen_cinemas_ground',
    site: 'full_screen_cinemas',
    siteId: 'full_screen_cinemas',
    zoneId: 'full_screen_cinemas_ground-gate',
    streamStatus: 'up',
    permitted: true,
    rtspUrl: '',
  },
];

const zones = [
  { id: 'demo_agent_01-demo-zone', name: 'Demo Zone', floorId: 'demo_agent_01' },
  { id: 'full_screen_cinemas_ground-gate', name: 'Gate', floorId: 'full_screen_cinemas_ground' },
];

async function mockIamApis(
  page: Page,
  onCreateBinding: (payload: unknown) => void,
  existingBindings: unknown[] = [],
) {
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
      body: JSON.stringify({
        principalType: 'user',
        principalIds: ['e2e-admin'],
        roles: ['admin'],
        permissions: [
          'iam.permissions.read',
          'iam.roles.read',
          'iam.bindings.read',
          'iam.bindings.write',
          'iam.bindings.delete',
          'iam.users.read',
        ],
        scopedPermissions: [],
      }),
    });
  });

  await page.route('**/web-api/iam/permissions', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(existingBindings),
    });
  });

  await page.route('**/web-api/iam/roles', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([viewerRole]),
    });
  });

  await page.route('**/web-api/iam/bindings', async (route) => {
    if (route.request().method() === 'POST') {
      onCreateBinding(JSON.parse(route.request().postData() ?? '{}'));
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'binding-camera-demo-feed-01' }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(existingBindings),
    });
  });

  await page.route('**/web-api/iam/revocations', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });

  await page.route('**/web-api/iam/audit*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });

  await page.route('**/web-api/iam/principals/users*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([targetUser]),
    });
  });

  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: sites }),
    });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: cameras }),
    });
  });

  await page.route('**/web-api/zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: zones }),
    });
  });
}

test('assign role uses first-class scope pickers without exposing constraints JSON', async ({
  page,
}) => {
  const createBindingPayloads: unknown[] = [];
  await mockIamApis(page, (payload) => {
    createBindingPayloads.push(payload);
  });
  await seedLocalSession(page.context(), 'admin');

  await page.goto('/en/iam', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Access Control' })).toBeVisible();

  await page.getByRole('button', { name: 'Assign role' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Assign role' });
  await expect(dialog).toBeVisible();

  await expect(dialog.getByText('Constraints (optional)')).toHaveCount(0);
  await expect(dialog.getByText('Advanced JSON')).toHaveCount(0);
  await expect(dialog.getByText('Generated constraints preview')).toHaveCount(0);
  await expect(dialog.getByText('Constraints JSON')).toHaveCount(0);

  await dialog.getByRole('combobox').nth(0).selectOption(targetUser.sub);
  await dialog.getByRole('combobox').nth(1).selectOption(viewerRole.id);

  await dialog.getByRole('combobox').nth(2).selectOption('site');
  await expect(dialog.getByRole('combobox').nth(3)).toContainText('Full Screen Cinemas');

  await dialog.getByRole('combobox').nth(2).selectOption('zone');
  await expect(dialog.getByRole('combobox').nth(3)).toContainText('Gate');

  await dialog.getByRole('combobox').nth(2).selectOption('camera');
  await expect(dialog.getByLabel('Demo Camera 1 (demo_feed_01)')).toBeVisible();
  await expect(
    dialog.getByLabel('Gate Entrance camera (full_screen_cinemas_ground-Gate-cam-01)'),
  ).toBeVisible();
  await expect(dialog.getByPlaceholder('Camera ID')).toHaveCount(0);
});

test('camera scope assigns several registered cameras in one save', async ({ page }) => {
  const createBindingPayloads: unknown[] = [];
  await mockIamApis(page, (payload) => {
    createBindingPayloads.push(payload);
  });
  await seedLocalSession(page.context(), 'admin');

  await page.goto('/en/iam', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Assign role' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Assign role' });

  await dialog.getByRole('combobox').nth(0).selectOption(targetUser.sub);
  await dialog.getByRole('combobox').nth(1).selectOption(viewerRole.id);
  await dialog.getByRole('combobox').nth(2).selectOption('camera');

  await dialog.getByLabel('Demo Camera 1 (demo_feed_01)').check();
  await dialog.getByLabel('Gate Entrance camera (full_screen_cinemas_ground-Gate-cam-01)').check();
  await dialog.getByRole('button', { name: 'Save' }).click();

  await expect
    .poll(() => createBindingPayloads, { timeout: 5_000 })
    .toEqual([
      {
        principalType: 'user',
        principalId: targetUser.sub,
        roleId: viewerRole.id,
        scope: 'camera',
        scopeId: 'demo_feed_01',
      },
      {
        principalType: 'user',
        principalId: targetUser.sub,
        roleId: viewerRole.id,
        scope: 'camera',
        scopeId: 'full_screen_cinemas_ground-Gate-cam-01',
      },
    ]);
});

test('camera scope does not duplicate an already assigned camera grant', async ({ page }) => {
  const createBindingPayloads: unknown[] = [];
  await mockIamApis(
    page,
    (payload) => {
      createBindingPayloads.push(payload);
    },
    [
      {
        id: 'binding-existing-gate',
        principalType: 'user',
        principalId: targetUser.sub,
        roleId: viewerRole.id,
        scope: 'camera',
        scopeId: 'Gate-cam-01',
      },
    ],
  );
  await seedLocalSession(page.context(), 'admin');

  await page.goto('/en/iam', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('demo.bootstrap.viewer [Camera:Gate-cam-01]').first()).toBeAttached();
  await page.getByRole('button', { name: 'Assign role' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Assign role' });

  await dialog.getByRole('combobox').nth(0).selectOption(targetUser.sub);
  await dialog.getByRole('combobox').nth(1).selectOption(viewerRole.id);
  await dialog.getByRole('combobox').nth(2).selectOption('camera');

  await expect(
    dialog.getByLabel('Gate Entrance camera (full_screen_cinemas_ground-Gate-cam-01)'),
  ).toBeChecked();
  await expect(
    dialog.getByLabel('Gate Entrance camera (full_screen_cinemas_ground-Gate-cam-01)'),
  ).toBeDisabled();
  await expect(dialog.getByText('Already assigned to this user and role')).toBeVisible();

  await dialog.getByLabel('Demo Camera 1 (demo_feed_01)').check();
  await dialog.getByRole('button', { name: 'Save' }).click();

  await expect
    .poll(() => createBindingPayloads, { timeout: 5_000 })
    .toEqual([
      {
        principalType: 'user',
        principalId: targetUser.sub,
        roleId: viewerRole.id,
        scope: 'camera',
        scopeId: 'demo_feed_01',
      },
    ]);
});

test('zone scope explains included cameras and points admins to camera scope for exceptions', async ({
  page,
}) => {
  await mockIamApis(page, () => {});
  await seedLocalSession(page.context(), 'admin');

  await page.goto('/en/iam', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Assign role' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Assign role' });

  await dialog.getByRole('combobox').nth(2).selectOption('zone');
  await dialog.getByRole('combobox').nth(3).selectOption('full_screen_cinemas_ground-gate');

  await expect(
    dialog.getByText('Zone scope includes all cameras currently in this zone.'),
  ).toBeVisible();
  await expect(dialog.getByText('Gate Entrance camera')).toBeVisible();
  await expect(
    dialog.getByText('Use specific cameras when access should cover only part of a zone.'),
  ).toBeVisible();
});
