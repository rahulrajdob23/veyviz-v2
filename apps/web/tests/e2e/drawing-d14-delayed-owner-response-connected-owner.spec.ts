import { expect, test, type BrowserContext, type Page, type APIRequestContext } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const manifestPath = process.env.DRAWING_D14_CONNECTED_MANIFEST;
if (!manifestPath) throw new Error('Requires the D14 actual-owner response-gate manifest');
const fixture = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
  tenantId: string;
  registryId: string;
  cameraId: string;
  registryIdB: string;
  cameraIdB: string;
  webUrl: string;
  gatewayUrl: string;
  leafControl: string;
  evidencePrefix: string;
  typeKey: string;
};
type Calibration = { entranceLines: Array<{ id: string; name: string; rule?: { alertTypeKey?: string | null } }>; [key: string]: unknown };
type Cold = { draft: Calibration | null; published: Calibration | null; rawPublished: Record<string, unknown> | null; counts: { drafts: number; published: number; frames: number; events: number } };
type Gate = { armed: string | null; held: { operation: string; status: number; path: string; method: string } | null };

const cameraAPath = `/en/admin/tools/drawing?cameraId=${encodeURIComponent(fixture.registryId)}`;
const cameraCalibrationPathFor = (registryId: string) => `/web-api/topology/cameras/${registryId}/calibration`;
const cameraCalibrationPath = cameraCalibrationPathFor(fixture.registryId);
const cameraCalibrationPathB = cameraCalibrationPathFor(fixture.registryIdB);
const cameraPublishPath = `${cameraCalibrationPath}/publish`;
const gateHeaders = { 'x-qa-leaf-control': fixture.leafControl };
const safe = (value: unknown) => JSON.parse(JSON.stringify(value));

async function cold(request: APIRequestContext, registryId: string): Promise<Cold> {
  const url = new URL(`${fixture.gatewayUrl}/qa/coordinate-cold`);
  url.searchParams.set('registryId', registryId);
  const response = await request.get(url.toString(), { headers: gateHeaders });
  expect(response.status()).toBe(200);
  return response.json() as Promise<Cold>;
}

async function gateStatus(request: APIRequestContext): Promise<Gate> {
  const response = await request.get(`${fixture.gatewayUrl}/qa/d14/status`, { headers: gateHeaders });
  expect(response.status()).toBe(200);
  return response.json() as Promise<Gate>;
}

async function arm(request: APIRequestContext, operation: 'save' | 'publish'): Promise<void> {
  const response = await request.post(`${fixture.gatewayUrl}/qa/d14/arm?operation=${operation}`, { headers: gateHeaders });
  expect(response.status()).toBe(200);
  await expect.poll(async () => (await gateStatus(request)).armed).toBe(operation);
}

async function waitUntilHeld(request: APIRequestContext, operation: 'save' | 'publish'): Promise<Gate['held']> {
  await expect.poll(async () => (await gateStatus(request)).held?.operation ?? null, { timeout: 15000 }).toBe(operation);
  const held = (await gateStatus(request)).held;
  expect(held).toMatchObject({ operation, method: operation === 'save' ? 'PUT' : 'POST' });
  return held;
}

async function release(request: APIRequestContext): Promise<void> {
  const response = await request.post(`${fixture.gatewayUrl}/qa/d14/release`, { headers: gateHeaders });
  expect(response.status()).toBe(204);
}

function cameraPicker(page: Page, name: string) {
  return page.getByRole('combobox').filter({ hasText: name });
}

async function switchCamera(page: Page, from: string, to: string): Promise<void> {
  const path = to === 'Coordinate camera A' ? cameraCalibrationPath : cameraCalibrationPathB;
  const loaded = page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'GET', { timeout: 15000 });
  await cameraPicker(page, from).click();
  await page.getByRole('option', { name: to, exact: true }).click();
  expect((await loaded).status()).toBe(200);
  await expect(cameraPicker(page, to)).toBeVisible();
  await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
}

async function selectLine(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.85);
  await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue(name);
}

test('D14 actual owner responses cannot overwrite another camera and remain discoverable after return', async ({ browser }) => {
  test.setTimeout(90000);
  const context: BrowserContext = await browser.newContext({ baseURL: fixture.webUrl, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  try {
    await seedLocalSession(context, 'admin');
    const page = await context.newPage();
    page.on('dialog', dialog => dialog.accept());
    const ownerResponses: Array<{ operation: string; status: number; method: string; path: string }> = [];
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.pathname === cameraCalibrationPath || url.pathname === cameraPublishPath) {
        if (response.request().method() !== 'GET') ownerResponses.push({ operation: 'owner write', status: response.status(), method: response.request().method(), path: url.pathname });
      }
    });
    const initialLoad = page.waitForResponse(response => new URL(response.url()).pathname === cameraCalibrationPath && response.request().method() === 'GET', { timeout: 15000 });
    await page.goto(cameraAPath, { waitUntil: 'domcontentloaded' });
    expect((await initialLoad).status()).toBe(200);
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    await expect(cameraPicker(page, 'Coordinate camera A')).toBeVisible();
    await selectLine(page, 'Camera A baseline');

    const beforeSaveA = await cold(page.request, fixture.registryId);
    const beforeSaveB = await cold(page.request, fixture.registryIdB);
    expect(beforeSaveA.draft?.entranceLines[0]).toMatchObject({ name: 'Camera A baseline', rule: { alertTypeKey: fixture.typeKey } });
    expect(beforeSaveB.draft?.entranceLines[0]).toMatchObject({ name: 'Camera B baseline', rule: { alertTypeKey: fixture.typeKey } });

    await arm(page.request, 'save');
    await page.getByLabel('Rule name', { exact: true }).fill('Camera A committed by owner');
    const saveAResponse = page.waitForResponse(response => new URL(response.url()).pathname === cameraCalibrationPath && response.request().method() === 'PUT', { timeout: 15000 });
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    const saveGate = await waitUntilHeld(page.request, 'save');
    expect(saveGate?.status).toBe(200);
    const afterOwnerSaveBeforeReply = await cold(page.request, fixture.registryId);
    expect(afterOwnerSaveBeforeReply.draft?.entranceLines[0].name).toBe('Camera A committed by owner');
    await switchCamera(page, 'Coordinate camera A', 'Coordinate camera B');
    await selectLine(page, 'Camera B baseline');
    await page.getByLabel('Rule name', { exact: true }).fill('Camera B unsaved during A save');
    await release(page.request);
    expect((await saveAResponse).status()).toBe(200);
    await expect(cameraPicker(page, 'Coordinate camera B')).toBeVisible();
    await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue('Camera B unsaved during A save');
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
    const afterSaveReplyA = await cold(page.request, fixture.registryId);
    const afterSaveReplyB = await cold(page.request, fixture.registryIdB);
    expect(afterSaveReplyA.draft?.entranceLines[0].name).toBe('Camera A committed by owner');
    expect(afterSaveReplyB.draft?.entranceLines[0].name).toBe('Camera B baseline');

    await switchCamera(page, 'Coordinate camera B', 'Coordinate camera A');
    await selectLine(page, 'Camera A committed by owner');
    expect((await cold(page.request, fixture.registryId)).draft?.entranceLines[0].name).toBe('Camera A committed by owner');

    await arm(page.request, 'publish');
    const publishAResponse = page.waitForResponse(response => new URL(response.url()).pathname === cameraPublishPath && response.request().method() === 'POST', { timeout: 15000 });
    await page.getByRole('button', { name: 'Publish Calibration', exact: true }).click();
    const publishGate = await waitUntilHeld(page.request, 'publish');
    expect([200, 201]).toContain(publishGate?.status);
    const afterOwnerPublishBeforeReply = await cold(page.request, fixture.registryId);
    expect(afterOwnerPublishBeforeReply.published?.entranceLines[0].name).toBe('Camera A committed by owner');
    await switchCamera(page, 'Coordinate camera A', 'Coordinate camera B');
    await selectLine(page, 'Camera B baseline');
    await page.getByLabel('Rule name', { exact: true }).fill('Camera B unsaved during A publish');
    await release(page.request);
    expect([200, 201]).toContain((await publishAResponse).status());
    await expect(cameraPicker(page, 'Coordinate camera B')).toBeVisible();
    await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue('Camera B unsaved during A publish');
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
    const afterPublishA = await cold(page.request, fixture.registryId);
    const afterPublishB = await cold(page.request, fixture.registryIdB);
    expect(afterPublishA.published?.entranceLines[0].name).toBe('Camera A committed by owner');
    expect(afterPublishA.rawPublished?.status).toBe('published');
    expect(afterPublishB.draft?.entranceLines[0].name).toBe('Camera B baseline');

    await switchCamera(page, 'Coordinate camera B', 'Coordinate camera A');
    await selectLine(page, 'Camera A committed by owner');
    await expect(page.getByLabel('Alert Type', { exact: true }).first()).toHaveValue(fixture.typeKey);
    const publicationBeforeRejectedAttempt = await cold(page.request, fixture.registryId);
    const mapping = page.getByLabel('Alert Type', { exact: true }).first();
    await mapping.selectOption('');
    await arm(page.request, 'publish');
    const failedPublishResponse = page.waitForResponse(response => new URL(response.url()).pathname === cameraPublishPath && response.request().method() === 'POST', { timeout: 15000 });
    await page.getByRole('button', { name: 'Publish Calibration', exact: true }).click();
    const failedPublishGate = await waitUntilHeld(page.request, 'publish');
    expect(failedPublishGate?.status).toBe(400);
    const beforeFailureRelease = await cold(page.request, fixture.registryId);
    expect(beforeFailureRelease.draft?.entranceLines[0].rule?.alertTypeKey).toBeFalsy();
    expect(beforeFailureRelease.rawPublished).toEqual(publicationBeforeRejectedAttempt.rawPublished);
    await switchCamera(page, 'Coordinate camera A', 'Coordinate camera B');
    await selectLine(page, 'Camera B baseline');
    await page.getByLabel('Rule name', { exact: true }).fill('Camera B unsaved during rejected publish');
    await release(page.request);
    const failedPublish = await failedPublishResponse;
    expect(failedPublish.status()).toBe(400);
    const refusal = await failedPublish.json() as { detail?: unknown };
    expect(typeof refusal.detail).toBe('string');
    expect(String(refusal.detail).trim().length).toBeGreaterThan(0);
    await expect(cameraPicker(page, 'Coordinate camera B')).toBeVisible();
    await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue('Camera B unsaved during rejected publish');
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
    const afterFailureA = await cold(page.request, fixture.registryId);
    const afterFailureB = await cold(page.request, fixture.registryIdB);
    expect(afterFailureA.draft?.entranceLines[0].rule?.alertTypeKey).toBeFalsy();
    expect(afterFailureA.rawPublished).toEqual(publicationBeforeRejectedAttempt.rawPublished);
    expect(afterFailureB.draft?.entranceLines[0].name).toBe('Camera B baseline');

    await switchCamera(page, 'Coordinate camera B', 'Coordinate camera A');
    await selectLine(page, 'Camera A committed by owner');
    await expect(page.getByLabel('Alert Type', { exact: true }).first()).toHaveValue('');
    const finalA = await cold(page.request, fixture.registryId);
    const finalB = await cold(page.request, fixture.registryIdB);
    expect(finalA.rawPublished).toEqual(publicationBeforeRejectedAttempt.rawPublished);
    expect(finalB.draft?.entranceLines[0].name).toBe('Camera B baseline');
    const evidence = { tenantId: fixture.tenantId, cameraIds: [fixture.registryId, fixture.registryIdB], initial: { cameraA: beforeSaveA, cameraB: beforeSaveB }, afterSave: { gate: saveGate, cameraA: afterSaveReplyA, cameraB: afterSaveReplyB }, afterPublish: { gate: publishGate, cameraA: afterPublishA, cameraB: afterPublishB }, rejectedPublish: { gate: failedPublishGate, response: { status: failedPublish.status(), method: failedPublish.request().method(), detail: refusal.detail }, beforeRelease: beforeFailureRelease, after: { cameraA: afterFailureA, cameraB: afterFailureB } }, final: { cameraA: finalA, cameraB: finalB }, ownerResponses, assertions: { actualSaveCommittedBeforeResponse: true, actualPublishCommittedBeforeResponse: true, failedPublishOwnerRefusal: true, cameraBSelectionAndUnsavedEditsSurvivedEachAResponse: true, cameraAResultsRemainOwnerDiscoverableOnReturn: true, rejectedPublishLeftRawPublishedRowUnchanged: true } };
    writeFileSync(`${fixture.evidencePrefix}-D14-browser.json`, JSON.stringify(evidence, null, 2), { flag: 'wx' });
  } finally {
    await context.close();
  }
});
