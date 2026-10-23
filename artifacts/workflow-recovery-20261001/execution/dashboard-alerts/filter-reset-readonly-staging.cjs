'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
const { chromium, expect } = require(path.resolve('apps/web/node_modules/@playwright/test'));
async function main() {
  const cookies = JSON.parse(process.env.STAGING_QA_COOKIES ?? 'null'); assert.ok(Array.isArray(cookies) && cookies.length);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'owned-alert-manifest-second.json')));
  assert.equal(manifest.tenantId, 'gated-community');
  const owned = manifest.events[0], base = 'https://staging.veyviz.com', key = 'veyviz:alerts:last-url:gated-community';
  const receipt = path.join(__dirname, `filter-reset-readonly-staging-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}.json`);
  const proof = { capturedAt: new Date().toISOString(), checks: [], blockedMutations: 0, businessWrites: 0, mockedProductReplies: false, responses: [], limitations: ['Existing deployed staging code and actual human login. This does not test unreleased local fixes or accept every DA02/DA03 navigation variant. No business records changed; browser preference state is isolated to this context.'] };
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, timezoneId: 'Asia/Kolkata', viewport: { width: 1536, height: 960 }, serviceWorkers: 'block' });
  await context.addCookies(cookies);
  const save = () => fs.writeFileSync(receipt, JSON.stringify(proof, null, 2) + '\n');
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === base && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && (url.pathname.startsWith('/web-api/') || url.pathname.startsWith('/api/'))) { proof.blockedMutations++; return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('response', response => { const url = new URL(response.url()); if (url.origin === base && url.pathname === '/web-api/alerts') proof.responses.push({ status: response.status(), queryKeys: [...url.searchParams.keys()], ownedCamera: url.searchParams.get('cameraId') === owned.cameraId }); });
  const step = async (name, action) => { try { proof.checks.push({ name, status: 'pass', actual: await action() }); } catch (error) { proof.checks.push({ name, status: 'failed', error: { name: error.name, actual: typeof error.actual === 'number' ? error.actual : undefined, expected: typeof error.expected === 'number' ? error.expected : undefined, frames: String(error.stack).split('\n').filter(line => /\bat /.test(line)).slice(0, 3) } }); throw error; } finally { save(); } };
  try {
    const explicit = new URLSearchParams({ siteId: owned.siteId, cameraId: owned.cameraId, type: owned.type, severity: 'high', category: 'operational', from: String(owned.ts - 1), to: String(manifest.events[1].ts + 1), view: 'events', sort: 'camera', sortDirection: 'asc', page: '2', limit: '25' });
    const stale = new URLSearchParams({ cameraId: 'unowned-old-memory', severity: 'critical', query: 'old-memory', page: '9' }).toString();
    await context.addInitScript(({ key, stale }) => { if (!sessionStorage.getItem('workflow-preference-seeded')) { localStorage.setItem(key, stale); sessionStorage.setItem('workflow-preference-seeded', 'true'); } }, { key, stale });
    await step('Explicit owned scope overrides conflicting remembered filters on cold staging load', async () => {
      const responsePromise = page.waitForResponse(response => { const url = new URL(response.url()); return url.pathname === '/web-api/alerts' && url.searchParams.get('cameraId') === owned.cameraId; }, { timeout: 30000 });
      await page.goto(`${base}/en/alerts?${explicit}`, { waitUntil: 'domcontentloaded' }); const response = await responsePromise; assert.equal(response.status(), 200);
      await expect(page.getByRole('button', { name: 'Reset filters', exact: true })).toBeVisible({ timeout: 30000 });
      const params = new URL(page.url()).searchParams; assert.equal(params.get('cameraId'), owned.cameraId); assert.equal(params.get('severity'), 'high'); assert.equal(params.get('query'), null);
      const memory = await page.evaluate(key => localStorage.getItem(key), key); assert.ok(memory); assert.equal(new URLSearchParams(memory).get('cameraId'), owned.cameraId); return { actualOwnedHttp: 200, rememberedOverride: true, keys: [...params.keys()] };
    });
    await step('Reset filters clears visible search, scoped URL and stored filter/pagination state', async () => {
      const resetResponse = page.waitForResponse(response => { const url = new URL(response.url()); return url.pathname === '/web-api/alerts' && !url.searchParams.has('cameraId'); }, { timeout: 30000 });
      await page.getByRole('button', { name: 'Reset filters', exact: true }).click();
      assert.equal((await resetResponse).status(), 200);
      await expect.poll(() => new URL(page.url()).searchParams.get('cameraId'), { timeout: 15000 }).toBe(null);
      const params = new URL(page.url()).searchParams;
      for (const field of ['cameraId', 'siteId', 'type', 'severity', 'category', 'query', 'from', 'to', 'page', 'limit', 'sort', 'sortDirection']) assert.equal(params.get(field), null, `Reset left ${field}`);
      const search = page.getByPlaceholder('Search by camera, event or tag'); await expect(search).toHaveValue('');
      await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key), { timeout: 15000 }).toBe(null);
      return { noScopedUrl: true, noStoredPreference: true, defaultPagination: true, emptySearch: true };
    });
    await step('Leaving for Analytics and returning after reset does not restore the old scope', async () => {
      await page.goto(`${base}/en/analytics`, { waitUntil: 'domcontentloaded' });
      await page.goto(`${base}/en/alerts`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: 'Reset filters', exact: true })).toBeVisible({ timeout: 30000 });
      const params = new URL(page.url()).searchParams; assert.equal(params.get('cameraId'), null); assert.equal(params.get('severity'), null); assert.equal(params.get('page'), null);
      const coldResponse = page.waitForResponse(response => { const url = new URL(response.url()); return url.pathname === '/web-api/alerts' && !url.searchParams.has('cameraId'); }, { timeout: 30000 });
      await page.reload({ waitUntil: 'domcontentloaded' }); assert.equal((await coldResponse).status(), 200); await expect(page.getByRole('button', { name: 'Reset filters', exact: true })).toBeVisible({ timeout: 30000 });
      assert.equal(new URL(page.url()).searchParams.get('cameraId'), null); assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
      return { returnAndReloadClear: true };
    });
    proof.completed = true;
  } catch { proof.completed = false; process.exitCode = 1; }
  finally {
    proof.finishedAt = new Date().toISOString(); proof.sourceHashes = Object.fromEntries(['apps/web/app/[locale]/alerts/page.tsx', 'apps/web/lib/alerts-url-state.ts'].map(file => [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
    save(); await browser.close(); console.log(JSON.stringify({ receipt, completed: proof.completed, checks: proof.checks.map(({ name, status }) => ({ name, status })), blockedMutations: proof.blockedMutations }));
  }
}
main().catch(error => { console.error(error.name); process.exitCode = 1; });
