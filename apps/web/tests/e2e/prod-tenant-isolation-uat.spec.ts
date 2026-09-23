import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
  devices,
} from '@playwright/test';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WEB_APP_ROOT = path.resolve(REPO_ROOT, 'apps/web');
const PROD_AUTH_BOOTSTRAP = path.join(
  WEB_APP_ROOT,
  'tests',
  'e2e',
  'helpers',
  'prod-auth-bootstrap.cjs',
);

const BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com';

type TenantSpec = {
  id: string;
  label: string;
  usernameEnv: string;
  passwordEnv: string;
  otherTenantId: string;
  otherUsernameEnv: string;
};

type ApiResult = {
  id: string;
  path: string;
  status: number;
  text: string;
  payload: unknown;
};

type ReadEndpoint = {
  id: string;
  path: string;
  disabledDetailPattern?: RegExp;
};

const TENANTS: TenantSpec[] = [
  {
    id: process.env.E2E_DEFAULT_TENANT ?? 'veyviz-prod',
    label: 'Tenant A',
    usernameEnv: 'E2E_PROD_ADMIN_USERNAME',
    passwordEnv: 'E2E_PROD_ADMIN_PASSWORD',
    otherTenantId: process.env.E2E_TENANT_B ?? 'veyviz-prod-b',
    otherUsernameEnv: 'E2E_TENANT_B_ADMIN_USERNAME',
  },
  {
    id: process.env.E2E_TENANT_B ?? 'veyviz-prod-b',
    label: 'Tenant B',
    usernameEnv: 'E2E_TENANT_B_ADMIN_USERNAME',
    passwordEnv: 'E2E_TENANT_B_ADMIN_PASSWORD',
    otherTenantId: process.env.E2E_DEFAULT_TENANT ?? 'veyviz-prod',
    otherUsernameEnv: 'E2E_PROD_ADMIN_USERNAME',
  },
];

const PRODUCT_ROUTES = [
  { id: 'dashboard', path: '/en/dashboard' },
  { id: 'alerts', path: '/en/alerts' },
  { id: 'analytics', path: '/en/analytics' },
  { id: 'lpr-lnpr', path: '/en/lnpr' },
  { id: 'operations-ledger', path: '/en/operations-ledger' },
  { id: 'live', path: '/en/live' },
  { id: 'recordings', path: '/en/recordings' },
  { id: 'forensics', path: '/en/forensics' },
  { id: 'watchlist', path: '/en/watchlist' },
  { id: 'access-control', path: '/en/iam' },
  { id: 'settings', path: '/en/settings' },
  { id: 'reports', path: '/en/reports' },
  { id: 'report-template', path: '/en/reports/template' },
  { id: 'site-topology', path: '/en/inventory' },
  { id: 'cameras', path: '/en/devices' },
  { id: 'drawings', path: '/en/admin/tools/drawing' },
  { id: 'account-security', path: '/en/account/security' },
];

const operationsLedgerDisabledPattern = /Operations Ledger is disabled for this tenant/i;

const READ_ENDPOINTS: ReadEndpoint[] = [
  { id: 'iam-me', path: '/web-api/iam/me' },
  { id: 'features', path: '/web-api/features' },
  { id: 'dashboard-snapshot', path: '/web-api/dashboard/snapshot' },
  { id: 'dashboard-history', path: '/web-api/dashboard/history' },
  { id: 'alerts', path: '/web-api/alerts' },
  { id: 'alerts-stats', path: '/web-api/alerts/stats' },
  { id: 'alerts-taxonomy', path: '/web-api/alerts/taxonomy' },
  { id: 'analytics-lnpr-stats', path: '/web-api/analytics/lnpr-stats' },
  { id: 'analytics-lpr-visit-summary', path: '/web-api/analytics/lpr-visit-summary' },
  { id: 'analytics-global-kpis', path: '/web-api/analytics/global-kpis' },
  { id: 'analytics-trends', path: '/web-api/analytics/trends' },
  { id: 'analytics-infrastructure', path: '/web-api/analytics/infrastructure' },
  { id: 'analytics-directory', path: '/web-api/analytics/directory' },
  { id: 'analytics-leaderboards', path: '/web-api/analytics/leaderboards' },
  { id: 'analytics-hot-cold-zones', path: '/web-api/analytics/hot-cold-zones' },
  { id: 'live-cameras', path: '/web-api/live/cameras' },
  { id: 'recordings', path: '/web-api/recordings' },
  { id: 'sites', path: '/web-api/sites' },
  { id: 'zones', path: '/web-api/zones' },
  { id: 'agents', path: '/web-api/agents' },
  { id: 'cameras-registry', path: '/web-api/cameras/registry' },
  { id: 'watchlist', path: '/web-api/watchlist' },
  { id: 'lpr-purposes', path: '/web-api/lpr/purposes' },
  { id: 'reports-recipients', path: '/web-api/reports/recipients' },
  { id: 'reports-template-data', path: '/web-api/reports/template-data' },
  {
    id: 'operations-rule-templates',
    path: '/web-api/operations-ledger/rule-templates',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  {
    id: 'operations-areas',
    path: '/web-api/operations-ledger/areas',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  {
    id: 'operations-exceptions',
    path: '/web-api/operations-ledger/exceptions',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  {
    id: 'operations-evidence-health',
    path: '/web-api/operations-ledger/evidence-health',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  {
    id: 'operations-area-camera-mappings',
    path: '/web-api/operations-ledger/area-camera-mappings',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  {
    id: 'operations-rule-instances',
    path: '/web-api/operations-ledger/rule-instances',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  {
    id: 'operations-contexts',
    path: '/web-api/operations-ledger/contexts',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  {
    id: 'operations-camera-capabilities',
    path: '/web-api/operations-ledger/camera-capabilities',
    disabledDetailPattern: operationsLedgerDisabledPattern,
  },
  { id: 'session-current', path: '/web-api/iam/account/sessions' },
  { id: 'session-history', path: '/web-api/iam/account/session-history' },
];

const RESPONSIVE_THEME_SURFACES: Array<{
  id: string;
  context: BrowserContextOptions;
  theme: 'light' | 'dark';
}> = [
  {
    id: 'desktop-dark',
    context: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } },
    theme: 'dark',
  },
  {
    id: 'desktop-light',
    context: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } },
    theme: 'light',
  },
  {
    id: 'tablet-dark',
    context: { ...devices['iPad Pro 11'], viewport: { width: 834, height: 1194 } },
    theme: 'dark',
  },
  {
    id: 'mobile-dark',
    context: { ...devices['Pixel 5'], viewport: { width: 393, height: 851 } },
    theme: 'dark',
  },
];

function readRequiredEnv(name: string) {
  const value = process.env[name]?.trim();
  expect(value, `Missing ${name}`).toBeTruthy();
  return value!;
}

function markerValues(tenant: TenantSpec) {
  const ownUsername = process.env[tenant.usernameEnv]?.trim();
  return [tenant.otherTenantId, process.env[tenant.otherUsernameEnv]?.trim()].filter(
    (value): value is string => Boolean(value) && value !== ownUsername,
  );
}

function goldenCameraIdsForTenant(tenantId: string) {
  const prefix = tenantId === 'veyviz-uat-b' ? 'uat_b_' : 'uat_a_';
  return {
    online: `${prefix}cam_01_online`,
    otherOnline: `${prefix}cam_03_online`,
    deleted: `${prefix}cam_deleted_historical`,
    moved: `${prefix}cam_moved_zone`,
  };
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectProblemListeners(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => {
    problems.push(`pageerror:${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (
      /Failed to load resource: the server responded with a status of (?:400|403|404)/i.test(text)
    ) {
      return;
    }
    if (/Blocked script execution in 'about:srcdoc'.*sandboxed.*allow-scripts/i.test(text)) {
      return;
    }
    if (
      /\[next-auth\]\[error\]\[CLIENT_FETCH_ERROR\][\s\S]*\/api\/auth\/session[\s\S]*Failed to fetch/i.test(
        text,
      )
    ) {
      return;
    }
    problems.push(`console:${text}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 500) {
      problems.push(`response:${response.status()}:${response.url()}`);
    }
  });
  return problems;
}

async function bootstrapCookies(tenant: TenantSpec) {
  const username = readRequiredEnv(tenant.usernameEnv);
  const password = readRequiredEnv(tenant.passwordEnv);
  const { stdout, stderr } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: BASE_URL,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: tenant.id,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
    },
  });

  if (stderr?.trim()) {
    console.warn(stderr.trim());
  }

  return JSON.parse(stdout) as Parameters<BrowserContext['addCookies']>[0];
}

async function requestJson(context: BrowserContext, pathValue: string): Promise<ApiResult> {
  const response = await context.request.fetch(new URL(pathValue, BASE_URL).toString(), {
    headers: { accept: 'application/json' },
  });
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  return { id: pathValue, path: pathValue, status: response.status(), text, payload };
}

async function ensureLegalAccepted(context: BrowserContext) {
  const current = await requestJson(context, '/web-api/legal/me');
  expect(current.status, current.text).toBe(200);
  if (
    (current.payload as { productAccessAllowed?: boolean } | null)?.productAccessAllowed === true
  ) {
    return;
  }

  const accepted = await context.request.fetch(
    new URL('/web-api/legal/accept', BASE_URL).toString(),
    {
      method: 'POST',
    },
  );
  expect(accepted.status()).toBeLessThan(300);
}

async function createTenantSession(
  browser: Browser,
  tenant: TenantSpec,
  options: { context?: BrowserContextOptions; theme?: 'light' | 'dark' } = {},
) {
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    ...(options.context ?? {}),
    baseURL: BASE_URL,
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
  });
  if (options.theme) {
    await context.addInitScript((theme) => {
      window.localStorage.setItem('theme', theme);
    }, options.theme);
  }
  await context.addCookies(await bootstrapCookies(tenant));
  await ensureLegalAccepted(context);
  const page = await context.newPage();
  await page.goto('/en/dashboard', { waitUntil: 'domcontentloaded' });
  await expect
    .poll(
      async () => {
        const session = await page.evaluate(async () => {
          const response = await fetch('/api/auth/session', { credentials: 'include' });
          return response.json();
        });
        return Boolean(session.roles || session.permissions || session.scopedPermissions);
      },
      { timeout: 60_000 },
    )
    .toBeTruthy();
  return { context, page };
}

async function closeContext(context: BrowserContext) {
  try {
    await context.close();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/ENOENT: no such file or directory.*(?:\.playwright-artifacts|trace\.zip)/i.test(message)) {
      return;
    }
    throw error;
  }
}

function assertNoCrossTenantMarker(text: string, tenant: TenantSpec, subject: string) {
  for (const marker of markerValues(tenant)) {
    const exactMarker = new RegExp(
      `(^|[^A-Za-z0-9_-])${escapeRegExp(marker)}([^A-Za-z0-9_-]|$)`,
      'i',
    );
    expect(text, `${subject} leaked marker ${marker}`).not.toMatch(exactMarker);
  }
}

function assertTenantishFields(
  value: unknown,
  tenant: TenantSpec,
  subject: string,
  pathName = '$',
) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      assertTenantishFields(entry, tenant, subject, `${pathName}[${index}]`),
    );
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }

  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = `${pathName}.${key}`;
    if (
      typeof nested === 'string' &&
      /^(tenantId|tenant|realm)$/i.test(key) &&
      /^veyviz-prod(?:-b)?$/i.test(nested)
    ) {
      expect(nested, `${subject} ${nextPath} has wrong tenant`).toBe(tenant.id);
    }
    assertTenantishFields(nested, tenant, subject, nextPath);
  }
}

async function expectRouteHealthy(
  page: Page,
  tenant: TenantSpec,
  route: (typeof PRODUCT_ROUTES)[number],
  suffix = '',
) {
  const problems = collectProblemListeners(page);
  const response = await page.goto(route.path, { waitUntil: 'domcontentloaded' });
  const subject = `${tenant.label} ${route.id}${suffix ? ` ${suffix}` : ''}`;
  expect(response?.status(), `${subject} primary response`).toBeLessThan(400);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(250);

  const finalUrl = page.url();
  const bodyText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
  expect(finalUrl, `${subject} redirected to login`).not.toMatch(
    /\/login(?:\?|$)|realms|protocol\/openid-connect/i,
  );
  expect(bodyText, `${subject} blank body`).not.toEqual('');
  expect(bodyText, `${subject} runtime error`).not.toMatch(
    /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i,
  );
  expect(bodyText, `${subject} raw i18n key`).not.toMatch(
    /\b(?:navigation|dashboard|alerts|analytics|live|lnpr|settings|reports|shell|iam)\.[A-Za-z0-9_.-]+/,
  );
  assertNoCrossTenantMarker(bodyText, tenant, `${subject} UI`);
  expect(problems, `${subject} browser problems`).toEqual([]);
}

async function expectNoPageLevelViewportOverflow(page: Page, subject: string) {
  const overflow = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
    bodyWidth: document.body.scrollWidth,
  }));

  expect(
    overflow.documentWidth <= overflow.viewportWidth + 24,
    `${subject} document-level horizontal overflow ${JSON.stringify(overflow)}`,
  ).toBeTruthy();
}

test.describe('production tenant isolation UAT', () => {
  test.setTimeout(900_000);

  test('admin read APIs stay tenant-isolated across product domains', async ({ browser }) => {
    for (const tenant of TENANTS) {
      const { context } = await createTenantSession(browser, tenant);
      try {
        for (const endpoint of READ_ENDPOINTS) {
          const result = await requestJson(context, endpoint.path);
          if (result.status === 403 && endpoint.disabledDetailPattern?.test(result.text)) {
            assertNoCrossTenantMarker(result.text, tenant, `${tenant.label} ${endpoint.id} API`);
            continue;
          }
          expect(result.status, `${tenant.label} ${endpoint.id}: ${result.text}`).toBe(200);
          assertNoCrossTenantMarker(result.text, tenant, `${tenant.label} ${endpoint.id} API`);
          assertTenantishFields(result.payload, tenant, `${tenant.label} ${endpoint.id} API`);
        }
      } finally {
        await closeContext(context);
      }
    }
  });

  test('golden camera identity is consistent across product read APIs', async ({ browser }) => {
    test.skip(
      !TENANTS.every((tenant) => /^veyviz-uat-[ab]$/i.test(tenant.id)),
      'Golden camera identity proof requires E2E_DEFAULT_TENANT=veyviz-uat-a and E2E_TENANT_B=veyviz-uat-b.',
    );

    for (const tenant of TENANTS) {
      const { context } = await createTenantSession(browser, tenant);
      const cameras = goldenCameraIdsForTenant(tenant.id);
      const surfaces = [
        { id: 'dashboard-snapshot', path: '/web-api/dashboard/snapshot' },
        { id: 'alerts', path: '/web-api/alerts' },
        { id: 'live-cameras', path: '/web-api/live/cameras' },
        { id: 'recordings', path: '/web-api/recordings' },
        { id: 'cameras-registry', path: '/web-api/cameras/registry' },
        { id: 'lpr-visit-sessions', path: '/web-api/analytics/lpr-visit-sessions?limit=50' },
      ];

      try {
        for (const surface of surfaces) {
          const result = await requestJson(context, surface.path);
          expect(result.status, `${tenant.label} ${surface.id}: ${result.text}`).toBe(200);
          assertNoCrossTenantMarker(result.text, tenant, `${tenant.label} ${surface.id} API`);
          expect(
            result.text.includes(cameras.online) ||
              result.text.includes(cameras.otherOnline) ||
              result.text.includes(cameras.moved) ||
              result.text.includes(cameras.deleted),
            `${tenant.label} ${surface.id} should contain a golden UAT camera identity`,
          ).toBeTruthy();
        }
      } finally {
        await closeContext(context);
      }
    }
  });

  test('admin product tabs stay tenant-isolated and signout blocks protected state', async ({
    browser,
  }) => {
    for (const tenant of TENANTS) {
      const { context, page } = await createTenantSession(browser, tenant);
      try {
        for (const route of PRODUCT_ROUTES) {
          await expectRouteHealthy(page, tenant, route);
        }

        await page.getByRole('button', { name: /open profile menu/i }).click();
        await page.getByRole('menuitem', { name: /sign out/i }).click();
        await page.waitForURL(/\/login|realms|protocol\/openid-connect/i, { timeout: 30_000 });

        const blocked = await context.request.fetch(
          new URL('/web-api/iam/me', BASE_URL).toString(),
          {
            maxRedirects: 0,
          },
        );
        expect(
          [302, 307, 401, 403].includes(blocked.status()),
          `${tenant.label} protected API remained readable after signout: ${blocked.status()}`,
        ).toBeTruthy();

        await page.goto('/en/dashboard', { waitUntil: 'domcontentloaded' });
        await page.waitForURL(/\/login|realms|protocol\/openid-connect/i, { timeout: 30_000 });
      } finally {
        await closeContext(context);
      }
    }
  });

  test('admin product tabs pass responsive theme smoke without tenant leaks or raw i18n keys', async ({
    browser,
  }) => {
    const tenant = TENANTS[0];

    for (const surface of RESPONSIVE_THEME_SURFACES) {
      const { context, page } = await createTenantSession(browser, tenant, {
        context: surface.context,
        theme: surface.theme,
      });
      try {
        for (const route of PRODUCT_ROUTES) {
          const suffix = `[${surface.id}]`;
          await expectRouteHealthy(page, tenant, route, suffix);
          await expectNoPageLevelViewportOverflow(page, `${tenant.label} ${route.id} ${suffix}`);
        }
      } finally {
        await closeContext(context);
      }
    }
  });
});
