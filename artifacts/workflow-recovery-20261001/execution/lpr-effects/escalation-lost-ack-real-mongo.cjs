'use strict';
const assert = require('node:assert/strict');
const r = require('./runtime.cjs');
async function main() {
  const dbName = `workflow_lpr_escalation_${r.randomUUID().replaceAll('-', '')}`, tenantId = `fixture-${r.randomUUID()}`;
  const apps = [], owners = [], checks = [], evidence = {}; let conn, cold, appService;
  const check = (name, pass, actual) => checks.push({ name, pass: Boolean(pass), actual });
  try {
    conn = await r.connection(dbName);
    const models = r.lprModels(conn);
    const model = (name, file, exported, collection) => conn.model(name, r.product('alerts', file)[exported], collection);
    const alerts = model('Alerts', 'models/alert.model', 'AlertSchema', 'alerts');
    const incidents = model('Incidents', 'models/alert-incident.model', 'AlertIncidentSchema', 'alert_incidents');
    const types = model('Types', 'models/alert-type.model', 'AlertTypeSchema', 'alert_types');
    const workflows = model('AlertsWorkflowOutbox', 'workflow/alerts-outbox.store', 'AlertsWorkflowOutboxSchema', 'alerts_workflow_outbox');
    const journal = model('Journal', 'models/alerts-incident-journal.model', 'AlertsIncidentJournalSchema', 'alerts_incident_journal');
    const journalCursor = model('JournalCursor', 'models/alerts-incident-journal.model', 'AlertsIncidentJournalCursorSchema', 'alerts_incident_journal_cursors');
    const changes = model('Changes', 'models/alerts-incident-change.model', 'AlertsIncidentChangeSchema', 'alerts_incident_changes');
    const changeCursor = model('ChangeCursor', 'models/alerts-incident-change.model', 'AlertsIncidentChangeCursorSchema', 'alerts_incident_change_cursors');
    const loose = name => conn.model(name, new r.mongoose.Schema({ id: String }, { strict: false, versionKey: false }), name);
    const cameras = loose('cameras'), sites = loose('sites'), zones = loose('zones'), agents = loose('agents');
    await r.deadline(Promise.all([models.outbox, alerts, incidents, types, workflows, journal, journalCursor, changes, changeCursor].map(m => m.createIndexes())), 'indexes');
    // Synthetic registered topology input; downstream validation still runs in actual Topology.
    await sites.create({ tenantId, id: 'site-owned', name: 'Synthetic site' });
    await cameras.create({ tenantId, id: 'registry-camera', cameraId: 'camera-local', siteId: 'site-owned', agentId: 'agent-owned', name: 'Synthetic camera' });
    const { TopologyDomainService } = r.product('topology', 'domains/topology/topology.service');
    const { TopologyDomainController } = r.product('topology', 'domains/topology/topology.controller');
    const { CamerasService } = r.product('topology', 'services/cameras.service'), { SitesService } = r.product('topology', 'services/sites.service');
    const topology = await r.serve(TopologyDomainController, TopologyDomainService, new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites))); apps.push(topology.app);
    process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topology.port);
    const { AlertTypesService } = r.product('alerts', 'services/alert-types.service');
    const taxonomy = new AlertTypesService(types); await taxonomy.loadDefaults(tenantId);
    const { AppService } = r.product('alerts', 'app.service'), { AlertsDomainService } = r.product('alerts', 'domains/alerts/alerts.service'), { AlertsDomainController } = r.product('alerts', 'domains/alerts/alerts.controller');
    const { AlertsOutboxStore } = r.product('alerts', 'workflow/alerts-outbox.store');
    const { AlertsIncidentJournalService } = r.product('alerts', 'services/alerts-incident-journal.service'), { AlertsIncidentChangesService } = r.product('alerts', 'services/alerts-incident-changes.service');
    let failNotifier = true; const providerCalls = [], ownerCalls = [];
    // Only external notifier/storage leaves are controlled; persistence and RPC responses are real.
    appService = new AppService(alerts, cameras, zones, agents, taxonomy, { isEnabled: () => false }, { notify: async event => { providerCalls.push({ id: event.id, failed: failNotifier }); if (failNotifier) throw new Error('controlled notifier unavailable'); } }, {}, new AlertsOutboxStore(workflows), incidents, new AlertsIncidentJournalService(journal, journalCursor), new AlertsIncidentChangesService(changes, changeCursor, alerts));
    const domain = new AlertsDomainService(appService, taxonomy, {}, {}, {});
    let loseCreateAck = true; for (const method of ['notify', 'create']) { const original = domain[method].bind(domain); domain[method] = async payload => { const response = await original(payload); ownerCalls.push({ method, response }); if (method === 'create' && loseCreateAck) { loseCreateAck = false; throw new Error('controlled lost ACK after actual Alert commit'); } return response; }; }
    const alertsOwner = await r.serve(AlertsDomainController, AlertsDomainService, domain); apps.push(alertsOwner.app);
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(alertsOwner.port);
    let owner = r.lprOwner(models); owners.push(owner);
    const visitId = await r.visit(owner, tenantId, 'escalation'), request = r.decision(tenantId, visitId);
    const first = await r.deadline(owner.controller.recordVisitDecision(request), 'legitimate_escalation'); evidence.first = first;
    cold = await r.connection(dbName);
    const read = async () => {
      const session = await cold.collection('lpr_visit_sessions').findOne({ tenantId, id: visitId });
      const actions = session?.operatorActions || [], action = actions.find(a => a.id === first.actionId), alertId = action?.notificationIntent?.alertId;
      return { actionCount: actions.length, principalId: action?.principalId, notificationIntent: action?.notificationIntent, sourceAlertCount: alertId ? await cold.collection('alerts').countDocuments({ tenantId, id: alertId }) : 0, workflowCount: alertId ? await cold.collection('alerts_workflow_outbox').countDocuments({ tenantId, eventType: 'alerts.alert.created.v1', aggregateId: alertId }) : 0, dailyTotal: (await cold.collection('alerts_daily').findOne({ tenantId }))?.total || 0 };
    };
    evidence.afterFailure = await read();
    check('Lost owner ACK after commit keeps intent pending until cold exact replay', first.notificationStatus === 'pending', first.notificationStatus);
    check('Notifier failure preserves acknowledged durable decision and trusted actor', first.status === 'recorded' && evidence.afterFailure.actionCount === 1 && evidence.afterFailure.principalId === request.principalId, evidence.afterFailure);
    check('Escalation has one cold durable source Alert despite notifier failure', evidence.afterFailure.sourceAlertCount === 1, evidence.afterFailure.sourceAlertCount);
    check('Escalation has one cold durable Alert workflow handoff', evidence.afterFailure.workflowCount === 1, evidence.afterFailure.workflowCount);
    await owner.authority.alertsClient.close();
    owner = r.lprOwner(r.lprModels(cold)); owners.push(owner); failNotifier = false;
    evidence.replay = await r.deadline(owner.controller.recordVisitDecision(request), 'cold_same_key_replay');
    evidence.afterReplay = await read();
    check('Cold lost-response retry retains action identity and one source/workflow/daily', evidence.replay.actionId === first.actionId && evidence.replay.replayed === true && evidence.afterReplay.actionCount === 1 && evidence.afterReplay.sourceAlertCount === 1 && evidence.afterReplay.workflowCount === 1 && evidence.afterReplay.dailyTotal === 1, evidence.afterReplay);
    evidence.providerCalls = providerCalls; evidence.ownerCalls = ownerCalls;
    r.receipt('escalation-lost-ack-real-mongo', { completed: checks.every(c => c.pass), dbName, tenantId, fixturesRetained: true, checks, evidence, limitations: ['Actual LPR controller/authority and Alerts TCP/Topology/taxonomy/Mongo owners; synthetic recognition/topology inputs', 'Notifier failure/success is a controlled external leaf; no provider delivery or notification-worker proof', 'LPR invocation is internal trusted fixture, not Gateway human auth or browser acceptance', 'Controlled transport discards first create ACK only after actual owner persistence; no product response fabricated'] });
    if (checks.some(c => !c.pass)) process.exitCode = 1;
  } catch (error) { r.receipt('escalation-lost-ack-real-mongo', { completed: false, dbName, tenantId, fixturesRetained: true, checks, evidence, error: r.safeError(error) }); process.exitCode = 1; }
  finally { for (const owner of owners) await owner.authority.alertsClient.close(); if (appService) await appService.topologyClient.close(); for (const app of apps.reverse()) await app.close(); if (cold) await cold.close(); if (conn) await conn.close(); }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
