// Existing LP01 session recipe, actual native LPR owner and transparent HTTP relay.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = process.cwd();
require('reflect-metadata');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', jsx: 'react-jsx', target: 'ES2022' } });
require('tsconfig-paths').register({ baseUrl: path.join(root, 'apps/web'), paths: { '@/*': ['./*'] } });
const { seedLocalSession } = require(path.join(root, 'apps/web/tests/e2e/helpers/local-auth.ts'));
const { decode, encode } = require(require.resolve('next-auth/jwt', { paths: [path.join(root, 'apps/web')] }));
const { chromium, expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
const mongoose = require('mongoose');
const m = JSON.parse(fs.readFileSync(process.env.LP08_MANIFEST, 'utf8'));
assert.match(m.dbName, /^workflow_lp08_[a-f0-9]{32}$/);
const file = process.env.LP08_BROWSER_RECEIPT;
assert.equal(fs.existsSync(file), false);
const proof = { status: 'running', checks: [], requests: [], productResponsesFulfilled: false,
  limitations: ['Declared synthetic human/IAM session; actual native recognition and decisions. Network outage only, no business-retention or native-device proof.'] };
const save = () => fs.writeFileSync(file, JSON.stringify(proof, null, 2));
let browser, connection, page;
async function check(name, run) {
  proof.phase = name; save();
  const result = await run(); proof.checks.push({ name, passed: true, result }); save();
}
async function main() {
  connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: m.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const visits = connection.collection('lpr_visit_sessions');
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });
  const session = await seedLocalSession(context, 'admin');
  const token = await decode({ token: session.sessionToken, secret: process.env.NEXTAUTH_SECRET }); assert.ok(token);
  const value = await encode({ token: { ...token, authMode: 'credentials' }, secret: process.env.NEXTAUTH_SECRET, maxAge: 28800 });
  await context.addCookies([{ name: 'next-auth.session-token', value, domain: session.target.hostname, path: '/', httpOnly: true, sameSite: 'Lax', secure: false }]);
  page = await context.newPage();
  page.on('response', response => { if (response.url().includes('/web-api/')) proof.requests.push({ path: new URL(response.url()).pathname, status: response.status() }); });
  await page.route('**/*', route => {
    const r = route.request(), u = new URL(r.url());
    if (['GET', 'HEAD', 'OPTIONS'].includes(r.method())) return route.continue();
    if (u.origin === m.webUrl && r.method() === 'POST' && ['/api/auth/discovery', '/web-api/ws-ticket'].includes(u.pathname)) return route.continue();
    const id = /^\/web-api\/lpr\/visit-sessions\/([^/]+)\/decision$/.exec(u.pathname)?.[1];
    let body; try { body = r.postDataJSON(); } catch {}
    if (!m.inspectionOnly && r.method() === 'POST' && m.fixtures.some(f => f.id === id && f.variant !== 'historical') && body?.decision === 'authorized_once') return route.continue();
    proof.blockedMutations ??= []; proof.blockedMutations.push({ path: u.pathname, method: r.method() }); return route.abort();
  });
  const raw = id => visits.findOne({ tenantId: m.tenantId, id });
  const history = () => page.getByText('Decision history', { exact: true }).locator('..');
  async function open(fixture) {
    await page.goto(m.webUrl + '/en/lnpr', { waitUntil: 'domcontentloaded' });
    const row = page.locator('tr').filter({ has: page.getByText(fixture.plateText, { exact: true }) });
    await expect(row).toHaveCount(1, { timeout: 20000 }); await row.click();
    await expect(page.getByRole('button', { name: 'Authorized once', exact: true })).toBeVisible();
  }
  async function saveNote(fixture, note) {
    if (m.inspectionOnly) { await open(fixture); return (await raw(fixture.id)).operatorActions[0]; }
    await open(fixture); await page.getByRole('button', { name: 'Authorized once', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm visit decision', exact: true });
    await expect(dialog).toBeVisible(); await dialog.locator('#lpr-visit-decision-note').fill(note);
    await dialog.getByRole('button', { name: 'Save decision', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 20000 });
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect.poll(async () => (await raw(fixture.id))?.operatorActions?.length).toBe(1);
    await page.reload({ waitUntil: 'domcontentloaded' }); await open(fixture);
    return (await raw(fixture.id)).operatorActions[0];
  }
  await check('historical native entry has no inferred decision on cold open', async () => {
    const f = m.fixtures.find(f => f.variant === 'historical'); const before = await raw(f.id);
    await open(f); await expect(history()).toContainText('No visit decisions recorded yet.');
    await expect(page.getByText('No visit decision', { exact: true }).first()).toBeVisible();
    assert.deepEqual(await raw(f.id), before); return { visitId: f.id, actions: before.operatorActions.length };
  });
  await check('empty approval note remains empty after actual UI save and reload', async () => {
    const f = m.fixtures.find(f => f.variant === 'empty'), a = await saveNote(f, '');
    assert.equal(a.decision, 'authorized_once'); assert.equal(a.approvalNote, undefined); assert.equal(a.notes, undefined);
    await expect(history()).toContainText('--'); return { visitId: f.id, actionId: a.id, noApprovalOrAlternateNote: true };
  });
  await check('1000-character Arabic note persists exactly and wraps on phone width', async () => {
    const f = m.fixtures.find(f => f.variant === 'arabic'), a = await saveNote(f, m.arabic);
    assert.equal(a.approvalNote, m.arabic); assert.equal(a.createdBySubject, 'e2e-admin');
    const note = history().getByText(m.arabic, { exact: true }); await expect(note).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    let bounds;
    await expect.poll(async () => {
      bounds = await note.evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }; });
      proof.phoneBounds = bounds; save();
      return bounds.left >= -1 && bounds.right <= bounds.width + 1 && bounds.scrollWidth <= bounds.clientWidth + 1;
    }, { timeout: 5000 }).toBe(true);
    await page.screenshot({ path: file.replace('.json', '-arabic-phone.png') });
    await page.setViewportSize({ width: 1440, height: 960 }); return { visitId: f.id, actionId: a.id, characters: a.approvalNote.length, bounds };
  });
  await check('real refresh outage keeps scoped totals with stale timestamp and working Retry', async () => {
    await page.goto(m.webUrl + '/en/lnpr', { waitUntil: 'domcontentloaded' });
    const total = page.getByText('Visits in selected time range', { exact: true }).locator('..');
    await expect(total).toContainText('3', { timeout: 20000 });
    const control = async action => { const r = await fetch(m.controlUrl + action, { method: 'POST', headers: { 'x-lp08-control': m.runId } }); assert.equal(r.status, 200); };
    await control('/stop-relay');
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'Summary refresh failed; showing totals last updated' });
    await expect(alert).toBeVisible({ timeout: 25000 }); await expect(total).toContainText('3');
    const text = await alert.innerText(); assert.match(text, /last updated .+\./);
    await control('/start-relay'); await alert.getByRole('button', { name: 'Retry summary', exact: true }).click();
    await expect(alert).toHaveCount(0, { timeout: 20000 }); await expect(total).toContainText('3');
    return { retainedTotal: 3, staleText: text, retryRecovered: true };
  });
  assert.equal(proof.blockedMutations?.length ?? 0, 0); proof.status = 'passed';
}
main().catch(async error => { proof.status = 'failed'; proof.failure = { phase: proof.phase, name: error.name, message: String(error.message).slice(0, 2500) }; if (page && !page.isClosed()) proof.failureBody = (await page.locator('body').innerText()).slice(-6000); process.exitCode = 1; }).finally(async () => { await browser?.close(); await connection?.close(); proof.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify({ status: proof.status, checks: proof.checks.length, failure: proof.failure })); });
