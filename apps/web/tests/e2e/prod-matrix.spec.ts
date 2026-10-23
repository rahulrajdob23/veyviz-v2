import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ADMIN_DRAWING_TOOL_ACCESS,
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DASHBOARD_NAV_ACCESS,
  DEVICES_NAV_ACCESS,
  IAM_NAV_ACCESS,
  INVENTORY_NAV_ACCESS,
  LIVE_NAV_ACCESS,
  OPERATIONS_LEDGER_NAV_ACCESS,
  RECORDINGS_NAV_ACCESS,
  REPORT_TEMPLATE_ACCESS,
  REPORTS_NAV_ACCESS,
  SETTINGS_NAV_ACCESS,
  hasAccess,
  type EffectiveAccessSummary,
  type PermissionMatcher,
} from '@/lib/access-control';

const execFileAsync = promisify(execFile);

type SessionPayload = {
  roles?: string[];
  permissions?: string[];
  scopedPermissions?: string[];
};

type ApiResult<T = Record<string, unknown>> = {
  status: number;
  payload: T | null;
  text: string;
};

type RouteExpectation = {
  path: string;
  access?: PermissionMatcher;
};

const ADMIN_USERNAME = process.env.E2E_PROD_ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.E2E_PROD_ADMIN_PASSWORD;
const VIEWER_USERNAME = process.env.E2E_PROD_VIEWER_USERNAME;
const VIEWER_PASSWORD = process.env.E2E_PROD_VIEWER_PASSWORD;

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WEB_APP_ROOT = path.resolve(REPO_ROOT, 'apps/web');
const PROD_AUTH_BOOTSTRAP = path.join(
  WEB_APP_ROOT,
  'tests',
  'e2e',
  'helpers',
  'prod-auth-bootstrap.cjs',
);

const ROUTES: RouteExpectation[] = [
  { path: '/', access: DASHBOARD_NAV_ACCESS },
  { path: '/dashboard', access: DASHBOARD_NAV_ACCESS },
  { path: '/alerts', access: ALERTS_NAV_ACCESS },
  { path: '/analytics', access: ANALYTICS_NAV_ACCESS },
  { path: '/live', access: LIVE_NAV_ACCESS },
  { path: '/recordings', access: RECORDINGS_NAV_ACCESS },
  { path: '/operations-ledger', access: OPERATIONS_LEDGER_NAV_ACCESS },
  { path: '/inventory', access: INVENTORY_NAV_ACCESS },
  { path: '/settings', access: SETTINGS_NAV_ACCESS },
  { path: '/reports', access: REPORTS_NAV_ACCESS },
  { path: '/reports/template', access: REPORT_TEMPLATE_ACCESS },
  { path: '/account/security' },
  { path: '/iam', access: IAM_NAV_ACCESS },
  { path: '/admin/tools/drawing', access: ADMIN_DRAWING_TOOL_ACCESS },
  { path: '/devices', access: DEVICES_NAV_ACCESS },
];

function assertProdCreds(username: string | undefined, password: string | undefined, role: string) {
  expect(username, `Missing ${role} username env`).toBeTruthy();
  expect(password, `Missing ${role} password env`).toBeTruthy();
}

function expectedMode(access: EffectiveAccessSummary, route: RouteExpectation) {
  if (!route.access) {
    return 'allow';
  }
  return hasAccess(access, route.access) ? 'allow' : 'deny';
}

async function signIn(browser: Browser, username: string, password: string): Promise<Page> {
  const baseURL = process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com';
  const { stdout, stderr } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: baseURL,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '0',
      E2E_DEFAULT_TENANT: process.env.E2E_DEFAULT_TENANT ?? 'demo',
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
    },
  });

  if (stderr?.trim()) {
    console.warn(stderr.trim());
  }

  const cookies = JSON.parse(stdout) as Array<{
    name: string;
    value: string;
    url?: string;
    domain?: string;
    path?: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
  }>;
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors:
      process.env.E2E_IGNORE_HTTPS_ERRORS === '1' || process.env.E2E_IGNORE_HTTPS_ERRORS === 'true',
  });
  await context.addCookies(cookies);
  const page = await context.newPage();
  await page.goto('/en', { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  await expect
    .poll(
      async () => {
        try {
          const [session, access] = await Promise.all([
            readSession(page),
            readEffectiveAccess(page),
          ]);
          return Boolean(
            session.roles?.length ||
              session.permissions?.length ||
              session.scopedPermissions?.length ||
              access.permissions?.length ||
              access.scopedPermissions?.length ||
              access.roles?.length,
          );
        } catch {
          return false;
        }
      },
      { timeout: 90_000 },
    )
    .toBeTruthy();
  await ensureLegalAccepted(page);
  return page;
}
async function readSession(page: Page): Promise<SessionPayload> {
  return page.evaluate(async () => {
    const response = await fetch('/api/auth/session', { credentials: 'include' });
    return response.json();
  });
}

async function readEffectiveAccess(page: Page): Promise<EffectiveAccessSummary> {
  return page.evaluate(async () => {
    const response = await fetch('/web-api/iam/me', { credentials: 'include' });
    return response.json();
  });
}

async function readFeatures(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch('/web-api/features', { credentials: 'include' });
    const text = await response.text();
    return { status: response.status, text };
  });
}

async function requestJson<T = Record<string, unknown>>(
  page: Page,
  path: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  const targetUrl = new URL(path, page.url()).toString();
  const response = await page.context().request.fetch(targetUrl, {
    method: init?.method,
  });
  const text = await response.text();
  let payload: T | null = null;
  if (text) {
    try {
      payload = JSON.parse(text) as T;
    } catch {
      payload = null;
    }
  }
  return { status: response.status(), payload, text };
}

async function ensureLegalAccepted(page: Page) {
  const status = await requestJson<{ productAccessAllowed?: boolean }>(page, '/web-api/legal/me');
  expect(status.status, status.text).toBe(200);
  if (status.payload?.productAccessAllowed === true) {
    return;
  }

  const accepted = await requestJson(page, '/web-api/legal/accept', { method: 'POST' });
  expect(accepted.status, accepted.text).toBeLessThan(300);

  await expect
    .poll(
      async () => {
        const nextStatus = await requestJson<{ productAccessAllowed?: boolean }>(
          page,
          '/web-api/legal/me',
        );
        return nextStatus.status === 200 && nextStatus.payload?.productAccessAllowed === true;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

async function waitForFeatures(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await expect
    .poll(
      async () => {
        try {
          return (await readFeatures(page)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 30_000 },
    )
    .toBe(200);
}

async function expectWorkspaceName(page: Page) {
  const expectedWorkspaceName = process.env.E2E_EXPECTED_WORKSPACE_NAME?.trim();
  if (!expectedWorkspaceName) {
    return;
  }

  // Every other tenant's display name, fed from the same chart tenantCatalog as
  // the expected one by tools/quality/run-staging-route-matrix.mjs. Newline
  // delimited because a display name may contain a comma but never a newline.
  const forbiddenWorkspaceNames = (process.env.E2E_FORBIDDEN_WORKSPACE_NAMES ?? '')
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name && name !== expectedWorkspaceName);

  await navigateRoute(page, '/dashboard');
  // The workspace name lives in the top bar; the page heading is "Dashboard".
  await expect(
    page.getByRole('banner').getByText(expectedWorkspaceName, { exact: true }).first(),
  ).toBeVisible({ timeout: 30_000 });
  // The generic fallback title apps/web renders when the workspace has no name
  // (lib/dashboard-workspace-title.ts). It is not another tenant's name, so it
  // catches the fallback and nothing else - hence the derived list below.
  await expect(page.getByText('Veyviz Mall')).toHaveCount(0);
  for (const forbidden of forbiddenWorkspaceNames) {
    await expect(
      page.getByText(forbidden),
      `another tenant's workspace name is on this dashboard: ${forbidden}`,
    ).toHaveCount(0);
  }
}

async function navigateRoute(page: Page, routePath: string) {
  try {
    return await page.goto(routePath, { waitUntil: 'domcontentloaded' });
  } catch (error) {
    if (!(error instanceof Error) || !/ERR_ABORTED/i.test(error.message)) {
      throw error;
    }
    await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => undefined);
    return null;
  }
}

function collectPageProblems(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => {
    problems.push(`pageerror:${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text();
      if (/Blocked script execution in 'about:srcdoc'.*sandboxed.*allow-scripts/i.test(text)) {
        return;
      }
      problems.push(`console:${text}`);
    }
  });
  page.on('response', async (response) => {
    const status = response.status();
    if (status >= 500 || status === 403) {
      const request = response.request();
      let scope: string | undefined;
      try {
        const payload = request.postDataJSON() as { scope?: unknown } | null;
        scope = typeof payload?.scope === 'string' ? payload.scope : undefined;
      } catch {
        // Keep the health signal even when a request body is not JSON.
      }
      problems.push(`response:${status}:${response.url()}${scope ? `:scope=${scope}` : ''}`);
    }
  });
  return problems;
}

async function expectHealthyRoute(
  page: Page,
  route: RouteExpectation,
  access: EffectiveAccessSummary,
) {
  const problems = collectPageProblems(page);
  const mode = expectedMode(access, route);
  const response = await navigateRoute(page, route.path);
  if (response) {
    expect(response.status(), `Primary response failed for ${route.path}`).toBeLessThan(400);
  } else {
    expect(page.url(), `Route ${route.path} aborted before any document loaded`).not.toBe(
      'about:blank',
    );
  }
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(250);

  const finalUrl = new URL(page.url());
  const bodyText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();

  expect(bodyText, `Blank body for ${route.path}`).not.toEqual('');
  expect(bodyText, `Runtime error surfaced on ${route.path}`).not.toMatch(
    /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i,
  );
  expect(finalUrl.pathname, `Unexpected login redirect on ${route.path}`).not.toMatch(/\/login$/);

  if (mode === 'allow') {
    expect(
      bodyText,
      `Access denied surfaced on allowed route ${route.path} (${finalUrl.pathname})`,
    ).not.toMatch(/Access Denied|access denied/i);
  } else if (mode === 'deny') {
    const deniedOrRedirected =
      /Access Denied|access denied/i.test(bodyText) || /^\/(?:en|ar)?$/.test(finalUrl.pathname);
    expect(
      deniedOrRedirected,
      `Expected denied or redirected state for ${route.path}, got ${finalUrl.pathname}`,
    ).toBeTruthy();
  }

  const reportableProblems =
    route.path === '/live'
      ? problems.filter(
          (problem) =>
            !/^console:Failed to load resource: the server responded with a status of (?:400|404) \(\)$/.test(
              problem,
            ),
        )
      : problems;
  expect(reportableProblems, `Page problems detected on ${route.path}`).toEqual([]);
}

test.describe('production auth and route matrix', () => {
  test.setTimeout(180_000);

  test('signed-out shell, redirects, and PWA assets are healthy', async ({
    page,
    request,
    baseURL,
  }) => {
    const [manifest, serviceWorker, offlinePage] = await Promise.all([
      request.get(`${baseURL}/manifest.webmanifest`),
      request.get(`${baseURL}/sw.js`),
      request.get(`${baseURL}/offline.html`),
    ]);

    expect(manifest.ok()).toBeTruthy();
    expect(serviceWorker.ok()).toBeTruthy();
    expect(offlinePage.ok()).toBeTruthy();

    await page.goto('/alerts?severity=high');
    await page.waitForURL(/\/login|realms|protocol\/openid-connect/i, { timeout: 30_000 });
    const finalUrl = page.url();
    expect(
      /\/login|realms|protocol\/openid-connect/i.test(finalUrl),
      `Expected login shell or IdP redirect, got ${finalUrl}`,
    ).toBeTruthy();

    await expect
      .poll(
        async () => {
          const currentUrl = page.url();
          const onKeycloak = /keycloak|realms|protocol\/openid-connect/i.test(currentUrl);
          const keycloakUsernameVisible = await page
            .locator('input[name="username"], input[autocomplete="username"], input[type="email"]')
            .first()
            .isVisible()
            .catch(() => false);
          const keycloakPasswordVisible = await page
            .locator(
              'input[name="password"], input[autocomplete="current-password"], input[type="password"]',
            )
            .first()
            .isVisible()
            .catch(() => false);
          const appLoginVisible = await page
            .getByText('Welcome back')
            .isVisible()
            .catch(() => false);
          const discoveryLoginVisible =
            (await page
              .getByText('Find your workspace')
              .isVisible()
              .catch(() => false)) ||
            (await page
              .getByLabel('Work email')
              .isVisible()
              .catch(() => false));
          return (
            (onKeycloak && keycloakUsernameVisible && keycloakPasswordVisible) ||
            appLoginVisible ||
            discoveryLoginVisible
          );
        },
        { timeout: 30_000 },
      )
      .toBeTruthy();
  });

  test('admin can sign in and traverse the protected product matrix', async ({ browser }) => {
    assertProdCreds(ADMIN_USERNAME, ADMIN_PASSWORD, 'admin');
    const page = await signIn(browser, ADMIN_USERNAME!, ADMIN_PASSWORD!);

    const access = await readEffectiveAccess(page);
    expect(access.permissions?.length ?? 0).toBeGreaterThan(0);

    await waitForFeatures(page);
    await expectWorkspaceName(page);

    for (const route of ROUTES) {
      await expectHealthyRoute(page, route, access);
    }
  });

  test('viewer can sign in and traverse the permitted product matrix', async ({ browser }) => {
    assertProdCreds(VIEWER_USERNAME, VIEWER_PASSWORD, 'viewer');
    const page = await signIn(browser, VIEWER_USERNAME!, VIEWER_PASSWORD!);

    const access = await readEffectiveAccess(page);
    const effectivePermissions = [
      ...(access.permissions ?? []),
      ...(access.scopedPermissions ?? []),
    ];
    expect(effectivePermissions).toContain('camera.streams.read');
    // Deny against the same effective set the positive check uses. Checking only
    // access.permissions passed a viewer who held the forbidden permission through
    // scopedPermissions, which is exactly how a per-site grant would arrive.
    expect(effectivePermissions).not.toContain('iam.bindings.grant');
    expect(effectivePermissions).not.toContain('topology.features.write');

    for (const route of ROUTES) {
      await expectHealthyRoute(page, route, access);
    }
  });
});
