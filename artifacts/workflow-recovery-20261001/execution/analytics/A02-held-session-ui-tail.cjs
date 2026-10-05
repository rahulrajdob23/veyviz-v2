'use strict';
// Called by the existing genuine workflow; owns no browser, authentication, grants or fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs');
module.exports.run = async function run({ page, expectedOrigin, cameraId, cameraName, measurements, evidencePath }) {
  const proof = { family: 'A02', completed: false, familyAccepted: false, checks: [], limitations: ['Checks the supplied independently measured source rows through actual Gateway and camera UI, including reload. No session construction or login.', 'Threshold Alerts/queue-breach outcomes, saved-window operator-facts occupancy/crossings and each overview widget still require their independent oracles.'] };
  assert(page && expectedOrigin && cameraId && cameraName && evidencePath);
  assert(Array.isArray(measurements) && measurements.length > 0, 'Independent owner-write oracle required');
  assert(measurements.every(m => typeof m.perimeterId === 'string' && Number.isFinite(m.value) && Number.isFinite(m.observedAt)), 'Expected values must come from owner-write input, not HTTP readbacks');
  const { expect } = require('../../../../apps/web/node_modules/@playwright/test');
  const checked = (name, detail = {}) => proof.checks.push({ name, passed: true, ...detail });
  const get = async route => { const reply = await page.request.get(expectedOrigin + route, { timeout: 8000, maxRedirects: 0 }); assert.equal(reply.status(), 200, `Held session or owner unavailable:${route}:${reply.status()}`); return reply.json(); };
  const assertScope = () => { const url = new URL(page.url()); assert.equal(url.origin, expectedOrigin, 'Held authenticated origin changed'); assert(/\/en\/analytics\/?$/.test(url.pathname), 'Caller must provide the existing authenticated Analytics page'); };
  const sourceCheck = async phase => {
    assertScope();
    const rows = await get('/api/analytics/perimeters');
    const camera = await get('/api/analytics/camera-analytics/' + encodeURIComponent(cameraId));
    for (const oracle of measurements) {
      const row = rows.items.find(r => r.id === oracle.perimeterId);
      assert(row, `Missing owner measurement:${oracle.perimeterId}`);
      assert.equal(row.latestCount, oracle.value); assert.equal(row.lastUpdated, oracle.observedAt);
      if (oracle.intent) assert.equal(row.aiRuleIntent, oracle.intent);
      for (const metric of ['dwellSeconds', 'queueDepth', 'occupancy']) if (oracle[metric] !== undefined) assert.equal(row[metric], oracle[metric]);
      const widget = camera.livePerimeters.find(r => r.id === oracle.perimeterId);
      assert(widget, `Missing camera widget:${oracle.perimeterId}`);
      const stale = Date.now() - oracle.observedAt > 300000;
      assert.equal(widget.lastUpdated, oracle.observedAt);
      assert.equal(widget.directReading, stale ? null : oracle.value);
      assert.equal(widget.isStale, stale);
      assert.equal(widget.status, stale ? 'unavailable' : 'available');
    }
    checked(`${phase}:Gateway measurement/provenance and camera API match independent oracle`, { measurements: measurements.length });
    const opener = page.getByRole('button').filter({ hasText: cameraName });
    await expect(opener).toBeVisible({ timeout: 8000 });
    await opener.click();
    const pane = page.locator('div.fixed.inset-y-0.z-50');
    await expect(pane).not.toHaveAttribute('inert', '');
    await expect(page.getByRole('heading', { name: cameraName, exact: true })).toBeVisible();
    for (const oracle of measurements) {
      const widget = camera.livePerimeters.find(r => r.id === oracle.perimeterId);
      const card = pane.locator('div.flex.items-center.justify-between.rounded-lg.border').filter({ has: page.getByText(widget.name, { exact: true }) });
      await expect(card).toBeVisible();
      await expect(card).toContainText(widget.directReading === null ? 'Unavailable' : String(oracle.value));
    }
    checked(`${phase}:actual camera pane renders independent reading or stale unavailable`);
    await page.keyboard.press('Escape'); await expect(pane).toHaveAttribute('inert', '');
  };
  try {
    await sourceCheck('held main session');
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 10000 });
    await sourceCheck('same genuine session cold page reload');
    proof.completed = true;
  } catch (e) { proof.error = { name: e.name, message: String(e.message).slice(0, 350) }; throw e; }
  finally { proof.capturedAt = new Date().toISOString(); fs.writeFileSync(evidencePath, JSON.stringify(proof, null, 2), { flag: 'wx' }); }
  return proof;
};
