// Actual compiled Web -> Gateway -> existing authenticated owner RPC -> PostgreSQL.
// Local E2E identity/IAM leaf seams are explicit; product replies are never synthesized.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { NestFactory, Reflector } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const { encode } = require('next-auth/jwt');
const root = process.cwd();
const load = file => require(path.join(root, 'services/api-gateway/dist', file));
const { ForensicsController } = load('api/forensics/forensics.controller');
const { ForensicsService } = load('api/forensics/forensics.service');
const { WatchlistController } = load('api/watchlist/watchlist.controller');
const { WatchlistService } = load('api/watchlist/watchlist.service');
const { RolesGuard } = load('auth/roles.guard');
const { PermissionsGuard } = load('auth/permissions.guard');
const { PermissionsResolverService } = load('auth/permissions-resolver.service');
const { ProblemDetailsFilter } = load('common/problem.filter');
const { AppI18nService } = load('i18n/app-i18n.service');
const { RequestLanguageResolver } = load('i18n/request-language.resolver');
const { chromium, expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
async function bounded(label, operation, duration = 15000) {
  let timer;
  try { return await Promise.race([Promise.resolve().then(operation), new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} deadline exceeded`)), duration);
  })]); } finally { clearTimeout(timer); }
}
async function assertFree(port) {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  await new Promise(resolve => server.close(resolve));
}
module.exports = async function runConnectedBrowser({ start, store, db, bases, checks, mongoDbName, pgDbName }) {
  const webUrl = 'http://127.0.0.1:3100', gatewayUrl = 'http://127.0.0.1:3001';
  const proof = { status: 'failed', capturedAt: new Date().toISOString(), mongoDbName, pgDbName,
    buildId: fs.readFileSync(path.join(root, 'apps/web/.next/BUILD_ID'), 'utf8').trim(), variants: [],
    limitations: ['Native local E2E session and Gateway identity/IAM leaf seams; owner IAM/Topology permission checks are real',
      'Recording storage signer, controlled synthetic worker and certificate-to-JWT edge adapters remain explicit upstream seams',
      'Loopback Gateway/RPC is plaintext; no Keycloak, staging, native app or inference accuracy proof',
      'Watchlist is real; unavailable unrelated route owners are not substituted with successful replies',
      'Retained isolated records; no deployment or external message'] };
  let gateway, proxy, web, webFd, browser;
  const snapshot = async id => {
    const job = await store.getSearch('tenant-a', id);
    // Equal timestamps have no SQL tie-breaker; compare persisted task identities, not row order.
    job.tasks.sort((left, right) => left.taskId.localeCompare(right.taskId));
    return { job,
    rows: (await db.query(`SELECT
      (SELECT count(*) FROM forensics_searches WHERE tenant_id='tenant-a')::int searches,
      (SELECT count(*) FROM forensics_dispatch_attempts WHERE search_id=$1)::int dispatches,
      (SELECT count(*) FROM forensics_retry_receipts WHERE predecessor_search_id=$1)::int retries,
      (SELECT count(*) FROM forensics_audit_events WHERE search_id=$1 AND event_type <> 'forensics.search.read')::int mutationAudits`, [id])).rows[0] };
  };
  const mark = step => { proof.lastStep = step; console.log(`[forensics-connected-ui] ${step}`); };
  try {
    await assertFree(3001); await assertFree(3100);
    process.env.FORENSICS_SERVICE_HOST = '127.0.0.1'; process.env.FORENSICS_SERVICE_PORT = String(bases + 6);
    process.env.FORENSICS_SERVICE_TLS_ENABLED = 'false';
    const grants = { resolvePermissions: async (_tenant, _type, principal) => [
      'forensics.searches.read', 'watchlist.people.read', ...(principal !== 'user-viewer' ? ['forensics.searches.execute'] : [])],
      hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
    class GatewayModule {}
    Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader,
      loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false },
      resolvers: [RequestLanguageResolver] })], controllers: [ForensicsController, WatchlistController],
      providers: [ForensicsService, WatchlistService, AppI18nService,
        { provide: PermissionsResolverService, useValue: grants }] })(GatewayModule);
    gateway = await bounded('Gateway creation', () => NestFactory.create(GatewayModule, { logger: false, abortOnError: false }));
    proxy = gateway.get(ForensicsService);
    gateway.use((req, res, next) => {
      const role = /^Bearer local-e2e-access-token-(admin|viewer|scope-denied)$/.exec(req.headers.authorization ?? '')?.[1];
      const sub = role === 'viewer' ? 'user-viewer' : role === 'scope-denied' ? 'other-user' : 'user-a';
      if (role) req.user = { sub, tenantId: 'tenant-a',
        principalType: 'user', principalIds: [sub], roles: [role === 'viewer' ? 'viewer' : 'admin'], permissions: [], raw: {} };
      next();
    });
    const permissionGuard = new PermissionsGuard(new Reflector(), grants);
    gateway.useGlobalGuards(new RolesGuard(new Reflector()), permissionGuard);
    gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
    await bounded('Gateway listen', () => gateway.listen(3001, '127.0.0.1'));
    const env = { ...process.env, NODE_ENV: 'production', APP_HOST: '127.0.0.1', API_BASE_CORE: gatewayUrl,
      API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', API_BASE_REPORTS: 'http://api-gateway-core:3001',
      E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: 'tenant-a', KEYCLOAK_ALLOWED_TENANTS: 'tenant-a',
      NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: webUrl };
    webFd = fs.openSync(path.join(__dirname, 'forensics-connected-ui-web.log'), 'w');
    web = spawn(process.execPath, [require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }),
      'start', '-p', '3100', '-H', '127.0.0.1'], { cwd: path.join(root, 'apps/web'), env, stdio: ['ignore', webFd, webFd], windowsHide: true });
    let spawnError; web.on('error', error => { spawnError = error; });
    await bounded('Web readiness', async () => {
      for (;;) {
        if (spawnError) throw spawnError;
        assert.equal(web.exitCode, null, 'owned Web exited before ready');
        try { if ((await fetch(`${webUrl}/en/forensics`, { signal: AbortSignal.timeout(1000) })).status < 500) return; } catch {}
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }, 45000);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
    const secret = env.NEXTAUTH_SECRET;
    const token = await encode({ secret, maxAge: 28800, token: { sub: 'e2e-admin', name: 'E2E Admin', email: 'admin@local.test',
      preferredUsername: 'admin', tenant: 'tenant-a', roles: ['admin'], accessToken: 'local-e2e-access-token-admin',
      idToken: 'local-e2e-id-token-admin', accessTokenExpires: Date.now() + 28800000, authMode: 'local-e2e' } });
    await context.addCookies([{ name: 'vv_tenant', value: 'tenant-a', domain: '127.0.0.1', path: '/', sameSite: 'Lax' },
      { name: 'next-auth.session-token', value: token, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' }]);
    await context.tracing.start({ screenshots: true, snapshots: true });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    const pending = await start(['person-a', 'person-empty']); proof.searchId = pending.data.id;
    mark('cold opening actual owner job');
    await page.goto(`${webUrl}/en/forensics?searchId=${pending.data.id}`);
    await expect(page.getByTestId('forensics-cancel-search')).toBeVisible();
    await expect(page.getByTestId('forensics-committed-window')).toBeVisible();
    const before = await snapshot(pending.data.id);
    mark('strict body and anonymous denials');
    const bad = await fetch(`${gatewayUrl}/api/forensics/searches/${pending.data.id}/cancel`, { method: 'POST', headers: {
      authorization: 'Bearer local-e2e-access-token-admin', 'content-type': 'application/json' }, body: JSON.stringify({ source: {} }) });
    assert.equal(bad.status, 400); assert.deepEqual(await snapshot(pending.data.id), before);
    const anonymous = await fetch(`${gatewayUrl}/api/forensics/searches/${pending.data.id}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.ok([401, 403].includes(anonymous.status)); assert.deepEqual(await snapshot(pending.data.id), before);
    const viewer = await fetch(`${gatewayUrl}/api/forensics/searches/${pending.data.id}/cancel`, { method: 'POST', headers: {
      authorization: 'Bearer local-e2e-access-token-viewer', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(viewer.status, 403); assert.deepEqual(await snapshot(pending.data.id), before);
    const denied = await fetch(`${gatewayUrl}/api/forensics/searches/${pending.data.id}/cancel`, { method: 'POST', headers: {
      authorization: 'Bearer local-e2e-access-token-scope-denied', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 404); assert.deepEqual(await snapshot(pending.data.id), before);
    proof.variants.push({ id: 'F03/body+anonymous+viewer+scope-denial', status: 'Pass', statuses: [bad.status, anonymous.status, viewer.status, denied.status], unchangedOwner: true });
    mark('cancel commit before browser response loss');
    let lostCancel = false;
    await page.route(`**/web-api/forensics/searches/${pending.data.id}/cancel`, async route => {
      const actual = await route.fetch(); assert.equal(actual.status(), 201);
      lostCancel = true; await route.abort('failed');
    });
    await page.getByTestId('forensics-cancel-search').click();
    await expect(page.getByTestId('forensics-job-actions')).toContainText('Search cancelled'); assert.ok(lostCancel);
    const cancelled = await snapshot(pending.data.id); assert.equal(cancelled.job.status, 'error');
    assert.ok(cancelled.job.tasks.every(task => task.internalStatus === 'cancelled'));
    await page.reload(); await expect(page.getByTestId('forensics-job-actions')).toContainText('Search cancelled');
    assert.deepEqual(await snapshot(pending.data.id), cancelled);
    proof.variants.push({ id: 'F03/cancel-lost-response+cold-reload', status: 'Pass', ownerReadback: true });
    mark('retry commit before lost response and replay after reload');
    const retryKeys = []; let nextId;
    await page.route(`**/web-api/forensics/searches/${pending.data.id}/retry`, async route => {
      const body = route.request().postDataJSON(); assert.deepEqual(Object.keys(body), ['retryKey']); retryKeys.push(body.retryKey);
      const actual = await route.fetch(); assert.equal(actual.status(), 201);
      const actualBody = await actual.json(); const next = actualBody.data ?? actualBody;
      if (nextId) assert.equal(next.id, nextId); nextId = next.id;
      if (retryKeys.length === 1) await route.abort('failed'); else await route.fulfill({ response: actual });
    });
    await page.getByTestId('forensics-retry-search').click();
    await expect(page.getByTestId('forensics-job-actions').getByRole('alert')).toContainText('could not be confirmed');
    const committed = await snapshot(pending.data.id); assert.equal(committed.rows.retries, 1);
    assert.equal(committed.rows.searches, cancelled.rows.searches + 1); assert.deepEqual(committed.job, cancelled.job);
    await page.reload(); await page.getByTestId('forensics-retry-search').click();
    await expect(page).toHaveURL(new RegExp(`searchId=${nextId}`)); assert.equal(retryKeys.length, 2); assert.equal(retryKeys[1], retryKeys[0]);
    assert.deepEqual(await snapshot(pending.data.id), committed);
    const next = await store.getSearch('tenant-a', nextId); assert.equal(next.predecessorSearchId, pending.data.id);
    assert.ok(next.tasks.every(task => !cancelled.job.tasks.some(old => old.taskId === task.taskId)));
    await page.reload(); await expect(page.getByTestId('forensics-cancel-search')).toBeVisible();
    await expect(page.getByTestId('forensics-previous-search')).toHaveAttribute('href', new RegExp(`searchId=${pending.data.id}`));
    await page.getByTestId('forensics-previous-search').click(); await expect(page.getByTestId('forensics-job-actions')).toContainText('Search cancelled');
    proof.retrySearchId = nextId;
    proof.variants.push({ id: 'C05/F03/retry-lost-response+reload+previous-attempt', status: 'Pass', retries: 1, newSearches: 1, unchangedPredecessor: true });
    await context.tracing.stop({ path: path.join(__dirname, 'forensics-connected-ui-trace.zip') });
    proof.status = 'passed'; checks.push('Actual compiled Web/Gateway to PG cancel and retry survive commit-before-lost-browser-response, cold reload and stable-key replay; predecessor immutable and task IDs fresh');
  } catch (error) { proof.errorName = error.name; proof.error = String(error.message).slice(0, 400); throw error; }
  finally {
    await browser?.close(); await proxy?.client?.close(); await gateway?.close();
    if (web && web.exitCode === null) { const stopped = new Promise(resolve => web.once('exit', resolve)); web.kill(); await bounded('owned Web shutdown', () => stopped, 5000); }
    if (webFd !== undefined) fs.closeSync(webFd);
    proof.capturedAt = new Date().toISOString(); fs.writeFileSync(path.join(__dirname, 'forensics-connected-ui.json'), JSON.stringify(proof, null, 2));
  }
};
