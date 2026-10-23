const fs = require('node:fs');
const { chromium, expect } = require(require.resolve('@playwright/test', { paths: [`${process.cwd()}/apps/web`] }));

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ baseURL: process.env.E2E_WEB_BASE_URL, ignoreHTTPSErrors: true });
  await context.addCookies(JSON.parse(process.env.STAGING_QA_COOKIES || '[]'));
  await context.route('**/*', route => ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method()) ? route.continue() : route.abort('blockedbyclient'));
  const results = [];
  const page = await context.newPage();
  try {
    for (const width of [1366, 1536]) {
      const item = { family: 'B02', width, checks: {}, passed: false };
      results.push(item);
      try {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/en/alerts', { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('heading', { name: 'Alerts', exact: true })).toBeVisible({ timeout: 30000 });
        const sidebar = page.locator('aside').filter({ has: page.locator('nav') }).first();
        item.step = 'expand sidebar';
        await sidebar.hover();
        item.step = 'navigate Analytics';
        await sidebar.locator('a[href="/en/analytics"]').click();
        await expect(page).toHaveURL(/\/en\/analytics(?:\?|$)/);
        const week = page.locator('main header').getByRole('button', { name: /week|7 days/i });
        item.step = 'click Week';
        item.geometry = await week.evaluate(el => {
          const rows = [];
          for (let node = el; node && rows.length < 9; node = node.parentElement) {
            const rect = node.getBoundingClientRect();
            const css = getComputedStyle(node);
            rows.push({ tag: node.tagName, classes: node.className, x: rect.x, y: rect.y, width: rect.width, height: rect.height, overflowX: css.overflowX, position: css.position });
          }
          return rows;
        });
        await week.click({ timeout: 10000 });
        await expect(week).toHaveClass(/bg-primary/);
        item.checks.analyticsControl = true;
        await page.goBack();
        await expect(page.getByRole('heading', { name: 'Alerts', exact: true })).toBeVisible();
        await sidebar.hover();
        await sidebar.locator('a[href="/en/alerts"]').click();
        const all = page.locator('main').getByRole('button', { name: 'All', exact: true });
        await all.click({ timeout: 10000 });
        await expect(all).toHaveClass(/bg-primary/);
        item.checks.alertsControl = true;
        item.passed = true;
      } catch (error) { item.failure = String(error.message).slice(0, 2000).replace(/https?:\/\/\S+/g, '[url]'); }
    }
    const item = { family: 'B02', width: 390, checks: {}, passed: false };
    results.push(item);
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/en/alerts', { waitUntil: 'domcontentloaded' });
      const trigger = page.getByRole('button', { name: 'Toggle navigation', exact: true });
      await trigger.click({ timeout: 30000 });
      const drawer = page.getByRole('dialog');
      await expect(drawer).toBeVisible();
      await page.keyboard.press('Tab');
      item.checks.focusContained = await drawer.evaluate(el => el.contains(document.activeElement));
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(trigger).toBeFocused();
      item.checks.focusReturned = true;
      await trigger.click();
      await drawer.locator('a[href="/en/analytics"]').click();
      await expect(page).toHaveURL(/\/en\/analytics(?:\?|$)/);
      await expect(drawer).toBeHidden();
      await page.locator('main header').getByRole('button', { name: /week|7 days/i }).click();
      item.checks.navigationClosed = true;
      item.passed = Object.values(item.checks).every(Boolean);
    } catch (error) { item.failure = String(error.message).split('\n')[0].replace(/https?:\/\/\S+/g, '[url]'); }
    fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/staging-interactive-navigation.json', JSON.stringify({ observedAt: new Date().toISOString(), layer: 'actual authenticated staging browser; all writes blocked', results }, null, 2));
    console.log(JSON.stringify(results));
  } finally { await browser.close(); }
}
main().catch(() => { console.error('Navigation runner failed; details withheld to protect authentication.'); process.exitCode = 1; });
