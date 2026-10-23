const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { chromium, expect } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const recording = JSON.parse(fs.readFileSync(path.join(__dirname, 'staging-machine-recording.json'), 'utf8'));
assert.equal(recording.completed, true);
assert.match(recording.prefix, /^workflow-owner-20261002-[a-f0-9]{8}$/);
const resume = process.env.STAGING_QA_RESUME_OWN_FIXTURE === '1';
const previous = resume ? JSON.parse(fs.readFileSync(path.join(__dirname, 'staging-forensics.json'), 'utf8')) : null;
const prefix = previous?.prefix ?? `workflow-face-20261002-${crypto.randomUUID().slice(0, 8)}`;
assert.match(prefix, /^workflow-face-20261002-[a-f0-9]{8}$/);
const personId = `${prefix}-person`;
const recordingId = `${recording.prefix}-recording`;
const proof = { prefix, tenantId: 'gated-community', fixture: { personId, recordingId, ...recording.fixture }, steps: [], externalMessages: false };
const scrub = (value) => String(value ?? '').replace(/https?:\/\/\S+/g, '[URL omitted]').slice(0, 450);
async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.addCookies(JSON.parse(process.env.STAGING_QA_COOKIES));
  const call = async (method, route, body) => {
    assert.ok(method === 'GET' || (method === 'POST' && ['/web-api/watchlist', '/web-api/forensics/searches'].includes(route)), 'Unscoped write refused');
    const response = await context.request.fetch(`https://staging.veyviz.com${route}`, { method, data: body, timeout: 45000 });
    let payload; try { payload = await response.json(); } catch { payload = {}; }
    proof.steps.push({ method, route, status: response.status(), responseKeys: Object.keys(payload), ...(response.ok() ? {} : { error: scrub(payload.detail ?? payload.message ?? payload.error) }) });
    return { ok: response.ok(), status: response.status(), data: payload.data ?? payload };
  };
  try {
    // An unmistakable generated test graphic; no biometric accuracy claim.
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#18324b"/><circle cx="128" cy="105" r="56" fill="#e0ae75"/><circle cx="107" cy="96" r="7"/><circle cx="149" cy="96" r="7"/><path d="M105 129 Q128 147 151 129" fill="none" stroke="#18324b" stroke-width="6"/><text x="128" y="214" text-anchor="middle" fill="white" font-size="22">SYNTHETIC QA</text></svg>');
    const image = await sharp(svg).jpeg().toBuffer();
    fs.writeFileSync(path.join(__dirname, `${prefix}-synthetic.jpg`), image);
    if (!resume) {
      const created = await call('POST', '/web-api/watchlist', { id: personId, name: `${prefix} synthetic person`, riskLevel: 'low', enabled: true, similarityThreshold: 0.85, tags: ['workflow-recovery-synthetic'], notes: 'Isolated generated test graphic; alerts muted; no biometric accuracy claim.', faces: [{ id: `${prefix}-face`, label: 'Synthetic QA graphic', dataUrl: `data:image/jpeg;base64,${image.toString('base64')}` }], subscribers: [], alertPolicy: { enabled: false, recipientMode: 'mute', notifications: { email: [], whatsapp: [] } } });
      assert.equal(created.ok, true, `Watchlist creation returned ${created.status}`);
    }
    const cold = await call('GET', `/web-api/watchlist/${personId}`);
    assert.equal(cold.ok, true);
    const person = cold.data.person ?? cold.data;
    assert.equal(person.id, personId);
    assert.equal(person.alertPolicy.enabled, false);
    assert.equal(person.alertPolicy.recipientMode, 'mute');
    proof.watchlist = { coldRead: true, faceCount: person.attachments?.length ?? person.faces?.length ?? 0, notificationsMuted: true };
    const page = await context.newPage();
    await page.route('**/*', (route) => ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method()) ? route.continue() : route.abort());
    await page.goto(`https://staging.veyviz.com/en/watchlist?personId=${personId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('watchlist-people-section')).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(`${prefix} synthetic person`, { exact: true }).first()).toBeVisible({ timeout: 30000 });
    proof.watchlist.browserOwnPersonVisible = true;
    await page.goto(`https://staging.veyviz.com/en/forensics?recordingId=${recordingId}&cameraId=${recording.fixture.cameraId}&siteId=${recording.fixture.siteId}&zoneId=${recording.fixture.zoneId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('forensics-workspace')).toBeVisible({ timeout: 30000 });
    proof.forensicsBrowser = { recordingSourceActive: await page.getByTestId('forensics-source-recording').getAttribute('data-state'), cameraId: await page.getByLabel('Camera ID').inputValue(), siteId: await page.getByLabel('Site ID').inputValue(), zoneId: await page.getByLabel('Zone ID').inputValue() };
    assert.equal(proof.forensicsBrowser.cameraId, recording.fixture.cameraId);
    const started = await call('POST', '/web-api/forensics/searches', { personIds: [personId], source: { type: 'recording', recordingId, cameraId: recording.fixture.cameraId, siteId: recording.fixture.siteId, zoneId: recording.fixture.zoneId } });
    proof.search = { status: started.status, accepted: started.ok, id: started.data.id ?? started.data.searchId ?? started.data.operationId, state: started.data.status ?? started.data.state };
    if (started.ok && proof.search.id) {
      const result = await call('GET', `/web-api/forensics/searches/${proof.search.id}`);
      proof.search.coldReadStatus = result.status;
      proof.search.coldState = result.data.status ?? result.data.state;
      proof.search.taskCounts = result.data.taskCounts;
    }
    proof.completed = started.ok;
    if (!started.ok) process.exitCode = 1;
  } catch (error) { proof.failure = scrub(error.message); process.exitCode = 1; }
  finally {
    await browser.close();
    fs.writeFileSync(path.join(__dirname, 'staging-forensics.json'), JSON.stringify(proof, null, 2) + '\n');
    console.log(JSON.stringify({ prefix, completed: proof.completed ?? false, failure: proof.failure, search: proof.search, artifact: 'execution/owners/staging-forensics.json' }));
  }
}
main().catch((error) => { console.error(scrub(error.message)); process.exitCode = 1; });
