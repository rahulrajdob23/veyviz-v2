const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const { encode } = require(require.resolve('next-auth/jwt', { paths: [path.resolve('apps/web')] }));
const fixture = JSON.parse(fs.readFileSync(process.env.V04_FIXTURE_PATH, 'utf8')), base = process.env.V04_BASE_URL;
const receipt = { status: 'running', startedAt: new Date().toISOString(), variants: [], errors: [] };
async function main() {
  const browser = await chromium.launch({ headless: true }), context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const token = await encode({ secret: process.env.NEXTAUTH_SECRET, maxAge: 28800, token: { sub: 'e2e-admin', name: 'E2E Admin', email: 'admin@local.test', tenant: fixture.tenantId, roles: ['admin'], accessToken: 'local-e2e-access-token-admin', idToken: 'local-e2e-id-token-admin', accessTokenExpires: Date.now() + 28800000, authMode: 'local-e2e' } });
    await context.addInitScript(() => {
      window.__v04MediaEvents = [];
      const seen = new WeakSet();
      const record = (event, video) => window.__v04MediaEvents.push({ event, at: performance.now(), src: video.getAttribute('src'), currentSrc: video.currentSrc, errorCode: video.error?.code ?? null, networkState: video.networkState, readyState: video.readyState });
      for (const name of ['loadstart', 'error', 'abort', 'emptied', 'loadedmetadata', 'canplay']) document.addEventListener(name, event => { if (event.target instanceof HTMLVideoElement) record(name, event.target); }, true);
      new MutationObserver(changes => { for (const change of changes) { for (const node of change.addedNodes) if (node instanceof Element) for (const video of [node, ...node.querySelectorAll('video')]) if (video instanceof HTMLVideoElement && !seen.has(video)) { seen.add(video); record('mounted', video); } for (const node of change.removedNodes) if (node instanceof Element) for (const video of [node, ...node.querySelectorAll('video')]) if (video instanceof HTMLVideoElement) record('removed', video); } }).observe(document, { childList: true, subtree: true });
    });
    await context.addCookies([{ name: 'vv_tenant', value: fixture.tenantId, url: base + '/', sameSite: 'Lax' }, { name: 'next-auth.session-token', value: token, url: base + '/', httpOnly: true, sameSite: 'Lax' }]);
    for (const entry of fixture.cases) {
      const page = await context.newPage(), reads = [], observation = { kind: entry.kind, id: entry.id, status: 'running' };
      try {
        observation.network = [];
        const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
        cdp.on('Network.requestWillBeSent', event => { if (event.request.url.includes('/media/recordings/' + entry.id + '/clip')) observation.network.push({ event: 'request', requestId: event.requestId, url: event.request.url, timestamp: event.timestamp }); });
        cdp.on('Network.responseReceived', event => { if (event.response.url.includes('/media/recordings/' + entry.id + '/clip')) observation.network.push({ event: 'response', requestId: event.requestId, status: event.response.status, fromDiskCache: event.response.fromDiskCache, fromServiceWorker: event.response.fromServiceWorker, headers: event.response.headers }); });
        page.on('pageerror', error => receipt.errors.push({ kind: entry.kind, message: error.message.slice(0, 300) }));
        page.on('response', async response => { const url = new URL(response.url()); if (url.pathname === `/web-api/media/recordings/${entry.id}/clip` || url.pathname === `/web-api/recordings/${entry.id}`) reads.push({ path: url.pathname, status: response.status(), range: response.request().headers().range ?? null }); });
        const url = new URL('/en/recordings', base); for (const [key, value] of Object.entries({ cameraId: fixture.cameraId, from: fixture.filterFrom, to: fixture.filterTo, recordingId: entry.id })) url.searchParams.set(key, String(value));
        await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
        if (entry.kind === 'pending') {
          const unavailable = page.getByRole('alert').filter({ hasText: 'The linked recording is unavailable' }); await unavailable.waitFor({ state: 'visible', timeout: 20000 });
          assert.equal(await page.getByRole('dialog').count(), 0); observation.honestFailureVisible = true; observation.nativeMetadataStatus = 404;
        } else {
          const dialog = page.getByRole('dialog', { name: /Recording segment/i }); await dialog.waitFor({ state: 'visible', timeout: 20000 });
          await page.waitForFunction(() => { const video = document.querySelector('video'); return Boolean(video?.error) || /Playback is unavailable for this recording/.test(document.body.innerText); }, {}, { timeout: 20000 });
          observation.errorState = await page.evaluate(() => { const video = document.querySelector('video'); return { errorCode: video?.error?.code ?? null, readyState: video?.readyState ?? null, networkState: video?.networkState ?? null, currentTime: video?.currentTime ?? null, src: video?.getAttribute('src') ?? null, honestFailureVisible: document.body.innerText.includes('Playback is unavailable for this recording.') }; });
          observation.honestFailureVisible = observation.errorState.honestFailureVisible;
          assert.equal(new URL(page.url()).searchParams.get('recordingId'), entry.id);
          if (observation.errorState.src) assert.equal(observation.errorState.src, `/web-api/media/recordings/${entry.id}/clip`);
        }
        await page.screenshot({ path: path.join(__dirname, `v04-${fixture.runId}-${entry.kind}-failure.png`), fullPage: true });
        await page.evaluate(() => window.__v04MediaEvents.push({ event: 'before-fixture-recovery', at: performance.now() }));
        const recovered = await context.request.post(`${fixture.controlUrl}/owned-input?id=${encodeURIComponent(entry.id)}`); assert.equal(recovered.status(), 204, 'Only fixture-owned external object input recovers; pending writes actual native ingest');
        if (entry.kind === 'pending') await page.getByRole('button', { name: 'Retry', exact: true }).click();
        else await page.getByRole('button', { name: 'Refresh link', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: /Recording segment/i }); await dialog.waitFor({ state: 'visible', timeout: 20000 });
        const video = dialog.locator('video'); await video.waitFor({ state: 'visible', timeout: 20000 });
        assert.equal(await video.getAttribute('src'), `/web-api/media/recordings/${entry.id}/clip`);
        await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, {}, { timeout: 20000 });
        await video.evaluate(async video => { video.muted = true; await video.play(); });
        await page.waitForFunction(() => { const video = document.querySelector('video'); return video && video.currentTime >= 1 && video.getVideoPlaybackQuality().totalVideoFrames >= 2; }, {}, { timeout: 10000 });
        observation.recovery = await video.evaluate(video => ({ src: video.getAttribute('src'), currentTime: video.currentTime, duration: video.duration, decodedFrames: video.getVideoPlaybackQuality().totalVideoFrames, width: video.videoWidth, height: video.videoHeight, errorCode: video.error?.code ?? null }));
        assert.equal(observation.recovery.errorCode, null); assert.ok(Number.isFinite(observation.recovery.duration)); assert.ok(observation.recovery.width > 0 && observation.recovery.height > 0);
        const active = new URL(page.url()); assert.equal(active.searchParams.get('recordingId'), entry.id); assert.equal(active.searchParams.get('cameraId'), fixture.cameraId); assert.equal(active.searchParams.get('from'), String(fixture.filterFrom)); assert.equal(active.searchParams.get('to'), String(fixture.filterTo));
        observation.reads = reads; observation.status = observation.honestFailureVisible ? 'pass' : 'failed-honest-error-oracle';
        await page.screenshot({ path: path.join(__dirname, `v04-${fixture.runId}-${entry.kind}-recovered.png`), fullPage: true });
      } catch (error) { observation.status = 'failed'; observation.failure = { name: error.name, message: error.message.slice(0, 700) }; observation.reads = reads; }
      finally { observation.mediaEvents = await page.evaluate(() => window.__v04MediaEvents).catch(() => null); receipt.variants.push(observation); await page.close(); }
    }
    receipt.status = receipt.variants.length === 4 && receipt.variants.every(entry => entry.status === 'pass') ? 'passed' : 'failed'; if (receipt.status !== 'passed') process.exitCode = 1;
  } catch (error) { receipt.status = 'failed'; receipt.failure = { name: error.name, message: error.message.slice(0, 700) }; process.exitCode = 1; }
  finally { receipt.finishedAt = new Date().toISOString(); fs.writeFileSync(process.env.V04_RECEIPT_PATH, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' }); await context.close(); await browser.close(); console.log(JSON.stringify({ status: receipt.status, variants: receipt.variants.map(entry => ({ kind: entry.kind, status: entry.status })), receipt: process.env.V04_RECEIPT_PATH })); }
}
main().catch(error => { receipt.status = 'failed-before-browser-ready'; receipt.failure = { name: error.name, message: error.message.slice(0, 700) }; fs.writeFileSync(process.env.V04_RECEIPT_PATH, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' }); console.error(JSON.stringify(receipt.failure)); process.exitCode = 1; });
