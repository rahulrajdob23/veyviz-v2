'use strict';
// Actual local consumer reproof. Root serializes launch after the reviewed Web build.
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process'), mongoose = require('mongoose');
const { Module } = require('@nestjs/common'), { NestFactory, Reflector } = require('@nestjs/core');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const { freePort, tcpOwner, deadline, safeError } = require('../ai-sync/runtime.cjs');
const root = path.resolve(__dirname, '../../../..'), id = randomUUID();
const pointer = JSON.parse(fs.readFileSync(path.join(__dirname, 'A10-current-fixture.json')));
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, pointer.receipt)));
assert(fixture.completed && shaFixture(fs.readFileSync(path.join(__dirname, pointer.receipt))) === pointer.SHA);
const tenantId = fixture.tenantId;
function shaFixture(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
const dbName = fixture.dbName; assert(/^workflow_a10_clone_[a-f0-9]{32}$/.test(dbName));
const prefix = path.join(__dirname, `A10-keyboard-native-tail-${new Date().toISOString().replaceAll(':', '-')}-${id}`);
const cleanup = [], pins = [], sha = bytes => createHash('sha256').update(bytes).digest('hex');
const proof = { id, tenantId, dbName, stage: 'preflight', completed: false, businessWrites: 0, limits: [
  'Actual compiled Web/BFF, Gateway controllers/guards/filter, Topology/Alerts/Analytics TCP, authenticated native Runtime Config policy HTTP read and owned Mongo models. No fulfilled product replies.',
  'Native local E2E human session and controlled scoped Gateway/Topology IAM leaves; no Keycloak, native IAM, machine identity or deployed staging proof.',
  'Synthetic initial model rows are declared read fixtures: 26 owned incidents and corresponding detections, site/floor/camera/type inventory. This does not prove detector ingestion or lifecycle creation.',
  'Analytics infrastructure reads native Mongo and merges actual Alerts owner stats. The explicit link chooses detection-event-time incidents; no aggregate/list count or window-equivalence claim.',
  'Browser blocks non-read business API requests. No provider, live media, publication, external message, deployment or other-tenant data mutation. Native Date is unchanged.',
] };
function product(owner, file) {
  const source = path.join(root, 'services', owner, 'src', `${file}.ts`), dist = path.join(root, 'services', owner, 'dist', `${file}.js`);
  assert(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `stale:${owner}/${file}`);
  pins.push({ source: path.relative(root, source), dist: path.relative(root, dist), sourceSha: sha(fs.readFileSync(source)), distSha: sha(fs.readFileSync(dist)) });
  return require(dist);
}
function unused(name) { return new Proxy({}, { get(_target, key) { if (key === 'then' || typeof key === 'symbol' || /^onModule|^onApplication|^beforeApplication/.test(key)) return undefined; return () => { throw Error(`unused_fixture_leaf:${name}:${String(key)}`); }; } }); }
async function assertFree(port) { const server = net.createServer(); await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); }); await new Promise(ok => server.close(ok)); }
function exit(child) { return new Promise((ok, no) => { if (child.exitCode !== null || child.signalCode !== null) return ok(child.exitCode); child.once('error', no); child.once('exit', ok); }); }
function child(args, env, log) { const fd = fs.openSync(log, 'wx'); cleanup.push(() => fs.closeSync(fd)); const proc = spawn(process.execPath, args, { cwd: path.join(root, 'apps/web'), env, windowsHide: true, stdio: ['ignore', fd, fd] }); proc.on('error', e => proc.fixtureError = safeError(e)); cleanup.push(async () => { if (proc.exitCode === null && proc.signalCode === null) { const done = exit(proc); proc.kill(); await deadline(done, 'child_stop', 5000); } }); return proc; }
async function main() { try {
  const gatewayPort = 3001, runtimePort = await freePort(); await assertFree(gatewayPort);
  if (!process.argv.includes('--native-admit')) await assertFree(3100);
  proof.fixtureReceipt = pointer; proof.originalDB = fixture.sourceDb; proof.frozenPeriod = {from:fixture.from,to:fixture.to};
  proof.retainedRaceReceipt = 'A10-connected-native-race-resume-2026-10-04T02-48-49.725Z-1d3da3f3-bdbd-44f0-a7c0-555e145c24d3.json';
  proof.sourceFixBefore = 'A10-keyboard-fix-before/custody.json';
  proof.checks = []; proof.limitQualification = 'Native read owners with reused local synthetic human/controlled camera grants; no fresh IAM/Keycloak claim.';
  const checkpoint = () => fs.writeFileSync(prefix + '.json', JSON.stringify(proof, null, 2)); checkpoint();
  const build = path.join(root, 'apps/web/.next/BUILD_ID'); proof.buildId = fs.readFileSync(build, 'utf8').trim();
  assert(process.env.NAVIGATION_EXPECTED_BUILD_ID, 'Set the reviewed compiled Web BUILD_ID explicitly');
  assert.equal(proof.buildId, process.env.NAVIGATION_EXPECTED_BUILD_ID);
  const webFiles = ['app/[locale]/alerts/page.tsx', 'app/[locale]/analytics/page.tsx', 'i18n/messages/en.json', 'i18n/messages/ar.json'];
  for (const file of webFiles) assert(fs.statSync(build).mtimeMs >= fs.statSync(path.join(root, 'apps/web', file)).mtimeMs, `stale_web:${file}`);
  proof.hashes = { runner: sha(fs.readFileSync(__filename)), browser: sha(fs.readFileSync(path.join(__dirname, 'A10-keyboard-browser-tail.cjs'))), web: Object.fromEntries(webFiles.map(file => [file, sha(fs.readFileSync(path.join(root, 'apps/web', file)))])) };
  for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE|ALERTS_SERVICE)/.test(key) && /TOKEN|TLS|CERT|KEY/.test(key)) delete process.env[key];
  Object.assign(process.env, { NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: randomUUID(), INTERNAL_SERVICE_TLS_ENABLED: 'false', TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_HOST: '127.0.0.1', ANALYTICS_SERVICE_TLS_ENABLED: 'false', ALERTS_SERVICE_HOST: '127.0.0.1', ALERTS_SERVICE_TLS_ENABLED: 'false' });
  const connection = await deadline(mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 5000, maxPoolSize: 5, autoIndex:false, autoCreate:false }).asPromise(), 'mongo'); cleanup.push(() => connection.close());
  const {snapshot: a10Snapshot, raw: a10Raw} = require('./A10-isolated-fixture.cjs');
  const a10BeforeWhole = await a10Snapshot(connection);
  proof.wholeBeforeRaw = path.basename(prefix + '-before.ejson');
  fs.writeFileSync(prefix + '-before.ejson', a10Raw(a10BeforeWhole));
  proof.wholeBeforeSHA = sha(a10Raw(a10BeforeWhole)); checkpoint();
  const { MongoRuntimeConfigAuthorityStore } = product('runtime-config-controller', 'authority-store');
  const { RuntimeConfigController } = product('runtime-config-controller', 'controller');
  const { createHealthServer } = product('runtime-config-controller', 'health');
  const runtimeAuthority = new MongoRuntimeConfigAuthorityStore(connection.db); await runtimeAuthority.initialize();
  const runtimeController = new RuntimeConfigController(unused('Kubernetes mutation'), unused('Runtime topology mutation'), {}, undefined, runtimeAuthority);
  const runtimeToken = randomUUID(); process.env.RUNTIME_CONFIG_INTERNAL_TOKEN = runtimeToken; delete process.env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE;
  process.env.RUNTIME_CONFIG_OWNER_BASE_URL = `http://runtime-config-controller:${runtimePort}`;
  const runtime = createHealthServer({ startedAt: new Date().toISOString(), lastStatus: null, controller: runtimeController, internalToken: runtimeToken });
  await deadline(new Promise((ok, no) => { runtime.once('error', no); runtime.listen(runtimePort, '127.0.0.1', ok); }), 'runtime_policy_owner'); cleanup.push(() => new Promise(ok => runtime.close(ok)));
  const dns = require('node:dns'), originalLookup = dns.lookup, originalPromiseLookup = dns.promises.lookup;
  dns.lookup = function (hostname, options, callback) { if (hostname !== 'runtime-config-controller') return originalLookup.apply(this, arguments); if (typeof options === 'function') { callback = options; options = {}; } queueMicrotask(() => options?.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4)); };
  dns.promises.lookup = async (hostname, options) => hostname === 'runtime-config-controller' ? options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 } : originalPromiseLookup.call(dns.promises, hostname, options);
  cleanup.push(() => { dns.lookup = originalLookup; dns.promises.lookup = originalPromiseLookup; });
  const model = (owner, file, entity, name = `${owner}_${entity}`) => connection.model(name, product(owner, `models/${file}`)[entity.replace(/Entity$/, 'Schema')]);
  const m = {};
  for (const [key, file, entity] of [['sites', 'site.model', 'SiteEntity'], ['cameras', 'camera.model', 'CameraEntity'], ['agents', 'agent.model', 'AgentEntity'], ['zones', 'zone.model', 'ZoneEntity']]) m[key] = model('topology', file, entity);
  m.alerts = model('alerts', 'alert.model', 'AlertEntity'); m.incidents = model('alerts', 'alert-incident.model', 'AlertIncidentEntity'); m.types = model('alerts', 'alert-type.model', 'AlertTypeEntity');
  // Retained clone: no model/index/fixture initialization replay.
  const siteId = 'navigation-site', siteName = 'Owned navigation site', floorId = 'navigation-floor', floorName = 'Owned navigation floor', cameraId = 'navigation-video', registryId = 'navigation-registry', zoneId = 'navigation-zone';
  const type = 'navigation_owned_threshold', now = fixture.to;
  const before = { alerts: await m.alerts.find({ tenantId }).sort({ id: 1 }).lean(), incidents: await m.incidents.find({ tenantId }).sort({ id: 1 }).lean() };
  const { TopologyDomainService } = product('topology', 'domains/topology/topology.service'), { TopologyDomainController } = product('topology', 'domains/topology/topology.controller'), { HttpRpcExceptionFilter } = product('topology', 'http-rpc-exception.filter');
  const { CamerasService } = product('topology', 'services/cameras.service'), { SitesService } = product('topology', 'services/sites.service'), { AgentsService } = product('topology', 'services/agents.service'), { ZonesService } = product('topology', 'services/zones.service');
  const topologyIam = { resolveAllowedCameraIdsForPermission: async input => new Set(input.tenantId === tenantId && input.principalIds.includes('local-admin') ? [registryId, cameraId, fixture.inputs.camera.id, fixture.inputs.camera.cameraId] : []) };
  const topology = new TopologyDomainService(new AgentsService(m.agents, m.cameras, m.zones), new CamerasService(m.cameras), new SitesService(m.sites), new ZonesService(m.zones, m.cameras, unused('zone mutations')), undefined, undefined, undefined, topologyIam);
  const topoPort = await freePort(); process.env.TOPOLOGY_SERVICE_PORT = String(topoPort); const topo = await tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: topology }], topoPort, new HttpRpcExceptionFilter()); cleanup.push(() => topo.close());
  const { AppService } = product('alerts', 'app.service'), { AlertTypesService: NativeTypes } = product('alerts', 'services/alert-types.service'), { AlertsDomainService } = product('alerts', 'domains/alerts/alerts.service'), { AlertsDomainController } = product('alerts', 'domains/alerts/alerts.controller');
  const nativeTypes = new NativeTypes(m.types), alertOwner = new AppService(m.alerts, m.cameras, m.zones, m.agents, nativeTypes, { isEnabled: () => false }, unused('notifier'), unused('watchlist'), undefined, m.incidents);
  cleanup.push(() => alertOwner.topologyClient.close());
  const alerts = new AlertsDomainService(alertOwner, nativeTypes, unused('taxonomy mutations'), unused('routing mutations'), unused('delivery mutations'), undefined, undefined, m.alerts, m.types);
  const alertPort = await freePort(); process.env.ALERTS_SERVICE_PORT = String(alertPort); const alertApp = await tcpOwner([AlertsDomainController], [{ provide: AlertsDomainService, useValue: alerts }], alertPort, new HttpRpcExceptionFilter()); cleanup.push(() => alertApp.close());
  const a = {}; for (const [key, file, entity] of [['cameras', 'camera.model', 'CameraEntity'], ['agents', 'agent.model', 'AgentEntity'], ['heartbeats', 'heartbeat.model', 'HeartbeatEntity'], ['live', 'live-state.model', 'LiveStateEntity'], ['perimeters', 'perimeter.model', 'PerimeterEntity'], ['events', 'perimeter-event.model', 'PerimeterEventEntity'], ['lnpr', 'lnpr-event.model', 'LnprEventEntity'], ['visits', 'lpr-visit-session.model', 'LprVisitSessionEntity'], ['policies', 'lpr-vehicle-policy.model', 'LprVehiclePolicyEntity'], ['purposes', 'lpr-purpose.model', 'LprPurposeEntity']]) a[key] = model('analytics', file, entity);
  const { OperationalTelemetryService } = product('analytics', 'services/operational-telemetry.service'), { AnalyticsQueriesService } = product('analytics', 'services/analytics-queries.service'), { AnalyticsDomainService } = product('analytics', 'domains/analytics/analytics.service'), { AnalyticsCoreController } = product('analytics', 'domains/analytics-core/analytics-core.controller');
  const telemetry = new OperationalTelemetryService(a.cameras, a.agents, a.heartbeats, a.live, a.perimeters, a.events); cleanup.push(() => telemetry.topologyClient.close());
  const queries = new AnalyticsQueriesService(a.perimeters, a.events, m.alerts, m.agents, a.cameras, a.lnpr, a.visits, a.policies, a.purposes, unused('analytics mutations'));
  const analytics = new AnalyticsDomainService(queries, undefined, undefined, new (product('analytics', 'services/dashboard-read-model.service').DashboardReadModelService)(telemetry), telemetry);
  const analyticsPort = await freePort(); process.env.ANALYTICS_SERVICE_PORT = String(analyticsPort); const analyticsApp = await tcpOwner([AnalyticsCoreController], [{ provide: AnalyticsDomainService, useValue: analytics }], analyticsPort, new HttpRpcExceptionFilter()); cleanup.push(() => analyticsApp.close());
  const { PermissionsResolverService } = product('api-gateway', 'auth/permissions-resolver.service'), { RolesGuard } = product('api-gateway', 'auth/roles.guard'), { PermissionsGuard } = product('api-gateway', 'auth/permissions.guard');
  const permissions = ['dashboard.snapshots.read', 'dashboard.history.read', 'dashboard.events.read', 'alerts.alerts.read', 'alerts.stats.read', 'analytics.infrastructure.read', 'analytics.directory.read', 'analytics.history.read', 'camera.streams.read', 'camera.registry.read', 'topology.agents.read', 'topology.zones.read', 'topology.sites.read'];
  const grants = { resolvePermissions: async (tenant, kind, principal) => tenant === tenantId && kind === 'user' && principal === 'local-admin' ? permissions : [], resolveAllowedCameraIds: async (tenant, kind, principals) => tenant === tenantId && kind === 'user' && principals.includes('local-admin') ? [registryId, cameraId, fixture.inputs.camera.id, fixture.inputs.camera.cameraId] : [], hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
  const controllers = [], providers = [];
  for (const [file, name] of [['api/dashboard/dashboard', 'Dashboard'], ['api/alerts/alerts', 'Alerts'], ['api/analytics/analytics', 'Analytics'], ['api/agents/agents', 'Agents'], ['api/zones/zones', 'Zones'], ['api/sites/sites', 'Sites'], ['api/cameras/cameras', 'Cameras']]) { controllers.push(product('api-gateway', `${file}.controller`)[`${name}Controller`]); providers.push(product('api-gateway', `${file}.service`)[`${name}Service`]); }
  const cameraController = controllers.at(-1);
  for (const type of Reflect.getMetadata('design:paramtypes', cameraController).slice(1)) providers.push({ provide: type, useValue: unused(type.name) });
  const { AlertTypesService } = product('api-gateway', 'services/alert-types.service'); providers.push(AlertTypesService);
  const { LprAuthorityRoutingService } = product('api-gateway', 'api/lpr/lpr-authority-routing.service'); providers.push({ provide: LprAuthorityRoutingService, useValue: unused('LPR not permitted') });
  const { LiveService } = product('api-gateway', 'api/live/live.service'), { LiveController } = product('api-gateway', 'api/live/live.controller');
  const live = new LiveService(unused('RTSP auth'), grants); controllers.push(LiveController); providers.push({ provide: LiveService, useValue: live });
  for (const type of Reflect.getMetadata('design:paramtypes', LiveController).slice(1)) providers.push({ provide: type, useValue: unused(type.name) });
  for (const key of ['alertsClient', 'incidentsClient', 'topologyClient']) cleanup.push(() => live[key].close());
  const { AppI18nService } = product('api-gateway', 'i18n/app-i18n.service'), { RequestLanguageResolver } = product('api-gateway', 'i18n/request-language.resolver'), { ProblemDetailsFilter } = product('api-gateway', 'common/problem.filter');
  class FixtureGateway {} Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })], controllers, providers: [...providers, AppI18nService, { provide: PermissionsResolverService, useValue: grants }] })(FixtureGateway);
  const gateway = await NestFactory.create(FixtureGateway, { logger: false, abortOnError: false }); cleanup.push(() => gateway.close());
  for (const provider of providers.filter(value => typeof value === 'function')) { const value = gateway.get(provider); for (const key of ['alertsClient', 'alertsAuthorityClient', 'topologyClient', 'analyticsClient', 'dashboardClient']) if (value[key]?.close) cleanup.push(() => value[key].close()); }
  gateway.use((req, res, next) => { if (req.headers.authorization === 'Bearer local-e2e-access-token-admin') req.user = { sub: 'local-admin', tenantId, principalType: 'user', principalIds: ['local-admin'], roles: ['admin'], permissions: [], raw: {} }; if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) { proof.businessWrites++; return res.status(405).end(); } next(); });
  gateway.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), grants));
  const problemFilter = new ProblemDetailsFilter(gateway.get(AppI18nService));
  gateway.useGlobalFilters({ catch(error, host) { (proof.gatewayErrors ??= []).push({ ...safeError(error), frames: String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line)).slice(0, 5) }); return problemFilter.catch(error, host); } });
  await deadline(gateway.listen(gatewayPort, '127.0.0.1'), 'gateway'); const gatewayUrl = `http://127.0.0.1:${gatewayPort}`, webUrl = 'http://127.0.0.1:3100';

  proof.nativeAdmission = [];
  const periodQs = new URLSearchParams({from:String(fixture.from),to:String(fixture.to)});
  for (const scope of [{name:'all',agentId:undefined},{name:'quiet',agentId:fixture.inputs.floor.id}]) {
    const params = new URLSearchParams(periodQs); if(scope.agentId)params.set('agentId',scope.agentId);
    const route = '/api/analytics/infrastructure?' + params;
    const response = await fetch(gatewayUrl + route,{headers:{authorization:'Bearer local-e2e-access-token-admin'},signal:AbortSignal.timeout(10000)});
    const body = await response.json(); assert.equal(response.status,200,'native_infrastructure_200');
    const data = body.data ?? body.payload?.data ?? body.payload ?? body;
    const count = data.alertsByFloor.reduce((total,row)=>total+Number(row.count),0);
    proof.nativeAdmission.push({scope:scope.name,route,status:response.status,body,data,count}); checkpoint();
  }
  assert.equal(proof.nativeAdmission[0].count,26); assert.equal(proof.nativeAdmission[1].count,0);
  proof.checks.push({name:'actual-native-public-all26-versus-selected-quiet0-admission',pass:true}); checkpoint();
  if(process.argv.includes('--native-admit')) {proof.completed=true;proof.stage='native-admission-only';return;}

  const dnsLeaf = path.join(__dirname, '../notifications-ui/local-upstreams.cjs'); proof.hashes.dnsLeaf = sha(fs.readFileSync(dnsLeaf));
  const env = { ...process.env, NODE_ENV: 'production', API_BASE_CORE: gatewayUrl, API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', API_BASE_REPORTS: 'http://api-gateway-core:3001', APP_HOST: '127.0.0.1', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: webUrl, E2E_WEB_BASE_URL: webUrl };
  const web = child(['--require', dnsLeaf, require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }), 'start', '-p', '3100', '-H', '127.0.0.1'], env, prefix + '-web.log');
  let ready = false; const until = Date.now() + 45000; while (Date.now() < until) { if (web.fixtureError || web.exitCode !== null) throw Error('web_startup_failed'); try { if ((await fetch(webUrl + '/ar/analytics', { signal: AbortSignal.timeout(1000) })).status < 500) { ready = true; break; } } catch {} await new Promise(ok => setTimeout(ok, 250)); } assert(ready, 'web_startup_deadline');
  Object.assign(process.env, env);
  proof.stage = 'actual-http-bff-readiness'; checkpoint();
  require('ts-node').register({transpileOnly:true,compilerOptions:{module:'commonjs',moduleResolution:'node',jsx:'react-jsx',esModuleInterop:true}});
  require('tsconfig-paths').register({baseUrl:path.join(root,'apps/web'),paths:{'@/*':['./*']}});
  const localAuth = require(path.join(root,'apps/web/tests/e2e/helpers/local-auth.ts'));
  const {sessionToken} = await localAuth.createLocalSession('admin');
  proof.httpReadiness = [];
  for(const route of ['/api/auth/session','/web-api/iam/me','/web-api/legal/me','/web-api/analytics/infrastructure?'+periodQs+'&agentId='+fixture.inputs.floor.id]) {
    const response = await fetch(webUrl+route,{headers:{cookie:'next-auth.session-token='+sessionToken},signal:AbortSignal.timeout(10000)});
    const body = await response.json();
    assert.equal(response.status,200,'protected_http_readiness:'+route.split('?')[0]);
    if(route==='/api/auth/session')assert(body.user,'actual_local_session_authenticated');
    proof.httpReadiness.push({route,status:response.status,bodyKeys:Object.keys(body)});checkpoint();
  }
  proof.checks.push({name:'actual-http-session-iam-legal-protected-bff-readiness200-before-browser',pass:true});checkpoint();
  proof.stage = 'actual_browser'; await deadline(require('./A10-keyboard-browser-tail.cjs').run({ root, prefix, proof, tenantId, siteId, siteName, floorId, floorName, cameraId, type, now, webUrl, cleanup, fixture, checkpoint }), 'browser', 180000);
  const a10AfterWhole = await a10Snapshot(connection);
  proof.wholeAfterRaw = path.basename(prefix + '-after.ejson');
  fs.writeFileSync(prefix + '-after.ejson', a10Raw(a10AfterWhole));
  proof.wholeAfterSHA = sha(a10Raw(a10AfterWhole));
  assert.equal(a10Raw(a10AfterWhole), a10Raw(a10BeforeWhole));
  proof.checks.push({name:'whole-clone-browser-workflow-readonly-byte-exact',pass:true}); checkpoint();
  for (const pin of pins) { assert.equal(sha(fs.readFileSync(path.join(root, pin.source))), pin.sourceSha); assert.equal(sha(fs.readFileSync(path.join(root, pin.dist))), pin.distSha); }
  assert.equal(proof.businessWrites, 0); proof.completed = true;
} catch (error) { proof.error = safeError(error); process.exitCode = 1; } finally { for (const close of cleanup.reverse()) try { await deadline(Promise.resolve().then(close), 'cleanup', 10000); } catch (error) { (proof.cleanupErrors ??= []).push(safeError(error)); proof.completed = false; process.exitCode = 1; } proof.pins = pins; fs.writeFileSync(prefix + '.json', JSON.stringify(proof, null, 2), {}); console.log(JSON.stringify({ receipt: path.basename(prefix + '.json'), completed: proof.completed, stage: proof.stage, error: proof.error })); } }
main().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
