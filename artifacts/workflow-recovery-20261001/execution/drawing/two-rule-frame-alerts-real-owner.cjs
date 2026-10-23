// MR01/MR03 and configured MR04 boundaries: HTTP -> native Analytics/outbox -> Alerts TCP/Mongo.
// Synthetic principal/grants, initial camera/site records, projection input and leaf adapters are explicit seams.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core'), { Module } = require('@nestjs/common');
const { Transport } = require('@nestjs/microservices');
const { I18nModule, I18nJsonLoader, I18nService } = require('nestjs-i18n');
const root = process.cwd(), runId = randomUUID(), startedAt = new Date().toISOString();
const prefix = `two-rule-frame-alerts-${startedAt.replaceAll(':', '-')}-${runId}`;
const receiptPath = path.join(__dirname, `${prefix}.json`), stagePath = path.join(__dirname, `${prefix}-stages.json`);
const proof = { runId, startedAt, status: 'running', cases: [], fixturesRetained: true,
  limitations: ['Synthetic principal middleware and camera/permission grants; no Device Identity, PostgreSQL, Redis or mTLS proof',
    'Synthetic camera/site records and validated owner projection input; Drawing publication/compilation is separate evidence',
    'Actual HTTP schema/guard, native Analytics Mongo transactions/outbox and authenticated Alerts/Topology TCP; no canned product response',
    'Storage disabled; notification and workflow downstream leaves are local recorded sinks, not provider delivery or durable notification workflow proof',
    'Fixture event clock is explicitly Date.now()-15000; host clock unchanged; no legacy quiet-window grouping oracle'] };
const stage = name => { proof.stage = name; fs.writeFileSync(stagePath, JSON.stringify({ runId, stage: name, capturedAt: new Date().toISOString() }) + '\n'); };
const digest = file => createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
// Filled from inspected current source at preparation time. Compiled output must be fresh and remain unchanged during the run.
const sourcePins = {
  "services/analytics/src/services/measurement-v2.service.ts": "bdf3ca26a68df7a004c79ae33f8f3596bfff03a1bdc11fe454497a16a3e2d668",
  "services/analytics/src/services/measurement-config-projection.service.ts": "5ada013f57ce54b6b85b8237fd3864f7e899ffef02d5af016e5799d5f4715aea",
  "services/analytics/src/services/measurement-v2-outbox.service.ts": "72de0d184e703e9a4ca8f714c10fa39a8192dc7e4f703118e299bef2e7dc8e13",
  "services/analytics/src/services/measurement-v2-episode.ts": "6d77a4baed5e7a52b6106c6b54690cfe0b4293c7b273bf866b6ab68de10ae9d8",
  "services/analytics/src/models/measurement-v2.model.ts": "ba82e836b816c48bf685705948ae31334f971f6580918ee9bf323c09bac16996",
  "services/analytics/src/services/__fixtures__/measurement-config.fixture.ts": "f16a6dc2b50e9806920cb57526acbd1c374abf64b8de14a19a5b389d167c232e",
  "services/analytics/src/domains/analytics-core/analytics-core.controller.ts": "265990efaf5ee6d486062e8fe4ac972d20179c203c9f4d04fac42047be7646f8",
  "services/api-gateway/src/api/topology/ai-rule-measurements.controller.ts": "a7c40aef9616046041e31cf4641a145cde4c326d125ca3819f2e21c36dc3360e",
  "services/api-gateway/src/api/topology/ai-rule-measurements.service.ts": "9c024929cb453e9c5d24ae9bc2f144bb3568dab6d1c8e28b62b24ae5db38fe32",
  "services/api-gateway/src/auth/internal-or-service-client-media-ingest.guard.ts": "9a325412634c44c61793f72ff14181d542d986d76e1c038c47b5650e4444d027",
  "services/api-gateway/src/auth/permissions-resolver.service.ts": "c824f882a49a6744eb19c729bc0d7805b004a62aa049fb1c07541c9881049f83",
  "services/alerts/src/app.service.ts": "adee9e4ac5b41dd3809c6a2695cd0ec94620701437fa020c90fb794c751e243c",
  "services/alerts/src/domains/alerts/alerts.service.ts": "7458bdc690067f2239402cc4d154c8cdd043a66c9f60e514b22ab4fe25cd3374",
  "services/alerts/src/domains/alerts/alerts.controller.ts": "50e8f12bf8ac49a64b1115a88fa21443ca803baf76ab477ce0540ffd98b72a6e",
  "services/alerts/src/dto/rule-episode.dto.ts": "2bea7336d578b3cffe23fe0bc34242e085af6832ed71254a2015eb0b4f66a9c5",
  "services/alerts/src/services/alert-types.service.ts": "45f8a646e56f5271cbc6433fb5eda0a6e52945bbe94bd3745bdccc9f2047c7a9",
  "services/alerts/src/services/alerts-incident-journal.service.ts": "5bfdb4463c9fa9becf042ea5189b1f3e096d24129eabf64587ed38ca0539b64b",
  "services/alerts/src/services/alerts-incident-changes.service.ts": "e7c2dfab0053ca5fce2d701ce130b651f6f49fbe18f2668b38ae20b11e6adc30",
  "services/alerts/src/models/alert.model.ts": "a91397230be240b1ffd2c24b8643194813ab8ac4a12d5f2aab224d273c1c8b97",
  "services/alerts/src/models/alert-incident.model.ts": "adefe8d3d25f38881f7a4406090765c48e3c73b72097c84be991de6dec3fc595",
  "services/topology/src/domains/topology/topology.service.ts": "2c705890d99abbb17a0e6921334c4da8979efe633e2331878858d811258ccbda",
  "services/topology/src/domains/topology/topology.controller.ts": "5697ee900a601add8130bcd64546136587f44e29da057259b47bdf1b496856b4",
  "services/topology/src/services/cameras.service.ts": "c37ed71b9598d4c8316d59a9c22d8abaf293b936f25ec9ed988099f81319e8a3",
  "services/topology/src/services/sites.service.ts": "c7b7fc592cf0ccecb68c2042802465cf97e6974f14c26303a459162ce5cc56c2",
  "libs/shared/src/domain/measurement-v2.ts": "4d5ffb525c7a4942bfa3c901a25b41bf5bf28cd32f05e030278f931781fe30d4",
  "libs/shared/src/domain/measurement-v2-flags.ts": "81d1b72dd4e4864c332931ed3494e3e8f35196c816f6f3bd9577c9ae3149c66b",
  "libs/shared/src/domain/alert-type.ts": "1265781bf61d8eb0b7082211b2d225ece8d951ac1a9b8fa76bc2e74eef1be1f6",
  "services/analytics/src/services/measurement-v2-evaluator.ts": "0be00c346749f11e54b885193733f425c75fc6fcff461b5b512398a1b3c577c8"
};
const pairs = [
  ['analytics', 'services/measurement-v2.service'], ['analytics', 'services/measurement-config-projection.service'],
  ['analytics', 'services/measurement-v2-outbox.service'], ['analytics', 'services/measurement-v2-episode'],
  ['analytics', 'services/measurement-v2-evaluator'],
  ['analytics', 'models/measurement-v2.model'], ['analytics', 'services/__fixtures__/measurement-config.fixture'],
  ['analytics', 'domains/analytics-core/analytics-core.controller'],
  ['api-gateway', 'api/topology/ai-rule-measurements.controller'], ['api-gateway', 'api/topology/ai-rule-measurements.service'],
  ['api-gateway', 'auth/internal-or-service-client-media-ingest.guard'], ['api-gateway', 'auth/permissions-resolver.service'],
  ['alerts', 'app.service'], ['alerts', 'domains/alerts/alerts.service'], ['alerts', 'domains/alerts/alerts.controller'],
  ['alerts', 'dto/rule-episode.dto'],
  ['alerts', 'services/alert-types.service'], ['alerts', 'services/alerts-incident-journal.service'],
  ['alerts', 'services/alerts-incident-changes.service'], ['alerts', 'models/alert.model'], ['alerts', 'models/alert-incident.model'],
  ['topology', 'domains/topology/topology.service'], ['topology', 'domains/topology/topology.controller'],
  ['topology', 'services/cameras.service'], ['topology', 'services/sites.service'],
];
function preflight() {
  assert.equal(Object.keys(sourcePins).length, pairs.length + 3, 'preparation source pins missing');
  const files = [];
  for (const [service, file] of pairs) {
    const src = `services/${service}/src/${file}.ts`, dist = `services/${service}/dist/${file}.js`;
    assert.equal(digest(src), sourcePins[src], `source changed: ${src}; review and reprepare before running`);
    assert.ok(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, src)).mtimeMs,
      `stale compiled owner: ${dist}; parent must rebuild ${service}`);
    files.push({ source: src, sourceSha256: digest(src), dist, distSha256: digest(dist) });
  }
  for (const source of Object.keys(sourcePins).filter(file => file.startsWith('libs/'))) {
    assert.equal(digest(source), sourcePins[source], `shared source changed: ${source}`);
    const dist = source.replace('/src/', '/dist/').replace(/\.ts$/, '.js');
    assert.ok(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs, `stale shared output: ${dist}`);
    files.push({ source, sourceSha256: digest(source), dist, distSha256: digest(dist) });
  }
  proof.sources = files; proof.harnessSha256 = digest(path.relative(root, __filename));
}
function unchanged() {
  for (const item of proof.sources) {
    assert.equal(digest(item.source), item.sourceSha256, `source changed while running: ${item.source}`);
    assert.equal(digest(item.dist), item.distSha256, `dist changed while running: ${item.dist}`);
  }
}
async function bounded(label, operation, ms = 20000) {
  stage(label); let timer;
  try { return await Promise.race([operation(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline: ${label}`)), ms); })]); }
  finally { clearTimeout(timer); }
}
async function freePort() {
  const probe = net.createServer(); await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port;
}
const product = (service, file) => require(path.join(root, 'services', service, 'dist', file));
async function sequence(name, queueDepth, occupancy, expected, comparison = 'gte') {
  const dbName = `workflow_two_rules_${randomUUID().replaceAll('-', '')}`, tenantId = `tenant-${randomUUID()}`;
  assert.ok(dbName.length <= 63);
  const registryId = `camera-${name}`, siteId = `site-${name}`, publisher = `fixture-client-${name}`;
  assert.ok(['gte', 'gt'].includes(comparison));
  const result = { name, dbName, tenantId, expectedOpenings: expected, comparison, queueThreshold: 10, crowdThreshold: 15, queueDepth, occupancy, checks: [], completed: false };
  proof.cases.push(result);
  const apps = []; let connection, cold, runtime, sender, gateway, alertOwner;
  const { MeasurementV2Service } = product('analytics', 'services/measurement-v2.service');
  const { MeasurementV2OutboxService } = product('analytics', 'services/measurement-v2-outbox.service');
  const { MeasurementConfigProjectionService } = product('analytics', 'services/measurement-config-projection.service');
  const { MeasurementConfigProjectionEntity, MeasurementConfigProjectionSchema, MEASUREMENT_V2_DURABLE_MODELS } = product('analytics', 'models/measurement-v2.model');
  const { projectionFixture } = product('analytics', 'services/__fixtures__/measurement-config.fixture');
  const { AnalyticsCoreController } = product('analytics', 'domains/analytics-core/analytics-core.controller');
  const { AnalyticsDomainService } = product('analytics', 'domains/analytics/analytics.service');
  const { AiRuleMeasurementsController } = product('api-gateway', 'api/topology/ai-rule-measurements.controller');
  const { AiRuleMeasurementsService } = product('api-gateway', 'api/topology/ai-rule-measurements.service');
  const { InternalOrServiceClientMediaIngestGuard } = product('api-gateway', 'auth/internal-or-service-client-media-ingest.guard');
  const { PermissionsResolverService } = product('api-gateway', 'auth/permissions-resolver.service');
  const { ProblemDetailsFilter } = product('api-gateway', 'common/problem.filter');
  const { AppI18nService } = product('api-gateway', 'i18n/app-i18n.service');
  const { AppService } = product('alerts', 'app.service');
  const { AlertsDomainService } = product('alerts', 'domains/alerts/alerts.service');
  const { AlertsDomainController } = product('alerts', 'domains/alerts/alerts.controller');
  const { AlertTypesService } = product('alerts', 'services/alert-types.service');
  const { AlertsIncidentJournalService } = product('alerts', 'services/alerts-incident-journal.service');
  const { AlertsIncidentChangesService } = product('alerts', 'services/alerts-incident-changes.service');
  const { HttpRpcExceptionFilter } = product('alerts', 'http-rpc-exception.filter');
  const { TopologyDomainService } = product('topology', 'domains/topology/topology.service');
  const { TopologyDomainController } = product('topology', 'domains/topology/topology.controller');
  const { CamerasService } = product('topology', 'services/cameras.service');
  const { SitesService } = product('topology', 'services/sites.service');
  const serve = async (controller, providers) => {
    class LocalModule {} Module({ controllers: [controller], providers })(LocalModule);
    const port = await freePort();
    const app = await NestFactory.createMicroservice(LocalModule, { abortOnError: false, transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false });
    apps.push(app); app.useGlobalFilters(new HttpRpcExceptionFilter()); await app.listen(); return port;
  };
  try {
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = tenantId;
    connection = await bounded(`${name}:mongo`, () => mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise());
    cold = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
    const generic = collection => connection.model(collection, new mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), collection);
    const alerts = connection.model('Alerts', product('alerts', 'models/alert.model').AlertSchema, 'alerts');
    const incidents = connection.model('Incidents', product('alerts', 'models/alert-incident.model').AlertIncidentSchema, 'alert_incidents');
    const types = connection.model('Types', product('alerts', 'models/alert-type.model').AlertTypeSchema, 'alert_types');
    const journalSchemas = product('alerts', 'models/alerts-incident-journal.model'), changeSchemas = product('alerts', 'models/alerts-incident-change.model');
    const journals = connection.model('Journal', journalSchemas.AlertsIncidentJournalSchema, 'alerts_incident_journal');
    const journalCursors = connection.model('JournalCursor', journalSchemas.AlertsIncidentJournalCursorSchema, 'alerts_incident_journal_cursors');
    const changes = connection.model('Changes', changeSchemas.AlertsIncidentChangeSchema, 'alerts_incident_changes');
    const changeCursors = connection.model('ChangeCursor', changeSchemas.AlertsIncidentChangeCursorSchema, 'alerts_incident_change_cursors');
    const cameras = generic('cameras'), sites = generic('sites'), localCopies = generic('alerts_camera_copies'), zones = generic('zones'), agents = generic('agents');
    const configModel = connection.model(MeasurementConfigProjectionEntity.name, MeasurementConfigProjectionSchema);
    for (const { name: model, schema } of MEASUREMENT_V2_DURABLE_MODELS) connection.model(model, schema);
    await bounded(`${name}:indexes`, () => Promise.all([alerts, incidents, types, journals, journalCursors, changes, changeCursors].map(model => model.createIndexes())));
    // Initial owned input records are a declared seam; actual Topology lookup remains authoritative for Alerts.
    await sites.create({ tenantId, id: siteId, name: `Synthetic ${name} site` });
    await cameras.create({ tenantId, id: registryId, cameraId: 'local-camera', siteId, agentId: 'fixture-floor', name: 'Synthetic two-rule camera' });
    const taxonomy = new AlertTypesService(types);
    const alertTypeKey = 'synthetic_threshold_pair';
    await taxonomy.create({ key: alertTypeKey, label: 'Synthetic scalar threshold pair', category: 'operational', defaultSeverity: 'medium', enabled: true }, tenantId);
    const topologyPort = await bounded(`${name}:topology`, () => serve(TopologyDomainController, [{ provide: TopologyDomainService, useValue: new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites)) }]));
    process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topologyPort);
    const notifications = [], workflows = [];
    alertOwner = new AppService(alerts, localCopies, zones, agents, taxonomy, { isEnabled: () => false },
      { notify: async event => { notifications.push(event.id); } }, {},
      { ensureEnqueued: async event => { workflows.push(event.aggregateId); } }, incidents,
      new AlertsIncidentJournalService(journals, journalCursors), new AlertsIncidentChangesService(changes, changeCursors, alerts));
    const alertsPort = await bounded(`${name}:alerts`, () => serve(AlertsDomainController, [{ provide: AlertsDomainService, useValue: new AlertsDomainService(alertOwner, taxonomy, {}, {}, {}) }]));
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(alertsPort);
    const projector = new MeasurementConfigProjectionService(configModel); runtime = new MeasurementV2Service(connection); sender = new MeasurementV2OutboxService(connection);
    await bounded(`${name}:analytics-indexes`, async () => { await projector.onModuleInit(); await runtime.onModuleInit(); runtime.onModuleDestroy(); });
    const input = projectionFixture();
    const scope = { tenantId, siteId, registryId, cameraId: 'local-camera' };
    Object.assign(input, scope); input.geometries.forEach(row => Object.assign(row, scope)); input.bindings.forEach(row => Object.assign(row, scope));
    const { siteId: _siteId, ...ruleScope } = scope;
    input.rules.forEach(row => Object.assign(row, ruleScope, { alertTypeKey }));
    // Original four fixtures retain gte; new independent boundary fixtures explicitly configure strict >.
    input.rules.forEach(row => row.condition.predicates.forEach(predicate => { predicate.comparison = comparison; }));
    assert.equal((await projector.project(tenantId, input)).data.status, 'accepted');
    const config = await projector.read(tenantId, registryId); assert.ok(config);
    assert.equal(config.rules.length, 2); assert.equal(new Set(config.rules.map(row => row.geometryId)).size, 1);
    assert.equal(new Set(config.rules.map(row => row.alertTypeKey)).size, 1);
    assert.ok(config.rules.every(row => row.condition.predicates.every(predicate => predicate.comparison === comparison)));
    result.ownerRuleConditions = config.rules.map(row => ({ ruleId: row.ruleId, condition: row.condition }));
    const analyticsPort = await bounded(`${name}:analytics-tcp`, () => serve(AnalyticsCoreController, [
      { provide: AnalyticsDomainService, useValue: {} }, { provide: MeasurementConfigProjectionService, useValue: projector }, { provide: MeasurementV2Service, useValue: runtime }]));
    process.env.ANALYTICS_SERVICE_HOST = '127.0.0.1'; process.env.ANALYTICS_SERVICE_PORT = String(analyticsPort);
    gateway = new AiRuleMeasurementsService();
    class GatewayModule {} Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader,
      loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [] })],
    controllers: [AiRuleMeasurementsController], providers: [{ provide: AiRuleMeasurementsService, useValue: gateway },
      { provide: PermissionsResolverService, useValue: { resolvePermissions: async () => ['topology.ai_rule_measurements.ingest'], resolveAllowedCameraIds: async () => [registryId] } }, InternalOrServiceClientMediaIngestGuard] })(GatewayModule);
    const http = await bounded(`${name}:gateway`, () => NestFactory.create(GatewayModule, { abortOnError: false, logger: false })); apps.push(http);
    http.useGlobalFilters(new ProblemDetailsFilter(new AppI18nService(http.get(I18nService))));
    http.use((req, res, next) => { if (req.headers['x-qa-fixture'] === runId) req.user = { sub: publisher, tenantId, principalType: 'client', authnMethod: 'service-client-mtls', permissions: [] }; next(); });
    await http.listen(0, '127.0.0.1'); const base = await http.getUrl();
    const clock = Date.now() - 15000; result.eventClock = new Date(clock).toISOString();
    const frame = (eventId, sequence, queue, crowd, targetIds = config.rules.map(row => row.ruleId)) => ({
      schemaVersion: 2, eventId, sourceInstanceId: `source-${name}`, sequence, occurredAt: new Date(clock + (sequence - 1) * 1000).toISOString(),
      emittedAt: new Date(clock + (sequence - 1) * 1000).toISOString(), registryId, calibrationVersion: config.calibrationVersion, projectionSeq: config.projectionSeq, deliveryMode: 'live',
      ruleTargets: config.rules.filter(row => targetIds.includes(row.ruleId)).map(row => ({ ruleId: row.ruleId, ruleRevisionId: row.ruleRevisionId, ruleHash: row.ruleHash })),
      observations: config.bindings.map(row => ({ geometryId: row.geometryId, measurementBindingId: row.measurementBindingId, bindingRevisionId: row.bindingRevisionId,
        bindingHash: row.bindingHash, objectClass: row.objectClass, measurementKind: row.measurementKind, ...(row.measurementKind === 'queue_depth' ? { queueDepth: queue } : { occupancy: crowd }) })) });
    const post = async (body, expectedStatus = 201) => {
      const response = await fetch(`${base}/api/topology/measurement-frames/v2`, { method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'content-type': 'application/json', 'x-qa-fixture': runId }, body: JSON.stringify(body) });
      const json = await response.json(); assert.equal(response.status, expectedStatus, `HTTP admission: ${JSON.stringify(json)}`); return json;
    };
    const snapshot = async () => {
      const counts = {}; for (const collection of ['measurement_inbox', 'measurement_current_state', 'measurement_history', 'rule_episodes', 'analytics_business_outbox', 'alerts', 'alerts_incident_journal', 'alerts_incident_changes']) counts[collection] = await cold.collection(collection).countDocuments({ tenantId });
      const episodeRows = await cold.collection('rule_episodes').find({ tenantId }).sort({ ruleId: 1 }).toArray();
      const incidentRows = await cold.collection('alert_incidents').find({ tenantId }).sort({ ruleId: 1 }).toArray();
      const outboxRows = await cold.collection('analytics_business_outbox').find({ tenantId }).sort({ ruleId: 1, operationSequence: 1 }).toArray();
      const sourceRows = await cold.collection('alerts').find({ tenantId }).toArray();
      const dailyRows = await cold.collection('alerts_daily').find({ tenantId }).toArray();
      return { counts, episodes: episodeRows.map(row => ({ ruleId: row.ruleId, episodeId: row.episodeId, active: row.active, phase: row.phase, closeReason: row.closeReason })),
        incidents: incidentRows.map(row => ({ id: row.id, ruleId: row.ruleId, episodeId: row.episodeId, lifecycle: row.lifecycle, status: row.status, detectionCount: row.detectionCount, cameraId: row.cameraId, siteId: row.siteId, type: row.type, severity: row.severity, closeReason: row.closeReason })),
        outbox: outboxRows.map(row => ({ command: row.command, ruleId: row.ruleId, episodeId: row.episodeId, status: row.status, operationSequence: row.operationSequence, ownerReceipt: row.ownerReceipt,
          sourceEventId: row.payload.sourceEventId, geometryId: row.payload.geometryId, alertTypeKey: row.payload.alertTypeKey, openedAt: row.payload.openedAt })),
        sources: sourceRows.map(row => ({ id: row.id, ts: row.ts, type: row.type, ruleId: row.payload?.aiRule?.ruleId, geometryId: row.payload?.aiRule?.geometryId, sourceEventId: row.payload?.aiRule?.sourceEventId })).sort((a, b) => a.id.localeCompare(b.id)),
        dailyTotal: dailyRows.reduce((total, row) => total + row.total, 0) };
    };
    const opening = frame(`frame-${name}-${runId}`, 1, queueDepth, occupancy);
    if (name === 'both') { await post({ ...opening, publisherId: 'caller-override' }, 400); assert.equal(await cold.collection('measurement_inbox').countDocuments({ tenantId }), 0); result.checks.push('Strict native HTTP schema refuses caller publisher authority before any inbox write'); }
    stage(`${name}:opening-http`); assert.deepEqual(await post(opening), { data: { eventId: opening.eventId, result: 'accepted' } });
    const committed = await snapshot(); result.beforeDelivery = committed;
    assert.equal(committed.counts.measurement_inbox, 1); assert.equal(committed.counts.measurement_current_state, 2); assert.equal(committed.counts.measurement_history, 1); assert.equal(committed.episodes.length, expected);
    assert.equal(committed.outbox.length, expected); assert.equal(committed.incidents.length, 0); assert.equal(committed.sources.length, 0);
    assert.ok(committed.outbox.every(row => row.status === 'pending' && row.command === 'alerts.rule-episode.open'));
    assert.equal((await cold.collection('measurement_inbox').findOne({ tenantId })).publisherId, publisher);
    for (let index = 0; index < expected; index++) assert.equal(await bounded(`${name}:native-open-delivery-${index}`, () => sender.drainOnce()), true);
    assert.equal(await sender.drainOnce(), false);
    const delivered = await snapshot(); result.afterDelivery = delivered;
    assert.equal(delivered.incidents.length, expected); assert.equal(delivered.sources.length, expected); assert.equal(delivered.dailyTotal, expected);
    assert.equal(delivered.counts.alerts_incident_journal, expected); assert.equal(delivered.counts.alerts_incident_changes, expected);
    assert.equal(notifications.length, expected); assert.equal(workflows.length, expected);
    const expectedRules = config.rules.filter(row => (row.ruleId === 'queue-rule'
      ? (comparison === 'gt' ? queueDepth > 10 : queueDepth >= 10)
      : (comparison === 'gt' ? occupancy > 15 : occupancy >= 15))).map(row => row.ruleId).sort();
    assert.deepEqual(delivered.incidents.map(row => row.ruleId).sort(), expectedRules);
    for (const row of delivered.outbox) {
      assert.equal(row.status, 'delivered'); assert.equal(row.ownerReceipt.operation, 'open'); assert.equal(row.ownerReceipt.tenantId, tenantId);
      assert.equal(row.ownerReceipt.ruleId, row.ruleId); assert.equal(row.ownerReceipt.episodeId, row.episodeId); assert.equal(row.ownerReceipt.sourceEventId, opening.eventId);
      const incident = delivered.incidents.find(item => item.id === row.ownerReceipt.incidentId); assert.ok(incident);
      assert.equal(incident.ruleId, row.ruleId); assert.equal(incident.episodeId, row.episodeId); assert.equal(incident.lifecycle, 'rule_episode');
      assert.equal(incident.status, 'active'); assert.equal(incident.detectionCount, 1); assert.equal(incident.cameraId, registryId); assert.equal(incident.siteId, siteId); assert.equal(incident.type, alertTypeKey); assert.equal(incident.severity, 'medium');
    }
    assert.ok(delivered.sources.every(row => row.type === alertTypeKey && row.ts === clock && row.geometryId === config.geometries[0].geometryId && row.sourceEventId === opening.eventId));
    if (expected === 2) { assert.equal(new Set(delivered.incidents.map(row => row.id)).size, 2); assert.equal(new Set(delivered.incidents.map(row => row.episodeId)).size, 2); assert.equal(new Set(delivered.sources.map(row => row.ruleId)).size, 2); }
    result.checks.push(`Cold independent Mongo proves ${expected} expected native openings for ${name} (${comparison} queue10/crowd15), exact rule/episode/incident ACK and source/daily/journal/change facts`);
    assert.deepEqual(await post(opening), { data: { eventId: opening.eventId, result: 'duplicate' } }); assert.equal(await sender.drainOnce(), false);
    assert.deepEqual(await snapshot(), delivered); assert.equal(notifications.length, expected); assert.equal(workflows.length, expected);
    result.checks.push('Same-frame HTTP replay leaves all detection/intent/episode/incident counts and identities unchanged');
    if (name === 'both') {
      // Explicitly target queue only; full observations persist, sibling has no implicit observe/fan-out.
      const clearing = frame(`clear-queue-${runId}`, 2, 0, occupancy, ['queue-rule']);
      assert.deepEqual(await post(clearing), { data: { eventId: clearing.eventId, result: 'accepted' } });
      assert.equal(await bounded(`${name}:native-close-delivery`, () => sender.drainOnce()), true); assert.equal(await sender.drainOnce(), false);
      const cleared = await snapshot(); result.afterQueueClear = cleared;
      const queueIncident = cleared.incidents.find(row => row.ruleId === 'queue-rule'), crowdIncident = cleared.incidents.find(row => row.ruleId === 'crowd-rule');
      assert.equal(queueIncident.status, 'closed'); assert.equal(queueIncident.closeReason, 'condition_cleared');
      assert.deepEqual(crowdIncident, delivered.incidents.find(row => row.ruleId === 'crowd-rule'));
      assert.equal(cleared.episodes.find(row => row.ruleId === 'queue-rule').active, false); assert.equal(cleared.episodes.find(row => row.ruleId === 'crowd-rule').active, true);
      assert.equal(cleared.outbox.length, 3); const close = cleared.outbox.find(row => row.command === 'alerts.rule-episode.close');
      assert.equal(close.status, 'delivered'); assert.equal(close.ownerReceipt.incidentId, queueIncident.id); assert.equal(close.ownerReceipt.ruleId, queueIncident.ruleId); assert.equal(close.ownerReceipt.episodeId, queueIncident.episodeId);
      assert.equal(cleared.sources.length, 2); assert.equal(cleared.dailyTotal, 2); assert.equal(cleared.counts.alerts_incident_journal, 2); assert.equal(cleared.counts.alerts_incident_changes, 2);
      assert.equal(notifications.length, 2); assert.equal(workflows.length, 2);
      result.checks.push('Targeted queue clear closes only its existing incident; crowd identity remains active and unchanged; no closure detection or notification');
    }
    result.completed = true;
  } finally {
    stage(`${name}:cleanup`); runtime?.onModuleDestroy(); sender?.onModuleDestroy(); gateway?.analyticsClient?.close(); gateway?.topologyClient?.close(); alertOwner?.topologyClient?.close();
    for (const app of apps.reverse()) await bounded(`${name}:close-app`, () => app.close(), 10000);
    if (cold) await cold.close(); if (connection) await connection.close();
  }
}
async function main() {
  const watchdog = setTimeout(() => { proof.status = 'deadline_failed'; fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n'); process.exit(1); }, 360000);
  watchdog.unref();
  try {
    stage('preflight'); preflight(); process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    for (const key of ['REDIS_URL', 'REDIS_URL_FILE', 'WATCHLIST_REDIS_URL', 'WATCHLIST_REDIS_URL_FILE']) delete process.env[key];
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true'; process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    for (const args of [
      ['neither', 0, 0, 0], ['queue-only', 12, 0, 1], ['crowd-only', 0, 20, 1], ['both', 12, 20, 2],
      ['both-below', 9, 14, 0, 'gt'], ['both-equal', 10, 15, 0, 'gt'],
      ['queue-just-above', 11, 15, 1, 'gt'], ['crowd-just-above', 10, 16, 1, 'gt'], ['both-just-above', 11, 16, 2, 'gt'],
    ]) await bounded(`sequence:${args[0]}`, () => sequence(...args), 55000);
    unchanged(); proof.status = 'passed';
  } catch (error) { proof.status = 'failed'; proof.failure = { stage: proof.stage, name: error.name, message: error.message }; process.exitCode = 1; }
  finally { if (proof.status === 'passed') clearTimeout(watchdog); proof.capturedAt = new Date().toISOString(); fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n'); console.log(JSON.stringify({ status: proof.status, receipt: path.relative(root, receiptPath), completedCases: proof.cases.filter(row => row.completed).length, failure: proof.failure })); }
}
main();
