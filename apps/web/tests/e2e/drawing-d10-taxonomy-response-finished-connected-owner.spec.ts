import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

const fixturePath = process.env.DRAWING_COORDINATE_MANIFEST;
if (!fixturePath) throw new Error('Requires the D10 taxonomy response-finished diagnostic fixture');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
  mode: 'D10'; tenantId: string; registryId: string; webUrl: string; gatewayUrl: string;
  leafControl: string; initialEvents: number; evidencePrefix: string;
};
type Draft = { entranceLines: Array<{ id: string; name: string; rule?: Record<string, unknown> }> };
type Cold = { draft: Draft; published: unknown; counts: { drafts: number; published: number; frames: number; events: number } };
const drawingPath = `/en/admin/tools/drawing?cameraId=${encodeURIComponent(fixture.registryId)}`;
const calibrationPath = `/web-api/topology/cameras/${fixture.registryId}/calibration`;
const taxonomyPath = '/web-api/alert-types';
test.use({ serviceWorkers: 'block' });

async function cold(request: APIRequestContext): Promise<Cold> {
  const response = await request.get(`${fixture.gatewayUrl}/qa/coordinate-cold`, { headers: { 'x-qa-leaf-control': fixture.leafControl } });
  expect(response.status()).toBe(200);
  return response.json() as Promise<Cold>;
}

async function selectInitialLine(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const box = await page.getByTestId('drawing-interaction-canvas').boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.85);
  await expect(page.getByLabel('Rule name', { exact: true })).toHaveValue('Independent line');
}

test('D10 records bounded response.finished after the actual owner taxonomy RPC timeout', async ({ browser }) => {
  test.skip(fixture.mode !== 'D10', 'Use a separate D10 timeout UUID tenant/database');
  test.setTimeout(60000);
  const context = await browser.newContext({ baseURL: fixture.webUrl, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const writes: string[] = [];
  try {
    await seedLocalSession(context, 'admin');
    const page = await context.newPage();
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === calibrationPath && ['PUT', 'POST'].includes(request.method())) writes.push(`${request.method()} ${path}`);
      if (path === `${calibrationPath}/publish`) writes.push(`${request.method()} ${path}`);
    });
    const taxonomy = page.waitForResponse(response => new URL(response.url()).pathname === taxonomyPath && response.request().method() === 'GET');
    const calibration = page.waitForResponse(response => new URL(response.url()).pathname === calibrationPath && response.request().method() === 'GET');
    await page.goto(drawingPath, { waitUntil: 'domcontentloaded' });
    expect((await calibration).status()).toBe(200);
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    await selectInitialLine(page);
    const name = page.getByLabel('Rule name', { exact: true });
    await name.fill('D10 retained unsaved timeout rule');

    const response = await taxonomy;
    let finishedTimer: ReturnType<typeof setTimeout> | undefined;
    const finished = await Promise.race([
      response.finished().then(error => ({ completed: true, error: error?.message ?? null })),
      new Promise<{ completed: false; timeoutMs: number }>(resolve => { finishedTimer = setTimeout(() => resolve({ completed: false, timeoutMs: 5000 }), 5000); }),
    ]);
    if (finishedTimer) clearTimeout(finishedTimer);
    await expect(page.getByText(/Alert Types could not be loaded|Could not load Alert Types/).first()).toBeVisible();
    await expect(name).toHaveValue('D10 retained unsaved timeout rule');
    const mapping = page.getByLabel('Alert Type', { exact: true }).first();
    const mappingDisabledAfterTimeout = await mapping.isDisabled();
    const publish = page.getByRole('button', { name: 'Publish Calibration', exact: true });
    const publicationBlockedAfterTimeout = (await publish.count()) === 0 || !(await publish.isEnabled());
    const retry = page.getByRole('button', { name: /Retry/ }).first();
    const recovered = page.waitForResponse(candidate => new URL(candidate.url()).pathname === taxonomyPath && candidate.request().method() === 'GET');
    await retry.click();
    const retryResponse = await recovered;
    const retryBody = await retryResponse.json().catch(() => null);
    await expect(mapping).toBeEnabled();
    await expect(publish).toBeEnabled();
    await expect(name).toHaveValue('D10 retained unsaved timeout rule');
    const owner = await cold(page.request);
    const evidence = {
      status: response.status(),
      contentType: response.headers()['content-type'] ?? null,
      responseFinished: finished,
      mappingDisabledAfterTimeout,
      publicationBlockedAfterTimeout,
      retryStatus: retryResponse.status(),
      retryBody,
      unsavedValue: await name.inputValue(),
      writes,
      owner,
      faultMethod: 'actual Alerts owner response delayed beyond the Gateway RPC timeout; browser/product responses are not intercepted or fulfilled',
    };
    writeFileSync(`${fixture.evidencePrefix}-D10-response-finished.json`, JSON.stringify(evidence, null, 2), { flag: 'wx' });
    expect(response.status()).toBe(504);
    expect(retryResponse.status()).toBe(200);
    expect(retryBody).toEqual([expect.objectContaining({ key: 'd10-owned-type', enabled: true })]);
    expect(mappingDisabledAfterTimeout).toBe(true);
    expect(publicationBlockedAfterTimeout).toBe(true);
    expect(writes).toEqual([]);
  } finally {
    await context.close();
  }
});
