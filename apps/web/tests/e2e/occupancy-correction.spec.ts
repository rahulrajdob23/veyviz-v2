import { expect, test } from '@playwright/test';
import { seedLocalSession } from './helpers/local-auth';

test('Analytics records a scoped verified observation using site local time and owner revision', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedLocalSession(page.context(), 'admin');
  let saved: Record<string, unknown> | null = null;
  const fact = (metric: string) => ({
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: 'master',
    metric,
    unit: metric.endsWith('crossings') ? 'crossings' : 'people',
    calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
    scope: {
      kind: metric.endsWith('crossings') ? 'boundary' : 'site',
      id: metric.endsWith('crossings') ? 'site-a-boundaries' : 'site-a',
      label: 'Test Site',
    },
    status: 'unavailable',
    value: null,
    observedAt: null,
    businessDate: null,
    timezone: null,
    timePolicyVersion: null,
    quality: { state: 'unknown' },
    source: null,
    reason: 'opening_baseline_missing',
  });
  const entries = fact('entry_crossings');
  const exits = fact('exit_crossings');
  const facts = {
    responseVersion: 'operator.site-facts.v1',
    tenantId: 'master',
    siteId: 'site-a',
    siteLabel: 'Test Site',
    reportingTime: {
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      window: {
        businessDate: '2026-01-01',
        startInclusive: '2026-01-01T01:30:00.000Z',
        endExclusive: '2026-01-02T01:30:00.000Z',
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 1,
      },
    },
    areas: [],
    boundaries: [
      {
        boundarySetId: 'site-a-boundaries',
        label: 'Test Site',
        latestActivity: { entries, exits },
        businessDayTotals: { entries, exits },
        mallOccupancyEstimate: fact('mall_occupancy_estimate'),
      },
    ],
  };
  await page.route('**/web-api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { data: [], items: [] };
    if (path.endsWith('/iam/me'))
      body = {
        principalType: 'user',
        principalIds: ['admin'],
        roles: ['admin'],
        permissions: [
          'analytics.global_kpis.read',
          'topology.polygons.write',
          'topology.sites.read',
          'topology.agents.read',
          'camera.registry.read',
        ],
        scopedPermissions: [],
      };
    if (path.endsWith('/legal/me'))
      body = {
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
        currentRequiredDocuments: [],
      };
    if (path.endsWith('/sites'))
      body = { data: [{ id: 'site-a', name: 'Test Site', tenantId: 'master' }] };
    if (path.endsWith('/analytics/operator-facts')) body = facts;
    if (path.endsWith('/analytics/operator-facts/correction')) {
      if (route.request().method() === 'POST') {
        saved = route.request().postDataJSON();
        body = { ok: true };
      } else body = { configurationVersion: 'a'.repeat(64), revision: 3, latest: null };
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.goto('/en/analytics');
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Test Site', exact: true }).click();
  const form = page.getByTestId('occupancy-correction');
  await form.locator('summary').click();
  await form.getByLabel('Measured place').selectOption('site-a-boundaries');
  await form.getByLabel('Observed people count').fill('12');
  await form.getByLabel('Observation time').fill('2026-01-01T10:00');
  await form.getByLabel('Reason for correction').fill('Verified manual count');
  await form.getByLabel('Verification evidence').fill('Inspection log 12');
  await form.getByRole('button', { name: 'Record correction', exact: true }).click();
  await expect(form.getByRole('status')).toHaveText('Correction recorded.');
  expect(saved).toMatchObject({
    siteId: 'site-a',
    boundarySetId: 'site-a-boundaries',
    expectedRevision: 3,
    configurationVersion: 'a'.repeat(64),
    value: 12,
    effectiveAt: '2026-01-01T04:30:00.000Z',
    reason: 'Verified manual count',
    evidence: 'Inspection log 12',
  });
  expect(saved).not.toHaveProperty('actor');
  expect(saved).not.toHaveProperty('tenantId');
});
