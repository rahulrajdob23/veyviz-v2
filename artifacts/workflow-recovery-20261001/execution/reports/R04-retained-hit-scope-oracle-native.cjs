'use strict';
// Actual LPR writes/read TCP -> Reports native site-facts admission/freeze, host Mongo only.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const root = process.cwd(), runId = randomUUID(), RealDate = Date;
const startedAt = new RealDate().toISOString(), prefix = `R04-retained-hit-scope-oracle-${startedAt.replaceAll(':', '-')}-${runId}`;
const receiptPath = path.join(__dirname, `${prefix}.json`), stagePath = path.join(__dirname, `${prefix}-stages.json`);
const dbName = `workflow_lpr_facts_${runId.replaceAll('-', '')}`, tenantId = `fixture-lpr-facts-${runId}`, foreignTenant = `fixture-other-${runId}`;
const siteId = 'site-owned', registryId = 'registry-camera', localCameraId = 'local-camera';
const to = RealDate.now() - 60000, from = to - 3600000, capturedAt = to + 1000;
const kinds = ['denied_entry', 'authorized_once', 'authorized_by_manager', 'false_read', 'escalated', 'resolved'];
const expected = { periodVisits: 1, decisionEvents: 6, distinctDecidedVisits: 1,
  byDecision: { denied_entry: 1, authorized_once: 1, authorized_by_manager: 1, false_read: 1, escalated: 1, resolved: 1, unknown: 0 },
  policies: { total: 4, byMode: { log_only: 1, monitor: 1, restrict: 1, auto_allow: 1, unknown: 0 } } };
const proof = { status: 'running', runId, dbName, tenantId, foreignTenant, fixturesRetained: true, expected,
  window: { from, to, convention: '[from,to)' }, stages: [], checks: [], limitations: [
    'Synthetic recognition inputs, trusted internal principal/camera grant envelope and input camera/site records; no physical recognition, human IAM or mTLS proof',
    'Actual owner controller writes, Mongo records/aggregations, internal-token LPR/Topology/Alerts TCP and native Reports freeze; no canned product success or completed rows',
    'An actual empty Alerts journal owner is required by Reports; escalation uses a separate genuinely unreachable loopback client and remains pending',
    'Analytics, Watchlist and Recordings endpoints are genuinely unserved loopback ports; Forensics gateway is unset, so unavailable status and null summaryInput remain truthful',
    'No summary model request, report delivery, PDF/storage/browser, physical policy effects, schedule or full R04 acceptance is claimed',
    'Owner fixture clocks change only this runner process via the existing withClock helper; no host clock change or physical restart/crash proof',
  ] };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sourcePins = {
  "services/lpr/src/domains/lpr-read.service.ts": "07c56f55cb16bb5938c9a48aa300465e3c5c8179298094580069bc821831bc3f",
  "services/lpr/src/domains/lpr-read.controller.ts": "bf77338d590294646f209a1169a0b551533b25d279469d8d0493bd44bb62a885",
  "services/lpr/src/domains/lpr-read.schemas.ts": "317fcc3a0bafe76d952f8d5d634e6d3d8fa59ff9f53b438d5d871555348ed639",
  "services/lpr/src/domains/lpr-write.controller.ts": "045ffb5a1c5d58fa7337b16dcb07e057a5bcebfe86cc74247ed5b419ba6c612a",
  "services/lpr/src/domains/lpr-authority.service.ts": "5057e6110fd87ddbcd2858be5439b651cf1be78c992b6d0bed861b79fe46a79a",
  "services/lpr/src/domains/lpr-recognition-materializer.service.ts": "6e71a5a68a8e50bb655a1ef03507538357bed8ca51b36b42407026a99c7385f4",
  "services/lpr/src/domains/lpr-outbox.service.ts": "e85bafabc83cfab41b151189ef1228f40b5e0604f7ea3fe41e01b38d11455069",
  "services/lpr/src/domains/lpr-outbox.schemas.ts": "5e6e8b4487d31f64ec3978681cd2df20b1cdc4fc713e949eed39cc1e47b44a50",
  "services/lpr/src/workflow/lpr-workflow.store.ts": "83f98cf7733f3e39c3f3bdfc9d3c6784c059b982620f7d58cad6a31e7be143df",
  "services/topology/src/domains/topology/topology.service.ts": "b6a770e9e5cf4ddeb87edf4446c74234baa6d182044a6b8e42ba26b5c4b4ce58",
  "services/topology/src/domains/topology/topology.controller.ts": "5697ee900a601add8130bcd64546136587f44e29da057259b47bdf1b496856b4",
  "services/topology/src/services/sites.service.ts": "c7b7fc592cf0ccecb68c2042802465cf97e6974f14c26303a459162ce5cc56c2",
  "services/topology/src/services/cameras.service.ts": "c37ed71b9598d4c8316d59a9c22d8abaf293b936f25ec9ed988099f81319e8a3",
  "services/topology/src/models/camera.model.ts": "dfd91c79da314039845fd2bb3a54764d510e3ace6ff79079eeb4ea3fefa526d4",
  "services/topology/src/models/site.model.ts": "743d959181086850c6cf0a0486cbb4ca17bd80b4d04794dc648b3ae8ea609ead",
  "services/alerts/src/app.service.ts": "e525da84bef8f9e73c4d122cd2ef8d26aab89aedeb32cfb0b9c8991c561d2cd3",
  "services/alerts/src/domains/alerts/alerts.service.ts": "7458bdc690067f2239402cc4d154c8cdd043a66c9f60e514b22ab4fe25cd3374",
  "services/alerts/src/domains/alerts/alerts.controller.ts": "50e8f12bf8ac49a64b1115a88fa21443ca803baf76ab477ce0540ffd98b72a6e",
  "services/alerts/src/services/alerts-incident-journal.service.ts": "5bfdb4463c9fa9becf042ea5189b1f3e096d24129eabf64587ed38ca0539b64b",
  "services/alerts/src/models/alert.model.ts": "a91397230be240b1ffd2c24b8643194813ab8ac4a12d5f2aab224d273c1c8b97",
  "services/alerts/src/models/alerts-incident-journal.model.ts": "102691d9517e4b6912d602239e4ad91c33c88f8048289fb56f8cfb17e9a48bd6",
  "services/reports/src/services/reports.service.ts": "86ada49fe9c7912e7ba30e5506128d0b55b28786832bd3d8643c4027567a5788",
  "services/reports/src/services/report-site-facts.ts": "97352dbac40997eea76fe6a4d1a9ec258b724c735aee2aa50b8d2782c185dd6f",
  "services/reports/src/services/report-snapshots.service.ts": "a17cb767aef400f047bad2e560a7b0789a846b2a4b2f75b8d812eba0205a8b18",
  "services/reports/src/services/report-summary-facts.ts": "a0db5e83685acb995536d470f2e123f194d2a202d7e57c6b7fbdc61b52e8d5cc",
  "services/reports/src/services/report-summary-llm.service.ts": "f32d06a640c98304e2bd48b11f821b49e5bbdeb99d3df9e33012bee16ba5ea6b",
  "services/reports/src/services/report-evidence.ts": "395f41c9f4fe8e37228de96b4affef8bd4053262f60cc44dbe9561ec72f583c5",
  "services/reports/src/services/report-settings.service.ts": "ababe11b044cd4d2530eeebca3eb129fdaa3bacc9c9b2b09b285b4110006d437",
  "services/reports/src/models/report-run.model.ts": "62cd0db8c16648f9ec6955c46f428fcd3029e8ebc114ff8ecffe0bacc1176351",
  "libs/contracts/src/report-owner-summary.ts": "401539494d18bfcf41eb7be5ce3eec1298841b959709faee05cf099bb9e5aee2",
  "libs/shared/src/domain/report-owner-scope.ts": "ace8adf4689ea3f41df1a900e50229f1a8a12e1ea454407216bdf8c735920289",
  "services/reports/src/models/report-settings.model.ts": "2745c265cc65e9d5f53e0a012a6572a76aa14191c7813ff41c18d1f12695eaa1"
};
const pairs = [
  ['lpr', 'domains/lpr-read.service'], ['lpr', 'domains/lpr-read.controller'], ['lpr', 'domains/lpr-read.schemas'],
  ['lpr', 'domains/lpr-write.controller'], ['lpr', 'domains/lpr-authority.service'], ['lpr', 'domains/lpr-recognition-materializer.service'],
  ['lpr', 'domains/lpr-outbox.service'], ['lpr', 'domains/lpr-outbox.schemas'], ['lpr', 'workflow/lpr-workflow.store'],
  ['topology', 'domains/topology/topology.service'], ['topology', 'domains/topology/topology.controller'],
  ['topology', 'services/sites.service'], ['topology', 'services/cameras.service'], ['topology', 'models/camera.model'], ['topology', 'models/site.model'],
  ['alerts', 'app.service'], ['alerts', 'domains/alerts/alerts.service'], ['alerts', 'domains/alerts/alerts.controller'],
  ['alerts', 'services/alerts-incident-journal.service'], ['alerts', 'models/alert.model'], ['alerts', 'models/alerts-incident-journal.model'],
  ['reports', 'services/reports.service'], ['reports', 'services/report-site-facts'], ['reports', 'services/report-snapshots.service'],
  ['reports', 'services/report-summary-facts'], ['reports', 'services/report-summary-llm.service'], ['reports', 'services/report-evidence'],
  ['reports', 'services/report-settings.service'], ['reports', 'models/report-run.model'],
  ['reports', 'models/report-settings.model'], ['reports', 'services/report-enterprise-html.renderer'],
];
const distPath = (service, file) => service === 'reports' ? `services/reports/dist/services/reports/src/${file}.js` : `services/${service}/dist/${file}.js`;
function preflight() {
  // The only after guard advances permitted are this reviewed bounded product lease.
  const reviewed=JSON.parse(fs.readFileSync(path.join(__dirname,'R04-retained-hit-after-reviewed-native-pins.json'),'utf8'));
  const allowed=['services/lpr/src/domains/lpr-read.service.ts','services/lpr/src/domains/lpr-read.schemas.ts','services/lpr/src/domains/lpr-recognition-materializer.service.ts','services/topology/src/services/cameras.service.ts','libs/contracts/src/report-owner-summary.ts','services/reports/src/services/report-site-facts.ts','services/reports/src/services/report-summary-facts.ts','services/reports/src/services/report-enterprise-html.renderer.ts'];
  assert.deepEqual(Object.keys(reviewed).sort(),allowed.sort());for(const [p,h]of Object.entries(reviewed)){assert.match(h,/^[a-f0-9]{64}$/);sourcePins[p]=h;}
  proof.reviewedAfterSourceAdvances=reviewed;
  assert.ok(dbName.length <= 63); assert.equal(Object.keys(sourcePins).length, pairs.length + 2);
  const files = pairs.map(([service, file]) => ({ source: `services/${service}/src/${file}.ts`, dist: distPath(service, file) }));
  files.push({ source: 'libs/contracts/src/report-owner-summary.ts', dist: 'libs/contracts/dist/report-owner-summary.js' },
    { source: 'libs/shared/src/domain/report-owner-scope.ts', dist: 'libs/shared/dist/domain/report-owner-scope.js' });
  for (const item of files) {
    assert.equal(sha(fs.readFileSync(path.join(root, item.source))), sourcePins[item.source], `Source changed; review/reprepare: ${item.source}`);
    assert.ok(fs.statSync(path.join(root, item.dist)).mtimeMs >= fs.statSync(path.join(root, item.source)).mtimeMs, `Stale owner output; parent rebuild required: ${item.dist}`);
    item.sourceSha256 = sourcePins[item.source]; item.distSha256 = sha(fs.readFileSync(path.join(root, item.dist)));
  }
  proof.sources = files;
  proof.harnessSha256 = sha(fs.readFileSync(__filename));
  proof.runtimeHelperSha256 = sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs')));
  proof.portHelperSha256 = sha(fs.readFileSync(path.join(__dirname, '../ai-sync/runtime.cjs')));
}
function unchanged() {
  for (const item of proof.sources) {
    assert.equal(sha(fs.readFileSync(path.join(root, item.source))), item.sourceSha256, `Source changed while running: ${item.source}`);
    assert.equal(sha(fs.readFileSync(path.join(root, item.dist))), item.distSha256, `Compiled owner changed while running: ${item.dist}`);
  }
  assert.equal(sha(fs.readFileSync(path.join(__dirname, '../lpr-effects/runtime.cjs'))), proof.runtimeHelperSha256);
  assert.equal(sha(fs.readFileSync(path.join(__dirname, '../ai-sync/runtime.cjs'))), proof.portHelperSha256);
}
function mark(stage) { proof.stages.push({ stage, at: new RealDate().toISOString() }); fs.writeFileSync(stagePath, JSON.stringify({ runId, stages: proof.stages }, null, 2) + '\n'); }
async function bounded(stage, action, ms = 25000) {
  mark(stage); let timer;
  try { return await Promise.race([Promise.resolve().then(action), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline:${stage}`)), ms); })]); }
  finally { clearTimeout(timer); }
}
function check(name, actual) { proof.checks.push({ name, actual }); }
async function assertUnserved(port) {
  await new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(2000, () => { socket.destroy(); reject(new Error('Unserved fixture endpoint probe timed out')); });
    socket.once('connect', () => { socket.destroy(); reject(new Error('Fixture unserved port was claimed by another listener')); });
    socket.once('error', error => { socket.destroy(); if (error.code === 'ECONNREFUSED') resolve(); else reject(error); });
  });
}
async function main() {
  let conn, cold, lpr, read, secondary, alertOwner;
  const apps = [], clients = [], reports = [];
  const watchdog = setTimeout(() => { proof.status = 'deadline_failed'; fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n'); process.exit(1); }, 180000); watchdog.unref();
  try {
    mark('preflight'); preflight();
    const r = require('../lpr-effects/runtime.cjs');
    const { freePort } = require('../ai-sync/runtime.cjs');
    const { ClientProxyFactory, Transport } = require('@nestjs/microservices'), { firstValueFrom, timeout } = require('rxjs');
    const product = (service, file) => service === 'reports' ? require(path.join(root, distPath(service, file))) : r.product(service, file);
    process.env.REPORT_SUMMARY_LLM_ENABLED = 'false'; process.env.REPORTS_INCIDENT_SOURCE_MODE = 'legacy';
    delete process.env.REPORTS_GATEWAY_BASE_URL;
    for (const owner of ['TOPOLOGY', 'LPR', 'ALERTS', 'ANALYTICS', 'WATCHLIST', 'RECORDINGS']) {
      process.env[`${owner}_SERVICE_HOST`] = '127.0.0.1'; process.env[`${owner}_SERVICE_TLS_ENABLED`] = 'false';
    }
    // These ports have no listening server. No adapter manufactures an unavailable/success response.
    const unavailablePort = await freePort();
    for (const owner of ['ANALYTICS', 'WATCHLIST', 'RECORDINGS']) process.env[`${owner}_SERVICE_PORT`] = String(unavailablePort);
    secondary = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: unavailablePort } }); clients.push(secondary);
    conn = await bounded('mongo_writer', () => r.connection(dbName)); cold = await bounded('mongo_cold', () => r.connection(dbName));
    const nativeModels = connection => {
      const models=r.lprModels(connection),{createLprLnprEventSchema}=product('lpr','domains/lpr-read.schemas');
      models.recognitions=connection.model('R04NativeLnprV1',createLprLnprEventSchema(),'lnpr_events');return models;
    };
    const m = nativeModels(conn), coldLpr = nativeModels(cold);
    const generic = (connection, collection) => connection.models[collection] ?? connection.model(collection, new r.mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), collection);
    const sites = conn.model('TopologySite', product('topology', 'models/site.model').SiteSchema);
    const cameras = conn.model('TopologyCamera', product('topology', 'models/camera.model').CameraSchema);
    const agents = generic(conn, 'agents'), zones = generic(conn, 'zones');
    await bounded('input_indexes', () => Promise.all([m.outbox, m.recognitions, sites, cameras].map(model => model.createIndexes())));
    await sites.create([{ tenantId, id: siteId, name: 'Synthetic owned site' }, { tenantId, id: 'site-other', name: 'Synthetic other site' }, { tenantId: foreignTenant, id: siteId, name: 'Unrelated tenant site' }]);
    await cameras.create([{ tenantId, id: registryId, cameraId: localCameraId, siteId, agentId: 'fixture-floor', name: 'Synthetic LPR camera', rtspUrl: 'rtsp://example.invalid/never-opened' },
      { tenantId, id: 'other-camera', cameraId: 'other-local', siteId: 'site-other', agentId: 'other-floor', name: 'Wrong-site control', rtspUrl: 'rtsp://example.invalid/never-opened' },
      { tenantId: foreignTenant, id: registryId, cameraId: localCameraId, siteId, agentId: 'foreign-floor', name: 'Unrelated tenant control', rtspUrl: 'rtsp://example.invalid/never-opened' }]);
    const { TopologyDomainService } = product('topology', 'domains/topology/topology.service'), { TopologyDomainController } = product('topology', 'domains/topology/topology.controller');
    const { CamerasService } = product('topology', 'services/cameras.service'), { SitesService } = product('topology', 'services/sites.service');
    const topology = await bounded('topology_tcp', () => r.serve(TopologyDomainController, TopologyDomainService, new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites)))); apps.push(topology.app);
    process.env.TOPOLOGY_SERVICE_PORT = String(topology.port);
    await assertUnserved(unavailablePort);
    lpr = r.lprOwner(m, secondary); // No provider/poller is started; actual controller/outbox writes remain native.
    const policies = [];
    for (const [index, mode] of ['log_only', 'monitor', 'restrict', 'auto_allow'].entries()) {
      const plateText = `QA${index}999`;
      const row = await lpr.controller.upsertVehiclePolicy({ tenantId, plateText, internalToken: process.env.INTERNAL_SERVICE_TOKEN, principalId: 'fixture-human', idempotencyKey: `policy-${mode}-${runId}`, body: { plateText, mode } });
      assert.equal(row.mode, mode); policies.push({ id: row.id, plateText, mode });
    }
    await lpr.controller.upsertVehiclePolicy({ tenantId: foreignTenant, plateText: 'FOREIGN99', internalToken: process.env.INTERNAL_SERVICE_TOKEN,
      idempotencyKey: `foreign-policy-${runId}`, body: { plateText: 'FOREIGN99', mode: 'monitor' } });
    assert.equal(await coldLpr.policies.countDocuments({ tenantId }), 4); assert.equal(await coldLpr.policies.countDocuments({ tenantId: foreignTenant }), 1);
    const beforeVisit = await r.withClock(from - 1000, () => r.visit(lpr, tenantId, 'before-window'));
    const receipts = [];
    for (const [index, kind] of kinds.entries()) {
      const reply = await r.withClock(from + 1000 + index * 1000, () => lpr.controller.recordVisitDecision(r.decision(tenantId, beforeVisit, kind, `decision-${kind}-${runId}`)));
      assert.equal(reply.status, 'recorded'); assert.equal(reply.replayed, false); receipts.push({ decision: kind, actionId: reply.actionId, occurredAt: reply.occurredAt });
    }
    const insideVisit = await r.withClock(from + 9000, () => r.visit(lpr, tenantId, 'inside-window'));
    const atTo = await r.withClock(to, () => lpr.controller.recordVisitDecision(r.decision(tenantId, beforeVisit, 'resolved', `at-to-${runId}`)));
    assert.equal(atTo.status, 'recorded'); assert.equal(new Set(receipts.map(row => row.actionId)).size, 6);
    const firstCold = await coldLpr.visits.findOne({ tenantId, id: beforeVisit }).lean();
    const secondCold = await coldLpr.visits.findOne({ tenantId, id: insideVisit }).lean();
    assert.equal(firstCold.entryAt, from - 1000); assert.equal(firstCold.operatorActions.length, 7);
    assert.equal(secondCold.entryAt, from + 9000); assert.equal(secondCold.operatorActions.length, 0);
    assert.equal(firstCold.operatorActions.find(row => row.decision === 'escalated').notificationIntent.status, 'pending');
    check('Native owner writes independently timed two visits, six unique in-window decision identities and exact-to excluded seventh', { receipts, exactToActionId: atTo.actionId, escalationSecondary: 'pending_unserved_loopback' });
    const { LprWorkflowStore, LprWorkflowOutboxSchema, LprReadModelProjectionSchema } = product('lpr', 'workflow/lpr-workflow.store');
    const workflow = new LprWorkflowStore(conn.model('LprWorkflowOutbox', LprWorkflowOutboxSchema), conn.model('LprReadModelProjection', LprReadModelProjectionSchema));
    const { LprReadService } = product('lpr', 'domains/lpr-read.service'), { LprReadController } = product('lpr', 'domains/lpr-read.controller');
    read = new LprReadService(m.recognitions, m.visits, m.policies, m.purposes, workflow);
    const lprTcp = await bounded('lpr_read_tcp', () => r.serve(LprReadController, LprReadService, read)); apps.push(lprTcp.app); process.env.LPR_SERVICE_PORT = String(lprTcp.port);
    const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: lprTcp.port } }); clients.push(client);
    const rpc = (body, token = process.env.INTERNAL_SERVICE_TOKEN) => firstValueFrom(client.send({ cmd: 'lpr.report_summary' }, { ...body, internalToken: token }).pipe(timeout(5000)));
    const request = { tenantId, siteId, cameraIds: [registryId], allowedCameraIds: [registryId], from, to };
    const summary = await r.withClock(capturedAt, () => rpc(request));
    assert.deepEqual(summary.scope, { tenantId, siteId, cameraIds: [registryId], from, to });
    assert.equal(summary.visits.total, expected.periodVisits); assert.equal(summary.decisions.events, expected.decisionEvents); assert.equal(summary.decisions.distinctVisits, expected.distinctDecidedVisits);
    assert.deepEqual(summary.decisions.byDecision, expected.byDecision); assert.deepEqual(summary.policies.byMode, expected.policies.byMode); assert.equal(summary.policies.total, 4);
    assert.equal(summary.policies.attribution, 'tenant_wide'); assert.equal(summary.policies.completeness, 'complete');
    for (const section of [summary.visits, summary.decisions]) { assert.equal(section.completeness, 'partial'); assert.equal(section.dataThrough, null); assert.ok(section.reason); }
    assert.equal(summary.visits.basis, 'entry_time_retained_visits'); assert.equal(summary.decisions.basis, 'decision_time_retained_operator_actions');
    proof.nativeSummary = summary; check('Actual LPR TCP aggregation admits exact entry/decision separation, tenant-wide inventory and explicit retained coverage', { visits: 1, events: 6, distinctVisits: 1, policyInventory: 4 });
    const foreignSummary = await rpc({ ...request, tenantId: foreignTenant });
    assert.equal(foreignSummary.policies.total, 1); assert.equal(foreignSummary.policies.byMode.monitor, 1); assert.equal(foreignSummary.visits.total, 0); assert.equal(foreignSummary.decisions.events, 0);
    check('Independent unrelated tenant control remains one current policy and zero selected-window visits/actions', { policies: 1, visits: 0, decisions: 0 });
    const ownerDigest = async () => {
      const rows = {}; for (const collection of ['lpr_visit_sessions', 'lnpr_events', 'lpr_vehicle_policies', 'lpr_outbox_events']) rows[collection] = await cold.collection(collection).find({}).sort({ _id: 1 }).toArray();
      return sha(JSON.stringify(rows));
    };
    const beforeDenials = await ownerDigest(); proof.denials = [];
    for (const [name, bad] of [['wrong-site', { ...request, siteId: 'site-other' }], ['wrong-camera', { ...request, cameraIds: ['other-camera'], allowedCameraIds: ['other-camera'] }], ['empty-permission', { ...request, allowedCameraIds: [] }]]) {
      let error; try { await rpc(bad); } catch (failure) { error = failure; }
      assert.ok(error, `${name} scope request must not succeed`); proof.denials.push({ name, error: r.safeError(error) }); assert.equal(await ownerDigest(), beforeDenials);
    }
    await assert.rejects(rpc(request, 'wrong-internal-token')); assert.equal(await ownerDigest(), beforeDenials);
    check('Native topology-backed wrong site/camera/empty permission and internal-token denial leave owner records unchanged', { denied: proof.denials.map(row => row.name) });
    // Reports requires the selected Alerts journal owner. This actual empty owner has no notifications or writes.
    const { AppService } = product('alerts', 'app.service'), { AlertTypesService } = product('alerts', 'services/alert-types.service');
    const { AlertsDomainService } = product('alerts', 'domains/alerts/alerts.service'), { AlertsDomainController } = product('alerts', 'domains/alerts/alerts.controller');
    const { AlertsIncidentJournalService } = product('alerts', 'services/alerts-incident-journal.service');
    const alerts = conn.model('Alerts', product('alerts', 'models/alert.model').AlertSchema), types = conn.model('AlertTypes', product('alerts', 'models/alert-type.model').AlertTypeSchema);
    const js = product('alerts', 'models/alerts-incident-journal.model');
    const journal = conn.model('IncidentJournal', js.AlertsIncidentJournalSchema), cursor = conn.model('IncidentJournalCursor', js.AlertsIncidentJournalCursorSchema);
    await Promise.all([alerts, journal, cursor].map(model => model.createIndexes()));
    const noEffects = async () => { throw new Error('Effects outside LPR report admission proof'); };
    alertOwner = new AppService(alerts, generic(conn, 'alerts_camera_copies'), zones, agents, new AlertTypesService(types), { isEnabled: () => false }, { notify: noEffects }, {}, { ensureEnqueued: noEffects }, undefined, new AlertsIncidentJournalService(journal, cursor));
    const alertsTcp = await bounded('actual_empty_alerts_journal', () => r.serve(AlertsDomainController, AlertsDomainService, new AlertsDomainService(alertOwner, new AlertTypesService(types), {}, {}, {}, undefined, undefined, alerts, types))); apps.push(alertsTcp.app); process.env.ALERTS_SERVICE_PORT = String(alertsTcp.port);
    const { ReportsService } = product('reports', 'services/reports.service'), { ReportSnapshotsService } = product('reports', 'services/report-snapshots.service');
    const { ReportSettingsService } = product('reports', 'services/report-settings.service'), { ReportSummaryLlmService } = product('reports', 'services/report-summary-llm.service');
    const { ReportRunSchema } = product('reports', 'models/report-run.model'), { ReportSettingsSchema } = product('reports', 'models/report-settings.model');
    const runModel = conn.model('ReportRun', ReportRunSchema), snapshots = new ReportSnapshotsService(runModel);
    const coldRunModel = cold.model('ReportRun', ReportRunSchema), coldSnapshots = new ReportSnapshotsService(coldRunModel); await runModel.createIndexes();
    const makeReports = (connection, store) => {
      const g = name => generic(connection, name);
      const settings = connection.models.ReportSettings ?? connection.model('ReportSettings', ReportSettingsSchema);
      const owner = new ReportsService(g('occupancy_counts'), g('alerts'), g('camera_live_states'), g('recordings'), g('report_agents'), g('report_camera_copies'),
        g('perimeters'), g('perimeter_events'), g('scheduled_report_ticks'), { isEnabled: () => false }, new ReportSettingsService(settings), new ReportSummaryLlmService(), store);
      reports.push(owner); return owner;
    };
    const reportOwner = makeReports(conn, snapshots), coldOwner = makeReports(cold, coldSnapshots);
    const context = { tenantId, site: siteId, reportRunId: `RPT-lpr-facts-${runId}`, from: new RealDate(from).toISOString(), to: new RealDate(to).toISOString(), generatedAt: new RealDate(capturedAt).toISOString(), locale: 'en', timezone: 'UTC' };
    const build = (owner, executionContext) => r.withClock(capturedAt, () => owner.buildTemplateData(to - from, siteId, tenantId, { locale: 'en', timezone: 'UTC' }, executionContext));
    await assertUnserved(unavailablePort);
    const original = await bounded('native_reports_freeze', () => build(reportOwner, context), 35000);
    const frozen = await coldSnapshots.readRun(tenantId, context.reportRunId); assert.ok(frozen);
    const assertFacts = (data, decisions = 6, distinctVisits = 1, authorizedOnce = 1, modeCounts = expected.policies.byMode) => {
      const sources = data.siteFacts.sources;
      assert.equal(data.sourceAvailability.scope, 'available'); assert.equal(data.operatorFacts.status, 'unavailable');
      assert.equal(sources.lpr.status, 'partial'); assert.equal(sources.lpr.metrics.totalVisits, 1); assert.equal(sources.lpr.basis, 'entry_time_retained_visits'); assert.ok(sources.lpr.timeBasis.includes('[from, to)'));
      assert.equal(sources.lprDecisions.status, 'partial'); assert.equal(sources.lprDecisions.metrics.decisionEvents, decisions); assert.equal(sources.lprDecisions.metrics.distinctDecidedVisits, distinctVisits);
      assert.equal(sources.lprDecisions.metrics.authorized_once, authorizedOnce); assert.equal(sources.lprDecisions.basis, 'decision_time_retained_operator_actions'); assert.ok(sources.lprDecisions.timeBasis.includes('[from,to)'));
      for (const [decision, count] of Object.entries(expected.byDecision)) assert.equal(sources.lprDecisions.metrics[decision], decision === 'authorized_once' ? authorizedOnce : count);
      assert.equal(sources.lprPolicies.status, 'available'); assert.equal(sources.lprPolicies.attribution, 'tenant_wide'); assert.equal(sources.lprPolicies.metrics.policyInventory, 4);
      assert.equal(sources.lprPolicies.basis, 'current_tenant_policy_inventory'); assert.ok(sources.lprPolicies.timeBasis.includes('no selected-site attribution'));
      for (const [mode, count] of Object.entries(modeCounts)) assert.equal(sources.lprPolicies.metrics[mode], count);
      for (const section of [sources.lpr, sources.lprDecisions, sources.lprPolicies]) { assert.equal(section.dataThrough, null); assert.equal(section.capturedAt, new RealDate(capturedAt).toISOString()); }
      assert.equal(sources.watchlist.status, 'unavailable'); assert.equal(sources.recordings.status, 'unavailable'); assert.equal(sources.forensics.status, 'unavailable');
      assert.equal(sources.notifications.status, 'unavailable');
    };
    assertFacts(original); assertFacts(frozen.snapshot.template); assert.equal(frozen.snapshot.summaryInput, null);
    assert.deepEqual(frozen.snapshot.accessScope, { basis: 'topology_owner_v1', tenantId, siteId, cameraIds: [registryId] });
    const serial = JSON.stringify(frozen.snapshot);
    for (const privateValue of ['SYN1234', 'FOREIGN99', 'fixture-human', beforeVisit, insideVisit, ...policies.map(row => row.plateText)]) assert.ok(!serial.includes(privateValue), 'Frozen report must retain aggregate facts without plate/actor/visit identity');
    const frozenHash = sha(serial); proof.originalFreeze = { reportRunId: context.reportRunId, snapshotSha256: frozenHash, sourceAvailability: original.sourceAvailability, siteFacts: original.siteFacts };
    check('Native Reports freezes owner LPR aggregate facts with correct time bases, partial coverage, current tenant policy separation and no source PII', { reportRunId: context.reportRunId, snapshotSha256: frozenHash, summaryInput: null });
    const monitor = policies.find(row => row.mode === 'monitor');
    await lpr.controller.upsertVehiclePolicy({ tenantId, policyId: monitor.id, internalToken: process.env.INTERNAL_SERVICE_TOKEN, idempotencyKey: `policy-update-${runId}`, body: { id: monitor.id, mode: 'restrict' } });
    const mutation = await r.withClock(from + 20000, () => lpr.controller.recordVisitDecision(r.decision(tenantId, insideVisit, 'authorized_once', `mutation-${runId}`))); assert.equal(mutation.status, 'recorded');
    const afterMutation = await rpc(request); assert.equal(afterMutation.decisions.events, 7); assert.equal(afterMutation.decisions.distinctVisits, 2);
    const reopened = await bounded('cold_reopen_same_run', () => build(coldOwner, context)); assertFacts(reopened); assert.deepEqual(reopened.siteFacts, original.siteFacts);
    assert.equal(sha(JSON.stringify((await coldSnapshots.readRun(tenantId, context.reportRunId)).snapshot)), frozenHash);
    const newContext = { ...context, reportRunId: `${context.reportRunId}-after-owner-mutation` };
    const fresh = await bounded('new_native_run_reads_owner_mutation', () => build(coldOwner, newContext), 35000);
    assertFacts(fresh, 7, 2, 2, { log_only: 1, monitor: 0, restrict: 2, auto_allow: 1, unknown: 0 });
    const freshRow = await coldSnapshots.readRun(tenantId, newContext.reportRunId); assert.equal(freshRow.snapshot.summaryInput, null);
    assert.equal(await coldRunModel.countDocuments({ tenantId }), 2); assert.equal(await alerts.countDocuments({}), 0); assert.equal(await journal.countDocuments({}), 0);
    proof.newFreeze = { reportRunId: newContext.reportRunId, siteFacts: fresh.siteFacts, snapshotSha256: sha(JSON.stringify(freshRow.snapshot)) };
    check('Supported LPR policy/action mutation changes new freeze; cold same-run reopen remains exact original without regeneration', { originalSnapshotSha256: frozenHash, runs: 2, mutatedDecisionEvents: 7, mutatedDistinctVisits: 2, currentPolicyModes: afterMutation.policies.byMode });
    // Preserve all six original oracles first; supported new writes exercise the missing dimensions.
    await lpr.controller.upsertVehiclePolicy({tenantId,policyId:monitor.id,internalToken:process.env.INTERNAL_SERVICE_TOKEN,idempotencyKey:'R04-restore-monitor-'+runId,body:{id:monitor.id,mode:'monitor'}});
    const hitInputs=[];
    async function recognize(policy,ts,label,inputTenant=tenantId,camera=registryId,inputSite=siteId){
      const id='R04-'+label+'-'+runId;
      const reply=await r.withClock(capturedAt-500,()=>lpr.controller.ingestRecognition({tenantId:inputTenant,internalToken:process.env.INTERNAL_SERVICE_TOKEN,sourceEventId:id,idempotencyKey:'R04-recognition:'+id,registryId:camera,cameraId:camera,siteId:inputSite,plateText:policy.plateText,ts,policyEvaluation:{schemaVersion:1,policyStatus:'spoofed-device-value'}}));
      assert.equal(reply.materialized.materialized,true);
      const row=await coldLpr.visits.findOne({tenantId:inputTenant,id}).lean();assert.ok(row.policyId);assert.equal(row.policyStatus,policy.mode);assert.equal(row.entryAt,ts);
      const event=await coldLpr.recognitions.findOne({tenantId:inputTenant,sourceEventId:id}).lean();
      assert.equal(event.policyEvaluation.policyStatus,policy.mode);assert.equal(event.policyEvaluation.evaluatedAt,new RealDate(capturedAt-500).toISOString());
      assert.equal(event.ts,ts);assert.equal(event.policyEvaluation.basis,'current_policy_at_first_recognition_commit');
      hitInputs.push({id,tenantId:inputTenant,cameraId:camera,siteId:inputSite,ts,mode:row.policyStatus,policyId:row.policyId,evaluatedAt:event.policyEvaluation.evaluatedAt});return id;
    }
    const hitVisits=[];for(const [index,policy] of policies.entries())hitVisits.push(await recognize(policy,from+30000+index*1000,policy.mode));
    await recognize(policies[0],from-1,'before');await recognize(policies[1],to,'exact-to');
    await recognize(policies[2],from+35000,'wrong-site',tenantId,'other-camera','site-other');
    await recognize({plateText:'FOREIGN99',mode:'monitor'},from+36000,'foreign',foreignTenant);
    const actors=['R04-owned-actor-a-'+runId,'R04-owned-actor-b-'+runId];
    const actorActions=[];for(const [index,actor] of actors.entries()){
      const input=r.decision(tenantId,hitVisits[0],'authorized_by_manager','R04-actor-'+index+'-'+runId,actor);
      input.body.actorDisplayName='private-actor-'+index+'@example.invalid';
      const action=await r.withClock(from+40000+index*1000,()=>lpr.controller.recordVisitDecision(input));assert.equal(action.status,'recorded');actorActions.push(action.actionId);
      const replay=await r.withClock(from+40000+index*1000,()=>lpr.controller.recordVisitDecision(input));assert.equal(replay.replayed,true);assert.equal(replay.actionId,action.actionId);
    }
    const hitRows=await coldLpr.visits.find({tenantId,siteId,cameraId:registryId,policyId:{$exists:true},entryAt:{$gte:from,$lt:to}}).lean();assert.equal(hitRows.length,4);
    const byMode={log_only:0,monitor:0,restrict:0,auto_allow:0};for(const row of hitRows)byMode[row.policyStatus]++;assert.deepEqual(byMode,{log_only:1,monitor:1,restrict:1,auto_allow:1});
    const selectedActions=(await coldLpr.visits.find({tenantId,siteId,cameraId:registryId}).lean()).flatMap(v=>(v.operatorActions??[]).filter(a=>a.action==='visit_decision'&&a.createdAt>=from&&a.createdAt<to));
    assert.equal(selectedActions.length,9);assert.equal(new Set(selectedActions.map(a=>a.createdBySubject)).size,3);assert.equal(selectedActions.filter(a=>actors.includes(a.createdBySubject)).length,2);
    const gapSummary=await r.withClock(capturedAt,()=>rpc(request));assert.equal(gapSummary.visits.total,5);assert.equal(gapSummary.decisions.events,9);assert.equal(gapSummary.decisions.distinctVisits,3);assert.equal(gapSummary.decisions.byDecision.authorized_by_manager,3);assert.deepEqual(gapSummary.policies.byMode,expected.policies.byMode);
    proof.gapInputs={hitInputs,actorActionIds:actorActions,expectedPolicyHits:{total:4,byMode},expectedActorAggregate:{decisionEvents:9,distinctActors:3,unknownActorEvents:0}};
    proof.gapNativeSummary=gapSummary;
    check('Actual supported recognition writes retain four scoped period policy evaluations; before/exact-to/wrong-site/foreign evaluations excluded independently of inventory or decisions',{policyHits:4,byMode,decisions:9,actors:3});
    const gapContext={...context,reportRunId:context.reportRunId+'-R04-policy-actors'},gap=await bounded('R04_native_policy_actor_admission',()=>build(coldOwner,gapContext),35000);
    const gapRow=await coldSnapshots.readRun(tenantId,gapContext.reportRunId);assert.ok(gapRow);assert.equal(gap.siteFacts.sources.lpr.metrics.totalVisits,5);assert.equal(gap.siteFacts.sources.lprDecisions.metrics.decisionEvents,9);
    for(const value of [...actors,...policies.map(p=>p.plateText),...hitInputs.map(p=>p.id),'private-actor-0@example.invalid','private-actor-1@example.invalid'])assert.ok(!JSON.stringify(gapRow.snapshot).includes(value),'No plate/actor/visit PII may enter frozen aggregate facts');
    const independent=await bounded('R04_independent_cold',()=>r.connection(dbName));
    try{
      const independentRun=independent.model('ReportRun',ReportRunSchema),store=new ReportSnapshotsService(independentRun),owner=makeReports(independent,store);
      const saved=await store.readRun(tenantId,gapContext.reportRunId);assert.deepEqual(saved,gapRow);const reopen=await build(owner,gapContext);assert.deepEqual(reopen,gap);
      assert.equal(sha(JSON.stringify((await store.readRun(tenantId,context.reportRunId)).snapshot)),frozenHash);
    }finally{await independent.close();}
    proof.gapFreeze={reportRunId:gapContext.reportRunId,siteFacts:gap.siteFacts,snapshotSha256:sha(JSON.stringify(gapRow.snapshot))};
    proof.missingDimensions={ownerPolicyHits:gapSummary.policyHits??null,ownerActors:gapSummary.actors??null,reportPolicyHits:gap.siteFacts.sources.lprPolicyHits??null,reportActors:gap.siteFacts.sources.lprActors??null};
    check('Native fresh Reports freezes aggregate facts without PII; independent cold owner retains new and original report facts exactly',{runs:await coldRunModel.countDocuments({tenantId}),gapSnapshotSha256:proof.gapFreeze.snapshotSha256});
    unchanged();
    const actorFacts=gap.siteFacts.sources.lprActors,policyFacts=gap.siteFacts.sources.lprPolicyHits;
    assert.equal(gapSummary.actors.events,9);assert.equal(gapSummary.actors.distinctActors,3);assert.equal(gapSummary.actors.unknownActorEvents,0);
    assert.equal(gapSummary.actors.basis,'decision_time_retained_principals');assert.equal(gapSummary.actors.completeness,'partial');assert.equal(gapSummary.actors.dataThrough,null);
    assert.equal(actorFacts.status,'partial');assert.deepEqual(actorFacts.metrics,{decisionEvents:9,distinctActors:3,unknownActorEvents:0});assert.equal(actorFacts.basis,'decision_time_retained_principals');assert.match(actorFacts.timeBasis,/\[from,to\)/);
    assert.equal(gapSummary.policyHits.completeness,'partial');assert.equal(gapSummary.policyHits.basis,'first_commit_retained_policy_observations');assert.equal(gapSummary.policyHits.total,5);assert.equal(gapSummary.policyHits.evaluated,5);assert.equal(gapSummary.policyHits.matched,4);assert.equal(gapSummary.policyHits.noMatch,1);assert.equal(gapSummary.policyHits.unknown,0);assert.deepEqual(gapSummary.policyHits.byMode,byMode);assert.equal(gapSummary.policyHits.evaluatedThrough,new RealDate(capturedAt-500).toISOString());assert.ok(RealDate.parse(gapSummary.policyHits.evaluatedThrough)>to);
    assert.equal(policyFacts.status,'partial');assert.deepEqual(policyFacts.metrics,{recognitionEvents:5,evaluatedRecognitionEvents:5,policyHitEvents:4,noPolicyMatchEvents:1,unknownPolicyEvaluationEvents:0,...byMode});assert.match(policyFacts.timeBasis,/not necessarily in force/);assert.equal(policyFacts.evaluatedThrough,gapSummary.policyHits.evaluatedThrough);
    const {renderEnterpriseReportHtml}=product('reports','services/report-enterprise-html.renderer'),{buildSummaryCatalogue}=product('reports','services/report-summary-facts');
    proof.actorLocaleOutput=[];
    for(const locale of ['en','ar']){
      const data={...gap,meta:{...gap.meta,locale}},catalogue=buildSummaryCatalogue(data),html=renderEnterpriseReportHtml({data,localeInput:{locale,timezone:'UTC'}});
      assert.ok(catalogue['S-lprActors']);assert.ok(catalogue['S-lprPolicyHits']);assert.ok(catalogue['S-lprPolicyHits'].includes(gapSummary.policyHits.evaluatedThrough));assert.ok(catalogue['S-lprPolicyHits'].includes(new RealDate(from).toISOString()));assert.ok(html.includes(policyFacts.reason));assert.ok(!html.includes('undefined'));
      for(const value of [...actors,...policies.map(p=>p.plateText),'private-actor-0@example.invalid'])assert.ok(!html.includes(value)&&!JSON.stringify(catalogue).includes(value));
      proof.actorLocaleOutput.push({locale,sentence:catalogue['S-lprActors'],htmlSha256:sha(html)});
    }
    check('Actual native owner and frozen Reports retain four policy observations separately from inventory, nine decisions/three actors, no-match coverage and distinct first-processing times in both locales', {actors:actorFacts,policyHits:policyFacts});
    const beforeMissingPrincipal=await ownerDigest(),missingPrincipal=r.decision(tenantId,hitVisits[0],'resolved','R04-missing-principal-'+runId);delete missingPrincipal.principalId;missingPrincipal.body.actorId=actors[0];
    await assert.rejects(lpr.controller.recordVisitDecision(missingPrincipal),/principalId is required/);assert.equal(await ownerDigest(),beforeMissingPrincipal);
    check('Supported decision write refuses missing trusted principal despite body actor spoof and leaves all durable rows unchanged', {refused:true});
    const legacyDb=dbName+'_legacy',legacy=await bounded('R04_legacy_initial_database',()=>r.connection(legacyDb)),legacyCold=await r.connection(legacyDb);
    let legacyRead,legacyColdRead;
    try{
      const lm=r.lprModels(legacy),cm=r.lprModels(legacyCold);
      const initial={tenantId,id:'R04-declared-legacy-initial-'+runId,siteId,cameraId:registryId,entryAt:from-1,operatorActions:[{id:'R04-declared-legacy-action-'+runId,action:'visit_decision',decision:'resolved',createdAt:from+50000,createdBySubject:'R04-spoofed-legacy-subject',createdBy:'private-legacy-display@example.invalid',actorId:actors[0]}]};
      // This is declared INITIAL legacy input, separate from every supported baseline write.
      await lm.visits.create(initial);
      const makeRead=(connection,models)=>new LprReadService(models.recognitions,models.visits,models.policies,models.purposes,new LprWorkflowStore(connection.model('R04LegacyWorkflowOutbox',LprWorkflowOutboxSchema),connection.model('R04LegacyProjection',LprReadModelProjectionSchema)));
      legacyRead=makeRead(legacy,lm);legacyColdRead=makeRead(legacyCold,cm);
      const legacyTcp=await bounded('R04_legacy_native_read_tcp',()=>r.serve(LprReadController,LprReadService,legacyRead));apps.push(legacyTcp.app);process.env.LPR_SERVICE_PORT=String(legacyTcp.port);
      const lc=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:legacyTcp.port}});clients.push(lc);
      const ls=await r.withClock(capturedAt,()=>firstValueFrom(lc.send({cmd:'lpr.report_summary'},{...request,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000))));
      assert.equal(ls.decisions.events,1);assert.equal(ls.actors.events,1);assert.equal(ls.actors.distinctActors,0);assert.equal(ls.actors.unknownActorEvents,1);assert.equal(ls.policyHits.completeness,'unavailable');
      const coldLs=await r.withClock(capturedAt,()=>legacyColdRead.getReportSummary({...request,internalToken:process.env.INTERNAL_SERVICE_TOKEN}));assert.deepEqual(coldLs,ls);
      const lr=legacy.model('ReportRun',ReportRunSchema),lcr=legacyCold.model('ReportRun',ReportRunSchema),store=new ReportSnapshotsService(lr),cs=new ReportSnapshotsService(lcr);await lr.createIndexes();
      const lo=makeReports(legacy,store),co=makeReports(legacyCold,cs),ctx={...context,reportRunId:context.reportRunId+'-declared-legacy-unknown'};
      const data=await bounded('R04_legacy_native_report',()=>build(lo,ctx),35000),row=await cs.readRun(tenantId,ctx.reportRunId);assert.deepEqual(data.siteFacts.sources.lprActors.metrics,{decisionEvents:1,distinctActors:0,unknownActorEvents:1});assert.equal(data.siteFacts.sources.lprActors.status,'partial');assert.equal(data.siteFacts.sources.lprPolicyHits.status,'unavailable');
      const frozenBefore=JSON.stringify(row);assert.deepEqual(await build(co,ctx),data);assert.equal(JSON.stringify(await cs.readRun(tenantId,ctx.reportRunId)),frozenBefore);
      assert.ok(!frozenBefore.includes('R04-spoofed-legacy-subject')&&!frozenBefore.includes('private-legacy-display@example.invalid')&&!frozenBefore.includes(actors[0]));
      proof.declaredLegacyUnknown={dbName:legacyDb,inputBasis:'isolated synthetic INITIAL legacy action, not a successful supported write',actors:ls.actors,reportActors:data.siteFacts.sources.lprActors,snapshotSha256:sha(frozenBefore),rawRowsUnchanged:sha(JSON.stringify(await lm.visits.find({}).lean()))===sha(JSON.stringify(await cm.visits.find({}).lean()))};assert.equal(proof.declaredLegacyUnknown.rawRowsUnchanged,true);
      check('Separate declared legacy initial input yields actual native owner/report/cold unknown1 and distinctActors0; spoofed subject/display/body identities cannot create a verified actor',proof.declaredLegacyUnknown);
    }finally{
      for(const reader of [legacyRead,legacyColdRead]){reader?.topologyClient?.close();reader?.alertsClient?.close();reader?.recordingsClient?.close();}
      await legacyCold.close();await legacy.close();
    }
    process.env.LPR_SERVICE_PORT=String(lprTcp.port);
    const beforeEvidence=JSON.stringify(await coldLpr.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
    await lpr.controller.upsertVehiclePolicy({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,idempotencyKey:'R04-post-hit-policy-change-'+runId,body:{id:monitor.id,mode:'restrict'}});
    const retained=await r.withClock(capturedAt,()=>rpc(request));assert.deepEqual(retained.policyHits,gapSummary.policyHits);assert.equal(retained.policies.byMode.monitor,0);
    const replayInput=hitInputs.find(x=>x.id===hitVisits[0]);
    await lpr.controller.ingestRecognition({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,sourceEventId:replayInput.id,idempotencyKey:'R04-native-replay-'+runId,registryId:registryId,cameraId:registryId,siteId,plateText:policies[0].plateText,ts:replayInput.ts});
    await lpr.controller.rebuildVisitSessions({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,idempotencyKey:'R04-report-rebuild-'+runId,siteId,cameraId:registryId,fromTs:from,toTs:to,clearExisting:true});
    assert.equal(JSON.stringify(await coldLpr.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),beforeEvidence);
    const rebuilt=await r.withClock(capturedAt,()=>rpc(request));assert.deepEqual(rebuilt.policyHits,gapSummary.policyHits);assert.equal(rebuilt.decisions.events,6);assert.deepEqual(rebuilt.decisions.byDecision,expected.byDecision);
    const surviving=await coldLpr.visits.findOne({tenantId,id:beforeVisit}).lean();assert.equal(surviving.id,beforeVisit);assert.ok(surviving.entryAt<from);
    assert.deepEqual(surviving.operatorActions,firstCold.operatorActions);
    const retainedActions=surviving.operatorActions.filter(a=>a.action==='visit_decision'&&a.createdAt>=from&&a.createdAt<to);
    assert.deepEqual(retainedActions.map(a=>a.id).sort(),receipts.map(a=>a.actionId).sort());assert.equal(retainedActions.length,6);
    assert.equal(sha(JSON.stringify((await coldSnapshots.readRun(tenantId,gapContext.reportRunId)).snapshot)),proof.gapFreeze.snapshotSha256);
    check('Policy inventory mutation, supported recognition replay and actual scoped visit rebuild preserve immutable hit counts and original frozen actor/report snapshot',{matched:rebuilt.policyHits.matched,rebuiltDecisions:6,originalBeforeWindowVisitActionsUnchanged:true,originalFrozenDecisions:9});
    const legacyId='R04-declared-initial-legacy-recognition-'+runId;
    const legacyRecord={tenantId,siteId,cameraId:registryId,agentId:'fixture-floor',sourceEventId:legacyId,ts:from+50000,plateText:'PRIVATELEGACY99'};
    await m.recognitions.collection.insertMany([legacyRecord,{...legacyRecord,ts:from+50001},{...legacyRecord,sourceEventId:legacyId+'-invalid',policyEvaluation:{schemaVersion:1,basis:'current_policy_at_first_recognition_commit',scopeBasis:'topology_at_first_processing',inputDigest:'a'.repeat(64),evaluatedAt:'invalid-date',outcome:'matched',policyStatus:'monitor',policyId:'private-invalid-policy',alertOnDetection:true,automateGateAccess:false,restrictEntry:false}}]);
    const initialLegacy=JSON.stringify(await coldLpr.recognitions.find({tenantId,sourceEventId:{$in:[legacyId,legacyId+'-invalid']}}).sort({_id:1}).lean());
    const partial=await r.withClock(capturedAt,()=>rpc(request));assert.equal(partial.policyHits.total,7);assert.equal(partial.policyHits.evaluated,5);assert.equal(partial.policyHits.matched,4);assert.equal(partial.policyHits.unknown,2);assert.deepEqual(partial.policyHits.byMode,byMode);
    const partialContext={...context,reportRunId:context.reportRunId+'-legacy-unknown'},partialData=await bounded('R04_partial_legacy_report',()=>build(reportOwner,partialContext),35000),partialRow=await coldSnapshots.readRun(tenantId,partialContext.reportRunId);
    assert.equal(partialData.siteFacts.sources.lprPolicyHits.metrics.unknownPolicyEvaluationEvents,2);assert.equal(partialData.siteFacts.sources.lprPolicyHits.status,'partial');
    const independentFinal=await bounded('R04_final_independent_cold',()=>r.connection(dbName));
    try{const ims=nativeModels(independentFinal),ir=new LprReadService(ims.recognitions,ims.visits,ims.policies,ims.purposes,new LprWorkflowStore(independentFinal.model('FinalWorkflow',LprWorkflowOutboxSchema),independentFinal.model('FinalProjection',LprReadModelProjectionSchema)));
      try{const actual=await r.withClock(capturedAt,()=>ir.getReportSummary({...request,internalToken:process.env.INTERNAL_SERVICE_TOKEN}));assert.deepEqual(actual.policyHits,partial.policyHits);}finally{ir.topologyClient.close();ir.alertsClient.close();ir.recordingsClient.close();}
      const irm=independentFinal.model('ReportRun',ReportRunSchema),istore=new ReportSnapshotsService(irm),io=makeReports(independentFinal,istore);
      assert.deepEqual(await build(io,partialContext),partialData);assert.deepEqual(await istore.readRun(tenantId,partialContext.reportRunId),partialRow);
      assert.equal(sha(JSON.stringify((await istore.readRun(tenantId,gapContext.reportRunId)).snapshot)),proof.gapFreeze.snapshotSha256);
    }finally{await independentFinal.close();}
    assert.equal(JSON.stringify(await coldLpr.recognitions.find({tenantId,sourceEventId:{$in:[legacyId,legacyId+'-invalid']}}).sort({_id:1}).lean()),initialLegacy);
    for(const locale of ['en','ar']){const data={...partialData,meta:{...partialData.meta,locale}},cat=buildSummaryCatalogue(data),html=renderEnterpriseReportHtml({data,localeInput:{locale,timezone:'UTC'}});assert.ok(cat['S-lprPolicyHits'].includes(partial.policyHits.evaluatedFrom));assert.ok(cat['S-lprPolicyHits'].includes(partial.policyHits.evaluatedThrough));assert.ok(!html.includes('undefined'));for(const value of ['PRIVATELEGACY99','private-invalid-policy',legacyId])assert.ok(!html.includes(value)&&!JSON.stringify(partialRow.snapshot).includes(value));}
    proof.retainedHitPartial={policyHits:partial.policyHits,reportFacts:partialData.siteFacts.sources.lprPolicyHits,snapshotSha256:sha(JSON.stringify(partialRow.snapshot)),initialLegacyRowsUnchanged:true};
    check('Declared initial duplicate legacy and invalid timestamp controls remain unknown2 without backfill; native owner/report and independent cold frozen en/ar output preserve original four hits',proof.retainedHitPartial);
    unchanged();proof.acceptance='Retained server-owned first-commit policy observations and decision actors are proven; legacy or policy-in-force history remains explicitly unknown and no physical gate execution is inferred';
    proof.status = 'passed';
  } catch (error) { proof.status = 'failed'; proof.failure = { stage: proof.stages.at(-1)?.stage, name: error.name, message: String(error.message).replace(/eyJ[A-Za-z0-9_.-]+/g, '[token]').slice(0, 450) }; process.exitCode = 1; }
  finally {
    mark('cleanup'); for (const owner of reports) owner.onModuleDestroy(); lpr?.materializer?.onModuleDestroy(); lpr?.authority.onModuleDestroy();
    for (const client of clients.reverse()) client.close(); read?.topologyClient?.close(); read?.alertsClient?.close(); read?.recordingsClient?.close(); alertOwner?.topologyClient?.close();
    for (const app of apps.reverse()) await bounded('close_owner', () => app.close(), 10000);
    if (cold) await cold.close(); if (conn) await conn.close(); if (proof.status === 'passed') clearTimeout(watchdog);
    proof.capturedAt = new RealDate().toISOString(); fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n');
    console.log(JSON.stringify({ status: proof.status, receipt: path.relative(root, receiptPath), checks: proof.checks.length, failure: proof.failure }));
  }
}
main().catch(error => { proof.status = 'cleanup_failed'; proof.failure = { name: error.name, message: String(error.message).slice(0, 250) }; fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n'); console.error(JSON.stringify(proof.failure)); process.exitCode = 1; });
