'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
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
  let blocked = 0;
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
  proof.browserPhases = [];
  const phase = (name, details) => { proof.browserPhases.push({ name, details }); checkpoint(); fs.writeFileSync(`${prefix}-browser-phases.json`, JSON.stringify(proof.browserPhases, null, 2)); };
  const checked = (name, details) => { proof.checks.push({ name, pass: true, details }); phase(name, details); };
  const params = new URLSearchParams({ from: String(fixture.from), to: String(fixture.to) });
  proof.browserStep = 'retained-clone-phone-rtl-keyboard-only'; checkpoint();
  await page.goto(`${webUrl}/ar/analytics?${params}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const floor = page.getByRole('combobox', { name: text.filters.view, exact: true });
  await floor.selectOption(fixture.inputs.floor.name);
  const week = page.getByRole('button', { name: text.ranges.week, exact: true }).first();
  await week.press('Enter'); await expect(week).toHaveClass(/bg-primary/);
  const opener = page.getByRole('button').filter({ hasText: fixture.inputs.camera.name });
  await expect(opener).toBeVisible(); await opener.scrollIntoViewIfNeeded();
  const pane = page.locator('div.fixed.inset-y-0.z-50');
  await expect(pane).toHaveAttribute('inert', '');
  const buttons = pane.locator('button');
  for(let index=0; index<await buttons.count(); index++) {
    await buttons.nth(index).evaluate(button=>button.focus());
    await expect(buttons.nth(index)).not.toBeFocused();
  }
  checked('closed-native-pane-inert-prevents-each-child-focus', { children: await buttons.count() });
  for(const method of ['Escape','button']) {
    proof.browserStep = `actual-open-close-${method}`; checkpoint();
    await opener.focus(); const before = await page.evaluate(()=>({url:location.href,scrollY}));
    await page.keyboard.press('Enter'); await expect(pane).not.toHaveAttribute('inert','');
    await expect(page.getByRole('heading',{name:fixture.inputs.camera.name,exact:true})).toBeVisible();
    await page.keyboard.press('Tab');
    assert.equal(await pane.evaluate(element=>element.contains(document.activeElement)),true,'tab_enters_real_open_pane');
    if(method==='Escape') await page.keyboard.press('Escape'); else await buttons.first().click();
    await expect(pane).toHaveAttribute('inert',''); await expect(opener).toBeFocused();
    await expect(floor).toHaveValue(fixture.inputs.floor.name); await expect(week).toHaveClass(/bg-primary/);
    const after = await page.evaluate(()=>({url:location.href,scrollY})); assert.equal(after.url,before.url); assert(Math.abs(after.scrollY-before.scrollY)<=2);
    await page.keyboard.press('Tab'); assert.equal(await pane.evaluate(element=>element.contains(document.activeElement)),false,'closed_pane_excluded_from_next_tab');
    checked(`actual-${method}-close-restores-opener-and-view-with-closed-tab-exclusion`,{before,after});
  }
  const controls = await page.locator('main button, main input, main select').evaluateAll(elements=>elements.filter(element=>{
    if(element.closest('[inert]')) return false;
    const style=getComputedStyle(element),r=element.getBoundingClientRect();
    return style.visibility!=='hidden'&&style.display!=='none'&&r.width>0&&r.height>0&&r.right>0&&r.left<innerWidth;
  }).map(element=>{const r=element.getBoundingClientRect();return{name:element.getAttribute('aria-label')||element.textContent.trim().slice(0,90),tag:element.tagName,left:r.left,right:r.right,width:r.width}}));
  assert(controls.some(row=>row.tag==='SELECT'));assert(controls.every(row=>row.left>=-1&&row.right<=391),'visible_primary_controls_within_phone_viewport');
  checked('phone-visible-primary-controls-fit-viewport-closed-pane-native-inert',{controls});
  await page.screenshot({path:`${prefix}-phone-arabic-final.png`,fullPage:true});
  await page.setViewportSize({width:1440,height:900});
  const row = page.getByRole('row').filter({hasText:fixture.inputs.camera.name});
  await row.click(); await expect(pane).not.toHaveAttribute('inert','');
  // Actual pointer click on the exposed backdrop, outside the 700px RTL pane.
  await page.locator('div.fixed.inset-0.z-40').click({position:{x:1300,y:100}});
  await expect(pane).toHaveAttribute('inert',''); await expect(row).toBeFocused(); await expect(row).toHaveAttribute('tabindex','-1');
  checked('actual-desktop-backdrop-close-restores-pointer-row-without-new-tab-stop',{rowName:fixture.inputs.camera.name});
  assert.equal(blocked,0);proof.blockedNonReadRequests=blocked;proof.browserStep='A10-keyboard-tail-complete';checkpoint();
};
