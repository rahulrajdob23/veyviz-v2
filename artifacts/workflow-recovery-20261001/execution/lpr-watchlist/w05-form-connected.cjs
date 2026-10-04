'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process'), mongoose = require('mongoose');
const { Module } = require('@nestjs/common'), { NestFactory, Reflector } = require('@nestjs/core');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n'), bodyParser = require('body-parser');
const { freePort, tcpOwner, deadline, safeError } = require('../ai-sync/runtime.cjs');
const iamFixture = require('../analytics/iam-scope-real-owner.cjs');
const root = path.resolve(__dirname, '../../../..'), runId = randomUUID(), tenantId = `w05-${runId}`;
const foreignTenantId = `w05-foreign-${runId}`, dbName = `workflow_w05_${runId.replaceAll('-', '')}`;
const prefix = path.join(__dirname, `w05-form-connected-${new Date().toISOString().replaceAll(':', '-')}-${runId}`);
const cleanup = [], pins = [], sha = bytes => createHash('sha256').update(bytes).digest('hex');
const proof = { completed: false, tenantId, foreignTenantId, dbName, runId, checks: [], pins,
  limits: ['Actual compiled Web/BFF, Watchlist Gateway DTO/filter/native permission resolver/guard, native IAM TCP/model resolution and Watchlist Mongo/Redis owner.',
    'Local E2E human session and bearer-to-owned-principal association are explicit identity leaves; no Keycloak/mTLS acceptance. Frontend IAM adapter returns native resolved grants, not canned permission success.',
    'Watchlist profiles/photos are tenant-wide. UI selected site is context; personal alert routing scope is not photo ownership. Site-only grants are refused on tenant-wide profile routes.',
    'Native storage is unconfigured: real validated PNG bytes persist as data URL. Root separate installed-SDK storage receipts cover missing object/expiry; no GCS authorization/embedding/inference proof here.',
    'Owned synthetic initial native inventory/roles/bindings; policy notifications empty. No notifier, external upload, deployment or other-tenant data mutation. All fixture rows retained.'] };
function product(owner, file) {
  const source = `services/${owner}/src/${file}.ts`, dist = `services/${owner}/dist/${file}.js`;
  assert(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs, `stale:${source}`);
  if (!pins.some(pin => pin.source === source)) pins.push({ source, dist, sourceSha: sha(fs.readFileSync(path.join(root, source))), distSha: sha(fs.readFileSync(path.join(root, dist))) });
  return require(path.join(root, dist));
}
function unused(name) { return new Proxy({}, { get(_object, key) { if (key === 'then' || typeof key === 'symbol' || /^(onModule|onApplication|beforeApplication)/.test(key)) return undefined; return () => { throw Error(`unused_fixture_leaf:${name}:${String(key)}`); }; } }); }
async function assertFree(port) { const server = net.createServer(); await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); }); await new Promise(ok => server.close(ok)); }
function childExit(child) { return new Promise((ok, no) => { if (child.exitCode !== null || child.signalCode !== null) return ok(child.exitCode); child.once('error', no); child.once('exit', ok); }); }
async function main() { try {
  await assertFree(3001); await assertFree(3100);
  const buildFile = path.join(root, 'apps/web/.next/BUILD_ID'); proof.buildId = fs.readFileSync(buildFile, 'utf8').trim();
  assert(process.env.W05_EXPECTED_BUILD_ID, 'Set reviewed W05_EXPECTED_BUILD_ID'); assert.equal(proof.buildId, process.env.W05_EXPECTED_BUILD_ID);
  const webFiles = ['components/watchlist/watchlist-workspace.tsx', 'components/watchlist/watchlist-person-editor-sheet.tsx', 'components/watchlist/watchlist-utils.ts', 'app/web-api/[...path]/route.ts', 'middleware.ts', 'next.config.mjs'];
  proof.webPins = webFiles.map(file => { const absolute = path.join(root, 'apps/web', file); assert(fs.statSync(buildFile).mtimeMs >= fs.statSync(absolute).mtimeMs, `stale_web:${file}`); return { file, sha: sha(fs.readFileSync(absolute)) }; });
  proof.driverSha = sha(fs.readFileSync(__filename)); proof.browserSha = sha(fs.readFileSync(path.join(__dirname, 'w05-form-connected-browser.cjs')));
  for (const key of Object.keys(process.env)) if (/^(GCS_|GOOGLE_APPLICATION_CREDENTIALS|INTERNAL_SERVICE|IAM_|WATCHLIST_|TOPOLOGY_)/.test(key) && /TOKEN|CERT|KEY|TLS|BUCKET|CREDENTIAL|CACHE/.test(key)) delete process.env[key];
  Object.assign(process.env, { NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: randomUUID(), IAM_INTERNAL_SERVICE_TOKEN: randomUUID(), INTERNAL_SERVICE_TLS_ENABLED: 'false', IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED: 'false', IAM_ALLOW_ADMIN_PERMISSION_BYPASS: 'false', IAM_ALLOW_ADMIN_IAM_BOOTSTRAP: 'false',
    WATCHLIST_DURABLE_AUTHORITY: 'mongodb', WATCHLIST_REDIS_URL: 'redis://127.0.0.1:51471', WATCHLIST_CHANGE_STREAM: `fixture:w05:${runId}`, WATCHLIST_SERVICE_TLS_ENABLED: 'false', TOPOLOGY_SERVICE_TLS_ENABLED: 'false', IAM_SERVICE_TLS_ENABLED: 'false',
    VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({ default: { topLevel: { watchlist: true }, forensicsFeatures: { watchlistManagement: true } } }) });
  delete process.env.WATCHLIST_REDIS_URL_FILE; delete process.env.GCS_WATCHLIST_BUCKET;
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 5000, maxPoolSize: 5 }).asPromise(); cleanup.push(() => connection.close());
  const nativeModel = (owner, file, entity) => { const definitions = product(owner, `models/${file}`); return connection.model(entity, definitions[entity.replace(/Entity$/, 'Schema')]); };
  const sites = nativeModel('topology', 'site.model', 'SiteEntity'), cameras = nativeModel('topology', 'camera.model', 'CameraEntity'), agents = nativeModel('topology', 'agent.model', 'AgentEntity'), zones = nativeModel('topology', 'zone.model', 'ZoneEntity');
  const siteA = 'w05-site-a', siteB = 'w05-site-b', siteName = 'Owned W05 site A';
  await sites.create([{ tenantId, id: siteA, name: siteName }, { tenantId, id: siteB, name: 'Owned W05 site B' }]);
  await agents.create({ tenantId, id: 'w05-floor', siteId: siteA, name: 'Owned W05 floor', lastSeen: Date.now() });
  await cameras.create({ tenantId, id: 'w05-registry', cameraId: 'w05-video', siteId: siteA, agentId: 'w05-floor', name: 'Owned W05 camera', rtspUrl: 'rtsp://127.0.0.1/unused-synthetic' });
  const topologyPort = await freePort();
  const nativeIam = await iamFixture.startNativeIamScopeOwner({ connection, topologyPort, tenantId, siteA, permissionId: 'watchlist.people.read', seed: false }); cleanup.push(() => nativeIam.close());
  Object.assign(process.env, { IAM_SERVICE_HOST: '127.0.0.1', IAM_SERVICE_PORT: String(nativeIam.port), TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_PORT: String(topologyPort), POLICY_AUDIT_SERVICE_HOST: '127.0.0.1', POLICY_AUDIT_SERVICE_PORT: String(await freePort()) });
  const { IamAuthorizationClient } = product('topology', 'services/iam-authorization.client'), topologyIam = new IamAuthorizationClient(); cleanup.push(() => topologyIam.onModuleDestroy());
  const { TopologyDomainService } = product('topology', 'domains/topology/topology.service'), { TopologyDomainController } = product('topology', 'domains/topology/topology.controller');
  const { SitesService } = product('topology', 'services/sites.service'), { CamerasService } = product('topology', 'services/cameras.service'), { AgentsService } = product('topology', 'services/agents.service'), { ZonesService } = product('topology', 'services/zones.service');
  const { HttpRpcExceptionFilter } = product('topology', 'http-rpc-exception.filter');
  const topology = new TopologyDomainService(new AgentsService(agents, cameras, zones), new CamerasService(cameras), new SitesService(sites), new ZonesService(zones, cameras, unused('zone mutations')), undefined, undefined, undefined, topologyIam);
  const topologyApp = await tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: topology }], topologyPort, new HttpRpcExceptionFilter()); cleanup.push(() => topologyApp.close());
  const principal = { admin: 'w05-owned-global', denied: 'w05-owned-site-only', foreign: 'w05-owned-foreign' };
  const permissions = ['watchlist.people.read', 'watchlist.people.write', 'watchlist.people.delete', 'watchlist.matches.read', 'topology.sites.read', 'topology.agents.read', 'camera.registry.read', 'camera.streams.read'];
  for (const key of permissions) { const [service, resource, action] = key.split('.'); await nativeIam.models.permission.updateOne({ key }, { $setOnInsert: { key, service, resource, action } }, { upsert: true }); }
  const role = randomUUID(), siteRole = randomUUID(), foreignRole = randomUUID();
  await nativeIam.models.role.create([{ tenantId, id: role, name: `w05-global-${runId}`, builtIn: false }, { tenantId, id: siteRole, name: `w05-site-${runId}`, builtIn: false }, { tenantId: foreignTenantId, id: foreignRole, name: `w05-foreign-${runId}`, builtIn: false }]);
  await nativeIam.models.rolePermission.create([...permissions.map(permissionId => ({ tenantId, roleId: role, permissionId })), { tenantId, roleId: siteRole, permissionId: 'watchlist.people.read' }, { tenantId: foreignTenantId, roleId: foreignRole, permissionId: 'watchlist.people.read' }]);
  await nativeIam.models.binding.create([{ id: randomUUID(), tenantId, principalType: 'user', principalId: principal.admin, scope: 'global', roleId: role }, { id: randomUUID(), tenantId, principalType: 'user', principalId: principal.denied, scope: 'site', scopeId: siteB, roleId: siteRole }, { id: randomUUID(), tenantId: foreignTenantId, principalType: 'user', principalId: principal.foreign, scope: 'global', roleId: foreignRole }]);
  const scopedGrant = await nativeIam.rpc('iam.permissions.resolve', { principalType: 'user', principalId: principal.denied, context: { siteId: siteB } });
  const globalGrant = await nativeIam.rpc('iam.permissions.resolve', { principalType: 'user', principalId: principal.denied });
  assert(scopedGrant.data.includes('watchlist.people.read')); assert.deepEqual(globalGrant.data, []);
  proof.nativeScopedBindingControl = { siteId: siteB, siteContextHasRead: true, tenantWideHasRead: false };
  const wlModel = (file, schema) => connection.model(schema, product('watchlist', `models/${file}`)[schema]);
  const people = wlModel('watchlist-person.model', 'WatchlistPersonSchema'), matches = wlModel('watchlist-match.model', 'WatchlistMatchSchema'), subscribers = wlModel('watchlist-subscriber.model', 'WatchlistSubscriberSchema'), sync = wlModel('watchlist-sync-config.model', 'WatchlistSyncConfigSchema'), policies = wlModel('watchlist-policy.model', 'WatchlistPolicySchema');
  await Promise.all([people, matches, subscribers, sync, policies].map(model => model.init()));
  const { WatchlistStore } = product('watchlist', 'services/watchlist.store'), { WatchlistService } = product('watchlist', 'services/watchlist.service'), { StorageService } = product('watchlist', 'services/storage.service');
  const store = new WatchlistStore(people, matches, subscribers, sync, policies); await store.onModuleInit(); cleanup.push(() => store.onModuleDestroy());
  const storage = new StorageService(); assert.equal(storage.isEnabled(), false);
  const watchlistService = new WatchlistService(store, storage);
  let nativeCreateCalls = 0; const actualCreate = watchlistService.create.bind(watchlistService); watchlistService.create = async (...args) => { nativeCreateCalls++; return actualCreate(...args); };
  const { WatchlistAlertPolicyService } = product('watchlist', 'services/watchlist-alert-policy.service');
  await store.upsertPolicy(tenantId, { key: 'watchlist_match', alertTypeKey: 'watchlist_match', label: 'Owned W05 empty sender policy', category: 'suspicious', enabled: false, defaultSeverity: 'high', notifications: { email: [], whatsapp: [] } });
  process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(await freePort()); process.env.ALERTS_SERVICE_TLS_ENABLED = 'false';
  const { WatchlistDomainService } = product('watchlist', 'domains/watchlist/watchlist.service'), { WatchlistDomainController } = product('watchlist', 'domains/watchlist/watchlist.controller');
  const domain = new WatchlistDomainService(watchlistService, new WatchlistAlertPolicyService(store), unused('purge'), unused('unrelated topology')); const watchlistPort = await freePort();
  const watchlistApp = await tcpOwner([WatchlistDomainController], [{ provide: WatchlistDomainService, useValue: domain }], watchlistPort, new HttpRpcExceptionFilter()); cleanup.push(() => watchlistApp.close());
  Object.assign(process.env, { WATCHLIST_SERVICE_HOST: '127.0.0.1', WATCHLIST_SERVICE_PORT: String(watchlistPort) });
  const { WatchlistController } = product('api-gateway', 'api/watchlist/watchlist.controller'), { WatchlistService: WatchlistProxy } = product('api-gateway', 'api/watchlist/watchlist.service');
  const { SitesController } = product('api-gateway', 'api/sites/sites.controller'), { SitesService: SitesProxy } = product('api-gateway', 'api/sites/sites.service');
  const { PermissionsResolverService } = product('api-gateway', 'auth/permissions-resolver.service'), { PermissionsGuard } = product('api-gateway', 'auth/permissions.guard'), { RolesGuard } = product('api-gateway', 'auth/roles.guard');
  const { AppI18nService } = product('api-gateway', 'i18n/app-i18n.service'), { RequestLanguageResolver } = product('api-gateway', 'i18n/request-language.resolver'), { ProblemDetailsFilter } = product('api-gateway', 'common/problem.filter');
  class GatewayFixture {} Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })], controllers: [WatchlistController, SitesController], providers: [WatchlistProxy, SitesProxy, PermissionsResolverService, AppI18nService] })(GatewayFixture);
  const gateway = await NestFactory.create(GatewayFixture, { logger: false, abortOnError: false, bodyParser: false }); cleanup.push(() => gateway.close());
  const resolver = gateway.get(PermissionsResolverService); cleanup.push(async () => { await resolver.iamClient.close(); await resolver.policyAuditClient.close(); });
  const sitesProxy = gateway.get(SitesProxy); cleanup.push(() => sitesProxy.alertsClient.close());
  const identities = { 'Bearer local-e2e-access-token-admin': { sub: principal.admin, tenantId }, 'Bearer w05-site-only': { sub: principal.denied, tenantId }, 'Bearer w05-foreign': { sub: principal.foreign, tenantId: foreignTenantId } };
  gateway.use((req, res, next) => { const identity = identities[req.headers.authorization]; if (identity) req.user = { ...identity, principalType: 'user', principalIds: [identity.sub], roles: ['admin'], permissions: [], raw: {} }; next(); });
  gateway.use(bodyParser.json({ limit: '20mb' }));
  gateway.use(async (req, res, next) => { if (req.method === 'GET' && req.path === '/api/legal/me') { if (!req.user) return res.status(401).end(); return res.json({ productAccessAllowed: true, acceptedDocuments: [], missingDocuments: [], currentRequiredDocuments: [] }); }
    if (req.method === 'GET' && req.path === '/api/iam/me') { if (!req.user) return res.status(401).end(); const resolved = await resolver.resolvePermissions(req.user.tenantId, 'user', req.user.sub); return res.json({ principalType: 'user', principalIds: req.user.principalIds, roles: req.user.roles, permissions: resolved, scopedPermissions: [] }); } return next(); });
  gateway.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), resolver)); gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
  await gateway.listen(3001, '127.0.0.1');
  proof.iam = { resolver: 'Actual PermissionsResolverService -> actual IamController/IamService/Mongo', siteBinding: siteB, noTokenPermissions: true, adminBypass: false, nativeHelperHash: sha(fs.readFileSync(path.join(__dirname, '../analytics/iam-scope-real-owner.cjs'))) };
  for (const route of ['/api/watchlist', '/api/sites']) { const response = await fetch('http://127.0.0.1:3001' + route, { headers: { authorization: 'Bearer local-e2e-access-token-admin' }, signal: AbortSignal.timeout(10000) }); (proof.preflight ??= []).push({ route, status: response.status }); assert.equal(response.status, 200, `preflight:${route}`); }
  const iamBefore = iamFixture.fingerprints();
  const webUrl = 'http://127.0.0.1:3100', dnsLeaf = path.join(__dirname, '../notifications-ui/local-upstreams.cjs'); proof.dnsLeafHash = sha(fs.readFileSync(dnsLeaf));
  const env = { ...process.env, NODE_ENV: 'production', APP_HOST: '127.0.0.1', API_BASE_CORE: 'http://127.0.0.1:3001', API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', API_BASE_REPORTS: 'http://api-gateway-core:3001', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: webUrl, E2E_WEB_BASE_URL: webUrl };
  const fd = fs.openSync(prefix + '-web.log', 'wx'); cleanup.push(() => fs.closeSync(fd));
  const web = spawn(process.execPath, ['--require', dnsLeaf, require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }), 'start', '-p', '3100', '-H', '127.0.0.1'], { cwd: path.join(root, 'apps/web'), env, windowsHide: true, stdio: ['ignore', fd, fd] });
  cleanup.push(async () => { if (web.exitCode === null && web.signalCode === null) { const done = childExit(web); web.kill(); await deadline(done, 'web_close', 5000); } });
  const until = Date.now() + 45000; let ready = false; while (Date.now() < until) { assert.equal(web.exitCode, null, 'Web startup exited'); try { if ((await fetch(webUrl + '/en/watchlist', { signal: AbortSignal.timeout(1000) })).status < 500) { ready = true; break; } } catch {} await new Promise(ok => setTimeout(ok, 250)); } assert(ready, 'Web startup deadline');
  Object.assign(process.env, env);
  proof.stage = 'browser'; await deadline(require('./w05-form-connected-browser.cjs').run({ root, prefix, proof, tenantId, foreignTenantId, dbName, siteA, siteB, siteName, webUrl, people, cleanup }), 'browser', 180000);
  proof.nativeCreateCalls = nativeCreateCalls; assert.equal(nativeCreateCalls, 2, 'Invalid owner validation and one corrected create only; oversized HTTP never reaches owner');
  assert.equal(await people.countDocuments({ tenantId, withdrawal: { $exists: false } }), 1);
  for (const pin of pins) { assert.equal(sha(fs.readFileSync(path.join(root, pin.source))), pin.sourceSha); assert.equal(sha(fs.readFileSync(path.join(root, pin.dist))), pin.distSha); }
  assert.deepEqual(iamFixture.fingerprints(), iamBefore); proof.iamPins = iamBefore;
  for (const pin of proof.webPins) assert.equal(sha(fs.readFileSync(path.join(root, 'apps/web', pin.file))), pin.sha);
  proof.completed = true;
} catch (error) { proof.error = safeError(error); proof.frames = String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line)).slice(0, 5); process.exitCode = 1; }
finally { for (const close of cleanup.reverse()) try { await deadline(Promise.resolve().then(close), 'cleanup', 10000); } catch (error) { (proof.cleanupErrors ??= []).push(safeError(error)); proof.completed = false; process.exitCode = 1; } proof.resourcesClosed = !proof.cleanupErrors?.length; fs.writeFileSync(prefix + '.json', JSON.stringify(proof, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ receipt: path.basename(prefix + '.json'), completed: proof.completed, stage: proof.stage, error: proof.error })); } }
main().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
