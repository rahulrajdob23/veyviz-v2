import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const WEB_APP_ROOT = path.resolve(REPO_ROOT, 'apps/web');
const PROD_AUTH_BOOTSTRAP = path.join(
  WEB_APP_ROOT,
  'tests',
  'e2e',
  'helpers',
  'prod-auth-bootstrap.cjs',
);
const NODE_EXECUTABLE = process.env.E2E_NODE_EXECUTABLE_PATH || process.execPath;

const OPERATIONS_LEDGER_READ_ROUTES = [
  '/web-api/operations-ledger/rule-templates',
  '/web-api/operations-ledger/areas',
  '/web-api/operations-ledger/exceptions',
  '/web-api/operations-ledger/evidence-health',
  '/web-api/operations-ledger/area-camera-mappings',
  '/web-api/operations-ledger/rule-instances',
  '/web-api/operations-ledger/contexts',
  '/web-api/operations-ledger/camera-capabilities',
];

type ApiResult<T = Record<string, unknown>> = {
  route: string;
  status: number;
  payload: T | null;
  text: string;
  durationMs: number;
  contentType: string;
};

type TenantCredentials = {
  label: string;
  tenant: string;
  username: string;
  password: string;
};

type BrowserCookie = {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
};

function readTenantCredentials(): TenantCredentials[] {
  const tenantA = {
    label: 'tenant-a',
    tenant: process.env.E2E_TENANT_A ?? 'qa-tenant-a',
    username: process.env.E2E_TENANT_A_USERNAME ?? process.env.E2E_PROD_USERNAME ?? '',
    password: process.env.E2E_TENANT_A_PASSWORD ?? process.env.E2E_PROD_PASSWORD ?? '',
  };
  const tenantB = {
    label: 'tenant-b',
    tenant: process.env.E2E_TENANT_B ?? 'qa-tenant-b',
    username: process.env.E2E_TENANT_B_USERNAME ?? '',
    password: process.env.E2E_TENANT_B_PASSWORD ?? '',
  };
  return [tenantA, tenantB].filter((entry) => entry.username && entry.password);
}

async function signIn(page: Page, credentials: TenantCredentials) {
  const { stdout, stderr } = await execFileAsync(NODE_EXECUTABLE, [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: process.env.E2E_WEB_BASE_URL ?? 'https://app.veyviz.com',
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: credentials.tenant,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: credentials.username,
      E2E_PROD_PASSWORD: credentials.password,
    },
  });

  if (stderr?.trim()) {
    console.warn(stderr.trim());
  }

  const cookies = JSON.parse(stdout) as BrowserCookie[];
  await page.context().addCookies(cookies);
  await page.goto('/api/auth/session', { waitUntil: 'commit', timeout: 60_000 });
  await expect
    .poll(
      async () => {
        try {
          const response = await page.evaluate(async () => {
            const session = await fetch('/api/auth/session', { credentials: 'include' });
            return session.json();
          });
          return Boolean(response.roles || response.permissions || response.scopedPermissions);
        } catch {
          return false;
        }
      },
      { timeout: 90_000 },
    )
    .toBeTruthy();
}

async function requestJson<T = Record<string, unknown>>(
  page: Page,
  routePath: string,
  method: 'GET' | 'POST' = 'GET',
): Promise<ApiResult<T>> {
  const startedAt = Date.now();
  const result = await page.evaluate(
    async ({ routePath: targetPath, method: requestMethod }) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 30_000);
      try {
        const response = await fetch(targetPath, {
          method: requestMethod,
          credentials: 'include',
          signal: controller.signal,
        });
        return {
          status: response.status,
          text: await response.text(),
          contentType: response.headers.get('content-type') ?? '',
        };
      } finally {
        window.clearTimeout(timer);
      }
    },
    { routePath, method },
  );
  const text = result.text;
  let payload: T | null = null;
  if (text) {
    try {
      payload = JSON.parse(text) as T;
    } catch {
      payload = null;
    }
  }
  return {
    route: routePath,
    status: result.status,
    payload,
    text,
    durationMs: Date.now() - startedAt,
    contentType: result.contentType,
  };
}

async function ensureLegalAccepted(page: Page) {
  const current = await requestJson<{ productAccessAllowed?: boolean }>(page, '/web-api/legal/me');
  expect(current.status, current.text).toBe(200);
  if (current.payload?.productAccessAllowed === true) {
    return;
  }

  const accepted = await requestJson(page, '/web-api/legal/accept', 'POST');
  expect(accepted.status, accepted.text).toBeLessThan(300);

  await expect
    .poll(
      async () => {
        const next = await requestJson<{ productAccessAllowed?: boolean }>(
          page,
          '/web-api/legal/me',
        );
        return next.status === 200 && next.payload?.productAccessAllowed === true;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

test.describe('authenticated operations-ledger public smoke', () => {
  test.setTimeout(240_000);

  test('tenant read-only operations-ledger routes pass after legal acceptance', async ({
    page,
  }, testInfo) => {
    const credentials = readTenantCredentials();
    test.skip(credentials.length === 0, 'tenant credentials unavailable');

    const summaries = [];
    for (const credential of credentials) {
      await signIn(page, credential);
      await ensureLegalAccepted(page);

      const results: ApiResult[] = [];
      for (const route of OPERATIONS_LEDGER_READ_ROUTES) {
        const result = await requestJson(page, route);
        results.push(result);
        expect(result.status, result.text).toBe(200);
        expect(result.contentType).toContain('application/json');
      }

      summaries.push({
        tenant: credential.label,
        routeCount: results.length,
        routesPassed: results.map((result) => result.route),
        statusCodes: [...new Set(results.map((result) => result.status))],
        legalPreconditionCount: results.filter((result) => result.status === 428).length,
        webHtml404Observed: results.some(
          (result) => result.status === 404 && result.text.includes('<!DOCTYPE html>'),
        ),
      });
    }

    await testInfo.attach('operations-ledger-public-smoke-summary.json', {
      body: JSON.stringify(summaries, null, 2),
      contentType: 'application/json',
    });
  });
});
