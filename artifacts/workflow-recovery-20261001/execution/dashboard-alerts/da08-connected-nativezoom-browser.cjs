'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
module.exports.run = async function run(f) {
  const { root, prefix, proof, tenantId, siteId, cameraId, registryId, type, webUrl, alertId, recordingId, eventTime, cleanup } = f;
  require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', jsx: 'react-jsx', esModuleInterop: true } });
  require('tsconfig-paths').register({ baseUrl: path.join(root, 'apps/web'), paths: { '@/*': ['./*'] } });
  const { chromium, expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
  const { seedLocalSession } = require(path.join(root, 'apps/web/tests/e2e/helpers/local-auth.ts'));
  const profile = path.join(os.tmpdir(), `veyviz-da08-profile-${crypto.randomUUID()}`);
  
  const context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block', args: ['--no-first-run', '--no-default-browser-check'] });
  cleanup.push(() => context.close());
  context.setDefaultTimeout(20000);
  const zoomProbe = await context.newPage(); await zoomProbe.goto(webUrl + '/api/auth/session', { waitUntil: 'domcontentloaded' }); const beforeZoom = await zoomProbe.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scale: visualViewport.scale, cssZoom: getComputedStyle(document.documentElement).zoom, transform: getComputedStyle(document.body).transform })); assert.equal(beforeZoom.width, 390);
  const settings = await context.newPage(); await settings.goto('chrome://settings/appearance'); const zoomSelect = settings.locator('select#zoomLevel'); await zoomSelect.waitFor({ timeout: 15000 }); const zoomOptions = await zoomSelect.locator('option').evaluateAll(elements => elements.map(element => ({ value: element.value, text: element.textContent.trim() }))); const zoom200 = zoomOptions.find(option => option.text === '200%'); assert(zoom200, 'native Chrome 200 percent zoom option'); await zoomSelect.selectOption(zoom200.value); assert.equal(await zoomSelect.inputValue(), '2'); await zoomProbe.reload(); const afterZoom = await zoomProbe.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scale: visualViewport.scale, cssZoom: getComputedStyle(document.documentElement).zoom, transform: getComputedStyle(document.body).transform })); assert.equal(afterZoom.dpr / beforeZoom.dpr, 2, 'native Chrome browser zoom doubles DPR'); assert(Math.abs(afterZoom.width * 2 - beforeZoom.width) <= 1, 'native Chrome browser zoom halves CSS width'); assert.equal(afterZoom.scale, 1); assert.equal(afterZoom.cssZoom, '1'); assert.equal(afterZoom.transform, 'none'); proof.nativeChromeZoom = { setting: 'chrome://settings/appearance select#zoomLevel=2', before: beforeZoom, selected: await zoomSelect.inputValue(), after: afterZoom }; fs.writeFileSync(prefix + '-native-chrome-zoom.json', JSON.stringify(proof.nativeChromeZoom, null, 2), { flag: 'wx' }); await settings.close(); await zoomProbe.close();
  await context.tracing.start({ screenshots: true, snapshots: true }); cleanup.push(() => context.tracing.stop({ path: prefix + '-trace.zip' }));
  let blocked = 0;
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (['/api/', '/web-api/'].some(p => url.pathname.startsWith(p)) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { blocked++; return route.abort('blockedbyclient'); }
    if (/^https?:/.test(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort('blockedbyclient');
    return route.continue();
  });
  await seedLocalSession(context, 'admin');
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  const checks = proof.browserChecks = [], observed = proof.browserObserved = { width: [], routes: [], alertResponses: [], recordingResponses: [] };
  const progressPath = prefix + '-browser-progress.json';
  function checkpoint(name, phase, detail) { const item = { name, phase, detail }; checks.push(item); fs.writeFileSync(progressPath, JSON.stringify({ phase: name, checks, observed }, null, 2)); }
  async function step(name, fn) { checkpoint(name, 'before'); try { const result = await fn(); checkpoint(name, 'pass', result); return result; } catch (error) { const failure = { name: error?.name, code: error?.code, message: String(error?.message ?? error).split(/\r?\n/, 1)[0], frames: String(error?.stack ?? '').split(/\r?\n/).slice(1, 5) }; checkpoint(name, 'failed', failure); throw error; } }
  page.on('response', async response => {
    const url = new URL(response.url());
    if (url.pathname === '/web-api/alerts') { let body; try { body = await response.json(); } catch {} observed.alertResponses.push({ search: url.search, status: response.status(), ids: (body?.data ?? body ?? []).map(row => row?.id).filter(Boolean).slice(0, 30) }); }
    if (url.pathname === '/web-api/recordings') { let body; try { body = await response.json(); } catch {} observed.recordingResponses.push({ search: url.search, status: response.status(), ids: (body?.data ?? body ?? []).map(row => row?.id).filter(Boolean).slice(0, 30) }); }
  });
  const from = eventTime - 90000, to = eventTime + 90000;
  const alertUrl = `${webUrl}/ar/alerts?view=events&severity=high&category=operational&siteId=${encodeURIComponent(siteId)}&cameraId=${encodeURIComponent(registryId)}&type=${encodeURIComponent(type)}&from=${from}&to=${to}`;
  // At true 200% zoom, the 390px phone viewport has a 195px CSS width and renders MobileAlertCard.
  // The alert-row-* test id belongs only to the hidden desktop table at this breakpoint.
  const row = page.locator('button:visible').filter({ hasText: 'Owned navigation camera' }).filter({ hasText: 'Owned navigation threshold' }).first();
  await step('actual Arabic alerts page at 390 CSS px and Chromium 200% profile zoom', async () => {
    await page.goto(alertUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => new URL(page.url()).pathname).toBe('/ar/alerts');
    for (let i = 0; i < 8 && !(await row.count()); i++) {
      await page.keyboard.press('PageDown');
      const position = await page.evaluate(() => ({ x: scrollX, y: scrollY, innerHeight, bodyHeight: document.body.scrollHeight, documentHeight: document.documentElement.scrollHeight, rowCount: document.querySelectorAll('[data-testid^="alert-row-"]').length }));
      observed.resultListReveal = [...(observed.resultListReveal ?? []), position];
      checkpoint('actual Arabic alerts page at 390 CSS px and Chromium 200% profile zoom', 'page-down-reveal', position);
    }
    await expect(row).toBeVisible();
    const state = await page.evaluate(() => ({ dir: document.documentElement.dir, direction: getComputedStyle(document.documentElement).direction, innerWidth, innerHeight, devicePixelRatio, visualViewportScale: visualViewport?.scale ?? null, rootZoom: getComputedStyle(document.documentElement).zoom, rootTransform: getComputedStyle(document.documentElement).transform, userAgent: navigator.userAgent, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
    observed.width.push(state);
    assert.equal(state.dir, 'rtl'); assert.equal(state.direction, 'rtl'); assert.equal(state.visualViewportScale, 1); assert.equal(state.rootZoom, '1'); assert.equal(state.rootTransform, 'none');
    assert(state.devicePixelRatio >= 1.8, 'browser-level zoom preference loaded at 200%'); assert(state.innerWidth <= 210, '390px browser viewport is about half CSS width at 200% zoom');
    // Preserve the measured shell width; DA08's wrap requirement applies to the detail content below.
    return state;
  });
  async function tabUntil(test) { for (let i = 0; i < 100; i++) { if (await test()) return i; await page.keyboard.press('Tab'); } throw new Error('keyboard_focus_target_not_reached'); }
  await step('keyboard-only alert row focus and Enter opens actual details', async () => {
    const tabs = await tabUntil(async () => row.evaluate(element => element === document.activeElement));
    await page.keyboard.press('Enter'); await expect(page.locator('[role="dialog"]')).toBeVisible();
    const state = await page.evaluate(id => ({ activeTestId: document.activeElement?.getAttribute('data-testid') ?? null, dialogText: document.querySelector('[role="dialog"]')?.innerText ?? '', visibleTechnicalId: document.body.innerText.includes(id), clientWidth: document.querySelector('[role="dialog"]')?.clientWidth ?? null, scrollWidth: document.querySelector('[role="dialog"]')?.scrollWidth ?? null }), alertId);
    assert(state.dialogText.includes('Owned navigation camera')); assert.equal(state.visibleTechnicalId, false); assert(state.scrollWidth <= state.clientWidth + 2, 'detail content wraps within dialog');
    return { tabsToRow: tabs, state };
  });
  await step('Escape closes detail and returns focus to the same alert row', async () => {
    await page.keyboard.press('Escape'); await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    const focusedSameRow = await row.evaluate(element => element === document.activeElement); assert(focusedSameRow, 'Escape returns focus to exact mobile result button'); return { focusedSameRow, rowText: await row.innerText() };
  });
  const destinations = [
    { label: 'camera', href: '/live?', required: { cameraId: registryId, siteId } },
    { label: 'recording', href: '/recordings?', required: { cameraId: registryId, siteId, from: String(from), to: String(to) } },
    { label: 'rule', href: '/admin/tools/drawing?', required: { cameraId: registryId, siteId, ruleId: 'owned-rule-da08' } },
  ];
  for (const destination of destinations) {
    await step(`keyboard opens detail and hands off to ${destination.label}`, async () => {
      if (new URL(page.url()).pathname !== '/ar/alerts') await page.goto(alertUrl, { waitUntil: 'domcontentloaded' });
      if (await page.locator('[role="dialog"]').count() === 0) { await tabUntil(async () => row.evaluate(element => element === document.activeElement)); await page.keyboard.press('Enter'); await expect(page.locator('[role="dialog"]')).toBeVisible(); }
      const link = page.locator(`a[href*="${destination.href}"]`); await expect(link).toHaveCount(1);
      const href = await link.getAttribute('href'); const target = new URL(href, page.url());
      const tabs = await tabUntil(async () => page.evaluate(el => document.activeElement === el, await link.elementHandle()));
      await page.keyboard.press('Enter'); const expectedPath = target.pathname.startsWith('/ar/') ? target.pathname : `/ar${target.pathname}`; await expect.poll(() => new URL(page.url()).pathname).toBe(expectedPath);
      const actual = new URL(page.url()); for (const [key, value] of Object.entries(destination.required)) assert.equal(actual.searchParams.get(key), value, `${destination.label}:${key}`);
      if (destination.label === 'recording') {
        await expect.poll(() => observed.recordingResponses.some(response => response.status === 200 && response.ids.includes(recordingId))).toBe(true);
      }
      observed.routes.push({ label: destination.label, from: alertUrl, href, arrived: page.url(), tabSteps: tabs, preserved: destination.required });
      return observed.routes.at(-1);
    });
    if (destination !== destinations.at(-1)) await page.goBack({ waitUntil: 'domcontentloaded' });
  }
  proof.blockedNonReadRequests = blocked;
  await context.close();
  proof.completed = true;
  fs.writeFileSync(prefix + '-browser.json', JSON.stringify({ completed: true, buildId: proof.buildId, alertId, recordingId, checks, observed, blockedNonReadRequests: blocked }, null, 2), { flag: 'wx' });
};
