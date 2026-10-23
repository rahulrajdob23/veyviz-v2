// Actual Forensics/Nest/PG dispatch and callbacks, with a controlled synthetic external AI worker.
// Real owner fixture rows are retained. This proves workflow protocol, never inference accuracy.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash, X509Certificate } = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
const net = require('node:net');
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
const stageRunId = randomUUID();
const stagePath = path.join(__dirname, 'F05-private-evidence-browser-native-stages.jsonl');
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
const load = (service, file) => require(path.join(process.cwd(), 'services', service, 'dist', file));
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
  const domain = new ForensicsDomainService(store, processor, outbox, owner, {});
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
      const result = await rpc('forensics.callbacks.ingest', body, { sub: 'controlled-worker-client', type: 'client' });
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
    const append = store.insertAuditEntryTx.bind(store);
    store.insertAuditEntryTx = async () => { throw new Error('Controlled search transaction failure'); };
    await assert.rejects(start(['person-a'])); store.insertAuditEntryTx = append;
    assert.deepEqual(await counts(), before);
    checks.push('Actual PG transaction rolls back search, tasks and dispatch on injected audit failure');
    const started = await start(['person-a', 'person-empty', 'person-error']);
    assert.equal(started.data.status, 'queued'); assert.equal(started.data.tasks.length, 3);
    assert.equal(workerEvents.filter(event => event.event === 'media').length, 0);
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
    await waitFor(() => callbacks.some(event => event.body.status === 'done' && event.body.taskId === started.data.tasks.find(task => task.personId === 'person-a').taskId), 'Partial/final fixture callbacks did not finish');
    assert.deepEqual(callbacks.filter(event => event.body.taskId === started.data.tasks.find(task => task.personId === 'person-a').taskId).map(event => event.count), [0, 1, 2, 2]);
    const final = await rpc('forensics.searches.get', undefined, {}, { searchId: started.data.id });
    assert.equal(final.data.items.length, 2); assert.equal(final.data.partialFailure, true);
    assert.equal(final.data.tasks.find(task => task.personId === 'person-empty').results.length, 0);
    assert.equal(workerEvents.filter(event => event.event === 'media' && event.kind === 'clip').length, 3);
    assert.equal(workerEvents.filter(event => event.event === 'failure').length, 0);
    checks.push('Actual dispatch worker restarts from PG retry; controlled authenticated external worker downloads exact clip/image bytes and sends partial, more partial, final, empty final and explicit error');
    const finalBody = callbacks.find(event => event.body.status === 'done' && event.body.taskId === started.data.tasks.find(task => task.personId === 'person-a').taskId).body;
    const saved = await restartedStore.getSearch('tenant-a', started.data.id);
    const callbackCount = saved.callbackHistory.total;
    await rpc('forensics.callbacks.ingest', finalBody, { sub: 'controlled-worker-client', type: 'client' });
    assert.equal((await restartedStore.getSearch('tenant-a', started.data.id)).callbackHistory.total, callbackCount);
    await rpc('forensics.callbacks.ingest', { searchId: started.data.id, taskId: finalBody.taskId, status: 'running', results: [] }, { sub: 'controlled-worker-client', type: 'client' });
    const afterLate = await restartedStore.getSearch('tenant-a', started.data.id);
    assert.equal(afterLate.tasks.find(task => task.taskId === finalBody.taskId).internalStatus, 'completed'); assert.equal(afterLate.results.length, 2);
    await assert.rejects(rpc('forensics.callbacks.ingest', finalBody, { sub: 'user-a', type: 'user' }), error => error.statusCode === 403);
    await assert.rejects(rpc('forensics.callbacks.ingest', finalBody, { sub: 'other-client', type: 'client' }), error => error.statusCode === 403);
    await assert.rejects(rpc('forensics.searches.get', undefined, { tenant: 'tenant-b' }, { searchId: started.data.id }), error => {
      rpcDenials.push({ check: 'jwt_envelope_tenant_mismatch', statusCode: error.statusCode ?? error.status,
        errorName: error.name ?? error.error ?? 'RpcError', message: safeMessage(error.message) });
      return error.statusCode === 403;
    });
    const foreignTenantRead = await rpc('forensics.searches.get', undefined, { tenant: 'tenant-b' }, { tenantId: 'tenant-b', searchId: started.data.id });
    assert.deepEqual(foreignTenantRead, { data: null });
    rpcDenials.push({ check: 'valid_foreign_tenant_scoped_read', outcome: 'no_data' });
    // Native current owner + authenticated Gateway + actual SDK reads of a controlled private GCS object.
    const support = await require('./F05-private-media-support.cjs').start({face,bases,apps});
    require('./F05-private-evidence-browser.cjs').prime();
    try {
      const capturePins = () => Object.fromEntries(Object.keys(require.cache).filter(file=>file.endsWith('.js')).flatMap(file=>{const rel=path.relative(process.cwd(),file).replaceAll('\\','/'),match=rel.match(/^(services|libs)\/([^/]+)\/dist\/(.+)\.js$/);if(!match)return[];const tail=match[3].replace(new RegExp('^services/'+match[2]+'/src/'),'');const source=match[1]+'/'+match[2]+'/src/'+tail+'.ts';if(!fs.existsSync(source))return[];assert(fs.statSync(file).mtimeMs>=fs.statSync(source).mtimeMs,'stale '+rel);return [[source,sha(fs.readFileSync(source))],[rel,sha(fs.readFileSync(file))]];}));
      const preflightPins=capturePins();
      const scopeProbe = await start(['person-a']);
      const scopeTaskId = scopeProbe.data.tasks.find(task=>task.personId==='person-a').taskId;
      const expiredGcsUrl = 'https://storage.googleapis.com/'+support.bucket+'/'+support.objectKey+'?X-Goog-Date=20000101T000000Z&X-Goog-Expires=1&X-Goog-Signature=synthetic-expired';
      const callback = {searchId:scopeProbe.data.id,taskId:scopeTaskId,status:'running',results:[{externalId:'F05-owned-evidence',personId:'person-a',cameraId:'resource-a',zoneId:'zone-a',siteId:'site-a',capturedAt:'2026-10-02T00:00:02.000Z',frameUrl:expiredGcsUrl,snippetUrl:origin+'/clip.mp4',confidence:.93}]};
      await rpc('forensics.callbacks.ingest',callback,{sub:'controlled-worker-client',type:'client'});
      const current=await rpc('forensics.searches.get',undefined,{}, {searchId:scopeProbe.data.id});
      assert.equal(current.data.items.length,1); assert.equal(current.data.status,'running');
      assert(!/storage.googleapis|X-Goog|fixture.example/.test(JSON.stringify(current.data)),'public projection leaked direct media location');
      const cachedFrame=current.data.items[0].frameUrl, reads=[];
      assert.match(cachedFrame,/^\/web-api\/media\/forensics\//);
      const positive=await support.read(cachedFrame);reads.push({name:'expired signed location still reads owned private object through authenticated proxy',...positive});
      assert.equal(positive.status,200);assert.equal(positive.bytes,face.length);assert.equal(positive.sha256,sha(face));assert.equal(positive.cacheControl,'private, no-store');
      const ranged=await support.read(cachedFrame,{range:'bytes=17-100'});reads.push({name:'actual private SDK range',...ranged});assert.equal(ranged.status,206);assert.equal(ranged.sha256,sha(face.subarray(17,101)));
      const unsupported=await support.read(current.data.items[0].snippetUrl);reads.push({name:'unsupported external location unavailable without direct fallback',...unsupported});assert.equal(unsupported.status,410);
      for(const [name,options,status] of [['anonymous',{anonymous:true},401],['wrong tenant',{tenant:'tenant-b'},404],['other site human',{subject:'user-other-site'},404],['service client',{subject:'controlled-worker-client'},403]]){
        const physicalBefore=support.physical.length,read=await support.read(cachedFrame,options);reads.push({name,...read});assert.equal(read.status,status,name);assert.equal(support.physical.length,physicalBefore,name+' touched storage before authority');
      }
      await assert.rejects(rpc('forensics.searches.get',undefined,{sub:'controlled-worker-client',type:'client'},{searchId:scopeProbe.data.id}),error=>error.statusCode===403);
      await assert.rejects(rpc('forensics.callbacks.ingest',{...callback,results:[{...callback.results[0],externalId:'F05-cross-site',siteId:'site-b'}]},{sub:'controlled-worker-client',type:'client'}),error=>error.statusCode===400);
      for(const [mode,status]of [['missing',404],['denied',503],['available',200]]){support.setMode(mode);const read=await support.read(cachedFrame);reads.push({name:'actual physical '+mode,...read});assert.equal(read.status,status);}
      const browserProof=await require('./F05-private-evidence-browser.cjs').run({support,searchId:scopeProbe.data.id,expectedFrame:cachedFrame,models,serve,bases,mode:process.argv.includes('--after-ui')?'after':'before'});
      await models.iam_principal_bindings.deleteOne({tenantId:'tenant-a',id:'binding-a'});
      const physicalBefore=support.physical.length,revoked=await support.read(cachedFrame);reads.push({name:'cached proxy after permission revoked mid-run',...revoked});assert.equal(revoked.status,404);assert.equal(support.physical.length,physicalBefore);
      await assert.rejects(rpc('forensics.searches.get',undefined,{}, {searchId:scopeProbe.data.id}),error=>error.statusCode===404);
      const stored=await restartedStore.getSearch('tenant-a',scopeProbe.data.id);assert.equal(stored.status,'running');assert.equal(stored.results.length,1);assert.equal(stored.results[0].frameUrl,expiredGcsUrl);
      const pins=Object.fromEntries(Object.keys(require.cache).filter(file=>file.endsWith('.js')).flatMap(file=>{const rel=path.relative(process.cwd(),file).replaceAll('\\','/'),match=rel.match(/^(services|libs)\/([^/]+)\/dist\/(.+)\.js$/);if(!match)return[];const tail=match[3].replace(new RegExp('^services/'+match[2]+'/src/'),'');const source=match[1]+'/'+match[2]+'/src/'+tail+'.ts';if(!fs.existsSync(source))return[];assert(fs.statSync(file).mtimeMs>=fs.statSync(source).mtimeMs,'stale '+rel);return [[source,sha(fs.readFileSync(source))],[rel,sha(fs.readFileSync(file))]];}));
      assert.deepEqual(pins,preflightPins,'F05 loaded source/dist changed during private evidence workflow');
      const receipt={status:'passed',capturedAt:new Date().toISOString(),runId:stageRunId,pgDbName,mongoDbName,searchId:scopeProbe.data.id,taskId:scopeTaskId,reads,physical:support.physical,sourcePins:pins,preflightPins,browserProof,
        limits:['Actual native IAM/Topology/Forensics/PG and Gateway media/roles/permission guards; trusted synthetic RequestUser input instead of OIDC. Installed GoogleSDK reads physical controlled loopback GCS protocol storage. Actual native callback worker remains controlled synthetic inference.', 'Expired GCS signed URL is only backend object provenance; its signature is never used for the read or returned publicly. Unsupported arbitrary external location410, physical object missing404/read denied503. Actual compiled browser status is retained separately in browserProof; before mode reproduces missing-image presentation. No staging/real messages/full-stack acceptance.']};
      fs.writeFileSync(path.join(__dirname,'F05-private-evidence-'+stageRunId+'.json'),JSON.stringify(receipt,null,2));
      checks.push('F05 native authorized owned media/range, unsupported410, missing404/denied503/recovery, wrong tenant/site/client/anonymous and cached proxy revocation all exact');
    } finally { await support.close(); }
    await assert.rejects(rpc('forensics.searches.get', undefined, {}, { searchId: started.data.id }), error => error.statusCode === 404);
    checks.push('Actual duplicate callback has no extra callback/result effect; late running does not regress completed task; wrong machine/user/tenant and revoked read scope refused');
    const receipt = { status: 'passed', layer: 'connected local owner workflow with controlled synthetic external AI worker', mongoDbName, pgDbName, identityDbName, rpcDenials,
      searchId: started.data.id, media, checks, fixtureCallbacks: callbacks.map(event => ({ status: event.body.status, taskId: event.body.taskId, retainedResults: event.count })),
      limitations: ['Synthetic worker hits prove protocol only; no inference accuracy', 'Storage signer and mTLS-to-internal-JWT edge binding are labelled fixture adapters; actual Gateway edge/machine bootstrap is outside this local test',
        'Loopback Nest RPC is plaintext; actual media/worker/callback transport uses verified TLS and client certificate on callbacks', 'This copied journey does not exercise cancel/retry; those routes exist and earlier accepted families retain their own proofs', 'Retained UUID PG/Mongo fixtures; no staging mutation or notifications'], capturedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(__dirname, 'F05-private-evidence-browser-native.json'), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt, null, 2));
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
    fs.writeFileSync(path.join(__dirname, 'F05-private-evidence-browser-native-failure.json'), JSON.stringify(receipt, null, 2));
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
  // Probe the entire contiguous fixture block, including Windows-reserved ports, before starting owners.
  let bases;
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate = 20000 + Math.floor(Math.random() * 20000), probes = [];
    try {
      for (let offset = 0; offset < 10; offset++) {
        const probe = net.createServer(); probes.push(probe);
        await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(candidate + offset, '127.0.0.1', resolve); });
      }
      bases = candidate;
    } catch (error) {
      if (!['EACCES', 'EADDRINUSE'].includes(error.code)) throw error;
    } finally { await Promise.all(probes.filter(probe => probe.listening).map(probe => new Promise(resolve => probe.close(resolve)))); }
    if (bases !== undefined) break;
  }
  assert.notEqual(bases, undefined, 'No available isolated fixture port block');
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
    await boundedStage(`owner_start_${index}`, () => Promise.race([app.listen(), new Promise((resolve, reject) => app.server.server.once('error', reject))]));
  };
  try {
    await boundedStage('seed_sites', () => models.sites.insertMany([{ id: 'site-a', tenantId: 'tenant-a' }, { id: 'site-b', tenantId: 'tenant-b' }]));
    await boundedStage('seed_cameras', () => models.cameras.insertMany([{ id: 'resource-a', cameraId: 'local-a', tenantId: 'tenant-a', siteId: 'site-a', zoneId: 'zone-a', name: 'Synthetic' }, { id: 'resource-hidden', cameraId: 'local-hidden', tenantId: 'tenant-a', siteId: 'site-hidden', name: 'Hidden' }, { id: 'resource-foreign', tenantId: 'tenant-b', siteId: 'site-b', cameraId: 'local-foreign' }]));
    await boundedStage('seed_iam_bindings', () => models.iam_principal_bindings.insertMany([{ id: 'binding-a', tenantId: 'tenant-a', principalType: 'user', principalId: 'user-a', roleId: 'role-a', scope: 'camera', scopeId: 'resource-a' }, { id: 'binding-b', tenantId: 'tenant-b', principalType: 'user', principalId: 'user-a', roleId: 'role-a', scope: 'global' }]));
    await boundedStage('seed_iam_permissions', () => models.iam_role_permissions.insertMany(['forensics.searches.execute', 'forensics.searches.read', 'recording.files.read', 'camera.registry.read'].map(permissionId => ({ tenantId: 'tenant-a', roleId: 'role-a', permissionId }))));
    await models.iam_role_permissions.create({tenantId:'tenant-a',roleId:'watchlist-read-fixture',permissionId:'watchlist.people.read'});
    await models.iam_principal_bindings.create({id:'watchlist-global-read-fixture',tenantId:'tenant-a',principalType:'user',principalId:'user-a',roleId:'watchlist-read-fixture',scope:'global'});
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
    for (const client of clients.reverse()) { await (client.onModuleDestroy?.() ?? client.close?.()); }
    for (const app of apps.reverse()) await app.close();
    await conn.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
