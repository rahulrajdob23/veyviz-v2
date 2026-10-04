'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto'), mongoose = require('mongoose');
const http = require('node:http');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
module.exports.run = async function run(f) {
  const { root, prefix, proof, tenantId, dbName, siteA, siteB, siteName, webUrl, people, cleanup } = f;
  require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs', moduleResolution: 'node', jsx: 'react-jsx', esModuleInterop: true } });
  require('tsconfig-paths').register({ baseUrl: path.join(root, 'apps/web'), paths: { '@/*': ['./*'] } });
  const { chromium, expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
  const { seedLocalSession } = require(path.join(root, 'apps/web/tests/e2e/helpers/local-auth.ts'));
  const browser = await chromium.launch({ headless: true }); cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' }); cleanup.push(() => context.close());
  await context.tracing.start({ screenshots: true, snapshots: true }); cleanup.push(() => context.tracing.stop({ path: prefix + '-trace.zip' }));
  let blocked = 0;
  const protect = ctx => ctx.route('**/*', async route => { const r = route.request(), u = new URL(r.url()); if (/^https?:/.test(u.protocol) && !['127.0.0.1', 'localhost'].includes(u.hostname)) { blocked++; return route.abort('blockedbyclient'); }
    if ((u.pathname.startsWith('/web-api/') || u.pathname.startsWith('/api/')) && !['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && !(r.method() === 'POST' && u.pathname === '/web-api/watchlist')) { blocked++; return route.abort('blockedbyclient'); } return route.continue(); });
  await protect(context); await seedLocalSession(context, 'admin');
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  const posts = proof.browserPosts = []; page.on('response', response => { if (new URL(response.url()).pathname === '/web-api/watchlist' && response.request().method() === 'POST') posts.push({ status: response.status(), requestBytes: Buffer.byteLength(response.request().postData() ?? '') }); });
  const checked = (name, observed) => proof.checks.push({ name, passed: true, observed });
  proof.browserStep = 'native protected form ready and context';
  await page.goto(webUrl + '/en/watchlist', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Add a person', exact: true })).toBeVisible();
  const globalSite = page.getByRole('combobox').filter({ hasText: 'All sites' }); await globalSite.click(); await page.getByRole('option', { name: siteName, exact: true }).click();
  await expect(page.getByRole('combobox').filter({ hasText: siteName })).toBeVisible();
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Add someone to the watchlist', exact: true }); await expect(form).toBeVisible();
  const name = 'Owned W05 retry profile', note = 'Owned W05 note preserved through native refusal';
  await form.locator('#watchlist-person-name').fill(name); await form.locator('#watchlist-person-notes').fill(note);
  const invalid = Buffer.from('owned synthetic bytes that are not a PNG');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=', 'base64');
  const original = await people.find({ tenantId }).sort({ personId: 1 }).lean(); assert.equal(original.length, 0);
  // Real native Next HTTP chunked transport: no Content-Length, no intercepted response.
  proof.browserStep = 'native Next unknown-length streamed upload admission';
  const chunkedBody = Buffer.from(JSON.stringify({ name: 'Owned W05 chunked limit', padding: 'x'.repeat(20 * 1024 * 1024) }));
  assert(chunkedBody.length <= 22 * 1024 * 1024);
  const cookie = (await context.cookies(webUrl)).map(value => `${value.name}=${value.value}`).join('; ');
  const chunkedResponse = await new Promise((resolve, reject) => {
    const request = http.request(webUrl + '/web-api/watchlist', { method: 'POST',
      headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked', origin: webUrl, cookie },
      timeout: 20000 }, response => {
      const chunks = []; let bytes = 0;
      response.on('data', chunk => { bytes += chunk.length; if (bytes > 4096) { response.destroy(Error('unexpected_large_refusal')); return; } chunks.push(chunk); });
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', reject);
    });
    request.on('error', reject); request.on('timeout', () => request.destroy(Error('chunked_admission_deadline')));
    for (let offset = 0; offset < chunkedBody.length; offset += 65536) request.write(chunkedBody.subarray(offset, offset + 65536));
    request.end();
  });
  assert.equal(chunkedResponse.status, 413);
  assert.equal(JSON.parse(chunkedResponse.body).error, 'REQUEST_BODY_TOO_LARGE');
  assert.deepEqual(await people.find({ tenantId }).sort({ personId: 1 }).lean(), original);
  checked('W05 native Next chunked unknown-length HTTP upload413 with explicit error and no owner write', { status: 413, bytes: chunkedBody.length, chunkBytes: 65536, declaredLength: null, error: 'REQUEST_BODY_TOO_LARGE', unchangedRows: true });
  const faceSrc = () => form.locator('img').evaluateAll(xs => xs.map(x => x.getAttribute('src')).filter(x => x?.startsWith('data:')));
  // The modal deliberately aria-hides background controls; inspect the retained real value.
  const contextSite = () => page.getByRole('combobox', { includeHidden: true }).filter({ hasText: siteName });
  async function assertKept(bytes) {
    await expect(form).toBeVisible(); await expect(form.locator('#watchlist-person-name')).toHaveValue(name); await expect(form.locator('#watchlist-person-notes')).toHaveValue(note); await expect(contextSite()).toHaveCount(1); await expect(contextSite()).toHaveText(siteName);
    await expect(form.getByRole('button', { name: 'Add person', exact: true })).toBeEnabled();
    const sources = await faceSrc(); assert.equal(sources.length, 1); assert.equal(sha(Buffer.from(sources[0].split(',')[1], 'base64')), sha(bytes));
    assert.deepEqual(await people.find({ tenantId }).sort({ personId: 1 }).lean(), original);
  }
  async function submit(expectedStatus) {
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/web-api/watchlist' && response.request().method() === 'POST', { timeout: 45000 });
    await form.getByRole('button', { name: 'Add person', exact: true }).click(); const response = await pending;
    assert.equal(response.status(), expectedStatus, 'Native refusal status must remain truthful'); return response;
  }
  proof.browserStep = 'invalid real browser image rejected without form reset';
  await form.locator('#watchlist-person-files').setInputFiles({ name: 'owned-invalid.png', mimeType: 'image/png', buffer: invalid });
  await expect.poll(async () => (await faceSrc()).length).toBe(1); await submit(400); await assertKept(invalid);
  checked('W05 actual browser invalid image400 retains name/note/image and selected site context with no native row', { status: 400, inputSha: sha(invalid), photoOwnershipScope: 'tenant', selectedContextSiteId: siteA, unchangedRows: true });
  proof.browserStep = 'oversized real browser image rejected without form reset';
  await form.getByRole('button', { name: 'Remove', exact: true }).click();
  const oversized = Buffer.concat([png, Buffer.alloc(16 * 1024 * 1024)]);
  await form.locator('#watchlist-person-files').setInputFiles({ name: 'owned-oversized.png', mimeType: 'image/png', buffer: oversized });
  await expect.poll(async () => (await faceSrc()).length).toBe(1); await submit(413); await assertKept(oversized);
  checked('W05 actual browser oversized request413 retains name/note/image and scope with no native row', { status: 413, inputBytes: oversized.length, inputSha: sha(oversized), unchangedRows: true, currentTenant: tenantId });
  proof.browserStep = 'corrected retry saves one native record and cold reopens';
  await form.getByRole('button', { name: 'Remove', exact: true }).click();
  await form.locator('#watchlist-person-files').setInputFiles({ name: 'owned-corrected.png', mimeType: 'image/png', buffer: png });
  await expect.poll(async () => (await faceSrc()).length).toBe(1); const savedResponse = await submit(201); const saved = (await savedResponse.json()).data; assert(saved?.id); proof.personId = saved.id;
  await expect(form).toHaveCount(0); const rows = await people.find({ tenantId }).lean(); assert.equal(rows.length, 1); const row = rows[0];
  assert.equal(row.personId, saved.id); assert.equal(row.person.name, name); assert.equal(row.person.notes, note); assert.equal(row.faces.length, 1); assert.equal(sha(Buffer.from(row.faces[0].dataUrl.split(',')[1], 'base64')), sha(png));
  assert.equal(row.person.siteId, undefined, 'No invented site ownership on tenant profile');
  const coldConnection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false }).asPromise(); cleanup.push(() => coldConnection.close());
  assert.deepEqual(await coldConnection.collection(people.collection.name).find({ tenantId }).toArray(), rows);
  const coldContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' }); cleanup.push(() => coldContext.close()); await protect(coldContext); await seedLocalSession(coldContext, 'admin');
  const coldPage = await coldContext.newPage(); await coldPage.goto(webUrl + '/en/watchlist?personId=' + encodeURIComponent(saved.id), { waitUntil: 'domcontentloaded' });
  await expect(coldPage.getByTestId('watchlist-person-row-' + saved.id)).toContainText(name); await expect(coldPage.getByTestId('watchlist-person-context')).toContainText(name); await expect(coldPage.getByTestId('watchlist-person-context')).toContainText(note);
  checked('W05 corrected retry persists exactly one original-tenant profile and exact PNG; independent Mongo/context cold reopen agrees', { personId: saved.id, rows: 1, photoBytes: png.length, photoSha: sha(png), notesPreserved: true, nativeColdRead: true });
  proof.browserStep = 'actual native IAM site-only and foreign profile refusals';
  const before = await people.find({ tenantId }).sort({ personId: 1 }).lean();
  const statuses = [];
  for (const route of ['/api/watchlist', `/api/watchlist?siteId=${siteB}`, `/api/watchlist/${saved.id}`, `/api/watchlist/${saved.id}?siteId=${siteA}`, `/api/watchlist/${saved.id}?siteId=${siteB}`]) {
    const response = await context.request.get('http://127.0.0.1:3001' + route, { headers: { Authorization: 'Bearer w05-site-only' } }); const body = await response.text(); statuses.push({ route, status: response.status(), responseBytes: Buffer.byteLength(body) }); assert.equal(response.status(), 403); assert.equal(JSON.parse(body).data, undefined); assert(!body.includes(name)); assert(!body.includes('data:image')); assert(!body.includes(png.toString('base64')));
  }
  const foreign = await context.request.get('http://127.0.0.1:3001/api/watchlist/' + saved.id, { headers: { Authorization: 'Bearer w05-foreign' } }); assert.equal(foreign.status(), 404); const foreignBody = await foreign.text(); assert(!foreignBody.includes('data:image')); assert(!foreignBody.includes(png.toString('base64')));
  assert.deepEqual(await people.find({ tenantId }).sort({ personId: 1 }).lean(), before);
  checked('W05 actual native IAM site-only principal cannot read tenant-wide photos with any site query; foreign tenant404 leaks no private bytes and rows unchanged', { siteBinding: siteB, profileScope: 'tenant', refusals: statuses, foreignStatus: 404, unchanged: true });
  assert.deepEqual(posts.map(row => row.status), [400, 413, 201]); proof.blockedRequests = blocked;
  fs.writeFileSync(prefix + '-browser.json', JSON.stringify({ completed: true, checks: proof.checks, posts, blocked }, null, 2), { flag: 'wx' });
};
