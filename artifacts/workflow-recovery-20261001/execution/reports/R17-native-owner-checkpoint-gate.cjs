'use strict';
// Finite actual Mongo/AppService gate. Full seasonal Reports/Web/PDF acceptance is separate.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto'), net = require('node:net');
const primary = 'E:/vw/veyviz-mobile-app-v2', sourceRoot = 'E:/vw/wf-r17';
async function main() {
  assert.equal(process.env.R17_NATIVE_GATE_ADMISSION, 'granted', 'root resource/effect admission required');
  const build = JSON.parse(fs.readFileSync(path.join(sourceRoot, '.r17-native-prep/canonical-build.json')));
  assert.equal(build.completed, true, 'successful canonical isolated build receipt required');
  assert.equal(build.sourceRoot, sourceRoot);
  require('reflect-metadata');
  const mongoose = require('mongoose'), { NestFactory } = require('@nestjs/core'), { Module } = require('@nestjs/common');
  const { Transport } = require('@nestjs/microservices');
  const RealDate = global.Date; let fixtureNow = RealDate.parse('2026-07-01T00:00:00.000Z');
  const FixtureDate = class Date extends RealDate { constructor(...args) { super(...(args.length ? args : [fixtureNow])); } static now() { return fixtureNow; } };
  const load = (service, file) => require(path.join(service === 'topology' ? primary : sourceRoot, 'services', service, 'dist', file));
  const compiledInputs = ['app.service', 'models/alerts-incident-change.model', 'services/alerts-incident-changes.service'];
  const compiledCustody = compiledInputs.map(file => {
    const src = path.join(sourceRoot, 'services/alerts/src', `${file}.ts`);
    const dist = path.join(sourceRoot, 'services/alerts/dist', `${file}.js`);
    assert(fs.statSync(dist).mtimeMs >= fs.statSync(src).mtimeMs, `canonical isolated Alerts build required: ${file}`);
    return { file, sourceSha256: createHash('sha256').update(fs.readFileSync(src)).digest('hex'),
      compiledSha256: createHash('sha256').update(fs.readFileSync(dist)).digest('hex') };
  });
  const { AppService } = load('alerts', 'app.service');
  const { AlertSchema } = load('alerts', 'models/alert.model'), { AlertIncidentSchema } = load('alerts', 'models/alert-incident.model');
  const { AlertTypeSchema } = load('alerts', 'models/alert-type.model'), { AlertTypesService } = load('alerts', 'services/alert-types.service');
  const { AlertsIncidentJournalSchema, AlertsIncidentJournalCursorSchema } = load('alerts', 'models/alerts-incident-journal.model');
  const { AlertsIncidentChangeSchema, AlertsIncidentChangeCursorSchema } = load('alerts', 'models/alerts-incident-change.model');
  const { AlertsIncidentJournalService } = load('alerts', 'services/alerts-incident-journal.service');
  const { AlertsIncidentChangesService } = load('alerts', 'services/alerts-incident-changes.service');
  const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
  const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
  const { CamerasService } = load('topology', 'services/cameras.service'), { SitesService } = load('topology', 'services/sites.service');
  const prior = JSON.parse(fs.readFileSync(path.join(__dirname, 'r3-r4-real-owner.json')));
  assert.equal(prior.status, 'passed');
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', {
    dbName: prior.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const tenantId = `r17-checkpoint-${randomUUID()}`, output = path.join(__dirname, `${tenantId}.json`);
  const proof = { at: new RealDate().toISOString(), completed: false, acceptedFamily: false, dbName: prior.dbName, tenantId,
    simulatedClock: 'Named BSON-compatible Date: owner epoch July1, then native July2 commit carrying July1 event time; no timestamp rewrite', compiledCustody, build,
    limitations: ['Local native business owner and actual Topology TCP; no human identity or staging claim',
      'Catalog documents are explicit scoped mock inputs copied from retained approved synthetic source',
      'Notification/workflow/storage effects captured by leaf seams; no external messages',
      'Correction is a controlled source transaction invoking actual append; public correction API not proved',
      'No seasonal forecast generation, Web, PDF or R17 family acceptance'], checks: [] };
  const generic = name => connection.model(name, new mongoose.Schema({}, { strict: false }), name);
  const alerts = connection.model('AlertsGate', AlertSchema, 'alerts'), incidents = connection.model('IncidentsGate', AlertIncidentSchema, 'alert_incidents');
  const types = connection.model('TypesGate', AlertTypeSchema, 'alert_types'), cameras = generic('cameras'), sites = generic('sites');
  const journalRows = connection.model('JournalGate', AlertsIncidentJournalSchema, 'alerts_incident_journal');
  const journalCursors = connection.model('JournalCursorGate', AlertsIncidentJournalCursorSchema, 'alerts_incident_journal_cursors');
  const changeRows = connection.model('ChangesGate', AlertsIncidentChangeSchema, 'alerts_incident_changes');
  const changeCursors = connection.model('ChangeCursorGate', AlertsIncidentChangeCursorSchema, 'alerts_incident_change_cursors');
  const changes = new AlertsIncidentChangesService(changeRows, changeCursors, alerts);
  let topology, owner;
  const scoped = { tenantId };
  const custody = async () => {
    const result = {};
    for (const name of ['alerts', 'alert_incidents', 'alerts_incident_changes', 'alerts_incident_change_cursors', 'alerts_incident_journal']) {
      const rows = await connection.db.collection(name).find(scoped).sort({ _id: 1 }).toArray();
      result[name] = { count: rows.length, sha256: createHash('sha256').update(mongoose.mongo.BSON.EJSON.stringify(rows, { relaxed: false })).digest('hex') };
    }
    return result;
  };
  try {
    assert.equal(await alerts.countDocuments(scoped), 0);
    for (const [model, predicate] of [[cameras, { id: 'resource-a' }], [sites, { id: 'site-a' }], [types, { key: 'synthetic_crowd' }]]) {
      const value = await model.findOne({ tenantId: 'tenant-a', ...predicate }).lean(); assert(value);
      const { _id, ...copy } = value; await model.collection.insertOne({ ...copy, tenantId });
    }
    await Promise.all([alerts, incidents, journalRows, journalCursors, changeRows, changeCursors].map(model => model.createIndexes()));
    const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    assert(process.env.INTERNAL_SERVICE_TOKEN, 'inherited local internal token required; never recorded');
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(port);
    delete process.env.REDIS_URL; delete process.env.REDIS_URL_FILE; delete process.env.WATCHLIST_REDIS_URL; delete process.env.WATCHLIST_REDIS_URL_FILE;
    class LocalTopology {}
    const topologyDomain = new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites));
    const catalog = await topologyDomain.camerasRegistry({ tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN });
    assert(catalog.items.some(camera => camera.id === 'resource-a' && camera.tenantId === tenantId && camera.site === 'site-a'));
    Module({ controllers: [TopologyDomainController], providers: [{ provide: TopologyDomainService,
      useValue: topologyDomain }] })(LocalTopology);
    topology = await NestFactory.createMicroservice(LocalTopology, { transport: Transport.TCP,
      options: { host: '127.0.0.1', port }, logger: false, abortOnError: false }); await topology.listen();
    owner = new AppService(alerts, generic('alerts_camera_copies'), generic('zones'), generic('agents'), new AlertTypesService(types),
      { isEnabled: () => false }, { notify: async () => {} }, {}, { ensureEnqueued: async () => {} }, incidents,
      new AlertsIncidentJournalService(journalRows, journalCursors), changes);
    global.Date = FixtureDate;
    const dto = (id, eventTime = fixtureNow) => ({ id, cameraId: 'resource-a', siteId: 'site-a', ts: eventTime, type: 'synthetic_crowd', payload: { fixture: true } });
    const originalSave = alerts.prototype.save;
    alerts.prototype.save = async function () { throw new Error('R17 controlled abort after epoch before source insert'); };
    try { await assert.rejects(owner.create(dto(`${tenantId}-abort`), tenantId), /R17 controlled abort/); }
    finally { alerts.prototype.save = originalSave; }
    assert.equal(await changeCursors.countDocuments(scoped), 0); assert.equal(await alerts.countDocuments(scoped), 0);
    proof.checks.push('Real owner transaction abort rolls back epoch before source insert');
    await Promise.all([owner.create(dto(`${tenantId}-abort`), tenantId), owner.create(dto(`${tenantId}-two`), tenantId)]);
    let row = await changeCursors.findOne(scoped).lean();
    assert(row.historyVerifiedFrom instanceof RealDate); assert(row.historyRetentionFloor instanceof RealDate);
    assert.equal(row.revision, 2); assert.equal(row.historyVerifiedFrom.toISOString(), '2026-07-01T00:00:00.000Z');
    const checkpointId = row.historyCheckpointId;
    await changeCursors.updateOne(scoped, { $set: { historyCheckpointId: randomUUID(), historyVerifiedFrom: new RealDate(0) } });
    row = await changeCursors.findOne(scoped).lean(); assert.equal(row.historyCheckpointId, checkpointId);
    assert.equal(row.historyVerifiedFrom.toISOString(), '2026-07-01T00:00:00.000Z');
    assert.equal((await changes.readSnapshot(tenantId)).historyCoverage.valid, true);
    proof.checks.push('Same failed id retries through actual owner; concurrent first writes retain one immutable BSON Date checkpoint and native coverage');
    fixtureNow += 86400000;
    await owner.create(dto(`${tenantId}-late`, fixtureNow - 86400000), tenantId);
    const late = await alerts.findOne({ tenantId, id: `${tenantId}-late` }).lean();
    assert.equal(late.ts, fixtureNow - 86400000);
    const detection = await alerts.findOne({ tenantId, id: `${tenantId}-abort` }).lean();
    const { alertIncidentDetectionFacts } = load('alerts', 'services/alerts-incident-changes.service');
    const before = alertIncidentDetectionFacts(detection, detection.id), after = { ...before, severity: 'medium' };
    await connection.transaction(async session => {
      await alerts.updateOne({ tenantId, id: detection.id }, { $set: { severity: 'medium' } }, { session });
      await changes.appendInSession({ tenantId, sourceEventId: detection.id, operation: 'correct', before, after }, session);
    });
    const snapshot = await changes.readSnapshot(tenantId);
    assert.equal(snapshot.historyCoverage.valid, true); assert.equal(snapshot.historyCoverage.checkpointId, checkpointId); assert.equal(snapshot.throughRevision, 4);
    proof.checks.push('Native late-arrival event and atomic correction advance revision while immutable epoch persists');
    await changeRows.deleteOne({ tenantId, revision: 1 }); // Only this freshly-owned synthetic fault fixture.
    assert.equal((await changes.readSnapshot(tenantId)).historyCoverage.valid, false);
    assert.equal((await changeCursors.findOne(scoped).lean()).historyValid, false);
    proof.checks.push('Owned journal retention fault invalidates durable checkpoint in real Mongo');
    proof.custody = await custody(); proof.checkpointId = checkpointId; proof.completed = true;
  } catch (error) { proof.error = error.message; throw error; }
  finally {
    global.Date = RealDate; owner?.topologyClient?.close(); await topology?.close(); await connection.close();
    fs.writeFileSync(output, JSON.stringify(proof, null, 2), { flag: 'wx' }); console.log(output);
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
