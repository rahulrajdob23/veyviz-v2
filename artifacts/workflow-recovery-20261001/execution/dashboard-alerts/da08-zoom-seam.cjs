'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { chromium } = require(path.join(process.cwd(), 'apps/web/node_modules/@playwright/test'));
const out = path.join(process.cwd(), 'artifacts/workflow-recovery-20261001/execution/dashboard-alerts/DA08-zoom-seam-receipt.json');
const profile = path.join(os.tmpdir(), `veyviz-da08-zoom-${crypto.randomUUID()}`);
const proof = { kind: 'DA08 real browser zoom seam only; no product app', phases: [] };
function checkpoint(name, passed, observed) { proof.phases.push({ name, passed, observed }); fs.writeFileSync(out, JSON.stringify(proof, null, 2)); }
(async () => {
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, { headless: false, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto('data:text/html,<meta name="viewport" content="width=device-width,initial-scale=1"><main style="width:100%;height:100vh">DA08 zoom seam</main>');
    const sample = () => page.evaluate(() => ({ innerWidth, innerHeight, devicePixelRatio, visualViewportScale: visualViewport?.scale ?? null, cssZoom: getComputedStyle(document.documentElement).zoom, bodyTransform: getComputedStyle(document.body).transform }));
    const baseline = await sample();
    checkpoint('baseline 390px page', baseline.innerWidth === 390 && baseline.visualViewportScale === 1 && baseline.cssZoom === '1' && baseline.bodyTransform === 'none', baseline);
    let current = baseline;
    for (let i = 1; i <= 8 && current.innerWidth > 230; i++) {
      await page.keyboard.press('Control+Shift+Equal');
      await page.waitForTimeout(120);
      current = await sample();
      checkpoint(`browser zoom shortcut step ${i}`, current.innerWidth < baseline.innerWidth && current.visualViewportScale === 1, current);
    }
    const passed = current.innerWidth <= 230 && current.devicePixelRatio / baseline.devicePixelRatio >= 1.8 && current.visualViewportScale === 1 && current.cssZoom === '1' && current.bodyTransform === 'none';
    proof.result = passed ? 'PASS' : 'FAIL';
    proof.zoomAtPage = { baseline, final: current };
    fs.writeFileSync(out, JSON.stringify(proof, null, 2));
    process.exitCode = passed ? 0 : 2;
  } catch (error) {
    proof.result = 'FAULT'; proof.error = { name: error?.name, code: error?.code, firstLine: String(error?.message ?? error).split(/\r?\n/, 1)[0] };
    fs.writeFileSync(out, JSON.stringify(proof, null, 2)); process.exitCode = 1;
  } finally { await context?.close().catch(() => {}); }
})().catch(error => { proof.result = 'FAULT'; proof.error = { name: error?.name, code: error?.code, firstLine: String(error?.message ?? error).split(/\r?\n/, 1)[0] }; fs.writeFileSync(out, JSON.stringify(proof, null, 2)); process.exitCode = 1; });
