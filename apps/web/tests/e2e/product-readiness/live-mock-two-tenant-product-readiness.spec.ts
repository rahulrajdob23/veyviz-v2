import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type Request,
  type Route,
} from '@playwright/test';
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

const BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'https://hub.veyviz.com';
const IGNORE_HTTPS_ERRORS = process.env.E2E_IGNORE_HTTPS_ERRORS === '1';

type TenantFixture = {
  tenantId: string;
  usernameEnv: string;
  passwordEnv: string;
  siteId: string;
  siteName: string;
  floorId: string;
  floorName: string;
  zoneId: string;
  zoneName: string;
  cameraId: string;
  cameraName: string;
  ruleId: string;
  ruleName: string;
  geometryId: string;
  calibrationVersion: number;
  plateText: string;
  visitId: string;
  ledgerExceptionId: string;
  ledgerTitle: string;
};

type CapturedApiCall = {
  endpoint: string;
  method: string;
  tenantId: string;
  url: string;
  postData?: unknown;
};

type EffectiveAccess = {
  permissions?: string[];
  roles?: string[];
  scopedPermissions?: string[];
};

const fixtures: TenantFixture[] = [
  {
    tenantId: process.env.E2E_TENANT_A ?? 'kgf-studio',
    usernameEnv: 'E2E_TENANT_A_ADMIN_USERNAME',
    passwordEnv: 'E2E_TENANT_A_ADMIN_PASSWORD',
    siteId: 'full-screen-cinemas',
    siteName: 'Full Screen Cinemas',
    floorId: 'full-screen-cinemas-ground',
    floorName: 'Full Screen Cinemas Ground',
    zoneId: 'full-screen-cinemas-ground-reception',
    zoneName: 'Full Screen Cinemas Ground Reception',
    cameraId: 'full-screen-cinemas-ground-cam-03',
    cameraName: 'Full Screen Cinemas Ground Reception Camera 03',
    ruleId: 'kgf-reception-queue-rule',
    ruleName: 'KGF Reception Queue',
    geometryId: 'kgf-reception-queue-geometry',
    calibrationVersion: 17,
    plateText: 'KL07KGF1234',
    visitId: 'kgf-live-mock-visit',
    ledgerExceptionId: 'kgf-live-mock-ledger-exception',
    ledgerTitle: 'KGF queue breach requires review',
  },
  {
    tenantId: process.env.E2E_TENANT_B ?? 'pukalakkatt-builders',
    usernameEnv: 'E2E_TENANT_B_ADMIN_USERNAME',
    passwordEnv: 'E2E_TENANT_B_ADMIN_PASSWORD',
    siteId: 'pukalakkatt-builders-edappally',
    siteName: 'Pukalakkatt Builders Edappally',
    floorId: 'pukalakkatt-builders-edappally',
    floorName: 'Pukalakkatt Builders Edappally',
    zoneId: 'pukalakkatt-builders-edappally-entrance',
    zoneName: 'Entrance',
    cameraId: 'pukalakkatt-builders-edappally-cam-01',
    cameraName: 'Pukalakkatt Edappally Entrance Camera 01',
    ruleId: 'pukalakkatt-entrance-queue-rule',
    ruleName: 'Pukalakkatt Entrance Queue',
    geometryId: 'pukalakkatt-entrance-queue-geometry',
    calibrationVersion: 23,
    plateText: 'KL07PB5678',
    visitId: 'pukalakkatt-live-mock-visit',
    ledgerExceptionId: 'pukalakkatt-live-mock-ledger-exception',
    ledgerTitle: 'Pukalakkatt entrance queue breach requires review',
  },
];

const fixtureByTenant = new Map(fixtures.map((fixture) => [fixture.tenantId, fixture]));

function requireEnvValue(name: string) {
  const value = process.env[name];
  expect(value, `Missing ${name}`).toBeTruthy();
  return value!;
}

function accessSummary(permissions: string[]) {
  return {
    principalType: 'user' as const,
    principalIds: ['product-readiness-admin@example.test'],
    roles: ['admin'],
    permissions,
    scopedPermissions: [],
  };
}

const fullAccess = accessSummary([
  'analytics.global_kpis.read',
  'analytics.infrastructure.read',
  'analytics.trends.read',
  'analytics.leaderboards.read',
  'analytics.hot_cold_zones.read',
  'analytics.directory.read',
  'analytics.conversion.read',
  'analytics.history.read',
  'analytics.lnpr.read',
  'topology.agents.read',
  'camera.streams.read',
  'operations.ledger.read',
  'operations.events.review',
  'lpr.visits.annotate',
  'lpr.policies.read',
]);

function getTenantId(request: Request) {
  const cookieHeader = request.headers().cookie ?? '';
  const match = /(?:^|;\s*)vv_tenant=([^;]+)/.exec(cookieHeader);
  return match ? decodeURIComponent(match[1]) : null;
}

function requestPostData(request: Request) {
  try {
    return request.postDataJSON() as unknown;
  } catch {
    return undefined;
  }
}

function requireTenant(route: Route, endpoint: string, capturedCalls: CapturedApiCall[]) {
  const tenantId = getTenantId(route.request());
  const fixture = tenantId ? fixtureByTenant.get(tenantId) : undefined;
  if (!tenantId || !fixture) {
    return null;
  }
  capturedCalls.push({
    endpoint,
    method: route.request().method(),
    tenantId,
    url: route.request().url(),
    postData: requestPostData(route.request()),
  });
  return fixture;
}

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function bootstrapCookies(fixture: TenantFixture) {
  const username = requireEnvValue(fixture.usernameEnv);
  const password = requireEnvValue(fixture.passwordEnv);
  const { stdout } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: BASE_URL,
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_DEFAULT_TENANT: fixture.tenantId,
      E2E_PROD_ADMIN_USERNAME: username,
      E2E_PROD_ADMIN_PASSWORD: password,
      E2E_PROD_USERNAME: '',
      E2E_PROD_PASSWORD: '',
    },
  });
  return JSON.parse(stdout) as Parameters<BrowserContext['addCookies']>[0];
}

async function createLiveContext(browser: Browser, fixture: TenantFixture) {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    ignoreHTTPSErrors: IGNORE_HTTPS_ERRORS,
  });
  await context.addCookies(await bootstrapCookies(fixture));
  const base = new URL(BASE_URL);
  await context.addCookies([
    {
      name: 'vv_tenant',
      value: fixture.tenantId,
      domain: base.hostname,
      path: '/',
      sameSite: 'Lax',
      secure: base.protocol === 'https:',
      httpOnly: false,
      expires: Math.floor(Date.now() / 1000) + 86_400,
    },
  ]);
  return context;
}

async function expectLiveSessionAccess(context: BrowserContext, fixture: TenantFixture) {
  const response = await context.request.get(new URL('/web-api/iam/me', BASE_URL).toString());
  const text = await response.text();
  expect(response.status(), `${fixture.tenantId} live iam/me: ${text}`).toBe(200);
  const payload = JSON.parse(text) as EffectiveAccess;
  expect(
    [...(payload.permissions ?? []), ...(payload.scopedPermissions ?? []), ...(payload.roles ?? [])]
      .length,
    `${fixture.tenantId} live session should have effective access`,
  ).toBeGreaterThan(0);
}

async function mockProductReadinessApis(page: Page, capturedCalls: CapturedApiCall[]) {
  await page.route('**/api/auth/session', async (route) => {
    await fulfillJson(route, {
      user: {
        email: 'product-readiness-admin@example.test',
        name: 'Product Readiness Admin',
      },
      ...fullAccess,
      expires: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
  });

  await page.route('**/web-api/legal/me', async (route) => {
    await fulfillJson(route, {
      productAccessAllowed: true,
      acceptedDocuments: [],
      missingDocuments: [],
      currentRequiredDocuments: [],
    });
  });

  await page.route('**/web-api/iam/me', async (route) => {
    await fulfillJson(route, fullAccess);
  });

  await page.route('**/web-api/sites*', async (route) => {
    const fixture = requireTenant(route, 'sites', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    await fulfillJson(route, { data: [{ id: fixture.siteId, name: fixture.siteName }] });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    const fixture = requireTenant(route, 'camera-registry', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    await fulfillJson(route, {
      data: [
        {
          id: fixture.cameraId,
          cameraId: fixture.cameraId,
          name: fixture.cameraName,
          siteId: fixture.siteId,
          zoneId: fixture.zoneId,
          zoneName: fixture.zoneName,
        },
      ],
    });
  });

  await page.route('**/web-api/agents*', async (route) => {
    const fixture = requireTenant(route, 'agents', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    await fulfillJson(route, {
      data: [{ id: fixture.floorId, name: fixture.floorName, siteId: fixture.siteId }],
    });
  });

  await page.route('**/web-api/live/cameras*', async (route) => {
    const fixture = requireTenant(route, 'live-cameras', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    await fulfillJson(route, {
      data: [
        {
          id: fixture.cameraId,
          cameraId: fixture.cameraId,
          name: fixture.cameraName,
          agentId: fixture.floorId,
          site: fixture.siteId,
          zoneId: fixture.zoneId,
          status: 'online',
        },
      ],
    });
  });

  await page.route('**/web-api/ws-ticket*', async (route) => {
    await fulfillJson(route, { ticket: 'live-mock-product-readiness-ticket' });
  });

  await page.route('**/web-api/analytics/global-kpis*', async (route) => {
    await fulfillJson(route, {
      totalVisitors: 42,
      trueOccupancy: 18,
      densityStores: 2,
      densityCommon: 3,
      avgDwellMinutes: 5,
      peakFlow: '10:00',
    });
  });

  await page.route('**/web-api/analytics/infrastructure*', async (route) => {
    const fixture = requireTenant(route, 'analytics-infrastructure', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    await fulfillJson(route, {
      floors: 1,
      stores: 1,
      storesPerFloor: 1,
      alertsByFloor: [{ name: fixture.floorName, count: 1, category: 'operational' }],
      alertsByZone: [{ name: fixture.zoneName, count: 1, category: 'operational' }],
    });
  });

  await page.route('**/web-api/analytics/trends*', async (route) => {
    await fulfillJson(route, { range: 'day', data: [{ _id: 10, avg_occupancy: 18, entries: 42 }] });
  });

  await page.route('**/web-api/analytics/leaderboards*', async (route) => {
    await fulfillJson(route, { topStores: [], crowdedZones: [], topPassages: [], topDwell: [] });
  });

  await page.route('**/web-api/analytics/hot-cold-zones*', async (route) => {
    await fulfillJson(route, { hot: null, cold: null });
  });

  await page.route('**/web-api/analytics/directory*', async (route) => {
    await fulfillJson(route, { stores: [], passages: [], perimeters: [] });
  });

  await page.route('**/web-api/analytics/lnpr-stats*', async (route) => {
    await fulfillJson(route, {
      totalDetections: 0,
      watchlistHits: 0,
      authorityFlags: 0,
      uniquePlates: 0,
      cameraCount: 0,
    });
  });

  await page.route('**/web-api/analytics/lpr-visit-summary*', async (route) => {
    await fulfillJson(route, {
      totalVisits: 0,
      uniqueVehicles: 0,
      monitoredHits: 0,
      restrictedHits: 0,
      averageDwellMinutes: 0,
    });
  });

  await page.route('**/web-api/analytics/queue-breaches*', async (route) => {
    const fixture = requireTenant(route, 'queue-breaches', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    await fulfillJson(route, {
      tenantId: fixture.tenantId,
      total: 1,
      openTotal: 1,
      from: Date.parse('2026-07-02T00:00:00.000Z'),
      to: Date.parse('2026-07-02T11:00:00.000Z'),
      byFloor: [{ id: fixture.floorId, name: fixture.floorName, count: 1 }],
      byZone: [{ id: fixture.zoneId, name: fixture.zoneName, count: 1 }],
      byCamera: [{ id: fixture.cameraId, name: fixture.cameraName, count: 1 }],
      byRule: [{ id: fixture.ruleId, name: fixture.ruleName, count: 1 }],
      items: [
        {
          id: `${fixture.tenantId}-queue-alert`,
          ts: Date.parse('2026-07-02T10:15:00.000Z'),
          status: 'open',
          severity: 'high',
          floorId: fixture.floorId,
          floorName: fixture.floorName,
          zoneId: fixture.zoneId,
          zoneName: fixture.zoneName,
          cameraId: fixture.cameraId,
          cameraName: fixture.cameraName,
          ruleId: fixture.ruleId,
          ruleName: fixture.ruleName,
          ruleIntent: 'queue_zone',
          geometryId: fixture.geometryId,
          calibrationVersion: fixture.calibrationVersion,
          criteriaHash: `sha256:${fixture.tenantId}`,
          queueDepth: 9,
          occupancy: 14,
          subjectCount: 10,
        },
      ],
    });
  });

  await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
    const fixture = requireTenant(route, 'lpr-visit-decision', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    const body = requestPostData(route.request()) as { decision?: string; approvalNote?: string };
    await fulfillJson(route, {
      tenantId: fixture.tenantId,
      visitId: fixture.visitId,
      plateText: fixture.plateText,
      operatorActions: [
        {
          id: `${fixture.tenantId}-decision`,
          action: 'visit_decision',
          decision: body.decision,
          approvalNote: body.approvalNote,
          createdAt: '2026-07-02T10:20:00.000Z',
          approvedByName: 'product-readiness-admin@example.test',
        },
      ],
    });
  });

  await page.route('**/web-api/operations-ledger/exceptions**', async (route) => {
    const fixture = requireTenant(route, 'operations-ledger-exceptions', capturedCalls);
    if (!fixture) {
      await fulfillJson(route, { error: 'tenant cookie required' }, 400);
      return;
    }
    await fulfillJson(route, [
      {
        id: fixture.ledgerExceptionId,
        tenantId: fixture.tenantId,
        siteId: fixture.siteId,
        areaId: fixture.zoneId,
        ruleId: fixture.ruleId,
        rulePackId: 'occupancy_above_limit',
        title: fixture.ledgerTitle,
        plainLanguageIssue:
          'Queue zone alert created an Operations Ledger exception from AI-rule provenance.',
        status: 'open',
        occurredAt: '2026-07-02T10:15:00.000Z',
        cameraId: fixture.cameraId,
        polygonId: fixture.geometryId,
        calibrationVersion: fixture.calibrationVersion,
      },
    ]);
  });
}

test.describe('live app shell with mocked product readiness data for both tenants', () => {
  test.setTimeout(480_000);

  test('authenticates live and keeps mock queue/LPR/ledger data tenant-scoped', async ({
    browser,
  }) => {
    for (const fixture of fixtures) {
      const otherFixtures = fixtures.filter((other) => other.tenantId !== fixture.tenantId);
      const context = await createLiveContext(browser, fixture);
      const page = await context.newPage();
      const capturedCalls: CapturedApiCall[] = [];

      try {
        await expectLiveSessionAccess(context, fixture);
        await mockProductReadinessApis(page, capturedCalls);

        await page.goto('/en/analytics', { waitUntil: 'domcontentloaded' });
        await expect(
          page.getByRole('heading', { name: 'Queue breaches in selected range' }),
        ).toBeVisible({ timeout: 90_000 });
        await expect(page.getByText(fixture.ruleName).first()).toBeVisible();

        const uiText = await page.locator('body').innerText();
        expect(uiText).toContain(fixture.cameraName);
        expect(uiText).toContain(`cal ${fixture.calibrationVersion}`);
        for (const otherFixture of otherFixtures) {
          expect(uiText).not.toContain(otherFixture.ruleName);
          expect(uiText).not.toContain(otherFixture.cameraName);
        }

        const queuePayload = await page.evaluate(async () => {
          const response = await fetch('/web-api/analytics/queue-breaches?ruleIntent=queue_zone');
          return response.json();
        });
        expect(queuePayload).toMatchObject({
          tenantId: fixture.tenantId,
          items: [
            expect.objectContaining({
              ruleId: fixture.ruleId,
              cameraId: fixture.cameraId,
            }),
          ],
        });

        const lprDecision = await page.evaluate(async (visitId) => {
          const response = await fetch(`/web-api/lpr/visit-sessions/${visitId}/decision`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              decision: 'denied_entry',
              approvalNote: 'Denied by live-auth mock tenant proof',
            }),
          });
          return response.json();
        }, fixture.visitId);
        expect(lprDecision).toMatchObject({
          tenantId: fixture.tenantId,
          visitId: fixture.visitId,
          plateText: fixture.plateText,
          operatorActions: [
            expect.objectContaining({
              decision: 'denied_entry',
              approvalNote: 'Denied by live-auth mock tenant proof',
            }),
          ],
        });

        const ledgerPayload = await page.evaluate(async () => {
          const response = await fetch('/web-api/operations-ledger/exceptions?status=open');
          return response.json();
        });
        expect(ledgerPayload).toEqual([
          expect.objectContaining({
            tenantId: fixture.tenantId,
            id: fixture.ledgerExceptionId,
            title: fixture.ledgerTitle,
          }),
        ]);

        expect(capturedCalls).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ endpoint: 'queue-breaches', tenantId: fixture.tenantId }),
            expect.objectContaining({
              endpoint: 'lpr-visit-decision',
              tenantId: fixture.tenantId,
            }),
            expect.objectContaining({
              endpoint: 'operations-ledger-exceptions',
              tenantId: fixture.tenantId,
            }),
          ]),
        );
        expect(capturedCalls.every((call) => call.tenantId === fixture.tenantId)).toBe(true);
      } finally {
        await context.close();
      }
    }
  });
});
