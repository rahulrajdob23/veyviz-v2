import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const fixturePath = process.env.DRAWING_COORDINATE_MANIFEST;
if (!fixturePath) throw new Error('Requires the D10 native taxonomy timeout fixture');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
  mode: 'D10'; tenantId: string; registryId: string; webUrl: string; gatewayUrl: string;
  leafControl: string; initialEvents: number; evidencePrefix: string;
};
type Rule = { ruleId?: string; countBehavior?: string; alertTypeKey?: string | null; [key: string]: unknown };
type Draft = { entranceLines: Array<{ id: string; name: string; rule?: Rule; [key: string]: unknown }>; [key: string]: unknown };
type AlertType = { key: string; enabled: boolean };
type Cold = { draft: Draft; published: unknown; alertTypes: AlertType[]; counts: { drafts: number; published: number; frames: number; events: number } };
const drawingPath = `/en/admin/tools/drawing?cameraId=${encodeURIComponent(fixture.registryId)}`;
const calibrationPath = `/web-api/topology/cameras/${fixture.registryId}/calibration`;
const taxonomyPath = '/web-api/alert-types';
test.use({ serviceWorkers: 'block' });

async function cold(request: APIRequestContext): Promise<Cold> {
  const response = await request.get(`${fixture.gatewayUrl}/qa/coordinate-cold`, { headers: { 'x-qa-leaf-control': fixture.leafControl } });
  expect(response.status()).toBe(200);
  return response.json() as Promise<Cold>;
}

async function newPage(context: BrowserContext): Promise<Page> {
  await seedLocalSession(context, 'admin');
  const page = await context.newPage();
  const response = await page.request.get('/api/auth/session');
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ tenant: fixture.tenantId, roles: ['admin'], authMode: 'local-e2e' });
  return page;
}

async function selectInitialLine(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const box = await page.getByTestId('drawing-interaction-canvas').boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.85);
  await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue('Independent line');
}

test('D10 actual taxonomy RPC timeout blocks mapping and publish; retry reaches owner without losing unsaved input', async ({ browser }) => {
  test.skip(fixture.mode !== 'D10', 'Use a separate D10 timeout UUID tenant/database');
  test.setTimeout(90000);
  const context = await browser.newContext({ baseURL: fixture.webUrl, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const responses: Array<{ status: number; body: unknown }> = [];
  const writes: string[] = [];
  try {
    const page = await newPage(context);
    page.on('response', async response => {
      if (new URL(response.url()).pathname === taxonomyPath) responses.push({ status: response.status(), body: await response.json().catch(() => null) });
    });
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === calibrationPath && ['PUT', 'POST'].includes(request.method())) writes.push(`${request.method()} ${path}`);
      if (path === `${calibrationPath}/publish`) writes.push(`${request.method()} ${path}`);
    });
    let taxonomySettled = false;
    const firstTaxonomy = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET').then(response => {
      taxonomySettled = true;
      return response;
    });
    const calibration = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'GET');
    await page.goto(drawingPath, { waitUntil: 'domcontentloaded' });
    expect((await calibration).status()).toBe(200);
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    await selectInitialLine(page);
    const name = page.getByLabel('Rule name', { exact: true });
    await name.fill('D10 retained unsaved timeout rule');
    const mapping = page.getByLabel('Alert Type', { exact: true }).first();
    const mappingBlockedDuringLoad = await mapping.isDisabled();
    expect(taxonomySettled).toBe(false);
    const publish = page.getByRole('button', { name: 'Publish Calibration', exact: true });
    const publicationBlockedDuringLoad = (await publish.count()) === 0 || !(await publish.isEnabled());
    const timedOut = await firstTaxonomy;
    const timeoutBody = await timedOut.json().catch(() => null) as { status?: number; detail?: string } | null;
    expect(timedOut.status()).toBe(504);
    expect(timeoutBody?.status).toBe(504);
    await expect(page.getByText(/Alert Types could not be loaded|Could not load Alert Types/).first()).toBeVisible();
    const mappingBlockedAfterTimeout = await mapping.isDisabled();
    const publicationBlockedAfterTimeout = (await publish.count()) === 0 || !(await publish.isEnabled());
    await expect(name).toHaveValue('D10 retained unsaved timeout rule');
    expect(writes).toEqual([]);

    const retry = page.getByRole('button', { name: /Retry/ }).first();
    const recovered = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET');
    await retry.click();
    const success = await recovered;
    expect(success.status()).toBe(200);
    expect(await success.json()).toEqual([expect.objectContaining({ key: 'd10-owned-type', enabled: true })]);
    await expect(mapping).toBeEnabled();
    await expect(publish).toBeEnabled();
    await expect(name).toHaveValue('D10 retained unsaved timeout rule');
    expect(writes).toEqual([]);

    const owner = await cold(page.request);
    expect(owner.counts).toEqual({ drafts: 1, published: 0, frames: 1, events: fixture.initialEvents });
    expect(owner.published).toBeNull();
    expect(owner.alertTypes).toEqual([expect.objectContaining({ key: 'd10-owned-type', enabled: true })]);
    expect(owner.draft.entranceLines[0]).toMatchObject({ id: 'independent-line', name: 'Independent line', rule: { countBehavior: 'count_net', alertTypeKey: 'd10-owned-type' } });
    writeFileSync(`${fixture.evidencePrefix}-D10-timeout.json`, JSON.stringify({
      timeout: { status: timedOut.status(), body: timeoutBody, rpcTimeoutMs: 3000, actualOwnerReplyDelayMs: 4500 },
      retryStatus: success.status(), responses, writes, mappingBlockedDuringLoad, mappingBlockedAfterTimeout,
      publicationBlockedDuringLoad, publicationBlockedAfterTimeout, unsavedValueAfterRetry: await name.inputValue(), owner,
      faultMethod: 'actual Alerts-owner TCP handler delayed its real response beyond Gateway ALERT_TYPES_INTERNAL_RPC_TIMEOUT_MS; no browser/product route response was fulfilled',
    }, null, 2), { flag: 'wx' });
    expect(mappingBlockedDuringLoad).toBe(true);
    expect(mappingBlockedAfterTimeout).toBe(true);
    expect(publicationBlockedDuringLoad).toBe(true);
    expect(publicationBlockedAfterTimeout).toBe(true);
  } finally {
    await context.close();
  }
});
