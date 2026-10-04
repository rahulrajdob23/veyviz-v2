// Actual Forensics/Nest/PG dispatch and callbacks, with a controlled synthetic external AI worker.
// Real owner fixture rows are retained. This proves workflow protocol, never inference accuracy.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash, X509Certificate } = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
const dns = require('node:dns');
const { spawn } = require('node:child_process');
const forge = require('node-forge');
const { Pool } = require('pg');
const { Agent, setGlobalDispatcher } = require('undici');
const { SignJWT } = require('jose');
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const connectedBrowser = false; // Native F04 proof; current F03 receipt independently retains actual Web/Gateway retry.
const receiptPrefix = `f01-f02-current-native-${new Date().toISOString().replaceAll(':','-')}-${randomUUID()}`;
const stageRunId = randomUUID();
const stagePath = path.join(__dirname, `${receiptPrefix}-stages.jsonl`);
const traceStage = (stage, state) => {
  const entry = { runId: stageRunId, pid: process.pid, stage, state, capturedAt: new Date().toISOString() };
  fs.appendFileSync(stagePath, JSON.stringify(entry) + '\n');
  console.log(JSON.stringify(entry));
};
const boundedStage = async (stage, operation, deadlineMs = 15000) => {
  traceStage(stage, 'started');
  let timer;
  try {
    const result = await Promise.race([Promise.resolve().then(operation), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Fixture stage deadline exceeded: ${stage}`)), deadlineMs);
    })]);
    traceStage(stage, 'completed');
    return result;
  } catch (error) {
    traceStage(stage, 'failed');
    throw error;
  } finally { clearTimeout(timer); }
};
traceStage('module_load', 'started');
process.env.NODE_ENV = 'test';
process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-platform-token';
process.env.IAM_INTERNAL_SERVICE_TOKEN = 'synthetic-iam-token';
process.env.FORENSICS_DEPENDENCY_JWT_SECRET = 'synthetic-forensics-dependency-secret';
process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({ default: { forensicsFeatures: { search: true } } });
const preflightAnchors = JSON.parse(fs.readFileSync(path.join(__dirname, 'f01-f02-current-source-pins.json'), 'utf8'));
const fingerprint = filename => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
for (const pin of preflightAnchors.sourcePins) {
  assert.equal(fingerprint(path.resolve(pin.source)), pin.sourceHash, `Changed native source: ${pin.source}`);
  assert.equal(fingerprint(path.resolve(pin.dist)), pin.distHash, `Changed native dist: ${pin.dist}`);
  assert(fs.statSync(path.resolve(pin.dist)).mtimeMs >= fs.statSync(path.resolve(pin.source)).mtimeMs, `Stale native dist: ${pin.dist}`);
}
for (const [file, hash] of Object.entries(preflightAnchors.supportPins)) assert.equal(fingerprint(path.resolve(file)), hash, `Changed helper/media: ${file}`);
const loadedAnchors=JSON.parse(fs.readFileSync(path.join(__dirname,'f01-f02-current-loaded-source-pins.json'),'utf8'));
for(const row of loadedAnchors.rows){assert.equal(fingerprint(path.resolve(row.source)),row.sourceHash,`Changed loaded source:${row.source}`);assert.equal(fingerprint(path.resolve(row.dist)),row.distHash,`Changed loaded dist:${row.dist}`);assert(fs.statSync(path.resolve(row.dist)).mtimeMs>=fs.statSync(path.resolve(row.source)).mtimeMs,`Stale loaded dist:${row.dist}`);}
const loadedPins = () => Object.keys(require.cache).filter(file => /[\\/]services[\\/][^\\/]+[\\/]dist[\\/].+\.js$/.test(file)).map(dist => {
  const source = dist.replace(/[\\/]dist[\\/]/, '/src/').replace(/\.js$/, '.ts');
  assert(fs.existsSync(source), `Missing loaded source: ${source}`);
  assert(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `Stale loaded native dist: ${dist}`);
  return { source: path.relative(process.cwd(),source), sourceHash: fingerprint(source), dist: path.relative(process.cwd(),dist), distHash: fingerprint(dist) };
});
const driverHash = fingerprint(__filename), anchorsHash = fingerprint(path.join(__dirname, 'f01-f02-current-source-pins.json'));
let initialLoaded;
const sourcePins = [];
const hashFile = filename => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
const load = (service, file) => {
 const source = path.join(process.cwd(),'services',service,'src',file+'.ts');
 const dist = path.join(process.cwd(),'services',service,'dist',file+'.js');
 assert.ok(fs.existsSync(source), 'Source counterpart must exist');
 sourcePins.push({source:path.relative(process.cwd(),source),sourceHash:hashFile(source),dist:path.relative(process.cwd(),dist),distHash:hashFile(dist)});
 assert(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `Stale compiled owner: ${service}/${file}`);
 return require(dist);
};
const verifyPins = () => {for (const [file,hash] of Object.entries(preflightAnchors.supportPins)) assert.equal(fingerprint(path.resolve(file)),hash);assert.equal(fingerprint(__filename),driverHash);assert.equal(fingerprint(path.join(__dirname,'f01-f02-current-source-pins.json')),anchorsHash);if(initialLoaded)for(const row of initialLoaded){assert.equal(fingerprint(path.resolve(row.source)),row.sourceHash);assert.equal(fingerprint(path.resolve(row.dist)),row.distHash);}for(const x of sourcePins){assert.equal(hashFile(path.resolve(x.source)),x.sourceHash);assert.equal(hashFile(path.resolve(x.dist)),x.distHash);}return sourcePins;};
const { IamController } = load('iam', 'iam.controller');
const { IamService } = load('iam', 'domain/iam.service');
const { TopologyCameraReferencesClient } = load('iam', 'clients/topology-camera-references.client');
const { AuthorizationSnapshotSigner } = load('iam', 'domain/authorization-snapshot-signer');
const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
const { IamAuthorizationClient } = load('topology', 'services/iam-authorization.client');
const { CamerasService } = load('topology', 'services/cameras.service');
const { SitesService } = load('topology', 'services/sites.service');
const { WatchlistDomainController } = load('watchlist', 'domains/watchlist/watchlist.controller');
const { WatchlistDomainService } = load('watchlist', 'domains/watchlist/watchlist.service');
const { WatchlistService } = load('watchlist', 'services/watchlist.service');
const { WatchlistStore } = load('watchlist', 'services/watchlist.store');
const { RecordingsDomainController } = load('recordings', 'domains/recordings/recordings.controller');
const { RecordingsDomainService } = load('recordings', 'domains/recordings/recordings.service');
const { RecordingsService } = load('recordings', 'services/recordings.service');
const { ForensicsDependencyFacadeController } = load('forensics', 'dependencies/dependency-facade.controller');
const { ForensicsDependencyFacadeService } = load('forensics', 'dependencies/dependency-facade.service');
const { ForensicsDependencyClient } = load('forensics', 'dependencies/forensics-dependency.client');
const { ForensicsOwnerFacade } = load('forensics', 'domains/forensics/forensics-owner.facade');
const { HttpRpcExceptionFilter } = load('forensics', 'http-rpc-exception.filter');
const { ForensicsDbService } = load('forensics', 'persistence/forensics-db.service');
const { ForensicsStore } = load('forensics', 'services/forensics.store');
const { AiInboxStore } = load('forensics', 'services/ai-inbox.store');
const { ForensicsDispatchOutboxStore } = load('forensics', 'orchestrator/forensics-outbox.store');
const { ForensicsDomainService } = load('forensics', 'domains/forensics/forensics.service');
const { ForensicsDomainController } = load('forensics', 'domains/forensics/forensics.controller');
const { ForensicsProcessorAdapterService } = load('forensics', 'services/processor-adapter.service');
const { ForensicsProcessorConfigService } = load('forensics', 'services/processor-config.service');
const { ForensicsDispatchWorker } = load('forensics', 'workers/forensics-dispatch.worker');
const { DeviceIdentityPostgresService } = load('device-identity', 'persistence/device-identity-postgres.service');
const { IntegrationSubscriptionStore } = load('device-identity', 'persistence/integration-subscription.store');
const { IntegrationSubscriptionsService } = load('device-identity', 'domain/integration-subscriptions.service');
const { ServiceClientLifecycleOwnerService } = load('device-identity', 'domain/service-client-lifecycle-owner.service');
const { DeviceIdentityController } = load('device-identity', 'domain/device-identity.controller');
const { DeviceIdentityAuthorityService } = load('device-identity', 'domain/device-identity-authority.service');
initialLoaded=loadedPins();
traceStage('module_load', 'completed');

function localCertificates() {
  const pki = forge.pki;
  const keys = pki.rsa.generateKeyPair(2048), leafKeys = pki.rsa.generateKeyPair(2048);
  const ca = pki.createCertificate(); ca.publicKey = keys.publicKey; ca.serialNumber = '01';
  ca.validity.notBefore = new Date(Date.now() - 60000); ca.validity.notAfter = new Date(Date.now() + 86400000);
  const issuer = [{ name: 'commonName', value: 'Workflow isolated test CA' }];
  ca.setSubject(issuer); ca.setIssuer(issuer);
  ca.setExtensions([{ name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' }, { name: 'authorityKeyIdentifier', keyIdentifier: true }]);
  ca.sign(keys.privateKey, forge.md.sha256.create());
  const leaf = pki.createCertificate(); leaf.publicKey = leafKeys.publicKey; leaf.serialNumber = '02';
  leaf.validity.notBefore = ca.validity.notBefore; leaf.validity.notAfter = ca.validity.notAfter;
  leaf.setIssuer(issuer); leaf.setSubject([{ name: 'commonName', value: 'controlled-forensics-worker' }]);
  leaf.setExtensions([{ name: 'basicConstraints', cA: false, critical: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'fixture.example.test' }] },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true, clientAuth: true }, { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: ca.generateSubjectKeyIdentifier().getBytes() }]);
  leaf.sign(keys.privateKey, forge.md.sha256.create());
  return { ca: pki.certificateToPem(ca), certificate: pki.certificateToPem(leaf), privateKey: pki.privateKeyToPem(leafKeys.privateKey) };
}

async function runPgJourney({ dbName: mongoDbName, models, dependency, owner, serve, bases, apps, clients, checks }) {
  traceStage('postgres_journey', 'started');
  const id = randomUUID().replaceAll('-', '');
  const pgDbName = `workflow_forensics_${id}`, identityDbName = `workflow_identity_${id}`;
  const admin = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: 'workflow_forensics_root' });
  try {
    await boundedStage('postgres_fixture_create', () => admin.query(`CREATE DATABASE ${pgDbName}`));
    await boundedStage('identity_fixture_create', () => admin.query(`CREATE DATABASE ${identityDbName}`));
  }
  finally { await admin.end(); }
  Object.assign(process.env, {
    FORENSICS_DB_HOST: '127.0.0.1', FORENSICS_DB_PORT: '51470', FORENSICS_DB_USER: 'workflow_forensics',
    FORENSICS_DB_NAME: pgDbName, FORENSICS_DB_SSLMODE: 'disable', FORENSICS_RUN_MIGRATIONS: 'true',
    DEVICE_IDENTITY_DB_HOST: '127.0.0.1', DEVICE_IDENTITY_DB_PORT: '51470', DEVICE_IDENTITY_DB_USER: 'workflow_forensics',
    DEVICE_IDENTITY_DB_NAME: identityDbName, DEVICE_IDENTITY_DB_SSLMODE: 'disable', DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN: 'synthetic-device-owner-token',
    DEVICE_IDENTITY_SERVICE_HOST: '127.0.0.1', DEVICE_IDENTITY_SERVICE_PORT: String(bases + 5),
    FORENSICS_SERVICE_JWT_SECRETS: 'workflow=synthetic-workflow-owner-signing-key', FORENSICS_SERVICE_JWT_ACTIVE_KID: 'workflow',
    FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway', FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service', FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
    FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON: JSON.stringify({ 'tenant-a': 'controlled-worker-client' }),
    FORENSICS_PROCESSOR_ENABLED: 'true', FORENSICS_DISPATCH_TARGET: 'processor', FORENSICS_ALLOWED_SOURCE_HOSTS: 'fixture.example.test',
    FORENSICS_PROCESSOR_BASE_URL: `https://fixture.example.test:${bases + 7}`,
    FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: `https://fixture.example.test:${bases + 7}`,
    FORENSICS_PROCESSOR_CALLBACK_BASE_URL: `https://fixture.example.test:${bases + 7}`,
    FORENSICS_PROCESSOR_BEARER_TOKEN: 'synthetic-controlled-processor-token', FORENSICS_PROCESSOR_RETRIES: '1',
    FORENSICS_PROCESSOR_TIMEOUT_MS: '3000', FORENSICS_DISPATCH_INITIAL_BACKOFF_MS: '60000', FORENSICS_TASK_TIMEOUT_MS: '600000',
  });
  const db = new ForensicsDbService(); await db.onModuleInit(); clients.push(db);
  const identityDb = new DeviceIdentityPostgresService(); clients.push(identityDb);
  await identityDb.query(fs.readFileSync(path.resolve('services/device-identity/migrations/001_device_identity_authority.sql'), 'utf8'));
  const subscriptions = new IntegrationSubscriptionsService(new IntegrationSubscriptionStore(identityDb));
  const serviceClients = new ServiceClientLifecycleOwnerService({}, subscriptions);
  await serve(DeviceIdentityController, [{ provide: DeviceIdentityAuthorityService, useValue: {} },
    { provide: ServiceClientLifecycleOwnerService, useValue: serviceClients },
    ...Reflect.getMetadata('design:paramtypes', DeviceIdentityController).slice(2).map(type => ({ provide: type, useValue: {} }))], 5);
  const store = new ForensicsStore(db), outbox = new ForensicsDispatchOutboxStore(db, store);
  const processor = new ForensicsProcessorAdapterService();
  const aiStore = new AiInboxStore(db);
  const domain = new ForensicsDomainService(store, processor, outbox, owner, {}, undefined, undefined, undefined, undefined, aiStore);
  await serve(ForensicsDomainController, [{ provide: ForensicsDomainService, useValue: domain }], 6);
  const rpcClient = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: bases + 6 } }); clients.push(rpcClient);
  const token = (purpose, sub = 'user-a', principalType = 'user', tenantId = 'tenant-a') => new SignJWT({
    tokenUse: 'internal_service', tenantId, purpose, requestedBy: { sub, principalType, principalIds: [sub] },
  }).setProtectedHeader({ alg: 'HS256', kid: 'workflow' }).setIssuer('veyviz-api-gateway')
    .setAudience('veyviz-forensics-service').setSubject('api-gateway').setIssuedAt().setExpirationTime('5m')
    .sign(new TextEncoder().encode('synthetic-workflow-owner-signing-key'));
  const rpc = async (command, body, principal = {}, extra = {}) => firstValueFrom(rpcClient.send({ cmd: command }, {
    tenantId: 'tenant-a', internalToken: await token(command, principal.sub, principal.type, principal.tenant), body, ...extra,
  }).pipe(timeout(10000)));
  const material = localCertificates();
  const fingerprint = new X509Certificate(material.certificate).fingerprint256;
  const dispatcher = new Agent({ connect: { ca: material.ca, lookup: (hostname, options, callback) => hostname === 'fixture.example.test'
    ? (options.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4))
    : dns.lookup(hostname, options, callback) } });
  setGlobalDispatcher(dispatcher);
  const clip = fs.readFileSync(path.resolve('artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4'));
  const face = fs.readFileSync(path.join(__dirname, 'workflow-face-20261002-b2923808-synthetic.jpg'));
  const sha = buffer => createHash('sha256').update(buffer).digest('hex');
  const media = { clipSha: sha(clip), faceSha: sha(face), clipBytes: clip.length, faceBytes: face.length };
  const callbacks = [], workerEvents = [], callbackFailures = [], domainBoundaryFailures = [], rpcDenials = [];
  const f01f02 = { claims: [], callbacks: [], durableStart: null };
  const retainF01F02 = () => fs.writeFileSync(path.join(__dirname, `${receiptPrefix}-f01-f02-observations.json`), JSON.stringify(f01f02, null, 2));
  const nativeClaim = outbox.claimDueDispatches.bind(outbox);
  outbox.claimDueDispatches = async (...args) => {
    const claims = await nativeClaim(...args);
    f01f02.claims.push(...claims.map(row => ({ id: row.id, tenantId: row.tenantId, searchId: row.searchId, taskId: row.taskId,
      personId: row.personId, status: row.status, attemptCount: row.attemptCount, leaseUntil: row.leaseUntil,
      target: row.request.target, requestSearchId: row.request.searchId, requestTaskId: row.request.taskId,
      requestPersonId: row.request.person.personId, cameraId: row.request.source.cameraId, siteId: row.request.source.siteId })));
    retainF01F02(); return claims;
  };
  const heldCallbacks = new Map(), blockedTasks = new Set();
  const safeMessage = value => String(value ?? '').replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .replace(/(token|secret|password|authorization)\s*[=:]\s*\S+/gi, '$1=[redacted]').slice(0, 300);
  const originalIngest = domain.ingestCallback.bind(domain);
  domain.ingestCallback = async payload => {
    try { return await originalIngest(payload); }
    catch (error) {
      domainBoundaryFailures.push({ errorName: error.name ?? 'Error', code: /^[A-Z0-9]+$/.test(String(error.code ?? '')) ? error.code : undefined,
        message: safeMessage(error.message), stackLocations: String(error.stack ?? '').split('\n')
          .filter(line => line.trimStart().startsWith('at ')).slice(0, 5).map(line => safeMessage(line.trim())) });
      throw error;
    }
  };
  const server = https.createServer({ key: material.privateKey, cert: material.certificate, ca: material.ca, requestCert: true, rejectUnauthorized: false }, async (request, response) => {
    if (request.url === '/clip.mp4' || request.url === '/face.jpg') {
      const data = request.url === '/clip.mp4' ? clip : face;
      response.writeHead(200, { 'content-type': request.url === '/clip.mp4' ? 'video/mp4' : 'image/jpeg', 'content-length': data.length }); response.end(data); return;
    }
    if (request.url === '/api/forensics/searches') {
      const forward = http.request({ host: '127.0.0.1', port: bases + 8, path: request.url, method: request.method, headers: request.headers }, upstream => { response.writeHead(upstream.statusCode, upstream.headers); upstream.pipe(response); });
      forward.on('error', () => { response.writeHead(503); response.end(); }); request.pipe(forward); return;
    }
    if (request.url !== '/ingest-api/api/forensics/callbacks/search-results') { response.writeHead(404); response.end(); return; }
    if (!request.socket.authorized || request.socket.getPeerCertificate().fingerprint256 !== fingerprint) {
      callbackFailures.push({ stage: 'mutual_tls', authorized: request.socket.authorized,
        certificateMatch: request.socket.getPeerCertificate().fingerprint256 === fingerprint });
      response.writeHead(403); response.end(); return;
    }
    try {
      let bytes = ''; for await (const chunk of request) { bytes += chunk; if (bytes.length > 65536) throw new Error('fixture callback too large'); }
      const body = JSON.parse(bytes);
      if (blockedTasks.has(body.taskId)) await new Promise(resolve => heldCallbacks.set(body.taskId, resolve));
      const result = await rpc('forensics.callbacks.ingest', body, { sub: 'controlled-worker-client', type: 'client' });
      const task = result.data.tasks.find(entry => entry.taskId === body.taskId);
      const raw = await db.query('SELECT result_payload_json FROM forensics_results WHERE tenant_id=$1 AND search_id=$2 ORDER BY result_payload_json->>\'id\'', ['tenant-a', body.searchId]);
      f01f02.callbacks.push({ searchId: body.searchId, taskId: body.taskId, callbackStatus: body.status, taskStatus: task.status,
        personId: task.personId, taskResultIds: (task.results ?? []).map(entry => entry.id).sort(),
        taskCounts: result.data.taskCounts, searchStatus: result.data.status, partialFailure: result.data.partialFailure,
        rawResults: raw.rows.map(({result_payload_json:x})=>({ id:x.id, taskId:x.taskId, personId:x.personId,
          cameraId:x.cameraId, siteId:x.siteId, zoneId:x.zoneId, capturedAt:x.capturedAt, confidence:x.confidence })) });
      assert.ok(f01f02.callbacks.length <= 100, 'bounded callback snapshots'); retainF01F02();
      callbacks.push({ body, status: result.data.status, count: result.data.items.length });
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(result));
    } catch (error) {
      callbackFailures.push({ stage: 'owner_rpc', statusCode: error.statusCode ?? 500, errorName: error.name ?? 'RpcError', message: safeMessage(error.message) });
      response.writeHead(error.statusCode ?? 500); response.end(JSON.stringify({ error: 'callback refused' }));
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(bases + 7, '127.0.0.1', resolve); });
  const childEnv = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'PYTHONHOME', 'PYTHONPATH']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const workerProcess = spawn('python', [path.join(__dirname, 'forensics-controlled-worker.py')], { cwd: process.cwd(), env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
  let lineBuffer = '', stderr = '';
  workerProcess.stderr.on('data', data => { stderr += data.toString().slice(0, 1000); });
  workerProcess.stdout.on('data', data => { lineBuffer += data; let index; while ((index = lineBuffer.indexOf('\n')) >= 0) { const line = lineBuffer.slice(0, index); lineBuffer = lineBuffer.slice(index + 1); if (line.trim()) workerEvents.push(JSON.parse(line)); } });
  const waitFor = async (predicate, message) => { const deadline = Date.now() + 15000; while (!predicate()) { if (workerProcess.exitCode != null) throw new Error(`Controlled worker exited ${workerProcess.exitCode}: ${stderr}`); if (Date.now() > deadline) throw new Error(message); await new Promise(resolve => setTimeout(resolve, 100)); } };
  workerProcess.stdin.write(JSON.stringify({ ...material, port: bases + 8, publicBaseUrl: process.env.FORENSICS_PROCESSOR_BASE_URL,
    processorToken: process.env.FORENSICS_PROCESSOR_BEARER_TOKEN, failSubmissions: 2, ...media, capturedAt: '2026-10-02T00:00:02.000Z' }) + '\n');
  try {
    await waitFor(() => workerEvents.some(event => event.event === 'ready'), 'Controlled worker did not start');
    const origin = `https://fixture.example.test:${bases + 7}`;
    for (const personId of ['person-a', 'person-empty', 'person-error']) await models.watchlist_people.updateOne({ tenantId: 'tenant-a', personId }, {
      $set: { person: { id: personId, name: `Controlled ${personId}`, createdAt: new Date().toISOString(), attachments: [{ id: `face-${personId}`, url: `${origin}/face.jpg` }] } },
    }, { upsert: true });
    // This labelled storage test adapter serves verified fixture bytes through authenticated TLS.
    await models.recordings.updateOne({ id: 'recording-a' }, { $set: { tStart: Date.parse('2026-10-02T00:00:00Z'), tEnd: Date.parse('2026-10-02T00:00:16.470Z') } });
    // No product-response mock: the actual Recordings owner uses its injected storage signer below.
    const start = persons => rpc('forensics.searches.start', { request: { personIds: persons, source: { type: 'recording', recordingId: 'recording-a' } } });
    await assert.rejects(rpc('forensics.searches.start', { request: { personIds: ['person-a'], source: { type: 'recording', recordingId: 'recording-hidden' } } }));
    const counts = async () => (await db.query(`SELECT (SELECT COUNT(*) FROM forensics_searches)::int searches, (SELECT COUNT(*) FROM forensics_dispatch_attempts)::int dispatches`)).rows[0];
    const before = await counts();
    await assert.rejects(start(['foreign-owned-face']));
    assert.deepEqual(await counts(), before);
    const append = store.insertAuditEntryTx.bind(store);
    store.insertAuditEntryTx = async () => { throw new Error('Controlled search transaction failure'); };
    await assert.rejects(start(['person-a'])); store.insertAuditEntryTx = append;
    assert.deepEqual(await counts(), before);
    checks.push('Actual PG transaction rolls back search, tasks and dispatch on injected audit failure');
    const started = await start(['person-a', 'person-empty', 'person-error']);
    assert.equal(started.data.status, 'queued'); assert.equal(started.data.tasks.length, 3);
    assert.equal(workerEvents.filter(event => event.event === 'media').length, 0);
    const durableStart = await store.getSearch('tenant-a', started.data.id);
    assert.equal(durableStart.source.cameraId, 'resource-a'); assert.equal(durableStart.source.siteId, 'site-a');
    assert.deepEqual(durableStart.source.recordingInterval, { from:'2026-10-02T00:00:00.000Z', to:'2026-10-02T00:00:16.470Z', basis:'recordings_owner' });
    const durableRows = (await db.query('SELECT task_id,person_id,status,attempt_count FROM forensics_dispatch_attempts WHERE tenant_id=$1 AND search_id=$2 ORDER BY person_id', ['tenant-a',started.data.id])).rows;
    assert.deepEqual(durableRows.map(x=>x.person_id), ['person-a','person-empty','person-error']);
    assert.ok(durableRows.every(x=>x.status==='pending' && x.attempt_count===0));
    assert.deepEqual(durableRows.map(x=>x.task_id).sort(), durableStart.tasks.map(x=>x.taskId).sort());
    f01f02.durableStart={searchId:durableStart.id,source:{type:durableStart.source.type,recordingId:durableStart.source.recordingId,
      cameraId:durableStart.source.cameraId,siteId:durableStart.source.siteId,recordingInterval:durableStart.source.recordingInterval},
      requestedBy:{sub:durableStart.requestedBy.sub,principalType:durableStart.requestedBy.principalType},tasks:durableRows};retainF01F02();
    checks.push('Actual authenticated Forensics start persists owned Watchlist/Recordings/Topology/IAM sources and three dispatches before any worker media read');
    const worker = new ForensicsDispatchWorker(outbox, new ForensicsProcessorConfigService(dependency), processor, store);
    await worker.drainOnce();
    await waitFor(() => callbacks.filter(event => ['done', 'error'].includes(event.body.status)).length === 2, 'Empty/error fixture callbacks did not finish');
    const attempt = await db.query('SELECT status, attempt_count FROM forensics_dispatch_attempts WHERE search_id=$1 AND person_id=$2', [started.data.id, 'person-a']);
    assert.equal(attempt.rows[0].status, 'retry'); assert.equal(attempt.rows[0].attempt_count, 1);
    const restartedDb = new ForensicsDbService(); await restartedDb.onModuleInit(); clients.push(restartedDb);
    const restartedStore = new ForensicsStore(restartedDb), restartedOutbox = new ForensicsDispatchOutboxStore(restartedDb, restartedStore);
    await db.query('UPDATE forensics_dispatch_attempts SET next_attempt_at=NOW() WHERE search_id=$1 AND status=$2', [started.data.id, 'retry']);
    await new ForensicsDispatchWorker(restartedOutbox, new ForensicsProcessorConfigService(dependency), new ForensicsProcessorAdapterService(), restartedStore).drainOnce();
    const partialTask = started.data.tasks.find(task => task.personId === 'person-a');
    assert.ok(partialTask, 'Actual owner returns the submitted person-a task');
    await waitFor(() => callbacks.some(event => event.body.status === 'done' && event.body.taskId === partialTask.taskId), 'Partial/final fixture callbacks did not finish');
    assert.deepEqual(callbacks.filter(event => event.body.taskId === partialTask.taskId).map(event => event.count), [0, 1, 2, 2]);
    const final = await rpc('forensics.searches.get', undefined, {}, { searchId: started.data.id });
    assert.equal(final.data.items.length, 2); assert.equal(final.data.partialFailure, true);
    assert.equal(final.data.tasks.find(task => task.personId === 'person-empty').results.length, 0);
    assert.equal(workerEvents.filter(event => event.event === 'media' && event.kind === 'clip').length, 3);
    assert.equal(workerEvents.filter(event => event.event === 'failure').length, 0);
    const initialClaims=f01f02.claims.filter(row=>row.searchId===started.data.id);
    assert.equal(initialClaims.length,3);
    for(const claim of initialClaims){assert.equal(claim.tenantId,'tenant-a');assert.equal(claim.status,'processing');assert.equal(claim.attemptCount,1);
      assert.ok(claim.leaseUntil>0);assert.equal(claim.target,'processor');assert.equal(claim.requestSearchId,started.data.id);
      assert.equal(claim.requestTaskId,claim.taskId);assert.equal(claim.requestPersonId,claim.personId);assert.equal(claim.cameraId,'resource-a');assert.equal(claim.siteId,'site-a');}
    checks.push('F01 actual owner-authorized committed image/recording interval/site job has three durable pending rows before media, then three actual native leased correlated processor claims; missing owned face and hidden recording refuse before persistence');
    const observations=f01f02.callbacks.filter(row=>row.searchId===started.data.id);
    const partial=observations.filter(row=>row.personId==='person-a');
    const id1=`synthetic-${partialTask.taskId}-1`,id2=`synthetic-${partialTask.taskId}-2`;
    assert.deepEqual(partial.map(x=>x.callbackStatus),['queued','running','running','done']);
    assert.deepEqual(partial.map(x=>x.taskStatus),['queued','running','running','done']);
    assert.deepEqual(partial.map(x=>x.taskResultIds),[[],[id1],[id1,id2].sort(),[id1,id2].sort()]);
    assert.deepEqual(partial.map(x=>x.rawResults.map(r=>r.id).sort()),[[],[id1],[id1,id2].sort(),[id1,id2].sort()]);
    assert.deepEqual(partial.map(x=>x.taskCounts.completed),[2,2,2,3]);
    for(const event of partial)for(const row of event.rawResults){assert.equal(row.personId,'person-a');assert.equal(row.taskId,partialTask.taskId);
      assert.equal(row.cameraId,'resource-a');assert.equal(row.siteId,'site-a');assert.equal(row.capturedAt,'2026-10-02T00:00:02.000Z');assert.equal(row.confidence,0.93);}
    const empty=observations.filter(row=>row.personId==='person-empty'),failed=observations.filter(row=>row.personId==='person-error');
    assert.deepEqual(empty.map(x=>x.callbackStatus),['queued','running','done']);assert.deepEqual(empty.map(x=>x.taskStatus),['queued','running','done']);assert.ok(empty.every(x=>x.taskResultIds.length===0));
    assert.deepEqual(failed.map(x=>x.callbackStatus),['queued','error']);assert.deepEqual(failed.map(x=>x.taskStatus),['queued','error']);assert.ok(failed.every(x=>x.taskResultIds.length===0));
    assert.deepEqual(final.data.taskCounts,{total:3,queued:0,running:0,done:2,error:1,completed:3});
    assert.equal(final.data.partialFailure,true);
    checks.push('F02 actual projected task state/progress and raw PG result identity retain first partial through more partial/final with exact union/dedup; empty final has no hits and explicit worker error remains mixed failure');
    checks.push('Actual dispatch worker restarts from PG retry; controlled authenticated external worker downloads exact clip/image bytes and sends partial, more partial, final, empty final and explicit error');
    const finalBody = callbacks.find(event => event.body.status === 'done' && event.body.taskId === partialTask.taskId).body;
    const saved = await restartedStore.getSearch('tenant-a', started.data.id);
    const callbackCount = saved.callbackHistory.total;
    await rpc('forensics.callbacks.ingest', finalBody, { sub: 'controlled-worker-client', type: 'client' });
    assert.equal((await restartedStore.getSearch('tenant-a', started.data.id)).callbackHistory.total, callbackCount);
    await rpc('forensics.callbacks.ingest', { searchId: started.data.id, taskId: finalBody.taskId, status: 'running', results: [] }, { sub: 'controlled-worker-client', type: 'client' });
    const afterLate = await restartedStore.getSearch('tenant-a', started.data.id);
    assert.equal(afterLate.tasks.find(task => task.taskId === finalBody.taskId).internalStatus, 'completed'); assert.equal(afterLate.results.length, 2);
    const f01f02ColdDb = new ForensicsDbService(); await f01f02ColdDb.onModuleInit(); clients.push(f01f02ColdDb);
    const f01f02ColdStore = new ForensicsStore(f01f02ColdDb);
    const coldMain = await f01f02ColdStore.getSearch('tenant-a', started.data.id);
    assert.deepEqual(coldMain, afterLate);
    const coldMainRows = (await f01f02ColdDb.query('SELECT result_payload_json FROM forensics_results WHERE tenant_id=$1 AND search_id=$2 ORDER BY result_payload_json->>\'id\'', ['tenant-a', started.data.id])).rows;
    assert.deepEqual(coldMainRows.map(row=>row.result_payload_json.id),[id1,id2].sort());
    f01f02.cold={searchId:coldMain.id,recordEquals:true,resultIds:coldMainRows.map(row=>row.result_payload_json.id),taskStates:coldMain.tasks.map(task=>({taskId:task.taskId,personId:task.personId,status:task.status,internalStatus:task.internalStatus})),recordingInterval:coldMain.source.recordingInterval};retainF01F02();
    await assert.rejects(rpc('forensics.callbacks.ingest', finalBody, { sub: 'user-a', type: 'user' }), error => error.statusCode === 403);
    await assert.rejects(rpc('forensics.callbacks.ingest', finalBody, { sub: 'other-client', type: 'client' }), error => error.statusCode === 403);
    assert.deepEqual(await f01f02ColdStore.getSearch('tenant-a', started.data.id), coldMain);
    checks.push('F01/F02 independent fresh native PG/store read retains exact terminal record and two raw result identities after duplicate/late callbacks; wrong human/client assignment refuses without record change');
    await assert.rejects(rpc('forensics.searches.get', undefined, { tenant: 'tenant-b' }, { searchId: started.data.id }), error => {
      rpcDenials.push({ check: 'jwt_envelope_tenant_mismatch', statusCode: error.statusCode ?? error.status,
        errorName: error.name ?? error.error ?? 'RpcError', message: safeMessage(error.message) });
      return error.statusCode === 403;
    });
    const foreignTenantRead = await rpc('forensics.searches.get', undefined, { tenant: 'tenant-b' }, { tenantId: 'tenant-b', searchId: started.data.id });
    assert.deepEqual(foreignTenantRead, { data: null });
    rpcDenials.push({ check: 'valid_foreign_tenant_scoped_read', outcome: 'no_data' });
    await require('./f04-current-order-after-cancel-checks.cjs')({ rpc, start, store, outbox, db, aiStore, worker, waitFor,
      blockedTasks, heldCallbacks, callbackFailures, started, checks, clients, ForensicsDbService, ForensicsStore });
    if (connectedBrowser) await require('../face-connected-ui/forensics-connected-ui.cjs')({
      rpc, start, store, db, bases, checks, mongoDbName, pgDbName,
    });
    const predecessorReadSnapshots = [];
    const nativeGetSearch = store.getSearch.bind(store);
    store.getSearch = async (tenant, id) => {
      const record = await nativeGetSearch(tenant, id);
      if (record && tenant === 'tenant-a' && id === started.data.id) {
        const tasks = structuredClone(record.tasks).sort((a,b)=>a.taskId.localeCompare(b.taskId));
        const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
        predecessorReadSnapshots.push({ capturedAt: new Date().toISOString(), taskOrder: record.tasks.map(t=>t.taskId),
          taskIdentities: record.tasks.map(t=>({taskId:t.taskId,personId:t.personId,status:t.internalStatus})),
          semanticTasksHash: digest(tasks), sourceHash: digest(record.source), resultsHash: digest(record.results),
          callbackTotal: record.callbackHistory?.total, resultCount: record.results.length });
      }
      return record;
    };
    try {
    await boundedStage('f04_retry_interval_native', () => require('./forensics-retry-interval-checks.cjs')({
      rpc, start, store, outbox, db, aiStore, worker, waitFor, blockedTasks, heldCallbacks, callbackFailures,
      started, checks, clients, ForensicsDbService, ForensicsStore, models, callbacks,
    }), 90000);
    } finally {
      store.getSearch = nativeGetSearch;
      fs.writeFileSync(path.join(__dirname,`${receiptPrefix}-predecessor-reads.json`),JSON.stringify({
        searchId:started.data.id, snapshots:predecessorReadSnapshots,
        distinctSemanticTaskHashes:[...new Set(predecessorReadSnapshots.map(x=>x.semanticTasksHash))],
        distinctSourceHashes:[...new Set(predecessorReadSnapshots.map(x=>x.sourceHash))],
        distinctResultHashes:[...new Set(predecessorReadSnapshots.map(x=>x.resultsHash))],
        distinctOrders:[...new Set(predecessorReadSnapshots.map(x=>JSON.stringify(x.taskOrder)))],
        limitation:'Passive native read snapshots; same actual values returned unchanged to immutable helper. No task normalization or oracle waiver.'
      },null,2));
    }
    const coldProofDb = new ForensicsDbService(); await coldProofDb.onModuleInit(); clients.push(coldProofDb);
    const coldRetryRows = (await coldProofDb.query(`SELECT r.tenant_id, r.predecessor_search_id, r.retry_key, r.search_id,
      s.predecessor_search_id AS retained_predecessor, jsonb_build_object('type',s.source_json->'type','recordingId',s.source_json->'recordingId','cameraId',s.source_json->'cameraId','recordingInterval',s.source_json->'recordingInterval') AS source_lineage,
      (SELECT count(*)::int FROM forensics_search_tasks t WHERE t.search_id=r.search_id) AS tasks,
      (SELECT count(*)::int FROM forensics_dispatch_attempts d WHERE d.search_id=r.search_id) AS dispatches
      FROM forensics_retry_receipts r JOIN forensics_searches s ON s.search_id=r.search_id
      ORDER BY r.created_at, r.search_id`)).rows;
    const coldRetriedTaskRows = (await coldProofDb.query(`SELECT t.search_id,t.task_id,t.person_id,t.status
      FROM forensics_search_tasks t JOIN forensics_retry_receipts r ON r.search_id=t.search_id ORDER BY t.search_id,t.task_id`)).rows;
    await models.iam_principal_bindings.deleteOne({ tenantId: 'tenant-a', id: 'binding-a' });
    await assert.rejects(rpc('forensics.searches.get', undefined, {}, { searchId: started.data.id }), error => error.statusCode === 404);
    checks.push('Actual duplicate callback has no extra callback/result effect; late running does not regress completed task; wrong machine/user/tenant and revoked read scope refused');
    const receipt = { status: 'passed', layer: 'connected local owner workflow with controlled synthetic external AI worker', mongoDbName, pgDbName, identityDbName, rpcDenials,
      sourcePins: verifyPins(), loadedSourcePins: loadedPins(), sourceHashesStable: true, driverHash, anchorsHash, supportPins: preflightAnchors.supportPins, coldRetryRows, coldRetriedTaskRows, priorCurrentReceipt: preflightAnchors.priorReceipt, searchId: started.data.id, media, checks, fixtureCallbacks: callbacks.map(event => ({ status: event.body.status, taskId: event.body.taskId, retainedResults: event.count })),
      limitations: ['Synthetic worker hits prove protocol only; no inference accuracy', 'Storage signer and mTLS-to-internal-JWT edge binding are labelled fixture adapters; actual Gateway edge/machine bootstrap is outside this local test',
        'Loopback Nest RPC is plaintext; actual media/worker/callback transport uses verified TLS and client certificate on callbacks',
        connectedBrowser ? 'Actual Web/Gateway human cancel/retry is included; native local E2E identity/IAM leaf seams remain explicit' : 'Actual native simultaneous failed-sibling retry, stable-key replay, fresh current authority and recording interval lineage are included; current F03 independently retains Web/Gateway retry proof',
        'AI assignment grant is a labelled store-layer fixture; controlled callback transport barrier is test instrumentation', 'Retained UUID PG/Mongo fixtures; no staging mutation or notifications'], capturedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(__dirname, `${receiptPrefix}.json`), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt, null, 2));
  } catch (error) {
    const dispatches = (await db.query('SELECT search_id, task_id, person_id, status, attempt_count, last_error FROM forensics_dispatch_attempts ORDER BY created_at, task_id')).rows
      .map(row => ({ ...row, last_error: safeMessage(row.last_error) }));
    const receipt = { status: 'failed', stage: 'controlled_external_worker_journey', mongoDbName, pgDbName, identityDbName,
      errorName: error.name ?? 'Error', message: safeMessage(error.message), checks, media,
      workerEvents: workerEvents.map(event => event.event === 'callback'
        ? { event: event.event, callbackStatus: event.payload.status, taskId: event.payload.taskId, resultCount: event.payload.results?.length ?? 0, httpStatus: event.status }
        : { event: event.event, kind: event.kind, sha256: event.sha256, bytes: event.bytes, type: event.type, message: safeMessage(event.message),
          personId: event.personId, taskId: event.taskId, httpStatus: event.httpStatus }),
      callbackFailures, domainBoundaryFailures, rpcDenials,
      callbacks: callbacks.map(event => ({ callbackStatus: event.body.status, taskId: event.body.taskId, ownerStatus: event.status, resultCount: event.count })),
      dispatches, workerExitCode: workerProcess.exitCode, workerStderr: safeMessage(stderr), capturedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(__dirname, `${receiptPrefix}-failure.json`), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify(receipt, null, 2));
    throw error;
  } finally {
    workerProcess.stdin.end('\n');
    await Promise.race([new Promise(resolve => workerProcess.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
    await dispatcher.close(); server.closeIdleConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

async function main() {
  const dbName = `workflow_forensics_routing_${randomUUID().replaceAll('-', '')}`;
  const conn = await boundedStage('mongo_connect', () => mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise(), 5000);
  const model = name => conn.model(name, new mongoose.Schema({ id: String }, { strict: false, versionKey: false, id: false }), name);
  const models = Object.fromEntries(['cameras', 'sites', 'iam_permissions', 'iam_roles', 'iam_role_permissions', 'iam_principal_bindings', 'iam_destroyed_principals', 'watchlist_people', 'watchlist_matches', 'recordings'].map(name => [name, model(name)]));
  const apps = [], clients = [], checks = [];
  const bases = 53000 + Math.floor(Math.random() * 8000);
  const host = '127.0.0.1';
  const route = (name, index) => { process.env[`${name}_SERVICE_HOST`] = host; process.env[`${name}_SERVICE_PORT`] = String(bases + index); };
  route('TOPOLOGY', 0); route('IAM', 1); route('WATCHLIST', 2); route('RECORDINGS', 3); route('DEVICE_IDENTITY', 5);
  process.env.FORENSICS_DEPENDENCY_FACADE_HOST = host;
  process.env.FORENSICS_DEPENDENCY_FACADE_PORT = String(bases + 4);
  const serve = async (controller, providers, index) => {
    class FixtureModule {}
    Module({ controllers: [controller], providers })(FixtureModule);
    const app = await NestFactory.createMicroservice(FixtureModule, { transport: Transport.TCP, options: { host, port: bases + index }, logger: false, abortOnError: false });
    app.useGlobalFilters(new HttpRpcExceptionFilter());
    apps.push(app);
    await boundedStage(`owner_init_${index}`, () => app.init());
    // Nest TCP only rejects EADDRINUSE/ECONNREFUSED. Observe all native bind errors
    // so Windows excluded-port EACCES cannot masquerade as a startup timeout.
    const nativeServer = app.server.server;
    let onError;
    try {
      await boundedStage(`owner_start_${index}`, () => Promise.race([app.listen(), new Promise((_, reject) => {
        onError = error => {
          const entry = { runId: stageRunId, pid: process.pid, stage: `owner_bind_${index}`, code: error.code,
            syscall: error.syscall, host, port: bases + index, capturedAt: new Date().toISOString() };
          fs.appendFileSync(stagePath, JSON.stringify(entry) + '\n'); console.log(JSON.stringify(entry)); reject(error);
        };
        nativeServer.once('error', onError);
      })]));
    } finally { if (onError) nativeServer.removeListener('error', onError); }
  };
  try {
    await boundedStage('seed_sites', () => models.sites.insertMany([{ id: 'site-a', tenantId: 'tenant-a' }, { id: 'site-b', tenantId: 'tenant-b' }]));
    await boundedStage('seed_cameras', () => models.cameras.insertMany([{ id: 'resource-a', cameraId: 'local-a', tenantId: 'tenant-a', siteId: 'site-a', zoneId: 'zone-a', name: 'Synthetic' }, { id: 'resource-hidden', cameraId: 'local-hidden', tenantId: 'tenant-a', siteId: 'site-hidden', name: 'Hidden' }, { id: 'resource-foreign', tenantId: 'tenant-b', siteId: 'site-b', cameraId: 'local-foreign' }]));
    await boundedStage('seed_iam_bindings', () => models.iam_principal_bindings.insertMany([{ id: 'binding-a', tenantId: 'tenant-a', principalType: 'user', principalId: 'user-a', roleId: 'role-a', scope: 'camera', scopeId: 'resource-a' }, { id: 'binding-b', tenantId: 'tenant-b', principalType: 'user', principalId: 'user-a', roleId: 'role-a', scope: 'global' }]));
    await boundedStage('seed_iam_permissions', () => models.iam_role_permissions.insertMany(['forensics.searches.execute', 'forensics.searches.read', 'recording.files.read', 'camera.registry.read'].map(permissionId => ({ tenantId: 'tenant-a', roleId: 'role-a', permissionId }))));
    await boundedStage('seed_watchlist', () => models.watchlist_people.create({ tenantId: 'tenant-a', personId: 'person-a', person: { id: 'person-a', name: 'Synthetic person', createdAt: new Date().toISOString(), attachments: [{ id: 'face-a', url: 'https://fixture.example.test/face.jpg' }] } }));
    await boundedStage('seed_recordings', () => models.recordings.insertMany([{ id: 'recording-a', tenantId: 'tenant-a', cameraId: 'resource-a', zoneId: 'zone-a', siteId: 'site-a', tStart: 100, tEnd: 200, storageBucket: 'synthetic-local-only', vaultKey: 'tenants/tenant-a/recordings/clip.mp4' }, { id: 'recording-hidden', tenantId: 'tenant-a', cameraId: 'resource-hidden', tStart: 100, tEnd: 200 }, { id: 'recording-foreign', tenantId: 'tenant-b', cameraId: 'resource-foreign', tStart: 100, tEnd: 200 }]));
    const iamAuth = new IamAuthorizationClient(); clients.push(iamAuth);
    const topologyDomain = new TopologyDomainService(undefined, new CamerasService(models.cameras), new SitesService(models.sites), undefined, undefined, undefined, undefined, iamAuth);
    await serve(TopologyDomainController, [{ provide: TopologyDomainService, useValue: topologyDomain }], 0);
    const references = new TopologyCameraReferencesClient(); clients.push(references);
    const iam = new IamService(models.iam_permissions, models.iam_roles, models.iam_role_permissions, models.iam_principal_bindings, models.iam_destroyed_principals, {});
    await serve(IamController, [{ provide: IamService, useValue: iam }, ...Reflect.getMetadata('design:paramtypes', IamController).slice(1).map((type, index) => ({ provide: type, useValue: index === 1 ? references : index === 4 ? new AuthorizationSnapshotSigner() : {} }))], 1);
    const topologyClient = ClientProxyFactory.create({ transport: Transport.TCP, options: { host, port: bases } }); clients.push(topologyClient);
    const watchlistDomain = new WatchlistDomainService(new WatchlistService(new WatchlistStore(models.watchlist_people, models.watchlist_matches), { isEnabled: () => false }), {}, {}, topologyClient);
    await serve(WatchlistDomainController, [{ provide: WatchlistDomainService, useValue: watchlistDomain }], 2);
    const storageAdapter = { isEnabled: () => true, resolveObjectKey: async (_bucket, key) => key, signObject: async () => ({ url: `https://fixture.example.test:${bases + 7}/clip.mp4`, exp: Date.now() + 100000 }) };
    const recordingsDomain = new RecordingsDomainService(new RecordingsService(models.recordings, {}, storageAdapter), topologyClient);
    await serve(RecordingsDomainController, [{ provide: RecordingsDomainService, useValue: recordingsDomain }], 3);
    const facade = new ForensicsDependencyFacadeService(); clients.push(facade);
    await serve(ForensicsDependencyFacadeController, [{ provide: ForensicsDependencyFacadeService, useValue: facade }], 4);
    const dependency = new ForensicsDependencyClient(); clients.push(dependency);
    const owner = new ForensicsOwnerFacade(dependency);
    await runPgJourney({ dbName, models, dependency, owner, serve, bases, apps, clients, checks });
    return;
  } finally {
    verifyPins();
    for (const client of clients.reverse()) { await (client.onModuleDestroy?.() ?? client.close?.()); }
    for (const app of apps.reverse()) await app.close();
    await conn.close();
  }
}
main().catch(error => { const failure={status:'failed',stage:'owner_bootstrap_or_final_cleanup',errorName:error.name??'Error',code:error.code,message:String(error.message??'').replace(/https?:\/\/\S+/gi,'[redacted-url]').slice(0,300),driverHash,anchorsHash,capturedAt:new Date().toISOString()};fs.writeFileSync(path.join(__dirname,`${receiptPrefix}-outer-failure.json`),JSON.stringify(failure,null,2));console.error(failure);process.exitCode=1; });
