import { expect, test, type Locator, type Page } from '@playwright/test';

type SessionPayload = {
  roles?: string[];
  permissions?: string[];
  scopedPermissions?: string[];
};

type ApiResponse<T = unknown> = {
  status: number;
  body: T | null;
  text: string;
};

const ADMIN_USERNAME = process.env.E2E_PROD_ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.E2E_PROD_ADMIN_PASSWORD;
const UNKNOWN_CLIENT_ID = 'e2e-unregistered-bootstrap-client';

function assertProdCreds(username: string | undefined, password: string | undefined) {
  expect(username, 'Missing admin username env').toBeTruthy();
  expect(password, 'Missing admin password env').toBeTruthy();
}

function capabilityCheckbox(dialog: Locator, label: string) {
  return dialog.locator('label', { hasText: label }).locator('input[type="checkbox"]');
}

function unwrapRecord<T extends Record<string, unknown>>(payload: unknown): T {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    const nested = obj.data;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      return nested as T;
    }
    return obj as T;
  }
  throw new Error('Expected object payload');
}

async function readSession(page: Page): Promise<SessionPayload> {
  return page.evaluate(async () => {
    const response = await fetch('/api/auth/session', { credentials: 'include' });
    return response.json();
  });
}

async function ensureLegalAccepted(page: Page) {
  const status = await apiRequest<{ productAccessAllowed?: boolean }>(page, '/web-api/legal/me');
  expect(status.status, status.text).toBe(200);
  if (status.body?.productAccessAllowed === true) {
    return;
  }

  const accepted = await apiRequest(page, '/web-api/legal/accept', 'POST');
  expect(accepted.status, accepted.text).toBeLessThan(300);

  await expect
    .poll(
      async () => {
        const nextStatus = await apiRequest<{ productAccessAllowed?: boolean }>(
          page,
          '/web-api/legal/me',
        );
        return nextStatus.status === 200 && nextStatus.body?.productAccessAllowed === true;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

async function signIn(page: Page, username: string, password: string) {
  const usernameField = page
    .locator('input[name="username"], input[autocomplete="username"], input[type="email"]')
    .first();
  const passwordField = page
    .locator(
      'input[name="password"], input[autocomplete="current-password"], input[type="password"]',
    )
    .first();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
    await page
      .waitForURL(/keycloak|realms|protocol\/openid-connect/i, { timeout: 30_000 })
      .catch(async () => {
        const retryButton = page.getByRole('button', { name: /continue to secure sign in/i });
        if (!(await retryButton.isVisible().catch(() => false))) {
          throw new Error(`Expected redirect to Keycloak, got ${page.url()}`);
        }
        await retryButton.click();
        await page.waitForURL(/keycloak|realms|protocol\/openid-connect/i, { timeout: 30_000 });
      });

    await usernameField.fill(username);
    await passwordField.fill(password);

    const submit = page.getByRole('button', { name: /sign in|log in/i }).first();
    if (await submit.isVisible().catch(() => false)) {
      await submit.click();
    } else {
      await page.locator('input[type="submit"], button[type="submit"]').first().click();
    }

    await page
      .waitForURL((url) => !/keycloak|realms|protocol\/openid-connect/i.test(url.toString()), {
        timeout: 90_000,
      })
      .catch(() => undefined);

    const signedIn = await expect
      .poll(
        async () => {
          const currentUrl = page.url();
          if (/\/login(?:\?|$)|realms|protocol\/openid-connect/i.test(currentUrl)) {
            return false;
          }
          try {
            const session = await readSession(page);
            return Boolean(session.roles || session.permissions || session.scopedPermissions);
          } catch {
            return false;
          }
        },
        { timeout: 90_000 },
      )
      .toBeTruthy()
      .then(() => true)
      .catch(() => false);

    if (signedIn) {
      await ensureLegalAccepted(page);
      return;
    }
  }

  await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 90_000 });
  await expect
    .poll(
      async () => {
        try {
          const session = await readSession(page);
          return Boolean(session.roles || session.permissions || session.scopedPermissions);
        } catch {
          return false;
        }
      },
      { timeout: 90_000 },
    )
    .toBeTruthy();
  await ensureLegalAccepted(page);
}

async function apiRequest<T = unknown>(
  page: Page,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
): Promise<ApiResponse<T>> {
  const response = await page.context().request.fetch(new URL(path, page.url()).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    data: body,
  });
  const text = await response.text();
  let parsed: T | null = null;
  try {
    parsed = text ? (JSON.parse(text) as T) : null;
  } catch {
    parsed = null;
  }
  return {
    status: response.status(),
    body: parsed,
    text,
  };
}

test.describe('service-client onboarding', () => {
  test.setTimeout(180_000);

  test('admin onboarding flow defaults to scoped permissions and limits runtime grants', async ({
    page,
  }) => {
    assertProdCreds(ADMIN_USERNAME, ADMIN_PASSWORD);
    await signIn(page, ADMIN_USERNAME!, ADMIN_PASSWORD!);

    const session = await readSession(page);
    expect(session.roles ?? []).toContain('admin');

    const negativeBootstrap = await apiRequest(
      page,
      '/web-api/service-clients/bootstrap-token',
      'POST',
      {
        clientId: UNKNOWN_CLIENT_ID,
        ttlMinutes: 10,
      },
    );
    expect(negativeBootstrap.status).toBe(404);

    const unknownClient = await apiRequest(page, `/web-api/service-clients/${UNKNOWN_CLIENT_ID}`);
    expect(unknownClient.status).toBe(404);

    const clientId = `e2e-service-client-${Date.now()}`;

    await page.goto('/en/settings/service-clients', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Service-client onboarding' })).toBeVisible();

    await page.getByRole('button', { name: 'Register service-client' }).click();
    const registerDialog = page.getByRole('dialog');
    await expect(
      registerDialog.getByRole('heading', { name: 'Register service-client' }),
    ).toBeVisible();
    await expect(registerDialog.getByRole('combobox', { name: 'Runtime bundle' })).toContainText(
      'Scoped runtime bundle v2',
    );
    await expect(registerDialog.getByText('No permissions selected yet')).toBeVisible();

    await registerDialog.getByLabel('Client ID').fill(clientId);
    await registerDialog.getByLabel('Display name').fill('E2E Alerts Scoped Client');
    await registerDialog.getByLabel('Vendor').fill('E2E Vendor');
    await registerDialog.getByLabel('Owner').fill('E2E Ops');
    await registerDialog.getByLabel('Contact email').fill('e2e-service-client@veyviz.test');
    const registerClientButton = registerDialog.getByRole('button', {
      name: 'Register client',
    });
    await registerClientButton.scrollIntoViewIfNeeded();
    await registerClientButton.evaluate((node) => {
      (node as HTMLButtonElement).click();
    });
    await expect(registerDialog).toHaveCount(0);

    await expect
      .poll(async () => {
        const response = await apiRequest<Record<string, unknown>>(
          page,
          `/web-api/service-clients/${clientId}`,
        );
        if (response.status !== 200 || !response.body) {
          return response.status;
        }
        const client = unwrapRecord<Record<string, unknown>>(response.body);
        return JSON.stringify({
          permissionModel: client.permissionModel,
          requestedPurposes: client.requestedPurposes,
        });
      })
      .toBe(
        JSON.stringify({
          permissionModel: 'scoped_runtime_bundle_v2',
          requestedPurposes: [],
        }),
      );

    await page.goto(`/en/settings/service-clients/${clientId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Service-client detail' })).toBeVisible();
    await expect(page.getByText(clientId)).toBeVisible();
    await expect(page.getByText('Scoped runtime bundle v2').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to service clients' })).toHaveAttribute(
      'href',
      '/en/settings/service-clients',
    );

    const issueBootstrapButton = page.getByRole('button', { name: 'Issue bootstrap token' });
    await expect(issueBootstrapButton).toBeDisabled();
    await expect(issueBootstrapButton).toHaveAttribute(
      'title',
      'Scoped runtime bundle v2 needs at least one selected capability before bootstrap.',
    );

    await page.setViewportSize({ width: 1365, height: 760 });
    await page.getByRole('button', { name: 'Edit metadata' }).click();
    const editDialog = page.getByRole('dialog');
    await expect(editDialog.getByRole('heading', { name: 'Edit service-client' })).toBeVisible();
    const dialogScroller = editDialog.locator('div.overflow-y-auto').first();
    const scrollMetricsBefore = await dialogScroller.evaluate((node) => ({
      clientHeight: node.clientHeight,
      scrollHeight: node.scrollHeight,
      scrollTop: node.scrollTop,
      overflowY: window.getComputedStyle(node).overflowY,
    }));
    expect(scrollMetricsBefore.scrollHeight).toBeGreaterThan(scrollMetricsBefore.clientHeight);
    expect(scrollMetricsBefore.overflowY).toBe('auto');

    const saveMetrics = await editDialog
      .getByRole('button', { name: 'Save changes' })
      .evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          viewportHeight: window.innerHeight,
        };
      });
    expect(saveMetrics.bottom).toBeLessThanOrEqual(saveMetrics.viewportHeight);

    const scrollTopAfterJump = await dialogScroller.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
      return node.scrollTop;
    });
    expect(scrollTopAfterJump).toBeGreaterThan(0);

    await capabilityCheckbox(editDialog, 'Alerts ingest').check();
    const saveChangesButton = editDialog.getByRole('button', { name: 'Save changes' });
    await saveChangesButton.evaluate((node) => {
      (node as HTMLButtonElement).click();
    });
    await expect(editDialog).toHaveCount(0);

    await expect
      .poll(async () => {
        const response = await apiRequest<Record<string, unknown>>(
          page,
          `/web-api/service-clients/${clientId}`,
        );
        if (response.status !== 200 || !response.body) {
          return JSON.stringify({ status: response.status });
        }
        const client = unwrapRecord<Record<string, unknown>>(response.body);
        return JSON.stringify({
          permissionModel: client.permissionModel,
          requestedPurposes: client.requestedPurposes,
          effectiveRuntimePermissions: client.effectiveRuntimePermissions,
        });
      })
      .toBe(
        JSON.stringify({
          permissionModel: 'scoped_runtime_bundle_v2',
          requestedPurposes: ['alerts_ingest'],
          effectiveRuntimePermissions: ['alerts.ingest.write'],
        }),
      );

    await expect(issueBootstrapButton).toBeEnabled();
    await expect(page.getByText('alerts.ingest.write').first()).toBeVisible();
    await expect(page.getByText('watchlist.sync.read')).toHaveCount(0);
    await expect(page.getByText('topology.sync.read')).toHaveCount(0);
    await expect(page.getByText('forensics.callbacks.write')).toHaveCount(0);
    await expect(page.getByText('service_identity.cert_rotation.execute')).toHaveCount(0);

    await issueBootstrapButton.click();
    const bootstrapDialog = page.getByRole('dialog');
    await expect(
      bootstrapDialog.getByRole('heading', { name: 'Issue bootstrap token' }),
    ).toBeVisible();
    await expect(bootstrapDialog.getByText('alerts.ingest.write').first()).toBeVisible();
    await expect(bootstrapDialog.getByText('watchlist.sync.read')).toHaveCount(0);
    await expect(bootstrapDialog.getByText('service_identity.cert_rotation.execute')).toHaveCount(
      0,
    );

    const issueTokenButton = bootstrapDialog.getByRole('button', { name: 'Issue token' });
    await issueTokenButton.scrollIntoViewIfNeeded();
    await issueTokenButton.evaluate((node) => {
      (node as HTMLButtonElement).click();
    });
    await expect(bootstrapDialog.getByRole('heading', { name: 'Bootstrap bundle' })).toBeVisible();
    await expect(bootstrapDialog.getByText('Bootstrap token')).toBeVisible();
    await expect(bootstrapDialog.getByText('Rotate endpoint')).toBeVisible();
    await bootstrapDialog.getByRole('button', { name: 'Close' }).first().click();
  });
});
