const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require(path.resolve('apps/web/node_modules/playwright'));
const { encode } = require(path.resolve('apps/web/node_modules/next-auth/jwt'));

const runId = randomUUID();
const fixturePath = process.env.V03_FIXTURE_PATH;
const baseUrl = process.env.V03_BASE_URL;
assert.ok(fixturePath, 'V03_FIXTURE_PATH must name the immutable native-owner fixture receipt');
assert.ok(baseUrl, 'V03_BASE_URL must name the leased local Web URL');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const base = new URL(baseUrl);
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Only the isolated local Web runtime is allowed');
for (const key of ['tenantId', 'recordingId', 'cameraId', 'tStart', 'tEnd', 'filterFrom', 'filterTo']) {
  assert.ok(fixture[key] !== undefined && fixture[key] !== null, `Native fixture is missing ${key}`);
}
assert.ok(fixture.filterTo < fixture.tStart || fixture.filterFrom > fixture.tEnd,
  'List filter interval must exclude the exact owned recording');

const outputPath = path.join(__dirname, `v03-deeplink-connected-${new Date().toISOString().replaceAll(':', '-')}-${runId}.json`);
const receipt = {
  status: 'running', runId, fixturePath: path.relative(process.cwd(), fixturePath),
  baseOrigin: base.origin, startedAt: new Date().toISOString(), checks: [],
  limitations: ['Local synthetic tenant and media metadata only; no decoded playback, expiry, cross-entrypoint, or second-tenant claim.'],
};

async function localSession(context) {
  const expires = Date.now() + 8 * 60 * 60 * 1000;
  const token = await encode({
    secret: process.env.NEXTAUTH_SECRET ?? 'playwright-smoke-secret-2026',
    maxAge: 8 * 60 * 60,
    token: {
      sub: 'e2e-admin', name: 'E2E Admin', email: 'admin@local.test',
      preferredUsername: 'admin', tenant: fixture.tenantId, roles: ['admin'],
      accessToken: 'local-e2e-access-token-admin', idToken: 'local-e2e-id-token-admin',
      accessTokenExpires: expires, authMode: 'local-e2e',
    },
  });
  await context.addCookies([
    { name: 'vv_tenant', value: fixture.tenantId, url: `${base.origin}/`, sameSite: 'Lax', secure: false },
    { name: 'next-auth.session-token', value: token, url: `${base.origin}/`, httpOnly: true, sameSite: 'Lax', secure: false },
  ]);
}

function listParams() {
  const params = new URLSearchParams({
    cameraId: fixture.cameraId,
    from: String(fixture.filterFrom),
    to: String(fixture.filterTo),
  });
  if (fixture.siteId) params.set('siteId', fixture.siteId);
  if (fixture.floorId) params.set('floorId', fixture.floorId);
  if (fixture.zoneId) params.set('zoneId', fixture.zoneId);
  return params;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  let page;
  try {
    await localSession(context);
    const metadataUrl = new URL(`/web-api/recordings/${encodeURIComponent(fixture.recordingId)}`, base);
    const coldBefore = await context.request.get(metadataUrl.toString(), { failOnStatusCode: false });
    receipt.coldOwnerReadBefore = { status: coldBefore.status() };
    assert.equal(coldBefore.status(), 200, 'Native owner metadata must be readable through the real local BFF/Gateway');
    const metadataEnvelope = await coldBefore.json();
    const metadata = metadataEnvelope.data ?? metadataEnvelope;
    assert.equal(metadata.id, fixture.recordingId);
    assert.equal(metadata.cameraId, fixture.cameraId);
    assert.equal(metadata.tStart, fixture.tStart);
    assert.equal(metadata.tEnd, fixture.tEnd);
    receipt.coldOwnerReadBefore.record = { id: metadata.id, cameraId: metadata.cameraId, tStart: metadata.tStart, tEnd: metadata.tEnd };

    const listUrl = new URL('/en/recordings', base);
    listUrl.search = listParams().toString();
    const deepUrl = new URL(listUrl);
    deepUrl.searchParams.set('recordingId', fixture.recordingId);
    const listReads = [];
    page = await context.newPage();
    page.on('response', async (response) => {
      if (!new URL(response.url()).pathname.endsWith('/web-api/recordings')) return;
      try {
        const url = new URL(response.url());
        const payload = await response.json();
        const rows = payload.data ?? payload;
        listReads.push({ status: response.status(), cameraId: url.searchParams.get('cameraId'), from: url.searchParams.get('from'), to: url.searchParams.get('to'), rowIds: Array.isArray(rows) ? rows.map((row) => row.id) : null });
      } catch { listReads.push({ status: response.status(), parseable: false }); }
    });

    await page.goto(listUrl.toString(), { waitUntil: 'domcontentloaded' });
    await page.getByText('No recordings found for the selected filters.', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
    await page.goto(deepUrl.toString(), { waitUntil: 'domcontentloaded' });
    await page.getByText('No recordings found for the selected filters.', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible', timeout: 30000 });
    const activeUrl = new URL(page.url());
    assert.equal(activeUrl.searchParams.get('recordingId'), fixture.recordingId);
    assert.equal(activeUrl.searchParams.get('cameraId'), fixture.cameraId);
    assert.equal(activeUrl.searchParams.get('from'), String(fixture.filterFrom));
    assert.equal(activeUrl.searchParams.get('to'), String(fixture.filterTo));
    assert.ok(listReads.some((read) => read.status === 200 && read.rowIds?.length === 0 && read.cameraId === fixture.cameraId && read.from === String(fixture.filterFrom) && read.to === String(fixture.filterTo)), 'The actual filtered owner list must remain empty with the original camera/time query');
    receipt.deepLink = { urlPath: activeUrl.pathname, recordingId: activeUrl.searchParams.get('recordingId'), cameraId: activeUrl.searchParams.get('cameraId'), from: activeUrl.searchParams.get('from'), to: activeUrl.searchParams.get('to') };
    receipt.listReads = listReads;
    receipt.checks.push('Actual local Recordings UI opens the exact separately-read owner ID while the camera/time-filtered list response is empty');

    await page.goBack({ waitUntil: 'domcontentloaded' });
    await page.getByText('No recordings found for the selected filters.', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
    await dialog.waitFor({ state: 'hidden', timeout: 30000 });
    const backUrl = new URL(page.url());
    assert.equal(backUrl.pathname, listUrl.pathname);
    assert.equal(backUrl.searchParams.get('cameraId'), fixture.cameraId);
    assert.equal(backUrl.searchParams.get('from'), String(fixture.filterFrom));
    assert.equal(backUrl.searchParams.get('to'), String(fixture.filterTo));
    assert.equal(backUrl.searchParams.has('recordingId'), false);
    receipt.back = { pathname: backUrl.pathname, cameraId: backUrl.searchParams.get('cameraId'), from: backUrl.searchParams.get('from'), to: backUrl.searchParams.get('to'), recordingIdRemoved: !backUrl.searchParams.has('recordingId') };
    receipt.checks.push('Browser Back closes the exact-ID drawer and restores the unchanged empty-list camera/time filter URL');

    const coldAfter = await context.request.get(metadataUrl.toString(), { failOnStatusCode: false });
    assert.equal(coldAfter.status(), 200);
    const coldAfterEnvelope = await coldAfter.json();
    const coldAfterRecord = coldAfterEnvelope.data ?? coldAfterEnvelope;
    assert.deepEqual({ id: coldAfterRecord.id, cameraId: coldAfterRecord.cameraId, tStart: coldAfterRecord.tStart, tEnd: coldAfterRecord.tEnd }, receipt.coldOwnerReadBefore.record);
    receipt.coldOwnerReadAfter = { status: coldAfter.status(), record: { id: coldAfterRecord.id, cameraId: coldAfterRecord.cameraId, tStart: coldAfterRecord.tStart, tEnd: coldAfterRecord.tEnd } };
    receipt.checks.push('Independent post-navigation BFF read confirms the same native owner metadata remains cold-readable');
    receipt.status = 'passed';
  } catch (error) {
    receipt.status = 'failed';
    receipt.failure = { name: error.name, message: String(error.message).slice(0, 700) };
    process.exitCode = 1;
  } finally {
    receipt.finishedAt = new Date().toISOString();
    fs.writeFileSync(outputPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    await context.close().catch(() => undefined);
    await browser.close();
    console.log(JSON.stringify({ status: receipt.status, checks: receipt.checks, receipt: path.relative(process.cwd(), outputPath) }));
  }
}

main().catch((error) => { console.error(error.name); process.exitCode = 1; });
