import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const drawingAccess = {
  principalType: 'user' as const,
  principalIds: ['drawing-admin@example.test'],
  roles: ['admin'],
  permissions: ['topology.features.write', 'topology.polygons.write'],
  scopedPermissions: [],
};

async function mockDrawingToolApis(
  page: Page,
  options?: {
    onCalibrationWrite?(method: string, payload?: Record<string, unknown>): void;
    calibrationState?: Record<string, unknown>;
    calibrationReadiness?: Record<string, unknown>;
    operationsAreas?: Array<Record<string, unknown>>;
    operationsRules?: Array<Record<string, unknown>>;
  },
) {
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
      body: JSON.stringify(drawingAccess),
    });
  });

  await page.route('**/web-api/features', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [] }),
    });
  });

  await page.route('**/web-api/live/cameras*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'camera-registry-1',
            agentId: 'floor-1',
            cameraId: 'entry-camera-1',
            zoneId: 'zone-1',
            name: 'Main Entry Camera',
            site: 'site-1',
            status: 'online',
            fps: 25,
            alertCount: 0,
            streams: { sd: '', hd: '' },
            rtspUrl: '',
            lnprEnabled: true,
            gateControlEnabled: true,
            lprFlowRole: 'bidirectional',
            enabledAiRuleIntents: ['queue_zone', 'dwell_zone', 'restricted_zone', 'lpr_gate'],
          },
        ],
      }),
    });
  });

  await page.route('**/web-api/polygons*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', async (route) => {
    const method = route.request().method();
    if (method !== 'GET') {
      options?.onCalibrationWrite?.(
        method,
        method === 'GET' ? undefined : (route.request().postDataJSON() as Record<string, unknown>),
      );
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options?.calibrationState ?? { data: { draft: null, published: null } }),
    });
  });

  await page.route(
    '**/web-api/topology/cameras/camera-registry-1/calibration-readiness',
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          options?.calibrationReadiness ?? {
            data: { latest: null, latestForPublished: null, items: [] },
          },
        ),
      });
    },
  );

  await page.route('**/web-api/operations-ledger/areas**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options?.operationsAreas ?? []),
    });
  });

  await page.route('**/web-api/operations-ledger/rules**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options?.operationsRules ?? []),
    });
  });
}

function calibrationModel(overrides: Record<string, unknown>) {
  return {
    id: 'camera-registry-1:calibration:draft',
    tenantId: 'tenant-a',
    registryId: 'camera-registry-1',
    cameraId: 'entry-camera-1',
    agentId: 'floor-1',
    siteId: 'site-1',
    zoneId: 'zone-1',
    schemaVersion: '1',
    status: 'draft',
    frame: {
      streamVariant: 'sd',
      width: 1280,
      height: 720,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-07-06T07:50:00.000Z',
    },
    entranceLines: [],
    perimeterPolygons: [
      {
        id: 'cal_poly_queue_1',
        name: 'Queue zone',
        enabled: true,
        areaType: 'queue',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.5, y: 0.1 },
          { x: 0.5, y: 0.5 },
        ],
        rule: {
          ruleId: 'rule_queue_1',
          intent: 'queue_zone',
          objectClass: 'person',
          countBehavior: 'count_net',
          severity: 'medium',
          queueDepthThreshold: 10,
          criteriaRevisionId: 'criteria-queue-1',
          criteriaHash: 'hash-queue-1',
        },
      },
    ],
    ignoreRegions: [],
    validationErrors: [],
    audit: {
      createdAt: '2026-07-06T07:50:00.000Z',
      updatedAt: '2026-07-06T07:50:00.000Z',
      publishedAt: undefined,
    },
    ...overrides,
  };
}

type CalibrationModel = ReturnType<typeof calibrationModel>;
type MutableCalibration = Omit<CalibrationModel, 'frame' | 'perimeterPolygons'> & {
  frame: CalibrationModel['frame'] & { sourceFrameId?: string };
  perimeterPolygons: Array<
    Omit<CalibrationModel['perimeterPolygons'][number], 'rule'> & {
      rule: CalibrationModel['perimeterPolygons'][number]['rule'] & {
        alertTypeKey?: string | null;
      };
    }
  >;
};

async function expectWeekdaySelectorContained(page: Page, testId: string) {
  const layout = await page.getByTestId(testId).evaluate((element) => {
    const container = element.getBoundingClientRect();
    const outside = Array.from(element.querySelectorAll('button'))
      .map((button) => {
        const rect = button.getBoundingClientRect();
        return {
          label: button.getAttribute('aria-label') ?? button.textContent ?? '',
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        };
      })
      .filter(
        (rect) =>
          rect.left < container.left - 1 ||
          rect.right > container.right + 1 ||
          rect.top < container.top - 1 ||
          rect.bottom > container.bottom + 1,
      );
    return outside;
  });

  expect(layout, `${testId} weekday buttons should stay inside their panel`).toEqual([]);
}

test('drawing tool exposes AI rule intents and ASVS-scoped camera calibration controls', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page);

  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'AI Rules / Camera Calibration' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Drawing' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Features' })).toHaveCount(0);
  await expect(page.getByTestId('drawing-tool-tabs')).toBeVisible();
  await expect(page.getByTestId('drawing-tool-tab-drawing')).toHaveAttribute(
    'data-state',
    'active',
  );
  await expect(page.getByTestId('drawing-tool-tab-drawing')).toHaveClass(
    /data-\[state=active\]:border-blue-500/,
  );

  await expect(page.getByRole('heading', { name: 'AI Intent Toolbox' })).toBeVisible();
  await page.getByText('Select Camera').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();

  await expect(page.getByRole('button', { name: /Entry Line/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Exit Line/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Passage Line/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Count Zone/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Ignore Region/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Queue Zone/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Dwell Zone/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Restricted Zone/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /LPR Gate/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Baggage Watch Zone/ })).toBeDisabled();
  await expect(page.getByText('Camera-assigned AI intents')).toBeVisible();
  await expect(page.getByText('Criteria are saved as an AI rule sidecar.')).toBeVisible();

  await expect(page.getByRole('heading', { name: 'AI Rule Criteria' })).toBeVisible();
  await expect(page.getByText('Rule ID')).toBeVisible();
  await expect(page.getByText('Intent Name')).toBeVisible();
  await expect(page.getByLabel('AI intent')).toBeVisible();
  await expect(page.getByLabel('Object class')).toBeVisible();
  await expect(page.getByText('Direction', { exact: true })).toBeVisible();
  await expect(page.getByText('Counting mode')).toBeVisible();
  await expect(page.getByText('Counting / alert schedule')).toBeVisible();
  await expect(page.getByLabel('Counting schedule mode')).toContainText(
    'Always (count all crossings)',
  );
  await expect(page.getByLabel('Counting schedule start time')).toBeDisabled();
  await expect(page.getByLabel('Counting schedule end time')).toBeDisabled();
  await page.getByLabel('Counting schedule mode').click();
  await page.getByRole('option', { name: 'Timed window' }).click();
  await expect(page.getByLabel('Counting schedule start time')).toBeEnabled();
  await expect(page.getByLabel('Counting schedule end time')).toBeEnabled();
  await expect(page.getByTestId('line-schedule-days')).toBeVisible();
  await expect(
    page.getByTestId('line-schedule-days').getByRole('button', { name: 'Monday' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('line-schedule-days').getByRole('button', { name: 'Sunday' }).click();
  await expect(
    page.getByTestId('line-schedule-days').getByRole('button', { name: 'Sunday' }),
  ).toHaveAttribute('aria-pressed', 'false');
  await page.getByLabel('Counting schedule start time').fill('10:00');
  await page.getByLabel('Counting schedule end time').fill('22:00');
  await expect(page.getByText('Restricted policy window')).toHaveCount(0);
  await expect(page.getByText('Service readiness', { exact: true })).toBeVisible();
  await expect(page.getByText('Reported by scoped service-client readiness.')).toBeVisible();
  await expect(page.getByText('Calibration Version')).toBeVisible();
  await expect(page.getByText('Validation State')).toBeVisible();
  await expect(page.getByText('Dwell (sec)')).toHaveCount(0);
  await expect(page.getByText('Queue depth threshold (people)')).toHaveCount(0);
  await expect(page.getByText('Crowd threshold (people)')).toHaveCount(0);
  await expect(page.getByText('Webhook / Callback')).toHaveCount(0);

  await expect(page.getByRole('heading', { name: 'Integration Flow' })).toBeVisible();
  await expect(page.getByTestId('integration-step-publish')).toContainText(
    'Hub publishes calibration',
  );
  await expect(page.getByTestId('integration-step-publish')).toHaveAttribute(
    'title',
    /Status indicator/,
  );
  await expect(page.getByTestId('integration-step-read')).toContainText('AI reads topology sync');
  await expect(page.getByTestId('integration-step-validate')).toContainText('AI validates rules');
  await expect(page.getByTestId('integration-step-callback')).toContainText(
    'AI reports readiness status',
  );
  await expect(page.getByTestId('integration-step-emit')).toContainText(
    'AI emits events back to Hub',
  );
  await expect(page.getByTestId('integration-step-publish')).toContainText('Pending');
  await expect(page.getByTestId('integration-step-callback')).toContainText('Waiting');
  await page.getByTestId('integration-step-callback').click();
  await expect(page.getByTestId('integration-step-detail')).toContainText(
    'AI reports readiness status',
  );

  await expect(page.getByRole('heading', { name: 'Downstream Impact' })).toBeVisible();
  await expect(page.getByTestId('downstream-impact-dashboard')).toContainText(
    'Dashboard Occupancy',
  );
  await expect(page.getByTestId('downstream-impact-analytics')).toContainText('Analytics');
  await expect(page.getByTestId('downstream-impact-analytics')).toHaveAttribute(
    'title',
    /Status indicator/,
  );
  await expect(page.getByTestId('downstream-impact-lnpr')).toContainText('LNPR Visits');
  await expect(page.getByTestId('downstream-impact-alerts')).toContainText('Alerts');
  await expect(page.getByTestId('downstream-impact-reports')).toContainText('Reports');
  await expect(page.getByTestId('downstream-impact-audit')).toContainText('Audit Log');
  await page.getByTestId('downstream-impact-analytics').click();
  await expect(page.getByTestId('downstream-impact-detail')).toContainText('Analytics');
  await expect(page.getByTestId('downstream-impact-detail')).toContainText(
    'No published calibration yet.',
  );

  await expect(page.getByRole('heading', { name: 'Draft validation' })).toBeVisible();
  await expect(page.getByText('polygon_1')).toHaveCount(0);
  await expect(page.getByText('line_1')).toHaveCount(0);
  await expect(page.getByText('No blocking validation issues.')).toBeVisible();
  await expect(page.getByText('No service readiness received')).toHaveCount(0);
  await expect(page.getByText('No thresholds set')).toHaveCount(0);
  await expect(page.getByText('No webhook configured')).toHaveCount(0);

  await expect(page.getByText('Count in')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish Calibration' })).toBeDisabled();
  await expect(page.getByText('Access Denied')).toHaveCount(0);

  await page.getByLabel('AI intent').click();
  await expect(page.getByRole('option', { name: 'Entry Line' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Exit Line' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Passage Line' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Count Zone' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Ignore Region' })).toBeVisible();

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Count Zone/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('Count Zone');
  await expect(page.getByLabel('Rule name')).toHaveValue('zone_count_1');

  await page.getByRole('button', { name: /Queue Zone/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('Queue Zone');
  await expect(page.getByTestId('line-rule-schedule')).toHaveCount(0);
  await expect(page.getByText('Experimental')).toHaveCount(2);
  await expect(page.getByText('Rule readiness', { exact: true })).toBeVisible();
  await expect(page.getByText('Rule readiness by criteria')).toBeVisible();
  await expect(page.getByTestId('advanced-rule-criteria')).toHaveAttribute(
    'title',
    /measurements and alerts/,
  );
  await page.getByLabel('Queue rule triggers').selectOption('both');
  await expect(page.getByText('Queue depth threshold (people)')).toBeVisible();
  await expect(page.getByText('Crowd threshold (people)')).toBeVisible();
  await expect(page.getByText('Send measurements to occupancy')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Criteria' })).toBeDisabled();

  await page.getByRole('button', { name: /Dwell Zone/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('Dwell Zone');
  await expect(page.getByText('Dwell threshold (seconds)')).toBeVisible();
  await expect(page.getByText('Min track confidence (0-1)')).toBeVisible();

  await page.getByRole('button', { name: /Restricted Zone/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('Restricted Zone');
  await expect(page.getByText('Presence threshold (objects)')).toBeVisible();
  await expect(page.getByText('Dwell threshold (seconds)')).toBeVisible();
  await expect(page.getByText('Restricted policy window')).toBeVisible();
  await expect(page.getByLabel('Schedule start time')).toBeDisabled();
  await expect(page.getByLabel('Schedule end time')).toBeDisabled();
  await expect(page.getByTestId('criteria-schedule-days')).toBeVisible();
  await page.getByLabel('Policy schedule mode').click();
  await page.getByRole('option', { name: 'Timed' }).click();
  await expect(
    page.getByTestId('criteria-schedule-days').getByRole('button', { name: 'Monday' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('criteria-schedule-days').getByRole('button', { name: 'Friday' }).click();
  await expect(
    page.getByTestId('criteria-schedule-days').getByRole('button', { name: 'Friday' }),
  ).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('button', { name: /LPR Gate/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('LPR Gate');
  await expect(page.getByText('Gate flow role')).toBeVisible();
  await expect(page.getByText('Gate automation request allowed')).toBeVisible();
  await expect(
    page.getByRole('switch', { name: 'Gate automation request allowed' }),
  ).toHaveAttribute('title', /separate approved integration/);
});

test('drawing tool shows published calibration when a stale draft also exists', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page, {
    calibrationState: {
      data: {
        draft: calibrationModel({
          id: 'camera-registry-1:calibration:draft',
          status: 'draft',
          audit: {
            createdAt: '2026-07-06T07:50:00.000Z',
            updatedAt: '2026-07-06T07:55:00.000Z',
          },
        }),
        published: calibrationModel({
          id: 'camera-registry-1:calibration:v6',
          status: 'published',
          calibrationVersion: 6,
          audit: {
            createdAt: '2026-07-06T07:56:51.770Z',
            updatedAt: '2026-07-06T07:56:51.770Z',
            publishedAt: '2026-07-06T07:56:51.770Z',
          },
        }),
      },
    },
    calibrationReadiness: {
      data: {
        latest: {
          status: 'ready',
          calibrationVersion: 6,
          topologyCursor: '81',
          workerId: 'cam-mjpeg-2',
        },
        latestForPublished: {
          status: 'ready',
          calibrationVersion: 6,
          topologyCursor: '81',
          workerId: 'cam-mjpeg-2',
        },
        items: [],
      },
    },
    operationsAreas: [
      {
        id: 'area-ground',
        siteId: 'site-1',
        name: 'Ground operations',
        areaType: 'operations',
        cameraIds: ['camera-registry-1', 'entry-camera-1'],
        drawingRefs: [
          {
            registryId: 'camera-registry-1',
            calibrationVersion: 6,
            polygonIds: ['cal_poly_queue_1'],
          },
        ],
      },
    ],
    operationsRules: [
      {
        id: 'rule-queue',
        areaId: 'area-ground',
        rulePackId: 'queue_control',
        name: 'Queue threshold audit',
        enabled: true,
        deployabilityStatus: 'ready',
      },
    ],
  });

  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });
  await page.getByText('Select Camera').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();

  await expect(page.getByText('Published calibrationv6')).toBeVisible();
  await expect(page.getByText('Calibration Version').locator('..').first()).toContainText(
    'v6 (Published)',
  );
  await expect(page.getByText('Last topology sync cursor').locator('..').first()).toContainText(
    '81',
  );
  await expect(page.getByTestId('drawing-chain-status')).toBeVisible();
  await expect(page.getByTestId('drawing-chain-status-ledger-area')).toContainText(
    'Ground operations',
  );
  await expect(page.getByTestId('drawing-chain-status-ledger-drawing-refs')).toContainText('v6');
  await expect(page.getByTestId('drawing-chain-status-ledger-rule')).toContainText(
    'Queue threshold audit',
  );
  await expect(page.getByText('Draft only')).toHaveCount(0);
  await expect(page.getByText('No published calibration yet.')).toHaveCount(0);
});

test('intent shortcut badges activate tools and line mode finishes after two points', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page);

  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });
  await page.getByText('Select Camera').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();

  await page.keyboard.press('Q');
  await expect(page.getByLabel('AI intent')).toContainText('Queue Zone');
  await expect(page.getByLabel('Rule name')).toHaveValue('zone_queue_1');
  await expect(page.getByText('Queue depth threshold (people)')).toBeVisible();

  await page.keyboard.press('L');
  await expect(page.getByLabel('AI intent')).toContainText('LPR Gate');
  await expect(page.getByLabel('Object class')).toContainText('Vehicle');

  await page.keyboard.press('E');
  await expect(page.getByLabel('AI intent')).toContainText('Entry Line');
  await expect(page.getByLabel('Rule name')).toHaveValue('line_main_entry');
  await expect(page.getByText('Counting / alert schedule')).toBeVisible();

  const canvas = page.getByTestId('drawing-interaction-canvas');
  await expect(canvas).toBeVisible();
  await canvas.click({ position: { x: 120, y: 120 } });
  await canvas.click({ position: { x: 320, y: 120 } });

  await expect(page.getByRole('button', { name: 'Publish Calibration' })).toBeEnabled();
});

test('geometry toolbar switches intent presets instead of leaving stale zone state', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page);

  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });
  await page.getByText('Select Camera').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();

  await page.getByRole('button', { name: /Dwell Zone/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('Dwell Zone');
  await expect(page.getByLabel('Rule name')).toHaveValue('zone_dwell_1');

  await page.getByRole('button', { name: /^Line$/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('Entry Line');
  await expect(page.getByLabel('Rule name')).toHaveValue('line_main_entry');
  await expect(page.getByText('Count in')).toBeVisible();

  await page.getByRole('button', { name: /^Polygon$/ }).click();
  await expect(page.getByLabel('AI intent')).toContainText('Count Zone');
  await expect(page.getByLabel('Rule name')).toHaveValue('zone_count_1');
  await expect(page.getByText('Latest count')).toBeVisible();
});

test('drawing page uses readable light-mode surfaces', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page);
  await page.addInitScript(() => {
    window.localStorage.setItem('theme', 'light');
  });

  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });

  const luma = await page.getByTestId('drawing-tool-tabs').evaluate((element) => {
    const color = window.getComputedStyle(element).backgroundColor;
    const channels = color
      .match(/\d+(\.\d+)?/g)
      ?.map(Number)
      .slice(0, 3) ?? [0, 0, 0];
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  });
  expect(luma).toBeGreaterThan(120);
});

test('drawing tool remains usable as a responsive PWA surface while scrolling', async ({
  page,
}, testInfo) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page);

  for (const viewport of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'tablet', width: 820, height: 1180 },
    { name: 'phone', width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('drawing-tool-tabs')).toBeVisible();
    await expect(page.getByTestId('drawing-tool-tab-drawing')).toHaveAttribute(
      'data-state',
      'active',
    );

    await page.getByText('Select Camera').click();
    await page.getByRole('option', { name: 'Main Entry Camera' }).click();
    await expect(page.getByTestId('line-schedule-days')).toBeVisible();
    await expectWeekdaySelectorContained(page, 'line-schedule-days');
    await page.getByRole('button', { name: /Restricted Zone/ }).click();
    await expect(page.getByLabel('Schedule start time')).toBeVisible();
    await expect(page.getByLabel('Schedule end time')).toBeVisible();
    await expect(page.getByTestId('criteria-schedule-days')).toBeVisible();
    await expectWeekdaySelectorContained(page, 'criteria-schedule-days');

    await page.getByRole('heading', { name: 'Downstream Impact' }).scrollIntoViewIfNeeded();
    await expect(page.getByTestId('integration-step-callback')).toBeVisible();
    await expect(page.getByTestId('downstream-impact-analytics')).toBeVisible();
    await page.getByTestId('downstream-impact-analytics').click();
    await expect(page.getByTestId('downstream-impact-detail')).toContainText('Analytics');

    await page.mouse.wheel(0, 1200);
    await expect(page.getByRole('button', { name: /Capture Frame/ })).toBeVisible();

    const overflow = await page.evaluate(() => ({
      body: document.body.scrollWidth - document.body.clientWidth,
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(overflow.body, `${viewport.name} body horizontal overflow`).toBeLessThanOrEqual(2);
    expect(overflow.document, `${viewport.name} document horizontal overflow`).toBeLessThanOrEqual(
      2,
    );

    const screenshotDir = process.env.DRAWING_UI_SCREENSHOT_DIR;
    if (screenshotDir) {
      const screenshotPath = `${screenshotDir}/drawing-ui-operational-${viewport.name}.png`;
      await page.screenshot({ path: screenshotPath, fullPage: true });
      await testInfo.attach(`drawing-ui-operational-${viewport.name}`, {
        path: screenshotPath,
        contentType: 'image/png',
      });
    }
  }
});

test('drawing tool localizes AI rule intent controls in Arabic', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page);

  await page.goto('/ar/admin/tools/drawing', { waitUntil: 'domcontentloaded' });

  await expect(
    page.getByRole('heading', { name: 'قواعد الذكاء الاصطناعي / معايرة الكاميرا' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'أدوات أغراض الذكاء الاصطناعي' })).toBeVisible();

  await page.getByText('اختر الكاميرا').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();
  await page.getByRole('button', { name: /منطقة طابور/ }).click();
  await expect(page.getByText('تجريبي')).toHaveCount(2);
  await expect(page.getByText('جاهزية القاعدة')).toBeVisible();

  await expect(page.getByRole('button', { name: /منطقة طابور/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /منطقة بقاء/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /منطقة محظورة/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /بوابة LPR/ })).toBeEnabled();
  await expect(page.getByText('معايير قاعدة الذكاء الاصطناعي')).toBeVisible();
  await expect(page.getByText('جاهزية الخدمة', { exact: true })).toBeVisible();
  await expect(page.getByText('تدفق التكامل')).toBeVisible();
  await expect(page.getByText('أثر الأنظمة التابعة')).toBeVisible();

  await expect(page.getByText('Queue Zone')).toHaveCount(0);
  await expect(page.getByText('Service Callback')).toHaveCount(0);
  await expect(page.getByText('Callback الخدمة')).toHaveCount(0);
  await expect(page.getByText('Downstream Impact')).toHaveCount(0);
});

test('Arabic Drawing keeps Alert Type keyboard-operable and saves it with the named rule', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  const published = calibrationModel({
    status: 'published',
    calibrationVersion: 8,
  }) as MutableCalibration;
  published.perimeterPolygons[0].rule.alertTypeKey = 'queue_alert';
  await mockDrawingToolApis(page, {
    calibrationState: {
      data: {
        draft: null,
        published,
      },
    },
  });
  await page.route('**/web-api/iam/me', (route) =>
    route.fulfill({
      json: {
        ...drawingAccess,
        permissions: [...drawingAccess.permissions, 'topology.ai_rule_criteria.write'],
      },
    }),
  );
  await page.route('**/web-api/alert-types', (route) =>
    route.fulfill({
      json: [
        { key: 'queue_alert', label: 'تنبيه الطابور', category: 'operational', enabled: true },
      ],
    }),
  );

  let saved: Record<string, unknown> | undefined;
  await page.route('**/web-api/topology/cameras/camera-registry-1/ai-rule-criteria**', (route) => {
    if (route.request().method() === 'POST') {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { data: { criteria: saved } } });
    }
    return route.fulfill({ json: { data: [] } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ar/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');

  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByText('اسم الغرض', { exact: true })).toBeVisible();
  const ruleName = page.getByLabel('اسم القاعدة', { exact: true });
  await expect(ruleName).toHaveValue('Queue zone');
  const alertType = page.getByLabel('نوع التنبيه', { exact: true });
  await expect(alertType).toBeVisible();
  await expect(alertType).toHaveValue('queue_alert');

  await ruleName.focus();
  await ruleName.press('ControlOrMeta+A');
  await ruleName.pressSequentially('تنبيه مدخل الطابور');
  await alertType.focus();
  await page.keyboard.press('ArrowUp');
  await expect(alertType).toHaveValue('');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(alertType).toHaveValue('queue_alert');

  const saveCriteria = page.getByRole('button', { name: 'حفظ المعايير', exact: true });
  await expect(saveCriteria).toBeEnabled();
  await saveCriteria.focus();
  await expect(saveCriteria).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => saved?.alertTypeKey).toBe('queue_alert');
  expect(saved?.ruleName).toBe('تنبيه مدخل الطابور');
});

test('drawing calibration draft save requires a real captured frame before persisting', async ({
  page,
}) => {
  let calibrationWriteAttempts = 0;
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page, {
    onCalibrationWrite: () => {
      calibrationWriteAttempts += 1;
    },
  });

  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });
  await page.getByText('Select Camera').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();
  await page.getByRole('button', { name: /Entry Line/ }).click();

  const canvas = page.getByTestId('drawing-interaction-canvas');
  await expect(canvas).toBeVisible();
  await canvas.click({ position: { x: 120, y: 120 } });
  await canvas.click({ position: { x: 320, y: 120 } });
  await canvas.dblclick({ position: { x: 320, y: 120 } });

  await expect(page.getByRole('button', { name: 'Save Draft' })).toBeEnabled();
  await page.getByRole('button', { name: 'Save Draft' }).click();

  await expect(page.getByText('Frame capture unavailable', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Wait for the video stream to show a frame, then try again.', { exact: true }),
  ).toBeVisible();
  expect(calibrationWriteAttempts).toBe(0);
});

test('measurement review preserves disabled scope across draft save and reload', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedLocalSession(page.context(), 'admin');
  const line = {
    id: 'Legacy.Door:Exact',
    name: 'Internal doorway',
    enabled: false,
    lineType: 'entrance',
    enterFrom: 'left',
    isMallEntry: false,
    isFloorEntry: true,
    isPassage: false,
    isStallEntry: true,
    measurementTarget: { floorId: 'floor-1', zoneId: 'zone-1' },
    points: [
      { x: 0.1, y: 0.5 },
      { x: 0.9, y: 0.5 },
    ],
    rule: {
      ruleId: 'Rule.Exact',
      intent: 'entry_line',
      objectClass: 'person',
      countBehavior: 'count_net',
    },
  };
  let model = calibrationModel({
    status: 'published',
    calibrationVersion: 8,
    detectionGate: { enabled: true, minConfidence: 0.8, minTrackAgeMs: 1500 },
    perimeterPolygons: [],
    entranceLines: [line],
    frame: {
      sourceFrameId: 'frame-1',
      streamVariant: 'sd',
      width: 1280,
      height: 720,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-07-06T07:50:00.000Z',
    },
  });
  let saved: Record<string, unknown> | undefined;
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: null, published: model } },
    calibrationReadiness: {
      data: {
        publishedCalibrationVersion: 8,
        latestForPublished: null,
        latest: {
          calibrationVersion: 7,
          status: 'ready',
          checkedAt: '2026-07-06T07:50:00.000Z',
          streamVariant: 'hd_ai',
        },
        items: [
          {
            calibrationVersion: 7,
            status: 'ready',
            checkedAt: '2026-07-06T07:50:00.000Z',
            streamVariant: 'hd_ai',
          },
        ],
      },
    },
  });
  await page.route('**/web-api/agents**', (route) =>
    route.fulfill({
      json: { data: [{ id: 'floor-1', name: 'Registered floor', siteId: 'site-1' }] },
    }),
  );
  await page.route('**/web-api/zones**', (route) =>
    route.fulfill({
      json: { items: [{ id: 'zone-1', floorId: 'floor-1', name: 'Registered store' }] },
    }),
  );
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', async (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON();
      model = { ...model, ...saved };
      await route.fulfill({ json: { data: model } });
    } else await route.fulfill({ json: { data: { draft: null, published: model } } });
  });
  await page.goto('/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });
  await page.getByText('Select Camera').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();
  const review = page.getByTestId('measurement-readiness-review');
  await expect(review).toContainText('0 enabled / 1 configured');
  await expect(review).toContainText('Previous version report: v7');
  await expect(review).toContainText('No matching per-measurement report');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  const bounds = await canvas.boundingBox();
  await canvas.click({ position: { x: bounds!.width * 0.4, y: bounds!.height * 0.5 } });
  await expect(page.getByTestId('measurement-classification')).toBeVisible();
  await expect(page.getByLabel('Measurement enabled', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('Site exterior entry', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('Floor entry', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Store entry', { exact: true })).toBeChecked();
  await page.getByLabel('Rule name', { exact: true }).fill('Renamed internal doorway');
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => saved).toBeTruthy();
  expect(saved!.expectedDraftUpdatedAt).toBeNull();
  expect(saved!.detectionGate).toEqual({ enabled: true, minConfidence: 0.8, minTrackAgeMs: 1500 });
  expect((saved!.entranceLines as Array<Record<string, unknown>>)[0]).toMatchObject({
    ...line,
    name: 'Renamed internal doorway',
  });
  saved = undefined;
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => saved?.expectedDraftUpdatedAt).toBe('2026-07-06T07:50:00.000Z');
  expect(saved!.detectionGate).toEqual({ enabled: true, minConfidence: 0.8, minTrackAgeMs: 1500 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Select Camera').click();
  await page.getByRole('option', { name: 'Main Entry Camera' }).click();
  await expect(review).toContainText('Renamed internal doorway');
  await expect(review).toContainText('0 enabled / 1 configured');
});

test('alert deep link selects the rule and saves readable Intent Name separately from taxonomy', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  const mappedCalibration = calibrationModel({
    status: 'published',
    calibrationVersion: 8,
  }) as MutableCalibration;
  mappedCalibration.perimeterPolygons[0].rule = {
    ...mappedCalibration.perimeterPolygons[0].rule,
    alertTypeKey: 'lobby_queue',
  };
  await mockDrawingToolApis(page, {
    calibrationState: {
      data: {
        draft: null,
        published: mappedCalibration,
      },
    },
  });
  await page.route('**/web-api/iam/me', (route) =>
    route.fulfill({
      json: {
        ...drawingAccess,
        permissions: [...drawingAccess.permissions, 'topology.ai_rule_criteria.write'],
      },
    }),
  );
  await page.route('**/web-api/alert-types', (route) =>
    route.fulfill({
      json: [
        { key: 'lobby_queue', label: 'Lobby Attention', category: 'operational', enabled: true },
        { key: 'disabled_type', label: 'Disabled type', category: 'operational', enabled: false },
      ],
    }),
  );
  let saved: Record<string, unknown> | undefined;
  await page.route('**/web-api/topology/cameras/camera-registry-1/ai-rule-criteria**', (route) => {
    if (route.request().method() === 'POST') {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { data: { criteria: saved } } });
    }
    return route.fulfill({ json: { data: [] } });
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone');
  await expect(page.getByText('Intent Name', { exact: true })).toBeVisible();
  const alertType = page.getByLabel('Alert Type', { exact: true });
  await expect(alertType).toHaveCount(1);
  await expect(alertType).toBeVisible();
  await expect(alertType).toBeEnabled();
  expect(
    await page
      .getByLabel('Rule name')
      .evaluate((input) =>
        input
          .closest('label')
          ?.nextElementSibling?.querySelector('select')
          ?.getAttribute('aria-label'),
      ),
  ).toBe('Alert Type');
  await expect(
    page.getByTestId('advanced-rule-criteria').getByLabel('Alert Type', { exact: true }),
  ).toHaveCount(0);
  await page.getByLabel('Rule name').fill('Lobby queue needs attention');
  await page.getByLabel('Alert Type', { exact: true }).selectOption('lobby_queue');
  await expect(
    page.getByLabel('Alert Type', { exact: true }).locator('option[value="disabled_type"]'),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Save Criteria', exact: true }).click();
  await expect.poll(() => saved?.alertTypeKey).toBe('lobby_queue');
  expect(saved?.ruleName).toBe('Lobby queue needs attention');
  expect(saved?.ruleId).toBe('rule_queue_1');
  await page.getByLabel('AI intent', { exact: true }).click();
  await page.getByRole('option', { name: 'Count Zone', exact: true }).click();
  await expect(alertType).toBeVisible();
  await expect(alertType).toBeEnabled();
  await expect(alertType).toHaveValue('lobby_queue');
});

test('keeps the selected Alert Type separate from the named Drawing rule', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page, {
    calibrationState: {
      data: {
        draft: null,
        published: calibrationModel({ status: 'published', calibrationVersion: 8 }),
      },
    },
  });
  await page.route('**/web-api/alert-types', (route) =>
    route.fulfill({
      json: [
        { key: 'lobby_queue', label: 'Lobby Attention', category: 'operational', enabled: true },
      ],
    }),
  );

  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  const intentName = page.getByLabel('Rule name', { exact: true });
  const alertType = page.getByLabel('Alert Type', { exact: true });
  await expect(intentName).toHaveValue('Queue zone');
  await expect(alertType).toBeVisible();
  await page.getByLabel('Alert Type', { exact: true }).selectOption('lobby_queue');
  await expect(alertType).toHaveValue('lobby_queue');
  await expect(intentName).toHaveValue('Queue zone');
});

test('clearing an Alert Type publishes a legacy rule without restoring the previous mapping', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  const initial = calibrationModel({
    status: 'published',
    calibrationVersion: 8,
  }) as MutableCalibration;
  initial.frame.sourceFrameId = 'frame-existing';
  initial.perimeterPolygons[0].rule = {
    ...initial.perimeterPolygons[0].rule,
    alertTypeKey: 'queue_alert',
  };
  let published: MutableCalibration = initial;
  let draft: MutableCalibration | null = null;
  let saved: MutableCalibration | undefined;
  const criteriaMapping: string | undefined = 'queue_alert';

  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: null, published: initial } },
  });
  await page.route('**/web-api/iam/me', (route) =>
    route.fulfill({
      json: {
        ...drawingAccess,
        permissions: [...drawingAccess.permissions, 'topology.ai_rule_criteria.write'],
      },
    }),
  );
  await page.route('**/web-api/alert-types', (route) =>
    route.fulfill({
      json: [{ key: 'queue_alert', label: 'Queue alert', category: 'operational', enabled: true }],
    }),
  );
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', async (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON() as MutableCalibration;
      draft = { ...published, ...saved, status: 'draft' };
      return route.fulfill({ json: { data: draft } });
    }
    return route.fulfill({ json: { data: { draft, published } } });
  });
  await page.route(
    '**/web-api/topology/cameras/camera-registry-1/calibration/publish',
    async (route) => {
      if (!draft) return route.fulfill({ status: 409, json: { message: 'draft required' } });
      published = { ...published, ...draft, status: 'published', calibrationVersion: 9 };
      draft = null;
      return route.fulfill({ json: { data: published } });
    },
  );
  await page.route(
    '**/web-api/topology/cameras/camera-registry-1/ai-rule-criteria**',
    async (route) =>
      route.fulfill({
        json: {
          data: criteriaMapping
            ? [
                {
                  criteria: {
                    ruleId: 'rule_queue_1',
                    intent: 'queue_zone',
                    alertTypeKey: criteriaMapping,
                    schedule: { mode: 'always_active', timezone: 'UTC' },
                  },
                },
              ]
            : [],
        },
      }),
  );

  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  const alertType = page.getByLabel('Alert Type', { exact: true });
  await expect(alertType).toHaveValue('queue_alert');
  await alertType.selectOption('');
  await expect(alertType).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Save Criteria', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => saved).toBeTruthy();
  const savedDraft = saved!;
  const draftPolygons = savedDraft.perimeterPolygons;
  expect(draftPolygons[0].rule).toHaveProperty('alertTypeKey', null);
  await page.getByRole('button', { name: 'Publish Calibration', exact: true }).click();
  await expect.poll(() => draft).toBeNull();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByLabel('Alert Type', { exact: true })).toHaveValue('');
});

test('independent queue and crowd rules keep separate settings while criteria awaits publication', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  const initial = calibrationModel({
    status: 'published',
    calibrationVersion: 8,
    frame: {
      streamVariant: 'sd',
      width: 1280,
      height: 720,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-07-06T07:50:00.000Z',
      sourceFrameId: 'frame-existing',
    },
  });
  let published = initial;
  let draft: Record<string, unknown> | null = null;
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: null, published: initial } },
  });
  await page.route('**/web-api/iam/me', (route) =>
    route.fulfill({
      json: {
        ...drawingAccess,
        permissions: [...drawingAccess.permissions, 'topology.ai_rule_criteria.write'],
      },
    }),
  );
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', async (route) => {
    if (route.request().method() === 'PUT') {
      draft = {
        ...published,
        ...(route.request().postDataJSON() as Record<string, unknown>),
        status: 'draft',
      };
      return route.fulfill({ json: { data: draft } });
    }
    return route.fulfill({ json: { data: { draft, published } } });
  });
  await page.route(
    '**/web-api/topology/cameras/camera-registry-1/calibration/publish',
    async (route) => {
      if (!draft) return route.fulfill({ status: 409, json: { message: 'draft required' } });
      published = { ...published, ...draft, status: 'published' };
      draft = null;
      return route.fulfill({ json: { data: { ...published, calibrationVersion: 9 } } });
    },
  );
  await page.route('**/web-api/alert-types', (route) =>
    route.fulfill({
      json: [
        { key: 'queue_alert', label: 'Queue alert', category: 'operational', enabled: true },
        { key: 'crowd_alert', label: 'Crowd alert', category: 'operational', enabled: true },
      ],
    }),
  );
  await page.route('**/web-api/topology/cameras/camera-registry-1/ai-rule-criteria**', (route) => {
    return route.fulfill({ json: { data: [] } });
  });

  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  await page.getByLabel('Alert Type', { exact: true }).selectOption('queue_alert');
  await page
    .getByRole('button', { name: 'Duplicate this area as an independent queue rule' })
    .click();

  const ruleSelector = page.getByLabel('Select drawing rule');
  const optionRows = await ruleSelector.locator('option').evaluateAll((options) =>
    options.map((option) => ({
      value: (option as HTMLOptionElement).value,
      label: option.textContent ?? '',
    })),
  );
  const cloneOption = optionRows.find((option) => option.label.includes('additional rule'));
  const originalOption = optionRows.find((option) => !option.label.includes('additional rule'));
  expect(cloneOption).toBeTruthy();
  expect(originalOption).toBeTruthy();

  await expect(page.getByLabel('Queue rule triggers')).toHaveValue('crowd');
  await expect(page.getByLabel('Send measurements to analytics')).not.toBeChecked();
  await expect(page.getByLabel('Send measurements to occupancy')).not.toBeChecked();
  await page.getByLabel('Alert Type', { exact: true }).selectOption('crowd_alert');
  await page.getByLabel('Crowd threshold (people)').fill('33');
  await ruleSelector.selectOption(originalOption!.value);
  await expect(page.getByLabel('Queue rule triggers')).toHaveValue('queue');
  await expect(page.getByLabel('Alert Type', { exact: true })).toHaveValue('queue_alert');
  await ruleSelector.selectOption(cloneOption!.value);
  await expect(page.getByLabel('Queue rule triggers')).toHaveValue('crowd');
  await expect(page.getByLabel('Crowd threshold (people)')).toHaveValue('33');
  await expect(page.getByLabel('Alert Type', { exact: true })).toHaveValue('crowd_alert');

  const saveCriteria = page.getByRole('button', { name: 'Save Criteria', exact: true });
  await expect(saveCriteria).toBeDisabled();
});
