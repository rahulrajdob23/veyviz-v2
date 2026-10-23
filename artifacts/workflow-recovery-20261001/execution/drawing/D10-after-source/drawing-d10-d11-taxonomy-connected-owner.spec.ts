import { test, expect, type BrowserContext, type Page, type APIRequestContext } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const fixturePath = process.env.DRAWING_COORDINATE_MANIFEST;
if (!fixturePath) throw new Error('Requires D10/D11 native taxonomy fixture');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
  tenantId: string;
  registryId: string;
  webUrl: string;
  gatewayUrl: string;
  leafControl: string;
  initialEvents: number;
  evidencePrefix: string;
};
type Rule = { ruleId?: string; countBehavior?: string; alertTypeKey?: string | null; [key: string]: unknown };
type Draft = { entranceLines: Array<{ id: string; name: string; rule?: Rule; [key: string]: unknown }>; [key: string]: unknown };
type AlertType = { id?: string; key: string; label: string; enabled: boolean; category: string; defaultSeverity: string };
type Cold = { draft: Draft; published: unknown; alertTypes: AlertType[]; counts: { drafts: number; published: number; frames: number; events: number } };

const drawingPath = `/en/admin/tools/drawing?cameraId=${encodeURIComponent(fixture.registryId)}`;
const calibrationPath = `/web-api/topology/cameras/${fixture.registryId}/calibration`;
const taxonomyPath = '/web-api/alert-types';
const safeDraft = (draft: Draft) => {
  const copy = JSON.parse(JSON.stringify(draft)) as Draft;
  delete (copy as Record<string, unknown>).audit;
  return copy;
};

async function cold(request: APIRequestContext): Promise<Cold> {
  const response = await request.get(`${fixture.gatewayUrl}/qa/coordinate-cold`, {
    headers: { 'x-qa-leaf-control': fixture.leafControl },
  });
  expect(response.status()).toBe(200);
  return response.json() as Promise<Cold>;
}

async function newPage(context: BrowserContext): Promise<Page> {
  await seedLocalSession(context, 'admin');
  const page = await context.newPage();
  const session = await page.request.get('/api/auth/session');
  expect(session.status()).toBe(200);
  expect(await session.json()).toMatchObject({ tenant: fixture.tenantId, roles: ['admin'], authMode: 'local-e2e' });
  return page;
}

async function selectInitialLine(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const canvas = page.getByTestId('drawing-interaction-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.85);
  await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue('Independent line');
}

test.use({ serviceWorkers: 'block' });

test('D10 delayed taxonomy denial blocks mapping/publication, then retry succeeds without losing the unsaved draft', async ({ browser }) => {
  test.skip(fixture.mode !== 'D10', 'Run with a separately seeded mapped D10 UUID tenant/database');
  test.setTimeout(90000);
  const context = await browser.newContext({ baseURL: fixture.webUrl, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const responses: Array<{ status: number; url: string }> = [];
  const writes: string[] = [];
  try {
    const page = await newPage(context);
    page.on('response', response => {
      if (new URL(response.url()).pathname === taxonomyPath) responses.push({ status: response.status(), url: new URL(response.url()).pathname });
    });
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === calibrationPath && ['PUT', 'POST'].includes(request.method())) writes.push(`${request.method()} ${url.pathname}`);
      if (url.pathname === `${calibrationPath}/publish`) writes.push(`${request.method()} ${url.pathname}`);
    });
    let firstTaxonomySettled = false;
    const firstTaxonomy = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET').then(response => { firstTaxonomySettled = true; return response; });
    const calibration = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'GET');
    await page.goto(drawingPath, { waitUntil: 'domcontentloaded' });
    expect((await calibration).status()).toBe(200);
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    await selectInitialLine(page);
    const name = page.getByLabel('Rule name', { exact: true });
    await name.fill('D10 retained unsaved rule');
    const mapping = page.getByLabel('Alert Type', { exact: true }).first();
    const mappingBlockedDuringLoad = await mapping.isDisabled();
    expect(firstTaxonomySettled).toBe(false);
    const publish = page.getByRole('button', { name: 'Publish Calibration', exact: true });
    const publicationBlockedDuringLoad = (await publish.count()) === 0 || !(await publish.isEnabled());
    const denied = await firstTaxonomy;
    expect(denied.status()).toBe(403);
    await expect(page.getByText(/Alert Types could not be loaded|Could not load Alert Types/).first()).toBeVisible();
    const mappingBlockedAfterFailure = await mapping.isDisabled();
    const publicationBlockedAfterFailure = (await publish.count()) === 0 || !(await publish.isEnabled());
    await expect(name).toHaveValue('D10 retained unsaved rule');
    expect(writes).toEqual([]);

    const retry = page.getByRole('button', { name: /Retry/ }).first();
    const recovered = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET');
    await retry.click();
    const success = await recovered;
    expect(success.status()).toBe(200);
    expect(await success.json()).toEqual([expect.objectContaining({ key: 'd10-owned-type', enabled: true })]);
    await expect(mapping).toBeEnabled();
    await expect(publish).toBeEnabled();
    await expect(name).toHaveValue('D10 retained unsaved rule');
    expect(writes).toEqual([]);

    const owner = await cold(page.request);
    expect(owner.counts).toEqual({ drafts: 1, published: 0, frames: 1, events: fixture.initialEvents });
    expect(owner.published).toBeNull();
    expect(owner.alertTypes).toEqual([expect.objectContaining({ key: 'd10-owned-type', enabled: true })]);
    expect(owner.draft.entranceLines[0]).toMatchObject({ id: 'independent-line', name: 'Independent line', rule: { countBehavior: 'count_net', alertTypeKey: 'd10-owned-type' } });
    const publicationEnabledAfterRetry = await publish.isEnabled();
    const passedBehavior = mappingBlockedDuringLoad && mappingBlockedAfterFailure && publicationBlockedDuringLoad && publicationBlockedAfterFailure && publicationEnabledAfterRetry && writes.length === 0;
    writeFileSync(`${fixture.evidencePrefix}-D10.json`, JSON.stringify({ passedBehavior, acceptanceFinding: !publicationBlockedDuringLoad || !publicationBlockedAfterFailure ? 'Publish Calibration remained enabled while Alert Types were unknown.' : null, responses, mappingBlockedDuringLoad, mappingBlockedAfterFailure, publicationBlockedDuringLoad, publicationBlockedAfterFailure, publicationEnabledAfterRetry, writes, unsavedValueAfterRetry: await name.inputValue(), owner }, null, 2), { flag: 'wx' });
    expect(mappingBlockedDuringLoad).toBe(true);
    expect(mappingBlockedAfterFailure).toBe(true);
    expect(publicationBlockedDuringLoad).toBe(true);
    expect(publicationBlockedAfterFailure).toBe(true);
  } finally {
    await context.close();
  }
});

test('D11 empty taxonomy opens Settings in a new tab and retains the unsaved count-only draft', async ({ browser }) => {
  test.skip(fixture.mode !== 'D11', 'Run with a separately seeded D11 UUID tenant/database');
  test.setTimeout(120000);
  const context = await browser.newContext({ baseURL: fixture.webUrl, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  try {
    const page = await newPage(context);
    const navigationDialogs: Array<{ message: string; action: 'accept' | 'dismiss' }> = [];
    let nextNavigationDialogAction: 'accept' | 'dismiss' = 'dismiss';
    page.on('dialog', async dialog => {
      const action = nextNavigationDialogAction;
      navigationDialogs.push({ message: dialog.message(), action });
      if (action === 'accept') await dialog.accept();
      else await dialog.dismiss();
    });
    const taxonomy = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET');
    const calibration = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'GET');
    await page.goto(drawingPath, { waitUntil: 'domcontentloaded' });
    expect((await calibration).status()).toBe(200);
    expect((await taxonomy).status()).toBe(200);
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    const before = await cold(page.request);
    expect(before.alertTypes).toEqual([]);
    expect(before.draft.entranceLines[0].rule).toMatchObject({ countBehavior: 'count_net' });
    await selectInitialLine(page);
    const noMapping = page.getByLabel('Alert Type', { exact: true }).first();
    expect(await noMapping.inputValue()).toBe('');
    await expect(page.getByRole('button', { name: 'Publish Calibration', exact: true })).toBeEnabled();
    const name = page.getByLabel('Rule name', { exact: true });
    await name.fill('D11 recoverable count-only draft');
    const settings = page.getByRole('link', { name: 'Open Alert Type Settings in a new tab', exact: true });
    await expect(settings).toBeVisible();
    const settingsTabPromise = context.waitForEvent('page');
    await settings.click();
    const settingsPage = await settingsTabPromise;
    await expect(settingsPage).toHaveURL(/\/en\/settings/);
    await expect(page).toHaveURL(new RegExp(`/en/admin/tools/drawing\\?cameraId=${fixture.registryId}`));
    await expect(name).toHaveValue('D11 recoverable count-only draft');
    expect(navigationDialogs).toEqual([]);
    expect(context.pages()).toHaveLength(2);
    const addType = settingsPage.getByRole('button', { name: /Add type/i });
    await expect(addType).toBeEnabled();
    await addType.click();
    const dialog = settingsPage.getByRole('dialog').last();
    const post = settingsPage.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'POST');
    await dialog.locator('input').first().fill('D11 Native Taxonomy');
    await dialog.getByRole('button', { name: /Save changes/i }).click();
    const saved = await post;
    expect(saved.status()).toBe(201);
    const created = await saved.json() as AlertType;
    expect(created).toMatchObject({ key: expect.any(String), label: 'D11 Native Taxonomy', enabled: true });
    const afterCreate = await cold(settingsPage.request);
    expect(afterCreate.alertTypes).toContainEqual(expect.objectContaining({ key: created.key, label: created.label, enabled: true }));
    await settingsPage.close();
    expect(context.pages()).toHaveLength(1);
    await expect(name).toHaveValue('D11 recoverable count-only draft');
    await expect(noMapping).toHaveValue('');
    const saveDraft = page.getByRole('button', { name: 'Save Draft', exact: true });
    await expect(saveDraft).toBeEnabled();
    const savedDraftResponse = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'PUT');
    await saveDraft.click();
    expect((await savedDraftResponse).status()).toBe(200);
    const coldAfterDraft = await cold(page.request);
    expect(coldAfterDraft.draft.entranceLines[0].name).toBe('D11 recoverable count-only draft');
    expect(coldAfterDraft.draft.entranceLines[0].rule?.countBehavior).toBe('count_net');
    expect(coldAfterDraft.draft.entranceLines[0].rule?.alertTypeKey ?? null).toBeNull();
    expect(coldAfterDraft.alertTypes).toContainEqual(expect.objectContaining({ key: created.key, enabled: true }));
    writeFileSync(`${fixture.evidencePrefix}-D11.json`, JSON.stringify({ created, before, afterCreate, coldAfterDraft, navigationDialogs, settingsOpenedInNewTab: true, settingsTabCount: 2, originalNameAfterReturn: await name.inputValue(), finalContextPageCount: context.pages().length, selectedAlertType: await noMapping.inputValue() }, null, 2), { flag: 'wx' });
  } finally {
    await context.close();
  }
});
