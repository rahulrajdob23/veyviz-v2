const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
require('reflect-metadata');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', jsx: 'react-jsx', target: 'ES2022' } });
require('tsconfig-paths').register({ baseUrl: path.join(process.cwd(), 'apps/web'), paths: { '@/*': ['./*'] } });
const { seedLocalSession: seedNavigationSession } = require(path.join(process.cwd(), 'apps/web/tests/e2e/helpers/local-auth.ts'));
const { decode, encode } = require(require.resolve('next-auth/jwt', { paths: [path.join(process.cwd(), 'apps/web')] }));
const { chromium, expect } = require(path.join(process.cwd(), 'apps/web/node_modules/@playwright/test'));
const mongoose = require('mongoose');
const manifest = JSON.parse(fs.readFileSync(process.env.LPR_WATCHLIST_MANIFEST, 'utf8'));
assert.match(manifest.dbName, /^workflow_lpr_watchlist_[a-f0-9]{32}$/);
const fixture = manifest.visits.find(v => v.id === 'owned-double-activation');
assert.ok(fixture);
const receipt = path.join(__dirname, 'double-activation-elevated-browser.json');
const proof = { status: 'running', startedAt: new Date().toISOString(), buildId: fs.readFileSync(path.join(process.cwd(), 'apps/web/.next/BUILD_ID'), 'utf8').trim(), tenantId: manifest.tenantId, visitId: fixture.id, checks: [], requests: [], productResponsesFulfilled: false, limitations: ['LP02 only; controlled local human session/IAM leaves, not Keycloak or mTLS. Watchlist Redis is unavailable and the unrelated Watchlist owner was omitted.'] };
const save = () => fs.writeFileSync(receipt, JSON.stringify(proof, null, 2) + '\n');
const step = name => { proof.currentStep = name; save(); };

async function seedLocalSession(context) {
  const session = await seedNavigationSession(context, 'admin');
  const token = await decode({ token: session.sessionToken, secret: process.env.NEXTAUTH_SECRET });
  assert.ok(token);
  const value = await encode({ token: { ...token, authMode: 'credentials' }, secret: process.env.NEXTAUTH_SECRET, maxAge: 28800 });
  await context.addCookies([{ name: 'next-auth.session-token', value, domain: session.target.hostname, path: '/', httpOnly: true, sameSite: 'Lax', secure: false }]);
}

async function main() {
  assert.equal(fs.existsSync(receipt), false, 'Preserve the prior receipt before a rerun');
  assert.equal(proof.buildId, 'RAX1GXwFvUTxF7ODyxvNJ');
  let connection, browser, context, visits;
  try {
    connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: manifest.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
    visits = connection.collection('lpr_visit_sessions');
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });
    await seedLocalSession(context);
    const target = await context.newPage();
    await target.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
      if (url.origin === manifest.webUrl && request.method() === 'POST' && ['/api/auth/discovery', '/web-api/ws-ticket'].includes(url.pathname)) return route.continue();
      let body; try { body = request.postDataJSON(); } catch {}
      if (request.method() === 'POST' && url.pathname === `/web-api/lpr/visit-sessions/${fixture.id}/decision` && body?.decision === 'authorized_once') return route.continue();
      proof.blockedWrites ??= []; proof.blockedWrites.push({ method: request.method(), path: url.pathname }); save(); return route.abort();
    });

    step('Native session and actual LP02 visit read');
    const sessionResponse = await context.request.get(`${manifest.webUrl}/api/auth/session`); assert.equal(sessionResponse.status(), 200);
    const listResponse = await context.request.get(`${manifest.webUrl}/web-api/lpr/visit-sessions?limit=100`); assert.equal(listResponse.status(), 200);
    const list = await listResponse.json(), rows = Array.isArray(list) ? list : list.data;
    assert.ok(rows.some(row => row.id === fixture.id));
    await target.goto(`${manifest.webUrl}/en/lnpr`, { waitUntil: 'domcontentloaded' });
    const row = target.locator('tr').filter({ has: target.getByText(fixture.plateText, { exact: true }) });
    await expect(row).toHaveCount(1, { timeout: 15000 }); await row.click();
    await expect(target.getByRole('button', { name: 'Denied entry', exact: true })).toBeVisible({ timeout: 7000 });
    await target.getByRole('button', { name: 'Authorized once', exact: true }).click();
    const dialog = target.getByRole('dialog', { name: 'Confirm visit decision', exact: true });
    await expect(dialog).toBeVisible(); await expect(dialog).toContainText(fixture.id); await expect(dialog).toContainText(fixture.plateText);
    await expect(dialog).toContainText('does not change vehicle policy or operate a gate');
    const note = 'Owned rapid activation note'; await dialog.locator('#lpr-visit-decision-note').fill(note);

    step('Hold the real decision response and attempt duplicate/conflicting native input');
    const decisionUrl = `${manifest.webUrl}/web-api/lpr/visit-sessions/${fixture.id}/decision`;
    const cdp = await context.newCDPSession(target), pausedResponses = [];
    let resolvePaused;
    const responsePaused = new Promise(resolve => { resolvePaused = resolve; });
    const onPaused = event => { if (event.request.url === decisionUrl && event.responseStatusCode !== undefined) { pausedResponses.push(event); resolvePaused(event); } };
    cdp.on('Fetch.requestPaused', onPaused);
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: decisionUrl, requestStage: 'Response' }] });
    target.on('request', request => {
      if (request.url() === decisionUrl && request.method() === 'POST') proof.requests.push({ method: request.method(), body: request.postData(), idempotencyKey: request.headers()['idempotency-key'] });
    });
    const actualResponses = [];
    target.on('response', response => { if (response.url() === decisionUrl) actualResponses.push(response.status()); });
    let heldResponse, released = false;
    try {
      await dialog.getByRole('button', { name: 'Save decision', exact: true }).click();
      heldResponse = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Actual decision response was not paused')), 30000);
        responsePaused.then(value => { clearTimeout(timer); resolve(value); });
      });
      assert.equal(heldResponse.responseStatusCode, 201);
      const decision = async () => (await visits.findOne({ tenantId: manifest.tenantId, id: fixture.id }))?.operatorActions?.filter(action => action.action === 'visit_decision') ?? [];
      await expect.poll(async () => (await decision()).length, { timeout: 30000 }).toBe(1);
      const selectedPending = dialog.getByRole('button', { name: 'Saving...', exact: true });
      const conflicting = target.locator('button').filter({ hasText: /^Authorized by manager$/ });
      await expect(selectedPending).toBeDisabled(); await expect(conflicting).toHaveCount(1); await expect(conflicting).toBeDisabled();
      await expect(target.locator('button').filter({ hasText: /^Saving\.\.\.$/ })).toHaveCount(2);
      const pendingLabels = await target.getByRole('button').allTextContents();
      const nativeClick = async (locator, clickCount) => {
        const box = await locator.boundingBox(); assert.ok(box);
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
      };
      await nativeClick(selectedPending, 1); await nativeClick(selectedPending, 2); await nativeClick(conflicting, 1);
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.equal(proof.requests.length, 1, 'Rapid native activations sent more than one decision request');
      assert.equal(pausedResponses.length, 1, 'More than one actual decision response reached the gate');
      assert.ok(proof.requests[0].idempotencyKey);
      assert.match(proof.requests[0].body ?? '', /"decision":"authorized_once"/);
      assert.deepEqual(await target.getByRole('button').allTextContents(), pendingLabels);
      const [pendingAction] = await decision();
      assert.equal(pendingAction.decision, 'authorized_once'); assert.equal(pendingAction.approvalNote, note);
      assert.equal(pendingAction.createdBySubject, 'e2e-admin'); assert.equal(pendingAction.notificationIntent, undefined);

      await cdp.send('Fetch.continueResponse', { requestId: heldResponse.requestId }); released = true;
      await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 30000 });
      assert.deepEqual(actualResponses, [201]); assert.equal((await decision()).length, 1);
      await cdp.send('Fetch.disable'); cdp.off('Fetch.requestPaused', onPaused); await cdp.detach();

      step('Cold authenticated browser context and native Mongo decision/effect read');
      const coldContext = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });
      await seedLocalSession(coldContext);
      const cold = await coldContext.newPage(); await cold.goto(`${manifest.webUrl}/en/lnpr`, { waitUntil: 'domcontentloaded' });
      const coldRow = cold.locator('tr').filter({ has: cold.getByText(fixture.plateText, { exact: true }) });
      await expect(coldRow).toHaveCount(1, { timeout: 15000 }); await coldRow.click();
      await expect(cold.getByText(note, { exact: true })).toBeVisible({ timeout: 30000 });
      const coldDocument = await visits.findOne({ tenantId: manifest.tenantId, id: fixture.id });
      const coldActions = coldDocument.operatorActions.filter(action => action.action === 'visit_decision');
      assert.equal(coldActions.length, 1); assert.equal(coldActions[0].id, pendingAction.id);
      assert.equal(coldDocument.disposition, 'authorized_once'); assert.equal(coldActions[0].notificationIntent, undefined);
      await coldContext.close();
      proof.checks.push({ id: 'LP02', status: 'passed', result: { actualDecisionRequests: proof.requests.length, nativeActivationAttempts: 3, selectedRemainedSavingDuringGate: true, conflictingActionDisabledAndUnchanged: true, exactColdDecisionRows: coldActions.length, decision: coldActions[0].decision, disposition: coldDocument.disposition, notificationEffect: null, idempotencyKey: proof.requests[0].idempotencyKey } });
      proof.status = 'passed-lp02-only';
    } finally {
      const pending = heldResponse ?? pausedResponses[0];
      if (pending && !released) await cdp.send('Fetch.continueResponse', { requestId: pending.requestId }).catch(() => {});
      await cdp.send('Fetch.disable').catch(() => {}); cdp.off('Fetch.requestPaused', onPaused); await cdp.detach().catch(() => {});
    }
    await target.close();
  } catch (error) {
    proof.status = 'failed'; proof.failure = { step: proof.currentStep, name: error.name, message: String(error.message).slice(0, 4000), frames: String(error.stack ?? '').split('\n').filter(line => line.includes('double-activation-browser.cjs:')).slice(0, 6) };
    process.exitCode = 1;
  } finally {
    proof.finishedAt = new Date().toISOString(); save(); await browser?.close(); await connection?.close();
  }
  console.log(JSON.stringify({ status: proof.status, receipt }));
}

main().catch(error => { proof.status = 'failed'; proof.failure = { step: proof.currentStep, name: error.name, message: String(error.message).slice(0, 4000), stack: String(error.stack ?? '').slice(0, 6000) }; proof.finishedAt = new Date().toISOString(); save(); console.error(error.stack ?? error); process.exitCode = 1; });
