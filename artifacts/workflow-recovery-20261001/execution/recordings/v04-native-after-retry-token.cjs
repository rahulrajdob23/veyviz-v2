// Isolated native Recordings/Topology/Mongo -> native Gateway -> current compiled Web.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), assert = require('node:assert/strict');
const { randomUUID, createHash, generateKeyPairSync } = require('node:crypto'), { spawn } = require('node:child_process');
const http = require('node:http'), { Storage } = require('@google-cloud/storage');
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
const { MediaController } = load('api-gateway', 'api/media/media.controller');
const { MediaService } = load('api-gateway', 'api/media/media.service');
const { StorageService: GatewayStorage } = load('api-gateway', 'services/storage.service');
const { InternalOrServiceClientMediaIngestGuard } = load('api-gateway', 'auth/internal-or-service-client-media-ingest.guard');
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
  console.log(JSON.stringify({ status: 'prepared-only', buildId: fs.existsSync('apps/web/.next/BUILD_ID') ? fs.readFileSync('apps/web/.next/BUILD_ID', 'utf8').trim() : null, directPairs: pins.length, loadedPairs: initialLoadedPins.length, driverHash: hash(__filename), browserHash: hash(path.join(__dirname, 'v04-retry-token-browser.cjs')), frozenDriverHash: hash(path.join(__dirname, 'v03-deeplink-connected-browser.cjs')), pins, loadedPins: initialLoadedPins, webHashes }));
} else {
const runId = randomUUID(), prefix = 'v04-native-' + new Date().toISOString().replaceAll(':', '-') + '-' + runId;
const file = path.join(__dirname, prefix + '.json'), fixturePath = path.join(__dirname, prefix + '-fixture.json');
const dbName = 'workflow_v04_' + runId.replaceAll('-', ''), tenantId = 'workflow-v04-' + runId.slice(0, 12);
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const proof = { status: 'running', startedAt: new Date().toISOString(), tenantId, dbName, checks: [], limitations: [
  'Synthetic isolated initial native Topology and recording ingest inputs retained; no deployment or external messages.',
  'Human JWE E2E session and controlled Gateway identity/IAM grants are explicit seams. Real role/permission guards and DTOs remain active; existing separate native IAM authority proof is not repeated here.',
  'Native Recordings/Gateway StorageService and installed Google SDK use a capped loopback external-object fault transport with ephemeral credentials in memory; actual browser decodes owned synthetic clip. No GCS/staging authorization claim.',
  'Auxiliary inventory HTTP adapter returns only exact native Topology TCP results. Process-local DNS adapter changes resolution only.',
] };
const objects = new Map(), objectRequests = [], modes = new Map(); let storageEndpoint, mediaProxy, recordingRuntime;
const goodClip = fs.readFileSync(path.join(root, 'artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4'));
assert.equal(createHash('sha256').update(goodClip).digest('hex'), 'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f');
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const credentials = { client_email: 'v04-fixture@fixture.invalid', private_key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
function attachSdk(storage) { storage.storageClient = new Storage({ projectId: 'v04-local', apiEndpoint: storageEndpoint, credentials, retryOptions: { autoRetry: false, maxRetries: 0 } }); return storage; }
async function objectTransport() {
  const server = http.createServer((req, res) => {
    if (objectRequests.length >= 200) { res.writeHead(429); return res.end(); }
    const url = new URL(req.url, 'http://fixture.invalid'), prefix = `/storage/v1/b/${process.env.GCS_RECORDINGS_BUCKET}/o/`, downloadPrefix = `/download/storage/v1/b/${process.env.GCS_RECORDINGS_BUCKET}/o/`;
    const decoded = decodeURIComponent(url.pathname), key = decoded.startsWith(downloadPrefix) ? decoded.slice(downloadPrefix.length) : decoded.startsWith(prefix) ? decoded.slice(prefix.length) : null;
    const media = url.searchParams.get('alt') === 'media' || decoded.startsWith(downloadPrefix), object = objects.get(key), mode = modes.get(object?.id) ?? 'healthy';
    objectRequests.push({ method: req.method, id: object?.id ?? null, media, mode, range: req.headers.range ?? null });
    if (req.method !== 'GET' || !object) { res.writeHead(403); return res.end(); }
    if (mode === 'missing') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 404, message: 'Owned external object missing' } })); }
    if (mode === 'network') { res.writeHead(503, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 503, message: 'Owned external storage unavailable' } })); }
    const bytes = mode === 'corrupt' ? Buffer.from('synthetic corrupt media bytes without an MP4 container') : goodClip;
    if (!media) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ name: key, bucket: process.env.GCS_RECORDINGS_BUCKET, size: String(bytes.length), contentType: 'video/mp4', generation: '1' })); }
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ''); const start = match ? Number(match[1]) : 0, end = match && match[2] ? Math.min(bytes.length - 1, Number(match[2])) : bytes.length - 1;
    if (start > end || start >= bytes.length) { res.writeHead(416, { 'content-range': `bytes */${bytes.length}` }); return res.end(); }
    res.writeHead(match ? 206 : 200, { 'content-type': 'video/mp4', 'content-length': String(end - start + 1), 'accept-ranges': 'bytes', ...(match ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}) }); res.end(bytes.subarray(start, end + 1));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); storageEndpoint = 'http://127.0.0.1:' + server.address().port;
  apps.push({ close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) });
}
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
  const ownerOnly = process.env.V04_OWNER_ONLY === '1';
  if (!ownerOnly) { assert.equal(process.env.V04_PORT_LEASE, 'granted', 'Root must explicitly lease fixed Web/Gateway ports before execution'); await reserve(3001); await reserve(3100); }
  const gatewayPort = ownerOnly ? await reserve() : 3001, gatewayBase = 'http://127.0.0.1:' + gatewayPort;
  process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false'; process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
  process.env.GCS_RECORDINGS_BUCKET = 'v04-local-media'; process.env.GCS_PROJECT_ID = 'v04-local'; process.env.GCS_PUBLIC_READ = 'false';
  for (const key of ['INTERNAL_SERVICE_TOKEN_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_CREDENTIALS_JSON', 'GCS_CREDENTIALS_FILE', 'GCS_PUBLIC_BASE_URL']) delete process.env[key];
  await objectTransport();
  proof.buildId = fs.readFileSync('apps/web/.next/BUILD_ID', 'utf8').trim(); assert.equal(proof.buildId, '-oW3H-uCw6mzCXppHKb4F'); assert.equal(hash('apps/web/app/[locale]/recordings/page.tsx'), 'c7f88a561bd4805f57b4807549b80326c15d09a7f0a58d956bf4ca752f4eb34c', 'Only the reviewed Recordings source may run');
  const c = await connect(), generic = name => c.model(name, new mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), name);
  const cameras = generic('cameras'), sites = generic('sites'), agents = generic('agents'), zones = generic('zones');
  const cameraId = 'v04-camera-owned', siteId = 'v04-site-owned', floorId = 'v04-floor-owned', zoneId = 'v04-zone-owned';
  await sites.create({ id: siteId, tenantId, name: 'V04 isolated site' });
  await cameras.create({ id: cameraId, cameraId, tenantId, siteId, site: siteId, agentId: floorId, zoneId, name: 'V04 isolated camera', rtspUrl: 'rtsp://example.invalid/unused' });
  await agents.create({ id: floorId, tenantId, siteId, name: 'V04 isolated floor' });
  await zones.create({ id: zoneId, tenantId, floorId, name: 'V04 isolated zone', bounds: { x: 0, y: 0, width: 1, height: 1 } });
  const topology = await serve(TopologyDomainController, TopologyDomainService, new TopologyDomainService(new AgentsService(agents, cameras, zones), new CamerasService(cameras), new SitesService(sites), new ZonesService(zones, cameras, undefined)));
  process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topology.port); process.env.TOPOLOGY_SERVICE_TLS_ENABLED = 'false';
  const model = c.model('Recording', RecordingSchema); await model.createIndexes();
  const storage = attachSdk(new StorageService()), service = new RecordingsService(model, undefined, storage, new RecordingsMediaOwnerService(storage));
  const domain = new RecordingsDomainService(service, topology.client), recordings = await serve(RecordingsDomainController, RecordingsDomainService, domain);
  process.env.RECORDINGS_SERVICE_HOST = '127.0.0.1'; process.env.RECORDINGS_SERVICE_PORT = String(recordings.port); process.env.RECORDINGS_SERVICE_TLS_ENABLED = 'false';
  const start = Date.UTC(2026, 9, 1, 10), cases = ['pending', 'missing', 'corrupt', 'network'].map(kind => ({ kind, id: `v04-${kind}-${runId}` })), recordingId = cases[1].id;
  async function ingest(id) {
    const objectKey = `tenants/${tenantId}/recordings/${cameraId}/${id}/clip.mp4`; objects.set(objectKey, { id });
    const result = await recordings.rpc('recordings.ingest', { tenantId, body: { recordingId: id, camera: { id: cameraId, name: 'V04 isolated camera' }, site: { id: siteId }, floor: { id: floorId }, zone: { id: zoneId }, time: { start, end: start + 60000 }, media: { bucket: process.env.GCS_RECORDINGS_BUCKET, objectKey } } }); assert.equal(result.id, id);
  }
  for (const entry of cases.slice(1)) { await ingest(entry.id); modes.set(entry.id, entry.kind); }
  recordingRuntime = { ingest };
  const partial = await recordings.rpc('recordings.report_summary', { tenantId, siteId, cameraIds: [cameraId], allowedCameraIds: [cameraId], from: start, to: start + 120000 });
  assert.equal(partial.indexed.completeness, 'partial'); assert.equal(partial.indexed.segments, 3); assert.equal(partial.playback.completeness, 'unavailable'); assert.equal(partial.mediaAvailable.missingSegments, 1); assert.equal(partial.mediaAvailable.unknownSegments, 1);
  proof.partialOwnerSummary = partial;
  proof.checks.push('Native partial retained index and missing/unknown media evidence remain explicit, no Available or decoded claim');
  const before = await model.find().sort({ id: 1 }).lean(), beforeHash = createHash('sha256').update(JSON.stringify(before)).digest('hex');
  const permissions = ['recording.files.read', 'recording.signed_urls.export', 'camera.streams.read', 'topology.cameras.read', 'topology.agents.read', 'topology.zones.read', 'topology.sites.read'];
  const grants = { resolvePermissions: async () => permissions, resolveAllowedCameraIds: async (_tenant, _type, principals) => principals.includes('e2e-admin') ? [cameraId] : [], hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
  for (const name of ['ALERTS', 'LPR']) { process.env[name + '_SERVICE_HOST'] = '127.0.0.1'; process.env[name + '_SERVICE_PORT'] = String(await reserve()); process.env[name + '_SERVICE_TLS_ENABLED'] = 'false'; }
  const gatewayStorage = attachSdk(new GatewayStorage());
  class GatewayModule {} Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })], controllers: [RecordingsController, MediaController], providers: [RecordingsProxy, MediaService, InternalOrServiceClientMediaIngestGuard, AppI18nService, { provide: GatewayStorage, useValue: gatewayStorage }, { provide: PermissionsResolverService, useValue: grants }] })(GatewayModule);
  const gateway = await NestFactory.create(GatewayModule, { logger: false, abortOnError: false }); apps.push(gateway); mediaProxy = gateway.get(MediaService);
  gateway.use((req, _res, next) => { const principal = req.headers.authorization === 'Bearer local-e2e-access-token-admin' ? 'e2e-admin' : req.headers.authorization === 'Bearer local-v04-denied' ? 'e2e-denied' : null; if (principal) req.user = { sub: principal, tenantId, principalType: 'user', principalIds: [principal], roles: ['admin'], permissions: [], raw: {} }; next(); });
  gateway.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), grants));
  gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
  gateway.use(async (req, res, next) => {
    const commands = { '/api/sites': 'sites.list', '/api/cameras': 'cameras.list', '/api/cameras/registry': 'cameras.registry', '/api/agents': 'agents.list', '/api/zones': 'zones.list' };
    if (req.method !== 'GET' || !commands[req.path]) return next();
    if (!req.user) return res.status(401).end();
    try { res.json(await topology.rpc(commands[req.path], { tenantId, query: { page: 1, limit: 200 } })); } catch { res.status(503).json({ error: 'Native Topology unavailable' }); }
  });
  await bounded('Gateway listen', gateway.listen(gatewayPort, '127.0.0.1'));
  const headers = { authorization: 'Bearer local-e2e-access-token-admin' };
  const exact = await fetch(`${gatewayBase}/api/recordings/${recordingId}`, { headers }); assert.equal(exact.status, 200); assert.equal((await exact.json()).data.id, recordingId);
  const pageParams = `cameraId=${cameraId}&from=${start - 60000}&to=${start - 10000}&page=1&limit=50`;
  const listResponse = await fetch(`${gatewayBase}/api/recordings?${pageParams}`, { headers }); assert.equal(listResponse.status, 200);
  const list = await listResponse.json(); assert.equal(list.data.length, 0); assert.equal(list.meta.total, 0); assert.equal(list.data.some(row => row.id === recordingId), false);
  proof.ownerPreflight = { exactId: recordingId, firstPageIds: list.data.map(row => row.id), total: list.meta.total };
  proof.metadataDenials = [];
  for (const [name, deniedHeaders, status] of [['missing-human', {}, 401], ['unbound-human', { authorization: 'Bearer local-v04-denied' }, 404]]) {
    const denied = await fetch(`${gatewayBase}/api/recordings/${recordingId}`, { headers: deniedHeaders });
    assert.equal(denied.status, status); proof.metadataDenials.push({ name, status, body: await denied.json() });
  }
  assert.equal(createHash('sha256').update(JSON.stringify(await model.find().sort({ id: 1 }).lean())).digest('hex'), beforeHash);
  proof.checks.push('Native Gateway401 and exact owner scoped404 leave initial recording rows unchanged');
  proof.nativeMediaPreflight = [];
  for (const entry of cases.slice(1)) {
    const response = await fetch(`${gatewayBase}/api/media/recordings/${entry.id}/clip`, { headers: { ...headers, range: 'bytes=0-31' }, signal: AbortSignal.timeout(5000) });
    // Actual Google SDK503 maps through the current native problem filter to500.
    const expected = entry.kind === 'missing' ? 404 : entry.kind === 'corrupt' ? 206 : 500;
    const body = Buffer.from(await response.arrayBuffer());
    proof.nativeMediaPreflight.push({ kind: entry.kind, id: entry.id, status: response.status, bytes: body.length, ...(response.status >= 400 ? { body: JSON.parse(body.toString()) } : {}) }); assert.equal(response.status, expected);
    if (entry.kind === 'corrupt') assert.equal(body.toString(), 'synthetic corrupt media bytes wi');
  }
  if (ownerOnly) { assert.equal(createHash('sha256').update(JSON.stringify(await model.find().sort({ id: 1 }).lean())).digest('hex'), beforeHash); proof.status = 'passed-native-only'; proof.beforeRowsHash = beforeHash; return; }
  const control = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local.invalid'), entry = cases.find(entry => entry.id === url.searchParams.get('id'));
      if (req.method !== 'POST' || !entry || url.pathname !== '/owned-input') { res.writeHead(403); return res.end(); }
      if (entry.kind === 'pending' && !(await model.exists({ id: entry.id, tenantId }))) await recordingRuntime.ingest(entry.id);
      modes.set(entry.id, 'healthy'); res.writeHead(204); res.end();
    } catch { res.writeHead(500); res.end(); }
  });
  await new Promise(resolve => control.listen(0, '127.0.0.1', resolve)); apps.push({ close: () => new Promise(resolve => { control.closeAllConnections(); control.close(resolve); }) });
  const fixture = { runId, tenantId, dbName, recordingId, cameraId, siteId, floorId, zoneId, cases, controlUrl: 'http://127.0.0.1:' + control.address().port, tStart: start, tEnd: start + 60000, filterFrom: start - 60000, filterTo: start - 10000 };
  fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2), { flag: 'wx' });
  const browserReceipt = path.join(__dirname, prefix + '-browser.json');
  const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require=${path.join(root, 'artifacts/workflow-recovery-20261001/execution/lpr-watchlist/local-upstreams.cjs')}`.trim(), APP_HOST: '127.0.0.1', API_BASE_CORE: 'http://127.0.0.1:3001', API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: 'http://127.0.0.1:3100', V04_BASE_URL: 'http://127.0.0.1:3100', V04_FIXTURE_PATH: fixturePath, V04_RECEIPT_PATH: browserReceipt };
  function launch(script, args, suffix, cwd, nodeEnv) { const fd = fs.openSync(path.join(__dirname, prefix + suffix), 'wx'); logs.push(fd); const child = spawn(process.execPath, [script, ...args], { cwd, env: { ...env, NODE_ENV: nodeEnv }, stdio: ['ignore', fd, fd], windowsHide: true }); children.push(child); return child; }
  const web = launch(require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }), ['start', '-p', '3100', '-H', '127.0.0.1'], '-web.log', path.join(root, 'apps/web'), 'production');
  let ready = false; const deadline = Date.now() + 45000;
  while (Date.now() < deadline) { if (web.exitCode !== null) throw Error('Compiled Web exited'); try { const response = await fetch(env.V04_BASE_URL + '/en/recordings', { signal: AbortSignal.timeout(1000) }); if (response.status < 500) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 250)); }
  assert.ok(ready, 'Compiled Web startup deadline');
  const browser = launch(path.join(__dirname, 'v04-retry-token-browser.cjs'), [], '-browser.log', root, 'test');
  proof.browserExit = await bounded('V04 browser matrix', waitExit(browser), 180000);
  proof.browser = JSON.parse(fs.readFileSync(browserReceipt, 'utf8'));
  const cold = await connect(), coldModel = cold.model('Recording', RecordingSchema), coldStorage = new StorageService();
  const coldService = new RecordingsService(coldModel, undefined, coldStorage, new RecordingsMediaOwnerService(coldStorage));
  const coldRecord = await coldService.get(recordingId, tenantId, [cameraId]); assert.deepEqual([coldRecord.data.id, coldRecord.data.cameraId, coldRecord.data.tStart, coldRecord.data.tEnd], [recordingId, cameraId, fixture.tStart, fixture.tEnd]);
  proof.coldOwnerRead = coldRecord.data;
  const coldOriginalRows = await coldModel.find({ id: { $ne: cases[0].id } }).sort({ id: 1 }).lean();
  proof.afterRowsHash = createHash('sha256').update(JSON.stringify(coldOriginalRows)).digest('hex'); assert.equal(proof.afterRowsHash, beforeHash); assert.equal(await coldModel.countDocuments(), 4);
  const pending = await coldService.get(cases[0].id, tenantId, [cameraId]); assert.equal(pending.data.id, cases[0].id); proof.pendingColdRead = pending.data;
  proof.beforeRowsHash = beforeHash; proof.checks.push('Independent cold native owner retains all3 original rows exactly and one supported pending ingest; recovery selects same IDs');
  proof.status = proof.browserExit === 0 && proof.browser.status === 'passed' ? 'passed' : 'failed-browser-oracle'; if (proof.status !== 'passed') process.exitCode = 1;
}
main().catch(error => { proof.status = 'failed'; proof.failure = { stage: proof.stage, name: error.name, message: String(error.message).slice(0, 700), stack: String(error.stack).split('\n').slice(0, 5) }; process.exitCode = 1; }).finally(async () => {
  for (const child of children.reverse()) if (child.exitCode === null && child.signalCode === null) { const closed = waitExit(child); child.kill(); await bounded('owned child cleanup', closed, 5000).catch(() => { process.exitCode = 1; }); }
  for (const fd of logs) fs.closeSync(fd);
  for (const client of clients.reverse()) await Promise.resolve(client.close()).catch(() => {});
  for (const name of ['recordingsClient', 'alertsClient', 'lprClient']) mediaProxy?.[name]?.close();
  for (const app of apps.reverse()) await app.close().catch(() => { process.exitCode = 1; });
  for (const c of connections.reverse()) if (c.readyState) await c.close();
  proof.pins = pins; proof.loadedPins = initialLoadedPins; proof.webHashes = webHashes; proof.sourceHashesStable = [...pins, ...initialLoadedPins].every(p => hash(p.source) === p.sourceHash && hash(p.dist) === p.distHash) && Object.entries(webHashes).every(([file, value]) => hash(file) === value);
  proof.driverHash = hash(__filename); proof.browserHash = hash(path.join(__dirname, 'v04-retry-token-browser.cjs'));
  proof.frozenDriverHash = hash(path.join(__dirname, 'v03-deeplink-connected-browser.cjs'));
  proof.objectTransport = { cappedRequests: objectRequests, cap: 200, externalRequests: 0, mediaSha256: createHash('sha256').update(goodClip).digest('hex'), credentials: 'Ephemeral RSA memory only; actual installed SDK' };
  proof.cleanup = 'Only owned children, native apps, clients and connections closed; isolated dataset retained';
  proof.finishedAt = new Date().toISOString(); if (!proof.sourceHashesStable) { proof.status = 'failed-source-change'; process.exitCode = 1; }
  fs.writeFileSync(file, JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' }); console.log(JSON.stringify({ status: proof.status, receipt: file, checks: proof.checks.length }));
});
}
