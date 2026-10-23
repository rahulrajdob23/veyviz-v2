const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const sharp = require('sharp');

const directory = path.resolve('artifacts/workflow-recovery-20261001/execution/drawing');
const prefix = `workflow-recovery-drawing-20261002-${crypto.randomUUID().slice(0, 8)}`;
const proof = { sourceRevision: 'staging unchanged; local repair not deployed', syntheticInput: 'Generated 640x360 PNG and run-owned topology fixture', prefix, steps: [] };
async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 1000 } });
  await context.addCookies(JSON.parse(process.env.STAGING_QA_COOKIES));
  const base = 'https://staging.veyviz.com';
  const siteId = `${prefix}-site`, agentId = `${prefix}-floor`, registryId = `${prefix}-camera`;
  proof.fixture = { tenant: 'gated-community', siteId, agentId, registryId };
  async function request(method, url, body) {
    const allowedWrites = ['/web-api/sites', '/web-api/agents/register', '/web-api/cameras/register', `/web-api/topology/cameras/${registryId}/calibration-frame`, `/web-api/topology/cameras/${registryId}/calibration`];
    if (method !== 'GET' && !allowedWrites.includes(url)) throw new Error('Unleased fixture write refused');
    const response = await context.request.fetch(`${base}${url}`, { method, data: body });
    const payload = await response.json();
    proof.steps.push({ method, url, status: response.status(), body: method === 'GET' ? undefined : body && { ...body, imageBase64: body.imageBase64 ? '[synthetic PNG omitted]' : undefined }, result: payload });
    if (!response.ok()) throw new Error(`${method} ${url}: ${response.status()}`);
    return payload.data ?? payload;
  }
  try {
    const sites = await request('GET', '/web-api/sites');
    const rows = Array.isArray(sites) ? sites : sites.items ?? [];
    if (rows.some((row) => row.id === siteId)) throw new Error('Fixture site already exists; refusing overwrite');
    await request('POST', '/web-api/sites', { id: siteId, name: `${prefix} synthetic Drawing test` });
    await request('POST', '/web-api/agents/register', { id: agentId, siteId, name: `${prefix} isolated floor` });
    await request('POST', '/web-api/cameras/register', { id: registryId, agentId, siteId, cameraId: registryId, name: `${prefix} synthetic camera`, rtspUrl: 'rtsp://synthetic.invalid/workflow-recovery', permitted: true, labels: ['workflow-recovery-synthetic'], enabledAiRuleIntents: ['queue_zone', 'count_zone'] });
    const before = await request('GET', `/web-api/topology/cameras/${registryId}/calibration`);
    if (before.draft || before.published) throw new Error('Fixture camera was not empty');
    const imageBase64 = (await sharp({ create: { width: 640, height: 360, channels: 3, background: '#1e293b' } }).png().toBuffer()).toString('base64');
    const frame = await request('POST', `/web-api/topology/cameras/${registryId}/calibration-frame`, { streamVariant: 'sd', width: 640, height: 360, rotationDegrees: 0, mirrored: false, mimeType: 'image/png', imageBase64, capturedAt: new Date().toISOString() });
    await request('PUT', `/web-api/topology/cameras/${registryId}/calibration`, { expectedDraftUpdatedAt: null, frame: { sourceFrameId: frame.frameId, frameHash: frame.frameHash, streamVariant: 'sd', width: 640, height: 360, rotationDegrees: 0, mirrored: false }, entranceLines: [], perimeterPolygons: [], ignoreRegions: [] });
    const page = await context.newPage();
    const writes = [];
    page.on('response', async (response) => {
      if (response.url().includes(`/topology/cameras/${registryId}/`) && response.request().method() !== 'GET') {
        try { writes.push({ url: new URL(response.url()).pathname, status: response.status(), request: response.request().postDataJSON(), result: await response.json() }); } catch {}
      }
    });
    await page.goto(`${base}/en/admin/tools/drawing?cameraId=${registryId}`, { waitUntil: 'domcontentloaded' });
    const canvas = page.getByTestId('drawing-interaction-canvas');
    await canvas.waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Count Zone', exact: true }).click();
    const bounds = await canvas.boundingBox();
    for (const point of [[.2, .2], [.7, .2], [.7, .7]]) await canvas.click({ position: { x: bounds.width * point[0], y: bounds.height * point[1] } });
    await canvas.dblclick({ position: { x: bounds.width * .7, y: bounds.height * .7 } });
    const displayedId = page.getByText('Rule ID', { exact: true }).locator('..').locator('span').last();
    proof.creation = { displayedRuleId: await displayedId.textContent(), automaticallySelected: await page.getByTestId('measurement-classification').isVisible() };
    await page.screenshot({ path: path.join(directory, `${prefix}-created.png`), fullPage: true });
    if (!proof.creation.automaticallySelected) {
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      await canvas.click({ position: { x: bounds.width * .6, y: bounds.height * .3 } });
      proof.manualSelectionRequired = true;
    }
    await page.getByLabel('Rule name', { exact: true }).fill(`${prefix} count-only polygon`);
    const savedResponse = page.waitForResponse((response) => response.url().endsWith(`/${registryId}/calibration`) && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    proof.savedStatus = (await savedResponse).status();
    await request('GET', `/web-api/topology/cameras/${registryId}/calibration`);
    const publishedResponse = page.waitForResponse((response) => response.url().endsWith(`/${registryId}/calibration/publish`) && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Publish Calibration', exact: true }).click();
    proof.publishedStatus = (await publishedResponse).status();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    proof.afterPublish = { displayedRuleId: await displayedId.textContent(), selectionVisible: await page.getByTestId('measurement-classification').isVisible() };
    await page.reload({ waitUntil: 'domcontentloaded' });
    await canvas.waitFor({ timeout: 30000 });
    proof.coldReadback = await request('GET', `/web-api/topology/cameras/${registryId}/calibration`);
    proof.browserWrites = writes;
    proof.completed = true;
  } catch (error) { proof.failure = error.message; process.exitCode = 1; }
  finally {
    fs.writeFileSync(path.join(directory, 'staging-fixture-journey.json'), JSON.stringify(proof, null, 2));
    await browser.close();
    console.log(JSON.stringify({ prefix, completed: proof.completed ?? false, creation: proof.creation, savedStatus: proof.savedStatus, publishedStatus: proof.publishedStatus, failure: proof.failure, artifact: 'execution/drawing/staging-fixture-journey.json' }));
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
