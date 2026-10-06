'use strict';
// Attach only to an admitted existing local human browser. No auth or runtime creation.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto');
const sha = value => createHash('sha256').update(value).digest('hex');
function validate(input) {
  assert.equal(input.admission, 'existing-human-browser-readonly-R18');
  assert.equal(new URL(input.cdpUrl).hostname, '127.0.0.1');
  assert.equal(typeof input.buildId, 'string'); assert(input.buildId.length);
  assert.equal(input.reports.length, 2);
  assert.deepEqual(input.reports.map(x => x.locale).sort(), ['ar', 'en']);
  for (const report of input.reports) {
    const url = new URL(report.url);
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.pathname, `/${report.locale}/reports/template`);
    assert.equal(url.searchParams.get('idempotencyKey'), report.existingIdempotencyKey);
    assert(report.existingIdempotencyKey?.length >= 8); assert(report.reportRunId?.length);
    assert(report.expectedText?.length >= 3, 'actual frozen scope, freshness and warnings required');
  }
  return input;
}
async function run(input, mode) {
  validate(input); assert(['main', 'cold'].includes(mode));
  assert.equal(process.env.R18_BROWSER_ADMISSION, 'granted');
  const main = mode === 'cold' ? JSON.parse(fs.readFileSync(input.mainReceipt, 'utf8')) : null;
  if (main) { assert.equal(main.mode, 'main'); assert.equal(main.completed, true); assert.equal(main.buildId, input.buildId); }
  const { chromium } = require(path.join(process.cwd(), 'apps/web/node_modules/@playwright/test'));
  const browser = await chromium.connectOverCDP(input.cdpUrl);
  const context = browser.contexts()[0]; assert(context, 'existing human session required');
  const proof = { at: new Date().toISOString(), mode, completed: false, acceptedFamily: false,
    buildId: input.buildId, observations: [], missing: ['Actual screen-reader speech/task evidence',
      'Authenticated download/send result if required by current contract', 'Owner custody before/after verification'],
    PDFPrefix: 'enterprise-pdf-visual-final-8f4cdc06.json: retained, no regeneration', blocked: [] };
  const owned = []; let settings, originalZoom;
  try {
    settings = await context.newPage(); owned.push(settings);
    await settings.goto('chrome://settings/appearance');
    const zoom = settings.locator('select#zoomLevel'); await zoom.waitFor();
    originalZoom = await zoom.inputValue();
    // Browser preference, not CSS scale or CDP pinch emulation. Restore in finally.
    await zoom.selectOption('1');
    for (const report of input.reports) {
      const page = mode === 'main' ? context.pages().find(p => p.url() === report.url) : await context.newPage();
      assert(page, 'main requires the exact already-rendered frozen report page');
      if (mode === 'cold') owned.push(page);
      const guard = async route => {
        const request = route.request(), url = new URL(request.url());
        const invalid = !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) ||
          (/^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1') ||
          (url.pathname === '/web-api/reports/template-data' && url.searchParams.get('idempotencyKey') !== report.existingIdempotencyKey);
        if (invalid) { proof.blocked.push({ method: request.method(), path: url.pathname }); return route.abort('blockedbyclient'); }
        await route.continue();
      };
      await page.route('**/*', guard);
      const previousViewport = page.viewportSize();
      try {
        await page.setViewportSize({ width: 390, height: 844 });
        if (mode === 'cold') await page.goto(report.url, { waitUntil: 'domcontentloaded' });
        const frame = page.frameLocator('iframe');
        await frame.getByText(report.reportRunId, { exact: false }).first().waitFor();
        const frozenText = await frame.locator('body').innerText();
        if (main) {
          const prior = main.observations.find(x => x.locale === report.locale);
          assert.equal(prior?.reportRunId, report.reportRunId);
          assert.equal(prior.frozenTextSHA256, sha(frozenText), 'independent page reload frozen text exact');
        }
        for (const text of report.expectedText) assert(frozenText.includes(text), `frozen ${report.locale} observable missing`);
        if (report.actualLongName) assert(frozenText.includes(report.actualLongName));
        else proof.missing.push(`${report.locale}: retained actual long-name variant`);
        const measure = () => page.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio,
          scale: visualViewport.scale, direction: getComputedStyle(document.documentElement).direction,
          zoom: getComputedStyle(document.documentElement).zoom, transform: getComputedStyle(document.body).transform,
          scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
        const before = await measure(); await zoom.selectOption('2');
        await page.waitForFunction(dpr => Math.abs(devicePixelRatio / dpr - 2) < .01, before.dpr);
        const after = await measure();
        assert.equal(after.dpr / before.dpr, 2); assert(Math.abs(after.width * 2 - before.width) <= 1);
        assert.equal(after.scale, 1); assert.equal(after.zoom, '1'); assert.equal(after.transform, 'none');
        assert.equal(after.direction, report.locale === 'ar' ? 'rtl' : 'ltr');
        assert(after.scrollWidth <= after.clientWidth + 2, 'report page shell horizontal overflow');
        const focused = [];
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press('Tab');
          const item = await page.evaluate(() => {
            const el = document.activeElement; if (!el || el === document.body) return null;
            const rect = el.getBoundingClientRect();
            return { tag: el.tagName, name: el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent.trim(),
              visible: rect.width > 0 && rect.height > 0 && rect.left >= -2 && rect.right <= innerWidth + 2,
              outline: getComputedStyle(el).outlineStyle, boxShadow: getComputedStyle(el).boxShadow };
          });
          if (item) { assert(item.name, 'focused control needs an accessible name'); assert(item.visible, 'focused control clipped'); focused.push(item); }
        }
        assert(focused.length, 'keyboard must reach actual controls');
        const output = path.join(__dirname, `R18-${mode}-${report.locale}-${Date.now()}.png`);
        await page.screenshot({ path: output, fullPage: true });
        proof.observations.push({ locale: report.locale, reportRunId: report.reportRunId, frozenTextSHA256: sha(frozenText),
          before, after, focused, screenshot: output, accessibilityTree: await page.locator('body').ariaSnapshot(),
          limitation: 'Accessibility tree is not actual screen-reader output; no actions activated' });
      } finally {
        await page.unroute('**/*', guard); if (previousViewport && mode === 'main') await page.setViewportSize(previousViewport);
        await zoom.selectOption('1');
      }
    }
    proof.completed = true;
  } catch (error) {
    proof.error = error.message; throw error;
  } finally {
    if (settings && originalZoom !== undefined) await settings.locator('select#zoomLevel').selectOption(originalZoom);
    for (const page of owned.reverse()) await page.close();
    // Installed Playwright connectOverCDP: close invokes chromeTransport.closeAndWait only.
    await browser.close();
    fs.writeFileSync(path.join(__dirname, `R18-browser-tail-${mode}-${Date.now()}.json`), JSON.stringify(proof, null, 2), { flag: 'wx' });
  }
}
if (require.main === module) {
  if (process.argv[2] === '--self-check') {
    assert.throws(() => validate({}), /AssertionError/);
    assert.throws(() => validate({ admission: 'existing-human-browser-readonly-R18', cdpUrl: 'http://example.com' }), /AssertionError/);
    console.log('R18 input boundaries pass; no browser, auth, owner or PDF started');
  } else run(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), process.argv[3]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { validate, run };
