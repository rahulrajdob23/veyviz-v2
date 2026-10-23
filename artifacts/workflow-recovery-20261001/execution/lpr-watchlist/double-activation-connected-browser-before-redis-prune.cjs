// Local compiled Web -> actual Gateway controllers/guards -> actual owners -> Mongo/Redis.
// No product response/persistence is fulfilled. Identity/IAM and disabled media are declared seams.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), net = require('node:net');
const { randomUUID, createHash } = require('node:crypto'), { spawn } = require('node:child_process');
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory, Reflector } = require('@nestjs/core');
const { Module, ForbiddenException } = require('@nestjs/common');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout, throwError } = require('rxjs');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const root = process.cwd(), load = (service, file) => require(path.join(root, 'services', service, 'dist', file));
const { LprReadService } = load('lpr', 'domains/lpr-read.service');
const { LprReadController } = load('lpr', 'domains/lpr-read.controller');
const { LprWriteController } = load('lpr', 'domains/lpr-write.controller');
const { LprAuthorityService } = load('lpr', 'domains/lpr-authority.service');
const { LprOutboxService } = load('lpr', 'domains/lpr-outbox.service');
const { LprOutboxEventSchema } = load('lpr', 'domains/lpr-outbox.schemas');
const { LprRecognitionMaterializer } = load('lpr', 'domains/lpr-recognition-materializer.service');
const { LprWorkflowStore, LPR_OUTBOX_MODEL, LPR_READ_MODEL_MODEL, LprWorkflowOutboxSchema, LprReadModelProjectionSchema } = load('lpr', 'workflow/lpr-workflow.store');
const { WatchlistStore } = load('watchlist', 'services/watchlist.store');
const { WatchlistService } = load('watchlist', 'services/watchlist.service');
const { WatchlistDomainService } = load('watchlist', 'domains/watchlist/watchlist.service');
const { WatchlistDomainController } = load('watchlist', 'domains/watchlist/watchlist.controller');
const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
const { CamerasService } = load('topology', 'services/cameras.service'), { SitesService } = load('topology', 'services/sites.service');
const { LprController } = load('api-gateway', 'api/lpr/lpr.controller');
const { LprAuthorityRoutingService } = load('api-gateway', 'api/lpr/lpr-authority-routing.service');
const { AnalyticsController } = load('api-gateway', 'api/analytics/analytics.controller');
const { AnalyticsService: AnalyticsProxy } = load('api-gateway', 'api/analytics/analytics.service');
const { WatchlistController } = load('api-gateway', 'api/watchlist/watchlist.controller');
const { WatchlistService: WatchlistProxy } = load('api-gateway', 'api/watchlist/watchlist.service');
const { InternalOrServiceClientMediaIngestGuard } = load('api-gateway', 'auth/internal-or-service-client-media-ingest.guard');
const { PermissionsResolverService } = load('api-gateway', 'auth/permissions-resolver.service');
const { RolesGuard } = load('api-gateway', 'auth/roles.guard'), { PermissionsGuard } = load('api-gateway', 'auth/permissions.guard');
const { ProblemDetailsFilter } = load('api-gateway', 'common/problem.filter');
const { HttpRpcExceptionFilter } = load('lpr', 'http-rpc-exception.filter');
const { AppI18nService } = load('api-gateway', 'i18n/app-i18n.service'), { RequestLanguageResolver } = load('api-gateway', 'i18n/request-language.resolver');
const directory = __dirname, proofFile = path.join(directory, 'double-activation-connected-ui.json');
const mark = phase => console.log(`[lpr-watchlist-connected] ${phase}`);
async function bounded(name, promise, ms = 15000) { let timer; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${name} deadline`)), ms); })]); } finally { clearTimeout(timer); } }
async function reserve(port = 0) { const server = net.createServer(); await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); }); const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value; }
function exit(child) { return new Promise((resolve, reject) => { if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode); child.once('error', reject); child.once('exit', resolve); }); }
async function stop(child) { if (!child || child.exitCode !== null || child.signalCode !== null) return; const closed = exit(child); child.kill(); await bounded('child cleanup', closed, 5000); }
async function main() {
  assert.equal(fs.existsSync(proofFile), false, 'Archive the prior receipt/logs before another run');
  process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false'; process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb'; process.env.WATCHLIST_REDIS_URL = 'redis://127.0.0.1:51471'; delete process.env.WATCHLIST_REDIS_URL_FILE;
  process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({ default: { topLevel: { lnpr: true, watchlist: true, operationsLedger: false }, forensicsFeatures: { watchlistManagement: true } } });
  delete process.env.GCS_WATCHLIST_BUCKET;
  await reserve(3001); await reserve(3100);
  const runId = randomUUID().replaceAll('-', ''), tenantId = `workflow-lpr-${runId.slice(0, 12)}`, dbName = `workflow_lpr_watchlist_${runId}`;
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const generic = name => connection.model(name, new mongoose.Schema({}, { strict: false, id: false, versionKey: false }), name);
  const visits = generic('lpr_visit_sessions'), policies = generic('lpr_vehicle_policies'), purposes = generic('lpr_purposes'), events = generic('lnpr_events');
  const cameras = generic('cameras'), sites = generic('sites');
  const outboxModel = connection.model('LprOutbox', LprOutboxEventSchema, 'lpr_outbox_events');
  const workflowOutboxModel = connection.model(LPR_OUTBOX_MODEL, LprWorkflowOutboxSchema), workflowProjectionModel = connection.model(LPR_READ_MODEL_MODEL, LprReadModelProjectionSchema);
  const wlModel = (file, name) => connection.model(name, load('watchlist', `models/${file}`)[name]);
  const people = wlModel('watchlist-person.model', 'WatchlistPersonSchema'), matches = wlModel('watchlist-match.model', 'WatchlistMatchSchema');
  const subscribers = wlModel('watchlist-subscriber.model', 'WatchlistSubscriberSchema'), sync = wlModel('watchlist-sync-config.model', 'WatchlistSyncConfigSchema'), wlPolicies = wlModel('watchlist-policy.model', 'WatchlistPolicySchema');
  const apps = [], clients = [], logs = [], children = [];
  let store, analyticsProxy;
  const proof = { completed: false, capturedAt: new Date().toISOString(), dbName, tenantId, buildId: fs.readFileSync(path.join(root, 'apps/web/.next/BUILD_ID'), 'utf8').trim(),
    checks: [], secondaryAttempts: [], limitations: [
      'Native local E2E human session plus controlled Gateway identity/IAM leaves; no Keycloak/mTLS acceptance.',
      'Legal access is an explicitly accepted test leaf; legal acceptance workflow is not exercised.',
      'Actual Gateway LPR/Watchlist controllers, strict DTOs, permissions/roles guards and owner persistence; auxiliary Topology HTTP adapter forwards to actual TCP owner.',
      'Process-local DNS maps only api-gateway-core/api-gateway-alerts to fixture loopback; product host/port allowlists remain active.',
      'Owned synthetic PNG persisted as data URL with storage disabled; no GCS ownership, embedding, inference or worker-applied version claim.',
      'Watchlist ingest_alert_match is post-Alert projection, not the qualifying Alert/incident creation door; no fabricated incident/effect acceptance.',
      'LPR secondary Alerts/Recordings dependencies fail explicitly; no successful notification, Ledger or provider acceptance.',
      'No deployment, staging business write or external message; isolated local fixtures retained.',
    ] };
  const save = () => fs.writeFileSync(proofFile, JSON.stringify(proof, null, 2) + '\n');
  const serve = async (controllers, providers) => {
    class LocalModule {} Module({ controllers, providers })(LocalModule);
    const port = await reserve(); mark(`starting ${controllers.map(c => c.name).join('/')}`);
    const app = await NestFactory.createMicroservice(LocalModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false }); apps.push(app);
    app.useGlobalFilters(new HttpRpcExceptionFilter()); await bounded('owner listen', app.listen());
    const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } }); clients.push(client);
    return { port, client, rpc: (cmd, payload) => firstValueFrom(client.send({ cmd }, { ...payload, internalToken: process.env.INTERNAL_SERVICE_TOKEN }).pipe(timeout(5000))) };
  };
  try {
    const siteId = 'owned-site', cameraId = 'owned-camera', floorId = 'owned-floor';
    await sites.create({ id: siteId, tenantId, name: 'Owned workflow site' });
    await cameras.create({ id: cameraId, cameraId, tenantId, siteId, site: siteId, agentId: floorId, name: 'Owned gate camera', lnprEnabled: true });
    const topology = await serve([TopologyDomainController], [{ provide: TopologyDomainService, useValue: new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites)) }]);
    process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topology.port); process.env.TOPOLOGY_SERVICE_TLS_ENABLED = 'false';
    const secondary = { send: (command) => { proof.secondaryAttempts.push({ command: command.cmd }); return throwError(() => new Error('Secondary dependency deliberately unavailable in isolated fixture')); } };
    const authority = new LprAuthorityService(visits, policies, purposes, secondary);
    const materializer = new LprRecognitionMaterializer(events, visits, policies);
    const outbox = new LprOutboxService(outboxModel);
    const workflow = new LprWorkflowStore(workflowOutboxModel, workflowProjectionModel);
    await Promise.all([workflowOutboxModel.init(), workflowProjectionModel.init()]);
    const read = new LprReadService(events, visits, policies, purposes, workflow, secondary, secondary, topology.client);
    const lpr = await serve([LprReadController, LprWriteController], [{ provide: LprReadService, useValue: read }, { provide: LprOutboxService, useValue: outbox }, { provide: LprAuthorityService, useValue: authority }, { provide: LprRecognitionMaterializer, useValue: materializer }]);
    process.env.LPR_SERVICE_HOST = '127.0.0.1'; process.env.LPR_SERVICE_PORT = String(lpr.port); process.env.LPR_SERVICE_TLS_ENABLED = 'false';
    store = new WatchlistStore(people, matches, subscribers, sync, wlPolicies); await bounded('actual Watchlist Redis/Mongo startup', store.onModuleInit());
    const watchlist = new WatchlistService(store, { isEnabled: () => false });
    const failPolicy = { get: async () => { throw new ForbiddenException('Alert-policy mutation/read outside isolated profile proof'); }, update: async () => { throw new ForbiddenException('Alert-policy mutation refused'); } };
    const wl = await serve([WatchlistDomainController], [{ provide: WatchlistDomainService, useValue: new WatchlistDomainService(watchlist, failPolicy, { purgeTenant: async () => { throw new ForbiddenException('Purge refused'); } }, topology.client) }]);
    process.env.WATCHLIST_SERVICE_HOST = '127.0.0.1'; process.env.WATCHLIST_SERVICE_PORT = String(wl.port); process.env.WATCHLIST_SERVICE_TLS_ENABLED = 'false';
    await Promise.all([people.init(), matches.init(), subscribers.init(), sync.init(), wlPolicies.init(), outboxModel.init()]);
    const now = Date.now(), actions = ['denied_entry', 'authorized_once', 'authorized_by_manager', 'false_read', 'escalated', 'resolved'];
    const fixtureVisits = [...actions.map((decision, i) => ({ id: `owned-${decision}`, plateText: `SYNTH${String(i + 1).padStart(3, '0')}`, decision })), { id: 'owned-lost', plateText: 'SYNTH007' }, { id: 'owned-readback', plateText: 'SYNTH008' }, { id: 'owned-scope', plateText: 'SYNTH009' }, { id: 'owned-concurrent', plateText: 'SYNTH010' }, { id: 'owned-precommit', plateText: 'SYNTH011' }, { id: 'owned-double-activation', plateText: 'SYNTH012' }];
    await visits.insertMany(fixtureVisits.map(v => ({ ...v, tenantId, siteId, cameraId, agentId: floorId, entryAt: now - 60000, normalizedPlateText: v.plateText, status: 'inside', policyStatus: 'log_only', operatorActions: [] })));
    const permissions = ['analytics.lnpr.read', 'lpr.policies.read', 'lpr.purposes.read', 'lpr.policies.write', 'lpr.visits.annotate', 'camera.streams.read', 'topology.agents.read', 'watchlist.people.read', 'watchlist.people.write', 'watchlist.matches.read', 'watchlist.sync.read'];
    const grants = { resolvePermissions: async (_tenant, _type, principal) => principal === 'e2e-viewer' ? permissions.filter(p => !p.endsWith('.write') && p !== 'lpr.visits.annotate') : permissions,
      resolveAllowedCameraIds: async (_tenant, _type, principals) => principals.some(id => ['e2e-viewer', 'local-scope-admin'].includes(id)) ? [] : [cameraId], hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
    // Current compiled AnalyticsController's LPR public reads delegate to the
    // existing LprAuthorityRoutingService and actual native LPR owner below.
    // Its unrelated Analytics/Alerts clients stay explicitly local/unavailable;
    // do not accidentally reach inherited endpoints for unexercised routes.
    process.env.ANALYTICS_SERVICE_HOST = '127.0.0.1'; process.env.ANALYTICS_SERVICE_PORT = String(await reserve()); process.env.ANALYTICS_SERVICE_TLS_ENABLED = 'false';
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(await reserve()); process.env.ALERTS_SERVICE_TLS_ENABLED = 'false';
    class GatewayModule {}
    Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })],
      controllers: [LprController, WatchlistController, AnalyticsController], providers: [WatchlistProxy, AppI18nService, AnalyticsProxy, { provide: LprAuthorityRoutingService, useValue: new LprAuthorityRoutingService(grants, lpr.client) },
        { provide: PermissionsResolverService, useValue: grants }, InternalOrServiceClientMediaIngestGuard] })(GatewayModule);
    const http = await NestFactory.create(GatewayModule, { logger: false, abortOnError: false }); apps.push(http); analyticsProxy = http.get(AnalyticsProxy);
    http.use((req, _res, next) => { const token = req.headers.authorization; const role = token === 'Bearer local-second-admin-token' ? 'admin-second' : token === 'Bearer local-scope-admin-token' ? 'admin-scope' : /^Bearer local-e2e-access-token-(admin|viewer)$/.exec(token ?? '')?.[1];
      const principal = role === 'admin-second' ? 'local-second-admin' : role === 'admin-scope' ? 'local-scope-admin' : `e2e-${role}`;
      if (role) req.user = { sub: principal, tenantId, principalType: 'user', principalIds: [principal], roles: [role === 'viewer' ? 'viewer' : 'admin'], permissions: [], raw: {} }; next(); });
    http.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), grants));
    http.useGlobalFilters(new ProblemDetailsFilter(http.get(AppI18nService)));
    // One explicitly controlled IAM leaf supplies identical command grants to
    // browser and Gateway; native auth/command guards remain in the real path.
    http.use(async (req, res, next) => {
      if (req.method === 'GET' && req.path === '/api/legal/me') {
        if (!req.user) return res.status(401).end();
        return res.json({ productAccessAllowed: true, acceptedDocuments: [], missingDocuments: [], currentRequiredDocuments: [] });
      }
      if (req.method !== 'GET' || req.path !== '/api/iam/me') return next();
      if (!req.user) return res.status(401).end();
      res.json({ principalType: 'user', principalIds: req.user.principalIds, roles: req.user.roles,
        permissions: await grants.resolvePermissions(tenantId, 'user', req.user.sub), scopedPermissions: [] });
    });
    // Auxiliary fixture inventory forwards exact real Topology responses, no invented rows.
    http.use(async (req, res, next) => { const commands = { '/api/sites': 'sites.list', '/api/cameras': 'cameras.list', '/api/cameras/registry': 'cameras.list' }; if (req.method !== 'GET' || !commands[req.path]) return next();
      if (!req.user) return res.status(401).end(); try { res.json(await topology.rpc(commands[req.path], { tenantId, query: { page: 1, limit: 200 } })); } catch { res.status(503).json({ error: 'Topology unavailable' }); } });
    await bounded('Gateway listen', http.listen(3001, '127.0.0.1'));
    // Preflight the exact actual HTTP doors use-lnpr.ts calls, not only the
    // native compatibility read that initially hid the missing registration.
    for (const endpoint of ['/api/analytics/lpr-visit-sessions?limit=100', '/api/analytics/lpr-visit-summary', '/api/analytics/lnpr-stats', '/api/lpr/vehicle-policies', '/api/lpr/purposes']) {
      const response = await fetch(`http://127.0.0.1:3001${endpoint}`, { headers: { authorization: 'Bearer local-e2e-access-token-admin' }, signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200, `Actual LPR UI read prerequisite ${endpoint}`);
      const result = await response.json();
      if (endpoint.includes('lpr-visit-sessions')) { assert.ok(Array.isArray(result.data)); assert.equal(result.data.length, fixtureVisits.length); }
      if (endpoint.includes('lpr-visit-summary')) assert.equal((result.data ?? result).totalVisits, fixtureVisits.length);
      proof.checks.push({ variant: 'Actual LPR UI HTTP read prerequisite', path: endpoint.split('?')[0], status: response.status });
    }
    const summaryProjection = await workflowProjectionModel.findOne({ tenantId, projectionKey: 'lpr.visit-summary' }).lean();
    assert.equal(summaryProjection?.payload.totalVisits, fixtureVisits.length); assert.ok(summaryProjection.sourceCursor);
    const manifest = { tenantId, dbName, siteId, cameraId, floorId, visits: fixtureVisits, gatewayUrl: 'http://127.0.0.1:3001', webUrl: 'http://127.0.0.1:3100', ownerPorts: { lpr: lpr.port, watchlist: wl.port }, runId };
    const manifestFile = path.join(directory, 'double-activation-manifest.json'); fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2)); save();
    const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require=${path.join(directory, 'local-upstreams.cjs')}`.trim(), APP_HOST: '127.0.0.1', API_BASE_CORE: manifest.gatewayUrl, API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', API_BASE_REPORTS: 'http://api-gateway-core:3001', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: manifest.webUrl, E2E_WEB_BASE_URL: manifest.webUrl, E2E_WEB_NO_SERVER: '1', LPR_WATCHLIST_MANIFEST: manifestFile };
    const start = (script, args, filename, cwd, additions) => { const log = fs.openSync(path.join(directory, filename), 'w'); logs.push(log); const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...env, ...additions }, stdio: ['ignore', log, log], windowsHide: true }); children.push(child); return child; };
    const web = start(require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }), ['start', '-p', '3100', '-H', '127.0.0.1'], 'double-activation-web.log', path.join(root, 'apps/web'), { NODE_ENV: 'production' });
    let ready = false; const deadline = Date.now() + 45000; while (Date.now() < deadline) { if (web.exitCode !== null) throw new Error('Compiled Web exited'); try { const response = await fetch(`${manifest.webUrl}/en/lnpr`, { signal: AbortSignal.timeout(1000) }); if (response.status < 500) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 250)); } assert.ok(ready, 'Compiled Web startup deadline');
    mark('actual owners and compiled Web ready; starting artifact browser runner');
    const browser = start(path.join(directory, 'double-activation-browser.cjs'), [], 'double-activation-browser.log', root, { NODE_ENV: 'test' });
    assert.equal(await bounded('connected browser workflows', exit(browser), 600000), 0, 'Browser failed; preserve browser receipt/log before repair');
    proof.browser = JSON.parse(fs.readFileSync(path.join(directory, 'browser.json'), 'utf8'));
    proof.completed = proof.browser.status === 'passed-limited-variants';
  } catch (error) { proof.failure = { name: error.name, frames: String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line)).slice(0, 5) }; process.exitCode = 1; }
  finally { mark('closing only owned processes/connections'); for (const child of children.reverse()) await stop(child).catch(() => { process.exitCode = 1; }); for (const fd of logs) fs.closeSync(fd); for (const client of clients.reverse()) await Promise.resolve(client.close()).catch(() => {}); analyticsProxy?.alertsClient?.close(); analyticsProxy?.alertsAuthorityClient?.close(); for (const app of apps.reverse()) await app.close().catch(() => {}); await store?.onModuleDestroy().catch(() => {}); await connection.close(); proof.finishedAt = new Date().toISOString(); proof.sourceHashes = Object.fromEntries(['services/lpr/src/domains/lpr-authority.service.ts', 'services/watchlist/src/services/watchlist.store.ts', 'apps/web/app/[locale]/lnpr/page.tsx', 'apps/web/components/watchlist/watchlist-workspace.tsx'].map(f => [f, createHash('sha256').update(fs.readFileSync(f)).digest('hex')])); save(); }
  console.log(JSON.stringify({ completed: proof.completed, dbName, receipt: proofFile }));
}
main().catch(error => { console.error(error.name); process.exitCode = 1; });
