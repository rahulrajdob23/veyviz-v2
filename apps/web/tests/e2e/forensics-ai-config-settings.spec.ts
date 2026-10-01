import { expect, test, type Page, type Route } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const CLIENT_ID = 'face-search-worker';
const AI_CONFIG_PATH = `/web-api/service-clients/${CLIENT_ID}/forensics-ai-config`;
const AI_REVOKE_PATH = `${AI_CONFIG_PATH}/revoke`;

type Config = {
  tenantId: string;
  serviceClientId: string;
  revision: number;
  state: 'active' | 'disabled' | 'revoked';
  mode: 'live' | 'mock';
  recipeRef: string;
  providerRef: string;
  modelRef: string;
  updatedAt: string;
  updatedBy: string;
  liveReady: boolean;
};

async function json(route: Route, payload: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(payload),
  });
}

async function mockServiceClientApis(
  page: Page,
  role: 'admin' | 'operator' | 'viewer',
  initialConfig: Config | null = null,
) {
  let config = initialConfig;
  let nextFailure: { status: number; code: string; message: string } | null = null;
  const writes: Array<{ method: string; path: string; body?: unknown }> = [];
  const roles = [role];
  const permissions =
    role === 'admin'
      ? ['iam.permissions.read', 'topology.service_identity.configure']
      : ['iam.permissions.read'];

  await page.route('**/web-api/iam/me', (route) =>
    json(route, {
      principalType: 'user',
      principalIds: [`e2e-${role}`],
      roles,
      permissions,
      scopedPermissions: [],
    }),
  );
  await page.route('**/web-api/integrations/webhook-policy', (route) => json(route, { data: {} }));
  await page.route('**/web-api/service-clients/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    const clientPath = `/web-api/service-clients/${CLIENT_ID}`;

    if (!path.startsWith(`${clientPath}/`) && path !== clientPath) {
      if (method === 'PUT' || method === 'POST') {
        writes.push({ method, path, body: route.request().postDataJSON() });
        return json(route, { code: 'SERVICE_CLIENT_NOT_FOUND', message: 'Client not found' }, 404);
      }
      return json(route, { code: 'SERVICE_CLIENT_NOT_FOUND' }, 404);
    }

    if (path === clientPath && method === 'GET') {
      return json(route, {
        data: {
          tenantId: 'demo',
          clientId: CLIENT_ID,
          displayName: 'Face search worker',
          permissionModel: 'scoped_runtime_bundle_v2',
          requestedPurposes: [],
          adminStatus: 'active',
        },
      });
    }
    if (path === `${clientPath}/certificates` && method === 'GET') return json(route, []);
    if (path === `${clientPath}/watchlist-sync` && method === 'GET')
      return json(route, { data: {} });
    if (path === `${clientPath}/topology-sync` && method === 'GET')
      return json(route, { data: {} });
    if (path === `${clientPath}/forensics-processor` && method === 'GET')
      return json(route, { data: {} });
    if (path === AI_CONFIG_PATH && method === 'GET') return json(route, { data: config });

    if (path === AI_CONFIG_PATH && method === 'PUT') {
      const body = route.request().postDataJSON() as Omit<
        Config,
        'tenantId' | 'serviceClientId' | 'revision' | 'updatedAt' | 'updatedBy' | 'liveReady'
      >;
      writes.push({ method, path, body });
      if (role !== 'admin') {
        return json(
          route,
          {
            code: 'INSUFFICIENT_PERMISSION',
            message: 'This raw upstream English must not be shown.',
          },
          403,
        );
      }
      if (nextFailure) {
        const failure = nextFailure;
        nextFailure = null;
        return json(route, failure, failure.status);
      }
      config = {
        ...body,
        tenantId: 'demo',
        serviceClientId: CLIENT_ID,
        revision: (config?.revision ?? 0) + 1,
        updatedAt: '2026-10-01T08:00:00.000Z',
        updatedBy: 'e2e-admin',
        liveReady: false,
      };
      return json(route, { data: config });
    }

    if (path === AI_REVOKE_PATH && method === 'POST') {
      writes.push({ method, path });
      if (role !== 'admin') {
        return json(route, { code: 'INSUFFICIENT_PERMISSION' }, 403);
      }
      if (!config) return json(route, { code: 'FORENSICS_AI_CONFIG_NOT_FOUND' }, 404);
      config = { ...config, state: 'revoked', revision: config.revision + 1 };
      return json(route, { data: config });
    }

    return json(route, { code: 'MOCK_ROUTE_NOT_FOUND', path, method }, 404);
  });

  return {
    writes,
    refuseNextSave(failure: { status: number; code: string; message: string }) {
      nextFailure = failure;
    },
  };
}

async function openWebhooksTab(page: Page, locale: 'en' | 'ar') {
  await page.getByRole('tab', { name: locale === 'en' ? 'Webhooks' : 'ويب هوك' }).click();
  await expect(
    page.getByRole('heading', {
      name: locale === 'en' ? 'Forensics AI execution' : 'إعداد تنفيذ الذكاء الاصطناعي للتحقيقات',
    }),
  ).toBeVisible();
}

test.describe('Forensics AI execution config settings', () => {
  test('admin saves, reloads, and revokes a configuration revision', async ({ page }) => {
    const { writes } = await mockServiceClientApis(page, 'admin');
    await seedLocalSession(page.context(), 'admin');
    await page.goto(`/en/settings/service-clients/${CLIENT_ID}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Face search worker', level: 1 })).toBeVisible();
    await openWebhooksTab(page, 'en');

    await page.getByRole('combobox', { name: 'Execution mode' }).click();
    await page.getByRole('option', { name: 'Mock' }).click();
    await page.getByLabel('Recipe reference').fill('synthetic_recipe_v1');
    await page.getByLabel('Provider reference').fill('synthetic_provider_v1');
    await page.getByLabel('Model reference').fill('synthetic_model_v1');
    await page.getByRole('button', { name: 'Save new revision' }).click();

    const status = page.getByTestId('forensics-ai-config-status');
    await expect(page.getByRole('tab', { name: 'Webhooks' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(status).toContainText('Revision 1');
    await expect(status).toContainText('This does not count as live AI readiness');
    expect(writes).toContainEqual({
      method: 'PUT',
      path: AI_CONFIG_PATH,
      body: {
        state: 'active',
        mode: 'mock',
        recipeRef: 'synthetic_recipe_v1',
        providerRef: 'synthetic_provider_v1',
        modelRef: 'synthetic_model_v1',
      },
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await openWebhooksTab(page, 'en');
    await expect(page.getByTestId('forensics-ai-config-status')).toContainText('Revision 1');
    await expect(page.getByLabel('Recipe reference')).toHaveValue('synthetic_recipe_v1');
    await expect(page.getByLabel('Provider reference')).toHaveValue('synthetic_provider_v1');
    await expect(page.getByLabel('Model reference')).toHaveValue('synthetic_model_v1');

    await page.getByRole('button', { name: 'Revoke configuration' }).click();
    const confirmation = page.getByRole('dialog');
    await expect(confirmation.getByText('Revoke this AI configuration?')).toBeVisible();
    await confirmation.getByRole('button', { name: 'Revoke configuration' }).click();
    await expect(page.getByTestId('forensics-ai-config-status')).toContainText('Revoked');
    await expect(page.getByTestId('forensics-ai-config-status')).toContainText('Revision 2');
    expect(writes.some((write) => write.method === 'POST' && write.path === AI_REVOKE_PATH)).toBe(
      true,
    );
  });

  test('Arabic dropdowns are RTL and the form supports keyboard use on a phone viewport', async ({
    page,
  }) => {
    const mock = await mockServiceClientApis(page, 'admin', {
      tenantId: 'demo',
      serviceClientId: CLIENT_ID,
      revision: 1,
      state: 'disabled',
      mode: 'live',
      recipeRef: 'recipe_live_v1',
      providerRef: 'provider_live_v1',
      modelRef: 'model_live_v1',
      updatedAt: '2026-10-01T07:00:00.000Z',
      updatedBy: 'e2e-admin',
      liveReady: false,
    });
    await seedLocalSession(page.context(), 'admin');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/ar/settings/service-clients/${CLIENT_ID}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await openWebhooksTab(page, 'ar');

    const stateSelect = page.getByRole('combobox', { name: 'حالة الإعداد' });
    await expect(stateSelect).toContainText('معطل');
    await stateSelect.focus();
    await page.keyboard.press('Enter');
    const stateList = page.getByRole('listbox');
    await expect(stateList).toHaveCSS('direction', 'rtl');
    const disabledOption = stateList.getByRole('option', { name: 'معطل' });
    const activeOption = stateList.getByRole('option', { name: 'نشط' });
    await expect(disabledOption).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(activeOption).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(stateSelect).toContainText('نشط');

    const modeSelect = page.getByRole('combobox', { name: 'وضع التشغيل' });
    await expect(modeSelect).toContainText('مباشر');
    await modeSelect.focus();
    await page.keyboard.press('Enter');
    const liveOption = page.getByRole('option', { name: 'مباشر' });
    const mockOption = page.getByRole('option', { name: 'اختباري' });
    await expect(liveOption).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(mockOption).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(modeSelect).toContainText('اختباري');
    await page.getByLabel('مرجع الوصفة').fill('synthetic_recipe_v1');
    await page.getByLabel('مرجع المزود').fill('synthetic_provider_v1');
    await page.getByLabel('مرجع النموذج').fill('synthetic_model_v1');
    const save = page.getByRole('button', { name: 'حفظ مراجعة جديدة' });
    mock.refuseNextSave({
      status: 409,
      code: 'FORENSICS_AI_CONFIG_CONFLICT',
      message: 'This raw upstream English must not be shown.',
    });
    await save.focus();
    await page.keyboard.press('Enter');
    await expect(
      page
        .getByRole('region', { name: 'Notifications (F8)' })
        .getByText(
          'تغير إعداد الذكاء الاصطناعي أو أُلغي قبل اكتمال الطلب. حدّث الصفحة قبل إعادة المحاولة.',
          { exact: true },
        ),
    ).toBeVisible();
    await expect(page.getByText('This raw upstream English must not be shown.')).toHaveCount(0);
    await save.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: 'ويب هوك' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByTestId('forensics-ai-config-status')).toContainText('نشط');
    await expect(page.getByTestId('forensics-ai-config-status')).toContainText('المراجعة 2');
    expect(mock.writes).toContainEqual({
      method: 'PUT',
      path: AI_CONFIG_PATH,
      body: {
        state: 'active',
        mode: 'mock',
        recipeRef: 'synthetic_recipe_v1',
        providerRef: 'synthetic_provider_v1',
        modelRef: 'synthetic_model_v1',
      },
    });

    const fieldBounds = await page.getByLabel('مرجع النموذج').boundingBox();
    expect(fieldBounds).not.toBeNull();
    expect(fieldBounds!.x).toBeGreaterThanOrEqual(0);
    expect(fieldBounds!.x + fieldBounds!.width).toBeLessThanOrEqual(390);
    await expect(
      page.getByText('لا يعد دليلا على جاهزية الذكاء الاصطناعي المباشرة.'),
    ).toBeVisible();
  });

  for (const role of ['operator', 'viewer'] as const) {
    test(`${role} cannot edit the screen or directly write configuration`, async ({ page }) => {
      const { writes } = await mockServiceClientApis(page, role);
      await seedLocalSession(page.context(), role);
      await page.goto(`/en/settings/service-clients/${CLIENT_ID}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(
        page.getByRole('heading', { name: 'You cannot manage service clients' }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Save new revision' })).toHaveCount(0);

      const response = await page.evaluate(async (path) => {
        const result = await fetch(path, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            state: 'active',
            mode: 'mock',
            recipeRef: 'synthetic_recipe_v1',
            providerRef: 'synthetic_provider_v1',
            modelRef: 'synthetic_model_v1',
          }),
        });
        return result.status;
      }, AI_CONFIG_PATH);
      expect(response).toBe(403);
      expect(writes.some((write) => write.method === 'PUT')).toBe(true);
    });
  }

  test('admin direct write to another client is hidden as not found', async ({ page }) => {
    await mockServiceClientApis(page, 'admin');
    await seedLocalSession(page.context(), 'admin');
    await page.goto(`/en/settings/service-clients/${CLIENT_ID}`, { waitUntil: 'domcontentloaded' });
    const response = await page.evaluate(async () => {
      const result = await fetch(
        '/web-api/service-clients/other-tenant-worker/forensics-ai-config',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            state: 'active',
            mode: 'mock',
            recipeRef: 'synthetic_recipe_v1',
            providerRef: 'synthetic_provider_v1',
            modelRef: 'synthetic_model_v1',
          }),
        },
      );
      return result.status;
    });
    expect(response).toBe(404);
  });
});
