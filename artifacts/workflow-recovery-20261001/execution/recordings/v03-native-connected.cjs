// Isolated native Recordings/Topology/Mongo -> native Gateway -> current compiled Web.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto'), { spawn } = require('node:child_process');
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory, Reflector } = require('@nestjs/core'), { Module } = require('@nestjs/common');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices'), { firstValueFrom, timeout } = require('rxjs');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const root = process.cwd(), pins = [], apps = [], clients = [], connections = [], children = [], logs = [];
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function load(service, file) {
  const source = `services/${service}/src/${file}.ts`, dist = `services/${service}/dist/${file}.js`;
  assert.ok(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, 'Stale compiled source: ' + source);
  pins.push({ source, dist, sourceHash: hash(source), distHash: hash(dist) });
  return require(path.join(root, dist));
}
const { RecordingsService } = load('recordings', 'services/recordings.service');
const { RecordingsDomainService } = load('recordings', 'domains/recordings/recordings.service');
const { RecordingsDomainController } = load('recordings', 'domains/recordings/recordings.controller');
const { RecordingSchema } = load('recordings', 'models/recording.model');
const { StorageService } = load('recordings', 'services/storage.service');
const { RecordingsMediaOwnerService } = load('recordings', 'services/media-owner.service');
const { HttpRpcExceptionFilter } = load('recordings', 'http-rpc-exception.filter');
const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
const { CamerasService } = load('topology', 'services/cameras.service');
const { SitesService } = load('topology', 'services/sites.service');
const { AgentsService } = load('topology', 'services/agents.service');
const { ZonesService } = load('topology', 'services/zones.service');
const { RecordingsController } = load('api-gateway', 'api/recordings/recordings.controller');
const { RecordingsService: RecordingsProxy } = load('api-gateway', 'api/recordings/recordings.service');
const { PermissionsResolverService } = load('api-gateway', 'auth/permissions-resolver.service');
const { RolesGuard } = load('api-gateway', 'auth/roles.guard');
const { PermissionsGuard } = load('api-gateway', 'auth/permissions.guard');
const { ProblemDetailsFilter } = load('api-gateway', 'common/problem.filter');
const { AppI18nService } = load('api-gateway', 'i18n/app-i18n.service');
const { RequestLanguageResolver } = load('api-gateway', 'i18n/request-language.resolver');
function loadedPins() {
  const loaded = [];
  for (const absolute of Object.keys(require.cache)) {
    const dist = path.relative(root, absolute).replaceAll('\\', '/');
    if (!/^(services|libs)\/[^/]+\/dist\/.+\.js$/.test(dist)) continue;
    const source = dist.replace('/dist/', '/src/').replace(/\.js$/, '.ts');
    if (!fs.existsSync(source)) continue;
    assert.ok(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, 'Stale loaded dependency: ' + source);
    loaded.push({ source, dist, sourceHash: hash(source), distHash: hash(dist) });
  }
  return loaded;
}
const initialLoadedPins = loadedPins();
const webFiles = ['apps/web/app/[locale]/recordings/page.tsx', 'apps/web/hooks/use-mock-data.ts', 'apps/web/lib/recordings-query.ts', 'apps/web/app/web-api/[...path]/route.ts', 'apps/web/middleware.ts', 'apps/web/next.config.mjs', 'apps/web/.next/BUILD_ID', 'apps/web/.next/server/app/[locale]/recordings/page.js', 'apps/web/.next/server/app/web-api/[...path]/route.js'].filter(file => fs.existsSync(file));
const webHashes = Object.fromEntries(webFiles.map(file => [file, hash(file)]));
if (process.argv.includes('--prepare')) {
  console.log(JSON.stringify({ status: 'prepared-only', buildId: fs.existsSync('apps/web/.next/BUILD_ID') ? fs.readFileSync('apps/web/.next/BUILD_ID', 'utf8').trim() : null, directPairs: pins.length, loadedPairs: initialLoadedPins.length, driverHash: hash(__filename), browserHash: hash(path.join(__dirname, 'v03-native-browser.cjs')), frozenDriverHash: hash(path.join(__dirname, 'v03-deeplink-connected-browser.cjs')), pins, loadedPins: initialLoadedPins, webHashes }));
} else {
const runId = randomUUID(), prefix = 'v03-native-' + new Date().toISOString().replaceAll(':', '-') + '-' + runId;
const file = path.join(__dirname, prefix + '.json'), fixturePath = path.join(__dirname, prefix + '-fixture.json');
const dbName = 'workflow_v03_' + runId.replaceAll('-', ''), tenantId = 'workflow-v03-' + runId.slice(0, 12);
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const proof = { status: 'running', startedAt: new Date().toISOString(), tenantId, dbName, checks: [], limitations: [
  'Synthetic isolated initial native Topology and recording ingest inputs retained; no deployment or external messages.',
  'Human JWE E2E session and controlled Gateway identity/IAM grants are explicit seams. Real role/permission guards and DTOs remain active; existing separate native IAM authority proof is not repeated here.',
  'Native StorageService configured disabled for media reads. Exact drawer video src is an identity oracle only; no decoded playback, GCS, expiry or cross-entrypoint claim.',
  'Auxiliary inventory HTTP adapter returns only exact native Topology TCP results. Process-local DNS adapter changes resolution only.',
] };
async function bounded(name, promise, ms = 15000) { let timer; proof.stage = name; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(name + ' deadline')), ms); })]); } finally { clearTimeout(timer); } }
async function reserve(port = 0) { const s = net.createServer(); await new Promise((resolve, reject) => { s.once('error', reject); s.listen(port, '127.0.0.1', resolve); }); const p = s.address().port; await new Promise(resolve => s.close(resolve)); return p; }
async function connect() { const c = await mongoose.createConnection(uri, { dbName, serverSelectionTimeoutMS: 4000 }).asPromise(); connections.push(c); return c; }
async function serve(controller, provider, value) {
  class LocalModule {} Module({ controllers: [controller], providers: [{ provide: provider, useValue: value }] })(LocalModule);
  const port = await reserve(), app = await NestFactory.createMicroservice(LocalModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false }); apps.push(app);
  app.useGlobalFilters(new HttpRpcExceptionFilter()); await bounded(controller.name + ' listen', app.listen());
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } }); clients.push(client);
  return { client, port, rpc: (cmd, payload) => firstValueFrom(client.send({ cmd }, { ...payload, internalToken: process.env.INTERNAL_SERVICE_TOKEN }).pipe(timeout(5000))) };
}
function waitExit(child) { return new Promise((resolve, reject) => { if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode); child.once('error', reject); child.once('exit', resolve); }); }
async function main() {
  assert.equal(process.env.V03_PORT_LEASE, 'granted', 'Root must explicitly lease fixed Web/Gateway ports before execution');
  await reserve(3001); await reserve(3100);
  process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false'; process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
  process.env.GCS_RECORDINGS_BUCKET = 'v03-local-metadata';
  for (const key of ['INTERNAL_SERVICE_TOKEN_FILE', 'GCS_PROJECT_ID', 'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_CREDENTIALS_JSON', 'GCS_CREDENTIALS_FILE', 'GCS_PUBLIC_BASE_URL']) delete process.env[key];
  proof.buildId = fs.readFileSync('apps/web/.next/BUILD_ID', 'utf8').trim(); assert.equal(proof.buildId, '48f2KkSWM-nEEIJr7ygqm');
  const c = await connect(), generic = name => c.model(name, new mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), name);
  const cameras = generic('cameras'), sites = generic('sites'), agents = generic('agents'), zones = generic('zones');
  const cameraId = 'v03-camera-owned', siteId = 'v03-site-owned', floorId = 'v03-floor-owned', zoneId = 'v03-zone-owned';
  await sites.create({ id: siteId, tenantId, name: 'V03 isolated site' });
  await cameras.create({ id: cameraId, cameraId, tenantId, siteId, site: siteId, agentId: floorId, zoneId, name: 'V03 isolated camera', rtspUrl: 'rtsp://example.invalid/unused' });
  await agents.create({ id: floorId, tenantId, siteId, name: 'V03 isolated floor' });
  await zones.create({ id: zoneId, tenantId, floorId, name: 'V03 isolated zone', bounds: { x: 0, y: 0, width: 1, height: 1 } });
  const topology = await serve(TopologyDomainController, TopologyDomainService, new TopologyDomainService(new AgentsService(agents, cameras, zones), new CamerasService(cameras), new SitesService(sites), new ZonesService(zones, cameras, undefined)));
  process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topology.port); process.env.TOPOLOGY_SERVICE_TLS_ENABLED = 'false';
  const model = c.model('Recording', RecordingSchema); await model.createIndexes();
  const storage = new StorageService(), service = new RecordingsService(model, undefined, storage, new RecordingsMediaOwnerService(storage));
  const domain = new RecordingsDomainService(service, topology.client), recordings = await serve(RecordingsDomainController, RecordingsDomainService, domain);
  process.env.RECORDINGS_SERVICE_HOST = '127.0.0.1'; process.env.RECORDINGS_SERVICE_PORT = String(recordings.port); process.env.RECORDINGS_SERVICE_TLS_ENABLED = 'false';
  const start = Date.UTC(2026, 9, 1, 10), recordingId = 'v03-exact-' + runId;
  for (let i = 0; i <= 55; i++) {
    const id = i === 0 ? recordingId : 'v03-page-' + String(i).padStart(3, '0');
    const tStart = start + i * 10000, tEnd = tStart + 5000;
    const result = await recordings.rpc('recordings.ingest', { tenantId, body: { recordingId: id, camera: { id: cameraId, name: 'V03 isolated camera' }, site: { id: siteId }, floor: { id: floorId }, zone: { id: zoneId }, time: { start: tStart, end: tEnd }, media: { bucket: process.env.GCS_RECORDINGS_BUCKET, objectKey: `tenants/${tenantId}/recordings/${cameraId}/${id}/clip.mp4` } } });
    assert.equal(result.id, id);
  }
  proof.checks.push('56 isolated records persisted through native controller/domain/ingest/store with real Topology site-camera validation');
  const before = await model.find().sort({ id: 1 }).lean(), beforeHash = createHash('sha256').update(JSON.stringify(before)).digest('hex');
  const permissions = ['recording.files.read', 'camera.streams.read', 'topology.cameras.read', 'topology.agents.read', 'topology.zones.read', 'topology.sites.read'];
  const grants = { resolvePermissions: async () => permissions, resolveAllowedCameraIds: async (_tenant, _type, principals) => principals.includes('e2e-admin') ? [cameraId] : [], hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
  class GatewayModule {} Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })], controllers: [RecordingsController], providers: [RecordingsProxy, AppI18nService, { provide: PermissionsResolverService, useValue: grants }] })(GatewayModule);
  const gateway = await NestFactory.create(GatewayModule, { logger: false, abortOnError: false }); apps.push(gateway);
  gateway.use((req, _res, next) => { const principal = req.headers.authorization === 'Bearer local-e2e-access-token-admin' ? 'e2e-admin' : req.headers.authorization === 'Bearer local-v03-denied' ? 'e2e-denied' : null; if (principal) req.user = { sub: principal, tenantId, principalType: 'user', principalIds: [principal], roles: ['admin'], permissions: [], raw: {} }; next(); });
  gateway.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), grants));
  gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
  gateway.use(async (req, res, next) => {
    const commands = { '/api/sites': 'sites.list', '/api/cameras': 'cameras.list', '/api/cameras/registry': 'cameras.registry', '/api/agents': 'agents.list', '/api/zones': 'zones.list' };
    if (req.method !== 'GET' || !commands[req.path]) return next();
    if (!req.user) return res.status(401).end();
    try { res.json(await topology.rpc(commands[req.path], { tenantId, query: { page: 1, limit: 200 } })); } catch { res.status(503).json({ error: 'Native Topology unavailable' }); }
  });
  await bounded('Gateway listen', gateway.listen(3001, '127.0.0.1'));
  const headers = { authorization: 'Bearer local-e2e-access-token-admin' };
  const exact = await fetch(`http://127.0.0.1:3001/api/recordings/${recordingId}`, { headers }); assert.equal(exact.status, 200); assert.equal((await exact.json()).data.id, recordingId);
  const pageParams = `cameraId=${cameraId}&from=${start}&to=${start + 600000}&page=1&limit=50`;
  const listResponse = await fetch(`http://127.0.0.1:3001/api/recordings?${pageParams}`, { headers }); assert.equal(listResponse.status, 200);
  const list = await listResponse.json(); assert.equal(list.data.length, 50); assert.equal(list.meta.total, 56); assert.equal(list.data.some(row => row.id === recordingId), false);
  proof.ownerPreflight = { exactId: recordingId, firstPageIds: list.data.map(row => row.id), total: list.meta.total };
  proof.metadataDenials = [];
  for (const [name, deniedHeaders, status] of [['missing-human', {}, 401], ['unbound-human', { authorization: 'Bearer local-v03-denied' }, 404]]) {
    const denied = await fetch(`http://127.0.0.1:3001/api/recordings/${recordingId}`, { headers: deniedHeaders });
    assert.equal(denied.status, status); proof.metadataDenials.push({ name, status, body: await denied.json() });
  }
  assert.equal(createHash('sha256').update(JSON.stringify(await model.find().sort({ id: 1 }).lean())).digest('hex'), beforeHash);
  proof.checks.push('Native Gateway401 and exact owner scoped404 leave all56 records unchanged');
  const fixture = { runId, tenantId, dbName, recordingId, cameraId, siteId, floorId, zoneId, tStart: start, tEnd: start + 5000, filterFrom: start - 60000, filterTo: start - 10000, pageFrom: start, pageTo: start + 600000 };
  fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2), { flag: 'wx' });
  const browserReceipt = path.join(__dirname, prefix + '-browser.json');
  const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require=${path.join(root, 'artifacts/workflow-recovery-20261001/execution/lpr-watchlist/local-upstreams.cjs')}`.trim(), APP_HOST: '127.0.0.1', API_BASE_CORE: 'http://127.0.0.1:3001', API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: 'http://127.0.0.1:3100', V03_BASE_URL: 'http://127.0.0.1:3100', V03_FIXTURE_PATH: fixturePath, V03_RECEIPT_PATH: browserReceipt };
  function launch(script, args, suffix, cwd, nodeEnv) { const fd = fs.openSync(path.join(__dirname, prefix + suffix), 'wx'); logs.push(fd); const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...env, NODE_ENV: nodeEnv }, stdio: ['ignore', fd, fd], windowsHide: true }); children.push(child); return child; }
  const web = launch(require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }), ['start', '-p', '3100', '-H', '127.0.0.1'], '-web.log', path.join(root, 'apps/web'), 'production');
  let ready = false; const deadline = Date.now() + 45000;
  while (Date.now() < deadline) { if (web.exitCode !== null) throw Error('Compiled Web exited'); try { const response = await fetch(env.V03_BASE_URL + '/en/recordings', { signal: AbortSignal.timeout(1000) }); if (response.status < 500) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 250)); }
  assert.ok(ready, 'Compiled Web startup deadline');
  const browser = launch(path.join(__dirname, 'v03-native-browser.cjs'), [], '-browser.log', root, 'test');
  assert.equal(await bounded('V03 browser matrix', waitExit(browser), 180000), 0, 'Preserve browser failure receipt/log');
  proof.browser = JSON.parse(fs.readFileSync(browserReceipt, 'utf8')); assert.equal(proof.browser.status, 'passed'); assert.equal(proof.browser.variants.length, 2);
  const cold = await connect(), coldModel = cold.model('Recording', RecordingSchema), coldStorage = new StorageService();
  const coldService = new RecordingsService(coldModel, undefined, coldStorage, new RecordingsMediaOwnerService(coldStorage));
  const coldRecord = await coldService.get(recordingId, tenantId, [cameraId]); assert.deepEqual([coldRecord.data.id, coldRecord.data.cameraId, coldRecord.data.tStart, coldRecord.data.tEnd], [recordingId, cameraId, fixture.tStart, fixture.tEnd]);
  proof.coldOwnerRead = coldRecord.data;
  proof.afterRowsHash = createHash('sha256').update(JSON.stringify(await coldModel.find().sort({ id: 1 }).lean())).digest('hex'); assert.equal(proof.afterRowsHash, beforeHash);
  proof.beforeRowsHash = beforeHash; proof.checks.push('Both browser variants pass; independent cold native owner and Mongo rows retain exact IDs/scope and all56 rows unchanged');
  proof.status = 'passed';
}
main().catch(error => { proof.status = 'failed'; proof.failure = { stage: proof.stage, name: error.name, message: String(error.message).slice(0, 700), stack: String(error.stack).split('\n').slice(0, 5) }; process.exitCode = 1; }).finally(async () => {
  for (const child of children.reverse()) if (child.exitCode === null && child.signalCode === null) { const closed = waitExit(child); child.kill(); await bounded('owned child cleanup', closed, 5000).catch(() => { process.exitCode = 1; }); }
  for (const fd of logs) fs.closeSync(fd);
  for (const client of clients.reverse()) await Promise.resolve(client.close()).catch(() => {});
  for (const app of apps.reverse()) await app.close().catch(() => { process.exitCode = 1; });
  for (const c of connections.reverse()) if (c.readyState) await c.close();
  proof.pins = pins; proof.loadedPins = initialLoadedPins; proof.webHashes = webHashes; proof.sourceHashesStable = [...pins, ...initialLoadedPins].every(p => hash(p.source) === p.sourceHash && hash(p.dist) === p.distHash) && Object.entries(webHashes).every(([file, value]) => hash(file) === value);
  proof.driverHash = hash(__filename); proof.browserHash = hash(path.join(__dirname, 'v03-native-browser.cjs'));
  proof.frozenDriverHash = hash(path.join(__dirname, 'v03-deeplink-connected-browser.cjs'));
  proof.cleanup = 'Only owned children, native apps, clients and connections closed; isolated dataset retained';
  proof.finishedAt = new Date().toISOString(); if (!proof.sourceHashesStable) { proof.status = 'failed-source-change'; process.exitCode = 1; }
  fs.writeFileSync(file, JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' }); console.log(JSON.stringify({ status: proof.status, receipt: file, checks: proof.checks.length }));
});
}
