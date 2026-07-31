import { expect, test, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WEB_APP_ROOT = path.resolve(REPO_ROOT, 'apps/web');
const PROD_AUTH_BOOTSTRAP = path.join(
  WEB_APP_ROOT,
  'tests',
  'e2e',
  'helpers',
  'prod-auth-bootstrap.cjs',
);

async function readSession(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/auth/session', { credentials: 'include' });
    return response.json();
  });
}

async function runProdAuthBootstrap() {
  const args = [PROD_AUTH_BOOTSTRAP];

  return new Promise<string>((resolve, reject) => {
    const child = spawn('node', args, {
      cwd: WEB_APP_ROOT,
      env: {
        ...process.env,
        E2E_WEB_BASE_URL: process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com',
        E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
        E2E_DEFAULT_TENANT: process.env.E2E_DEFAULT_TENANT ?? 'demo',
        E2E_PROD_USERNAME: process.env.E2E_PROD_ADMIN_USERNAME ?? '',
        E2E_PROD_PASSWORD: process.env.E2E_PROD_ADMIN_PASSWORD ?? '',
      },
      stdio: ['inherit', 'pipe', 'pipe'],
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];

    child.stdout.on('data', (chunk) => {
      stdout.push(Buffer.from(chunk));
    });
    child.stderr.on('data', (chunk) => {
      const buffer = Buffer.from(chunk);
      stderr.push(buffer);
      process.stderr.write(buffer);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Production auth bootstrap failed with exit code ${code ?? 'unknown'}.`));
        return;
      }
      resolve(Buffer.concat(stdout).toString('utf8'));
    });
  });
}

async function signIn(page: Page) {
  const stdout = await runProdAuthBootstrap();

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
}

test.describe('production Forensics coverage', () => {
  test.setTimeout(180_000);

  test('admin can open Watchlist with people and recent matches as the permanent focus', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/en/watchlist', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Watchlist', exact: true })).toBeVisible();
    await expect(page.getByTestId('watchlist-people-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-matches-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-permanent-person-panel')).toHaveCount(0);
  });

  test('admin can open the Forensics workspace and see the backward-search workflow', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/en/forensics', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Forensics' })).toBeVisible();
    await expect(page.getByText(/^Selected watchlist people$/)).toBeVisible();
    await expect(page.getByText('Select from watchlist')).toBeVisible();
    await expect(page.getByText('+ Add People', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Polling fallback', { exact: true })).toHaveCount(0);
    await expect(page.getByText('processor callbacks', { exact: false })).toHaveCount(0);
    await expect(page.getByText(/^Source setup$/)).toBeVisible();
    await expect(page.getByText(/^Search results$/)).toBeVisible();
    await expect(page.getByText(/^Selected evidence$/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Veyviz Recording/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Approved HTTP\/HTTPS Link/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run Backward Search' })).toBeVisible();
    await expect(
      page.getByTestId('forensics-workspace').getByRole('link', { name: 'Watchlist', exact: true }),
    ).toBeVisible();
  });

  test('recording and approved-link deep links initialize Forensics without losing route state', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto(
      '/en/forensics?recordingId=REC-3004-05-21-000766&cameraId=cam-lobby-east&siteId=site-hq&zoneId=zone-lobby-east&timeFrom=2026-05-08T13:00:00.000Z&timeTo=2026-05-08T14:00:00.000Z',
      { waitUntil: 'domcontentloaded' },
    );

    await expect(page.getByTestId('forensics-source-recording')).toHaveAttribute(
      'data-state',
      'active',
    );
    await expect(page.getByTestId('forensics-recording-context')).toContainText('From:');
    await expect(page.getByTestId('forensics-recording-context')).toContainText('To:');
    await expect(page.getByLabel('Camera ID')).toHaveValue('cam-lobby-east');
    await expect(page.getByLabel('Zone ID')).toHaveValue('zone-lobby-east');
    await expect(page.getByLabel('Site ID')).toHaveValue('site-hq');

    const watchlistLink = page
      .getByTestId('forensics-workspace')
      .getByRole('link', { name: 'View in Watchlist', exact: true });
    const watchlistHref = await watchlistLink.getAttribute('href');

    expect(watchlistHref ?? '').not.toMatch(/[?&]personId=$/);

    await watchlistLink.click();
    if (watchlistHref?.includes('personId=')) {
      await expect(page).toHaveURL(/\/en\/watchlist\?personId=[^&]+/);
    } else {
      await expect(page).toHaveURL(/\/en\/watchlist$/);
    }
    await expect(page.getByTestId('watchlist-people-section')).toBeVisible();

    await page.goto(
      '/en/forensics?approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Fenterprise-44&approvedUrlLabel=Approved%20enterprise%20case%20feed&cameraId=cam-lobby-east&siteId=site-hq&zoneId=zone-lobby-east',
      { waitUntil: 'domcontentloaded' },
    );

    await expect(page.getByTestId('forensics-source-approvedUrl')).toHaveAttribute(
      'data-state',
      'active',
    );
    await expect(page.getByLabel('Approved HTTPS URL')).toHaveValue(
      'https://evidence.example.test/cases/enterprise-44',
    );
    await expect(page.getByLabel('Source label')).toHaveValue('Approved enterprise case feed');
  });
});
