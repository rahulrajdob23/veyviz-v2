import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const fixturePath = process.env.DRAWING_TAXONOMY_LIFECYCLE_MANIFEST;
if (!fixturePath) throw new Error('Requires D12/D13 native taxonomy lifecycle fixture');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
  mode: 'D12' | 'D12_RENAMED' | 'D12_MISSING' | 'D12_SCOPE' | 'D13';
  tenantId: string;
  registryId: string;
  webUrl: string;
  gatewayUrl: string;
  leafControl: string;
  initialEvents: number;
  evidencePrefix: string;
  typeId: string;
  typeKey: string;
  replacementTypeKey?: string;
};
type Rule = { ruleId?: string; countBehavior?: string; alertTypeKey?: string | null; [key: string]: unknown };
type Draft = { entranceLines: Array<{ id: string; name: string; rule?: Rule; [key: string]: unknown }>; [key: string]: unknown };
type AlertType = { id?: string; key: string; label: string; enabled: boolean; category: string; defaultSeverity: string; scope?: { cameraIds?: string[] }; notifications?: { whatsapp?: string[]; email?: string[]; notifyOnSeverities?: string[] } };
type Cold = { draft: Draft | null; published: Draft | null; rawPublished: Record<string, unknown> | null; alertTypes: AlertType[]; counts: { drafts: number; published: number; frames: number; events: number } };

const drawingPath = `/en/admin/tools/drawing?cameraId=${encodeURIComponent(fixture.registryId)}`;
const calibrationPath = `/web-api/topology/cameras/${fixture.registryId}/calibration`;
const publishPath = `${calibrationPath}/publish`;
const taxonomyPath = '/web-api/alert-types';
const safe = (value: unknown) => JSON.parse(JSON.stringify(value));
function firstDifference(left: unknown, right: unknown, path = '$'): { path: string; before: unknown; after: unknown } | null {
  if (JSON.stringify(left) === JSON.stringify(right)) return null;
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    for (const key of [...new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)])].sort()) {
      const difference = firstDifference(leftRecord[key], rightRecord[key], `${path}.${key}`);
      if (difference) return difference;
    }
  }
  return { path, before: left, after: right };
}
const safeDraft = (draft: Draft | null) => {
  if (!draft) return null;
  const copy = safe(draft) as Draft;
  delete (copy as Record<string, unknown>).audit;
  return copy;
};

test.use({ serviceWorkers: 'block' });

async function newPage(context: BrowserContext): Promise<Page> {
  await seedLocalSession(context, 'admin');
  const page = await context.newPage();
  const session = await page.request.get('/api/auth/session');
  expect(session.status()).toBe(200);
  expect(await session.json()).toMatchObject({ tenant: fixture.tenantId, roles: ['admin'], authMode: 'local-e2e' });
  return page;
}

async function cold(request: APIRequestContext): Promise<Cold> {
  const response = await request.get(`${fixture.gatewayUrl}/qa/coordinate-cold`, { headers: { 'x-qa-leaf-control': fixture.leafControl } });
  expect(response.status()).toBe(200);
  return response.json() as Promise<Cold>;
}

async function selectInitialLine(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.85);
  await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue('Independent line');
}

test('D12 legacy orphan is visible and cannot be saved or published; remapping to a valid owner type recovers', async ({ browser }) => {
  test.skip(!fixture.mode.startsWith('D12'), 'Run in a separate D12 UUID tenant/database');
  test.setTimeout(120000);
  const context = await browser.newContext({ baseURL: fixture.webUrl, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  try {
    const page = await newPage(context);
    const responses: Array<{ status: number; method: string; path: string }> = [];
    page.on('response', response => {
      const url = new URL(response.url());
      if ([taxonomyPath, calibrationPath, publishPath].includes(url.pathname)) responses.push({ status: response.status(), method: response.request().method(), path: url.pathname });
    });
    const taxonomyWait = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET');
    const calibrationWait = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'GET');
    await page.goto(drawingPath, { waitUntil: 'domcontentloaded' });
    expect((await calibrationWait).status()).toBe(200);
    expect((await taxonomyWait).status()).toBe(200);
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    const before = await cold(page.request);
    const staleType = before.alertTypes.find(row => row.key === fixture.typeKey);
    if (fixture.mode === 'D12') {
      expect(staleType).toMatchObject({ enabled: false });
    } else if (fixture.mode === 'D12_SCOPE') {
      expect(staleType).toMatchObject({ enabled: true, scope: { cameraIds: ['another-camera'] } });
    } else {
      expect(staleType).toBeUndefined();
      if (fixture.mode === 'D12_RENAMED')
        expect(before.alertTypes).toContainEqual(expect.objectContaining({ key: 'd12-renamed-renamed-type', enabled: true }));
    }
    expect(before.alertTypes).toContainEqual(expect.objectContaining({ key: fixture.replacementTypeKey, enabled: true }));
    expect(before.draft?.entranceLines[0].rule?.alertTypeKey).toBe(fixture.typeKey);

    await selectInitialLine(page);
    const mapping = page.getByLabel('Alert Type', { exact: true }).first();
    await expect(mapping).toHaveValue(fixture.typeKey);
    const invalidNotice = page.getByRole('alert').filter({ hasText: 'This saved Alert Type is missing or disabled.' });
    if (fixture.mode !== 'D12_SCOPE') await expect(invalidNotice).toBeVisible();
    const summary = page.getByTestId('drawing-alert-type-summary');
    if (fixture.mode === 'D12_SCOPE') {
      await expect(summary).toContainText('Operational');
      await expect(summary).toContainText('Medium');
    }

    const publish = page.getByRole('button', { name: 'Publish Calibration', exact: true });
    const publishEnabled = await publish.isEnabled();
    let publishOutcome: { status: number; method: string; path: string } | null = null;
    if (publishEnabled) {
      const outcome = page.waitForResponse(response => [calibrationPath, publishPath].includes(new URL(response.url()).pathname) && ['PUT', 'POST'].includes(response.request().method()));
      await publish.click();
      const response = await outcome;
      publishOutcome = { status: response.status(), method: response.request().method(), path: new URL(response.url()).pathname };
      expect([400, 409, 422]).toContain(response.status());
    }
    const name = page.getByLabel('Rule name', { exact: true });
    await name.fill('D12 retained orphan draft');
    const saveWait = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    const saveResponse = await saveWait;
    expect([400, 409, 422]).toContain(saveResponse.status());
    const saveRefusalBody = await saveResponse.json().catch(() => null) as { detail?: unknown } | null;
    expect(typeof saveRefusalBody?.detail).toBe('string');
    await expect(page.getByText(saveRefusalBody!.detail as string, { exact: true }).first()).toBeVisible();
    await expect(name).toHaveValue('D12 retained orphan draft');
    await expect(mapping).toHaveValue(fixture.typeKey);
    const afterRefusal = await cold(page.request);
    expect(safeDraft(afterRefusal.draft)).toEqual(safeDraft(before.draft));
    expect(afterRefusal.published).toBeNull();
    expect(afterRefusal.counts).toEqual(before.counts);

    await mapping.selectOption(fixture.replacementTypeKey!);
    await expect(invalidNotice).toHaveCount(0);
    const recoveredSave = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    expect((await recoveredSave).status()).toBe(200);
    const afterRecovery = await cold(page.request);
    expect(afterRecovery.draft?.entranceLines[0]).toMatchObject({ name: 'D12 retained orphan draft', rule: { alertTypeKey: fixture.replacementTypeKey } });
    expect(afterRecovery.counts).toMatchObject({ drafts: 1, published: 0 });
    const metadataSummary = await summary.innerText();
    await expect(summary).toContainText('Suspicious');
    await expect(summary).toContainText('High');
    await expect(summary).toContainText('WhatsApp');
    await expect(summary).toContainText('Email');
    expect(metadataSummary).not.toContain('taxonomy-fixture@example.test');
    expect(metadataSummary).not.toContain('synthetic-channel-recipient');
    writeFileSync(`${fixture.evidencePrefix}-D12.json`, JSON.stringify({ variant: fixture.mode, before, afterRefusal, afterRecovery, responses, publishEnabled, publishOutcome, saveRefusal: { status: saveResponse.status(), body: saveRefusalBody }, invalidKeyVisible: fixture.mode !== 'D12_SCOPE' || Boolean(saveRefusalBody?.detail), metadataSummary, summaryChecks: { category: 'Suspicious', severity: 'High', channels: ['WhatsApp', 'Email'], recipientValuesNotShown: true }, remappedTo: fixture.replacementTypeKey, seededStateLimit: 'The stale taxonomy state is a declared historical direct-Mongo fixture, not a successful supported owner mutation; supported in-use mutation refusals are in the separate native lifecycle receipt.' }, null, 2), { flag: 'wx' });
  } finally {
    await context.close();
  }
});

test('D13 untouched legacy mapping publishes, while clearing it from an edited rule cannot publish; count-only exemption remains separate', async ({ browser }) => {
  test.skip(fixture.mode !== 'D13', 'Run in a separate D13 UUID tenant/database');
  test.setTimeout(120000);
  const context = await browser.newContext({ baseURL: fixture.webUrl, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  try {
    const page = await newPage(context);
    const responses: Array<{ status: number; method: string; path: string }> = [];
    page.on('response', response => {
      const url = new URL(response.url());
      if ([taxonomyPath, calibrationPath, publishPath].includes(url.pathname)) responses.push({ status: response.status(), method: response.request().method(), path: url.pathname });
    });
    const taxonomyWait = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET');
    const calibrationWait = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'GET');
    await page.goto(drawingPath, { waitUntil: 'domcontentloaded' });
    expect((await calibrationWait).status()).toBe(200);
    expect((await taxonomyWait).status()).toBe(200);
    const before = await cold(page.request);
    expect(before.alertTypes).toContainEqual(expect.objectContaining({ key: fixture.typeKey, enabled: true }));
    expect(before.published).toBeNull();
    expect(before.draft?.drawingRuleSet).toBeUndefined();
    expect(before.published?.drawingRuleSet).toBeUndefined();
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    await selectInitialLine(page);
    const mapping = page.getByLabel('Alert Type', { exact: true }).first();
    await expect(mapping).toHaveValue(fixture.typeKey);
    const publish = page.getByRole('button', { name: 'Publish Calibration', exact: true });
    await expect(publish).toBeEnabled();
    const untouchedPublish = page.waitForResponse(response => new URL(response.url()).pathname === publishPath && response.request().method() === 'POST');
    await publish.click();
    const untouchedResult = await untouchedPublish;
    expect([200, 201]).toContain(untouchedResult.status());
    const afterUntouched = await cold(page.request);
    expect(afterUntouched.published?.entranceLines[0].rule?.alertTypeKey).toBe(fixture.typeKey);

    await mapping.selectOption('');
    await expect(mapping).toHaveValue('');
    const blockedByClient = !(await publish.isEnabled());
    expect(blockedByClient).toBe(false);
    const editedDraftSave = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'PUT');
    const editedPublish = page.waitForResponse(response => new URL(response.url()).pathname === publishPath && response.request().method() === 'POST');
    await publish.click();
    const [draftSaveResponse, publishResponse] = await Promise.all([editedDraftSave, editedPublish]);
    expect(draftSaveResponse.status()).toBe(200);
    expect(publishResponse.status()).toBe(400);
    const publishRefusal = await publishResponse.json() as { detail?: unknown };
    expect(typeof publishRefusal.detail).toBe('string');
    expect(publishRefusal.detail).toBe('Alert Type is required for edited alert rule independent-line');
    await expect(page.getByText(publishRefusal.detail as string, { exact: true })).toBeVisible();
    const afterEditedAttempt = await cold(page.request);
    const blockedByOwner = [400, 409, 422].includes(publishResponse.status());
    const publishedBefore = safe(afterUntouched.published);
    const publishedAfter = safe(afterEditedAttempt.published);
    const publicationChangedKeys = [...new Set([...Object.keys(publishedBefore ?? {}), ...Object.keys(publishedAfter ?? {})])]
      .filter(key => JSON.stringify(publishedBefore?.[key]) !== JSON.stringify(publishedAfter?.[key]));
    const rawPublishedBefore = safe(afterUntouched.rawPublished);
    const rawPublishedAfter = safe(afterEditedAttempt.rawPublished);
    const rawPublicationChangedKeys = [...new Set([...Object.keys(rawPublishedBefore ?? {}), ...Object.keys(rawPublishedAfter ?? {})])]
      .filter(key => JSON.stringify(rawPublishedBefore?.[key]) !== JSON.stringify(rawPublishedAfter?.[key]));
    const publicationUnchanged = JSON.stringify(publishedAfter) === JSON.stringify(publishedBefore);
    const rawPublicationUnchanged = JSON.stringify(rawPublishedAfter) === JSON.stringify(rawPublishedBefore);
    const publicationFirstDifference = firstDifference(publishedBefore, publishedAfter);
    const rawPublicationFirstDifference = firstDifference(rawPublishedBefore, rawPublishedAfter);
    const editedDraftHasNoType = !afterEditedAttempt.draft?.entranceLines[0].rule?.alertTypeKey;
    const countsUnchanged = JSON.stringify(afterEditedAttempt.counts) === JSON.stringify(afterUntouched.counts);
    const evidence = { before, afterUntouched, afterEditedAttempt, responses, untouchedPublishStatus: untouchedResult.status(), editedDraftSave: { status: draftSaveResponse.status() }, editedPublishOutcome: { status: publishResponse.status(), method: publishResponse.request().method(), path: new URL(publishResponse.url()).pathname, detail: publishRefusal.detail }, blockedByClient, blockedByOwner, publicationUnchanged, publicationChangedKeys, publicationFirstDifference, rawPublicationUnchanged, rawPublicationChangedKeys, rawPublicationFirstDifference, rawPublishedBefore, rawPublishedAfter, editedDraftHasNoType, countsUnchanged, legacyCalibrationShape: 'schemaVersion-1 calibration with no drawingRuleSet; existing geometry rule mapping is retained through untouched publish', countOnlyCompanion: 'D11 separate fresh-tenant proof: empty actual taxonomy, count_net draft remained publish-enabled and cold-saved with no Alert Type mapping.' };
    writeFileSync(`${fixture.evidencePrefix}-D13.json`, JSON.stringify(evidence, null, 2), { flag: 'wx' });
    expect(editedDraftHasNoType).toBe(true);
    expect(publicationUnchanged).toBe(true);
    expect(rawPublicationUnchanged).toBe(true);
    expect(countsUnchanged).toBe(true);
    expect(blockedByOwner).toBe(true);
  } finally {
    await context.close();
  }
});
