import { expect, test } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

type SiteFixture = {
  id: string;
  name: string;
  reportingTime?: {
    ianaTimezone: string;
    businessDayStartsAt: string;
    expectedPolicyVersion: number;
  };
  reportingTimePolicy?: { ianaTimezone: string; businessDayStartsAt: string; version: number };
};

test('archive keeps the site catalog and distinguishes pending from acknowledged withdrawal', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  const site = { id: 'site-a', name: 'Site A', status: 'active', archiveRuntime: undefined as undefined | { state: string } };
  let archives = 0;
  await page.route('**/web-api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { data: [], items: [] };
    if (path.endsWith('/iam/me')) body = { principalType: 'user', principalIds: ['inventory-admin'], roles: ['admin'], permissions: ['topology.sites.read', 'topology.sites.delete'], scopedPermissions: [] };
    if (path.endsWith('/legal/me')) body = { productAccessAllowed: true, acceptedDocuments: [], missingDocuments: [], currentRequiredDocuments: [] };
    if (path.endsWith('/sites')) body = { data: [site] };
    if (path.endsWith('/sites/site-a') && route.request().method() === 'DELETE') {
      archives += 1;
      site.status = 'archived';
      site.archiveRuntime = { state: archives === 1 ? 'pending' : 'applied' };
      body = site;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/en/inventory#sites');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Archive site', exact: true }).click();
  expect(archives).toBe(0);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Archive site', exact: true }).click();
  await expect(page.getByText('Activity withdrawal is pending. Historical records are retained.')).toBeVisible();
  await expect(page.getByText('Site A', { exact: true }).first()).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Archive site', exact: true }).click();
  await expect(page.getByText('Activity withdrawal acknowledged. Historical records are retained.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Archive site', exact: true })).toHaveCount(0);
  expect(archives).toBe(2);
});

test('site create and edit share reporting fields without manual counting setup or rename policy changes', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedLocalSession(page.context(), 'admin');
  const sites: SiteFixture[] = [];
  const writes: SiteFixture[] = [];
  await page.route('**/web-api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { data: [], items: [] };
    if (path.endsWith('/iam/me'))
      body = {
        principalType: 'user',
        principalIds: ['inventory-admin'],
        roles: ['admin'],
        permissions: ['topology.sites.write'],
        scopedPermissions: [],
      };
    if (path.endsWith('/legal/me'))
      body = {
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
        currentRequiredDocuments: [],
      };
    if (/\/sites(?:\/[^/]+)?$/.test(path)) {
      if (route.request().method() === 'GET') body = { data: sites };
      else {
        const input = route.request().postDataJSON() as SiteFixture;
        writes.push(input);
        const existing = sites.find((site) => site.id === input.id);
        const saved = { ...existing, ...input };
        if (input.reportingTime)
          saved.reportingTimePolicy = {
            ...input.reportingTime,
            version: (existing?.reportingTimePolicy?.version ?? 0) + 1,
          };
        if (existing) Object.assign(existing, saved);
        else sites.push(saved);
        body = saved;
      }
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.goto('/en/inventory#sites');
  await page.locator('#site-id-input').fill('site-a');
  await page.locator('#site-name-input').fill('Site A');
  await page.locator('#site-timezone-input').fill('Asia/Kolkata');
  await page.locator('#site-day-start-input').fill('06:00');
  const form = page.locator('form').filter({ has: page.locator('#site-id-input') });
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].reportingTime).toMatchObject({
    ianaTimezone: 'Asia/Kolkata',
    businessDayStartsAt: '06:00',
    expectedPolicyVersion: 0,
  });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('#site-timezone-input')).toHaveValue('Asia/Kolkata');
  await expect(page.locator('#site-day-start-input')).toHaveValue('06:00');
  await expect(page.getByTestId('site-people-counting-setup')).toHaveCount(0);
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).not.toHaveProperty('reportingTime');
  await expect(form.locator('button[type="submit"]')).toBeEnabled();
  await page.locator('#site-name-input').fill('Renamed');
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => writes.length).toBe(3);
  expect(writes[2]).not.toHaveProperty('reportingTime');
  await expect(form.locator('button[type="submit"]')).toBeEnabled();
  await page.locator('#site-day-start-input').fill('08:00');
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => writes.length).toBe(4);
  expect(writes[3].reportingTime).toMatchObject({
    expectedPolicyVersion: 1,
    businessDayStartsAt: '08:00',
  });
});
