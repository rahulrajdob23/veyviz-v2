import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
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
  WATCHLIST_NAV_ACCESS,
  hasAccess,
  type EffectiveAccessSummary,
  type PermissionMatcher,
} from '@/lib/access-control';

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
const BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com';

type Persona = {
  id: string;
  tenant: string;
  usernameEnv: string;
  passwordEnv: string;
  required?: boolean;
};

type UiArea = {
  id: string;
  route: string;
  api?: string;
  access?: PermissionMatcher;
  allowedText?: RegExp;
  allowEmptyReadWhenDenied?: boolean;
  allowSelfProfileWhenDenied?: boolean;
};

const PERSONAS: Persona[] = [
  {
    id: 'product-super-admin',
    tenant: process.env.E2E_SUPER_ADMIN_TENANT ?? process.env.E2E_DEFAULT_TENANT ?? 'veyviz-prod',
    usernameEnv: process.env.E2E_SUPER_ADMIN_USERNAME
      ? 'E2E_SUPER_ADMIN_USERNAME'
      : 'E2E_PROD_ADMIN_USERNAME',
    passwordEnv: process.env.E2E_SUPER_ADMIN_PASSWORD
      ? 'E2E_SUPER_ADMIN_PASSWORD'
      : 'E2E_PROD_ADMIN_PASSWORD',
    required: true,
  },
  {
    id: 'tenant-a-admin',
    tenant: process.env.E2E_DEFAULT_TENANT ?? 'veyviz-prod',
    usernameEnv: 'E2E_PROD_ADMIN_USERNAME',
    passwordEnv: 'E2E_PROD_ADMIN_PASSWORD',
    required: true,
  },
  {
    id: 'tenant-a-read-only',
    tenant: process.env.E2E_DEFAULT_TENANT ?? 'veyviz-prod',
    usernameEnv: 'E2E_PROD_VIEWER_USERNAME',
    passwordEnv: 'E2E_PROD_VIEWER_PASSWORD',
  },
  {
    id: 'tenant-a-limited',
    tenant: process.env.E2E_DEFAULT_TENANT ?? 'veyviz-prod',
    usernameEnv: 'E2E_TENANT_A_LIMITED_USERNAME',
    passwordEnv: 'E2E_TENANT_A_LIMITED_PASSWORD',
  },
  {
    id: 'tenant-b-admin',
    tenant: process.env.E2E_TENANT_B ?? 'veyviz-prod-b',
    usernameEnv: 'E2E_TENANT_B_ADMIN_USERNAME',
    passwordEnv: 'E2E_TENANT_B_ADMIN_PASSWORD',
  },
  {
    id: 'tenant-b-read-only',
    tenant: process.env.E2E_TENANT_B ?? 'veyviz-prod-b',
    usernameEnv: 'E2E_TENANT_B_VIEWER_USERNAME',
    passwordEnv: 'E2E_TENANT_B_VIEWER_PASSWORD',
  },
  {
    id: 'tenant-b-limited',
    tenant: process.env.E2E_TENANT_B ?? 'veyviz-prod-b',
    usernameEnv: 'E2E_TENANT_B_LIMITED_USERNAME',
    passwordEnv: 'E2E_TENANT_B_LIMITED_PASSWORD',
  },
];

const UI_AREAS: UiArea[] = [
  {
    id: 'dashboard',
    route: '/en/dashboard',
    api: '/web-api/dashboard/snapshot',
    access: DASHBOARD_NAV_ACCESS,
  },
  { id: 'alerts', route: '/en/alerts', api: '/web-api/alerts', access: ALERTS_NAV_ACCESS },
  {
    id: 'recordings',
    route: '/en/recordings',
    api: '/web-api/recordings',
    access: RECORDINGS_NAV_ACCESS,
  },
  {
    id: 'analytics',
    route: '/en/analytics',
    api: '/web-api/analytics/global-kpis',
    access: ANALYTICS_NAV_ACCESS,
  },
  {
    id: 'lpr',
    route: '/en/lnpr',
    api: '/web-api/analytics/lpr-visit-summary',
    allowedText: /LPR|LNPR|visit|access denied/i,
  },
  {
    id: 'operations-ledger',
    route: '/en/operations-ledger',
    api: '/web-api/operations-ledger/rule-templates',
    access: OPERATIONS_LEDGER_NAV_ACCESS,
  },
  {
    id: 'drawing-calibration',
    route: '/en/admin/tools/drawing',
    api: '/web-api/cameras/registry',
    access: ADMIN_DRAWING_TOOL_ACCESS,
    allowEmptyReadWhenDenied: true,
  },
  {
    id: 'access-iam',
    route: '/en/iam',
    api: '/web-api/iam/me',
    access: IAM_NAV_ACCESS,
    allowSelfProfileWhenDenied: true,
  },
  { id: 'topology', route: '/en/inventory', api: '/web-api/sites', access: INVENTORY_NAV_ACCESS },
  { id: 'settings', route: '/en/settings', api: '/web-api/features', access: SETTINGS_NAV_ACCESS },
  {
    id: 'watchlist',
    route: '/en/watchlist',
    api: '/web-api/watchlist',
    access: WATCHLIST_NAV_ACCESS,
  },
  {
    id: 'forensics',
    route: '/en/forensics',
    api: '/web-api/forensics/searches/acceptance-nonexistent-status',
    allowedText: /Forensics|access denied/i,
  },
  {
    id: 'reports',
    route: '/en/reports',
    api: '/web-api/reports/recipients',
    access: REPORTS_NAV_ACCESS,
  },
  {
    id: 'report-template',
    route: '/en/reports/template',
    api: '/web-api/reports/template-data',
    access: REPORT_TEMPLATE_ACCESS,
  },
  { id: 'live-video', route: '/en/live', api: '/web-api/live/cameras', access: LIVE_NAV_ACCESS },
  { id: 'legal-acceptance', route: '/en/account/security', api: '/web-api/legal/me' },
  {
    id: 'admin-screens',
    route: '/en/devices',
    api: '/web-api/cameras/registry',
    access: DEVICES_NAV_ACCESS,
    allowEmptyReadWhenDenied: true,
  },
];

function envValue(name: string) {
  return process.env[name]?.trim() ?? '';
}

function personaAvailable(persona: Persona) {
  return Boolean(envValue(persona.usernameEnv) && envValue(persona.passwordEnv));
}

function collectPageProblems(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror:${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (
      /Failed to load resource: the server responded with a status of (?:400|401|403|404)/i.test(
        text,
      )
    ) {
      return;
    }
    if (/Blocked script execution in 'about:srcdoc'.*sandboxed.*allow-scripts/i.test(text)) {
      return;
    }
    problems.push(`console:${text}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`response:${response.status()}:${response.url()}`);
  });
  return problems;
}

async function bootstrapCookies(persona: Persona) {
  const { stdout, stderr } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: BASE_URL,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: persona.tenant,
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: envValue(persona.usernameEnv),
      E2E_PROD_PASSWORD: envValue(persona.passwordEnv),
    },
  });

  if (stderr?.trim()) console.warn(stderr.trim());
  return JSON.parse(stdout) as Parameters<BrowserContext['addCookies']>[0];
}

async function request(context: BrowserContext, pathValue: string, method = 'GET') {
  const response = await context.request.fetch(new URL(pathValue, BASE_URL).toString(), {
    method,
    headers: { accept: 'application/json' },
  });
  const text = await response.text();
  return { status: response.status(), text };
}

async function ensureLegalAccepted(context: BrowserContext) {
  const current = await request(context, '/web-api/legal/me');
  expect(current.status, current.text).toBe(200);
  if (/"productAccessAllowed"\s*:\s*true/.test(current.text)) return;

  const accepted = await request(context, '/web-api/legal/accept', 'POST');
  expect(accepted.status, accepted.text).toBeLessThan(300);
}

async function createPersonaPage(browser: Browser, persona: Persona) {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
  });
  await context.addCookies(await bootstrapCookies(persona));
  await ensureLegalAccepted(context);
  const page = await context.newPage();
  return { context, page };
}

async function effectiveAccess(context: BrowserContext): Promise<EffectiveAccessSummary> {
  const response = await context.request.get(new URL('/web-api/iam/me', BASE_URL).toString(), {
    headers: { accept: 'application/json' },
  });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

function expectedAllowed(access: EffectiveAccessSummary, area: UiArea) {
  return area.access ? hasAccess(access, area.access) : true;
}

test.describe('post-12Z product UI acceptance', () => {
  test.setTimeout(1_200_000);

  for (const persona of PERSONAS) {
    test(`${persona.id} traverses accepted UI surfaces without tenant bleed or runtime errors`, async ({
      browser,
    }) => {
      test.skip(
        !personaAvailable(persona),
        `${persona.id} skipped because ${persona.usernameEnv}/${persona.passwordEnv} were not provided from operator secret source.`,
      );

      const { context, page } = await createPersonaPage(browser, persona);
      try {
        const access = await effectiveAccess(context);
        expect(
          access.roles ?? [],
          `${persona.id} should resolve a live access profile`,
        ).not.toEqual([]);

        for (const area of UI_AREAS) {
          const problems = collectPageProblems(page);
          const response = await page.goto(area.route, { waitUntil: 'domcontentloaded' });
          expect(response?.status(), `${persona.id} ${area.id} document response`).toBeLessThan(
            500,
          );
          await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);

          const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
          expect(body, `${persona.id} ${area.id} blank body`).not.toEqual('');
          expect(body, `${persona.id} ${area.id} runtime error`).not.toMatch(
            /Application error|Unhandled Runtime Error|Internal Server Error|Something went wrong/i,
          );
          expect(body, `${persona.id} ${area.id} raw i18n key`).not.toMatch(
            /\b(?:navigation|dashboard|alerts|analytics|live|lnpr|settings|reports|shell|iam)\.[A-Za-z0-9_.-]+/,
          );
          if (area.allowedText && expectedAllowed(access, area)) {
            expect(body, `${persona.id} ${area.id} expected product text`).toMatch(
              area.allowedText,
            );
          }
          if (area.id === 'analytics' && expectedAllowed(access, area)) {
            await expect(
              page.getByText('LIVE', { exact: true }),
              `${persona.id} analytics realtime connection should become live`,
            ).toBeVisible({ timeout: 20_000 });
          }

          if (area.api) {
            const api = await request(context, area.api);
            if (expectedAllowed(access, area)) {
              expect(
                [200, 204, 403, 404],
                `${persona.id} ${area.id} ${area.api}: ${api.text}`,
              ).toContain(api.status);
            } else if (area.allowEmptyReadWhenDenied && api.status === 200) {
              expect(
                api.text,
                `${persona.id} ${area.id} denied empty-scoped read should not expose rows: ${api.text}`,
              ).toMatch(/"items"\s*:\s*\[\]|"data"\s*:\s*\[\]/);
            } else if (area.allowSelfProfileWhenDenied && api.status === 200) {
              expect(
                api.text,
                `${persona.id} ${area.id} self-profile should expose only the signed-in principal`,
              ).toMatch(/"principalIds"|"roles"|"permissions"/);
            } else {
              expect([401, 403, 404], `${persona.id} ${area.id} denied API: ${api.text}`).toContain(
                api.status,
              );
            }
            expect(
              api.text,
              `${persona.id} ${area.id} API leaked credential-shaped text`,
            ).not.toMatch(/Bearer\s+[A-Za-z0-9._-]+|Cookie\s*:|BEGIN\s+PRIVATE\s+KEY/i);
          }

          expect(problems, `${persona.id} ${area.id} browser problems`).toEqual([]);
        }
      } finally {
        await context.close();
      }
    });
  }

  test('tenant A and tenant B admin read APIs remain isolated when both personas are present', async ({
    browser,
  }) => {
    const tenantA = PERSONAS.find((persona) => persona.id === 'tenant-a-admin')!;
    const tenantB = PERSONAS.find((persona) => persona.id === 'tenant-b-admin')!;
    test.skip(
      !personaAvailable(tenantA) || !personaAvailable(tenantB),
      'Tenant isolation proof requires tenant A and tenant B admin credentials from operator secret source.',
    );

    const contexts: BrowserContext[] = [];
    try {
      for (const [own, other] of [
        [tenantA, tenantB],
        [tenantB, tenantA],
      ] as const) {
        const { context } = await createPersonaPage(browser, own);
        contexts.push(context);
        for (const area of UI_AREAS.filter((candidate) => candidate.api)) {
          const api = await request(context, area.api!);
          expect(api.text, `${own.id} ${area.id} leaked other tenant id`).not.toContain(
            other.tenant,
          );
          const otherUsername = envValue(other.usernameEnv);
          if (otherUsername) {
            expect(api.text, `${own.id} ${area.id} leaked other tenant username`).not.toContain(
              otherUsername,
            );
          }
        }
      }
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });
});
