import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {expect, test, type Page, type APIRequestContext} from '@playwright/test';
import {seedLocalSession} from '@/tests/e2e/helpers/local-auth';

const manifestPath = process.env.REPORT_ARTIFACT_CONNECTED_MANIFEST;
if (!manifestPath) throw new Error('Requires artifact-history-connected-browser.cjs and a completed native public artifact receipt');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
  gatewayUrl: string; webUrl: string; tenantId: string; reportId: string; filename: string;
  version: string; sizeBytes: number; leafControl: string; evidencePrefix: string;
};
const href = `/web-api/reports/${encodeURIComponent(manifest.reportId)}/artifact`;
const refreshHref = `${href}/refresh`;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const evidence = (name: string, value: object) => writeFileSync(`${manifest.evidencePrefix}-${name}.json`, JSON.stringify(value, null, 2), {flag: 'wx'});
const row = (page: Page) => page.getByTestId('report-artifact-history').locator(`[data-report-id="${manifest.reportId}"]`);
async function admit(page: Page, role: 'admin' | 'viewer' = 'admin') {
  await seedLocalSession(page.context(), role);
  const session = await page.request.get('/api/auth/session');
  expect(session.status(), 'Native workspace/session prerequisite').toBe(200);
  expect(await session.json()).toMatchObject({tenant: manifest.tenantId, roles: [role], authMode: 'local-e2e'});
  const access = await page.request.get('/web-api/iam/me');
  expect(access.status(), 'Native local-session IAM prerequisite').toBe(200);
  const permissions = (await access.json()).permissions;
  if (role === 'admin') expect(permissions).toContain('report.summary.read');
  else expect(permissions).not.toContain('report.summary.read');
  const legal = await page.request.get('/web-api/legal/me');
  expect(legal.status()).toBe(200);
  expect(await legal.json()).toMatchObject({productAccessAllowed: true});
}
async function openHistory(page: Page, locale: 'en' | 'ar') {
  const response = page.waitForResponse(response => new URL(response.url()).pathname === '/web-api/reports/history');
  await page.goto(`/${locale}/reports`, {waitUntil: 'domcontentloaded'});
  const history = await response;
  expect(history.status(), 'Actual BFF history response').toBe(200);
  const value = await history.json();
  expect(value.data).toContainEqual(expect.objectContaining({reportId: manifest.reportId, version: manifest.version, filename: manifest.filename}));
  const original = value.data.find((item: {reportId: string}) => item.reportId === manifest.reportId);
  expect(Object.keys(original).sort()).toEqual(['contentType','filename','generatedAt','reportId','sizeBytes','version']);
  await expect(row(page)).toBeVisible();
  return original;
}
async function assertOriginalBytes(request: APIRequestContext) {
  const response = await request.get(href);
  expect(response.status(), 'Actual BFF original PDF').toBe(200);
  expect(response.headers()['content-type']).toContain('application/pdf');
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(response.headers()['content-disposition']).toContain('inline');
  const bytes = await response.body();
  expect(bytes.length).toBe(manifest.sizeBytes);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(digest(bytes)).toBe(manifest.version);
  return {version: digest(bytes), sizeBytes: bytes.length};
}
async function leaf(request: APIRequestContext, missing?: boolean) {
  const url = `${manifest.gatewayUrl}/qa/artifact-leaf${missing === undefined ? '' : `?missing=${missing}`}`;
  const response = missing === undefined
    ? await request.get(url, {headers: {'x-qa-leaf-control': manifest.leafControl}})
    : await request.post(url, {headers: {'x-qa-leaf-control': manifest.leafControl}});
  expect(response.status()).toBe(200);
  return response.json();
}

test.use({serviceWorkers: 'block'});
test.describe('original artifact connected owner access (declared local identity/IAM/storage leaves)', () => {
  test.describe.configure({timeout: 90000});

  test('English history/open/access check/reload and cold browser preserve original bytes', async ({page, browser}) => {
    await admit(page);
    const initial = await openHistory(page, 'en');
    const link = row(page).getByRole('link', {name: 'Open original PDF', exact: true});
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    const actualNavigation = page.context().waitForEvent('response', {predicate: response => new URL(response.url()).pathname === href});
    await link.click();
    const navigation = await actualNavigation;
    expect(navigation.status(), 'Actual original-PDF link navigation').toBe(200);
    expect(navigation.headers()['content-type']).toContain('application/pdf');
    for (const popup of page.context().pages()) if (popup !== page) await popup.close();
    const first = await assertOriginalBytes(page.request);
    const refresh = page.waitForResponse(response => new URL(response.url()).pathname === refreshHref);
    await row(page).getByRole('button', {name: 'Check PDF access', exact: true}).click();
    const refreshed = await refresh;
    expect([200,201]).toContain(refreshed.status());
    expect(await refreshed.json()).toMatchObject({...initial, href});
    const reload = page.waitForResponse(response => new URL(response.url()).pathname === '/web-api/reports/history');
    await page.reload({waitUntil: 'domcontentloaded'});
    expect((await reload).status()).toBe(200);
    await expect(row(page)).toBeVisible();
    expect(await assertOriginalBytes(page.request)).toEqual(first);
    const cold = await browser.newContext({baseURL: manifest.webUrl, serviceWorkers: 'block'});
    try {
      const fresh = await cold.newPage();
      await admit(fresh);
      expect(await openHistory(fresh, 'en')).toEqual(initial);
      expect(await assertOriginalBytes(cold.request)).toEqual(first);
    } finally {await cold.close();}
    evidence('english-cold', {passed: true, reportId: manifest.reportId, ...first, identityIAM: 'controlled leaves', storage: 'retained native SDK Mongo transport', pdfTranslation: 'unchanged original'});
  });

  test('Arabic phone history/access check keeps original artifact and fits viewport', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await admit(page);
    await openHistory(page, 'ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(row(page).getByRole('link', {name: 'فتح ملف PDF الأصلي', exact: true})).toHaveAttribute('href', href);
    const response = page.waitForResponse(response => new URL(response.url()).pathname === refreshHref);
    await row(page).getByRole('button', {name: 'التحقق من الوصول إلى PDF', exact: true}).click();
    expect([200,201]).toContain((await response).status());
    const original = await assertOriginalBytes(page.request);
    const size = await page.evaluate(() => ({scroll: document.documentElement.scrollWidth, width: window.innerWidth}));
    expect(size.scroll).toBeLessThanOrEqual(size.width + 1);
    evidence('arabic-phone', {passed: true, ...original, viewport: size, originalPdfLocale: 'en', accessUiLocale: 'ar'});
  });

  test('missing object read is honest and history persists with no regeneration', async ({page, request}) => {
    await admit(page); await openHistory(page, 'en');
    const before = await leaf(request);
    await leaf(request, true);
    try {
      const response = page.waitForResponse(response => new URL(response.url()).pathname === refreshHref);
      await row(page).getByRole('button', {name: 'Check PDF access', exact: true}).click();
      expect((await response).status()).toBe(404);
      await expect(row(page).getByRole('status')).toHaveText('This PDF is unavailable. The saved report remains in your history.');
      await expect(row(page)).toBeVisible();
      expect((await page.request.get(href)).status()).toBe(404);
      const responseOnReload = page.waitForResponse(response => new URL(response.url()).pathname === '/web-api/reports/history');
      await page.reload({waitUntil: 'domcontentloaded'});
      expect((await responseOnReload).status()).toBe(200);
      await expect(row(page)).toBeVisible();
    } finally {await leaf(request, false);}
    const original = await assertOriginalBytes(page.request);
    const after = await leaf(request);
    expect({writes: after.effects.writes, signs: after.effects.signs, renders: after.effects.renders})
      .toEqual({writes: before.effects.writes, signs: before.effects.signs, renders: before.effects.renders});
    evidence('missing-object', {passed: true, ...original, missingRefresh: 404, retainedHistory: true, replacementWrites: 0});
  });

  test('native viewer UI denies access; backend zero-camera, unknown authority, foreign tenant and supplied scope refuse unchanged', async ({page, request}) => {
    await admit(page, 'viewer');
    const before = await leaf(request);
    await page.goto('/en/reports', {waitUntil: 'domcontentloaded'});
    await expect(page.getByText('Reports are not part of your access', {exact: true})).toBeVisible();
    await expect(page.getByTestId('report-artifact-history')).toHaveCount(0);
    // Native Web IAM denies report access; the controlled Gateway leaf separately grants general read with zero cameras.
    const history = await page.request.get('/web-api/reports/history');
    expect(history.status()).toBe(200);
    expect(await history.json()).toEqual({data: []});
    expect(await row(page).count()).toBe(0);
    for (const [url, method] of [[href,'GET'],[refreshHref,'POST']] as const) {
      const response = method === 'GET' ? await page.request.get(url) : await page.request.post(url, {data: {}});
      expect(response.status()).toBe(404);
    }
    const statuses: Record<string, number> = {};
    for (const principal of ['unknown','foreign','no-grant']) {
      const response = await request.get(`${manifest.gatewayUrl}/api/reports/${encodeURIComponent(manifest.reportId)}/artifact`, {headers: {'x-qa-principal': principal}});
      statuses[principal] = response.status();
      expect([401,403,404]).toContain(response.status());
    }
    expect((await request.get(`${manifest.gatewayUrl}/api/reports/${encodeURIComponent(manifest.reportId)}/artifact`)).status()).toBe(401);
    const scoped = await request.get(`${manifest.gatewayUrl}/api/reports/${encodeURIComponent(manifest.reportId)}/artifact?site=all`, {headers: {authorization: 'Bearer local-e2e-access-token-admin'}});
    expect(scoped.status()).toBe(400);
    const suppliedBody = await request.post(`${manifest.gatewayUrl}/api/reports/${encodeURIComponent(manifest.reportId)}/artifact/refresh`, {headers: {authorization: 'Bearer local-e2e-access-token-admin'}, data: {allowedCameraIds: ['arbitrary']}});
    expect(suppliedBody.status()).toBe(400);
    const after = await leaf(request);
    expect(after.effects).toEqual(before.effects);
    evidence('strict-denials', {passed: true, nativeViewerUi: 'permission denied', backendIAM: 'controlled general read grant with zero cameras', viewerDownload: 404, viewerRefresh: 404, statuses, anonymous: 401, queryScope: 400, bodyScope: 400, storageReadsAdded: 0});
  });
});
