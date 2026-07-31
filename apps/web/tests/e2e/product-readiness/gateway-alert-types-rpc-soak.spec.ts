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

type ApiResult<T = Record<string, unknown>> = {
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
      E2E_WEB_BASE_URL: process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com',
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
    status: result.status,
    payload,
    text,
    durationMs: Date.now() - startedAt,
    contentType: result.contentType,
  };
}

async function ensureLegalAccepted(page: Page) {
  const current = await requestJson<{
    productAccessAllowed?: boolean;
    missingDocuments?: unknown[];
  }>(page, '/web-api/legal/me');
  expect(current.status, current.text).toBe(200);
  if (current.payload?.productAccessAllowed === true) {
    return;
  }

  const accepted = await requestJson(page, '/web-api/legal/accept', 'POST');
  expect(accepted.status, accepted.text).toBeLessThan(300);

  await expect
    .poll(
      async () => {
        const next = await requestJson<{
          productAccessAllowed?: boolean;
          missingDocuments?: unknown[];
        }>(page, '/web-api/legal/me');
        return next.status === 200 && next.payload?.productAccessAllowed === true;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

function percentile(values: number[], percentileRank: number) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.ceil((percentileRank / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(index, sorted.length - 1))];
}

test.describe('authenticated gateway alert-types RPC soak', () => {
  test.setTimeout(240_000);

  test('tenant sessions pass legal acceptance and read alert types through API Gateway', async ({
    page,
  }, testInfo) => {
    const credentials = readTenantCredentials();
    test.skip(credentials.length === 0, 'tenant credentials unavailable');

    const rounds = Number(process.env.GATEWAY_ALERT_TYPES_SOAK_ROUNDS ?? '60');
    const summaries = [];

    for (const credential of credentials) {
      await signIn(page, credential);
      await ensureLegalAccepted(page);

      const results: ApiResult[] = [];
      for (let round = 0; round < rounds; round += 1) {
        const result = await requestJson(page, '/web-api/alert-types');
        results.push(result);
        expect(result.status, result.text).toBe(200);
        expect(result.contentType).toContain('application/json');
      }

      const durations = results.map((result) => result.durationMs);
      const summary = {
        tenant: credential.label,
        rounds,
        requestCount: results.length,
        statusCodes: [...new Set(results.map((result) => result.status))],
        p95LatencyMs: percentile(durations, 95),
        legalPreconditionCount: results.filter((result) => result.status === 428).length,
        http5xxCount: results.filter((result) => result.status >= 500).length,
      };
      summaries.push(summary);
    }

    await testInfo.attach('gateway-alert-types-rpc-soak-summary.json', {
      body: JSON.stringify(summaries, null, 2),
      contentType: 'application/json',
    });
  });
});
