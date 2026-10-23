'use strict';
// A07 direct-area fact reconnect: actual Topology TCP + Analytics TCP/native Mongo.
// This is a bounded local owner-path harness, not a Reports, Alerts, V2, or device proof.
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const { Transport, ClientProxyFactory } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');

const root = path.resolve(__dirname, '../../../..');
const fixturePath = path.join(__dirname, '..', 'reports', 'r3-r4-real-owner.json');
const sourcePins = [
  ['topology', 'models/site.model'], ['topology', 'models/camera.model'],
  ['topology', 'models/agent.model'], ['topology', 'models/zone.model'],
  ['topology', 'models/camera-calibration.model'], ['topology', 'models/camera-calibration-frame.model'],
  ['topology', 'models/ai-rule-criteria.model'], ['topology', 'models/topology-sync-event.model'],
  ['topology', 'models/sync-counter.model'], ['topology', 'models/camera-calibration-readiness.model'],
  ['topology', 'models/site-operator-fact-configuration.model'],
  ['topology', 'services/topology-sync-outbox.service'], ['topology', 'services/sites.service'],
  ['topology', 'services/cameras.service'], ['topology', 'services/camera-calibration-frames.service'],
  ['topology', 'services/ai-rule-criteria.service'], ['topology', 'services/camera-calibrations.service'],
  ['topology', 'services/camera-calibration-readiness.service'],
  ['topology', 'services/derived-measurement-configuration.service'],
  ['topology', 'services/site-operator-fact-configuration.service'],
  ['topology', 'domains/topology/topology.service'], ['topology', 'domains/topology/topology.controller'],
  ['topology', 'domains/topology/site-operator-fact-configuration.controller'],
  ['analytics', 'config/analytics-database'], ['analytics', 'models/perimeter.model'],
  ['analytics', 'models/perimeter-event.model'], ['analytics', 'services/analytics.service'],
  ['analytics', 'domains/analytics/analytics.service'],
  ['analytics', 'domains/analytics-core/analytics-core.controller'],
  ['analytics', 'operator-facts/operator-fact.controller'],
  ['analytics', 'operator-facts/topology-operator-fact-runtime'],
  ['analytics', 'operator-facts/topology-operator-fact-configuration.owner'],
  ['analytics', 'operator-facts/operator-fact-site-reader'],
  ['analytics', 'operator-facts/operator-fact-mongo-owner'],
  ['analytics', 'operator-facts/fact-query-core'],
  ['analytics', 'operator-facts/occupancy-correction.store'],
  ['analytics', 'operator-facts/crossing-progress.store'],
  ['analytics', 'operator-facts/crossing-coverage.owner'],
  ['analytics', 'operator-facts/site-estimate-history-reader'],
  ['analytics', 'operator-first/exact-crossing-bridge-adapter'],
  ['analytics', 'operator-first/exact-crossing-ledger'],
];
const sourcePath = (owner, module) => path.join(root, 'services', owner, 'src', `${module}.ts`);
const distPath = (owner, module) => path.join(root, 'services', owner, 'dist', `${module}.js`);
const hashFile = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const safeError = error => ({
  name: error?.name ?? 'Error',
  message: String(error?.message ?? error)
    .replace(/mongodb:\/\/\S+/g, '[local-mongo]')
    .replace(/https?:\/\/\S+/g, '[url]')
    .slice(0, 240),
});
const bounded = async (work, label, ms = 15_000) => {
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline:${label}`)), ms); }),
    ]);
  } finally { clearTimeout(timer); }
};
const freePort = async () => {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
};
const load = (owner, module) => require(distPath(owner, module));

async function main() {
  const runId = randomUUID();
  const tenantId = `workflow-direct-fact-${runId}`;
  const checks = [], operations = [];
  const mongoUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
  const clock = Date;
  const t0 = Math.floor(Date.now() / 60_000) * 60_000 + 30_000;
  const t1 = t0 + 300_002;
  const t2 = t1 + 1_000;
  let stage = 'preflight', failure, fixture, dbName;
  let topologyConnection, analyticsConnection, coldConnection, prerequisiteConnection;
  let topologyApp, topologyRpc, topologyClient, topologyModels = {}, analyticsOwner;
  let watchdog;

  const withClock = async (at, work) => {
    global.Date = class extends clock {
      constructor(...args) { super(...(args.length ? args : [at])); }
      static now() { return at; }
    };
    try { return await work(); } finally { global.Date = clock; }
  };
  const connect = name => bounded(
    mongoose.createConnection(mongoUri, {
      dbName: name, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000,
    }).asPromise(),
    'mongo_connect',
  );
  const ownerModel = (owner, module, entity, connection, schemaName = entity.replace(/Entity$/, 'Schema')) => {
    const exports = load(owner, module);
    return connection.model(`${owner}_${entity}`, exports[schemaName]);
  };
  const generic = (connection, name) => connection.models[name] ?? connection.model(
    name, new mongoose.Schema({}, { strict: false, id: false, versionKey: false }), name,
  );
  const capturePins = () => {
    const hashes = { harness: hashFile(__filename), retainedPrerequisite: hashFile(fixturePath) };
    for (const [owner, module] of sourcePins) {
      const source = sourcePath(owner, module), dist = distPath(owner, module);
      const sourceStat = fs.statSync(source), distStat = fs.statSync(dist);
      if (distStat.mtimeMs < sourceStat.mtimeMs)
        throw new Error(`compiled output is older than source:${owner}/${module}`);
      hashes[`source:${owner}/${module}`] = hashFile(source);
      hashes[`dist:${owner}/${module}`] = hashFile(dist);
    }
    return hashes;
  };
  const writeReceipt = extra => {
    let hashes;
    try { hashes = capturePins(); } catch (error) { hashes = { error: safeError(error) }; }
    const receipt = {
      schemaVersion: 'veyviz.analytics.directFactReconnect.v1',
      capturedAt: new clock().toISOString(), runId, tenantId, stage,
      fixedInstants: { t0: new clock(t0).toISOString(), exactFreshness: new clock(t0 + 300_000).toISOString(), staleByOneMs: new clock(t0 + 300_001).toISOString(), t1: new clock(t1).toISOString(), t2: new clock(t2).toISOString() },
      defaultAnalyticsDatabaseUsed: true,
      topologyTenantScope: tenantId,
      hashes, checks, operations, fixturesRetained: true,
      limitations: [
        'Local replica-set Mongo and loopback TCP only; one unique UUID tenant is used in the existing Analytics default database. No cleanup or other-tenant mutation.',
        'Initial camera and worker-ready acknowledgement are declared synthetic inputs. Topology publication/readiness/configuration owner methods and Analytics ingest/read methods are real.',
        'A count_zone direct area observation is not complete site occupancy, exact crossing history, device inference, media processing, Gateway/IAM, Reports, Alerts, V2, browser, or full A07 acceptance.',
      ],
      ...extra,
    };
    const file = `direct-fact-reconnect-real-owner-${new clock().toISOString().replaceAll(':', '-')}-${runId}.json`;
    fs.writeFileSync(path.join(__dirname, file), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ artifact: file, completed: receipt.completed, stage, checks, error: receipt.error }, null, 2));
  };
  const rpcAt = port => {
    const client = ClientProxyFactory.create({
      transport: Transport.TCP, options: { host: '127.0.0.1', port },
    });
    const send = (cmd, input) => firstValueFrom(client.send(
      { cmd }, { ...input, internalToken: process.env.INTERNAL_SERVICE_TOKEN },
    ).pipe(timeout(5000)));
    return { client, send };
  };
  const serve = async (controllers, providers, label) => {
    const port = await freePort();
    class OwnerModule {}
    Module({ controllers, providers })(OwnerModule);
    const app = await NestFactory.createMicroservice(OwnerModule, {
      transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false,
    });
    await bounded(app.listen(), `${label}_listen`);
    return { app, port };
  };

  const startAnalytics = async connection => {
    const perimeters = ownerModel('analytics', 'models/perimeter.model', 'PerimeterEntity', connection);
    const events = ownerModel('analytics', 'models/perimeter-event.model', 'PerimeterEventEntity', connection);
    await Promise.all([perimeters.init(), events.init()]);
    const { AnalyticsService } = load('analytics', 'services/analytics.service');
    const { AnalyticsDomainService } = load('analytics', 'domains/analytics/analytics.service');
    const { AnalyticsCoreController } = load('analytics', 'domains/analytics-core/analytics-core.controller');
    const { OperatorFactController, OPERATOR_FACT_SITE_READER } = load('analytics', 'operator-facts/operator-fact.controller');
    const { TopologyOperatorFactConfigurationOwner } = load('analytics', 'operator-facts/topology-operator-fact-configuration.owner');
    const { buildTopologyBackedOperatorFactReader } = load('analytics', 'operator-facts/topology-operator-fact-runtime');
    const { ANALYTICS_DEFAULT_DATABASE } = load('analytics', 'config/analytics-database');
    assert.equal(connection.db.databaseName, ANALYTICS_DEFAULT_DATABASE);
    const service = new AnalyticsService(
      perimeters, events, topologyModels.cameras, topologyModels.agents, topologyModels.zones,
      generic(connection, 'lnpr_events'), generic(connection, 'lpr_visit_sessions'),
      generic(connection, 'lpr_vehicle_policies'), { broadcast: () => {} }, undefined,
      generic(connection, 'alerts'), connection,
    );
    const configOwner = new TopologyOperatorFactConfigurationOwner();
    const reader = buildTopologyBackedOperatorFactReader(configOwner, connection);
    const served = await serve(
      [AnalyticsCoreController, OperatorFactController],
      [{ provide: AnalyticsDomainService, useValue: new AnalyticsDomainService(undefined, service) },
       { provide: OPERATOR_FACT_SITE_READER, useValue: reader }],
      'analytics',
    );
    const rpc = rpcAt(served.port);
    return {
      connection, events, perimeters, service, configOwner, reader,
      app: served.app, port: served.port, client: rpc.client, send: rpc.send,
    };
  };
  const stopAnalytics = async owner => {
    if (!owner) return;
    try { owner.client?.close(); } catch {}
    await owner.app?.close().catch(() => {});
    await owner.service?.onModuleDestroy().catch(() => {});
    await owner.configOwner?.onModuleDestroy().catch(() => {});
    await owner.connection?.close().catch(() => {});
  };
  const readFact = async (owner, at, siteId) => withClock(at, () => owner.send(
    'analytics.operator_facts.current', { tenantId, siteId },
  ));
  const areaFact = fact => {
    assert.equal(fact.areas?.length, 1, 'Topology must return exactly one configured area');
    return fact.areas[0];
  };
  const ingest = (owner, value, at, label) => owner.send(
    'analytics.ai_rule_measurements.ingest',
    {
      tenantId,
      body: {
        tenantId, siteId: fixture.siteId, agentId: fixture.agentId,
        registryId: fixture.id, cameraId: fixture.cameraId,
        calibrationVersion: fixture.calibrationVersion, topologyCursor: fixture.topologyCursor,
        geometryId: fixture.geometryId, ruleId: fixture.ruleId,
        criteriaRevisionId: `direct-criteria-${runId}`, criteriaHash: `sha256:${'a'.repeat(64)}`,
        eventId: `direct-count-${runId}-${label}`, occurredAt: new clock(at).toISOString(),
        sourceStreamName: 'synthetic:direct-fact', sourceMessageId: `direct-message-${runId}-${label}`,
        kind: 'count_data', intent: 'count_zone', objectClass: 'person',
        occupancy: value, subjectCount: value,
      },
      criteria: { intent: 'count_zone', severity: 'low', contributesToAnalytics: true },
    },
  );

  const overall = setTimeout(() => {
    stage = 'watchdog';
    try { writeReceipt({ completed: false, error: { name: 'Error', message: '180-second watchdog expired' } }); } finally { process.exit(1); }
  }, 180_000);
  overall.unref();
  try {
    process.env.NODE_ENV = 'test';
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    process.env.INTERNAL_SERVICE_TOKEN = `synthetic-direct-fact-token-${runId}`;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'false';
    process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'false';
    process.env.ANALYTICS_EXACT_CROSSING_ENABLED = 'false';
    for (const owner of ['TOPOLOGY', 'ANALYTICS', 'ALERTS', 'LPR', 'WATCHLIST', 'RECORDINGS']) {
      process.env[`${owner}_SERVICE_HOST`] = '127.0.0.1';
      process.env[`${owner}_SERVICE_TLS_ENABLED`] = 'false';
    }
    const initialHashes = capturePins();
    const sourceFile = path.join(__dirname, 'direct-fact-reconnect-real-owner.cjs');
    const notesFile = path.join(__dirname, 'DIRECT-FACT-RECONNECT-PREPARED.md');
    assert.ok(fs.existsSync(sourceFile) && fs.existsSync(notesFile), 'prepared harness/notes missing');
    const initialHarnessHash = hashFile(sourceFile), initialNotesHash = hashFile(notesFile);
    const prior = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
    assert.match(prior.dbName, /^workflow_reports_forecast_[a-f0-9]{32}$/);
    const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
    const connectOwner = name => bounded(mongoose.createConnection(uri, {
      dbName: name, serverSelectionTimeoutMS: 3000, socketTimeoutMS: 15000,
    }).asPromise(), 'mongo_connect');
    dbName = load('analytics', 'config/analytics-database').ANALYTICS_DEFAULT_DATABASE;
    topologyConnection = await connectOwner(dbName);
    prerequisiteConnection = await connectOwner(prior.dbName);
    const retained = await prerequisiteConnection.collection('cameras').findOne({ tenantId: 'tenant-a', id: 'resource-a', siteId: 'site-a' });
    assert.ok(retained, 'retained native owner camera prerequisite is missing');
    await prerequisiteConnection.close(); prerequisiteConnection = null;

    const schemaRows = [
      ['sites', 'site.model', 'SiteEntity'], ['cameras', 'camera.model', 'CameraEntity'],
      ['agents', 'agent.model', 'AgentEntity'], ['zones', 'zone.model', 'ZoneEntity'],
      ['calibrations', 'camera-calibration.model', 'CameraCalibrationEntity'],
      ['frames', 'camera-calibration-frame.model', 'CameraCalibrationFrameEntity'],
      ['criteria', 'ai-rule-criteria.model', 'AiRuleCriteriaEntity'],
      ['events', 'topology-sync-event.model', 'TopologySyncEventEntity'],
      ['counters', 'sync-counter.model', 'SyncCounterEntity'],
      ['readiness', 'camera-calibration-readiness.model', 'CameraCalibrationReadinessEntity'],
      ['configuration', 'site-operator-fact-configuration.model', 'SiteOperatorFactConfigurationEntity'],
    ];
    for (const [key, module, entity] of schemaRows)
      topologyModels[key] = ownerModel('topology', `models/${module}`, entity, topologyConnection);
    await Promise.all(Object.values(topologyModels).map(model => model.init()));
    const { _id, ...cameraFixture } = retained;
    await topologyModels.cameras.create({
      ...cameraFixture, tenantId,
      rtspUrl: 'rtsp://example.invalid/direct-fact-fixture',
      enabledAiRuleIntents: ['count_zone'],
    });
    const { TopologySyncOutboxService } = load('topology', 'services/topology-sync-outbox.service');
    const { SitesService } = load('topology', 'services/sites.service');
    const { CamerasService } = load('topology', 'services/cameras.service');
    const { CameraCalibrationFramesService } = load('topology', 'services/camera-calibration-frames.service');
    const { AiRuleCriteriaService } = load('topology', 'services/ai-rule-criteria.service');
    const { CameraCalibrationsService } = load('topology', 'services/camera-calibrations.service');
    const { CameraCalibrationReadinessService } = load('topology', 'services/camera-calibration-readiness.service');
    const { DerivedMeasurementConfigurationService } = load('topology', 'services/derived-measurement-configuration.service');
    const { SiteOperatorFactConfigurationService } = load('topology', 'services/site-operator-fact-configuration.service');
    const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
    const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
    const { SiteOperatorFactConfigurationController } = load('topology', 'domains/topology/site-operator-fact-configuration.controller');
    const outbox = new TopologySyncOutboxService(topologyModels.events, topologyModels.counters, topologyModels.agents);
    const sites = new SitesService(topologyModels.sites, topologyModels.agents, topologyModels.cameras, topologyModels.zones, outbox);
    const frames = new CameraCalibrationFramesService(topologyModels.frames, topologyModels.cameras);
    const criteria = new AiRuleCriteriaService(topologyModels.criteria, topologyModels.cameras, topologyModels.calibrations, outbox);
    const publication = new CameraCalibrationsService(topologyModels.calibrations, topologyModels.cameras, frames, outbox, criteria, topologyModels.agents, topologyModels.zones);
    stage = 'native_topology_configuration';
    await withClock(t0 - 86_400_000, () => sites.upsert({
      id: cameraFixture.siteId, name: 'Owned direct-fact test site',
      reportingTime: { ianaTimezone: 'UTC', businessDayStartsAt: '00:00', boundaryDisambiguation: 'earlier', expectedPolicyVersion: 0 },
    }, tenantId, { id: `synthetic-owner-${runId}`, tenantId, principalType: 'user' }));
    const captured = await withClock(t0 - 50_000, () => frames.create(tenantId, cameraFixture.id, {
      streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false,
      capturedAt: new clock(t0 - 50_000).toISOString(), mimeType: 'image/png',
      imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64'),
    }));
    fixture = { ...cameraFixture, geometryId: 'direct-count-area', ruleId: 'direct-count-rule', calibrationVersion: undefined, topologyCursor: undefined };
    const draft = await withClock(t0 - 40_000, () => publication.saveDraft(tenantId, cameraFixture.id, {
      expectedDraftUpdatedAt: null,
      frame: { sourceFrameId: captured.data.frameId, frameHash: captured.data.frameHash, streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false },
      entranceLines: [], ignoreRegions: [],
      perimeterPolygons: [{ id: fixture.geometryId, name: 'Owned direct count area', enabled: true, areaType: 'perimeter', points: [{ x: 0.1, y: 0.1 }, { x: 0.7, y: 0.1 }, { x: 0.7, y: 0.7 }], rule: { ruleId: fixture.ruleId, intent: 'count_zone', objectClass: 'person', countBehavior: 'count_latest' } }],
    }));
    const published = await withClock(t0 - 30_000, () => publication.publishDraft(tenantId, cameraFixture.id, {}, {}, {
      expectedDraftUpdatedAt: draft.data.audit.updatedAt, publishRequestId: `direct-publication-${runId}`,
    }));
    fixture.calibrationVersion = published.data.calibrationVersion;
    const lastEvent = await topologyModels.events.findOne({ tenantId }).sort({ seq: -1 }).lean();
    assert.ok(lastEvent);
    const readiness = new CameraCalibrationReadinessService(topologyModels.readiness, topologyModels.cameras, topologyModels.calibrations, topologyModels.events, topologyModels.criteria);
    const derived = new DerivedMeasurementConfigurationService(topologyModels.cameras, topologyModels.calibrations, topologyModels.readiness, topologyModels.agents, topologyModels.zones);
    const configuration = new SiteOperatorFactConfigurationService(topologyModels.configuration, topologyModels.sites, topologyModels.cameras, derived);
    const topologyArgs = Array(17).fill(undefined);
    topologyArgs[1] = new CamerasService(topologyModels.cameras);
    topologyArgs[2] = sites;
    topologyArgs[5] = publication;
    topologyArgs[11] = readiness;
    topologyArgs[16] = configuration;
    const { app, port } = await serve(
      [TopologyDomainController, SiteOperatorFactConfigurationController],
      [{ provide: TopologyDomainService, useValue: new TopologyDomainService(...topologyArgs) }],
      'topology',
    );
    topologyApp = app;
    process.env.TOPOLOGY_SERVICE_PORT = String(port);
    const topologyWire = rpcAt(port); topologyRpc = topologyWire.send; topologyClient = topologyWire.client;
    await withClock(t0 - 20_000, () => topologyRpc('camera-calibration-readiness.ingest', {
      tenantId,
      body: {
        tenantId, registryId: cameraFixture.id, cameraId: cameraFixture.cameraId,
        agentId: cameraFixture.agentId, siteId: cameraFixture.siteId, status: 'ready',
        calibrationVersion: fixture.calibrationVersion, topologyCursor: String(lastEvent.seq),
        streamVariant: 'hd_ai', checkedAt: new clock(t0 - 20_000).toISOString(),
        appliedAt: new clock(t0 - 25_000).toISOString(), processorGeneration: `synthetic-worker-${runId}`,
        ruleReadiness: [{ geometryId: fixture.geometryId, ruleId: fixture.ruleId, intent: 'count_zone', status: 'ready', supportedMetricKinds: ['count'] }],
      },
    }));
    const ownedConfiguration = await withClock(t0, () => topologyRpc(
      'topology.operator_facts.configuration', { tenantId, siteId: fixture.siteId },
    ));
    assert.equal(ownedConfiguration.authority.areas.length, 1);
    fixture.topologyCursor = String(lastEvent.seq);
    checks.push({ name: 'actual Topology policy/publication/readiness/configuration creates one area', passed: true, calibrationVersion: fixture.calibrationVersion, areaId: ownedConfiguration.authority.areas[0].areaId });

    stage = 'analytics_initial_owner';
    analyticsConnection = await connectOwner(dbName);
    analyticsOwner = await startAnalytics(analyticsConnection);
    process.env.ANALYTICS_SERVICE_PORT = String(analyticsOwner.port);

    stage = 'configured_no_observation';
    const missing = areaFact(await readFact(analyticsOwner, t0, fixture.siteId));
    assert.equal(missing.status, 'unavailable'); assert.equal(missing.reason, 'direct_reading_missing'); assert.equal(missing.value, null);
    checks.push({ name: 'configured area with no observation is unavailable, direct_reading_missing, null', passed: true, reason: missing.reason });

    stage = 'native_count7_and_freshness_boundary';
    const accepted7 = await withClock(t0, () => ingest(analyticsOwner, 7, t0, 'seven'));
    assert.equal(accepted7.data.persisted, true);
    const atT0 = areaFact(await readFact(analyticsOwner, t0, fixture.siteId));
    assert.equal(atT0.status, 'available'); assert.equal(atT0.value, 7);
    assert.equal(atT0.observedAt, new clock(t0).toISOString());
    assert.equal(atT0.source.exactness, 'direct_observation');
    const exact = areaFact(await readFact(analyticsOwner, t0 + 300_000, fixture.siteId));
    assert.equal(exact.status, 'available'); assert.equal(exact.value, 7);
    const stale = areaFact(await readFact(analyticsOwner, t0 + 300_001, fixture.siteId));
    assert.equal(stale.status, 'unavailable'); assert.equal(stale.value, null);
    assert.equal(stale.reason, 'direct_reading_stale'); assert.equal(stale.quality.state, 'stale');
    assert.equal(stale.observedAt, new clock(t0).toISOString());
    assert.equal(stale.source.exactness, 'direct_observation'); assert.ok(stale.source.methodVersion);
    checks.push({ name: 'native count7 remains fresh at exactly300000ms and is stale at300001ms with timestamp/lineage retained', passed: true, valueAtBoundary: exact.value, staleReason: stale.reason, observedAt: stale.observedAt, source: stale.source });
    operations.push({ name: 'ingest7', persisted: accepted7.data.persisted, eventId: accepted7.data.eventId ?? `direct-count-${runId}-seven`, observedAt: atT0.observedAt });

    stage = 'cold_mongo_retention';
    coldConnection = await connectOwner(dbName);
    const coldPerimeters = ownerModel('analytics', 'models/perimeter.model', 'PerimeterEntity', coldConnection);
    const coldEvents = ownerModel('analytics', 'models/perimeter-event.model', 'PerimeterEventEntity', coldConnection);
    await Promise.all([coldPerimeters.init(), coldEvents.init()]);
    const perimeterId = `ai:${encodeURIComponent(fixture.id)}:${encodeURIComponent(fixture.geometryId)}:${fixture.calibrationVersion}:person:count_zone`;
    const retainedProjection = await coldPerimeters.findOne({ tenantId, id: perimeterId }).lean();
    const retainedEventCount = await coldEvents.countDocuments({ tenantId, perimeterId });
    assert.equal(retainedProjection.latestCount, 7); assert.equal(retainedProjection.lastUpdated, t0);
    assert.equal(retainedEventCount, 1);
    checks.push({ name: 'independent cold Mongo read retains latest7/t0 and one accepted event', passed: true, latestCount: retainedProjection.latestCount, lastUpdated: retainedProjection.lastUpdated, eventCount: retainedEventCount });

    stage = 'analytics_reconnect_stale';
    await stopAnalytics(analyticsOwner); analyticsOwner = null; analyticsConnection = null;
    analyticsConnection = await connectOwner(dbName);
    analyticsOwner = await startAnalytics(analyticsConnection);
    const reconnectStale = areaFact(await readFact(analyticsOwner, t0 + 300_001, fixture.siteId));
    assert.equal(reconnectStale.status, 'unavailable'); assert.equal(reconnectStale.value, null);
    assert.equal(reconnectStale.reason, 'direct_reading_stale'); assert.equal(reconnectStale.quality.state, 'stale');
    assert.equal(reconnectStale.observedAt, new clock(t0).toISOString());
    assert.equal(reconnectStale.source.exactness, 'direct_observation');
    const afterReconnectEventCount = await coldEvents.countDocuments({ tenantId, perimeterId });
    assert.equal(afterReconnectEventCount, retainedEventCount);
    checks.push({ name: 'new Analytics connection/controller/reader independently returns same stale7 result; persisted event count unchanged', passed: true, reason: reconnectStale.reason, observedAt: reconnectStale.observedAt, eventCount: afterReconnectEventCount });

    stage = 'native_new_count27_and_explicit_zero';
    const accepted27 = await withClock(t1, () => ingest(analyticsOwner, 27, t1, 'twenty-seven'));
    assert.equal(accepted27.data.persisted, true);
    const fact27 = areaFact(await readFact(analyticsOwner, t1, fixture.siteId));
    assert.equal(fact27.status, 'available'); assert.equal(fact27.value, 27);
    const accepted0 = await withClock(t2, () => ingest(analyticsOwner, 0, t2, 'explicit-zero'));
    assert.equal(accepted0.data.persisted, true);
    const fact0 = areaFact(await readFact(analyticsOwner, t2, fixture.siteId));
    assert.equal(fact0.status, 'available'); assert.equal(fact0.value, 0);
    assert.equal(fact0.observedAt, new clock(t2).toISOString());
    assert.equal(await coldEvents.countDocuments({ tenantId, perimeterId }), 3);
    operations.push({ name: 'ingest27', persisted: accepted27.data.persisted, observedAt: fact27.observedAt });
    operations.push({ name: 'ingest-explicit-zero', persisted: accepted0.data.persisted, observedAt: fact0.observedAt });
    checks.push({ name: 'actual new count27 is available and distinct explicit zero is available0', passed: true, count27: fact27.value, explicitZero: fact0.value, finalEventCount: 3 });

    stage = 'postflight_hash_guard';
    const finalHashes = capturePins();
    assert.deepEqual(finalHashes, initialHashes, 'a pinned source or compiled owner changed during run');
    assert.equal(hashFile(sourceFile), initialHarnessHash, 'runner changed during run');
    assert.equal(hashFile(notesFile), initialNotesHash, 'prepared notes changed during run');
    stage = 'complete';
    writeReceipt({ completed: true, sourceHashesStable: true, nativeOwnerPath: ['Topology policy/publication/readiness/configuration TCP', 'Analytics count_zone intake TCP/Mongo', 'Analytics operator_facts.current TCP', 'cold native Mongo read'] });
  } catch (error) {
    failure = safeError(error);
    writeReceipt({ completed: false, error: failure });
    process.exitCode = 1;
  } finally {
    clearTimeout(overall);
    global.Date = clock;
    await stopAnalytics(analyticsOwner);
    if (topologyClient) topologyClient.close();
    if (topologyApp) await bounded(topologyApp.close(), 'topology_close', 5000).catch(() => {});
    if (!analyticsOwner && analyticsConnection)
      await bounded(analyticsConnection.close(), 'mongo_close', 5000).catch(() => {});
    for (const connection of [coldConnection, prerequisiteConnection, topologyConnection])
      if (connection) await bounded(connection.close(), 'mongo_close', 5000).catch(() => {});
  }
}

main().catch(error => {
  console.error(safeError(error));
  process.exitCode = 1;
});
