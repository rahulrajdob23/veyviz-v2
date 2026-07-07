import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

type SessionPayload = {
  roles?: string[];
  permissions?: string[];
  scopedPermissions?: string[];
};

const ADMIN_USERNAME = process.env.E2E_PROD_ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.E2E_PROD_ADMIN_PASSWORD;

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WEB_APP_ROOT = path.resolve(REPO_ROOT, 'apps/web');
const PROD_AUTH_BOOTSTRAP = path.join(
  WEB_APP_ROOT,
  'tests',
  'e2e',
  'helpers',
  'prod-auth-bootstrap.cjs',
);
function assertProdCreds(username: string | undefined, password: string | undefined) {
  expect(username, 'Missing E2E_PROD_ADMIN_USERNAME').toBeTruthy();
  expect(password, 'Missing E2E_PROD_ADMIN_PASSWORD').toBeTruthy();
}

function collectPageProblems(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => {
    problems.push(`pageerror:${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text();
      // Protected media endpoints can emit handled 403s while the inspector
      // surfaces the intended unauthorized state for operators.
      if (/Failed to load resource: the server responded with a status of 403/i.test(text)) {
        return;
      }
      problems.push(`console:${text}`);
    }
  });
  page.on('response', async (response) => {
    if (response.status() >= 500) {
      problems.push(`response:${response.status()}:${response.url()}`);
    }
  });
  return problems;
}

async function readSession(page: Page): Promise<SessionPayload> {
  return page.evaluate(async () => {
    const response = await fetch('/api/auth/session', { credentials: 'include' });
    return response.json();
  });
}

async function signIn(page: Page, username: string, password: string) {
  const { stdout, stderr } = await execFileAsync(
    'node',
    [PROD_AUTH_BOOTSTRAP],
    {
      cwd: WEB_APP_ROOT,
      timeout: 240_000,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        E2E_WEB_BASE_URL: process.env.E2E_WEB_BASE_URL ?? 'https://app.veyviz.com',
        E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
        E2E_DEFAULT_TENANT: process.env.E2E_DEFAULT_TENANT ?? 'demo',
        E2E_PROD_ADMIN_USERNAME: '',
        E2E_PROD_ADMIN_PASSWORD: '',
        E2E_PROD_USERNAME: username,
        E2E_PROD_PASSWORD: password,
      },
    },
  );

  if (stderr?.trim()) {
    console.warn(stderr.trim());
  }

  const cookies = JSON.parse(stdout) as Array<{
    name: string;
    value: string;
    domain?: string;
    path?: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
  }>;

  await page.context().addCookies(cookies);
  await page.goto('/en', { waitUntil: 'domcontentloaded' });
  await expect
    .poll(async () => {
      try {
        const session = await readSession(page);
        return Boolean(session.roles || session.permissions || session.scopedPermissions);
      } catch {
        return false;
      }
    }, { timeout: 30_000 })
    .toBeTruthy();
}

async function readBodyText(page: Page) {
  const text = await page.locator('body').innerText();
  return text.replace(/\s+/g, ' ').trim();
}

test.describe('production LNPR shell', () => {
  test.setTimeout(180_000);

  test('admin can open the live LNPR page without a runtime failure', async ({ page }) => {
    assertProdCreds(ADMIN_USERNAME, ADMIN_PASSWORD);
    await signIn(page, ADMIN_USERNAME!, ADMIN_PASSWORD!);

    const session = await readSession(page);
    expect(session.roles ?? []).toContain('admin');
    const problems = collectPageProblems(page);

    const response = await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    expect(response, 'Missing navigation response for /en/lnpr').not.toBeNull();
    expect(response?.status(), 'Primary LNPR response failed').toBeLessThan(400);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);

    await expect
      .poll(async () => readBodyText(page), { timeout: 60_000 })
      .toMatch(
        /LPR visit ledger|LPR access denied|No LPR-enabled cameras yet|No LPR visit sessions matched the active filters\./i,
      );

    const bodyText = await readBodyText(page);
    expect(page.url(), 'Unexpected redirect back to login').not.toMatch(
      /\/login(?:\?|$)|realms|protocol\/openid-connect/i,
    );
    expect(bodyText, 'Blank LNPR body').not.toEqual('');
    expect(bodyText, 'Runtime error surfaced on LNPR').not.toMatch(
      /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i,
    );

    expect(bodyText, 'Admin has LNPR access but saw access denied').not.toMatch(
      /LPR access denied|Access denied/i,
    );

    const noCameraState = page.getByText('No LPR-enabled cameras yet');
    const emptyLedgerState = page.getByText('No LPR visit sessions matched the active filters.');

    if (await noCameraState.isVisible().catch(() => false)) {
      await expect(noCameraState).toBeVisible();
    } else if (await emptyLedgerState.isVisible().catch(() => false)) {
      await expect(page.getByText('LPR visit ledger')).toBeVisible();
      await expect(emptyLedgerState).toBeVisible();
    } else {
      await expect(page.getByText('LPR visit ledger')).toBeVisible();
      const firstVisitRow = page.locator('tbody tr').first();
      await expect(firstVisitRow).toBeVisible();
      await firstVisitRow.click();

      const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });
      await expect(inspectorSheet).toBeVisible();
      await expect(inspectorSheet.getByText('Session state', { exact: true })).toBeVisible();
      await expect(inspectorSheet.getByText('Evidence trail', { exact: true })).toBeVisible();
    }

    expect(problems, 'Page problems detected on /en/lnpr').toEqual([]);
  });
});
