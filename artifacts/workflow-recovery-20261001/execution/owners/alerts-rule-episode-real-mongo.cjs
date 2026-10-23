// Actual authenticated Alerts Nest TCP handlers, create/link transaction and real Mongo journals.
// Notification provider/workflow and storage adapters are substituted; no external send occurs.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core'), { Module } = require('@nestjs/common');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
process.env.INTERNAL_SERVICE_TOKEN = 'rule-episode-local-test-only';
delete process.env.REDIS_URL; delete process.env.REDIS_URL_FILE;
delete process.env.WATCHLIST_REDIS_URL; delete process.env.WATCHLIST_REDIS_URL_FILE;
const load = (service, file) => require(path.join(process.cwd(), 'services', service, 'dist', file));
const { AppService } = load('alerts', 'app.service');
const { AlertsDomainService } = load('alerts', 'domains/alerts/alerts.service');
const { AlertsDomainController } = load('alerts', 'domains/alerts/alerts.controller');
const { AlertTypesService } = load('alerts', 'services/alert-types.service');
const { AlertsIncidentJournalService } = load('alerts', 'services/alerts-incident-journal.service');
const { AlertsIncidentChangesService } = load('alerts', 'services/alerts-incident-changes.service');
const { HttpRpcExceptionFilter } = load('alerts', 'http-rpc-exception.filter');
const { AlertSchema } = load('alerts', 'models/alert.model');
const { AlertIncidentSchema } = load('alerts', 'models/alert-incident.model');
const { AlertTypeSchema } = load('alerts', 'models/alert-type.model');
const { AlertsIncidentJournalSchema, AlertsIncidentJournalCursorSchema } = load('alerts', 'models/alerts-incident-journal.model');
const { AlertsIncidentChangeSchema, AlertsIncidentChangeCursorSchema } = load('alerts', 'models/alerts-incident-change.model');
const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
const { CamerasService } = load('topology', 'services/cameras.service');
const { SitesService } = load('topology', 'services/sites.service');

async function main() {
  const dbName = `workflow_rule_episode_${randomUUID().replaceAll('-', '')}`;
  const conn = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const generic = name => conn.model(name, new mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), name);
  const alerts = conn.model('Alerts', AlertSchema, 'alerts'), incidents = conn.model('Incidents', AlertIncidentSchema, 'alert_incidents'), types = conn.model('Types', AlertTypeSchema, 'alert_types');
  const journalRows = conn.model('Journal', AlertsIncidentJournalSchema, 'alerts_incident_journal'), journalCursors = conn.model('JournalCursor', AlertsIncidentJournalCursorSchema, 'alerts_incident_journal_cursors');
  const changeRows = conn.model('Changes', AlertsIncidentChangeSchema, 'alerts_incident_changes'), changeCursors = conn.model('ChangeCursor', AlertsIncidentChangeCursorSchema, 'alerts_incident_change_cursors');
  const cameras = generic('cameras'), sites = generic('sites'), zones = generic('zones'), agents = generic('agents');
  const localCopies = generic('alerts_camera_copies');
  const apps = [], clients = [], checks = []; let appService;
  const port = 53000 + Math.floor(Math.random() * 8000);
  const serve = async (controller, provider, instance, at) => {
    class LocalModule {}
    Module({ controllers: [controller], providers: [{ provide: provider, useValue: instance }] })(LocalModule);
    const app = await NestFactory.createMicroservice(LocalModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port: at }, logger: false });
    app.useGlobalFilters(new HttpRpcExceptionFilter()); apps.push(app); await app.listen();
  };
  try {
    await Promise.all([alerts, incidents, journalRows, journalCursors, changeRows, changeCursors].map(model => model.createIndexes()));
    await sites.create({ tenantId: 'tenant-a', id: 'site-a' });
    await cameras.insertMany([{ tenantId: 'tenant-a', id: 'resource-a', cameraId: 'local-a', agentId: 'floor-a', siteId: 'site-a', name: 'Synthetic camera' }, { tenantId: 'tenant-b', id: 'resource-foreign', cameraId: 'local-foreign', agentId: 'floor-b', siteId: 'site-b' }]);
    await localCopies.create({ tenantId: 'tenant-a', id: 'resource-a', cameraId: 'stale-a', siteId: 'stale-site', name: 'Stale copy' });
    await types.create({ tenantId: 'tenant-a', key: 'synthetic_crowd', label: 'Synthetic crowd', category: 'operational', defaultSeverity: 'medium', enabled: true });
    await serve(TopologyDomainController, TopologyDomainService, new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites)), port);
    process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(port);
    const journal = new AlertsIncidentJournalService(journalRows, journalCursors), changes = new AlertsIncidentChangesService(changeRows, changeCursors, alerts);
    const notifications = [], workflows = [];
    const taxonomy = new AlertTypesService(types);
    appService = new AppService(alerts, localCopies, zones, agents, taxonomy, { isEnabled: () => false },
      { notify: async event => { notifications.push(event.id); } }, {}, { ensureEnqueued: async event => workflows.push(event.aggregateId) }, incidents, journal, changes);
    const domain = new AlertsDomainService(appService, taxonomy, {}, {}, {});
    await serve(AlertsDomainController, AlertsDomainService, domain, port + 1);
    const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: port + 1 } }); clients.push(client);
    const rpc = (operation, body, token = process.env.INTERNAL_SERVICE_TOKEN) => firstValueFrom(client.send({ cmd: `alerts.rule-episode.${operation}` }, { ...body, internalToken: token }).pipe(timeout(5000)));
    const now = Date.now(), openingTime = now - 600_000;
    const open = { tenantId: 'tenant-a', ruleId: 'rule-a', episodeId: 'episode-a', ruleRevisionId: 'revision-a', ruleHash: 'hash-a', registryId: 'resource-a', cameraId: 'local-a', siteId: 'site-a', calibrationVersion: 1, geometryId: 'geometry-a', geometryRevisionId: 'geometry-revision-a', geometryHash: 'geometry-hash-a', alertTypeKey: 'synthetic_crowd', severityOverride: 'critical', openedAt: new Date(openingTime).toISOString(), sourceEventId: 'frame-open', measurementBindingIds: ['binding-a'], measuredEvidence: { occupancy: 5, threshold: 3 } };
    await assert.rejects(rpc('open', open, 'wrong-token'), error => error.statusCode === 403);
    await assert.rejects(rpc('open', { ...open, extra: 'not-approved' }), error => error.statusCode === 400);
    await assert.rejects(rpc('open', { ...open, episodeId: 'wrong-site', siteId: 'site-b' }), error => error.statusCode === 400);
    await assert.rejects(rpc('open', { ...open, episodeId: 'forged-registry', registryId: 'local-a' }), error => error.statusCode === 400);
    const replies = await Promise.all([rpc('open', open), rpc('open', { ...open, measuredEvidence: { threshold: 3, occupancy: 5 } })]);
    assert.deepEqual(replies.map(reply => reply.data.status).sort(), ['accepted', 'duplicate']);
    const incidentId = replies[0].data.incidentId;
    assert.equal(replies[1].data.incidentId, incidentId);
    assert.equal(await alerts.countDocuments(), 1); assert.equal(await incidents.countDocuments(), 1);
    assert.equal(await journalRows.countDocuments(), 1); assert.equal(await changeRows.countDocuments(), 1);
    let incident = await incidents.findOne({ id: incidentId }).lean();
    assert.equal(incident.status, 'active'); assert.equal(incident.severity, 'critical'); assert.equal(incident.cameraId, 'resource-a'); assert.equal(incident.siteId, 'site-a');
    checks.push('Authenticated strict request, canonical registry authority despite stale local copy, concurrent exact/key-reordered open => one incident/source/daily/journal/change and accepted+duplicate receipt');
    await assert.rejects(rpc('open', { ...open, measuredEvidence: { occupancy: 6 } }), error => error.statusCode === 409);
    await appService.closeStaleIncidents('tenant-a', now + 86_400_000);
    incident = await incidents.findOne({ id: incidentId }).lean(); assert.equal(incident.status, 'active');
    const counts = await appService.incidentCountsByCamera('tenant-a', [{ cameraId: 'resource-a', dayStart: openingTime - 1 }]);
    assert.equal(counts.counts[0].count, 1);
    const liveAnalytics = await appService.incidentAnalytics({ tenantId: 'tenant-a', cameraIds: ['resource-a'], from: openingTime - 1, to: now + 1 });
    assert.equal(liveAnalytics.openTotal, 1);
    checks.push('Canonical active episode survives missing evidence beyond legacy quiet period and remains in active camera counts');
    const observe = { tenantId: 'tenant-a', ruleId: 'rule-a', episodeId: 'episode-a', sourceEventId: 'frame-observe', occurredAt: new Date(now).toISOString(), measuredEvidence: { occupancy: 8 } };
    const notifyBeforeObserve = notifications.length;
    const observed = await rpc('observe', observe), repeated = await rpc('observe', observe);
    assert.equal(observed.data.status, 'accepted'); assert.equal(repeated.data.status, 'duplicate'); assert.equal(observed.data.incidentId, incidentId); assert.equal(observed.data.sourceEventId, observe.sourceEventId);
    assert.equal(notifications.length, notifyBeforeObserve);
    assert.equal(await alerts.countDocuments(), 2); assert.equal(await journalRows.countDocuments(), 2); assert.equal(await changeRows.countDocuments(), 2);
    incident = await incidents.findOne({ id: incidentId }).lean(); assert.equal(incident.detectionCount, 2); assert.equal(incident.latestEventAt, now);
    await assert.rejects(rpc('observe', { ...observe, measuredEvidence: { occupancy: 9 } }), error => error.statusCode === 409);
    await assert.rejects(rpc('observe', { ...observe, episodeId: 'missing', sourceEventId: 'unknown' }), error => error.statusCode === 404);
    checks.push('Observe appends one atomic source/daily/journal/change to same episode; exact retry duplicate, changed facts conflict, unknown episode refused, no observe notification');
    const beforeRollback = await conn.collection('alerts_daily').findOne({ tenantId: 'tenant-a' });
    const append = journal.appendInSession.bind(journal);
    journal.appendInSession = async () => { throw new Error('synthetic transaction rollback fault'); };
    await assert.rejects(rpc('observe', { ...observe, sourceEventId: 'frame-fault', occurredAt: new Date(now + 1).toISOString() }));
    journal.appendInSession = append;
    assert.equal(await alerts.countDocuments(), 2); assert.equal(await journalRows.countDocuments(), 2); assert.equal(await changeRows.countDocuments(), 2);
    assert.equal((await conn.collection('alerts_daily').findOne({ tenantId: 'tenant-a' })).total, beforeRollback.total);
    assert.equal((await incidents.findOne({ id: incidentId }).lean()).detectionCount, 2);
    const recovered = await rpc('observe', { ...observe, sourceEventId: 'frame-fault', occurredAt: new Date(now + 1).toISOString() });
    assert.equal(recovered.data.status, 'accepted'); assert.equal(await alerts.countDocuments(), 3);
    checks.push('Injected journal failure rolls back source, daily, incident and change facts; retry commits exactly once');
    const close = { tenantId: 'tenant-a', ruleId: 'rule-a', episodeId: 'episode-a', closedAt: new Date(now + 2).toISOString(), reason: 'condition_cleared', sourceEventId: 'frame-close' };
    await assert.rejects(rpc('close', { ...close, closedAt: new Date(openingTime - 1).toISOString() }), error => error.statusCode === 409);
    await assert.rejects(rpc('close', { ...close, episodeId: 'missing' }), error => error.statusCode === 404);
    const closed = await rpc('close', close), closeDuplicate = await rpc('close', close);
    assert.equal(closed.data.status, 'accepted'); assert.equal(closeDuplicate.data.status, 'duplicate'); assert.equal(closed.data.incidentId, incidentId);
    await assert.rejects(rpc('close', { ...close, reason: 'schedule_ended' }), error => error.statusCode === 409);
    await assert.rejects(rpc('observe', { ...observe, sourceEventId: 'frame-after-close' }), error => error.statusCode === 409);
    assert.equal(notifications.length, notifyBeforeObserve);
    assert.equal(await alerts.countDocuments(), 3); assert.equal(await journalRows.countDocuments(), 3);
    const closedAnalytics = await appService.incidentAnalytics({ tenantId: 'tenant-a', cameraIds: ['resource-a'], from: openingTime - 1, to: now + 3 });
    assert.equal(closedAnalytics.openTotal, 0);
    checks.push('Close persists explicit reason and exact hash receipt, invalid time/unknown episode/altered duplicate refused; new observe cannot reopen; no closure notification or partial source');
    const afterRestart = new AlertsDomainService(new AppService(alerts, localCopies, zones, agents, taxonomy, { isEnabled: () => false }, { notify: async event => notifications.push(event.id) }, {}, { ensureEnqueued: async event => workflows.push(event.aggregateId) }, incidents, journal, changes), taxonomy, {}, {}, {});
    const restartClose = await afterRestart.closeRuleEpisode({ ...close, internalToken: process.env.INTERNAL_SERVICE_TOKEN });
    assert.equal(restartClose.data.status, 'duplicate'); assert.equal(restartClose.data.incidentId, incidentId); await afterRestart.appService.topologyClient.close();
    const legacy = await appService.create({ id: 'legacy-a', cameraId: 'resource-a', ts: now - 600_000, type: 'synthetic_crowd', payload: { ruleEpisodeOperation: 'open', episodeId: 'forged', aiRule: { ruleId: 'rule-a' } } }, 'tenant-a');
    const legacyIncident = await incidents.findOne({ id: legacy.incidentId }).lean(); assert.equal(legacyIncident.status, 'closed'); assert.equal(legacyIncident.lifecycle, undefined);
    checks.push('Restart reuses persisted close receipt; ordinary alerts retain legacy quiet lifecycle and payload cannot select canonical mode');
    const siblings = await Promise.all(['b', 'c'].map(key => rpc('open', { ...open,
      ruleId: `rule-${key}`, episodeId: `episode-${key}`, severityOverride: undefined,
      sourceEventId: `frame-open-${key}` })));
    assert.notEqual(siblings[0].data.incidentId, siblings[1].data.incidentId);
    for (const sibling of siblings) assert.equal((await incidents.findOne({ id: sibling.data.incidentId }).lean()).severity, 'medium');
    const notificationsBeforeReasons = notifications.length;
    for (const [key, reason] of [['b', 'schedule_ended'], ['c', 'configuration_changed']]) {
      const receipt = await rpc('close', { ...close, ruleId: `rule-${key}`, episodeId: `episode-${key}`, reason });
      assert.equal(receipt.data.status, 'accepted');
    }
    assert.equal(notifications.length, notificationsBeforeReasons);
    checks.push('Independent rules sharing one geometry remain separate episodes; absent override uses owner default; both schedule/configuration closures send nothing');
    const originalOpen = domain.openRuleEpisode.bind(domain);
    const lostAckInput = { ...open, episodeId: 'episode-lost-ack', sourceEventId: 'frame-lost-ack' };
    domain.openRuleEpisode = async payload => { await originalOpen(payload); throw new Error('synthetic lost response after commit'); };
    await assert.rejects(rpc('open', lostAckInput));
    domain.openRuleEpisode = originalOpen;
    const recoveredAck = await rpc('open', lostAckInput);
    assert.equal(recoveredAck.data.status, 'duplicate');
    assert.equal(await incidents.countDocuments({ tenantId: open.tenantId, ruleId: open.ruleId, episodeId: lostAckInput.episodeId }), 1);
    checks.push('Actual owner commit followed by response failure recovers exact persisted duplicate receipt and incident identity');
    const receipt = { status: 'passed', capturedAt: new Date().toISOString(), dbName, fixturesRetained: true, incidentId, checks,
      limitations: ['Local actual Nest TCP with real Mongo replica-set transactions and actual Topology owner', 'Notification/provider, storage and business workflow adapters substituted; no external send or deployment', 'Analytics sender and live UI acceptance require separate connected validation'] };
    fs.writeFileSync(path.join(__dirname, 'alerts-rule-episode-real-mongo.json'), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt, null, 2));
  } finally { for (const client of clients.reverse()) await client.close(); if (appService) await appService.topologyClient.close(); for (const app of apps.reverse()) await app.close(); await conn.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
