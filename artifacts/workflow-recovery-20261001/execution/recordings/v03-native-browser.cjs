const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const { encode } = require(require.resolve('next-auth/jwt', { paths: [path.resolve('apps/web')] }));
const fixture = JSON.parse(fs.readFileSync(process.env.V03_FIXTURE_PATH, 'utf8')), base = process.env.V03_BASE_URL;
const receipt = { status: 'running', startedAt: new Date().toISOString(), variants: [], listReads: [], metadataReads: [], errors: [] };
async function main() {
  const browser = await chromium.launch({ headless: true }), context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const token = await encode({ secret: process.env.NEXTAUTH_SECRET, maxAge: 28800, token: { sub: 'e2e-admin', name: 'E2E Admin', email: 'admin@local.test', preferredUsername: 'admin', tenant: fixture.tenantId, roles: ['admin'], accessToken: 'local-e2e-access-token-admin', idToken: 'local-e2e-id-token-admin', accessTokenExpires: Date.now() + 28800000, authMode: 'local-e2e' } });
    await context.addCookies([{ name: 'vv_tenant', value: fixture.tenantId, url: base + '/', sameSite: 'Lax' }, { name: 'next-auth.session-token', value: token, url: base + '/', httpOnly: true, sameSite: 'Lax' }]);
    const metadata = await context.request.get(`${base}/web-api/recordings/${fixture.recordingId}`); assert.equal(metadata.status(), 200); receipt.coldBefore = (await metadata.json()).data;
    assert.deepEqual([receipt.coldBefore.id, receipt.coldBefore.cameraId, receipt.coldBefore.tStart, receipt.coldBefore.tEnd], [fixture.recordingId, fixture.cameraId, fixture.tStart, fixture.tEnd]);
    for (const kind of ['outside-first-page', 'empty-filtered-list']) {
      const page = await context.newPage(), reads = [], metadataReads = [];
      const from = kind === 'outside-first-page' ? fixture.pageFrom : fixture.filterFrom, to = kind === 'outside-first-page' ? fixture.pageTo : fixture.filterTo;
      page.on('pageerror', error => receipt.errors.push({ kind, message: error.message.slice(0, 300) }));
      page.on('response', async response => {
        const url = new URL(response.url());
        if (url.pathname === '/web-api/recordings') {
          try { const body = await response.json(); reads.push({ status: response.status(), cameraId: url.searchParams.get('cameraId'), from: url.searchParams.get('from'), to: url.searchParams.get('to'), page: url.searchParams.get('page'), limit: url.searchParams.get('limit'), rowIds: body.data?.map(row => row.id), meta: body.meta }); } catch {}
        }
        if (url.pathname === `/web-api/recordings/${fixture.recordingId}`) {
          try { metadataReads.push({ status: response.status(), record: (await response.json()).data }); } catch {}
        }
      });
      const list = new URL('/en/recordings', base);
      for (const [key, value] of Object.entries({ cameraId: fixture.cameraId, from, to, siteId: fixture.siteId, floorId: fixture.floorId, zoneId: fixture.zoneId })) list.searchParams.set(key, String(value));
      const linked = new URL(list); linked.searchParams.set('recordingId', fixture.recordingId);
      const listRead = () => page.waitForResponse(response => { const url = new URL(response.url()); return url.pathname === '/web-api/recordings' && url.searchParams.get('from') === String(from) && url.searchParams.get('to') === String(to); }, { timeout: 30000 });
      const initialRead = listRead(); await page.goto(list.toString(), { waitUntil: 'domcontentloaded' }); const initial = await initialRead; assert.equal(initial.status(), 200);
      const initialBody = await initial.json(); assert.ok(Array.isArray(initialBody.data));
      assert.equal(initialBody.data.some(row => row.id === fixture.recordingId), false);
      if (kind === 'outside-first-page') { assert.equal(initialBody.data.length, 50); assert.equal(initialBody.meta.total, 56); }
      else assert.equal(initialBody.data.length, 0);
      await page.getByText(kind === 'outside-first-page' ? '50 clips' : '0 clips', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
      await page.goto(linked.toString(), { waitUntil: 'domcontentloaded' });
      const dialog = page.getByRole('dialog', { name: /Recording segment/i }); await dialog.waitFor({ state: 'visible', timeout: 30000 });
      assert.equal(await dialog.locator('video').getAttribute('src'), `/web-api/media/recordings/${fixture.recordingId}/clip`, 'Drawer must render exact owner ID, never first-list-row substitute');
      const active = new URL(page.url());
      for (const [key, value] of list.searchParams) assert.equal(active.searchParams.get(key), value, 'Scope unchanged on open: ' + key);
      assert.equal(active.searchParams.get('recordingId'), fixture.recordingId);
      assert.ok(metadataReads.some(read => read.status === 200 && read.record.id === fixture.recordingId && read.record.cameraId === fixture.cameraId));
      await page.screenshot({ path: path.join(__dirname, `v03-${fixture.runId}-${kind}-open.png`), fullPage: true });
      await page.goBack({ waitUntil: 'domcontentloaded' }); await dialog.waitFor({ state: 'hidden', timeout: 30000 });
      await page.getByText(kind === 'outside-first-page' ? '50 clips' : '0 clips', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
      const back = new URL(page.url()); assert.equal(back.pathname, list.pathname); assert.equal(back.searchParams.has('recordingId'), false);
      for (const [key, value] of list.searchParams) assert.equal(back.searchParams.get(key), value, 'Scope unchanged after Back: ' + key);
      assert.ok(reads.length); for (const read of reads) { assert.equal(read.status, 200); assert.equal(read.cameraId, fixture.cameraId); assert.equal(read.from, String(from)); assert.equal(read.to, String(to)); assert.equal(read.rowIds.includes(fixture.recordingId), false); assert.equal(read.rowIds.length, kind === 'outside-first-page' ? 50 : 0); }
      receipt.variants.push({ kind, status: 'pass', recordingId: fixture.recordingId, drawerSrc: `/web-api/media/recordings/${fixture.recordingId}/clip`, firstRow: initialBody.data[0]?.id ?? null, listCount: initialBody.data.length, from, to, unchangedScope: Object.fromEntries(back.searchParams), listReads: reads, metadataReads });
      await page.close();
    }
    const cold = await context.request.get(`${base}/web-api/recordings/${fixture.recordingId}`); assert.equal(cold.status(), 200); receipt.coldAfter = (await cold.json()).data; assert.deepEqual(receipt.coldAfter, receipt.coldBefore);
    receipt.status = 'passed';
  } catch (error) { receipt.status = 'failed'; receipt.failure = { name: error.name, message: error.message.slice(0, 700), stack: String(error.stack).split('\n').slice(0, 5) }; process.exitCode = 1; }
  finally { receipt.finishedAt = new Date().toISOString(); fs.writeFileSync(process.env.V03_RECEIPT_PATH, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' }); await context.close(); await browser.close(); console.log(JSON.stringify({ status: receipt.status, variants: receipt.variants.length, receipt: process.env.V03_RECEIPT_PATH })); }
}
main().catch(error => { receipt.status = 'failed-before-browser-ready'; receipt.failure = { name: error.name, message: error.message.slice(0, 700) }; fs.writeFileSync(process.env.V03_RECEIPT_PATH, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' }); console.error(JSON.stringify(receipt.failure)); process.exitCode = 1; });
