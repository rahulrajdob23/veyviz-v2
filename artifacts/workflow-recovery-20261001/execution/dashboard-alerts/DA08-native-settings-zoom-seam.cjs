const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { chromium } = require(path.join(process.cwd(), 'apps/web/node_modules/@playwright/test'));
const profile = path.join(os.tmpdir(), `veyviz-native-zoom-${crypto.randomUUID()}`);
const out = path.join(__dirname, `DA08-native-settings-zoom-${Date.now()}.json`);
const proof = { status: 'running', productOpened: false, phases: [] };
function record(name, observed) {
  proof.phases.push({ name, observed });
  fs.writeFileSync(out, JSON.stringify(proof, null, 2));
}
(async () => {
  let context;
  let server;
  try {
    server = http.createServer((request, response) => response.end('<main>Private profile zoom seam</main>'));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const sample = () => page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scale: visualViewport.scale, cssZoom: getComputedStyle(document.documentElement).zoom, transform: getComputedStyle(document.body).transform }));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const before = await sample(); record('initial_renderer', before);
    const settings = await context.newPage();
    await settings.goto('chrome://settings/appearance');
    const select = settings.locator('select#zoomLevel');
    await select.waitFor({ timeout: 15000 });
    const options = await select.locator('option').evaluateAll(elements => elements.map(element => ({ value: element.value, text: element.textContent.trim() })));
    record('native_settings_options', options);
    const option = options.find(option => option.text === '200%');
    assert.ok(option, 'Native 200% option exists');
    await select.selectOption(option.value);
    record('native_settings_selected', await select.inputValue());
    await page.reload();
    const after = await sample(); record('zoomed_renderer', after);
    assert.equal(after.dpr / before.dpr, 2, 'Real browser zoom doubles DPR');
    assert.ok(Math.abs(after.width * 2 - before.width) <= 1, 'Real browser zoom halves CSS viewport');
    assert.equal(after.scale, 1, 'No pinch zoom');
    assert.equal(after.cssZoom, '1', 'No CSS zoom');
    assert.equal(after.transform, 'none', 'No CSS scaling');
    proof.status = 'pass';
  } catch (error) { proof.status = 'fail'; proof.error = { message: error.message, stack: error.stack }; process.exitCode = 1; }
  finally {
    if (context) await context.close();
    if (server) await new Promise(resolve => server.close(resolve));
    proof.closed = true; fs.writeFileSync(out, JSON.stringify(proof, null, 2));
    console.log(JSON.stringify({ file: out, status: proof.status, error: proof.error?.message, phases: proof.phases }));
  }
})();
