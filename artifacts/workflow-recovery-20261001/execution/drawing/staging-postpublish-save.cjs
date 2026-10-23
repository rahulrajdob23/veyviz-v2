const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const directory = path.resolve('artifacts/workflow-recovery-20261001/execution/drawing');
const fixture = JSON.parse(fs.readFileSync(path.join(directory, 'staging-fixture-journey.json'), 'utf8')).fixture;
if (fixture.registryId !== 'workflow-recovery-drawing-20261002-6136987f-camera') throw new Error('Only the established task-owned camera is authorized');
const proof = { sourceRevision: 'staging unchanged; local repair not deployed', fixture, writes: [] };
async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 1000 } });
  await context.addCookies(JSON.parse(process.env.STAGING_QA_COOKIES));
  const base = 'https://staging.veyviz.com';
  const endpoint = `/web-api/topology/cameras/${fixture.registryId}/calibration`;
  try {
    const before = await context.request.get(base + endpoint);
    if (!before.ok()) throw new Error(`Owner read failed ${before.status()}`);
    proof.before = await before.json();
    const published = proof.before.data.published;
    const geometry = published?.perimeterPolygons?.[0];
    if (!geometry?.name.startsWith('workflow-recovery-drawing-20261002-6136987f')) throw new Error('Run-owned geometry guard failed');
    const page = await context.newPage();
    page.on('response', async (response) => {
      if (new URL(response.url()).pathname.startsWith(endpoint) && response.request().method() !== 'GET') {
        try { proof.writes.push({ url: new URL(response.url()).pathname, status: response.status(), request: response.request().postDataJSON(), result: await response.json() }); } catch {}
      }
    });
    await page.goto(`${base}/en/admin/tools/drawing?cameraId=${fixture.registryId}&ruleId=${geometry.rule.ruleId}`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Rule name', { exact: true }).waitFor({ timeout: 30000 });
    await page.getByLabel('Rule name', { exact: true }).fill('workflow-recovery-drawing-20261002-6136987f count-only before second publish');
    let saving = page.waitForResponse((r) => new URL(r.url()).pathname === endpoint && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    proof.prePublishSaveStatus = (await saving).status();
    if (proof.prePublishSaveStatus !== 200) throw new Error('Pre-publish save failed');
    const publishing = page.waitForResponse((r) => new URL(r.url()).pathname === `${endpoint}/publish` && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Publish Calibration', exact: true }).click();
    proof.publishStatus = (await publishing).status();
    if (proof.publishStatus !== 201) throw new Error('Publish failed');
    await page.getByRole('button', { name: 'Publish Calibration', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    const canvas = page.getByTestId('drawing-interaction-canvas');
    const bounds = await canvas.boundingBox();
    await canvas.click({ position: { x: bounds.width * .6, y: bounds.height * .3 } });
    await page.getByLabel('Rule name', { exact: true }).fill('workflow-recovery-drawing-20261002-6136987f count-only after publish');
    saving = page.waitForResponse((r) => new URL(r.url()).pathname === endpoint && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    const failed = await saving;
    proof.postPublishSaveStatus = failed.status();
    proof.postPublishSaveRequest = failed.request().postDataJSON();
    proof.postPublishSaveResult = await failed.json();
    proof.after = await (await context.request.get(base + endpoint)).json();
    await page.screenshot({ path: path.join(directory, 'staging-postpublish-save.png'), fullPage: true });
    proof.completed = true;
  } finally {
    fs.writeFileSync(path.join(directory, 'staging-postpublish-save.json'), JSON.stringify(proof, null, 2));
    await browser.close();
  }
  process.stdout.write(JSON.stringify({ completed: proof.completed, postPublishSaveStatus: proof.postPublishSaveStatus, expectedDraftUpdatedAt: proof.postPublishSaveRequest?.expectedDraftUpdatedAt }) + '\n');
}
main().catch((error) => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
