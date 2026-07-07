import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type Request,
  type Route,
} from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

type TenantFixture = {
  tenantId: string;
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

const fixtures: Record<string, TenantFixture> = {
  'tenant-alpha': {
    tenantId: 'tenant-alpha',
    siteId: 'alpha-site',
    siteName: 'Alpha Mall',
    floorId: 'alpha-floor',
    floorName: 'Alpha Ground',
    zoneId: 'alpha-zone',
    zoneName: 'Alpha Checkout',
    cameraId: 'alpha-cam',
    cameraName: 'Alpha Queue Camera',
    ruleId: 'alpha-queue-rule',
    ruleName: 'Alpha Checkout Queue',
    geometryId: 'alpha-queue-geometry',
    calibrationVersion: 7,
    plateText: 'ALPHA1234',
    visitId: 'alpha-visit',
    ledgerExceptionId: 'alpha-ledger-exception',
    ledgerTitle: 'Alpha queue breach requires review',
  },
  'tenant-beta': {
    tenantId: 'tenant-beta',
    siteId: 'beta-site',
    siteName: 'Beta Cinema',
    floorId: 'beta-floor',
    floorName: 'Beta Level 2',
    zoneId: 'beta-zone',
    zoneName: 'Beta Entry Queue',
    cameraId: 'beta-cam',
    cameraName: 'Beta Queue Camera',
    ruleId: 'beta-queue-rule',
    ruleName: 'Beta Entry Queue',
    geometryId: 'beta-queue-geometry',
    calibrationVersion: 11,
    plateText: 'BETA5678',
    visitId: 'beta-visit',
    ledgerExceptionId: 'beta-ledger-exception',
    ledgerTitle: 'Beta queue breach requires review',
  },
};

const tenantIds = Object.keys(fixtures);

type CapturedApiCall = {
  endpoint: string;
  method: string;
  tenantId: string;
  url: string;
  postData?: Record<string, unknown>;
};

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

function requireTenant(route: Route, endpoint: string, capturedCalls: CapturedApiCall[]) {
  const tenantId = getTenantId(route.request());
  if (!tenantId || !fixtures[tenantId]) {
    return null;
  }
  capturedCalls.push({
    endpoint,
    method: route.request().method(),
    tenantId,
    url: route.request().url(),
    postData: route.request().postDataJSON() as Record<string, unknown> | undefined,
  });
  return fixtures[tenantId];
}

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function seedTenantSession(context: BrowserContext, tenantId: string) {
  const { target } = await seedLocalSession(context, 'admin');
  await context.addCookies([
    {
      name: 'vv_tenant',
      value: tenantId,
      domain: target.hostname,
      path: '/',
      httpOnly: false,
      sameSite: 'Lax',
      secure: target.protocol === 'https:',
    },
  ]);
}

async function mockProductReadinessApis(page: Page, capturedCalls: CapturedApiCall[]) {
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
    await fulfillJson(route, { ticket: 'product-readiness-ticket' });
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
    const body = route.request().postDataJSON() as Record<string, unknown>;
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

test('mock product-readiness API and Analytics UI stay isolated across tenants', async ({
  browser,
}) => {
  for (const tenantId of tenantIds) {
    const fixture = fixtures[tenantId];
    const otherFixtures = tenantIds.filter((id) => id !== tenantId).map((id) => fixtures[id]);
    const context = await browser.newContext();
    const page = await context.newPage();
    const capturedCalls: CapturedApiCall[] = [];

    try {
      await seedTenantSession(context, tenantId);
      await mockProductReadinessApis(page, capturedCalls);

      await page.goto('/en/analytics', { waitUntil: 'domcontentloaded' });
      await expect(
        page.getByRole('heading', { name: 'Queue breaches in selected range' }),
      ).toBeVisible();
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
        tenantId,
        items: [expect.objectContaining({ ruleId: fixture.ruleId, cameraId: fixture.cameraId })],
      });

      const lprDecision = await page.evaluate(async (visitId) => {
        const response = await fetch(`/web-api/lpr/visit-sessions/${visitId}/decision`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            decision: 'denied_entry',
            approvalNote: 'Denied by tenant-scoped mock test',
          }),
        });
        return response.json();
      }, fixture.visitId);
      expect(lprDecision).toMatchObject({
        tenantId,
        visitId: fixture.visitId,
        plateText: fixture.plateText,
        operatorActions: [
          expect.objectContaining({
            decision: 'denied_entry',
            approvalNote: 'Denied by tenant-scoped mock test',
          }),
        ],
      });

      const ledgerPayload = await page.evaluate(async () => {
        const response = await fetch('/web-api/operations-ledger/exceptions?status=open');
        return response.json();
      });
      expect(ledgerPayload).toEqual([
        expect.objectContaining({
          tenantId,
          id: fixture.ledgerExceptionId,
          title: fixture.ledgerTitle,
        }),
      ]);

      expect(capturedCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ endpoint: 'queue-breaches', tenantId }),
          expect.objectContaining({ endpoint: 'lpr-visit-decision', tenantId }),
          expect.objectContaining({ endpoint: 'operations-ledger-exceptions', tenantId }),
        ]),
      );
      expect(capturedCalls.every((call) => call.tenantId === tenantId)).toBe(true);
    } finally {
      await context.close();
    }
  }
});
