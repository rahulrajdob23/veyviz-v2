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
const receipt = process.env.LP03_RECEIPT_PATH;
const proof = { status: 'running', startedAt: new Date().toISOString(), checks: [], steps: [], blockedMutations: [], productResponsesFulfilled: false, matrixVariants: [], limitations: ['LP03 genuinely accepted terminal escalation twice with fresh confirmation keys/notes; native Alerts persistence/workflows, controlled unavailable notifier. Local JWE/IAM identity leaves, no Keycloak/provider delivery/physical gate proof.'] };
const save = () => fs.writeFileSync(receipt, JSON.stringify(proof, null, 2) + '\n');
const step = name => { proof.currentStep = name; save(); };
const rows = value => { const items = Array.isArray(value) ? value : value.data; assert.ok(Array.isArray(items)); return items; };
const unwrap = value => value?.data && !Array.isArray(value.data) ? value.data : value;
let currentPage;
async function check(id, variant, run) { step(`${id}: ${variant}`); try { const result = await run(); proof.checks.push({ id, variant, status: 'pass', result }); } catch (error) { proof.checks.push({ id, variant, status: 'failed', step: proof.currentStep, errorType: error.name, error: String(error.message).slice(0,4000), frames: String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line) && line.includes('browser.cjs:')).slice(0, 4), ...(typeof error.actual === 'number' ? { actual: error.actual } : {}), ...(typeof error.expected === 'number' ? { expected: error.expected } : {}) }); process.exitCode = 1; if(currentPage&&!currentPage.isClosed()) proof.failureUi={bodyText:(await currentPage.locator('body').innerText()).slice(-10000),buttons:await currentPage.getByRole('button').evaluateAll(nodes=>nodes.map(node=>({label:node.textContent,disabled:node.disabled})))}; save(); if (error.code === 'LPR_INSPECTOR_UNAVAILABLE') throw error; } save(); }
async function main() {
  assert.equal(fs.existsSync(receipt), false, 'Archive the prior browser receipt before rerun');
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: manifest.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const visits = connection.collection('lpr_visit_sessions'), policies = connection.collection('lpr_vehicle_policies'), people = connection.collection('watchlist_people'), matches = connection.collection('watchlist_matches');
  const clients = [];
  const rpcClient = port => { const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } }); clients.push(client); return (cmd, payload) => firstValueFrom(client.send({ cmd }, { tenantId: manifest.tenantId, ...payload, internalToken: process.env.INTERNAL_SERVICE_TOKEN }).pipe(timeout(5000))); };
  const lpr = rpcClient(manifest.ownerPorts.lpr);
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
    await expect(dialog).toContainText('does not change vehicle policy or operate a gate');
    const facts=await dialog.locator('dl > div').evaluateAll(nodes=>nodes.map(n=>({label:n.querySelector('dt')?.textContent,value:n.querySelector('dd')?.textContent})));
    assert.equal(facts.length,5);assert.equal(facts[0].value,fixture.plateText);assert.equal(facts[1].value,fixture.id);assert.equal(facts[2].value,labels[decision]);
    assert.ok(facts[3].value?.trim());assert.ok(facts[4].value?.includes('does not change vehicle policy or operate a gate'));
    proof.confirmations??=[];proof.confirmations.push({visitId:fixture.id,decision,facts});save();return dialog;
  }
  async function ownerActions(id) { return (await visits.findOne({ tenantId: manifest.tenantId, id }))?.operatorActions?.filter(a => a.action === 'visit_decision') ?? []; }
  try {
    step('Native Web session and protected LPR read preflight');
    assert.equal((await context.request.get(`${manifest.webUrl}/api/auth/session`)).status(), 200);
    const actual = rows(await api('GET', '/web-api/lpr/visit-sessions?limit=100')); assert.equal(actual.length, manifest.visits.length);
    for (const fixture of manifest.visits.filter(v => v.decision)) {
      await check('LP03', `${fixture.decision}: Fresh confirmation after committed cold reload`, async () => {
        const target = await page(); await openVisit(target, fixture);
        const before = await visits.findOne({tenantId:manifest.tenantId,id:fixture.id}); const first = await confirmation(target, fixture, fixture.decision);
        await first.getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.deepEqual(await visits.findOne({tenantId:manifest.tenantId,id:fixture.id}), before);
        const dialog = await confirmation(target, fixture, fixture.decision); const note = `Owned ${fixture.decision} note`;
        await dialog.locator('#lpr-visit-decision-note').fill(note);
        await dialog.getByRole('button', { name: 'Save decision', exact: true }).click();
        await expect.poll(async () => (await ownerActions(fixture.id)).length, { timeout: 30000 }).toBe(1);
        await expect.poll(async () => (await ownerActions(fixture.id))[0]?.notificationIntent?.status, { timeout: 30000 }).toBe('emitted');
        const [saved] = await ownerActions(fixture.id); assert.equal(saved.decision, fixture.decision); assert.equal(saved.approvalNote, note); assert.equal(saved.createdBySubject, 'e2e-admin'); assert.ok(Number.isFinite(saved.createdAt));
        assert.equal(saved.notificationIntent.status,'emitted','Real Alerts acceptance must finish the first effect before fresh confirmation');
        await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 30000 });
        assert.equal(await dialog.getByRole('button',{name:'Retry same decision',exact:true}).count(),0);
        const firstAlertId=saved.notificationIntent.alertId;assert.ok(firstAlertId);
        const firstAlert=await connection.collection('alerts').findOne({tenantId:manifest.tenantId,id:firstAlertId});assert.ok(firstAlert);
        assert.equal(firstAlert.payload.lpr.actionId,saved.id);assert.equal(firstAlert.payload.lpr.sessionId,fixture.id);
        assert.equal(await connection.collection('alerts_workflow_outbox').countDocuments({tenantId:manifest.tenantId,aggregateId:firstAlertId,eventType:'alerts.alert.created.v1'}),1);
        await target.reload({ waitUntil: 'domcontentloaded' }); await openVisit(target, fixture);
        await expect(target.getByText(note, { exact: fixture.decision !== 'escalated' })).toBeVisible({ timeout: 30000 });
        assert.equal((await ownerActions(fixture.id)).length,1);

        const newDialog=await confirmation(target,fixture,fixture.decision); const newNote=`Fresh confirmed ${fixture.decision} note`;
        proof.freshDialogObservations??=[];proof.freshDialogObservations.push({visitId:fixture.id,decision:fixture.decision,buttons:await newDialog.getByRole('button').allTextContents(),note:await newDialog.locator('#lpr-visit-decision-note').inputValue(),durableActions:(await ownerActions(fixture.id)).length});save();
        assert.equal(await newDialog.getByRole('button',{name:'Save decision',exact:true}).count(),1,'A fresh confirmation must offer Save decision rather than the prior receipt');
        await newDialog.locator('#lpr-visit-decision-note').fill(newNote);
        await newDialog.getByRole('button',{name:'Save decision',exact:true}).click();
        await expect(newDialog.getByRole('button',{name:'Done',exact:true})).toBeVisible({timeout:30000});
        const later=await ownerActions(fixture.id);
        proof.freshConfirmationObservations??=[];proof.freshConfirmationObservations.push({visitId:fixture.id,decision:fixture.decision,actionsBefore:1,actionsAfter:later.length,originalKey:saved.idempotencyKey,keys:later.map(a=>a.idempotencyKey),notes:later.map(a=>a.approvalNote)});save();
        assert.equal(later.length,2,'A newly confirmed identical decision needs a fresh history entry');
        assert.ok(later.some(a=>a.approvalNote===newNote),'Fresh confirmation note must not reuse the original note');
        assert.equal(new Set(later.map(a=>a.idempotencyKey)).size,2);
        assert(later.every(action=>action.notificationIntent?.status==='emitted'));
        const alertIds=later.map(action=>action.notificationIntent.alertId);assert.equal(new Set(alertIds).size,2);
        assert.deepEqual(await connection.collection('alerts').findOne({tenantId:manifest.tenantId,id:firstAlertId}),firstAlert,'Second escalation must preserve first durable Alert');
        const durableAlerts=await connection.collection('alerts').find({tenantId:manifest.tenantId,id:{$in:alertIds}}).toArray();assert.equal(durableAlerts.length,2);
        for(const action of later){const alert=durableAlerts.find(row=>row.id===action.notificationIntent.alertId);assert.equal(alert.payload.lpr.actionId,action.id);assert.equal(alert.payload.lpr.sessionId,fixture.id);assert.equal(await connection.collection('alerts_workflow_outbox').countDocuments({tenantId:manifest.tenantId,aggregateId:alert.id,eventType:'alerts.alert.created.v1'}),1);}
        assert.equal(await connection.collection('alerts').countDocuments({tenantId:manifest.tenantId}),2);
        const coldContext=await browser.newContext({viewport:{width:1440,height:960},timezoneId:'Asia/Kolkata',serviceWorkers:'block'});await seedLocalSession(coldContext,'admin');const coldPage=await coldContext.newPage();
        await coldPage.route('**/*',route=>['GET','HEAD','OPTIONS'].includes(route.request().method())||['/api/auth/discovery','/web-api/ws-ticket'].includes(new URL(route.request().url()).pathname)?route.continue():route.abort());
        await openVisit(coldPage,fixture);
        const coldNote=coldPage.locator('[data-raw-notification-status="emitted"]').locator('..').filter({hasText:newNote});
        await expect(coldNote).toHaveCount(1);await expect(coldNote).toBeVisible();
        assert.equal(await coldNote.evaluate(node=>Array.from(node.childNodes).filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join('').trim()),newNote,'Cold exact note text remains separate from its nested delivery status');
        assert.deepEqual(await ownerActions(fixture.id),later);await coldContext.close();
        proof.coldAlerts={alertIds,workflows:2,actions:2,firstAlertUnchanged:true,terminalEffects:later.map(a=>a.notificationIntent.status)};save();
        await target.close();return {visitId:fixture.id,exactDecision:fixture.decision,durableActions:2,freshKeyAndNote:true};
      });
    }
    proof.status = proof.checks.every(c => c.status === 'pass') ? 'passed-lp03-escalation-terminal' : 'failed';
  } catch (error) { proof.status = 'prerequisite-or-runtime-failure'; proof.failure = { step: proof.currentStep, errorType: error.name, frames: String(error.stack ?? '').split('\n').filter(line => line.includes('browser.cjs:')).slice(0, 4) }; process.exitCode = 1; }
  finally { proof.finishedAt = new Date().toISOString(); save(); await browser.close(); for (const client of clients) client.close(); await connection.close(); }
  console.log(JSON.stringify({ status: proof.status, checks: proof.checks.map(({ id, variant, status }) => ({ id, variant, status })) }));
}
main().catch(error => { console.error(error.name); process.exitCode = 1; });
