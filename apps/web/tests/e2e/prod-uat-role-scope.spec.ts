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

const BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com';
const TENANT = process.env.E2E_DEFAULT_TENANT ?? 'veyviz-uat-a';
const VIEWER_PASSWORD = process.env.E2E_PROD_VIEWER_PASSWORD;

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

function uatUsername(localName: string) {
  return (
    process.env[`E2E_UAT_${localName.toUpperCase().replaceAll('-', '_')}_USERNAME`] ??
    `${localName}@veyviz.com`
  );
}

function cameraIdsForTenant(tenantId: string) {
  const prefix = tenantId === 'veyviz-uat-b' ? 'uat_b_' : 'uat_a_';
  return {
    scoped: `${prefix}cam_01_online`,
    other: `${prefix}cam_03_online`,
    person: `${prefix}person_face`,
  };
}

async function bootstrapCookies(username: string, password: string) {
  const { stdout, stderr } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: BASE_URL,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: TENANT,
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

async function createContext(browser: Browser, username: string, password: string) {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
  });
  await context.addCookies(await bootstrapCookies(username, password));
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

function expectDenied(result: ApiResult, subject: string) {
  expect([401, 403], `${subject}: ${result.status} ${result.text}`).toContain(result.status);
}

function expectAllowed(result: ApiResult, subject: string) {
  expect(result.status, `${subject}: ${result.text}`).toBe(200);
}

test.describe('production UAT role and scope matrix', () => {
  test.setTimeout(300_000);

  test('R3 camera-scoped viewer sees only scoped camera data', async ({ browser }) => {
    const password = requireEnvValue(VIEWER_PASSWORD, 'E2E_PROD_VIEWER_PASSWORD');
    const ids = cameraIdsForTenant(TENANT);
    const context = await createContext(browser, uatUsername('uat-viewer-camera'), password);
    try {
      const access = await requestJson<EffectiveAccess>(context, '/web-api/iam/me');
      expectAllowed(access, 'R3 iam/me');
      expect(access.payload?.permissions ?? []).not.toContain('watchlist.people.read');
      expect(access.payload?.scopedPermissions ?? []).toContain('camera.streams.read');

      const live = await requestJson(context, '/web-api/live/cameras');
      expectAllowed(live, 'R3 live cameras');
      expect(live.text).toContain(ids.scoped);
      expect(live.text).not.toContain(ids.other);

      const alerts = await requestJson(context, '/web-api/alerts');
      expectAllowed(alerts, 'R3 alerts');
      expect(alerts.text).toContain(ids.scoped);
      expect(alerts.text).not.toContain(ids.other);

      const watchlist = await requestJson(context, '/web-api/watchlist');
      expectDenied(watchlist, 'R3 watchlist');
    } finally {
      await context.close();
    }
  });

  test('R4 camera-scoped viewer keeps camera scope but can read tenant-wide watchlist', async ({
    browser,
  }) => {
    const password = requireEnvValue(VIEWER_PASSWORD, 'E2E_PROD_VIEWER_PASSWORD');
    const ids = cameraIdsForTenant(TENANT);
    const context = await createContext(
      browser,
      uatUsername('uat-viewer-camera-watchlist'),
      password,
    );
    try {
      const live = await requestJson(context, '/web-api/live/cameras');
      expectAllowed(live, 'R4 live cameras');
      expect(live.text).toContain(ids.scoped);
      expect(live.text).not.toContain(ids.other);

      const watchlist = await requestJson(context, '/web-api/watchlist');
      expectAllowed(watchlist, 'R4 watchlist');
      expect(watchlist.text).toContain(ids.person);
    } finally {
      await context.close();
    }
  });

  test('R5 forensics read-only can read status paths but cannot execute a search', async ({
    browser,
  }) => {
    const password = requireEnvValue(VIEWER_PASSWORD, 'E2E_PROD_VIEWER_PASSWORD');
    const ids = cameraIdsForTenant(TENANT);
    const context = await createContext(browser, uatUsername('uat-forensics-readonly'), password);
    try {
      const access = await requestJson<EffectiveAccess>(context, '/web-api/iam/me');
      expectAllowed(access, 'R5 iam/me');
      expect(access.payload?.permissions ?? []).toContain('forensics.searches.read');
      expect(access.payload?.permissions ?? []).not.toContain('forensics.searches.execute');

      const missingStatus = await requestJson(
        context,
        '/web-api/forensics/searches/uat-missing-status',
      );
      expect(missingStatus.status, missingStatus.text).not.toBe(403);

      const execute = await requestJson(context, '/web-api/forensics/searches', {
        method: 'POST',
        data: {
          personIds: [ids.person],
          source: {
            type: 'approvedUrl',
            url: `${BASE_URL}/__uat_forensics_source.jpg`,
            cameraId: ids.scoped,
          },
        },
      });
      expectDenied(execute, 'R5 execute forensics search');
    } finally {
      await context.close();
    }
  });

  test('R6 no-access user authenticates but cannot read product APIs', async ({ browser }) => {
    const password = requireEnvValue(VIEWER_PASSWORD, 'E2E_PROD_VIEWER_PASSWORD');
    const context = await createContext(browser, uatUsername('uat-no-access'), password);
    try {
      const access = await requestJson<EffectiveAccess>(context, '/web-api/iam/me');
      expectAllowed(access, 'R6 iam/me');
      expect(access.payload?.permissions ?? []).toHaveLength(0);
      expect(access.payload?.scopedPermissions ?? []).toHaveLength(0);

      expectDenied(await requestJson(context, '/web-api/dashboard/snapshot'), 'R6 dashboard');
      expectDenied(await requestJson(context, '/web-api/live/cameras'), 'R6 live cameras');
      expectDenied(await requestJson(context, '/web-api/alerts'), 'R6 alerts');
    } finally {
      await context.close();
    }
  });

  test('R7 revoked session stops authorizing protected APIs', async ({ browser }) => {
    const password = requireEnvValue(VIEWER_PASSWORD, 'E2E_PROD_VIEWER_PASSWORD');
    const context = await createContext(browser, uatUsername('uat-revoked-expired'), password);
    try {
      expectAllowed(await requestJson(context, '/web-api/iam/me'), 'R7 iam/me before logout');
      const logout = await requestJson(context, '/web-api/iam/account/sessions/logout', {
        method: 'POST',
        data: { mode: 'all' },
      });
      expect(logout.status, logout.text).toBeLessThan(300);

      await expect
        .poll(
          async () => {
            const result = await requestJson(context, '/web-api/iam/me');
            return result.status;
          },
          { timeout: 30_000 },
        )
        .toBeGreaterThanOrEqual(400);
    } finally {
      await context.close();
    }
  });
});
