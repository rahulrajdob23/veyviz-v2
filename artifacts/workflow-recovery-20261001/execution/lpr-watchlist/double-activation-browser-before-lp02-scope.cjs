const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
const root = process.cwd(), directory = __dirname;
require('reflect-metadata');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', jsx: 'react-jsx', target: 'ES2022' } });
require('tsconfig-paths').register({ baseUrl: path.join(root, 'apps/web'), paths: { '@/*': ['./*'] } });
const { seedLocalSession: seedNavigationSession } = require(path.join(root, 'apps/web/tests/e2e/helpers/local-auth.ts'));
const { decode, encode } = require(require.resolve('next-auth/jwt', { paths: [path.join(root, 'apps/web')] }));
async function seedLocalSession(context, role) {
  const session = await seedNavigationSession(context, role);
  const token = await decode({ token: session.sessionToken, secret: process.env.NEXTAUTH_SECRET });
  assert.ok(token);
  // Keep the native local JWE session, but use the actual fixture Gateway IAM
  // leaf instead of the BFF's navigation-only local-e2e permission shortcut.
  const value = await encode({ token: { ...token, authMode: 'credentials' }, secret: process.env.NEXTAUTH_SECRET, maxAge: 28800 });
  await context.addCookies([{ name: 'next-auth.session-token', value, domain: session.target.hostname, path: '/', httpOnly: true, sameSite: 'Lax', secure: false }]);
}
const { chromium, expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
const mongoose = require('mongoose'), { Transport, ClientProxyFactory } = require('@nestjs/microservices'), { firstValueFrom, timeout } = require('rxjs');
const manifest = JSON.parse(fs.readFileSync(process.env.LPR_WATCHLIST_MANIFEST, 'utf8'));
assert.match(manifest.dbName, /^workflow_lpr_watchlist_[a-f0-9]{32}$/);
const receipt = path.join(directory, 'double-activation-browser.json');
const proof = { status: 'running', startedAt: new Date().toISOString(), checks: [], steps: [], blockedMutations: [], productResponsesFulfilled: false, matrixVariants: [], limitations: ['This is a finite subset of each matrix family, not LP01-LP07/W01-W03 full-family acceptance.'] };
const save = () => fs.writeFileSync(receipt, JSON.stringify(proof, null, 2) + '\n');
const step = name => { proof.currentStep = name; save(); };
const rows = value => { const items = Array.isArray(value) ? value : value.data; assert.ok(Array.isArray(items)); return items; };
const unwrap = value => value?.data && !Array.isArray(value.data) ? value.data : value;
let currentPage;
async function check(id, variant, run) { step(`${id}: ${variant}`); try { const result = await run(); proof.checks.push({ id, variant, status: 'pass', result }); } catch (error) { proof.checks.push({ id, variant, status: 'failed', step: proof.currentStep, errorType: error.name, error: String(error.message).slice(0,4000), frames: String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line) && line.includes('browser.cjs:')).slice(0, 4), ...(typeof error.actual === 'number' ? { actual: error.actual } : {}), ...(typeof error.expected === 'number' ? { expected: error.expected } : {}) }); process.exitCode = 1; if(currentPage&&!currentPage.isClosed()) proof.failureUi={bodyText:(await currentPage.locator('body').innerText()).slice(-10000),buttons:await currentPage.getByRole('button').evaluateAll(nodes=>nodes.map(node=>({label:node.textContent,disabled:node.disabled})))}; save(); if (error.code === 'LPR_INSPECTOR_UNAVAILABLE') throw error; } save(); }
async function main() {
  assert.equal(fs.existsSync(receipt), false, 'Archive the prior double-activation receipt before rerun');
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: manifest.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const visits = connection.collection('lpr_visit_sessions'), policies = connection.collection('lpr_vehicle_policies'), people = connection.collection('watchlist_people'), matches = connection.collection('watchlist_matches');
  const clients = [];
  const rpcClient = port => { const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } }); clients.push(client); return (cmd, payload) => firstValueFrom(client.send({ cmd }, { tenantId: manifest.tenantId, ...payload, internalToken: process.env.INTERNAL_SERVICE_TOKEN }).pipe(timeout(5000))); };
  const lpr = rpcClient(manifest.ownerPorts.lpr), wl = rpcClient(manifest.ownerPorts.watchlist);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });
  await seedLocalSession(context, 'admin');
  const ownedVisitIds = new Set(manifest.visits.map(v => v.id));
  const ownedPersonIds = new Set();
  async function api(method, url, body, headers) { const response = await context.request.fetch(`${manifest.webUrl}${url}`, { method, data: body, headers, timeout: 30000 }); proof.steps.push({ method, path: url.split('?')[0], status: response.status() }); save(); assert.ok(response.ok(), `HTTP ${response.status()}`); return response.json(); }
  async function page() {
    const target = await context.newPage(); currentPage=target;
    await target.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
      if (url.origin === manifest.webUrl && request.method() === 'POST' && ['/api/auth/discovery', '/web-api/ws-ticket'].includes(url.pathname)) return route.continue();
      let body; try { body = request.postDataJSON(); } catch { /* Non-JSON business writes are refused. */ }
      const decisionId = /^\/web-api\/lpr\/visit-sessions\/([^/]+)\/decision$/.exec(url.pathname)?.[1];
      if (request.method() === 'POST' && decisionId && ownedVisitIds.has(decisionId) && ['denied_entry', 'authorized_once', 'authorized_by_manager', 'false_read', 'escalated', 'resolved'].includes(body?.decision)) return route.continue();
      if (url.pathname === '/web-api/watchlist' && request.method() === 'POST' && body?.name === `Owned synthetic person ${manifest.runId.slice(0, 6)}` && body?.faces?.length === 1 && !body.subscribers?.length) return route.continue();
      if (/^\/web-api\/watchlist\/[^/]+$/.test(url.pathname) && request.method() === 'PATCH' && ownedPersonIds.has(url.pathname.split('/').at(-1))) return route.continue();
      proof.blockedMutations.push({ path: url.pathname, method: request.method() }); save(); return route.abort();
    });
    return target;
  }
  const labels = { denied_entry: 'Denied entry', authorized_once: 'Authorized once', authorized_by_manager: 'Authorized by manager', false_read: 'False read', escalated: 'Escalated', resolved: 'Resolved' };
  async function openVisit(target, fixture) {
    step(`Open owned visit ${fixture.id}`);
    await target.goto(`${manifest.webUrl}/en/lnpr`, { waitUntil: 'domcontentloaded' });
    const row = target.locator('tr').filter({ has: target.getByText(fixture.plateText, { exact: true }) });
    try {
      await expect(row).toHaveCount(1, { timeout: 15000 });
      await row.click({ timeout: 7000 });
      await expect(target.getByRole('button', { name: 'Denied entry', exact: true })).toBeVisible({ timeout: 7000 });
    } catch (error) {
      proof.inspectorDiagnostics = { visitId: fixture.id, error: String(error.message).slice(0, 4000),
        buttons: await target.getByRole('button').allTextContents(),
        bodyText: (await target.locator('body').innerText()).slice(-9000) };
      save(); error.code = 'LPR_INSPECTOR_UNAVAILABLE'; throw error;
    }
  }
  async function confirmation(target, fixture, decision) {
    await target.getByRole('button', { name: labels[decision], exact: true }).click();
    const dialog = target.getByRole('dialog', { name: 'Confirm visit decision', exact: true });
    await expect(dialog).toBeVisible(); await expect(dialog).toContainText(fixture.id); await expect(dialog).toContainText(fixture.plateText);
    await expect(dialog).toContainText('does not change vehicle policy or operate a gate'); return dialog;
  }
  async function ownerActions(id) { return (await visits.findOne({ tenantId: manifest.tenantId, id }))?.operatorActions?.filter(a => a.action === 'visit_decision') ?? []; }
  try {
    step('Native Web session and protected LPR read preflight');
    assert.equal((await context.request.get(`${manifest.webUrl}/api/auth/session`)).status(), 200);
    const actual = rows(await api('GET', '/web-api/lpr/visit-sessions?limit=100')); assert.equal(actual.length, manifest.visits.length);
    for (const fixture of manifest.visits.filter(v => v.decision)) {
      await check('LP01/LP02', `${fixture.decision}: Cancel no write, then real commit and reload`, async () => {
        const target = await page(); await openVisit(target, fixture);
        const before = await ownerActions(fixture.id); const first = await confirmation(target, fixture, fixture.decision);
        await first.getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.deepEqual(await ownerActions(fixture.id), before);
        const dialog = await confirmation(target, fixture, fixture.decision); const note = `Owned ${fixture.decision} note`;
        await dialog.locator('#lpr-visit-decision-note').fill(note);
        await dialog.getByRole('button', { name: 'Save decision', exact: true }).click();
        await expect.poll(async () => (await ownerActions(fixture.id)).length, { timeout: 30000 }).toBe(1);
        const [saved] = await ownerActions(fixture.id); assert.equal(saved.decision, fixture.decision); assert.equal(saved.approvalNote, note); assert.equal(saved.createdBySubject, 'e2e-admin'); assert.ok(Number.isFinite(saved.createdAt));
        if (fixture.decision === 'escalated') {
          await expect(dialog.getByRole('button', { name: 'Retry same decision', exact: true })).toBeVisible({ timeout: 30000 });
          assert.equal(saved.notificationIntent.status, 'pending');
          await expect(target.locator('body')).toContainText('Decision saved. Escalation delivery is pending');
        } else {
          await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 30000 });
        }
        await target.reload({ waitUntil: 'domcontentloaded' }); await openVisit(target, fixture);
        await expect(target.getByText(note, { exact: fixture.decision !== 'escalated' })).toBeVisible({ timeout: 30000 });
        assert.equal((await ownerActions(fixture.id)).length, 1); await target.close(); return { visitId: fixture.id, actionId: saved.id, exactDecision: saved.decision, durableActions: 1, actor: saved.createdBySubject };
      });
    }
    await check('LP02/LP03', 'commit before lost response, pending labels, same-key retry', async () => {
      const fixture = manifest.visits.find(v => v.id === 'owned-lost'), target = await page(); await openVisit(target, fixture);
      let first = true, blockDetails = false, release; const held = new Promise(resolve => { release = resolve; }); const keys = [];
      await target.route(`**/web-api/lpr/visit-sessions/${fixture.id}/decision`, async route => {
        keys.push(route.request().headers()['idempotency-key']);
        if (!first) return route.continue(); first = false;
        const actualResponse = await route.fetch(); assert.equal(actualResponse.status(), 201); blockDetails = true;
        await held; await route.abort('failed');
      });
      await target.route(`**/web-api/lpr/visit-sessions/${fixture.id}`, route => blockDetails ? route.abort('failed') : route.continue());
      const dialog = await confirmation(target, fixture, 'denied_entry'); await dialog.locator('#lpr-visit-decision-note').fill('Owned uncertain note');
      await dialog.getByRole('button', { name: 'Save decision', exact: true }).click();
      await expect.poll(async () => (await ownerActions(fixture.id)).length, { timeout: 30000 }).toBe(1);
      await expect(target.getByRole('button', { name: 'Saving...', exact: true })).toHaveCount(1);
      await expect(target.locator('button').filter({ hasText: /^Authorized once$/ })).toBeDisabled();
      await expect(target.locator('button').filter({ hasText: /^Saving\.\.\.$/ })).toHaveCount(2);
      release(); await expect(dialog.getByRole('button', { name: 'Retry same decision', exact: true })).toBeVisible({ timeout: 30000 });
      blockDetails = false; await dialog.getByRole('button', { name: 'Retry same decision', exact: true }).click();
      await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 30000 });
      assert.equal(keys.length, 2); assert.ok(keys[0]); assert.equal(keys[0], keys[1]); assert.equal((await ownerActions(fixture.id)).length, 1);
      await target.close(); return { id: fixture.id, attempts: keys.length, sameKey: true, durableActions: 1, lostResponseAfterRealCommit: true };
    });
    await check('LP02', 'native rapid duplicate and conflicting activation while real response is held', async () => {
      const fixture = manifest.visits.find(v => v.id === 'owned-double-activation');
      assert.ok(fixture, 'Fresh native visit fixture is missing');
      const target = await page(); await openVisit(target, fixture);
      const note = 'Owned rapid activation note', decisionUrl = `${manifest.webUrl}/web-api/lpr/visit-sessions/${fixture.id}/decision`;
      const cdp = await context.newCDPSession(target), decisionRequests = [], pausedResponses = [];
      let resumePaused;
      const responsePaused = new Promise(resolve => { resumePaused = resolve; });
      const onRequestPaused = event => {
        if (event.responseStatusCode === undefined || event.request.url !== decisionUrl) return;
        pausedResponses.push(event); resumePaused(event);
      };
      cdp.on('Fetch.requestPaused', onRequestPaused);
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: decisionUrl, requestStage: 'Response' }] });
      target.on('request', request => {
        if (request.url() !== decisionUrl || request.method() !== 'POST') return;
        decisionRequests.push({ method: request.method(), postData: request.postData(), idempotencyKey: request.headers()['idempotency-key'] });
      });
      const dialog = await confirmation(target, fixture, 'authorized_once');
      await dialog.locator('#lpr-visit-decision-note').fill(note);
      const saveButton = dialog.getByRole('button', { name: 'Save decision', exact: true });
      let released = false, heldResponse;
      try {
        await saveButton.click();
        heldResponse = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Real decision response was not held')), 30000);
          responsePaused.then(value => { clearTimeout(timer); resolve(value); });
        });
        assert.equal(heldResponse.responseStatusCode, 201);
        await expect.poll(async () => (await ownerActions(fixture.id)).length, { timeout: 30000 }).toBe(1);
        const pendingSelected = dialog.getByRole('button', { name: 'Saving...', exact: true });
        const conflicting = target.locator('button').filter({ hasText: /^Authorized by manager$/ });
        await expect(conflicting).toHaveCount(1);
        await expect(pendingSelected).toBeDisabled();
        await expect(conflicting).toBeDisabled();
        await expect(target.locator('button').filter({ hasText: /^Saving\.\.\.$/ })).toHaveCount(2);
        const pendingLabels = await target.getByRole('button').allTextContents();
        const nativeClick = async (locator, clickCount) => {
          const box = await locator.boundingBox(); assert.ok(box, 'Disabled native target has no visible bounds');
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
        };
        await nativeClick(pendingSelected, 1);
        await nativeClick(pendingSelected, 2);
        await nativeClick(conflicting, 1);
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.equal(decisionRequests.length, 1, 'Rapid native activations sent more than one decision request');
        assert.equal(pausedResponses.length, 1, 'More than one actual decision response reached the held gate');
        assert.equal(decisionRequests[0].method, 'POST');
        assert.ok(decisionRequests[0].idempotencyKey);
        assert.match(decisionRequests[0].postData ?? '', /"decision":"authorized_once"/);
        await expect(pendingSelected).toBeDisabled();
        await expect(conflicting).toBeDisabled();
        assert.deepEqual(await target.getByRole('button').allTextContents(), pendingLabels);
        const [pendingAction] = await ownerActions(fixture.id);
        assert.equal(pendingAction.decision, 'authorized_once');
        assert.equal(pendingAction.approvalNote, note);
        assert.equal(pendingAction.createdBySubject, 'e2e-admin');
        assert.equal(pendingAction.notificationIntent, undefined);
        await cdp.send('Fetch.continueResponse', { requestId: heldResponse.requestId }); released = true;
        await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 30000 });
        assert.equal(decisionRequests.length, 1);
        assert.equal((await ownerActions(fixture.id)).length, 1);
        await cdp.send('Fetch.disable'); cdp.off('Fetch.requestPaused', onRequestPaused); await cdp.detach();

        const coldContext = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });
        await seedLocalSession(coldContext, 'admin');
        const cold = await coldContext.newPage(); await openVisit(cold, fixture);
        await expect(cold.getByText(note, { exact: true })).toBeVisible({ timeout: 30000 });
        const coldDocument = await visits.findOne({ tenantId: manifest.tenantId, id: fixture.id });
        const coldActions = coldDocument.operatorActions.filter(action => action.action === 'visit_decision');
        assert.equal(coldActions.length, 1);
        assert.equal(coldActions[0].id, pendingAction.id);
        assert.equal(coldDocument.disposition, 'authorized_once');
        assert.equal(coldActions[0].notificationIntent, undefined);
        await coldContext.close(); await target.close();
        return { visitId: fixture.id, selected: 'authorized_once', attemptedNativeActivations: 3, actualDecisionRequests: decisionRequests.length, pausedActualResponses: pausedResponses.length, exactColdDecisionRows: 1, actionId: coldActions[0].id, coldDisposition: coldDocument.disposition, notificationEffect: null, retainedIdempotencyKey: decisionRequests[0].idempotencyKey };
      } finally {
        const pendingResponse = heldResponse ?? pausedResponses[0];
        if (pendingResponse && !released) await cdp.send('Fetch.continueResponse', { requestId: pendingResponse.requestId }).catch(() => {});
        await cdp.send('Fetch.disable').catch(() => {}); cdp.off('Fetch.requestPaused', onRequestPaused); await cdp.detach().catch(() => {});
      }
    });
    await check('LP04', 'real save succeeds; detail read fails; savedUnavailable then details recover', async () => {
      const fixture = manifest.visits.find(v => v.id === 'owned-readback'), target = await page(); await openVisit(target, fixture); let committed = false;
      target.on('response', response => { if (new URL(response.url()).pathname.endsWith(`/${fixture.id}/decision`) && response.ok()) committed = true; });
      await target.route(`**/web-api/lpr/visit-sessions/${fixture.id}`, route => committed ? route.abort('failed') : route.continue());
      const dialog = await confirmation(target, fixture, 'resolved'); await dialog.locator('#lpr-visit-decision-note').fill('Saved detail unavailable note');
      await dialog.getByRole('button', { name: 'Save decision', exact: true }).click();
      await expect(dialog).toContainText('accepted this decision, but the latest visit details are unavailable', { timeout: 30000 });
      assert.equal((await ownerActions(fixture.id)).length, 1); committed = false;
      await target.reload({ waitUntil: 'domcontentloaded' }); await openVisit(target, fixture);
      await expect(target.getByText('Saved detail unavailable note', { exact: true })).toBeVisible();
      assert.equal((await ownerActions(fixture.id)).length, 1); await target.close(); return { durableActions: 1, savedNeverRelabelledFailed: true };
    });
    await check('LP03', 'request lost before commit; readback then same-key retry commits once', async () => {
      const fixture = manifest.visits.find(v => v.id === 'owned-precommit'), target = await page(); await openVisit(target, fixture);
      const keys = []; let first = true;
      await target.route(`**/web-api/lpr/visit-sessions/${fixture.id}/decision`, route => {
        keys.push(route.request().headers()['idempotency-key']);
        if (first) { first = false; return route.abort('failed'); }
        return route.continue();
      });
      const dialog = await confirmation(target, fixture, 'false_read'); await dialog.locator('#lpr-visit-decision-note').fill('Owned precommit retry note');
      await dialog.getByRole('button', { name: 'Save decision', exact: true }).click();
      await expect(dialog.getByRole('button', { name: 'Retry same decision', exact: true })).toBeVisible({ timeout: 30000 });
      assert.equal((await ownerActions(fixture.id)).length, 0);
      await dialog.getByRole('button', { name: 'Retry same decision', exact: true }).click();
      await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 30000 });
      assert.equal(keys.length, 2); assert.ok(keys[0]); assert.equal(keys[0], keys[1]); assert.equal((await ownerActions(fixture.id)).length, 1);
      await target.close(); return { beforeRetryActions: 0, finalActions: 1, sameKey: true, faultBeforeOwnerSend: true };
    });
    await check('LP05', 'unavailable escalation dependency leaves durable decision and pending secondary state', async () => {
      const fixture = manifest.visits.find(v => v.decision === 'escalated'), saved = await ownerActions(fixture.id);
      assert.equal(saved.length, 1); assert.equal(saved[0].notificationIntent.status, 'pending');
      const key = saved[0].idempotencyKey;
      const replay = await api('POST', `/web-api/lpr/visit-sessions/${fixture.id}/decision`, { decision: 'escalated', approvalNote: saved[0].approvalNote }, { 'Idempotency-Key': key });
      assert.equal(replay.status, 'recorded'); assert.equal(replay.replayed, true); assert.equal((await ownerActions(fixture.id)).length, 1);
      return { decisionDurable: true, secondaryStatus: 'pending', providerAcceptance: false, workerRestartUnrun: true, ledgerEffectUnrun: true };
    });
    await check('LP06', 'concurrent authenticated principals plus unauthorized scope unchanged', async () => {
      const fixture = manifest.visits.find(v => v.id === 'owned-concurrent'), key = `owned-concurrency-${randomUUID()}`;
      const send = token => context.request.post(`${manifest.gatewayUrl}/api/lpr/visit-sessions/${fixture.id}/decision`, { data: { decision: 'authorized_once', approvalNote: 'Owned concurrent note' }, headers: { Authorization: token, 'Idempotency-Key': key } });
      const results = await Promise.all([send('Bearer local-e2e-access-token-admin'), send('Bearer local-e2e-access-token-admin'), send('Bearer local-second-admin-token')]);
      for (const response of results) assert.ok(response.ok()); const saved = await ownerActions(fixture.id); assert.equal(saved.length, 2); assert.deepEqual(saved.map(a => a.createdBySubject).sort(), ['e2e-admin', 'local-second-admin']);
      const refused = manifest.visits.find(v => v.id === 'owned-scope'), before = await visits.findOne({ id: refused.id, tenantId: manifest.tenantId });
      const response = await context.request.post(`${manifest.gatewayUrl}/api/lpr/visit-sessions/${refused.id}/decision`, { data: { decision: 'denied_entry' }, headers: { Authorization: 'Bearer local-e2e-access-token-viewer', 'Idempotency-Key': `refused-${randomUUID()}` } });
      assert.equal(response.status(), 403); assert.deepEqual(await visits.findOne({ id: refused.id, tenantId: manifest.tenantId }), before);
      const scopeResponse = await context.request.post(`${manifest.gatewayUrl}/api/lpr/visit-sessions/${refused.id}/decision`, { data: { decision: 'denied_entry' }, headers: { Authorization: 'Bearer local-scope-admin-token', 'Idempotency-Key': `scope-refused-${randomUUID()}` } });
      assert.equal(scopeResponse.status(), 404); assert.deepEqual(await visits.findOne({ id: refused.id, tenantId: manifest.tenantId }), before);
      return { concurrentPrincipals: 2, durableActions: 2, duplicatePrincipalRetryDeduped: true, permissionRefusalStatus: 403, ownerCameraScopeRefusalStatus: 404, crashAfterEffectClaimUnrun: true };
    });
    await check('LP07', 'actual policy create/update/delete and future matching recognition', async () => {
      const oldVisit = manifest.visits[0], before = await visits.findOne({ id: oldVisit.id, tenantId: manifest.tenantId });
      const created = unwrap(await api('POST', '/web-api/lpr/vehicle-policies', { plateText: oldVisit.plateText, mode: 'restrict', enabled: true }));
      assert.ok(created.id); const policyIdentity = { tenantId: manifest.tenantId, normalizedPlateText: oldVisit.plateText }; const savedPolicy = await policies.findOne(policyIdentity); assert.ok(savedPolicy);
      await api('PUT', `/web-api/lpr/vehicle-policies/${created.id}`, { mode: 'auto_allow', enabled: true });
      const sourceEventId = `owned-future-${randomUUID()}`;
      const ack = await lpr('lpr.recognitions.ingest', { body: { sourceEventId, cameraId: manifest.cameraId, agentId: manifest.floorId, siteId: manifest.siteId, plateText: oldVisit.plateText, timestamp: Date.now() } });
      const future = await visits.findOne({ tenantId: manifest.tenantId, id: sourceEventId }); assert.ok(future); assert.equal(future.policyStatus, 'auto_allow');
      assert.deepEqual(await visits.findOne({ id: oldVisit.id, tenantId: manifest.tenantId }), before);
      await api('DELETE', `/web-api/lpr/vehicle-policies/${created.id}`); assert.equal(await policies.countDocuments(policyIdentity), 0);
      return { policyId: created.id, futureVisitId: sourceEventId, appliedPolicy: future.policyStatus, historicalVisitUnchanged: true, machineHttpIdentityUnrun: true, ownerRecognitionAccepted: ack.accepted };
    });
    let person;
    await check('W01', 'real browser profile with owned synthetic PNG, save and cold reopen', async () => {
      const target = await page(); await target.goto(`${manifest.webUrl}/en/watchlist`, { waitUntil: 'domcontentloaded' });
      await target.getByRole('button', { name: 'Add a person', exact: true }).click();
      const dialog = target.getByRole('dialog', { name: 'Add someone to the watchlist', exact: true });
      await dialog.locator('#watchlist-person-name').fill(`Owned synthetic person ${manifest.runId.slice(0, 6)}`);
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
      await dialog.locator('#watchlist-person-files').setInputFiles({ name: 'owned-synthetic.png', mimeType: 'image/png', buffer: png });
      const responsePromise = target.waitForResponse(r => new URL(r.url()).pathname === '/web-api/watchlist' && r.request().method() === 'POST');
      await dialog.getByRole('button', { name: 'Add person', exact: true }).click(); const response = await responsePromise; assert.ok(response.ok()); person = unwrap(await response.json()); ownedPersonIds.add(person.id);
      const row = await people.findOne({ tenantId: manifest.tenantId, personId: person.id }); assert.ok(row); assert.equal(row.person.enabled, true); assert.equal(row.faces.length, 1); assert.ok(row.faces[0].dataUrl.startsWith('data:image/'));
      assert.ok(Buffer.from(row.faces[0].dataUrl.split(',')[1], 'base64').equals(png), 'Owned image bytes changed');
      proof.ownedImage = { personId: person.id, inputSha256: createHash('sha256').update(png).digest('hex'), persistedDataUrl: true, storageEnabled: false };
      await target.close(); const cold = await page(); await cold.goto(`${manifest.webUrl}/en/watchlist?personId=${person.id}`, { waitUntil: 'domcontentloaded' });
      await expect(cold.getByTestId(`watchlist-person-row-${person.id}`)).toContainText(person.name, { timeout: 30000 });
      const snapshot = unwrap(await wl('watchlist.snapshot', {}));
      const snapshotPerson = snapshot.people.find(item => item.id === person.id); assert.ok(snapshotPerson); assert.equal(snapshotPerson.updatedAt, person.updatedAt); assert.equal(snapshotPerson.photoCount, 1);
      const changes = unwrap(await wl('watchlist.changes', { limit: 100 })); assert.ok(changes.changes.some(change => change.personId === person.id && change.type === 'watchlist.person.upsert'));
      proof.watchlistSnapshot = { ownedPersonId: person.id, updatedAt: snapshotPerson.updatedAt, photoCount: snapshotPerson.photoCount, cursorPresent: typeof snapshot.nextCursor === 'string', retainedCreateChange: true, workerApplied: false, proofDoor: 'actual internal owner TCP', machineHttpDoorUnrun: true, serviceClientMtlsUnrun: true };
      await cold.close(); return { personId: person.id, persistedPhotoCount: row.faces.length, coldReopen: true, workerAppliedVersionUnrun: true, tenantWideProfileScope: true };
    });
    await check('W02', 'actual post-Alert projection matched/below-threshold/indeterminate and no-match absence', async () => {
      assert.ok(person, 'Profile creation prerequisite failed'); const revision = Date.parse(person.updatedAt ?? person.createdAt); assert.ok(Number.isFinite(revision));
      const controls = [ ['matched', 0.9, 0.5], ['below_threshold', 0.2, 0.5], ['indeterminate', null, null] ];
      for (const [decision, matchScore, thresholdApplied] of controls) {
        const alertId = `owned-${decision}-${randomUUID()}`;
        const ack = await wl('watchlist.ingest_alert_match', { body: { alertId, watchlistPersonId: person.id, cameraResourceId: manifest.cameraId, occurredAt: new Date().toISOString(), matchScore, thresholdApplied, thresholdSource: thresholdApplied === null ? 'unknown' : 'person', decision, profileRevision: revision, matcherVersion: 'synthetic-controlled-v1', evidenceState: 'none' } });
        const row = await matches.findOne({ tenantId: manifest.tenantId, matchId: alertId }); assert.ok(row); assert.equal(row.match.decision, decision); assert.equal(row.match.profileRevision, revision);
        proof.matrixVariants.push({ id: 'W02', decision, alertId, projectionStatus: ack.projectionStatus, incidentCreationProved: false });
      }
      assert.equal(await matches.countDocuments({ tenantId: manifest.tenantId }), 3);
      const source = await api('GET', '/web-api/watchlist'); assert.equal(source.matches.length, 1);
      return { retainedDecisions: 3, qualifyingDisplayMatches: 1, noMatchUsesNoProjection: true, recognitionAndIncidentDoorUnrun: true };
    });
    await check('W03', 'duplicate projection and delayed old revision retain explicit provenance after edit', async () => {
      assert.ok(person); const oldRevision = Date.parse(person.updatedAt ?? person.createdAt);
      const edited = unwrap(await api('PATCH', `/web-api/watchlist/${person.id}`, { similarityThreshold: 0.95, notes: 'Owned edited threshold' })); assert.ok(Date.parse(edited.updatedAt) >= oldRevision);
      const body = { alertId: `owned-delayed-${randomUUID()}`, watchlistPersonId: person.id, cameraResourceId: manifest.cameraId, occurredAt: person.createdAt, matchScore: 0.9, thresholdApplied: 0.5, thresholdSource: 'person', decision: 'matched', profileRevision: oldRevision, matcherVersion: 'synthetic-controlled-v1', evidenceState: 'none' };
      const first = await wl('watchlist.ingest_alert_match', { body }); const second = await wl('watchlist.ingest_alert_match', { body }); assert.equal(first.accepted, true); assert.equal(second.projectionStatus, 'already_projected');
      assert.equal(await matches.countDocuments({ tenantId: manifest.tenantId, matchId: body.alertId }), 1);
      const row = await matches.findOne({ tenantId: manifest.tenantId, matchId: body.alertId }); assert.equal(row.match.profileRevision, oldRevision); assert.equal(row.match.thresholdApplied, 0.5);
      const current = await people.findOne({ tenantId: manifest.tenantId, personId: person.id }); assert.equal(current.person.similarityThreshold, 0.95);
      const cold = await page(); await cold.goto(`${manifest.webUrl}/en/watchlist?personId=${person.id}`, { waitUntil: 'domcontentloaded' }); await expect(cold.getByTestId(`watchlist-match-row-${body.alertId}`)).toBeVisible({ timeout: 30000 }); await cold.close();
      return { alertId: body.alertId, retainedOldRevision: oldRevision, retainedEventThreshold: 0.5, currentThreshold: 0.95, duplicateRows: 1, incidentDeliveryDedupUnrun: true, historicalIdentitySnapshotUnrun: true };
    });
    proof.status = proof.checks.every(c => c.status === 'pass') ? 'passed-limited-variants' : 'failed';
  } catch (error) { proof.status = 'prerequisite-or-runtime-failure'; proof.failure = { step: proof.currentStep, errorType: error.name, frames: String(error.stack ?? '').split('\n').filter(line => line.includes('browser.cjs:')).slice(0, 4) }; process.exitCode = 1; }
  finally { proof.finishedAt = new Date().toISOString(); save(); await browser.close(); for (const client of clients) client.close(); await connection.close(); }
  console.log(JSON.stringify({ status: proof.status, checks: proof.checks.map(({ id, variant, status }) => ({ id, variant, status })) }));
}
main().catch(error => { console.error(error.name); process.exitCode = 1; });
