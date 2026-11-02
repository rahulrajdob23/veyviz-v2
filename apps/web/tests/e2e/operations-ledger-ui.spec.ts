import { expect, test, type Page, type Request } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const accessSummary = {
  principalType: 'user',
  principalIds: ['operations-admin@example.test'],
  roles: ['admin'],
  permissions: [
    'operations.ledger.read',
    'operations.events.review',
    'operations.context.write',
    'operations.rules.write',
    'operations.rules.publish',
    'operations.camera_capability.write',
    'operations.reports.run',
  ],
  scopedPermissions: [],
};

async function mockOperationsLedgerApis(
  page: Page,
  options?: {
    exceptions?: Array<Record<string, unknown>>;
    onExceptionDecision?: (body: Record<string, unknown>, request: Request) => void;
  },
) {
  const area = {
    id: 'area-corridor',
    siteId: 'site-full-screen-cinemas',
    name: 'Corridoor',
    areaType: 'studio_floor',
    cameraIds: ['cam-05'],
    drawingRefs: [
      {
        registryId: 'drawing-1',
        calibrationVersion: 2,
        polygonIds: ['poly-corridor'],
      },
    ],
    enabledRulePackIds: ['entry_outside_window'],
  };
  const cameraCapability = {
    id: 'capability-1',
    cameraId: 'cam-05',
    cameraName: 'full-screen-cinemas-ground-cam-01',
    detectionEnabled: true,
    trackingEnabled: true,
    faceDetectionEnabled: false,
    faceRecognitionEnabled: false,
    faceEligible: false,
  };

  await page.route('**/web-api/legal/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
        currentRequiredDocuments: [],
      }),
    });
  });
  await page.route('**/web-api/iam/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(accessSummary),
    });
  });
  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: area.siteId, name: 'Full Screen Cinemas' }] }),
    });
  });
  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'full-screen-cinemas-ground-cam-01',
            cameraId: 'cam-05',
            name: 'full-screen-cinemas-ground-cam-01',
            zoneId: area.id,
            zoneName: area.name,
          },
        ],
      }),
    });
  });
  const exceptions = options?.exceptions ?? [
    {
      id: 'event-1',
      tenantId: 'kgf-studio',
      siteId: area.siteId,
      areaId: area.id,
      ruleId: 'rule-1',
      rulePackId: 'entry_outside_window',
      title: 'Entry outside approved window',
      plainLanguageIssue: 'Movement was detected outside the approved context window.',
      limitation: 'The system confirms a configured rule match, not legal liability.',
      status: 'open',
      occurredAt: '2026-07-02T04:30:00.000Z',
      cameraId: 'cam-05',
      evidenceHealth: {
        status: 'warning',
        message: 'Snapshot is usable; lighting should be reviewed.',
      },
      financialBasisStatus: 'not_configured',
    },
  ];

  await page.route('**/web-api/operations-ledger/v2/exceptions/*/decision', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    options?.onExceptionDecision?.(body, route.request());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });
  await page.route('**/web-api/operations-ledger/exceptions**', async (route) => {
    if (route.request().method() !== 'GET') {
      const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
      options?.onExceptionDecision?.(body, route.request());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(exceptions),
    });
  });
  await page.route('**/web-api/operations-ledger/areas**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([area]),
    });
  });
  await page.route('**/web-api/operations-ledger/rule-templates**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'entry_outside_window',
          label: 'Entry into controlled area outside allowed window',
          observationType: 'entry',
        },
      ]),
    });
  });
  await page.route('**/web-api/operations-ledger/rule-instances**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'rule-1',
          areaId: area.id,
          rulePackId: 'entry_outside_window',
          name: 'Area access rule',
          enabled: false,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
        },
      ]),
    });
  });
  await page.route('**/web-api/operations-ledger/contexts**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });
  await page.route('**/web-api/operations-ledger/camera-capabilities**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([cameraCapability]),
    });
  });
  await page.route('**/web-api/operations-ledger/evidence-health**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'evidence-1',
          siteId: area.siteId,
          cameraId: 'cam-05',
          evidenceHealth: {
            status: 'warning',
            message: 'Snapshot is usable; lighting should be reviewed.',
          },
        },
      ]),
    });
  });
  await page.route('**/web-api/operations-ledger/area-camera-mappings**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'mapping-1',
          areaId: area.id,
          cameraId: 'cam-05',
          role: 'context',
        },
      ]),
    });
  });
}

test('operations ledger setup keeps dark UI surfaces and hides raw camera identifiers', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockOperationsLedgerApis(page);

  await page.goto('/en/operations-ledger');
  await page.getByRole('tab', { name: 'Setup' }).click();

  await expect(page.getByRole('button', { name: /Corridor/ })).toBeVisible();
  await expect(page.getByText('Corridor - Camera 01').first()).toBeVisible();
  await expect(page.getByLabel('Select camera')).toContainText('Corridor - Camera 01');

  const setupText = await page.getByRole('main').nth(1).textContent();
  expect(setupText).not.toContain('Corridoor');
  expect(setupText).not.toContain('full-screen-cinemas-ground-cam-01');
  expect(setupText).not.toContain('cam-05');

  const editorBackground = await page
    .getByText('Add operational context')
    .locator('..')
    .evaluate((element) => window.getComputedStyle(element).backgroundColor);
  expect(editorBackground).not.toBe('rgb(239, 246, 255)');
});

test('queue breach ledger exception can be resolved from Operations Ledger', async ({ page }) => {
  const savedDecisionCapture: { value: { url: string; body: Record<string, unknown> } | null } = {
    value: null,
  };

  await seedLocalSession(page.context(), 'admin');
  await mockOperationsLedgerApis(page, {
    exceptions: [
      {
        id: 'event-queue-1',
        version: 4,
        tenantId: 'kgf-studio',
        siteId: 'site-full-screen-cinemas',
        areaId: 'area-corridor',
        ruleId: 'rule-queue-1',
        rulePackId: 'occupancy_above_limit',
        title: 'Checkout Queue occupied above configured limit',
        plainLanguageIssue:
          'Queue zone alert created an Operations Ledger exception from AI-rule provenance.',
        limitation: 'AI estimates occupancy from camera view; review evidence before acting.',
        status: 'open',
        occurredAt: '2026-07-02T10:15:00.000Z',
        cameraId: 'cam-05',
        polygonId: 'geom-queue-1',
        calibrationVersion: 12,
        measurement: {
          occupancy: 14,
          count: 14,
        },
        evidenceHealth: {
          status: 'strong',
          message: 'Strong evidence - clip, snapshot, stream and calibration are usable.',
        },
        financialBasisStatus: 'not_configured',
      },
    ],
    onExceptionDecision: (body, request) => {
      savedDecisionCapture.value = { url: request.url(), body };
    },
  });

  await page.goto('/en/operations-ledger');

  await expect(page.getByText('Checkout Queue occupied above configured limit')).toBeVisible();
  await page.getByRole('button', { name: 'Review' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Checkout Queue occupied above configured limit' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Resolve' }).click();

  await expect.poll(() => savedDecisionCapture.value).not.toBeNull();
  expect(savedDecisionCapture.value?.url).toContain(
    '/web-api/operations-ledger/v2/exceptions/event-queue-1/decision',
  );
  expect(savedDecisionCapture.value?.body).toMatchObject({
    decision: 'resolved',
    expectedVersion: 4,
    commandId: expect.any(String),
    note: 'Reviewed from Operations Ledger.',
  });
});
