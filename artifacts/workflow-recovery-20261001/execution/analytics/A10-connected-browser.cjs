'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto');
module.exports.run = async function run(f) {
  const { root, prefix, proof, webUrl, fixture, cleanup, checkpoint } = f;
  require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', jsx: 'react-jsx', esModuleInterop: true } });
  require('tsconfig-paths').register({ baseUrl: path.join(root, 'apps/web'), paths: { '@/*': ['./*'] } });
  const { chromium, expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
  const { seedLocalSession } = require(path.join(root, 'apps/web/tests/e2e/helpers/local-auth.ts'));
  const text = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/i18n/messages/ar.json'))).analytics.page;
  const browser = await chromium.launch({ headless: true }); cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC', serviceWorkers: 'block' });
  cleanup.push(() => context.close());
  await context.tracing.start({ screenshots: true, snapshots: true });
  cleanup.push(() => context.tracing.stop({ path: `${prefix}-trace.zip` }));
  let blocked = 0, releaseOld;
  const gate = new Promise(resolve => releaseOld = resolve);
  cleanup.push(() => releaseOld());
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (['/api/', '/web-api/'].some(prefix => url.pathname.startsWith(prefix)) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      blocked++; return route.abort('blockedbyclient');
    }
    if (/^https?:/.test(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort('blockedbyclient');
    return route.continue();
  });
  await seedLocalSession(context, 'admin');
  const page = await context.newPage();
  proof.a10Responses = []; proof.browserPhases = [];
  const savePhase = async (name, details) => {
    proof.browserPhases.push({ name, details }); checkpoint();
    fs.writeFileSync(`${prefix}-browser-phases.json`, JSON.stringify(proof.browserPhases, null, 2));
  };
  const checked = async (name, details) => { proof.checks.push({ name, pass: true, details }); checkpoint(); await savePhase(name, details); };
  let oldHeld = false, oldReleased = false;
  await page.route('**/web-api/analytics/infrastructure**', async route => {
    const request = route.request(), url = new URL(request.url());
    const response = await route.fetch();
    const bodyBytes = await response.body(), json = JSON.parse(bodyBytes.toString());
    const data = json.data ?? json.payload?.data ?? json.payload ?? json;
    const count = data.alertsByFloor.reduce((sum, row) => sum + Number(row.count), 0);
    const observation = { url: url.pathname + url.search, status: response.status(), count,
      bodySHA: crypto.createHash('sha256').update(bodyBytes).digest('hex'), data };
    proof.a10Responses.push(observation); checkpoint();
    if (!oldHeld && !url.searchParams.has('agentId')) {
      assert.equal(response.status(), 200); assert.equal(count, 26);
      oldHeld = true; await savePhase('actual-old-all-scope-owner-response-held', observation);
      await gate;
      await route.fulfill({ response }); oldReleased = true;
      await savePhase('actual-old-owner-response-released-byte-exact', observation);
    } else await route.fulfill({ response });
  });
  const params = new URLSearchParams({ from: String(fixture.from), to: String(fixture.to) });
  proof.browserStep = 'phone-arabic-real-old-request-held'; checkpoint();
  await page.goto(`${webUrl}/ar/analytics?${params}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => oldHeld, { timeout: 20000 }).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const floor = page.getByRole('combobox', { name: text.filters.view, exact: true });
  await expect(floor).toBeVisible();
  await expect(floor.locator('option', { hasText: fixture.inputs.floor.name })).toHaveCount(1);
  await floor.selectOption(fixture.inputs.floor.name);
  const week = page.getByRole('button', { name: text.ranges.week, exact: true }).first();
  await week.press('Enter');
  await expect(week).toHaveClass(/bg-primary/);
  await expect.poll(() => proof.a10Responses.filter(row => row.url.includes(encodeURIComponent(fixture.inputs.floor.id)) && row.status === 200 && row.count === 0).length,
    { timeout: 20000 }).toBeGreaterThan(0);
  const summary = page.locator('div.rounded-lg').filter({ has: page.getByText(text.infrastructure.alerts, { exact: true }) }).filter({ has: page.getByText(text.infrastructure.none, { exact: true }) }).last();
  await expect(summary).toBeVisible();
  await expect(floor).toHaveValue(fixture.inputs.floor.name);
  await checked('phone-rtl-new-selected-scope-native0-renders-before-old26-release', {
    width: 390, oldCount: 26, newCount: 0, selectedFloor: fixture.inputs.floor.name, selectedPeriodControl: 'Week',
    historicalIncidentPeriod: { from: fixture.from, to: fixture.to },
    periodQualification: 'Day/Week is dashboard selection; infrastructure time bounds remain the explicit frozen URL contract.' });
  releaseOld();
  await expect.poll(() => oldReleased, { timeout: 15000 }).toBe(true);
  await expect(floor).toHaveValue(fixture.inputs.floor.name); await expect(week).toHaveClass(/bg-primary/);
  await expect(summary).toBeVisible();
  const month = page.getByRole('button', { name: text.ranges.month, exact: true }).first();
  await month.press('Enter'); await expect(month).toHaveClass(/bg-primary/);
  await week.press('Enter'); await expect(week).toHaveClass(/bg-primary/);
  await expect(summary).toBeVisible();
  await checked('late-actual-old-response-cannot-repaint-new-scope-and-period-controls-usable', {
    lateOldReleased: true, newCount: 0, selectedFloor: await floor.inputValue(), selectedPeriodControl: 'Week' });
  proof.browserStep = 'keyboard-camera-drilldown-return-same-view'; checkpoint();
  const opener = page.getByRole('button').filter({ hasText: fixture.inputs.camera.name });
  await expect(opener).toBeVisible(); await opener.scrollIntoViewIfNeeded();
  const beforeView = await page.evaluate(() => ({ scrollY, url: location.href }));
  await opener.press('Enter');
  const panel = page.locator('div[tabindex="-1"]').filter({ has: page.getByRole('heading', { name: fixture.inputs.camera.name, exact: true }) });
  await expect(panel).toBeVisible();
  await page.keyboard.press('Tab');
  const focusInside = await panel.evaluate(element => element.contains(document.activeElement));
  assert.equal(focusInside, true, 'actual_keyboard_tab_enters_drilldown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: fixture.inputs.camera.name, exact: true })).not.toBeVisible();
  await expect(floor).toHaveValue(fixture.inputs.floor.name); await expect(week).toHaveClass(/bg-primary/);
  const afterView = await page.evaluate(() => ({ scrollY, url: location.href }));
  assert.equal(afterView.url, beforeView.url); assert(Math.abs(afterView.scrollY - beforeView.scrollY) <= 2);
  await checked('actual-keyboard-drilldown-escape-returns-same-floor-period-url-scroll', { beforeView, afterView, focusInside });
  const controls = await page.locator('main button, main input, main select').evaluateAll(elements => elements
    .filter(element => element.getBoundingClientRect().width && element.getBoundingClientRect().height)
    .map(element => { const r = element.getBoundingClientRect(); return { name: element.getAttribute('aria-label') || element.textContent.trim().slice(0, 90),
      tag: element.tagName, disabled: element.disabled, width: r.width, left: r.left, right: r.right }; }));
  assert(controls.filter(row => row.tag === 'SELECT').length > 0); assert(controls.every(row => row.width > 0 && row.left >= -1 && row.right <= 391), 'phone_controls_within_horizontal_viewport');
  await checked('phone-primary-controls-fit-viewport-and-readonly-workflow', { controls, blockedNonReadRequests: blocked });
  await page.screenshot({ path: `${prefix}-phone-arabic-final.png`, fullPage: true });
  proof.blockedNonReadRequests = blocked; proof.browserStep = 'A10-complete'; checkpoint();
};
