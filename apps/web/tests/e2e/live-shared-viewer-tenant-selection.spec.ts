import { expect, test, type Browser, type BrowserContext } from '@playwright/test';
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

const BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'https://app.veyviz.com';
const TENANT_A = process.env.E2E_TENANT_A ?? process.env.E2E_DEFAULT_TENANT ?? 'kgf-studio';
const TENANT_B = process.env.E2E_TENANT_B ?? 'pukalakkatt-builders';
const SHARED_VIEWER_USERNAME = process.env.E2E_SHARED_VIEWER_USERNAME;
const SHARED_VIEWER_PASSWORD = process.env.E2E_SHARED_VIEWER_PASSWORD;

type ApiResult<T = unknown> = {
  status: number;
  text: string;
  payload: T | null;
};

type EffectiveAccess = {
  permissions?: string[];
  scopedPermissions?: string[];
  roles?: string[];
};

function requireEnvValue(value: string | undefined, name: string) {
  expect(value, `Missing ${name}`).toBeTruthy();
  return value!;
}

async function bootstrapCookies(tenant: string) {
  const username = requireEnvValue(SHARED_VIEWER_USERNAME, 'E2E_SHARED_VIEWER_USERNAME');
  const password = requireEnvValue(SHARED_VIEWER_PASSWORD, 'E2E_SHARED_VIEWER_PASSWORD');
  const { stdout, stderr } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: BASE_URL,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: tenant,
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

async function createContext(browser: Browser, tenant: string) {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
  });
  await context.addCookies(await bootstrapCookies(tenant));
  await acceptLegalIfNeeded(context);
  return context;
}

async function requestJson<T = unknown>(
  context: BrowserContext,
  pathValue: string,
  init?: { method?: string; data?: unknown },
): Promise<ApiResult<T>> {
  const response = await context.request.fetch(new URL(pathValue, BASE_URL).toString(), {
    method: init?.method,
    data: init?.data,
    headers: init?.data ? { 'content-type': 'application/json' } : undefined,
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
  return { status: response.status(), text, payload };
}

async function acceptLegalIfNeeded(context: BrowserContext) {
  const current = await requestJson<{ productAccessAllowed?: boolean }>(
    context,
    '/web-api/legal/me',
  );
  if (current.status !== 200 || current.payload?.productAccessAllowed === true) {
    return;
  }
  const accepted = await requestJson(context, '/web-api/legal/accept', {
    method: 'POST',
    data: {},
  });
  expect(accepted.status, accepted.text).toBeLessThan(300);
}

test.describe('live shared viewer tenant selection', () => {
  test.setTimeout(360_000);

  test('workspace discovery offers both approved tenants', async ({ page }) => {
    const sharedUsername = requireEnvValue(SHARED_VIEWER_USERNAME, 'E2E_SHARED_VIEWER_USERNAME');

    const discovery = await page.request.post(new URL('/api/auth/discovery', BASE_URL).toString(), {
      data: { email: sharedUsername },
      headers: { 'content-type': 'application/json' },
    });
    expect(discovery.status(), await discovery.text()).toBe(200);
    const discoveryPayload = (await discovery.json()) as {
      status?: string;
      tenants?: Array<{ realm?: string; displayName?: string }>;
    };
    expect(discoveryPayload.status).toBe('multiple');
    expect((discoveryPayload.tenants ?? []).map((tenant) => tenant.realm).sort()).toEqual(
      [TENANT_A, TENANT_B].sort(),
    );
  });

  test('shared viewer can establish tenant-scoped sessions for both approved tenants', async ({
    browser,
  }) => {
    for (const tenant of [TENANT_A, TENANT_B]) {
      const context = await createContext(browser, tenant);
      try {
        const access = await requestJson<EffectiveAccess>(context, '/web-api/iam/me');
        expect(access.status, `${tenant} iam/me: ${access.text}`).toBe(200);
        expect(
          [
            ...(access.payload?.permissions ?? []),
            ...(access.payload?.scopedPermissions ?? []),
            ...(access.payload?.roles ?? []),
          ].length,
          `${tenant} shared viewer should have effective access`,
        ).toBeGreaterThan(0);
      } finally {
        await context.close();
      }
    }
  });
});
