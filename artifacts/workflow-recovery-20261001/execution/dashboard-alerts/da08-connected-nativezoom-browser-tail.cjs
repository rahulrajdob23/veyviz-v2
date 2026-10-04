'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

module.exports.run = async function run(f) {
  const { root, prefix, proof, siteId, registryId, type, webUrl, alertId, recordingId, eventTime, cleanup } = f;
  require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', jsx: 'react-jsx', esModuleInterop: true } });
  require('tsconfig-paths').register({ baseUrl: path.join(root, 'apps/web'), paths: { '@/*': ['./*'] } });
  const { chromium } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
  const { seedLocalSession } = require(path.join(root, 'apps/web/tests/e2e/helpers/local-auth.ts'));
  const profile = path.join(os.tmpdir(), `veyviz-da08-tail-profile-${crypto.randomUUID()}`);
  const context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block', args: ['--no-first-run', '--no-default-browser-check'] });
  cleanup.push(() => context.close());
  context.setDefaultTimeout(20000);

  const progressPath = prefix + '-browser-tail-progress.json';
  const checks = [], observed = { recordingResponses: [], handoffs: [] };
  function checkpoint(name, phase, detail) {
    const item = { name, phase, detail };
    checks.push(item);
    fs.writeFileSync(progressPath, JSON.stringify({ buildId: proof.buildId, retainedPriorPrefix: 'da08-connected-2026-10-04T02-38-38.849Z-4b4d06fe-5696-4dff-96f0-67c2305f979e.json', checks, observed }, null, 2));
  }
  async function step(name, fn) {
    checkpoint(name, 'before');
    try { const detail = await fn(); checkpoint(name, 'pass', detail); return detail; }
    catch (error) {
      checkpoint(name, 'failed', { name: error?.name, code: error?.code, message: String(error?.message ?? error).split(/\r?\n/, 1)[0], frames: String(error?.stack ?? '').split(/\r?\n/).slice(1, 5) });
      throw error;
    }
  }

  await step('native Chrome 200% setting admission', async () => {
    const probe = await context.newPage();
    await probe.goto(webUrl + '/api/auth/session', { waitUntil: 'domcontentloaded' });
    const before = await probe.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio, scale: visualViewport.scale, zoom: getComputedStyle(document.documentElement).zoom }));
    const settings = await context.newPage();
    await settings.goto('chrome://settings/appearance');
    const selector = settings.locator('select#zoomLevel');
    await selector.waitFor();
    const options = await selector.locator('option').evaluateAll(items => items.map(item => ({ value: item.value, text: item.textContent.trim() })));
    const option = options.find(item => item.text === '200%');
    assert(option, 'native Chrome exposes 200% page zoom setting');
    await selector.selectOption(option.value);
    assert.equal(await selector.inputValue(), '2');
    await probe.reload();
    const after = await probe.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio, scale: visualViewport.scale, zoom: getComputedStyle(document.documentElement).zoom, transform: getComputedStyle(document.body).transform }));
    assert.equal(after.dpr / before.dpr, 2);
    assert(Math.abs(after.width * 2 - before.width) <= 1);
    assert.equal(after.scale, 1); assert.equal(after.zoom, '1'); assert.equal(after.transform, 'none');
    await settings.close(); await probe.close();
    return { setting: 'chrome://settings/appearance select#zoomLevel=2', before, after };
  });

  await step('private local session and read-only request boundary', async () => {
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (['/api/', '/web-api/'].some(prefix => url.pathname.startsWith(prefix)) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.abort('blockedbyclient');
      if (/^https?:/.test(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort('blockedbyclient');
      return route.continue();
    });
    await seedLocalSession(context, 'admin');
    return { role: 'local-admin', contextIsolated: true, nonReadBusinessRequestsBlocked: true, externalHTTPBlocked: true };
  });

  const page = await context.newPage(); page.setDefaultTimeout(20000);
  page.on('response', async response => {
    const url = new URL(response.url());
    if (url.pathname !== '/web-api/recordings') return;
    let body; try { body = await response.json(); } catch { return; }
    observed.recordingResponses.push({ search: url.search, status: response.status(), ids: (body?.data ?? body ?? []).map(row => row?.id).filter(Boolean).slice(0, 30) });
    fs.writeFileSync(progressPath, JSON.stringify({ buildId: proof.buildId, retainedPriorPrefix: 'da08-connected-2026-10-04T02-38-38.849Z-4b4d06fe-5696-4dff-96f0-67c2305f979e.json', checks, observed }, null, 2));
  });
  const from = eventTime - 90000, to = eventTime + 90000;
  const alertUrl = `${webUrl}/ar/alerts?view=events&severity=high&category=operational&siteId=${encodeURIComponent(siteId)}&cameraId=${encodeURIComponent(registryId)}&type=${encodeURIComponent(type)}&from=${from}&to=${to}`;
  const row = page.locator('button:visible').filter({ hasText: 'Owned navigation camera' }).filter({ hasText: 'Owned navigation threshold' }).first();

  async function openActualDetail(name) {
    await page.goto(alertUrl, { waitUntil: 'domcontentloaded' });
    await row.waitFor({ state: 'visible' });
    await row.focus();
    assert.equal(await row.evaluate(element => element === document.activeElement), true, 'MobileAlertCard receives real keyboard focus');
    await page.keyboard.press('Enter');
    await page.locator('[role="dialog"]').waitFor({ state: 'visible' });
    return { alertId, visibleCardText: (await row.innerText()).slice(0, 180), dialogVisible: true, openMethod: 'focused actual card + Enter (retained proven detail-access path)', currentUrl: page.url(), purpose: name };
  }
  async function follow(label, expected, requireRecordingId = false) {
    return step(`${label} actual alert-detail handoff`, async () => {
      const opened = await openActualDetail(label);
      const selector = label === 'recording' ? 'a[href*="/recordings?"]' : 'a[href*="/admin/tools/drawing?"]';
      const links = page.locator(`[role="dialog"] ${selector}`);
      assert.equal(await links.count(), 1, `${label} detail link is unique`);
      const href = await links.getAttribute('href');
      const target = new URL(href, page.url());
      for (const [key, value] of Object.entries(expected)) assert.equal(target.searchParams.get(key), value, `${label} outgoing ${key}`);
      const responseWait = requireRecordingId ? page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/web-api/recordings' && url.searchParams.get('cameraId') === registryId;
      }) : undefined;
      await links.click();
      const expectedPath = label === 'recording' ? '/ar/recordings' : '/ar/admin/tools/drawing';
      await page.waitForURL(url => url.pathname === expectedPath);
      const arrived = new URL(page.url());
      for (const [key, value] of Object.entries(expected)) assert.equal(arrived.searchParams.get(key), value, `${label} arrived ${key}`);
      const result = { label, opened, href, arrived: page.url(), preserved: expected, recordingResponse: undefined };
      observed.handoffs.push(result);
      fs.writeFileSync(progressPath, JSON.stringify({ buildId: proof.buildId, retainedPriorPrefix: 'da08-connected-2026-10-04T02-38-38.849Z-4b4d06fe-5696-4dff-96f0-67c2305f979e.json', checks, observed }, null, 2));
      let recordingResponse;
      if (responseWait) {
        const response = await responseWait;
        const body = await response.json();
        const ids = (body?.data ?? body ?? []).map(row => row?.id).filter(Boolean);
        const responseUrl = new URL(response.url());
        recordingResponse = { status: response.status(), ids, targetRecordingReturned: ids.includes(recordingId), search: responseUrl.search, siteIdQueryPresent: responseUrl.searchParams.has('siteId') };
        assert.equal(response.status(), 200); assert(ids.includes(recordingId), 'canonical recording list shows the same actual owner ID');
        assert.equal(responseUrl.searchParams.get('cameraId'), registryId);
        assert.equal(responseUrl.searchParams.get('from'), String(from));
        assert.equal(responseUrl.searchParams.get('to'), String(to));
        result.recordingResponse = recordingResponse;
      }
      fs.writeFileSync(progressPath, JSON.stringify({ buildId: proof.buildId, retainedPriorPrefix: 'da08-connected-2026-10-04T02-38-38.849Z-4b4d06fe-5696-4dff-96f0-67c2305f979e.json', checks, observed }, null, 2));
      return result;
    });
  }

  const common = { cameraId: registryId, siteId };
  await follow('recording', { ...common, from: String(from), to: String(to) }, true);
  await follow('drawing', { ...common, ruleId: 'owned-rule-da08' });
  proof.browserTail = { passedHandoffs: observed.handoffs.map(item => item.label), observed, blockedMutationCount: 'all non-read API requests aborted' };
  fs.writeFileSync(prefix + '-browser-tail.json', JSON.stringify({ completed: true, buildId: proof.buildId, alertId, recordingId, checks, observed, retainedPriorPrefix: 'da08-connected-2026-10-04T02-38-38.849Z-4b4d06fe-5696-4dff-96f0-67c2305f979e.json' }, null, 2), { flag: 'wx' });
  proof.completed = true;
  await context.close();
};
