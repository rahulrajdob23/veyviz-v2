'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), https = require('node:https');
const assert = require('node:assert/strict'), mongoose = require('mongoose');
const { randomUUID, createHash, createHmac } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const r = require('../ai-sync/runtime.cjs'), identityFixture = require('../ai-sync/identity.cjs');
const root = path.resolve(__dirname, '../../../..'), runId = randomUUID(), tenantId = `w04-machine-${runId}`;
const dbName = `workflow_w04_machine_${runId.replaceAll('-', '')}`, personId = randomUUID();
const prefix = path.join(__dirname, `withdrawal-machine-reconnect-${new Date().toISOString().replaceAll(':', '-')}-${runId}`);
const cleanup = [], pins = [], sha = bytes => createHash('sha256').update(bytes).digest('hex');
const proof = { status: 'running', runId, tenantId, dbName, checks: [], pins,
  limits: ['Actual native DeviceIdentity PostgreSQL bootstrap/certificate/active-purpose authority, verified HTTPS peer, Gateway Watchlist proxy, Watchlist Mongo/Redis and Alerts current lookup.',
    'Fixture HTTPS edge invokes native certificate identity/status and enforces native returned watchlist.sync.read; deployed ingress/full OIDC guard chain is not proved.',
    'Actual integration-dispatcher signed HTTPS delivery/state and native DeviceIdentity subscription RPC. Approved synthetic HTTPS hostname maps only to capped loopback TLS transport; no external traffic.',
    'Snapshot/delta receipt and webhook200 are RECEIVED/DELIVERED only. No Watchlist Applied owner contract or independent matcher/index implementation exists in inspected sources/local AI mock tools; no inference/application claim.',
    'Synthetic owned initial PNG/profile input through native DTO/controller; no external storage/provider/message. Already-admitted Alerts finish race remains separate; this proves fresh current lookup refusal. Retained datasets are not deleted.'] };
function product(owner, file) { const source = `services/${owner}/src/${file}.ts`, dist = `services/${owner}/dist/${file}.js`;
  assert(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs, `stale:${source}`);
  if (!pins.some(p => p.source === source)) pins.push({ source, dist, sourceSha: sha(fs.readFileSync(path.join(root, source))), distSha: sha(fs.readFileSync(path.join(root, dist))) });
  return require(path.join(root, dist)); }
function unused(name) { return new Proxy({}, { get(_, key) { if (key === 'then' || typeof key === 'symbol' || /^onModule|^onApplication/.test(key)) return undefined; return () => { throw Error(`unused_fixture_leaf:${name}:${String(key)}`); }; } }); }
function checked(name, observed) { proof.checks.push({ name, passed: true, observed }); }
const mongoUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
async function owner() {
  const c = await mongoose.createConnection(mongoUri, { dbName, serverSelectionTimeoutMS: 5000, maxPoolSize: 5 }).asPromise(); cleanup.push(() => c.close());
  const model = (file, schema) => c.model(schema, product('watchlist', `models/${file}`)[schema]);
  const people = model('watchlist-person.model', 'WatchlistPersonSchema'), matches = model('watchlist-match.model', 'WatchlistMatchSchema'), subscribers = model('watchlist-subscriber.model', 'WatchlistSubscriberSchema'), sync = model('watchlist-sync-config.model', 'WatchlistSyncConfigSchema'), policies = model('watchlist-policy.model', 'WatchlistPolicySchema');
  await Promise.all([people, matches, subscribers, sync, policies].map(m => m.init()));
  const { WatchlistStore } = product('watchlist', 'services/watchlist.store'), { WatchlistService } = product('watchlist', 'services/watchlist.service'), { StorageService } = product('watchlist', 'services/storage.service');
  const store = new WatchlistStore(people, matches, subscribers, sync, policies); await store.onModuleInit(); cleanup.push(() => store.redis?.status !== 'end' ? store.onModuleDestroy() : undefined);
  const storage = new StorageService(); assert.equal(storage.isEnabled(), false);
  const service = new WatchlistService(store, storage), { WatchlistDomainService } = product('watchlist', 'domains/watchlist/watchlist.service'), { WatchlistDomainController } = product('watchlist', 'domains/watchlist/watchlist.controller');
  const domain = new WatchlistDomainService(service, unused('policy'), unused('purge'), unused('topology'));
  const { HttpRpcExceptionFilter } = product('watchlist', 'http-rpc-exception.filter');
  const port = await r.freePort(); const app = await r.tcpOwner([WatchlistDomainController], [{ provide: WatchlistDomainService, useValue: domain }], port, new HttpRpcExceptionFilter()); cleanup.push(() => app.close());
  Object.assign(process.env, { WATCHLIST_SERVICE_HOST: '127.0.0.1', WATCHLIST_SERVICE_PORT: String(port) });
  const { WatchlistService: Proxy } = product('api-gateway', 'api/watchlist/watchlist.service');
  const { AppI18nService } = product('api-gateway', 'i18n/app-i18n.service');
  return { c, people, matches, store, domain, controller: new WatchlistDomainController(domain), app, proxy: new Proxy(new AppI18nService(undefined)) };
}
async function closeServer(server) { if (server.listening) await new Promise((yes, no) => server.close(error => error ? no(error) : yes())); }
async function waitDue(db, dispatcher, subscription) { const state = await dispatcher.loadDeliveryState(dispatcher.deliveryStates(db), subscription); const delay = Math.max(0, new Date(state.nextRetryAt || 0).getTime() - Date.now()) + 30; assert(delay < 10000); if (delay) await new Promise(yes => setTimeout(yes, delay)); }
async function main() { try {
  proof.driverSha = sha(fs.readFileSync(__filename)); proof.helperPins = ['../ai-sync/runtime.cjs', '../ai-sync/identity.cjs'].map(file => ({ file, sha: sha(fs.readFileSync(path.join(__dirname, file))) }));
  for (const key of Object.keys(process.env)) if (/^(GCS_|GOOGLE_APPLICATION|INTERNAL_SERVICE|DEVICE_IDENTITY_INTERNAL|WATCHLIST_|INGEST_API|INGEST_BOOTSTRAP)/.test(key) && /TOKEN|CERT|KEY|TLS|BUCKET|CREDENTIAL|BASE|ENDPOINT|CACHE/.test(key)) delete process.env[key];
  Object.assign(process.env, { NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: randomUUID(), INTERNAL_SERVICE_TLS_ENABLED: 'false', DEVICE_IDENTITY_SERVICE_TLS_ENABLED: 'false', WATCHLIST_SERVICE_TLS_ENABLED: 'false', WATCHLIST_DURABLE_AUTHORITY: 'mongodb', WATCHLIST_REDIS_URL: 'redis://127.0.0.1:51471', WATCHLIST_CHANGE_STREAM: `fixture:w04:machine:${runId}`, MTLS_CERT_STATUS_CACHE_TTL_MS: '0', DISPATCHER_SIGNING_SECRET: randomUUID() });
  delete process.env.GCS_WATCHLIST_BUCKET; delete process.env.WATCHLIST_REDIS_URL_FILE;
  const edgePort = await r.freePort(); process.env.INGEST_API_BASE = `https://127.0.0.1:${edgePort}`; process.env.INGEST_BOOTSTRAP_API_BASE = process.env.INGEST_API_BASE;
  const identity = await r.deadline(identityFixture.prepare(tenantId, cleanup), 'native_identity_setup', 60000); proof.identityDatabase = identity.database;
  for (const file of r.sourceFiles) if (file.includes('/src/')) { const dist = file.replace('/src/', '/dist/').replace(/\.ts$/, '.js'); assert(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, file)).mtimeMs, `stale:${file}`); pins.push({ source: file, dist, sourceSha: sha(fs.readFileSync(path.join(root, file))), distSha: sha(fs.readFileSync(path.join(root, dist))) }); }
  const worker = await identity.bootstrap('owned-watchlist-reader', ['watchlist_sync']), denied = await identity.bootstrap('owned-alerts-only', ['alerts_ingest']);
  proof.machine = { clientId: worker.clientId, fingerprint: worker.fingerprint, persisted: worker.certificatePersisted, purpose: 'watchlist_sync' };
  const first = await owner(); let current = first;
  const { resolveServiceClientMtlsIdentity } = product('api-gateway', 'auth/service-client-mtls-identity'), { MtlsCertificateStatusService } = product('api-gateway', 'auth/mtls-certificate-status.service');
  const statusOwner = new MtlsCertificateStatusService(); cleanup.push(() => statusOwner.identityClient.close());
  const pki = r.serverPki(); const edge = https.createServer({ key: pki.key, cert: pki.cert, ca: worker.chain, requestCert: true, rejectUnauthorized: true }, async (req, res) => {
    try { assert(req.socket.authorized); const peer = req.socket.getPeerCertificate(); const principal = resolveServiceClientMtlsIdentity({ 'x-client-cert-verified': 'SUCCESS', 'x-client-cert-der-base64': peer.raw.toString('base64') });
      assert(principal.verified && principal.tenantId && principal.clientId && principal.fingerprint);
      const permissions = await statusOwner.assertServiceClientCertificateActive(principal.tenantId, principal.clientId, principal.fingerprint, true);
      if (!permissions.includes('watchlist.sync.read')) throw Object.assign(Error('watchlist_capability_required'), { status: 403 });
      const url = new URL(req.url, 'https://fixture.invalid'); let result;
      if (url.pathname === '/api/watchlist/snapshot') result = await current.proxy.getSnapshot(principal.tenantId);
      else if (url.pathname === '/api/watchlist/changes') result = await current.proxy.listChanges(principal.tenantId, url.searchParams.get('after') || undefined, Number(url.searchParams.get('limit') || 100));
      else throw Object.assign(Error('fixture_route_not_found'), { status: 404 });
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(result));
    } catch (error) { (proof.edgeErrors ??= []).push(r.safeError(error)); res.writeHead(error.getStatus?.() || error.status || error.statusCode || 500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: r.safeError(error) })); }
  }); await new Promise(yes => edge.listen(edgePort, '127.0.0.1', yes)); cleanup.push(() => closeServer(edge));
  const get = (route, client = worker) => r.request(edgePort, pki.ca, client, route);
  await assert.rejects(get('/api/watchlist/snapshot', null)); const alien = r.serverPki(); await assert.rejects(get('/api/watchlist/snapshot', { cert: alien.cert, key: alien.key })); assert.equal((await get('/api/watchlist/snapshot', denied)).status, 403);
  assert.equal(await first.people.countDocuments({ tenantId }), 0); checked('Native-issued certificate, verified peer and active watchlist purpose; missing/untrusted/wrong-purpose refused unchanged', { fingerprint: worker.fingerprint, wrongPurposeStatus: 403 });
  const tokenPayload = body => ({ tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...body });
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=';
  await first.controller.create(tokenPayload({ body: { id: personId, name: 'Owned W04 initial', riskLevel: 'low', faces: [{ dataUrl: png }] } }));
  const initial = await get('/api/watchlist/snapshot?tenantId=foreign-not-selected'); assert.equal(initial.status, 200); assert.deepEqual(initial.body.data.people.map(p => p.id), [personId]);
  const cursor = initial.body.data.nextCursor; assert(cursor); proof.receivedOnlyCheckpoint = { cursor, personId, state: 'received_snapshot', applied: false };
  const receiverPort = await r.freePort(), webhookUrl = `https://owned-w04.fixture.invalid:${receiverPort}/withdrawal`;
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = webhookUrl;
  const events = []; let loseDeleteAck = true;
  const receiver = https.createServer({ key: pki.key, cert: pki.cert }, async (req, res) => { try { assert.equal(req.url, '/withdrawal'); const chunks = []; let size = 0; for await (const chunk of req) { size += chunk.length; assert(size <= 65536); chunks.push(chunk); }
    const raw = Buffer.concat(chunks).toString(), expected = 'sha256=' + createHmac('sha256', process.env.DISPATCHER_SIGNING_SECRET).update(String(req.headers['x-veyviz-event-id']) + '.' + req.headers['x-veyviz-timestamp'] + '.' + raw).digest('hex'); assert.equal(req.headers['x-veyviz-signature'], expected);
    const event = JSON.parse(raw); assert.equal(event.tenantId, tenantId); assert.equal(event.personId, personId); events.push({ eventId: event.eventId, cursor: event.cursor, type: event.type, signatureVerified: true });
    if (event.type === 'watchlist.person.delete' && loseDeleteAck) { loseDeleteAck = false; req.socket.destroy(); return; } res.writeHead(200); res.end('received');
  } catch (error) { proof.receiverError = r.safeError(error); res.writeHead(400); res.end('refused'); } });
  await new Promise(yes => receiver.listen(receiverPort, '127.0.0.1', yes)); cleanup.push(() => closeServer(receiver));
  const idClient = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: Number(process.env.DEVICE_IDENTITY_SERVICE_PORT) } }); cleanup.push(() => idClient.close());
  const { SERVICE_CLIENT_IDENTITY_COMMANDS } = require('@veyviz/contracts'); const identityRpc = (cmd, body) => firstValueFrom(idClient.send({ cmd }, { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...body }).pipe(timeout(12000)));
  await identityRpc(SERVICE_CLIENT_IDENTITY_COMMANDS.integrationSubscriptionUpsert, { clientId: worker.clientId, domain: 'watchlist', body: { enabled: true, webhookUrl, subscribedEvents: ['watchlist.person.upsert', 'watchlist.person.delete'] } });
  const configurations = await identityRpc('integration.subscriptions.list-enabled', { domains: ['watchlist'] }); assert(configurations.data.every(row => row.tenantId === tenantId)); const subscription = configurations.data.find(row => row.clientId === worker.clientId); assert(subscription);
  const dispatcherPath = path.join(root, 'services/integration-dispatcher/src/lib.mjs'), dispatcherHash = sha(fs.readFileSync(dispatcherPath)), dispatcher = await import(pathToFileURL(dispatcherPath));
  const fetchLeaf = (target, init) => new Promise((yes, no) => { assert.equal(target, webhookUrl); const request = https.request({ hostname: '127.0.0.1', port: receiverPort, path: '/withdrawal', method: 'POST', ca: pki.ca, rejectUnauthorized: true, headers: init.headers, signal: init.signal, agent: false }, response => { response.resume(); response.once('end', () => yes(new Response(null, { status: response.statusCode }))); }); request.on('error', no); request.end(init.body); });
  const dispatchOptions = { watchlistChangeStream: process.env.WATCHLIST_CHANGE_STREAM, fetchImpl: fetchLeaf, requestTimeoutMs: 2000, reportDeliveryState: (sub, body) => identityRpc('integration.subscriptions.report-delivery-state', { clientId: sub.clientId, domain: sub.domain, body }) };
  await dispatcher.ensureDeliveryStateIndexes(first.c.db); await dispatcher.processSubscription(first.c.db, first.store.redis, subscription, dispatchOptions); assert.equal((await dispatcher.loadDeliveryState(dispatcher.deliveryStates(first.c.db), subscription)).lastAckedCursor, cursor); assert.equal(events.length, 0);
  await first.controller.update(tokenPayload({ id: personId, body: { name: 'Owned W04 edited', similarityThreshold: 0.91 } }));
  const updated = await get(`/api/watchlist/changes?after=${cursor}`); assert.equal(updated.status, 200); assert.equal(updated.body.data.changes[0].person.name, 'Owned W04 edited');
  await dispatcher.processSubscription(first.c.db, first.store.redis, subscription, dispatchOptions); assert.equal(events.length, 1); assert.equal(events[0].type, 'watchlist.person.upsert');
  await closeServer(receiver); await first.controller.delete(tokenPayload({ id: personId })); await dispatcher.processSubscription(first.c.db, first.store.redis, subscription, dispatchOptions);
  const outage = await dispatcher.loadDeliveryState(dispatcher.deliveryStates(first.c.db), subscription); assert.equal(outage.lastAckedCursor, updated.body.data.nextCursor); assert.equal(outage.consecutiveFailures, 1); assert(outage.nextRetryAt instanceof Date);
  await first.app.close(); await first.store.onModuleDestroy(); current = await owner();
  const reconnect = await get(`/api/watchlist/changes?after=${cursor}`); assert.equal(reconnect.status, 200); const changes = reconnect.body.data.changes; assert.deepEqual(changes.map(change => change.type), ['watchlist.person.upsert', 'watchlist.person.delete']); const deleted = changes[1];
  const snapshot = await get('/api/watchlist/snapshot'); assert.equal(snapshot.status, 200); assert.deepEqual(snapshot.body.data.people, []);
  const coldRow = await current.people.findOne({ tenantId, personId }).lean(); assert.equal(coldRow.withdrawal.eventId, deleted.eventId); assert.equal(coldRow.person, undefined); assert.equal(coldRow.faces, undefined);
  await new Promise(yes => receiver.listen(receiverPort, '127.0.0.1', yes)); await waitDue(current.c.db, dispatcher, subscription); await dispatcher.processSubscription(current.c.db, current.store.redis, subscription, dispatchOptions);
  const lost = await dispatcher.loadDeliveryState(dispatcher.deliveryStates(current.c.db), subscription); assert.equal(lost.lastAckedCursor, outage.lastAckedCursor); assert.equal(lost.consecutiveFailures, 2);
  await waitDue(current.c.db, dispatcher, subscription); await dispatcher.processSubscription(current.c.db, current.store.redis, subscription, dispatchOptions);
  const delivered = await dispatcher.loadDeliveryState(dispatcher.deliveryStates(current.c.db), subscription); assert.equal(delivered.lastAckedCursor, deleted.cursor); assert.equal(delivered.consecutiveFailures, 0);
  const deliveries = events.filter(e => e.type === 'watchlist.person.delete'); assert.equal(deliveries.length, 2); assert.deepEqual(deliveries[0], deliveries[1]); assert.equal(new Set(deliveries.map(e => e.eventId)).size, 1);
  const publicConfig = await identityRpc(SERVICE_CLIENT_IDENTITY_COMMANDS.integrationSubscriptionGet, { clientId: worker.clientId, domain: 'watchlist' }); assert.equal(publicConfig.data.lastAckedCursor, deleted.cursor);
  assert.deepEqual((await get(`/api/watchlist/changes?after=${cursor}`)).body.data, reconnect.body.data);
  checked('Cold actual Mongo/Redis owner and new TLS connection replay edit+withdrawal; native signed webhook outage/lostACK retry preserves one logical event and owner delivery checkpoint', { initialCursor: cursor, editCursor: updated.body.data.nextCursor, deleteCursor: deleted.cursor, deleteEventId: deleted.eventId, physicalDeleteReceipts: 2, logicalDeleteEvents: 1, receiverSignaturesVerified: events.every(e => e.signatureVerified), deliveredCursor: publicConfig.data.lastAckedCursor, workerApplied: false });
  const { WatchlistEventsService } = product('alerts', 'services/watchlist-events.service'); const alertLookup = new WatchlistEventsService(); alertLookup.onModuleInit(); cleanup.push(() => alertLookup.onModuleDestroy());
  assert.equal(await alertLookup.getPerson(tenantId, personId), null); const threshold = await alertLookup.resolveMatchThreshold(tenantId, personId); assert.equal(threshold.resolved, false);
  checked('Actual Alerts fresh current-profile/threshold RPC refuses withdrawn identity after reconnect', { person: null, thresholdResolved: false, admittedInFlightRaceProved: false });
  assert.equal(sha(fs.readFileSync(dispatcherPath)), dispatcherHash); proof.dispatcherSourceSha = dispatcherHash;
  for (const pin of pins) { assert.equal(sha(fs.readFileSync(path.join(root, pin.source))), pin.sourceSha); assert.equal(sha(fs.readFileSync(path.join(root, pin.dist))), pin.distSha); }
  for (const pin of proof.helperPins) assert.equal(sha(fs.readFileSync(path.join(__dirname, pin.file))), pin.sha);
  assert.equal(sha(fs.readFileSync(__filename)), proof.driverSha); proof.status = 'passed';
} catch (error) { proof.status = 'failed_setup_or_oracle'; proof.error = r.safeError(error); proof.frames = String(error.stack || '').split('\n').slice(1, 5); process.exitCode = 1; }
finally { for (const close of cleanup.reverse()) try { await r.deadline(Promise.resolve().then(close), 'cleanup', 10000); } catch (error) { (proof.cleanupErrors ??= []).push(r.safeError(error)); proof.status = 'cleanup_failed'; process.exitCode = 1; } proof.resourcesClosed = !proof.cleanupErrors?.length; fs.writeFileSync(prefix + '.json', JSON.stringify(proof, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ receipt: path.basename(prefix + '.json'), status: proof.status, checks: proof.checks.length, error: proof.error })); } }
main();
