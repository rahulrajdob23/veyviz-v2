'use strict';
const assert = require('node:assert/strict');
const http = require('node:http'), https = require('node:https');
const { spawn, execFileSync } = require('node:child_process');
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { firstValueFrom, timeout } = require('rxjs');

exports.run = async function run(ctx) {
  const { r, id, tenantId, mongo, topology, deps, identityPort, token, nativeCertificates,
    cleanup, receipt, observe, stage, call, clients } = ctx;
  const docker = args => execFileSync('docker', args, { encoding: 'utf8', timeout: 30000, windowsHide: true }).trim();
  const inventory = () => ({ containers: docker(['ps', '-aq', '--no-trunc']).split(/\s+/).filter(Boolean).sort(),
    volumes: docker(['volume', 'ls', '-q']).split(/\s+/).filter(Boolean).sort() });
  const before = inventory(), name = `veyviz-ai-wake-${id.slice(0, 8)}`;
  receipt.brokerPreservationBefore = before;
  receipt.proofLimits.push('Actual VerneMQ1.13.0 TLS broker, native connector courier and HMAC loopback relay. Local fixture broker ACL and relay key provisioning are controlled inputs, not installed production provisioning or OS ACL proof.',
    'Only the approved mqtt-bridge service hostname is mapped to an isolated loopback native bridge handler. No product success response is fabricated.',
    'Worker pulls and received cursor are proved; no model application, inference accuracy or Applied acknowledgment is fabricated.');
  const dir = r.fs.mkdtempSync(r.path.join(require('node:os').tmpdir(), 'veyviz-ai-wake-'));
  cleanup.push(() => {
    const target = r.path.resolve(dir), expected = r.path.resolve(require('node:os').tmpdir());
    assert(target.startsWith(expected + r.path.sep) && r.path.basename(target).startsWith('veyviz-ai-wake-'));
    r.fs.rmSync(target, { recursive: true, force: true });
  });
  await call(clients.registryCreate, { body: { clientId: 'bridge-wake', displayName: 'Owned bridge input',
    requestedPurposes: ['topology_sync'], adminStatus: 'active' } });
  const issued = await call(clients.issueBootstrapToken, { body: { clientId: 'bridge-wake', ttlMinutes: 5 } });
  const csr = r.clientCsr('bridge-wake');
  const bridgeCertificate = (await call(clients.bootstrapCertificate, { body: { tenantId, clientId: 'bridge-wake',
    bootstrapToken: issued.data.bootstrapToken, csr: csr.csr } })).data;
  const pki = require('./AI06-AI07-local-pki.cjs').server();
  const files = { 'server.crt': pki.cert, 'server.key': pki.key,
    'client-ca.crt': [...nativeCertificates.device.certificateChainPem, ...bridgeCertificate.certificateChainPem].join('\n'),
    'server-ca.crt': pki.ca, 'connector.crt': nativeCertificates.device.certificatePem,
    'connector.key': nativeCertificates.device.key };
  for (const [file, contents] of Object.entries(files)) r.fs.writeFileSync(r.path.join(dir, file), contents);
  const association = Object.fromEntries(Object.entries(ctx.association).filter(([k]) => k !== 'connectorDeviceId'));
  const topic = `tenants/${tenantId}/agents/${association.connectorAgentId}/ai-notices/${association.serviceClientId}`;
  r.fs.writeFileSync(r.path.join(dir, 'vmq.acl'), `user connector-wake\ntopic read ${topic}\n\nuser bridge-wake\ntopic write ${topic}\n`);
  const port = await r.freePort();
  stage('owned_tls_broker_start');
  const digest = 'vernemq/vernemq@sha256:0810947d3c7cafd85b9a662e9dbdbaa6077d14cc9dc3da8d40c2d71466392307';
  receipt.brokerImage = digest;
  const containerId = docker(['run', '-d', '--name', name, '--label', `veyviz.fixture-run=${id}`, '--memory', '384m',
    '--cpus', '1', '-p', `127.0.0.1:${port}:8883`, '--mount', `type=bind,source=${dir},target=/fixture,readonly`,
    '-e', 'DOCKER_VERNEMQ_ACCEPT_EULA=yes', '-e', 'DOCKER_VERNEMQ_ALLOW_ANONYMOUS=on',
    '-e', 'DOCKER_VERNEMQ_PLUGINS__VMQ_PASSWD=off', '-e', 'DOCKER_VERNEMQ_PLUGINS__VMQ_ACL=on',
    '-e', 'DOCKER_VERNEMQ_VMQ_ACL__ACL_FILE=/fixture/vmq.acl',
    '-e', 'DOCKER_VERNEMQ_LISTENER__TCP__DEFAULT=127.0.0.1:0', '-e', 'DOCKER_VERNEMQ_LISTENER__TCP__LOCALHOST=127.0.0.1:0',
    '-e', 'DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT=0.0.0.0:8883',
    '-e', 'DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__CAFILE=/fixture/client-ca.crt',
    '-e', 'DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__CERTFILE=/fixture/server.crt',
    '-e', 'DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__KEYFILE=/fixture/server.key',
    '-e', 'DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__REQUIRE_CERTIFICATE=on',
    '-e', 'DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__USE_IDENTITY_AS_USERNAME=on', digest]);
  receipt.ownedBroker = { containerId, name, loopbackPort: port };
  cleanup.push(() => {
    const owned = JSON.parse(docker(['inspect', containerId]))[0];
    assert.equal(owned.Config.Labels['veyviz.fixture-run'], id); assert.equal(owned.Name, '/' + name);
    docker(['rm', '-f', '-v', containerId]);
    const after = inventory(); receipt.brokerPreservationAfter = after; assert.deepEqual(after, before);
  });
  const mqtt = require('mqtt');
  const publisher = mqtt.connect(`mqtts://localhost:${port}`, { ca: pki.ca, cert: bridgeCertificate.certificatePem,
    key: csr.key, rejectUnauthorized: true, protocolVersion: 5, reconnectPeriod: 1000, connectTimeout: 5000,
    clientId: `owned-bridge-${id.slice(0, 8)}`, clean: true });
  const mqttErrors = []; publisher.on('error', e => { mqttErrors.push(r.safeError(e)); });
  cleanup.push(() => new Promise(resolve => publisher.end(true, {}, resolve)));
  await r.deadline(new Promise(resolve => publisher.once('connect', resolve)), 'broker_mtls_ready', 45000);
  const publish = (target, payload, options = { qos: 1, retain: false }) => new Promise((resolve, reject) =>
    publisher.publish(target, payload, options, e => e ? reject(e) : resolve()));
  const { handleAiWakePublish } = r.product('mqtt-bridge', 'ai-wake-publish.js');
  const bridgePort = await r.freePort(), bridgeToken = randomBytes(32).toString('hex');
  let deliveryAvailable = true;
  const bridge = http.createServer((req, res) => {
    const supplied = Buffer.from(String(req.headers['x-internal-token'] ?? '')), required = Buffer.from(bridgeToken);
    void handleAiWakePublish(req, res, { enabled: true,
      authorized: req.method === 'POST' && req.url === '/bridge/ai-notices' && supplied.length === required.length && timingSafeEqual(supplied, required),
      publish: async (...args) => { if (!deliveryAvailable || !publisher.connected) throw new Error('owned_broker_fault'); await publish(...args); } });
  });
  await new Promise((resolve, reject) => { bridge.once('error', reject); bridge.listen(bridgePort, '127.0.0.1', resolve); });
  cleanup.push(() => { bridge.closeAllConnections(); return new Promise(resolve => bridge.close(resolve)); });
  const nativeFetch = global.fetch;
  global.fetch = (url, options) => nativeFetch(String(url) === 'http://mqtt-bridge:4000/bridge/ai-notices'
    ? `http://127.0.0.1:${bridgePort}/bridge/ai-notices` : url, options);
  cleanup.push(() => { global.fetch = nativeFetch; });
  Object.assign(process.env, { MQTT_BRIDGE_INTERNAL_BASE: 'http://mqtt-bridge:4000',
    MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN: bridgeToken, DEVICE_IDENTITY_SERVICE_HOST: '127.0.0.1',
    DEVICE_IDENTITY_SERVICE_PORT: String(identityPort), TOPOLOGY_SYNC_MQTT_ENABLED: 'true',
    MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active',
    MEASUREMENT_V2_TENANT_ALLOWLIST: tenantId, ANALYTICS_SERVICE_TLS_ENABLED: 'false',
    TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK: 'false' });
  delete process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE;
  const { RuntimeConfigDeviceIdentitySource } = r.product('topology', 'services/runtime-config-device-identity.source.js');
  const identitySource = new RuntimeConfigDeviceIdentitySource(); cleanup.push(() => identitySource.onModuleDestroy());
  const publication = await require('./AI06-AI07-publication.cjs').prepare(mongo, tenantId, cleanup, identitySource, r);
  const { TopologySyncService } = r.product('topology', 'services/topology-sync.service.js');
  deps[9] = new TopologySyncService(publication.models.sites, publication.models.zones, publication.models.cameras,
    publication.models.calibrations, publication.models.agents, publication.models.events, publication.models.criteria);
  // The running native domain instance already holds slot9; assign the native owner, not a reply leaf.
  topology.topologySync = deps[9];
  const { TopologySyncService: GatewaySync } = r.product('api-gateway', 'api/topology/topology-sync.service.js');
  const { MtlsCertificateStatusService } = r.product('api-gateway', 'auth/mtls-certificate-status.service.js');
  const { resolveServiceClientMtlsIdentity } = r.product('api-gateway', 'auth/service-client-mtls-identity.js');
  const gateway = new GatewaySync(), status = new MtlsCertificateStatusService();
  cleanup.push(() => gateway.topologyClient.close()); cleanup.push(() => status.identityClient.close());
  const httpsPort = await r.freePort(), edge = https.createServer({ key: pki.key, cert: pki.cert,
    ca: nativeCertificates.service_client.certificateChainPem, requestCert: true, rejectUnauthorized: true }, async (req, res) => {
    try {
      assert(req.socket.authorized);
      const identity = resolveServiceClientMtlsIdentity({ 'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-der-base64': req.socket.getPeerCertificate().raw.toString('base64') });
      assert.equal(identity.tenantId, tenantId); assert.equal(identity.clientId, association.serviceClientId);
      const purposes = await status.assertServiceClientCertificateActive(identity.tenantId, identity.clientId, identity.fingerprint, true);
      assert(purposes.includes('topology.sync.read'));
      const url = new URL(req.url, 'https://fixture.invalid');
      const response = url.pathname === '/api/topology/snapshot' ? await gateway.getSnapshot(identity.tenantId)
        : url.pathname === '/api/topology/changes' ? await gateway.listChanges(identity.tenantId, url.searchParams.get('after') || undefined, 100)
        : (() => { throw Object.assign(new Error('unsupported_route'), { status: 404 }); })();
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(response));
    } catch (error) { res.writeHead(error.getStatus?.() || error.status || 403, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: r.safeError(error) })); }
  });
  await new Promise((resolve, reject) => { edge.once('error', reject); edge.listen(httpsPort, '127.0.0.1', resolve); });
  cleanup.push(() => { edge.closeAllConnections(); return new Promise(resolve => edge.close(resolve)); });
  const worker = { cert: nativeCertificates.service_client.certificatePem, key: nativeCertificates.service_client.key };
  await assert.rejects(r.request(httpsPort, pki.ca, null, '/api/topology/snapshot'));
  await assert.rejects(r.request(httpsPort, pki.ca,
    { cert: nativeCertificates.device.certificatePem, key: nativeCertificates.device.key }, '/api/topology/snapshot'));
  observe('HTTPS owner pull requires separate native service-client certificate; connector identity cannot substitute', true);
  let receivedCursor = '0'; const pulls = [], nonces = new Set(), relayKey = randomBytes(32);
  async function pull(origin) {
    const response = await r.request(httpsPort, pki.ca, worker, `/api/topology/changes?after=${receivedCursor}`);
    assert.equal(response.status, 200); const data = response.body.data;
    receivedCursor = data.nextCursor;
    if (receipt.transport) receipt.transport.receivedCursor = receivedCursor;
    pulls.push({ origin, receivedCursor, eventIds: data.changes.map(x => x.eventId), at: new Date().toISOString() });
    return data;
  }
  const relayPort = await r.freePort(), relay = http.createServer(async (req, res) => {
    try {
      assert.equal(req.url, '/v1/wake'); assert.equal(req.method, 'POST');
      const chunks = []; let size = 0; for await (const chunk of req) { size += chunk.length; assert(size <= 2048); chunks.push(chunk); }
      const bytes = Buffer.concat(chunks), sig = Buffer.from(String(req.headers['x-veyviz-relay-signature'] ?? ''));
      const expected = Buffer.from(createHmac('sha256', relayKey).update(bytes).digest('hex'));
      assert(sig.length === expected.length && timingSafeEqual(sig, expected));
      const body = JSON.parse(bytes); assert.deepEqual(body.association, association); assert.equal(body.schemaVersion, 'veyviz.ai-local-wake.v1.target');
      assert(!nonces.has(body.nonce)); nonces.add(body.nonce);
      await pull('authenticated_native_courier');
      res.writeHead(204, { 'X-Veyviz-Relay-Ack': createHmac('sha256', relayKey).update(Buffer.concat([bytes, Buffer.from(':ack')])).digest('hex') }); res.end();
    } catch { res.writeHead(403); res.end(); }
  });
  await new Promise((resolve, reject) => { relay.once('error', reject); relay.listen(relayPort, '127.0.0.1', resolve); });
  cleanup.push(() => { relay.closeAllConnections(); return new Promise(resolve => relay.close(resolve)); });
  const child = spawn('python.exe', [r.path.join(__dirname, 'AI06-AI07-connector-courier.py')], {
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const statuses = []; let line = '', childFailure;
  receipt.transport = { receivedCursor, pulls, statuses, mqttErrors, appliedClaim: false };
  child.stdout.on('data', bytes => { line += bytes; let end; while ((end = line.indexOf('\n')) >= 0) {
    const message = line.slice(0, end); line = line.slice(end + 1); try { statuses.push(JSON.parse(message)); } catch { childFailure = 'invalid_courier_status'; } } });
  child.stderr.on('data', bytes => { childFailure = String(bytes).replace(/https?:\/\/\S+|eyJ[A-Za-z0-9_.-]+/g, '[redacted]').slice(0, 300); });
  child.on('error', error => { childFailure = r.safeError(error).message; });
  cleanup.push(async () => { if (child.exitCode !== null) return;
    child.stdin.write(JSON.stringify({ operation: 'stop' }) + '\n');
    await r.deadline(new Promise(resolve => child.once('exit', resolve)), 'courier_stop', 8000); });
  child.stdin.write(JSON.stringify({ connectorSource: 'E:/vw/v41-connector/src', association,
    manifest: { schemaVersion: 'veyviz.ai-local-relay.v1.target', association, transport: 'authenticated_loopback',
      endpointRef: `loopback-${relayPort}`, allowedPeerRef: 'owned-worker', accessControlRequired: true },
    relayKeyHex: relayKey.toString('hex'), brokerUri: `mqtts://localhost:${port}`, serverCaPath: r.path.join(dir, 'server-ca.crt'),
    connectorCertPath: r.path.join(dir, 'connector.crt'), connectorKeyPath: r.path.join(dir, 'connector.key') }) + '\n');
  async function until(predicate, label, ms = 20000) {
    const end = Date.now() + ms; while (!predicate()) { if (childFailure) throw new Error(childFailure);
      if (Date.now() >= end) { receipt.transportWaitFailure = { label, publisherConnected: publisher.connected,
        courierExitCode: child.exitCode, latestStatuses: statuses.slice(-8), receivedCursor }; throw new Error(`deadline:${label}`); }
      await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  await until(() => statuses.some(x => x.kind === 'subscribed' && x.status.mqttSubscriptionReady) && pulls.length > 0, 'assigned_subscription_and_reconcile');
  stage('native_publish_broker_courier_https_pull');
  const published = await publication.publish(1);
  await until(() => receivedCursor === published.cursor, 'notice_to_owner_cursor');
  const nativeEvents = await publication.models.events.find({ tenantId }).sort({ seq: 1 }).lean();
  assert(pulls.some(x => x.eventIds.includes(nativeEvents.at(-1).eventId)));
  observe('actual native publication reaches assigned native TLS MQTT courier then authenticated HTTPS owner pull', true,
    { cursor: receivedCursor, eventIds: nativeEvents.map(x => x.eventId), brokerSubscriptionReady: true });
  const baselineCount = nativeEvents.length;
  const fresh = () => ({ schemaVersion: 'veyviz.ai-wake.v1', kind: 'ai.sync.changed', family: 'topology',
    noticeId: r.randomUUID(), tenantId, connectorAgentId: association.connectorAgentId, serviceClientId: association.serviceClientId,
    associationVersion: association.associationVersion, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() });
  const repeat = fresh(); await publish(topic, JSON.stringify(repeat)); await publish(topic, JSON.stringify(repeat));
  await new Promise(resolve => setTimeout(resolve, 1400));
  assert.equal(await publication.models.events.countDocuments({ tenantId }), baselineCount);
  assert.equal(receivedCursor, published.cursor);
  observe('duplicate MQTT hints never create additional owner journal rows or pretend application', true);
  const newerHint = fresh(), olderHint = { ...fresh(), createdAt: new Date(Date.now() - 5000).toISOString() };
  await publish(topic, JSON.stringify(newerHint)); await publish(topic, JSON.stringify(olderHint));
  await new Promise(resolve => setTimeout(resolve, 1400));
  assert.equal(receivedCursor, published.cursor); assert.equal(await publication.models.events.countDocuments({ tenantId }), baselineCount);
  observe('out-of-order valid hints reconcile the current owner cursor without regressing or duplicating journal events', true,
    { receivedCursor, newerNoticeId: newerHint.noticeId, olderNoticeId: olderHint.noticeId });
  const omittedStart = receivedCursor;
  process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'false'; const missed = await publication.publish(2);
  await new Promise(resolve => setTimeout(resolve, 1200)); assert.equal(receivedCursor, omittedStart);
  const recovered = await pull('worker_poll_after_omitted_hint'); assert.equal(receivedCursor, missed.cursor);
  assert(recovered.changes.length > 0);
  observe('omitted hint recovers through actual HTTPS cursor polling', true, { cursor: receivedCursor, eventIds: recovered.changes.map(x => x.eventId) });
  const invalidStart = pulls.length;
  await publish(topic, JSON.stringify({ ...fresh(), associationVersion: association.associationVersion + 1 }));
  await publish(topic, JSON.stringify({ ...fresh(), createdAt: new Date(Date.now() - 120000).toISOString(), expiresAt: new Date(Date.now() - 60000).toISOString() }));
  await new Promise(resolve => setTimeout(resolve, 1400)); assert.equal(pulls.length, invalidStart);
  observe('native connector ignores mismatched association version and expired broker inputs', true);
  stage('broker_disconnect_and_poll_recovery');
  docker(['stop', '-t', '1', containerId]);
  await until(() => !publisher.connected, 'publisher_disconnect');
  process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'true'; const disconnected = await publication.publish(3);
  const recoveredWithoutBroker = await pull('worker_poll_after_actual_broker_stop');
  assert.equal(receivedCursor, disconnected.cursor); assert(recoveredWithoutBroker.changes.length > 0);
  observe('actual broker outage does not block native commit or authenticated polling recovery', true,
    { cursor: receivedCursor, eventIds: recoveredWithoutBroker.changes.map(x => x.eventId) });
  docker(['start', containerId]);
  await until(() => publisher.connected, 'broker_restart', 45000);
  await until(() => statuses.at(-1)?.status.mqttSubscriptionReady, 'native_courier_resubscription', 30000);
  const priorVersion = association.associationVersion;
  const current = await ctx.store.getServiceClient(tenantId, 'worker-wake');
  await call(clients.registryUpdate, { clientId: 'worker-wake', body: { aiWorkerAssignment: {
    expectedAssociationVersion: priorVersion, action: 'enable', connectorDeviceId: current.aiWorkerAssignment.connectorDeviceId,
    connectorAgentId: current.aiWorkerAssignment.connectorAgentId, cameraRefs: current.aiWorkerAssignment.cameraRefs,
    scopeRefs: current.aiWorkerAssignment.scopeRefs, requestedCapabilityVersions: current.aiWorkerAssignment.requestedCapabilityVersions,
    kinds: current.aiWorkerAssignment.kinds } } });
  const actualRotated = (await identitySource.loadAiWakeAssociations(tenantId))[0];
  assert.equal(actualRotated.associationVersion, priorVersion + 1);
  Object.assign(association, Object.fromEntries(Object.entries(actualRotated).filter(([k]) => k !== 'connectorDeviceId')));
  child.stdin.write(JSON.stringify({ operation: 'rotate', association }) + '\n');
  await until(() => statuses.some(x => x.kind === 'rotated' && x.status.associationVersion === association.associationVersion), 'native_local_manifest_rotation');
  await new Promise(resolve => setTimeout(resolve, 1300)); const oldVersionPulls = pulls.length;
  await publish(topic, JSON.stringify({ ...fresh(), associationVersion: priorVersion }));
  await new Promise(resolve => setTimeout(resolve, 1300)); assert.equal(pulls.length, oldVersionPulls);
  const rotatedPublication = await publication.publish(4);
  await until(() => receivedCursor === rotatedPublication.cursor, 'rotated_notice_to_https_cursor');
  observe('actual assignment rotation rejects previous-version hints and current-version publication recovers via native courier', true,
    { priorVersion, currentVersion: association.associationVersion, cursor: receivedCursor });
  const allBefore = await publication.models.events.find({ tenantId }).sort({ seq: 1 }).lean();
  const cold = await require('mongoose').createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',
    { dbName: ctx.database, serverSelectionTimeoutMS: 5000 }).asPromise();
  try { const raw = await cold.db.collection(publication.models.events.collection.name).find({ tenantId }).sort({ seq: 1 }).toArray();
    assert.deepEqual(raw, allBefore); observe('fresh independent Mongo journal matches every native owner event exactly', true); }
  finally { await cold.close(); }
  receipt.transport = { receivedCursor, pulls, statuses, mqttErrors, appliedClaim: false };
  const { createHash } = require('node:crypto');
  const digestRows = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  receipt.finalColdExpected = { mongo: {}, postgres: {} };
  for (const key of ['events', 'calibrations', 'criteria', 'counters']) {
    const model = publication.models[key], rows = await mongo.db.collection(model.collection.name).find({ tenantId }).sort({ _id: 1 }).toArray();
    receipt.finalColdExpected.mongo[key] = { collection: model.collection.name, count: rows.length, sha256: digestRows(rows) };
  }
  for (const [key, table, order] of [['clients', 'device_identity_service_clients', 'client_id'],
    ['deviceCertificates', 'device_identity_device_certificates', 'serial'],
    ['workerCertificates', 'device_identity_service_client_certificates', 'serial'],
    ['configuration', 'forensics_ai_execution_configurations', 'service_client_id,revision'],
    ['assignmentAudit', 'device_identity_ai_assignment_audit', 'client_id,association_version']]) {
    const rows = (await ctx.store.db.query(`select * from ${table} where tenant_id=$1 order by ${order}`, [tenantId])).rows;
    receipt.finalColdExpected.postgres[key] = { table, order, count: rows.length, sha256: digestRows(rows) };
  }
};
