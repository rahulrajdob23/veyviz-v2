// Adapted from lp01-final-connected.cjs. Real native owners/Gateway; declared synthetic identity only.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), net = require('node:net');
const httpNode = require('node:http'), { randomUUID, createHash } = require('node:crypto'), { spawn } = require('node:child_process');
require('reflect-metadata');
const mongoose = require('mongoose'), { NestFactory, Reflector } = require('@nestjs/core'), { Module } = require('@nestjs/common');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices'), { firstValueFrom, timeout, throwError } = require('rxjs');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const root = process.cwd(), directory = __dirname, nativeOnly = process.argv.includes('--native-only'), directPins = [];
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function load(service, name) {
  const source = path.join(root, 'services', service, 'src', name + '.ts'), dist = source.replace(`${path.sep}src${path.sep}`, `${path.sep}dist${path.sep}`).replace(/\.ts$/, '.js');
  assert.ok(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, 'Stale ' + source);
  directPins.push({ source, dist, sourceHash: hash(source), distHash: hash(dist) }); return require(dist);
}
const { LprReadService } = load('lpr', 'domains/lpr-read.service'), { LprReadController } = load('lpr', 'domains/lpr-read.controller');
const { LprWriteController } = load('lpr', 'domains/lpr-write.controller'), { LprAuthorityService } = load('lpr', 'domains/lpr-authority.service');
const { LprOutboxService } = load('lpr', 'domains/lpr-outbox.service'), { LprOutboxEventSchema } = load('lpr', 'domains/lpr-outbox.schemas');
const { LprRecognitionMaterializer } = load('lpr', 'domains/lpr-recognition-materializer.service');
const { createLprLooseSchema, createLprLnprEventSchema } = load('lpr', 'domains/lpr-read.schemas');
const { LprWorkflowStore, LPR_OUTBOX_MODEL, LPR_READ_MODEL_MODEL, LprWorkflowOutboxSchema, LprReadModelProjectionSchema } = load('lpr', 'workflow/lpr-workflow.store');
const { TopologyDomainService } = load('topology', 'domains/topology/topology.service'), { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
const { CamerasService } = load('topology', 'services/cameras.service'), { SitesService } = load('topology', 'services/sites.service');
const { LprController } = load('api-gateway', 'api/lpr/lpr.controller'), { LprAuthorityRoutingService } = load('api-gateway', 'api/lpr/lpr-authority-routing.service');
const { AnalyticsController } = load('api-gateway', 'api/analytics/analytics.controller'), { AnalyticsService: AnalyticsProxy } = load('api-gateway', 'api/analytics/analytics.service');
const { InternalOrServiceClientMediaIngestGuard } = load('api-gateway', 'auth/internal-or-service-client-media-ingest.guard');
const { PermissionsResolverService } = load('api-gateway', 'auth/permissions-resolver.service'), { RolesGuard } = load('api-gateway', 'auth/roles.guard');
const { PermissionsGuard } = load('api-gateway', 'auth/permissions.guard'), { ProblemDetailsFilter } = load('api-gateway', 'common/problem.filter');
const { HttpRpcExceptionFilter } = load('lpr', 'http-rpc-exception.filter'), { AppI18nService } = load('api-gateway', 'i18n/app-i18n.service');
const { RequestLanguageResolver } = load('api-gateway', 'i18n/request-language.resolver');
const prefix = 'LP08-' + (nativeOnly ? 'native-admission-' : 'connected-') + new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID();
const receipt = path.join(directory, prefix + '.json'), apps = [], clients = [], children = [], logs = [], ownedPorts = [];
const proof = { startedAt: new Date().toISOString(), mode: nativeOnly ? 'native-admission-only' : 'connected-browser', completed: false,
  nativeProductResponsesFulfilled: false, checks: [], secondaryAttempts: [], relayRequests: [], limitations: [
    'Trusted synthetic Gateway principal and permission resolver plus native local Web JWE. No actual IAM/Keycloak family acceptance.',
    'Declared initial Topology site/camera fixture only. All recognition/decision outputs are native product writes; no manual visit/postcondition row edits.',
    'Real loopback relay interruption tests network refresh stale presentation, not business retention or late-processing stale state.',
    'Disabled secondary media dependencies fail explicitly. No escalation, real message, physical gate, or deployment claim.'] };
let connection, proxy, relay, control;
const save = () => fs.writeFileSync(receipt, JSON.stringify(proof, null, 2));
const phase = value => { proof.phase = value; save(); console.log('[LP08] ' + value); };
async function bounded(name, promise, ms = 15000) { let timer; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(name + ' deadline')), ms); })]); } finally { clearTimeout(timer); } }
async function reserve(port = 0) { const server = net.createServer(); await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); }); const value = server.address().port; await new Promise(ok => server.close(ok)); return value; }
async function listen(server, port) { await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); }); ownedPorts.push(server.address().port); }
async function close(server) { if (server?.listening) { server.closeAllConnections?.(); await bounded('owned HTTP close', new Promise(ok => server.close(ok))); } }
async function serve(controllers, providers) {
  class NativeModule {} Module({ controllers, providers })(NativeModule);
  const port = await reserve(), app = await NestFactory.createMicroservice(NativeModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false });
  apps.push(app); app.useGlobalFilters(new HttpRpcExceptionFilter()); await app.listen(); ownedPorts.push(port);
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } }); clients.push(client);
  return { client, port, rpc: (cmd, payload) => firstValueFrom(client.send({ cmd }, { ...payload, internalToken: process.env.INTERNAL_SERVICE_TOKEN }).pipe(timeout(10000))) };
}
async function snapshot(tag) {
  const collections = await connection.db.listCollections().toArray(), retained = {};
  for (const item of collections) retained[item.name] = await connection.collection(item.name).find({}).sort({ _id: 1 }).toArray();
  const file = path.join(directory, prefix + '-' + tag + '-whole-owner.json'); fs.writeFileSync(file, JSON.stringify(retained, null, 2));
  proof.snapshots ??= []; proof.snapshots.push({ tag, file, sha256: hash(file), counts: Object.fromEntries(Object.entries(retained).map(([name, rows]) => [name, rows.length])) }); save();
  return retained;
}
async function main() {
  process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false'; process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({ default: { topLevel: { lnpr: true, watchlist: false, operationsLedger: false } } });
  assert.equal(hash(path.join(root, 'apps/web/app/[locale]/lnpr/page.tsx')), '728d397002d7d89c99f8b47d1c66a7a4397a2ad2b7bbe8895a944a150905bc74');
  assert.equal(fs.readFileSync(path.join(root, 'apps/web/.next/BUILD_ID'), 'utf8').trim(), 'wDmce6NhWKfNMrf27dN2D');
  const retained = process.env.LP08_RETAINED_MANIFEST ? JSON.parse(fs.readFileSync(process.env.LP08_RETAINED_MANIFEST, 'utf8')) : null;
  if (retained) { assert.match(retained.dbName, /^workflow_lp08_[a-f0-9]{32}$/); assert.equal(retained.tenantId, 'workflow-lp08-' + retained.runId.slice(0, 12)); }
  const runId = retained?.runId ?? randomUUID().replaceAll('-', ''), tenantId = retained?.tenantId ?? 'workflow-lp08-' + runId.slice(0, 12), dbName = retained?.dbName ?? 'workflow_lp08_' + runId;
  Object.assign(proof, { runId, tenantId, dbName, buildId: 'wDmce6NhWKfNMrf27dN2D' });
  phase('native Mongo/index/Topology admission');
  connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const generic = name => connection.model(name, createLprLooseSchema(), name);
  const topologyFixture = name => connection.model(name, new mongoose.Schema({}, { strict: false, id: false, versionKey: false }), name);
  const visits = generic('lpr_visit_sessions'), policies = generic('lpr_vehicle_policies'), purposes = generic('lpr_purposes');
  const events = connection.model('lnpr_events', createLprLnprEventSchema(), 'lnpr_events'), cameras = topologyFixture('cameras'), sites = topologyFixture('sites');
  const outboxModel = connection.model('LprOutbox', LprOutboxEventSchema, 'lpr_outbox_events');
  const workflowOutbox = connection.model(LPR_OUTBOX_MODEL, LprWorkflowOutboxSchema), projections = connection.model(LPR_READ_MODEL_MODEL, LprReadModelProjectionSchema);
  await Promise.all([events.init(), outboxModel.init(), workflowOutbox.init(), projections.init()]);
  const siteId = 'lp08-site', cameraId = 'lp08-camera', floorId = 'lp08-floor';
  if (!retained) {
    await sites.create({ id: siteId, tenantId, name: 'LP08 owned site' });
    await cameras.create({ id: cameraId, cameraId, tenantId, siteId, site: siteId, agentId: floorId, name: 'LP08 owned gate camera', lnprEnabled: true });
  }
  const topology = await serve([TopologyDomainController], [{ provide: TopologyDomainService, useValue: new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites)) }]);
  process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topology.port); process.env.TOPOLOGY_SERVICE_TLS_ENABLED = 'false';
  const cameraReply = await topology.rpc('cameras.list', { tenantId, query: { page: 1, limit: 2, cameraRef: cameraId, agentId: floorId } });
  const siteReply = await topology.rpc('sites.list', { tenantId });
  assert.equal(cameraReply?.meta?.page, 1); assert.equal(cameraReply?.meta?.limit, 2);
  assert.equal(cameraReply?.data?.length, 1);
  assert.deepEqual({ id: cameraReply.data[0].id, cameraId: cameraReply.data[0].cameraId, tenantId: cameraReply.data[0].tenantId, siteId: cameraReply.data[0].siteId, agentId: cameraReply.data[0].agentId },
    { id: cameraId, cameraId, tenantId, siteId, agentId: floorId });
  assert.equal(siteReply?.data?.length, 1);
  assert.deepEqual(siteReply.data[0], { id: siteId, tenantId, name: 'LP08 owned site' });
  assert.equal(siteReply.data.some(site => site.id === cameraReply.data[0].siteId), true);
  proof.checks.push({ variant: 'actual native Topology camera/site identity and membership preflight', status: 'pass', camera: cameraReply.data[0], site: siteReply.data[0] }); save();
  const secondary = { send: command => { proof.secondaryAttempts.push({ command: command.cmd }); return throwError(() => Error('LP08 isolated secondary dependency unavailable')); } };
  const authority = new LprAuthorityService(visits, policies, purposes, secondary), materializer = new LprRecognitionMaterializer(events, visits, policies, topology.client);
  const workflow = new LprWorkflowStore(workflowOutbox, projections), read = new LprReadService(events, visits, policies, purposes, workflow, secondary, secondary, topology.client);
  const lpr = await serve([LprReadController, LprWriteController], [{ provide: LprReadService, useValue: read }, { provide: LprOutboxService, useValue: new LprOutboxService(outboxModel) }, { provide: LprAuthorityService, useValue: authority }, { provide: LprRecognitionMaterializer, useValue: materializer }]);
  process.env.LPR_SERVICE_HOST = '127.0.0.1'; process.env.LPR_SERVICE_PORT = String(lpr.port); process.env.LPR_SERVICE_TLS_ENABLED = 'false';
  const fixtures = retained?.fixtures ?? ['historical', 'empty', 'arabic'].map((variant, i) => ({ id: `lp08-${variant}-${runId}`, variant, plateText: `LP08${String(i + 1).padStart(3, '0')}`, ts: Date.now() - (i === 0 ? 90 * 60000 : 60000) }));
  for (const fixture of fixtures) {
    const input = { tenantId, sourceEventId: fixture.id, cameraId, registryId: cameraId, siteId, agentId: floorId, plateText: fixture.plateText, confidence: .98, direction: 'entry', ts: fixture.ts };
    const output = retained ? { retainedReadOnly: true } : await lpr.rpc('lpr.recognitions.ingest', input);
    if (!retained) assert.equal(output.materialized.materialized, true);
    const raw = await visits.findOne({ tenantId, id: fixture.id }).lean(); assert.equal(raw.entryAt, fixture.ts);
    if (!retained || fixture.variant === 'historical') assert.deepEqual(raw.operatorActions, []);
    const owner = await lpr.rpc('lpr.visit_session', { tenantId, id: fixture.id, allowedCameraIds: [cameraId] });
    proof.checks.push({ variant: fixture.variant + ' actual native recognition/create/read', status: 'pass', input, output, owner }); save();
  }
  await snapshot('post-native-recognition');
  const permissions = ['analytics.lnpr.read', 'lpr.policies.read', 'lpr.purposes.read', 'lpr.policies.write', 'lpr.visits.annotate', 'camera.streams.read', 'topology.agents.read'];
  const grants = { resolvePermissions: async () => permissions, resolveAllowedCameraIds: async () => [cameraId], hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
  process.env.ANALYTICS_SERVICE_HOST = '127.0.0.1'; process.env.ANALYTICS_SERVICE_PORT = String(await reserve()); process.env.ANALYTICS_SERVICE_TLS_ENABLED = 'false';
  process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(await reserve()); process.env.ALERTS_SERVICE_TLS_ENABLED = 'false';
  class GatewayModule {}
  Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })], controllers: [LprController, AnalyticsController], providers: [AppI18nService, AnalyticsProxy,
    { provide: LprAuthorityRoutingService, useValue: new LprAuthorityRoutingService(grants, lpr.client) }, { provide: PermissionsResolverService, useValue: grants }, InternalOrServiceClientMediaIngestGuard] })(GatewayModule);
  const gateway = await NestFactory.create(GatewayModule, { logger: false, abortOnError: false }); apps.push(gateway); proxy = gateway.get(AnalyticsProxy);
  gateway.use((req, _res, next) => { if (req.headers.authorization === 'Bearer local-e2e-access-token-admin') req.user = { sub: 'e2e-admin', tenantId, principalType: 'user', principalIds: ['e2e-admin'], roles: ['admin'], permissions: [], raw: {} }; next(); });
  gateway.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), grants)); gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
  gateway.use(async (req, res, next) => {
    if (req.method !== 'GET') return next();
    if (['/api/legal/me', '/api/iam/me'].includes(req.path)) {
      if (!req.user) return res.status(401).end();
      return res.json(req.path === '/api/legal/me' ? { productAccessAllowed: true, acceptedDocuments: [], missingDocuments: [], currentRequiredDocuments: [] } : { principalType: 'user', principalIds: ['e2e-admin'], roles: ['admin'], permissions, scopedPermissions: [] });
    }
    const cmd = { '/api/sites': 'sites.list', '/api/cameras': 'cameras.list', '/api/cameras/registry': 'cameras.list' }[req.path];
    if (!cmd) return next(); if (!req.user) return res.status(401).end();
    try { res.json(await topology.rpc(cmd, { tenantId, query: { page: 1, limit: 200 } })); } catch (error) { next(error); }
  });
  const gatewayPort = await reserve(); await gateway.listen(gatewayPort, '127.0.0.1'); ownedPorts.push(gatewayPort);
  const gatewayUrl = `http://127.0.0.1:${gatewayPort}`, arabic = 'تمت مراجعة دخول المركبة بحضور المشرف المسؤول. '.repeat(24).slice(0, 1000), alternateNote = 'LP08 separate decision notes; never approval note';
  async function request(method, endpoint, body, expected = 200) {
    const response = await fetch(gatewayUrl + endpoint, { method, headers: { authorization: 'Bearer local-e2e-access-token-admin', 'content-type': 'application/json', ...(method === 'POST' ? { 'idempotency-key': 'lp08-' + randomUUID() } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    const output = await response.json(); assert.equal(response.status, expected, JSON.stringify({ method, endpoint, output })); proof.checks.push({ variant: 'actual Gateway HTTP admission', method, endpoint, status: 'pass', httpStatus: response.status, ...(body ? { input: body } : {}), output }); save(); return output;
  }
  for (const endpoint of ['/api/analytics/lpr-visit-sessions?limit=100', '/api/analytics/lpr-visit-summary', '/api/analytics/lnpr-stats', '/api/lpr/vehicle-policies', '/api/lpr/purposes']) {
    const output = await request('GET', endpoint); if (endpoint.includes('visit-sessions')) assert.equal(output.data.length, 3); if (endpoint.includes('visit-summary')) assert.equal((output.data ?? output).totalVisits, 3);
  }
  if (nativeOnly) {
    phase('actual native empty/Arabic/different-notes decision admission');
    for (const [fixture, body] of [[fixtures[1], { decision: 'authorized_once', approvalNote: '' }], [fixtures[2], { decision: 'authorized_once', approvalNote: arabic }], [fixtures[1], { decision: 'authorized_once', approvalNote: '', notes: alternateNote }]]) await request('POST', '/api/lpr/visit-sessions/' + fixture.id + '/decision', body, 201);
    const emptyRaw = await visits.findOne({ tenantId, id: fixtures[1].id }).lean(), arabicRaw = await visits.findOne({ tenantId, id: fixtures[2].id }).lean();
    assert.equal(emptyRaw.operatorActions.length, 2); assert.equal(emptyRaw.operatorActions[0].approvalNote, undefined); assert.equal(emptyRaw.operatorActions[0].notes, undefined);
    assert.equal(emptyRaw.operatorActions[1].approvalNote, undefined); assert.equal(emptyRaw.operatorActions[1].notes, alternateNote);
    assert.equal(arabicRaw.operatorActions[0].approvalNote, arabic); assert.equal(arabicRaw.operatorActions[0].createdBySubject, 'e2e-admin');
    await request('POST', '/api/lpr/visit-sessions/' + fixtures[2].id + '/decision', { decision: 'authorized_once', approvalNote: arabic + 'ا' }, 400);
    assert.equal((await visits.findOne({ tenantId, id: fixtures[2].id }).lean()).operatorActions.length, 1);
    for (const fixture of fixtures) proof.checks.push({ variant: 'fresh owner detail after native admission', status: 'pass', owner: await lpr.rpc('lpr.visit_session', { tenantId, id: fixture.id, allowedCameraIds: [cameraId] }) });
    proof.completed = true; proof.status = 'native-admission-passed'; return;
  }
  assert.equal(process.env.LP08_FULL_BROWSER_GO, '1', 'Full browser must have explicit root GO');
  phase('transparent 3443 relay and owned control admission');
  relay = httpNode.createServer((req, res) => {
    const record = { method: req.method, path: req.url, startedAt: new Date().toISOString() }; proof.relayRequests.push(record);
    const upstream = httpNode.request(gatewayUrl + req.url, { method: req.method, headers: req.headers }, incoming => { record.status = incoming.statusCode; res.writeHead(incoming.statusCode, incoming.headers); incoming.pipe(res); });
    upstream.on('error', error => { record.error = error.code; res.destroy(error); }); req.pipe(upstream);
  });
  await listen(relay, 3443);
  control = httpNode.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.headers['x-lp08-control'] !== runId || !['/stop-relay', '/start-relay'].includes(req.url)) { res.writeHead(404).end(); return; }
    try { if (req.url === '/stop-relay') await close(relay); else if (!relay.listening) await listen(relay, 3443); proof.relayControls ??= []; proof.relayControls.push({ action: req.url, at: new Date().toISOString(), listening: relay.listening }); save(); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ listening: relay.listening })); } catch (error) { res.writeHead(500).end(error.name); }
  });
  await listen(control, 0); const webPort = await reserve(), webUrl = `http://127.0.0.1:${webPort}`, relayUrl = 'http://127.0.0.1:3443';
  const manifest = { runId, tenantId, dbName, fixtures, siteId, cameraId, floorId, gatewayUrl, relayUrl, webUrl, arabic, alternateNote, inspectionOnly: Boolean(retained), ownerPorts: { lpr: lpr.port }, controlUrl: `http://127.0.0.1:${control.address().port}` };
  const manifestFile = path.join(directory, prefix + '-manifest.json'); fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require=${path.join(directory, 'local-upstreams.cjs')}`.trim(), API_BASE_CORE: 'http://api-gateway-core:3443', API_BASE_ALERTS: 'http://api-gateway-alerts:3443', API_BASE_TOPOLOGY: 'http://api-gateway-core:3443', API_BASE_REPORTS: 'http://api-gateway-core:3443', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: webUrl, E2E_WEB_BASE_URL: webUrl, E2E_WEB_NO_SERVER: '1', LP08_MANIFEST: manifestFile, LP08_BROWSER_RECEIPT: path.join(directory, prefix + '-browser.json') };
  const start = (script, args, cwd, suffix, additions) => { const fd = fs.openSync(path.join(directory, prefix + suffix + '.log'), 'w'); logs.push(fd); const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...env, ...additions }, stdio: ['ignore', fd, fd], windowsHide: true }); children.push(child); return child; };
  const web = start(require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }), ['start', '-p', String(webPort), '-H', '127.0.0.1'], path.join(root, 'apps/web'), '-web', { NODE_ENV: 'production' }); ownedPorts.push(webPort);
  await bounded('compiled Web readiness', (async () => { for (;;) { if (web.exitCode !== null) throw Error('Owned Web exited'); try { const response = await fetch(webUrl + '/en/lnpr', { signal: AbortSignal.timeout(1000) }); if (response.status < 500) return; } catch {} await new Promise(ok => setTimeout(ok, 250)); } })(), 45000);
  const browser = start(path.join(directory, 'LP08-browser.cjs'), [], root, '-browser', { NODE_ENV: 'test' });
  const browserExit = await bounded('LP08 browser', new Promise((ok, fail) => { browser.once('error', fail); browser.once('exit', ok); }), 360000);
  proof.browser = JSON.parse(fs.readFileSync(env.LP08_BROWSER_RECEIPT, 'utf8')); assert.equal(browserExit, 0, 'First browser failure retained'); assert.equal(proof.browser.status, 'passed');
  proof.completed = true; proof.status = 'connected-browser-passed';
}
main().catch(error => { proof.status = 'failed'; proof.failure = { name: error.name, message: String(error.message).slice(0, 8000), stack: String(error.stack).split('\n').slice(0, 9) }; process.exitCode = 1; }).finally(async () => {
  try { if (connection?.readyState === 1) await snapshot(proof.completed ? 'final' : 'first-failure'); } catch (error) { proof.snapshotError = error.message; process.exitCode = 1; }
  for (const child of children.reverse()) if (child.exitCode === null && child.signalCode === null) { child.kill(); try { await bounded('owned child close', new Promise(ok => child.once('exit', ok)), 5000); } catch (error) { proof.cleanupError = error.message; process.exitCode = 1; } }
  await close(control); await close(relay); for (const fd of logs) fs.closeSync(fd);
  for (const client of clients.reverse()) client.close(); proxy?.alertsClient?.close(); proxy?.alertsAuthorityClient?.close(); for (const app of apps.reverse()) await app.close(); await connection?.close();
  proof.sourcePins = directPins; proof.sourceHashesStable = directPins.every(pin => hash(pin.source) === pin.sourceHash && hash(pin.dist) === pin.distHash);
  proof.graph = Object.keys(require.cache).filter(file => /[/\\](services|libs)[/\\].*[/\\]dist[/\\].*\.js$/.test(file)).sort().map(dist => { const source = dist.replace(/[/\\]dist[/\\]/, `${path.sep}src${path.sep}`).replace(/\.js$/, '.ts'); return { dist: path.relative(root, dist), distHash: hash(dist), source: fs.existsSync(source) ? path.relative(root, source) : null, sourceHash: fs.existsSync(source) ? hash(source) : null, fresh: fs.existsSync(source) ? fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs : null }; });
  proof.finishedAt = new Date().toISOString(); proof.ownedPorts = [...new Set(ownedPorts)]; proof.cleanup = 'Owned processes/servers/clients closed; isolated database retained'; save();
  console.log(JSON.stringify({ status: proof.status, completed: proof.completed, checks: proof.checks.length, graph: proof.graph.length, receipt }));
}).catch(error => { console.error(error.name + ': ' + error.message); process.exitCode = 1; });
