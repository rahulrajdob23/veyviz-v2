const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, expect } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'staging-machine-recording.json'), 'utf8'));
assert.equal(fixture.completed, true);
const recordingId = `${fixture.prefix}-recording`;
const proof = { recordingId, fixture: fixture.fixture, writesBlocked: true, checks: [] };
async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.addCookies(JSON.parse(process.env.STAGING_QA_COOKIES));
  try {
    const metadata = await context.request.get(`https://staging.veyviz.com/web-api/recordings/${recordingId}`);
    assert.ok(metadata.ok());
    const json = await metadata.json();
    const recording = json.data ?? json;
    assert.equal(recording.id, recordingId);
    const from = recording.tStart ?? recording.start ?? recording.time?.start;
    const to = recording.tEnd ?? recording.end ?? recording.time?.end;
    proof.metadata = { id: recording.id, cameraId: recording.cameraId, from, to, hasMedia: recording.hasMedia };
    const query = new URLSearchParams({ recordingId, cameraId: fixture.fixture.cameraId, ...(from != null ? { from: String(from) } : {}), ...(to != null ? { to: String(to) } : {}) });
    const page = await context.newPage();
    await page.route('**/*', (route) => ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method()) ? route.continue() : route.abort());
    await page.goto(`https://staging.veyviz.com/en/recordings?${query}`, { waitUntil: 'domcontentloaded' });
    const dialog = page.getByRole('dialog', { name: /Recording segment/i });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    const video = dialog.locator('video');
    await expect(video).toHaveAttribute('src', `/web-api/media/recordings/${recordingId}/clip`, { timeout: 30000 });
    proof.playback = await video.evaluate(async (element) => {
      element.muted = true;
      await element.play();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const advancing = { position: element.currentTime, decoded: element.getVideoPlaybackQuality().totalVideoFrames, duration: element.duration };
      element.currentTime = Math.max(0, element.duration - 0.8);
      await new Promise((resolve, reject) => { element.onseeked = resolve; element.onerror = () => reject(new Error('Seek failed')); });
      element.pause();
      return { advancing, nearEnd: { position: element.currentTime, decoded: element.getVideoPlaybackQuality().totalVideoFrames } };
    });
    assert.ok(proof.playback.advancing.position > 0 && proof.playback.advancing.decoded > 0);
    assert.ok(proof.playback.nearEnd.position >= proof.playback.advancing.duration - 1);
    proof.checks.push('Actual Recordings deep-link drawer plays exact owned clip and seeks near end');
    const range = await context.request.get(`https://staging.veyviz.com/web-api/media/recordings/${recordingId}/clip`, { headers: { Range: 'bytes=0-1023' } });
    proof.range = { status: range.status(), contentRange: range.headers()['content-range'], bytes: (await range.body()).length };
    assert.equal(proof.range.status, 206);
    assert.equal(proof.range.bytes, 1024);
    assert.match(proof.range.contentRange, /^bytes 0-1023\/4392489$/);
    proof.checks.push('Owner BFF returns exact byte range');
    const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      proof.anonymous = {};
      for (const [kind, route] of [['metadata', `/web-api/recordings/${recordingId}`], ['bytes', `/web-api/media/recordings/${recordingId}/clip`]]) {
        const response = await anonymous.request.get(`https://staging.veyviz.com${route}`, { maxRedirects: 0 });
        const location = response.headers().location;
        const challenge = location ? new URL(location, 'https://staging.veyviz.com') : null;
        proof.anonymous[kind] = { status: response.status(), redirectPath: challenge?.pathname };
        const redirectToSignIn = [302, 303, 307, 308].includes(response.status()) && challenge?.origin === 'https://staging.veyviz.com' && /\/(?:[a-z]{2}\/)?login$/.test(challenge.pathname);
        assert.ok([401, 403].includes(response.status()) || redirectToSignIn, `Anonymous ${kind} did not deny or challenge sign-in`);
      }
    } finally { await anonymous.close(); }
    proof.checks.push('Logged-out metadata and clip-byte requests denied');
    proof.completed = true;
  } catch (error) { proof.failure = String(error.message).replace(/https?:\/\/\S+/g, '[URL omitted]').slice(0, 500); process.exitCode = 1; }
  finally {
    await browser.close();
    fs.writeFileSync(path.join(__dirname, 'staging-recording-browser.json'), JSON.stringify(proof, null, 2) + '\n');
    console.log(JSON.stringify({ completed: proof.completed ?? false, failure: proof.failure, checks: proof.checks, artifact: 'execution/owners/staging-recording-browser.json' }));
  }
}
main().catch((error) => { console.error(error.name); process.exitCode = 1; });
