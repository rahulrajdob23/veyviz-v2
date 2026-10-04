'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const https = require('node:https');
const { createConnection } = require('mongoose');
const { fs, path, product, hashes, deadline, freePort, tcpOwner, serverPki, request, safeError, randomUUID } = require('./runtime.cjs');
const { prepare: preparePublication } = require('./publication.cjs');
const { prepare: prepareIdentity } = require('./identity.cjs');
const output = path.join(__dirname, 'ai-sync-real-owners.json');
const runId = randomUUID().replaceAll('-', '');
const tenantId = `sync-${runId.slice(0, 16)}`;
const database = `workflow_ai_sync_${runId}`;
const mongoUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const cleanup = [];
const receipt = { capturedAt: new Date().toISOString(), runId, tenantId, database, status: 'pending', checks: [], findings: [], stages: [], proofLimits: [
  'Actual compiled Topology publication/snapshot/change/report owners, Analytics capability handler, DeviceIdentity PostgreSQL owner, Gateway forwarding and certificate-status service.',
  'Initial sites/cameras are controlled real Mongo store fixtures; this does not prove their human onboarding APIs.',
  'Fixture HTTPS edge derives identity only from verified TLS peer and invokes actual identity/capability services; not deployed ingress, OIDC or complete Gateway guard acceptance.',
  'Topology capability is tenant-wide. No camera-specific assignment authority is present on these snapshot/change routes.',
  'Worker key/CSR/certificate transport and received cursor checkpoint are synthetic fixture inputs. No independent external worker implementation or applied rule execution is proved.',
  'No wake/MQTT delivery, video decode, inference accuracy, staging mutation, deployment or external notifications.',
  'Retained-event deletion is a labeled store fault seam inside this UUID fixture DB, not a supported product retention API.',
] };
function stage(name) { receipt.stages.push({ name, at: new Date().toISOString() }); fs.writeFileSync(path.join(__dirname, 'ai-sync-current-stage.json'), JSON.stringify({ runId, database, stages: receipt.stages }, null, 2) + '\n'); }
function checked(name, passed = true, observed) { receipt.checks.push({ name, passed, ...(observed ? { observed } : {}) }); if (!passed) receipt.findings.push(name); }
function assertHttp(result, expected = 200) { assert.equal(result.status, expected, `HTTPS status ${result.status}: ${JSON.stringify(result.body).slice(0, 200)}`); return result.body; }
async function coldReport() {
  const connection = await deadline(createConnection(mongoUri, { dbName: database, serverSelectionTimeoutMS: 8000 }).asPromise(), 'cold_connect');
  try { const { AiSyncReportEntity, AiSyncReportSchema } = product('topology', 'models/ai-sync-report.model.js'); return await connection.model(AiSyncReportEntity.name, AiSyncReportSchema).findOne({ tenantId, serviceClientId: 'worker-sync' }).lean(); }
  finally { await connection.close(); }
}
async function edge(port, server, issuerCa, gatewaySync, aiSync, statusOwner) {
  const { resolveServiceClientMtlsIdentity } = product('api-gateway', 'auth/service-client-mtls-identity.js');
  const { AiConfigurationAppliedRequestSchema } = require('@veyviz/contracts');
  const app = https.createServer({ key: server.key, cert: server.cert, ca: issuerCa, requestCert: true, rejectUnauthorized: true }, async (req, res) => {
    try {
      assert(req.socket.authorized, 'fixture TLS socket must be authorized');
      const peer = req.socket.getPeerCertificate();
      const identity = resolveServiceClientMtlsIdentity({ 'x-client-cert-verified': 'SUCCESS', 'x-client-cert-der-base64': peer.raw.toString('base64') });
      if (!identity.verified || !identity.tenantId || !identity.clientId || !identity.fingerprint) throw Object.assign(new Error('verified_peer_identity_required'), { status: 401 });
      const permissions = await statusOwner.assertServiceClientCertificateActive(identity.tenantId, identity.clientId, identity.fingerprint, true);
      if (!permissions.includes('topology.sync.read')) throw Object.assign(new Error('topology_capability_required'), { status: 403 });
      const user = { tenantId: identity.tenantId, sub: identity.clientId, principalType: 'client', authnMethod: 'service-client-mtls', permissions };
      const url = new URL(req.url, 'https://fixture.invalid');
      let body;
      if (req.method === 'POST') {
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 16384) throw Object.assign(new Error('fixture_body_limit'), { status: 413 }); chunks.push(chunk); }
        body = JSON.parse(Buffer.concat(chunks).toString());
      }
      let result;
      if (url.pathname === '/api/topology/snapshot') result = await gatewaySync.getSnapshot(identity.tenantId);
      else if (url.pathname === '/api/topology/changes') result = await gatewaySync.listChanges(identity.tenantId, url.searchParams.get('after') || undefined, Number(url.searchParams.get('limit') || 100));
      else if (url.pathname === '/api/topology/ai-sync/association') result = await aiSync.getAssociation(identity.tenantId, user);
      else if (url.pathname === '/api/topology/ai-sync/applied') result = await aiSync.acknowledgeApplied(identity.tenantId, user, AiConfigurationAppliedRequestSchema.parse(body));
      else throw Object.assign(new Error('fixture_route_not_found'), { status: 404 });
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(result));
    } catch (error) {
      const status = error?.getStatus?.() || error?.status || error?.statusCode || 500;
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: safeError(error) }));
    }
  });
  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(port, '127.0.0.1', resolve); });
  return app;
}
(async () => {
  try {
    stage('isolated_environment');
    const token = `owned-sync-${randomUUID()}`;
    for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE|DEVICE_IDENTITY_INTERNAL_SERVICE|INGEST_API_BASE|INGEST_BOOTSTRAP_API_BASE|SERVICE_CLIENT_BOOTSTRAP_CERT_ENDPOINT)/.test(key) && /TOKEN|TLS|CERT|KEY|BASE|ENDPOINT/.test(key)) delete process.env[key];
    Object.assign(process.env, { INTERNAL_SERVICE_TOKEN: token, INTERNAL_SERVICE_TLS_ENABLED: 'false', TOPOLOGY_SERVICE_TLS_ENABLED: 'false', DEVICE_IDENTITY_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_TLS_ENABLED: 'false', MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active', MEASUREMENT_V2_TENANT_ALLOWLIST: tenantId, TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK: 'false', TOPOLOGY_SYNC_MQTT_ENABLED: 'false' });
    const connection = await deadline(createConnection(mongoUri, { dbName: database, serverSelectionTimeoutMS: 8000 }).asPromise(), 'mongo_connect'); cleanup.push(() => connection.close());
    stage('actual_publication_owner_setup');
    const publication = await deadline(preparePublication(connection, tenantId, cleanup), 'publication_setup', 45000);
    const { models } = publication;
    const { TopologySyncService } = product('topology', 'services/topology-sync.service.js');
    const { AiSyncReportService } = product('topology', 'services/ai-sync-report.service.js');
    const { TopologyDomainService } = product('topology', 'domains/topology/topology.service.js');
    const { TopologyDomainController } = product('topology', 'domains/topology/topology.controller.js');
    const { AiSyncReportController } = product('topology', 'domains/topology/ai-sync-report.controller.js');
    const { HttpRpcExceptionFilter } = product('topology', 'http-rpc-exception.filter.js');
    const syncOwner = new TopologySyncService(models.sites, models.zones, models.cameras, models.calibrations, models.agents, models.events, models.criteria);
    const reportOwner = new AiSyncReportService(models.reports, models.events);
    // Actual Domain controller only calls sync dependency at slot9. Other routes unused.
    const dependencies = Array(17).fill(undefined); dependencies[9] = syncOwner;
    const domain = new TopologyDomainService(...dependencies);
    const topologyPort = await freePort(); process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topologyPort);
    const topologyApp = await tcpOwner([TopologyDomainController, AiSyncReportController], [{ provide: TopologyDomainService, useValue: domain }, { provide: AiSyncReportService, useValue: reportOwner }], topologyPort, new HttpRpcExceptionFilter()); cleanup.push(() => topologyApp.close());
    stage('actual_identity_bootstrap');
    const httpsPort = await freePort(); process.env.INGEST_API_BASE = `https://127.0.0.1:${httpsPort}`; process.env.INGEST_BOOTSTRAP_API_BASE = process.env.INGEST_API_BASE;
    const identity = await deadline(prepareIdentity(tenantId, cleanup), 'identity_setup', 60000); receipt.identityDatabase = identity.database;
    const worker = await identity.bootstrap('worker-sync', ['topology_sync']);
    const deniedWorker = await identity.bootstrap('worker-denied', ['alerts_ingest']);
    checked('AI01 owner-issued bootstrap certificate persisted, with least topology purpose', true, { fingerprint: worker.fingerprint, association: worker.association });
    const { TopologySyncService: GatewaySyncService } = product('api-gateway', 'api/topology/topology-sync.service.js');
    const { AiSyncService } = product('api-gateway', 'api/topology/ai-sync.service.js');
    const { MtlsCertificateStatusService } = product('api-gateway', 'auth/mtls-certificate-status.service.js');
    const gatewaySync = new GatewaySyncService(); cleanup.push(() => gatewaySync.topologyClient.close());
    const aiSync = new AiSyncService(); cleanup.push(() => aiSync.onModuleDestroy());
    const statusOwner = new MtlsCertificateStatusService(); cleanup.push(() => statusOwner.identityClient.close());
    const server = serverPki(); const edgeApp = await edge(httpsPort, server, worker.chain, gatewaySync, aiSync, statusOwner); cleanup.push(() => new Promise((resolve, reject) => edgeApp.close((e) => e ? reject(e) : resolve())));
    const get = (route, client = worker) => request(httpsPort, server.ca, client, route);
    const post = (body, client = worker) => request(httpsPort, server.ca, client, '/api/topology/ai-sync/applied', body);
    const initial = assertHttp(await get('/api/topology/snapshot?tenantId=foreign-sync-tenant'));
    assert.deepEqual(initial.data.cameras.map((c) => c.id).sort(), ['camera-sibling', 'camera-sync']);
    assertHttp(await get('/api/topology/ai-sync/association'));
    checked('AI01 verified HTTPS snapshot has tenant-wide owned scope, excludes foreign tenant');
    const deniedReportCount = await models.reports.countDocuments();
    const deniedEventCount = await models.events.countDocuments();
    await assert.rejects(get('/api/topology/snapshot', null));
    const untrusted = serverPki();
    await assert.rejects(get('/api/topology/snapshot', { cert: untrusted.cert, key: untrusted.key }));
    assertHttp(await get('/api/topology/snapshot', deniedWorker), 403);
    assert.equal(await models.reports.countDocuments(), deniedReportCount); assert.equal(await models.events.countDocuments(), deniedEventCount);
    checked('missing/untrusted certificate and valid certificate without topology capability refused unchanged');
    stage('revision_one_and_snapshot_race');
    const first = await publication.publish(1);
    const firstStored = await models.calibrations.findOne({ tenantId, id: first.result.data.id }).lean();
    const firstCriteria = await models.criteria.find({ tenantId, registryId: 'camera-sync', active: true, calibrationVersion: first.result.data.calibrationVersion }).lean();
    assert.equal(firstStored.drawingRuleSet.rules.length, 2);
    // Barrier after the first actual session read establishes a snapshot timestamp.
    let enteredResolve, releaseResolve;
    const entered = new Promise((resolve) => { enteredResolve = resolve; });
    const release = new Promise((resolve) => { releaseResolve = resolve; });
    const originalFind = models.sites.find; let armed = true;
    models.sites.find = function (...args) {
      const query = originalFind.apply(this, args); const originalExec = query.exec;
      query.exec = async function (...execArgs) { const value = await originalExec.apply(this, execArgs); if (armed) { armed = false; enteredResolve(); await deadline(release, 'snapshot_barrier_release'); } return value; };
      return query;
    };
    let second, raced;
    const inFlight = get('/api/topology/snapshot');
    try { await deadline(entered, 'snapshot_barrier_enter'); second = await publication.publish(2); }
    finally { releaseResolve(); models.sites.find = originalFind; raced = await inFlight; }
    const oldSnapshot = assertHttp(raced).data;
    assert.equal(oldSnapshot.nextCursor, first.cursor);
    assert.equal(oldSnapshot.cameraCalibrations[0].calibrationVersion, first.result.data.calibrationVersion);
    assert.deepEqual(oldSnapshot.cameraCalibrations[0].drawingRuleSet, JSON.parse(JSON.stringify(firstStored.drawingRuleSet)));
    assert.equal(oldSnapshot.aiRuleCriteria.length, firstCriteria.length);
    assert(oldSnapshot.aiRuleCriteria.every((r) => r.calibrationVersion === first.result.data.calibrationVersion));
    const page = assertHttp(await get(`/api/topology/changes?after=${oldSnapshot.nextCursor}&limit=1`)).data;
    assert.deepEqual(page.changes.map((c) => c.eventId), second.batch.map((e) => e.eventId));
    assert.equal(page.nextCursor, second.cursor);
    assert.deepEqual(JSON.parse(JSON.stringify(page.changes.map((c) => c.payload))), JSON.parse(JSON.stringify(second.batch.map((e) => e.payload))));
    checked('AI02 snapshot at first revision plus changes has complete concurrent second revision', true, { snapshotCursor: oldSnapshot.nextCursor, changeCursor: page.nextCursor });
    assert.deepEqual(assertHttp(await get(`/api/topology/changes?after=${oldSnapshot.nextCursor}&limit=1`)).data, page);
    assert(page.changes.every((c) => c.publicationId === second.batch[0].correlationId));
    checked('AI03 actual canonical publication payload with both rules replays exactly at nominal limit1', true, { eventCount: page.changes.length, publicationId: page.changes[0].publicationId, multiEventGroupExercised: page.changes.length > 1 });
    stage('independent_received_vs_applied_oracle');
    const base = { tenantId, serviceClientId: worker.clientId, connectorAgentId: 'connector-sync', associationVersion: worker.association.associationVersion, family: 'topology' };
    const good = { ...base, revision: first.revision, cursor: first.cursor, status: 'applied' };
    await assert.rejects(reportOwner.record({ tenantId, serviceClientId: worker.clientId, internalToken: 'wrong-owned-token', reportType: 'applied', report: good }), (e) => e.getStatus?.() === 403);
    await assert.rejects(aiSync.acknowledgeApplied(tenantId, { tenantId, sub: worker.clientId, principalType: 'user', authnMethod: 'keycloak', permissions: ['topology.sync.read'] }, good), (e) => e.getStatus?.() === 403);
    assert.equal(await models.reports.countDocuments(), 0);
    checked('actual report owner internal token and human-machine principal refusals precede writes');
    assertHttp(await post(good)); const goodRow = await coldReport(); assert.equal(goodRow.appliedRevision, first.revision);
    const rejected = { ...base, revision: 'fixture_bad_revision', cursor: second.cursor, status: 'rejected', reason: 'fixture_invalid_revision' };
    assertHttp(await post(rejected)); const rejectedRow = await coldReport();
    assert.equal(rejectedRow.report.status, 'rejected'); assert.equal(rejectedRow.report.cursor, second.cursor); assert.equal(rejectedRow.report.reason, rejected.reason);
    checked('AI04 received cursor/rejection persisted cold while last-good applied revision remains', rejectedRow.appliedRevision === first.revision, { initialAppliedRevision: first.revision, receivedCursor: rejectedRow.report.cursor, rejectionReason: rejectedRow.report.reason, actualAppliedRevisionAfterRejection: rejectedRow.appliedRevision });
    const frozenRejected = JSON.stringify(rejectedRow);
    assertHttp(await post(good), 409); assert.equal(JSON.stringify(await coldReport()), frozenRejected);
    assertHttp(await post({ ...rejected, tenantId: 'foreign-sync-tenant' }), 403); assert.equal(JSON.stringify(await coldReport()), frozenRejected);
    assertHttp(await post({ ...rejected, associationVersion: base.associationVersion + 1 }), 403); assert.equal(JSON.stringify(await coldReport()), frozenRejected);
    const correctedPublication = await publication.publish(3);
    const corrected = { ...base, revision: correctedPublication.revision, cursor: correctedPublication.cursor, status: 'applied' };
    assertHttp(await post(corrected)); assert.equal((await coldReport()).appliedRevision, corrected.revision);
    assert.equal(assertHttp(await post(corrected)).idempotent, true);
    const beforeConflict = JSON.stringify(await coldReport()); assertHttp(await post({ ...corrected, revision: 'conflicting_revision' }), 409); assert.equal(JSON.stringify(await coldReport()), beforeConflict);
    checked('AI04 later correction accepted; stale/conflicting/wrong-tenant/wrong-association reports refused unchanged');
    stage('offline_checkpoint_and_withdrawal');
    const checkpointPath = path.join(__dirname, `received-checkpoint-${runId}.json`);
    fs.writeFileSync(checkpointPath, JSON.stringify({ basis: 'controlled_worker_received_cursor_only', tenantId, receivedCursor: correctedPublication.cursor }) + '\n');
    // No wake subscription or worker requests during these actual owner publications.
    await publication.publish(4); await publication.publish(5); await publication.owner.deletePublished(tenantId, 'camera-sync', { actorId: 'owned-sync-fixture-operator' });
    const expectedEvents = await models.events.find({ tenantId, seq: { $gt: Number(correctedPublication.cursor) } }).sort({ seq: 1 }).lean();
    let cursor = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')).receivedCursor; const resumed = [];
    for (let i = 0; i < 25; i++) {
      const current = assertHttp(await get(`/api/topology/changes?after=${cursor}&limit=1`)).data;
      resumed.push(...current.changes); if (current.nextCursor === cursor) break;
      cursor = current.nextCursor; if (cursor === String(expectedEvents.at(-1).seq)) break;
    }
    assert.deepEqual(resumed.map((c) => c.eventId), expectedEvents.map((e) => e.eventId));
    assert(resumed.some((c) => c.type.endsWith('.delete') && c.tombstone));
    checked('AI05 cold received checkpoint resumes every actual publication and withdrawal without wake', true, { receivedCursor: cursor, resumedEvents: resumed.length, tombstones: resumed.filter((c) => c.tombstone).length });
    const afterWithdrawal = assertHttp(await get('/api/topology/snapshot')).data;
    checked('AI05 snapshot after explicit latest publication withdrawal does not resurrect earlier configuration', afterWithdrawal.cameraCalibrations.length === 0 && afterWithdrawal.aiRuleCriteria.length === 0, { cameraCalibrationVersions: afterWithdrawal.cameraCalibrations.map((c) => c.calibrationVersion), activeCriteriaCount: afterWithdrawal.aiRuleCriteria.length });
    // Controlled retention fault in owned UUID DB only. Keep a later event to establish floor.
    await models.events.deleteMany({ tenantId, seq: { $lte: Number(correctedPublication.cursor) + 1 } });
    assertHttp(await get('/api/topology/changes?after=0&limit=1'), 410);
    const recovered = assertHttp(await get('/api/topology/snapshot')).data;
    assert.equal(recovered.nextCursor, cursor);
    assertHttp(await get(`/api/topology/changes?after=${recovered.nextCursor}&limit=1`));
    checked('AI05 expired received cursor explicitly refuses then snapshot watermark resumes');
    stage('certificate_revocation_fence');
    const beforeRevocation = JSON.stringify(await coldReport());
    await identity.revoke(worker.clientId);
    assertHttp(await get('/api/topology/snapshot'), 401);
    assert.equal(JSON.stringify(await coldReport()), beforeRevocation);
    checked('revoked certificate denied through fresh actual owner status with report unchanged');
    receipt.status = receipt.findings.length ? 'failed' : 'passed';
    if (receipt.findings.length) process.exitCode = 1;
  } catch (e) { receipt.status = 'failed'; receipt.error = safeError(e); process.exitCode = 1; }
  finally {
    stage('cleanup');
    for (const close of cleanup.reverse()) { try { await deadline(Promise.resolve().then(close), 'cleanup', 15000); } catch (e) { (receipt.cleanupErrors ||= []).push(safeError(e)); process.exitCode = 1; } }
    receipt.sourceHashes = hashes(); receipt.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(__dirname, `ai-sync-real-owners-${runId}.json`), JSON.stringify(receipt, null, 2) + '\n');
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ status: receipt.status, database, identityDatabase: receipt.identityDatabase, checks: receipt.checks.length, findings: receipt.findings, error: receipt.error, artifact: path.basename(output) }));
  }
})();
