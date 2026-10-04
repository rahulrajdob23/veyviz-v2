const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
require('reflect-metadata');
const root = process.cwd(), directory = __dirname;
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', jsx: 'react-jsx', target: 'ES2022' } });
require('tsconfig-paths').register({ baseUrl: path.join(root, 'apps/web'), paths: { '@/*': ['./*'] } });
const { seedLocalSession } = require(path.join(root, 'apps/web/tests/e2e/helpers/local-auth.ts'));
const { chromium, expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
const mongoose = require('mongoose'), { Transport, ClientProxyFactory } = require('@nestjs/microservices'), { firstValueFrom, timeout } = require('rxjs');
const manifest = JSON.parse(fs.readFileSync(process.env.NOTIFICATIONS_UI_MANIFEST, 'utf8'));
assert.match(manifest.dbName, /^workflow_notifications_ui_[a-f0-9]{32}$/); assert.equal(manifest.webUrl, 'http://127.0.0.1:3100'); assert.equal(manifest.gatewayUrl, 'http://127.0.0.1:3001');
const receipt = path.join(directory, 'browser.json');
const proof = { status: 'running', startedAt: new Date().toISOString(), checks: [], requests: [], blockedMutations: [], observations: [], productResponsesFulfilled: false, limitations: ['N02/N03/N06 and N01/N04/N05 finite variants only; N07 missing-media variant is in owner driver; N08 snapshot only; N09 not run.', 'No public retry/resend control exists. This proves its absence and existing owner refusal, not a new resend workflow.', 'Controlled local identity/IAM; no camera-scoped permission completeness claim.'] };
const save = () => fs.writeFileSync(receipt, JSON.stringify(proof, null, 2) + '\n');
async function check(id, variant, run) { proof.currentStep = variant; save(); try { proof.checks.push({ id, variant, status: 'pass', result: await run() }); } catch (error) { proof.checks.push({ id, variant, status: 'failed', errorType: error.name, frames: String(error.stack ?? '').split('\n').filter(s => /\bat\s/.test(s) && s.includes('browser.cjs:')).slice(0, 4) }); process.exitCode = 1; } save(); }
function rows(body) { assert.ok(Array.isArray(body.data)); return body.data; }
function safeDelivery(row) { return { id: row.id, sourceId: row.sourceId, status: row.status, state: row.state ?? null, providerAcceptanceState: row.providerAcceptanceState ?? null, authenticatedCallback: row.callbackEvidence?.authenticatedCallback === true, callbackState: row.callbackEvidence?.state ?? null, dryRun: row.dryRun ?? null }; }
async function main() {
  assert.equal(fs.existsSync(receipt), false, 'Archive prior browser evidence before rerun');
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: manifest.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const { DeliveryJobEntity, DeliveryJobSchema } = require(path.join(root, 'services/alerts/dist/models/delivery-job.model'));
  const { DeliveryAttemptEntity, DeliveryAttemptSchema } = require(path.join(root, 'services/alerts/dist/models/delivery-attempt.model'));
  const { DeliveryOutboxService } = require(path.join(root, 'services/alerts/dist/services/delivery-outbox.service'));
  const jobs = connection.model(DeliveryJobEntity.name, DeliveryJobSchema), attempts = connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema);
  // Separate cold Mongo connection + real owner formatter, no adapter/sender registered.
  const cold = new DeliveryOutboxService(jobs, attempts);
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: manifest.ownerPort } });
  const rpc = (cmd, payload) => firstValueFrom(client.send({ cmd }, { tenantId: manifest.tenantId, ...payload, internalToken: process.env.INTERNAL_SERVICE_TOKEN }).pipe(timeout(5000)));
  const browser = await chromium.launch({ headless: true }), context = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  await seedLocalSession(context, 'admin');
  async function delivery(sourceId) { const url = `${manifest.webUrl}/web-api/alerts/${sourceId}/deliveries`, response = await context.request.get(url, { timeout: 10000 }); proof.requests.push({ path: new URL(url).pathname, status: response.status() }); save(); assert.equal(response.status(), 200); const found = rows(await response.json()); assert.equal(found.length, 1); assert.equal(found[0].sourceId, sourceId); return found[0]; }
  async function open(sourceId) {
    const page = await context.newPage();
    await page.route('**/*', route => { const request = route.request(), url = new URL(request.url()); if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue(); if (url.origin === manifest.webUrl && request.method() === 'POST' && ['/api/auth/discovery', '/web-api/ws-ticket'].includes(url.pathname)) return route.continue(); proof.blockedMutations.push({ path: url.pathname, method: request.method() }); save(); return route.abort(); });
    const gotDelivery = page.waitForResponse(response => new URL(response.url()).pathname === `/web-api/alerts/${sourceId}/deliveries`, { timeout: 30000 });
    await page.goto(`${manifest.webUrl}/en/alerts?alertId=${encodeURIComponent(sourceId)}&view=events`, { waitUntil: 'domcontentloaded' });
    const response = await gotDelivery; assert.equal(response.status(), 200);
    const actual = rows(await response.json()); assert.equal(actual.length, 1); assert.equal(actual[0].sourceId, sourceId);
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Delivery', exact: true }) });
    await expect(dialog).toHaveCount(1, { timeout: 10000 }); await expect(dialog).toContainText('Owned notification camera');
    const section = dialog.locator('section').filter({ has: page.getByRole('heading', { name: 'Delivery', exact: true }) });
    await expect(section.locator('dd')).toHaveCount(1, { timeout: 10000 });
    proof.observations.push({ sourceId, ...safeDelivery(actual[0]), renderedTruth: (await section.locator('dd').textContent()).slice(0, 300) }); save();
    await expect(section.getByRole('button', { name: /retry|resend/i })).toHaveCount(0);
    return { page, section, actual: actual[0] };
  }
  try {
    assert.equal((await context.request.get(`${manifest.webUrl}/api/auth/session`)).status(), 200);
    for (const sourceId of [manifest.fixture.httpLost, manifest.fixture.smtpLost]) {
      await check('N02/N03/N06', `${sourceId}: actual cold owner and Gateway unknown oracle`, async () => { const owner = (await cold.listForTenant({ tenantId: manifest.tenantId, sourceDomain: 'alerts', sourceId }))[0]; assert.equal(owner.state, 'unknown'); assert.equal(owner.status, 'retry_dead'); assert.equal(owner.providerAcceptanceState, 'indeterminate'); const gateway = await delivery(sourceId); proof.observations.push({ sourceId, owner: safeDelivery(owner), gateway: safeDelivery(gateway) }); save(); assert.equal(gateway.state, 'unknown'); assert.equal(gateway.providerAcceptanceState, 'indeterminate'); return { sameOwnedJob: owner.id === gateway.id, state: 'unknown' }; });
      await check('N02/N06', `${sourceId}: actual sheet honest unknown and cold reopen same logical job`, async () => { const first = await open(sourceId); const originalId = first.actual.id; await first.page.close(); const second = await open(sourceId); assert.equal(second.actual.id, originalId); await expect(second.section.locator('dd')).toContainText('Delivery status unavailable'); await expect(second.section.locator('dd')).not.toContainText('Could not be sent'); await second.page.close(); return { sameLogicalJob: originalId, coldReopen: true, renderedTruth: 'unknown' }; });
    }
    await check('N03/N05', 'nonexistent public resend; actual owner refuses ambiguous job unchanged', async () => { const sourceId = manifest.fixture.httpLost, jobId = manifest.snapshots[sourceId].jobId, before = await jobs.findById(jobId).lean(), attemptCount = await attempts.countDocuments({ tenantId: manifest.tenantId }); const response = await context.request.post(`${manifest.webUrl}/web-api/alerts/${sourceId}/deliveries/resend`, { data: {}, timeout: 10000 }); assert.equal(response.status(), 404); await rpc('notification-deliveries.retry', { sourceId }); await rpc('notification-deliveries.resend', { sourceId }); assert.deepEqual(await jobs.findById(jobId).lean(), before); assert.equal(await attempts.countDocuments({ tenantId: manifest.tenantId }), attemptCount); return { publicStatus: 404, unchangedJob: true, secondSendAttempt: false }; });
    await check('N01/N04', 'authenticated known receipt survives actual Gateway and cold sheet', async () => { const sourceId = manifest.fixture.known, owner = (await cold.listForTenant({ tenantId: manifest.tenantId, sourceId }))[0]; assert.equal(owner.state, 'delivered'); assert.equal(owner.callbackEvidence.authenticatedCallback, true); const gateway = await delivery(sourceId); proof.observations.push({ sourceId, owner: safeDelivery(owner), gateway: safeDelivery(gateway) }); save(); const rendered = await open(sourceId); await expect(rendered.section.locator('dd')).toContainText('Delivered'); assert.equal(gateway.state, 'delivered'); assert.equal(gateway.callbackEvidence.authenticatedCallback, true); await rendered.page.close(); return { actualAuthenticatedCallback: true, renderedTruth: 'delivered' }; });
    await check('N05', 'wrong human principal denied and owner unchanged', async () => { const before = await jobs.findById(manifest.snapshots[manifest.fixture.httpLost].jobId).lean(), viewer = await browser.newContext(); await seedLocalSession(viewer, 'viewer'); const response = await viewer.request.get(`${manifest.webUrl}/web-api/alerts/${manifest.fixture.httpLost}/deliveries`, { timeout: 10000 }); assert.equal(response.status(), 403); assert.deepEqual(await jobs.findById(manifest.snapshots[manifest.fixture.httpLost].jobId).lean(), before); await viewer.close(); return { denied: 403, ownerUnchanged: true }; });
    proof.status = proof.checks.every(c => c.status === 'pass') ? 'passed-limited-variants' : 'failed';
  } catch (error) { proof.status = 'fixture-or-prerequisite-failure'; proof.failure = { name: error.name, frames: String(error.stack ?? '').split('\n').filter(s => /\bat\s/.test(s)).slice(0, 5) }; process.exitCode = 1; }
  finally { await context.close(); await browser.close(); client.close(); await cold.onModuleDestroy(); await connection.close(); proof.finishedAt = new Date().toISOString(); save(); }
  console.log(JSON.stringify({ status: proof.status, checks: proof.checks.map(c => ({ id: c.id, status: c.status })), receipt }));
}
main().catch(error => { console.error(error.name); process.exitCode = 1; });
