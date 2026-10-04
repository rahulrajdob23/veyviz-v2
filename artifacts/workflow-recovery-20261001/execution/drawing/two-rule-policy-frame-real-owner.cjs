// MR04 frame-driven native schedule/reset/cooldown: HTTP -> Analytics transaction/outbox -> Alerts TCP/Mongo.
// Synthetic principal/grants, initial camera/site records, projection input and leaf adapters are explicit seams.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core'), { Module } = require('@nestjs/common');
const { Transport } = require('@nestjs/microservices');
const { I18nModule, I18nJsonLoader, I18nService } = require('nestjs-i18n');
const RealDate = Date;
const root = process.cwd(), runId = randomUUID(), startedAt = new Date().toISOString();
const prefix = `two-rule-policy-frame-${startedAt.replaceAll(':', '-')}-${runId}`;
const receiptPath = path.join(__dirname, `${prefix}.json`), stagePath = path.join(__dirname, `${prefix}-stages.json`);
const proof = { runId, startedAt, status: 'running', cases: [], fixturesRetained: true,
  limitations: ['Synthetic principal middleware and camera/permission grants; no Device Identity, PostgreSQL, Redis or mTLS proof',
    'Synthetic camera/site records and validated owner projection input; Drawing publication/compilation is separate evidence',
    'Actual HTTP schema/guard, native Analytics Mongo transactions/outbox and authenticated Alerts/Topology TCP; no canned product response',
    'Storage disabled; notification and workflow downstream leaves are local recorded sinks, not provider delivery or durable notification workflow proof',
    'Per-frame process-local Date.now fixture clock is event time+1000ms; host clock unchanged; native runtime background sweep is stopped after initialization',
    'Frame-driven schedule/reset/cooldown only; no autonomous sweep, DST, physical sensor accuracy, historical quiet-window grouping or full MR04 acceptance'] };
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
  "services/analytics/src/services/measurement-v2-evaluator.ts": "0be00c346749f11e54b885193733f425c75fc6fcff461b5b512398a1b3c577c8",
  "services/analytics/src/domains/analytics/analytics.service.ts": "c17b468781acedd8ff3865648f33b5b076e03c967eb03c15dbe3a11258be3e60",
  "services/api-gateway/src/common/problem.filter.ts": "32c33d7e3a85b4ee4bb093efffb2381eab2c12aff21bc3248dddfe6b36cb87e3",
  "services/api-gateway/src/i18n/app-i18n.service.ts": "b426b60e535c869b71666eff37af313a9233c2e736ef3d5ec9c805d4fcc47329",
  "services/alerts/src/http-rpc-exception.filter.ts": "8b4885058801052af05ab0a3fdd8048b028036c1d7ea1274d25ef0b28e75d8b2",
  "services/alerts/src/models/alert-type.model.ts": "9ef56d378ec6664f5ad51f90098896de606c6f7f8678adb7b224c02a4627d0c6",
  "services/alerts/src/models/alerts-incident-journal.model.ts": "102691d9517e4b6912d602239e4ad91c33c88f8048289fb56f8cfb17e9a48bd6",
  "services/alerts/src/models/alerts-incident-change.model.ts": "6b86a5bf48f81fc42ac723f041acecf5774c2b87269b18f913bf1cf96652d541"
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
  ['analytics', 'domains/analytics/analytics.service'],
  ['api-gateway', 'common/problem.filter'],
  ['api-gateway', 'i18n/app-i18n.service'],
  ['alerts', 'http-rpc-exception.filter'],
  ['alerts', 'models/alert-type.model'],
  ['alerts', 'models/alerts-incident-journal.model'],
  ['alerts', 'models/alerts-incident-change.model'],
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
async function sequence(name) {
  const dbName = `workflow_two_rules_${randomUUID().replaceAll('-', '')}`, tenantId = `tenant-${randomUUID()}`;
  assert.ok(dbName.length <= 63);
  const registryId = `camera-${name}`, siteId = `site-${name}`, publisher = `fixture-client-${name}`;
  const result = { name, dbName, tenantId, comparison: 'gte', queueThreshold: 10, crowdThreshold: 15, frames: [], checks: [], completed: false };
  const clock = Date.parse('2026-10-05T04:29:59.000Z');
  assert.equal(new RealDate(clock).getUTCDay(), 1);
  result.eventClock = new RealDate(clock).toISOString();
  const vectors = name === 'schedule'
    ? [{offset:0,queue:12,queueDetections:0,crowdDetections:1,queueIncidents:0}, {offset:1,queue:12,queueDetections:1,crowdDetections:2,queueIncidents:1},
       {offset:60,queue:12,queueDetections:2,crowdDetections:3,queueIncidents:1}, {offset:61,queue:12,queueDetections:2,crowdDetections:4,queueIncidents:1}]
    : [{offset:0,queue:12,queueDetections:1,crowdDetections:1,queueIncidents:1}, {offset:1,queue:0,queueDetections:1,crowdDetections:2,queueIncidents:1},
       {offset:5,queue:12,queueDetections:2,crowdDetections:3,queueIncidents:1}, {offset:6,queue:0,queueDetections:2,crowdDetections:4,queueIncidents:1},
       {offset:15,queue:0,queueDetections:2,crowdDetections:5,queueIncidents:1}, {offset:16,queue:0,queueDetections:2,crowdDetections:6,queueIncidents:1},
       {offset:35,queue:12,queueDetections:2,crowdDetections:7,queueIncidents:1}, {offset:36,queue:12,queueDetections:3,crowdDetections:8,queueIncidents:2}];
  result.expected = vectors;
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
      { notify: async event => { assert.ok(notifications.length<3,'Local notification leaf cap exceeded'); notifications.push(event.id); } }, {},
      { ensureEnqueued: async event => { assert.ok(workflows.length<(name==='schedule'?6:11),'Local workflow leaf cap exceeded'); workflows.push(event.aggregateId); } }, incidents,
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
    const queueRule = input.rules.find(row => row.ruleId === 'queue-rule');
    if (name === 'schedule') queueRule.schedule = { mode: 'windows', timezone: 'Asia/Kolkata', windows: [{days:['mon'],startMinuteOfDay:600,endMinuteOfDay:601}] };
    else queueRule.episodePolicy = {clearDurationSeconds:10,cooldownSeconds:20,evidenceLossGraceSeconds:0};
    // Crowd remains independently always active; both rule targets are sent on every frame.
    assert.equal((await projector.project(tenantId, input)).data.status, 'accepted');
    const config = await projector.read(tenantId, registryId); assert.ok(config);
    assert.equal(config.rules.length, 2); assert.equal(new Set(config.rules.map(row => row.geometryId)).size, 1);
    assert.equal(new Set(config.rules.map(row => row.alertTypeKey)).size, 1);
    assert.ok(config.rules.every(row => row.condition.predicates.every(predicate => predicate.comparison === 'gte')));
    result.ownerRules = config.rules.map(row => ({ ruleId: row.ruleId, ruleRevisionId:row.ruleRevisionId,ruleHash:row.ruleHash,condition: row.condition,schedule:row.schedule,episodePolicy:row.episodePolicy }));
    result.ownerProjection = {registryId:config.registryId,calibrationVersion:config.calibrationVersion,projectionSeq:config.projectionSeq,
      bindings:config.bindings.map(row=>({measurementBindingId:row.measurementBindingId,bindingRevisionId:row.bindingRevisionId,bindingHash:row.bindingHash,measurementKind:row.measurementKind,freshnessThresholdSeconds:row.freshnessThresholdSeconds})),
      geometries:config.geometries.map(row=>({geometryId:row.geometryId,geometryRevisionId:row.geometryRevisionId,geometryHash:row.geometryHash}))};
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
    const frame = (eventId, sequence, offset, queue, crowd) => ({
      schemaVersion: 2, eventId, sourceInstanceId: `source-${name}`, sequence, occurredAt: new Date(clock + offset * 1000).toISOString(),
      emittedAt: new Date(clock + offset * 1000).toISOString(), registryId, calibrationVersion: config.calibrationVersion, projectionSeq: config.projectionSeq, deliveryMode: 'live',
      ruleTargets: config.rules.map(row => ({ ruleId: row.ruleId, ruleRevisionId: row.ruleRevisionId, ruleHash: row.ruleHash })),
      observations: config.bindings.map(row => ({ geometryId: row.geometryId, measurementBindingId: row.measurementBindingId, bindingRevisionId: row.bindingRevisionId,
        bindingHash: row.bindingHash, objectClass: row.objectClass, measurementKind: row.measurementKind, ...(row.measurementKind === 'queue_depth' ? { queueDepth: queue } : { occupancy: crowd }) })) });
    const post = async (body, expectedStatus = 201) => {
      const response = await fetch(`${base}/api/topology/measurement-frames/v2`, { method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'content-type': 'application/json', 'x-qa-fixture': runId }, body: JSON.stringify(body) });
      const json = await response.json(); assert.equal(response.status, expectedStatus, `HTTP admission: ${JSON.stringify(json)}`); return json;
    };
    const snapshot = async () => {
      const counts = {}; for (const collection of ['measurement_inbox', 'measurement_current_state', 'measurement_history', 'rule_episodes', 'analytics_business_outbox', 'alerts', 'alerts_incident_journal', 'alerts_incident_changes']) counts[collection] = await cold.collection(collection).countDocuments({ tenantId });
      const episodeRows = await cold.collection('rule_episodes').find({ tenantId }).sort({ ruleId: 1, openedAt: 1 }).toArray();
      const incidentRows = await cold.collection('alert_incidents').find({ tenantId }).sort({ ruleId: 1, firstSeenAt: 1 }).toArray();
      const outboxRows = await cold.collection('analytics_business_outbox').find({ tenantId }).sort({ ruleId: 1, operationSequence: 1 }).toArray();
      const sourceRows = await cold.collection('alerts').find({ tenantId }).toArray();
      const dailyRows = await cold.collection('alerts_daily').find({ tenantId }).toArray();
      return { counts, episodes: episodeRows.map(row => ({ ruleId: row.ruleId, episodeId: row.episodeId, active: row.active, phase: row.phase, openedAt:row.openedAt,closedAt:row.closedAt,closeReason: row.closeReason,clearSince:row.clearSince,cooldownUntil:row.cooldownUntil,lastEvidenceAt:row.lastEvidenceAt,predecessorEpisodeId:row.predecessorEpisodeId })),
        incidents: incidentRows.map(row => ({ id: row.id, ruleId: row.ruleId, episodeId: row.episodeId, lifecycle: row.lifecycle, status: row.status, detectionCount: row.detectionCount, cameraId: row.cameraId, siteId: row.siteId, type: row.type, severity: row.severity, closedAt:row.closedAt,closeReason: row.closeReason })),
        outbox: outboxRows.map(row => ({ command: row.command, ruleId: row.ruleId, episodeId: row.episodeId, status: row.status, operationSequence: row.operationSequence, ownerReceipt: row.ownerReceipt,
          sourceEventId: row.payload.sourceEventId, geometryId: row.payload.geometryId, alertTypeKey: row.payload.alertTypeKey, openedAt: row.payload.openedAt,occurredAt:row.payload.occurredAt,closedAt:row.payload.closedAt,reason:row.payload.reason })),
        sources: sourceRows.map(row => ({ id: row.id, ts: row.ts, type: row.type, ruleId: row.payload?.aiRule?.ruleId, geometryId: row.payload?.aiRule?.geometryId, sourceEventId: row.payload?.aiRule?.sourceEventId })).sort((a, b) => a.id.localeCompare(b.id)),
        dailyTotal: dailyRows.reduce((total, row) => total + row.total, 0) };
    };
    const withClock = async (at, action) => {
      const originalNow = Date.now; Date.now = () => at + 1000;
      try { return await action(); } finally { Date.now = originalNow; }
    };
    for (const [index, vector] of vectors.entries()) {
      const at = clock + vector.offset * 1000;
      const body = frame(`frame-${name}-${index}-${runId}`, index+1, vector.offset, vector.queue, 20);
      const record = {offsetSeconds:vector.offset,eventId:body.eventId,sequence:body.sequence,occurredAt:body.occurredAt,queueDepth:vector.queue,occupancy:20};
      result.frames.push(record);
      await withClock(at, async () => {
        if(index===0) {
          await post({...body,publisherId:'caller-override'},400);
          assert.equal(await cold.collection('measurement_inbox').countDocuments({tenantId}),0);
        }
        assert.deepEqual(await post(body), {data:{eventId:body.eventId,result:'accepted'}});
        record.beforeDelivery = await snapshot();
        let drains=0;
        while(await bounded(`${name}:frame-${index}-delivery-${drains}`,()=>sender.drainOnce())) {
          assert.ok(++drains<=3,'unexpected native fan-out beyond two observations and one closure');
        }
        const state = await snapshot(); record.cold = state;
        record.leaves = {notificationIds:[...notifications],workflowAggregateIds:[...workflows]};
        const queueIncidents=state.incidents.filter(row=>row.ruleId==='queue-rule');
        const crowdIncidents=state.incidents.filter(row=>row.ruleId==='crowd-rule');
        assert.equal(state.counts.measurement_inbox,index+1); assert.equal(state.counts.measurement_current_state,2);
        assert.equal(queueIncidents.length,vector.queueIncidents); assert.equal(crowdIncidents.length,1);
        assert.equal(queueIncidents.reduce((n,row)=>n+row.detectionCount,0),vector.queueDetections);
        assert.equal(crowdIncidents[0].detectionCount,vector.crowdDetections); assert.equal(crowdIncidents[0].status,'active');
        const total=vector.queueDetections+vector.crowdDetections;
        assert.equal(state.sources.length,total); assert.equal(state.dailyTotal,total);
        assert.equal(state.counts.alerts_incident_journal,total); assert.equal(state.counts.alerts_incident_changes,total);
        assert.equal(notifications.length,vector.queueIncidents+1); assert.equal(workflows.length,total);
        assert.equal(new Set(workflows).size,total);
        assert.deepEqual([...workflows].sort(),state.sources.map(row=>row.id).sort());
        const openingEvents=state.outbox.filter(row=>row.command==='alerts.rule-episode.open').map(row=>({ruleId:row.ruleId,eventId:row.sourceEventId}));
        const openingIds=state.sources.filter(row=>openingEvents.some(event=>event.ruleId===row.ruleId&&event.eventId===row.sourceEventId)).map(row=>row.id);
        assert.deepEqual([...notifications].sort(),openingIds.sort());
        assert.ok(state.outbox.every(row=>row.status==='delivered'));
        for(const row of state.outbox) {
          const operation=row.command.split('.').at(-1), ack=row.ownerReceipt;
          assert.equal(ack.status,'accepted'); assert.equal(ack.operation,operation); assert.equal(ack.tenantId,tenantId);
          assert.equal(ack.ruleId,row.ruleId); assert.equal(ack.episodeId,row.episodeId);
          if(row.sourceEventId!==undefined) assert.equal(ack.sourceEventId,row.sourceEventId);
          const incident=state.incidents.find(item=>item.id===ack.incidentId); assert.ok(incident);
          assert.equal(incident.ruleId,row.ruleId); assert.equal(incident.episodeId,row.episodeId);
          assert.equal(incident.lifecycle,'rule_episode'); assert.equal(incident.cameraId,registryId); assert.equal(incident.siteId,siteId); assert.equal(incident.type,alertTypeKey);
        }
        const queueEpisodes=state.episodes.filter(row=>row.ruleId==='queue-rule');
        const active=queueEpisodes.find(row=>row.active);
        if(name==='schedule') {
          if(vector.offset===0) assert.equal(queueEpisodes.length,0);
          else if(vector.offset<61) { assert.equal(active.phase,'open'); assert.equal(queueIncidents[0].status,'active'); }
          else { assert.equal(queueEpisodes.length,1); assert.equal(active,undefined); assert.equal(queueEpisodes[0].closeReason,'schedule_ended');
            assert.equal(queueEpisodes[0].closedAt,clock+61000); assert.equal(queueIncidents[0].status,'closed');
            assert.equal(queueIncidents[0].closedAt,clock+61000); assert.equal(queueIncidents[0].closeReason,'schedule_ended'); }
        } else {
          if([0,5,36].includes(vector.offset)) { assert.equal(active.phase,'open'); assert.equal(active.clearSince,undefined); }
          if([1,6,15].includes(vector.offset)) { assert.equal(active.phase,'clearing'); assert.equal(active.clearSince,clock+(vector.offset===1?1:6)*1000); assert.equal(queueIncidents[0].status,'active'); }
          if(vector.offset>=16) {
            const closed=queueEpisodes.find(row=>!row.active); assert.ok(closed); assert.equal(closed.closeReason,'condition_cleared');
            assert.equal(closed.closedAt,clock+16000); assert.equal(closed.cooldownUntil,clock+36000); assert.equal(closed.clearSince,undefined);
            const incident=queueIncidents.find(row=>row.episodeId===closed.episodeId); assert.equal(incident.status,'closed'); assert.equal(incident.closeReason,'condition_cleared');
            if(vector.offset===35) assert.equal(active,undefined);
            if(vector.offset===36) { assert.equal(active.openedAt,clock+36000); assert.equal(active.predecessorEpisodeId,closed.episodeId); }
          }
        }
        assert.deepEqual(await post(body),{data:{eventId:body.eventId,result:'duplicate'}});
        assert.equal(await sender.drainOnce(),false); assert.deepEqual(await snapshot(),state);
        assert.deepEqual({notificationIds:[...notifications],workflowAggregateIds:[...workflows]},record.leaves);
        result.checks.push(`t+${vector.offset}s: queue detections${vector.queueDetections}/incidents${vector.queueIncidents}, crowd detections${vector.crowdDetections}/active incident1; exact frame replay unchanged`);
      });
    }
    const final=await snapshot(); result.final=final;
    assert.equal(new Set(final.incidents.map(row=>row.id)).size,final.incidents.length);
    assert.equal(new Set(final.incidents.map(row=>row.episodeId)).size,final.incidents.length);
    assert.ok(final.sources.every(row=>row.geometryId===config.geometries[0].geometryId&&row.type===alertTypeKey));
    const closes=final.outbox.filter(row=>row.command==='alerts.rule-episode.close');
    assert.equal(closes.length,1); assert.equal(closes[0].ruleId,'queue-rule');
    assert.equal(final.outbox.length,final.sources.length+1);
    for(const ruleId of ['queue-rule','crowd-rule']) {
      const expectedFrames=result.frames.filter((row,index)=>ruleId==='crowd-rule'||vectors[index].queueDetections>(index?vectors[index-1].queueDetections:0));
      const sources=final.sources.filter(row=>row.ruleId===ruleId);
      assert.deepEqual(sources.map(row=>row.sourceEventId).sort(),expectedFrames.map(row=>row.eventId).sort());
      for(const source of sources) assert.equal(source.ts,Date.parse(expectedFrames.find(row=>row.eventId===source.sourceEventId).occurredAt));
    }
    assert.equal(closes[0].sourceEventId,result.frames[name==='schedule'?3:5].eventId);
    assert.ok(!final.sources.some(row=>row.ruleId==='queue-rule'&&row.sourceEventId===closes[0].sourceEventId),'closure must not fabricate a detection');
    result.checks.push('Exact delivered native ACKs and cold identities; queue-only closure creates no detection/notification and preserves active crowd');
    result.completed = true;
  } catch(error) {
    proof.failure = {stage:proof.stage,name:error.name,message:error.message,stack:String(error.stack??'').split('\n').slice(0,6).join('\n')};
    throw error;
  } finally {
    stage(`${name}:cleanup`); runtime?.onModuleDestroy(); sender?.onModuleDestroy(); gateway?.analyticsClient?.close(); gateway?.topologyClient?.close(); alertOwner?.topologyClient?.close();
    for (const app of apps.reverse()) await bounded(`${name}:close-app`, () => app.close(), 10000);
    if (cold) await cold.close(); if (connection) await connection.close();
  }
}
async function main() {
  const watchdog = setTimeout(() => { proof.status = 'deadline_failed'; fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n'); process.exit(1); }, 210000);
  watchdog.unref();
  try {
    stage('preflight'); preflight(); process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    for (const key of ['REDIS_URL', 'REDIS_URL_FILE', 'WATCHLIST_REDIS_URL', 'WATCHLIST_REDIS_URL_FILE']) delete process.env[key];
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true'; process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    for(const name of ['schedule','reset-cooldown']) await bounded(`sequence:${name}`,()=>sequence(name),90000);
    unchanged(); proof.status = 'passed';
  } catch (error) { proof.status = 'failed'; proof.failure ??= { stage: proof.stage, name: error.name, message: error.message,stack:String(error.stack??'').split('\n').slice(0,6).join('\n') }; process.exitCode = 1; }
  finally { clearTimeout(watchdog); proof.capturedAt = new Date().toISOString(); fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n'); console.log(JSON.stringify({ status: proof.status, receipt: path.relative(root, receiptPath), completedCases: proof.cases.filter(row => row.completed).length, failure: proof.failure })); }
}
main();
