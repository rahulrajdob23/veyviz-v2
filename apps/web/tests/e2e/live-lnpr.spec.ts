import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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
  expect(username, 'Missing E2E_PROD_ADMIN_USERNAME env').toBeTruthy();
  expect(password, 'Missing E2E_PROD_ADMIN_PASSWORD env').toBeTruthy();
}

function collectPageProblems(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => {
    problems.push(`pageerror:${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      problems.push(`console:${message.text()}`);
    }
  });
  return problems;
}

async function readSession(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/auth/session', { credentials: 'include' });
    return response.json();
  });
}

async function requestJson(page: Page, pathValue: string, method = 'GET') {
  const targetUrl = new URL(pathValue, page.url()).toString();
  const response = await page.context().request.fetch(targetUrl, { method });
  const text = await response.text();
  let payload: { productAccessAllowed?: boolean } | null = null;
  if (text) {
    try {
      payload = JSON.parse(text) as { productAccessAllowed?: boolean };
    } catch {
      payload = null;
    }
  }
  return { status: response.status(), payload, text };
}

async function ensureLegalAccepted(page: Page) {
  const status = await requestJson(page, '/web-api/legal/me');
  expect(status.status, status.text).toBe(200);
  if (status.payload?.productAccessAllowed === true) {
    return;
  }

  const accepted = await requestJson(page, '/web-api/legal/accept', 'POST');
  expect(accepted.status, accepted.text).toBeLessThan(300);

  await expect
    .poll(
      async () => {
        const nextStatus = await requestJson(page, '/web-api/legal/me');
        return nextStatus.status === 200 && nextStatus.payload?.productAccessAllowed === true;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

async function signIn(page: Page, username: string, password: string) {
  const { stdout, stderr } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com',
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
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
    .poll(
      async () => {
        try {
          const session = await readSession(page);
          return Boolean(session.roles || session.permissions || session.scopedPermissions);
        } catch {
          return false;
        }
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
  await ensureLegalAccepted(page);
}

test.describe('production LNPR coverage', () => {
  test.setTimeout(180_000);

  test('admin can open the LNPR workspace and inspect evidence semantics', async ({ page }) => {
    assertProdCreds(ADMIN_USERNAME, ADMIN_PASSWORD);
    const problems = collectPageProblems(page);

    await signIn(page, ADMIN_USERNAME!, ADMIN_PASSWORD!);
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('LPR visit ledger')).toBeVisible();
    await expect(page.getByPlaceholder('Search plate number')).toBeVisible();

    const rows = page.getByRole('row');
    const noCameraState = page.getByText('No LPR-enabled cameras yet');
    const emptyLedgerState = page.getByText('No LPR visit sessions matched the active filters.');

    if (process.env.E2E_REQUIRE_LNPR_ROWS === '1') {
      await expect
        .poll(() => rows.count().catch(() => 0), {
          timeout: 60_000,
          message: 'Expected live LNPR rows after the ledger API settles',
        })
        .toBeGreaterThan(1);
    } else {
      await expect
        .poll(
          async () => {
            const rowCount = await rows.count().catch(() => 0);
            if (rowCount > 1) return true;
            return (
              (await noCameraState.isVisible().catch(() => false)) ||
              (await emptyLedgerState.isVisible().catch(() => false))
            );
          },
          { timeout: 30_000, message: 'Expected LNPR rows or an accepted empty state' },
        )
        .toBeTruthy();
    }

    const rowCount = await rows.count();
    if (rowCount <= 1) {
      const hasAcceptedEmptyState =
        (await noCameraState.isVisible().catch(() => false)) ||
        (await emptyLedgerState.isVisible().catch(() => false));
      expect(hasAcceptedEmptyState, 'Expected an empty LNPR state when no rows exist').toBeTruthy();
      expect(problems).toEqual([]);
      return;
    }

    await rows.nth(1).click();

    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(inspector).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Alert on Detection' })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Gate automation scaffold' })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Restrict Entry' })).toBeVisible();
    await expect(inspector.getByText('Snapshots')).toBeVisible();
    await expect(inspector.getByText('Recordings')).toBeVisible();
    const hasPlayableRecording = await inspector
      .getByRole('link', { name: 'Play recording' })
      .isVisible()
      .catch(() => false);
    const hasFallbackRecording = await inspector
      .getByText('No recording was attached to this vehicle visit.')
      .isVisible()
      .catch(() => false);
    expect(hasPlayableRecording || hasFallbackRecording).toBeTruthy();

    expect(problems).toEqual([]);
  });
});
