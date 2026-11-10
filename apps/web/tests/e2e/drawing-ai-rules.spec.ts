import { expect, test, type Page } from '@playwright/test';
import { baseURL } from '../../playwright.shared';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import type { DrawingRuleSetDraft } from '@veyviz/shared/dist/domain/measurement-v2';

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
  for (const endpoint of [
    'agents',
    'zones',
    'sites',
    'cameras/registry',
    'alert-types',
    'live/sd-demand-leases',
  ]) {
    await page.route(`**/web-api/${endpoint}**`, (route) => route.fulfill({ json: { data: [] } }));
  }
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
  calibrationVersion?: number;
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

for (const shape of ['line', 'polygon'] as const) {
  test(`D0 fresh ${shape} is selected and keeps its real identity after mocked save/publish`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await seedLocalSession(page.context(), 'admin');
    const empty = calibrationModel({
      perimeterPolygons: [],
      frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
    });
    let draft: Record<string, unknown> | null = empty;
    // Existing legacy calibration stays on its evaluator path; fresh canonical
    // authoring has a separate complete-draft test and explicit activation gate.
    let published: Record<string, unknown> | null = {
      ...empty,
      status: 'published',
      calibrationVersion: 1,
    };
    const saveInputs: Array<{ expectedDraftUpdatedAt: string | null }> = [];
    await mockDrawingToolApis(page, { calibrationState: { data: { draft, published } } });
    await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', async (route) => {
      if (route.request().method() === 'PUT') {
        const input = route.request().postDataJSON();
        saveInputs.push(input);
        draft = {
          ...empty,
          ...input,
          audit: { ...empty.audit, updatedAt: `2026-04-15T10:0${saveInputs.length}:00.000Z` },
        };
        return route.fulfill({ json: { data: draft } });
      }
      return route.fulfill({ json: { data: { draft, published } } });
    });
    await page.route(
      '**/web-api/topology/cameras/camera-registry-1/calibration/publish',
      async (route) => {
        published = { ...draft, status: 'published', calibrationVersion: 1 };
        return route.fulfill({ json: { data: published } });
      },
    );
    await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1');
    await expect(page.getByRole('button', { name: 'Capture Frame', exact: true })).toBeEnabled({
      timeout: 30_000,
    });
    const displayedId = page
      .getByText('Rule ID', { exact: true })
      .locator('..')
      .locator('span')
      .last();
    await expect(displayedId).toHaveText('None');
    await page
      .getByRole('button', { name: shape === 'line' ? 'Entry Line' : 'Count Zone', exact: true })
      .click();
    const canvas = page.getByTestId('drawing-interaction-canvas');
    const bounds = await canvas.boundingBox();
    await canvas.click({ position: { x: bounds!.width * 0.2, y: bounds!.height * 0.2 } });
    await canvas.click({ position: { x: bounds!.width * 0.7, y: bounds!.height * 0.2 } });
    if (shape === 'polygon') {
      await canvas.click({ position: { x: bounds!.width * 0.7, y: bounds!.height * 0.7 } });
      await canvas.dblclick({ position: { x: bounds!.width * 0.7, y: bounds!.height * 0.7 } });
    }
    await expect(displayedId).toHaveText(/^rule_/);
    const ruleId = await displayedId.textContent();
    await page.getByLabel('Rule name', { exact: true }).fill(`Fresh ${shape}`);
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save Draft', exact: true })).toBeEnabled();
    const entries = draft![shape === 'line' ? 'entranceLines' : 'perimeterPolygons'] as Array<{
      rule: { ruleId: string };
    }>;
    expect(entries[0].rule.ruleId).toBe(ruleId);
    await expect(displayedId).toHaveText(ruleId!);
    await page.getByRole('button', { name: 'Publish Calibration', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Publish Calibration', exact: true }),
    ).toBeEnabled();
    await expect(displayedId).toHaveText(ruleId!);
    await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue(`Fresh ${shape}`);
    await page.getByLabel('Rule name', { exact: true }).fill(`Edited after publishing ${shape}`);
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    await expect.poll(() => saveInputs.length).toBe(2);
    expect(saveInputs[1].expectedDraftUpdatedAt).toBe('2026-04-15T10:01:00.000Z');
    await expect(displayedId).toHaveText(ruleId!);
  });
}

test('Drawing timeout followed by reload recovers the original publication request (routed API)', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedLocalSession(page.context(), 'admin');
  const draft = calibrationModel({
    frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
  });
  const published = { ...draft, status: 'published', calibrationVersion: 1 };
  await mockDrawingToolApis(page, { calibrationState: { data: { draft, published: null } } });
  const requests: unknown[] = [];
  await page.route(
    '**/web-api/topology/cameras/camera-registry-1/calibration/publish',
    async (route) => {
      requests.push(route.request().postDataJSON());
      if (requests.length === 1)
        return route.fulfill({ status: 503, json: { message: 'publication outcome unknown' } });
      return route.fulfill({ json: { data: published } });
    },
  );
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', (route) =>
    route.fulfill({ json: { data: { draft, published: requests.length > 1 ? published : null } } }),
  );
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Publish Calibration', exact: true }).click();
  await expect(
    page.getByText('publication outcome unknown', { exact: true }).first(),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        Object.keys(localStorage).filter((key) => key.startsWith('drawing-publication:')).length,
    ),
  ).toBe(1);
  await page.reload();
  await expect.poll(() => requests.length).toBeGreaterThanOrEqual(2);
  for (const request of requests.slice(1)) expect(request).toEqual(requests[0]);
  await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone', { timeout: 30_000 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) => key.startsWith('drawing-publication:')).length,
      ),
    )
    .toBe(0);
});

for (const operation of ['save', 'publish'] as const) {
  test(`D15 ${operation} acknowledgement preserves newer local edits (routed API)`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await seedLocalSession(page.context(), 'admin');
    const initial = calibrationModel({
      frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
    });
    await mockDrawingToolApis(page, {
      calibrationState: { data: { draft: initial, published: null } },
    });
    let release!: () => void;
    const responseGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requested = false;
    const url = `**/web-api/topology/cameras/camera-registry-1/calibration${operation === 'publish' ? '/publish' : ''}`;
    await page.route(url, async (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { data: { draft: initial, published: null } } });
      requested = true;
      const saved =
        operation === 'save'
          ? { ...initial, ...route.request().postDataJSON() }
          : { ...initial, status: 'published', calibrationVersion: 1 };
      await responseGate;
      await route.fulfill({ json: { data: saved } });
    });
    await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
    await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone', { timeout: 30_000 });
    await page
      .getByRole('button', {
        name: operation === 'save' ? 'Save Draft' : 'Publish Calibration',
        exact: true,
      })
      .click();
    await expect.poll(() => requested).toBe(true);
    await page.getByLabel('Rule name').fill('Newer unsaved edit');
    release();
    await expect(
      page.getByRole('button', {
        name: operation === 'save' ? 'Save Draft' : 'Publish Calibration',
        exact: true,
      }),
    ).toBeEnabled();
    await expect(page.getByLabel('Rule name')).toHaveValue('Newer unsaved edit');
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  });

  for (const failed of [false, true]) {
    test(`D14 late ${operation} ${failed ? 'failure' : 'success'} stays on its original camera (routed API)`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await seedLocalSession(page.context(), 'admin');
      const initial = calibrationModel({
        frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
      });
      await mockDrawingToolApis(page, {
        calibrationState: { data: { draft: initial, published: null } },
      });
      await page.route('**/web-api/live/cameras*', (route) =>
        route.fulfill({
          json: {
            data: [
              {
                id: 'camera-registry-1',
                cameraId: 'entry-camera-1',
                agentId: 'floor-1',
                name: 'Main Entry Camera',
                site: 'site-1',
                streams: { sd: '', hd: '' },
                enabledAiRuleIntents: ['queue_zone'],
              },
              {
                id: 'camera-registry-2',
                cameraId: 'entry-camera-2',
                agentId: 'floor-1',
                name: 'Second Camera',
                site: 'site-1',
                streams: { sd: '', hd: '' },
                enabledAiRuleIntents: ['queue_zone'],
              },
            ],
          },
        }),
      );
      const second = {
        ...initial,
        registryId: 'camera-registry-2',
        cameraId: 'entry-camera-2',
        perimeterPolygons: [{ ...initial.perimeterPolygons[0], name: 'Camera B rule' }],
      };
      await page.route('**/web-api/topology/cameras/camera-registry-2/calibration', (route) =>
        route.fulfill({ json: { data: { draft: second, published: null } } }),
      );
      let release!: () => void;
      const responseGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let requested = false;
      const url = `**/web-api/topology/cameras/camera-registry-1/calibration${operation === 'publish' ? '/publish' : ''}`;
      await page.route(url, async (route) => {
        if (route.request().method() === 'GET')
          return route.fulfill({ json: { data: { draft: initial, published: null } } });
        requested = true;
        await responseGate;
        await route.fulfill({
          status: failed ? 500 : 200,
          json: failed
            ? { message: 'Camera A request failed' }
            : { data: { ...initial, calibrationVersion: 1 } },
        });
      });
      await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
      await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone', { timeout: 30_000 });
      await page
        .getByRole('button', {
          name: operation === 'save' ? 'Save Draft' : 'Publish Calibration',
          exact: true,
        })
        .click();
      await expect.poll(() => requested).toBe(true);
      page.on('dialog', (dialog) => dialog.accept());
      await page.getByRole('combobox').filter({ hasText: 'Main Entry Camera' }).click();
      await page.getByRole('option', { name: 'Second Camera' }).click();
      await expect(page.getByRole('button', { name: 'Save Draft', exact: true })).toBeEnabled({
        timeout: 30_000,
      });
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      const canvas = page.getByTestId('drawing-interaction-canvas');
      const bounds = await canvas.boundingBox();
      await canvas.click({ position: { x: bounds!.width * 0.3, y: bounds!.height * 0.2 } });
      await expect(page.getByLabel('Rule name')).toHaveValue('Camera B rule');
      await page.getByLabel('Rule name').fill('Camera B unsaved');
      const response = page.waitForResponse(
        (response) =>
          response.url().includes('/camera-registry-1/calibration') &&
          response.request().method() !== 'GET',
      );
      release();
      await response;
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await expect(page.getByLabel('Rule name')).toHaveValue('Camera B unsaved');
      await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
      await expect(page.getByText('Camera A request failed', { exact: true })).toHaveCount(0);
    });
  }
}

test('D08 undo restores the renamed rule and selection; redo restores the edit (routed API)', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: calibrationModel({}), published: null } },
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone', { timeout: 30_000 });
  const displayedId = page
    .getByText('Rule ID', { exact: true })
    .locator('..')
    .locator('span')
    .last();
  await page.getByLabel('Rule name').fill('Renamed locally');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone');
  await expect(displayedId).toHaveText('rule_queue_1');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByLabel('Rule name')).toHaveValue('Renamed locally');
  await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByLabel('Rule name').fill('New branch');
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled();
});

test('retains a dirty drawing when a global site switch is declined and clears it only after confirmation', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  let writes = 0;
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: calibrationModel({}), published: null } },
    onCalibrationWrite: () => { writes += 1; },
  });
  await page.route('**/web-api/sites*', (route) => route.fulfill({ json: { data: [{ id: 'site-1', name: 'HQ' }, { id: 'site-2', name: 'Annex' }] } }));
  await page.goto('/en/admin/tools/drawing?siteId=site-1&cameraId=camera-registry-1&ruleId=rule_queue_1');
  await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone', { timeout: 30_000 });
  await page.getByLabel('Rule name').fill('Unsaved HQ rule');
  await page.getByRole('combobox', { name: 'HQ', exact: true }).click();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('option', { name: 'Annex', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'HQ', exact: true })).toBeVisible();
  await expect(page.getByLabel('Rule name')).toHaveValue('Unsaved HQ rule');
  expect(new URL(page.url()).searchParams.get('siteId')).toBe('site-1');
  expect(writes).toBe(0);
  await page.getByRole('combobox', { name: 'HQ', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('option', { name: 'Annex', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Annex', exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.has('cameraId')).toBe(false);
  expect(new URL(page.url()).searchParams.has('ruleId')).toBe(false);
  await expect(page.getByText('Unsaved HQ rule', { exact: true })).toHaveCount(0);
  expect(writes).toBe(0);
});

test('D08 undo to saved canonical content ignores the tool render color (routed API)', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  const initial = calibrationModel({});
  const geometryId = 'cal_poly_count_saved';
  const draft = calibrationModel({
    perimeterPolygons: [{
      ...initial.perimeterPolygons[0], id: geometryId, name: 'Saved count area', areaType: 'generic_zone',
      rule: { ruleId: 'saved-count-legacy', intent: 'count_zone', objectClass: 'person', countBehavior: 'count_latest' },
    }],
    drawingRuleSet: {
      schemaVersion: '2',
      bindings: [{
        measurementBindingId: 'saved-count-binding', geometryId, intent: 'count_zone',
        measurementKind: 'occupancy', objectClass: 'person', requiredCapabilities: [],
        currentAnalyticsEnabled: true, historyAnalyticsEnabled: true,
        siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true,
      }],
      rules: [{
        ruleId: 'saved-count-rule', geometryId, name: 'Saved count rule',
        measurementBindingIds: ['saved-count-binding'],
        condition: { operator: 'all', predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 29 }] },
        schedule: { mode: 'always_active', timezone: 'UTC', windows: [] },
        episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 0, evidenceLossGraceSeconds: 0 },
        enabled: false, reviewStatus: 'review_required',
      }],
    } satisfies DrawingRuleSetDraft,
  });
  await mockDrawingToolApis(page, { calibrationState: { data: { draft, published: null } } });
  await page.route('**/web-api/live/cameras*', (route) => route.fulfill({ json: { data: [{
    id: 'camera-registry-1', agentId: 'floor-1', cameraId: 'entry-camera-1', zoneId: 'zone-1',
    name: 'Main Entry Camera', site: 'site-1', status: 'online', fps: 25, alertCount: 0,
    streams: { sd: '', hd: '' }, enabledAiRuleIntents: ['count_zone'],
  }] } }));
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=saved-count-rule');
  const editor = page.getByTestId('drawing-rule-set-editor');
  const selector = editor.getByLabel('Select drawing rule');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await expect(selector).toHaveValue('saved-count-rule');
  await expect(page.getByText('Draft unsaved', { exact: true })).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await page.getByRole('button', { name: 'Count Zone', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const bounds = (await canvas.boundingBox())!;
  for (const [x, y] of [[0.6, 0.2], [0.85, 0.2], [0.85, 0.5]])
    await canvas.click({ position: { x: bounds.width * x, y: bounds.height * y } });
  await page.keyboard.press('Enter');
  await expect(selector.locator('option')).toHaveCount(3);
  const createdRuleId = await selector.inputValue();
  expect(createdRuleId).not.toBe('saved-count-rule');
  await undo.click();
  await expect(selector).toHaveValue('saved-count-rule');
  await expect(selector.locator('option')).toHaveCount(2);
  await expect(editor.getByLabel('Rule name', { exact: true })).toHaveValue('Saved count rule');
  await expect(editor.getByLabel('Threshold', { exact: true })).toHaveValue('29');
  await expect(page.getByText('Draft unsaved', { exact: true })).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(selector).toHaveValue(createdRuleId);
  await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  await undo.click();
  await editor.getByLabel('Threshold', { exact: true }).fill('30');
  await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  await expect(redo).toBeDisabled();
});

test('D20 polygon can finish from the focused canvas keyboard (routed API)', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page, {
    calibrationState: {
      data: { draft: calibrationModel({ perimeterPolygons: [] }), published: null },
    },
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1');
  await page.getByRole('button', { name: 'Capture Frame', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Count Zone', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  const bounds = await canvas.boundingBox();
  for (const point of [
    [0.2, 0.2],
    [0.7, 0.2],
    [0.7, 0.7],
  ])
    await canvas.click({ position: { x: bounds!.width * point[0], y: bounds!.height * point[1] } });
  await page.keyboard.press('Enter');
  const displayedId = page
    .getByText('Rule ID', { exact: true })
    .locator('..')
    .locator('span')
    .last();
  await expect(displayedId).toHaveText(/^rule_/);
});

test('D20 touch drag changes the same normalized line vertex (routed API)', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL,
    hasTouch: true,
    viewport: { width: 1024, height: 900 },
  });
  try {
    await seedLocalSession(context, 'admin');
    const page = await context.newPage();
    const draft = calibrationModel({
      perimeterPolygons: [],
      frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
    });
    await mockDrawingToolApis(page, { calibrationState: { data: { draft, published: null } } });
    const saved: Array<{ entranceLines: Array<{ points: Array<{ x: number; y: number }> }> }> = [];
    await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', (route) => {
      if (route.request().method() === 'PUT') {
        const input = route.request().postDataJSON();
        saved.push(input);
        return route.fulfill({ json: { data: { ...draft, ...input } } });
      }
      return route.fulfill({ json: { data: { draft, published: null } } });
    });
    await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1');
    await expect(page.getByRole('button', { name: 'Capture Frame', exact: true })).toBeEnabled({
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Entry Line', exact: true }).click();
    const canvas = page.getByTestId('drawing-interaction-canvas');
    await canvas.scrollIntoViewIfNeeded();
    let bounds = (await canvas.boundingBox())!;
    await page.touchscreen.tap(bounds.x + bounds.width * 0.2, bounds.y + bounds.height * 0.3);
    await page.touchscreen.tap(bounds.x + bounds.width * 0.7, bounds.y + bounds.height * 0.3);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await canvas.scrollIntoViewIfNeeded();
    bounds = (await canvas.boundingBox())!;
    const input = await context.newCDPSession(page);
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: bounds.x + bounds.width * 0.2, y: bounds.y + bounds.height * 0.3, id: 1 }],
    });
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: bounds.x + bounds.width * 0.4, y: bounds.y + bounds.height * 0.5, id: 1 }],
    });
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].entranceLines[0].points[0].x).toBeCloseTo(0.4, 2);
    expect(saved[0].entranceLines[0].points[0].y).toBeCloseTo(0.5, 2);
  } finally {
    await context.close();
  }
});

test('D20 pen drag is one history step and retains normalized vertex coordinates (routed API)', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  const draft = calibrationModel({
    perimeterPolygons: [],
    frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
  });
  await mockDrawingToolApis(page, { calibrationState: { data: { draft, published: null } } });
  const saved: Array<{ entranceLines: Array<{ points: Array<{ x: number; y: number }> }> }> = [];
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', (route) => {
    if (route.request().method() === 'PUT') {
      const input = route.request().postDataJSON();
      saved.push(input);
      return route.fulfill({ json: { data: { ...draft, ...input } } });
    }
    return route.fulfill({ json: { data: { draft, published: null } } });
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1');
  await page.getByRole('button', { name: 'Entry Line', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  let bounds = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: bounds.width * 0.2, y: bounds.height * 0.3 } });
  await canvas.click({ position: { x: bounds.width * 0.7, y: bounds.height * 0.3 } });
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  bounds = (await canvas.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    button: 'left',
    buttons: 1,
    pointerType: 'pen',
    clickCount: 1,
    x: bounds.x + bounds.width * 0.2,
    y: bounds.y + bounds.height * 0.3,
  });
  for (const [x, y] of [
    [0.3, 0.4],
    [0.4, 0.5],
  ])
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      button: 'left',
      buttons: 1,
      pointerType: 'pen',
      x: bounds.x + bounds.width * x,
      y: bounds.y + bounds.height * y,
    });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    button: 'left',
    buttons: 0,
    pointerType: 'pen',
    clickCount: 1,
    x: bounds.x + bounds.width * 0.4,
    y: bounds.y + bounds.height * 0.5,
  });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].entranceLines[0].points[0]).toMatchObject({
    x: expect.closeTo(0.2, 2),
    y: expect.closeTo(0.3, 2),
  });
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => saved.length).toBe(2);
  expect(saved[1].entranceLines[0].points[0]).toMatchObject({
    x: expect.closeTo(0.4, 2),
    y: expect.closeTo(0.5, 2),
  });
});

test('canonical line classification, direction and overnight counting schedule survive saved reload (routed API)', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  const empty = calibrationModel({
    perimeterPolygons: [],
    entranceLines: [],
    frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
  });
  let draft: Record<string, unknown> = empty;
  let saved: any;
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: empty, published: null } },
  });
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON();
      draft = { ...empty, ...saved };
      return route.fulfill({ json: { data: draft } });
    }
    return route.fulfill({ json: { data: { draft, published: null } } });
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1');
  await page.getByRole('button', { name: 'Entry Line', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  const bounds = (await canvas.boundingBox())!;
  for (const x of [0.2, 0.7])
    await canvas.click({ position: { x: bounds.width * x, y: bounds.height * 0.3 } });
  const editor = page.getByTestId('drawing-rule-set-editor');
  await editor.getByLabel('Site exterior entry', { exact: true }).check();
  await editor.getByLabel('Direction', { exact: true }).selectOption('left');
  await editor.getByLabel('Counting mode', { exact: true }).selectOption('count_net');
  await editor.getByLabel('Counting schedule mode', { exact: true }).selectOption('windows');
  await editor.getByLabel('Counting schedule start time', { exact: true }).fill('22:00');
  await editor.getByLabel('Counting schedule end time', { exact: true }).fill('06:00');
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => saved).toBeTruthy();
  expect(saved.entranceLines[0]).toMatchObject({
    enterFrom: 'left',
    isMallEntry: true,
    rule: { countBehavior: 'count_net' },
  });
  expect(saved.entranceLines[0].rule.schedule).toMatchObject({
    mode: 'windows',
    windows: [{ startLocal: '22:00', endLocal: '06:00' }],
  });
  await page.reload();
  await editor.getByLabel('Select drawing rule').selectOption(saved.drawingRuleSet.rules[0].ruleId);
  await expect(editor.getByLabel('Direction', { exact: true })).toHaveValue('left');
  await expect(editor.getByLabel('Counting mode', { exact: true })).toHaveValue('count_net');
  await expect(editor.getByLabel('Counting schedule start time', { exact: true })).toHaveValue(
    '22:00',
  );
  await expect(editor.getByLabel('Site exterior entry', { exact: true })).toBeChecked();
});

test('D01-D08 canonical shared-shape draft saves every rule and survives routed cold readback', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedLocalSession(page.context(), 'admin');
  const empty = calibrationModel({
    perimeterPolygons: [],
    frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
  });
  let ownerDraft: Record<string, unknown> = empty;
  const saves: Array<{
    drawingRuleSet: DrawingRuleSetDraft;
    perimeterPolygons: Array<{ id: string; points: Array<{ x: number; y: number }> }>;
  }> = [];
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: empty, published: null } },
  });
  await page.route('**/web-api/alert-types', (route) =>
    route.fulfill({
      json: [
        { key: 'queue_alert', label: 'Queue alert', category: 'operational', enabled: true },
        { key: 'crowd_alert', label: 'Crowd alert', category: 'operational', enabled: true },
      ],
    }),
  );
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', (route) => {
    if (route.request().method() === 'PUT') {
      const input = route.request().postDataJSON();
      saves.push(input);
      ownerDraft = {
        ...empty,
        ...input,
        audit: { ...empty.audit, updatedAt: '2026-10-02T10:00:00.000Z' },
      };
      return route.fulfill({ json: { data: ownerDraft } });
    }
    return route.fulfill({ json: { data: { draft: ownerDraft, published: null } } });
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1');
  await page.getByRole('button', { name: 'Queue Zone', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  const bounds = (await canvas.boundingBox())!;
  for (const [x, y] of [
    [0.2, 0.2],
    [0.7, 0.2],
    [0.7, 0.7],
  ])
    await canvas.click({ position: { x: bounds.width * x, y: bounds.height * y } });
  await page.keyboard.press('Enter');
  const editor = page.getByTestId('drawing-rule-set-editor');
  await expect(editor).toBeVisible();
  const selector = editor.getByLabel('Select drawing rule');
  const firstId = await selector.inputValue();
  await editor.getByLabel('Rule name', { exact: true }).fill('Queue condition');
  await editor.getByLabel('Threshold', { exact: true }).fill('11');
  await editor.getByLabel('Alert Type', { exact: true }).selectOption('queue_alert');
  await editor.getByLabel('Cooldown seconds').fill('120');
  await editor.getByLabel('Timezone', { exact: true }).fill('Asia/Kolkata');
  await editor.getByLabel('Incident schedule', { exact: true }).selectOption('windows');
  await editor.getByRole('button', { name: 'Add schedule window', exact: true }).click();
  await editor.getByLabel('Start time', { exact: true }).fill('22:00');
  await editor.getByLabel('End time', { exact: true }).fill('06:00');
  await editor
    .getByLabel('Required capabilities (comma separated)')
    .fill('queue.v1, tracked-subjects');
  await editor
    .getByRole('button', { name: 'Add rule to shape · Occupancy count', exact: true })
    .click();
  const secondId = await selector.inputValue();
  expect(secondId).not.toBe(firstId);
  await editor.getByLabel('Rule name', { exact: true }).fill('Crowd condition');
  await editor.getByLabel('Threshold', { exact: true }).fill('33');
  await editor.getByLabel('Alert Type', { exact: true }).selectOption('crowd_alert');
  await editor.getByLabel('Evidence loss grace seconds').fill('15');
  await editor.getByLabel('History analytics', { exact: true }).check();
  await editor.getByRole('button', { name: 'Duplicate rule', exact: true }).click();
  await expect(selector.locator('option')).toHaveCount(4); // Placeholder + three rules.
  await editor.getByRole('button', { name: 'Delete rule', exact: true }).click();
  await expect(selector.locator('option')).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(selector.locator('option')).toHaveCount(4);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(selector.locator('option')).toHaveCount(3);
  await selector.selectOption(secondId);
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => saves.length).toBe(1);
  const saved = saves[0];
  expect(saved.perimeterPolygons).toHaveLength(1);
  expect(saved.drawingRuleSet.rules.map((rule) => rule.geometryId)).toEqual([
    saved.perimeterPolygons[0].id,
    saved.perimeterPolygons[0].id,
  ]);
  expect(saved.drawingRuleSet.rules[0]).toMatchObject({
    ruleId: firstId,
    name: 'Queue condition',
    alertTypeKey: 'queue_alert',
    condition: { predicates: [{ predicate: 'queue_depth', value: 11 }] },
    schedule: {
      timezone: 'Asia/Kolkata',
      mode: 'windows',
      windows: [{ startMinuteOfDay: 1320, endMinuteOfDay: 360 }],
    },
    episodePolicy: { cooldownSeconds: 120 },
  });
  expect(saved.drawingRuleSet.rules[1]).toMatchObject({
    ruleId: secondId,
    name: 'Crowd condition',
    alertTypeKey: 'crowd_alert',
    condition: { predicates: [{ predicate: 'occupancy_count', value: 33 }] },
    episodePolicy: { evidenceLossGraceSeconds: 15 },
  });
  expect(saved.drawingRuleSet.bindings[0].requiredCapabilities).toEqual([
    'queue.v1',
    'tracked-subjects',
  ]);
  expect(saved.drawingRuleSet.bindings[1].historyAnalyticsEnabled).toBe(true);
  await expect(
    page.getByRole('button', { name: 'Publish Calibration', exact: true }),
  ).toBeDisabled();
  await expect(editor).toContainText('Activation is unavailable');
  await page.goto(
    `/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=${encodeURIComponent(secondId)}`,
  );
  await expect(editor.getByLabel('Rule name', { exact: true })).toHaveValue('Crowd condition');
  await expect(selector).toHaveValue(secondId);
  await selector.selectOption(firstId);
  await expect(editor.getByLabel('Rule name', { exact: true })).toHaveValue('Queue condition');
  await expect(editor.getByLabel('Cooldown seconds')).toHaveValue('120');
});

test('Drawing taxonomy loading, retry and empty states preserve the current draft (routed API)', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedLocalSession(page.context(), 'admin');
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: calibrationModel({}), published: null } },
  });
  let release!: () => void;
  const loading = new Promise<void>((resolve) => {
    release = resolve;
  });
  let released = false;
  await page.route('**/web-api/alert-types', async (route) => {
    if (!released) {
      await loading;
      return route.fulfill({ status: 503, json: { message: 'taxonomy unavailable' } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  await expect(page.getByLabel('Rule name')).toHaveValue('Queue zone', { timeout: 30_000 });
  await page.getByLabel('Rule name').fill('Keep this edit');
  await expect(page.getByLabel('Alert Type', { exact: true })).toBeDisabled();
  await expect(page.getByText('Loading Alert Types…', { exact: true })).toBeVisible();
  released = true;
  release();
  await page.getByRole('button', { name: 'Retry Alert Types', exact: true }).click();
  await expect(page.getByLabel('Alert Type', { exact: true })).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Open Alert Type Settings' })).toHaveAttribute(
    'href',
    '/en/settings',
  );
  await expect(page.getByLabel('Rule name')).toHaveValue('Keep this edit');
  await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Alert Type', { exact: true })).toHaveValue('');
});

test('canonical publication requires actual runtime capabilities, approved supported rules and saves the full set (routed API)', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  const drawingRuleSet: DrawingRuleSetDraft = {
    schemaVersion: '2',
    bindings: [
      {
        measurementBindingId: 'queue-binding',
        geometryId: 'cal_poly_queue_1',
        intent: 'queue_zone',
        measurementKind: 'queue_depth',
        objectClass: 'person',
        requiredCapabilities: [],
        currentAnalyticsEnabled: true,
        historyAnalyticsEnabled: true,
        siteOccupancyContribution: false,
        freshnessThresholdSeconds: 30,
        enabled: true,
      },
    ],
    rules: [
      {
        ruleId: 'rule_queue_1',
        geometryId: 'cal_poly_queue_1',
        name: 'Reviewed queue',
        measurementBindingIds: ['queue-binding'],
        condition: {
          operator: 'all',
          predicates: [{ predicate: 'queue_depth', comparison: 'gte', value: 10 }],
        },
        schedule: { mode: 'always_active', timezone: 'UTC', windows: [] },
        episodePolicy: {
          clearDurationSeconds: 0,
          cooldownSeconds: 30,
          evidenceLossGraceSeconds: 15,
        },
        enabled: true,
        reviewStatus: 'review_required',
      },
    ],
  };
  let draft = calibrationModel({
    drawingRuleSet,
    frame: { ...calibrationModel({}).frame, sourceFrameId: 'frame-existing' },
  });
  const capabilities = {
    schemaVersion: 2,
    tenantId: 'tenant-a',
    evaluatorVersion: 'scalar-v2-1',
    available: true,
    supportedPredicates: ['queue_depth', 'occupancy_count'],
    supportedMeasurementKinds: ['queue_depth', 'occupancy'],
  };
  await mockDrawingToolApis(page, {
    calibrationState: {
      data: { draft, published: null, canonicalRuntimeCapabilities: capabilities },
    },
  });
  let publishedInput: any;
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', (route) => {
    if (route.request().method() === 'PUT') {
      draft = {
        ...draft,
        ...route.request().postDataJSON(),
        audit: { ...draft.audit, updatedAt: '2026-10-02T12:00:00.000Z' },
      };
      return route.fulfill({ json: { data: draft } });
    }
    return route.fulfill({
      json: { data: { draft, published: null, canonicalRuntimeCapabilities: capabilities } },
    });
  });
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration/publish', (route) => {
    publishedInput = draft;
    return route.fulfill({
      json: { data: { ...draft, status: 'published', calibrationVersion: 1 } },
    });
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  const editor = page.getByTestId('drawing-rule-set-editor');
  const publish = page.getByRole('button', { name: 'Publish Calibration', exact: true });
  await expect(publish).toBeDisabled();
  await editor.getByLabel('Review status', { exact: true }).selectOption('approved');
  await expect(publish).toBeEnabled();
  await editor.getByRole('button', { name: 'Add condition', exact: true }).click();
  await editor
    .getByLabel('Condition kind', { exact: true })
    .nth(1)
    .selectOption('detection_confidence');
  await expect(publish).toBeDisabled();
  await editor.getByRole('button', { name: 'Remove condition', exact: true }).nth(1).click();
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect.poll(() => publishedInput).toBeTruthy();
  expect(publishedInput.drawingRuleSet.rules[0].reviewStatus).toBe('approved');
  expect(publishedInput.drawingRuleSet.bindings).toHaveLength(1);
  await expect(editor.getByLabel('Rule name', { exact: true })).toHaveValue('Reviewed queue');
});

test('Drawing keeps an invalid saved key visible and shows current type policy (routed API)', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedLocalSession(page.context(), 'admin');
  const initial = calibrationModel({}) as MutableCalibration;
  initial.perimeterPolygons[0].rule.alertTypeKey = 'disabled_type';
  await mockDrawingToolApis(page, {
    calibrationState: { data: { draft: initial, published: null } },
  });
  await page.route('**/web-api/alert-types', (route) =>
    route.fulfill({
      json: [
        { key: 'disabled_type', label: 'Disabled type', category: 'operational', enabled: false },
        {
          key: 'ready_type',
          label: 'Ready type',
          category: 'operational',
          enabled: true,
          defaultSeverity: 'high',
          notifications: { notifyOnSeverities: ['high'], email: ['test@example.test'] },
        },
      ],
    }),
  );
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  await expect(page.getByLabel('Alert Type', { exact: true })).toHaveValue('disabled_type', {
    timeout: 30_000,
  });
  await expect(
    page.getByText('This saved Alert Type is missing or disabled.', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Alert Type', { exact: true }).selectOption('ready_type');
  await expect(page.getByTestId('drawing-alert-type-summary')).toContainText('High');
  await expect(page.getByTestId('drawing-alert-type-summary')).toContainText('Email');
  await expect(page.getByTestId('drawing-alert-type-summary')).not.toContainText(
    'test@example.test',
  );
});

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
  await expect(page.getByTestId('integration-step-callback')).toContainText('Acknowledged');
  await expect(page.getByTestId('integration-step-read')).toContainText('Reported, not verified');
  await page.getByTestId('integration-step-read').click();
  await expect(page.getByTestId('integration-step-detail')).toContainText('Reported cursor: 81. Current application is not verified.');
  await expect(page.getByTestId('integration-step-emit')).toContainText('Not verified');
  await page.getByTestId('integration-step-emit').click();
  await expect(page.getByTestId('integration-step-detail')).toContainText('A readiness report does not verify a committed output.');
  await page.route(/\/web-api\/topology\/cameras\/camera-registry-1\/calibration-readiness\?view=output-v1$/,route=>route.fulfill({json:{data:{version:1,tenantId:process.env.E2E_DEFAULT_TENANT??'master',registryId:'camera-registry-1',calibrationVersion:6,projectionSeq:1,bindings:[{measurementBindingId:'queue',status:'observed',observedAt:'2026-07-06T07:56:51.770Z'}]}}}));
  await expect(page.getByTestId('integration-step-emit')).toContainText('Output observed',{timeout:10000});
  await page.getByTestId('integration-step-emit').click();
  await expect(page.getByTestId('integration-step-detail')).toContainText('1 of 1 bindings have a committed output at the owner snapshot.');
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
  await page.route(/\/web-api\/topology\/cameras\/camera-registry-1\/calibration-readiness$/,route=>route.fulfill({json:{data:{latest:{status:'ready',calibrationVersion:5,topologyCursor:'old-cursor'},latestForPublished:null,items:[]}}}));
  await expect(page.getByTestId('integration-step-read')).toContainText('Waiting',{timeout:10000});
  await page.getByTestId('integration-step-read').click();
  await expect(page.getByTestId('integration-step-detail')).toContainText('Not reported');
  await expect(page.getByTestId('integration-step-detail')).not.toContainText('old-cursor');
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

  await expect(page.getByRole('button', { name: 'Save Draft', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Publish Calibration' })).toBeDisabled();
  await expect(page.getByTestId('drawing-rule-set-editor')).toContainText(
    'Activation is unavailable',
  );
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

test('D06 selected overlapping shape copy receives interior selection and vertex edits (routed API)', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  const originalId = 'cal_poly_queue_1';
  const points = [{ x: 0.2, y: 0.2 }, { x: 0.7, y: 0.2 }, { x: 0.7, y: 0.7 }];
  const initial = calibrationModel({});
  let draft = calibrationModel({
    frame: { ...initial.frame, sourceFrameId: 'frame-existing' },
    perimeterPolygons: [{ ...initial.perimeterPolygons[0], points }],
    drawingRuleSet: {
      schemaVersion: '2',
      bindings: [{
        measurementBindingId: 'queue-binding', geometryId: originalId, intent: 'queue_zone',
        measurementKind: 'queue_depth', objectClass: 'person', requiredCapabilities: [],
        currentAnalyticsEnabled: true, historyAnalyticsEnabled: true,
        siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true,
      }],
      rules: [{
        ruleId: 'rule_queue_1', geometryId: originalId, name: 'Original queue',
        measurementBindingIds: ['queue-binding'],
        condition: { operator: 'all', predicates: [{ predicate: 'queue_depth', comparison: 'gte', value: 10 }] },
        schedule: { mode: 'always_active', timezone: 'UTC', windows: [] },
        episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 30, evidenceLossGraceSeconds: 15 },
        enabled: true, reviewStatus: 'review_required',
      }],
    } satisfies DrawingRuleSetDraft,
  });
  const writes: any[] = [];
  await mockDrawingToolApis(page, { calibrationState: { data: { draft, published: null } } });
  await page.route('**/web-api/topology/cameras/camera-registry-1/calibration', (route) => {
    if (route.request().method() === 'PUT') {
      const input = route.request().postDataJSON();
      writes.push(input);
      draft = { ...draft, ...input };
      return route.fulfill({ json: { data: draft } });
    }
    return route.fulfill({ json: { data: { draft, published: null } } });
  });
  await page.goto('/en/admin/tools/drawing?cameraId=camera-registry-1&ruleId=rule_queue_1');
  const editor = page.getByTestId('drawing-rule-set-editor');
  const selector = editor.getByLabel('Select drawing rule');
  await expect(selector).toHaveValue('rule_queue_1');
  await editor.getByRole('button', { name: 'Duplicate shape', exact: true }).click();
  const copyRuleId = await selector.inputValue();
  expect(copyRuleId).not.toBe('rule_queue_1');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  await canvas.scrollIntoViewIfNeeded();
  let bounds = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: bounds.width * 0.55, y: bounds.height * 0.4 } });
  await expect(selector).toHaveValue(copyRuleId);
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await canvas.scrollIntoViewIfNeeded();
    bounds = (await canvas.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width * from.x, bounds.y + bounds.height * from.y);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * to.x, bounds.y + bounds.height * to.y, { steps: 4 });
    await page.mouse.up();
  };
  await drag(points[0], { x: 0.3, y: 0.3 });
  await expect(selector).toHaveValue(copyRuleId);
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  const original = writes[0].perimeterPolygons.find((shape: any) => shape.id === originalId);
  const copy = writes[0].perimeterPolygons.find((shape: any) => shape.id !== originalId);
  expect(original.points).toEqual(points);
  expect(copy.points[0].x).toBeCloseTo(0.3, 2);
  expect(copy.points[0].y).toBeCloseTo(0.3, 2);
  await selector.selectOption('rule_queue_1');
  await canvas.scrollIntoViewIfNeeded();
  bounds = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: bounds.width * 0.55, y: bounds.height * 0.4 } });
  await expect(selector).toHaveValue('rule_queue_1');
  await drag(points[1], { x: 0.65, y: 0.3 });
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  const editedOriginal = writes[1].perimeterPolygons.find((shape: any) => shape.id === originalId);
  const retainedCopy = writes[1].perimeterPolygons.find((shape: any) => shape.id === copy.id);
  expect(editedOriginal.points[1].x).toBeCloseTo(0.65, 2);
  expect(editedOriginal.points[1].y).toBeCloseTo(0.3, 2);
  expect(retainedCopy.points).toEqual(copy.points);
});
