'use strict';
// Setup copied narrowly from the retained native autonomous runner; only new owned DB input.
const r = require('./runtime.cjs');
const assert=require('node:assert/strict');
const { ServiceUnavailableException } = require('@nestjs/common');
async function owners(conn, tenantId) {
  const apps = [], ownerCalls = [], notifierCalls = [];
  let mode = 'outage';
  try {
    const models = await require('./LP06-native-model-init.cjs').models(conn);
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
    // Existing owned setup is reused without index/bootstrap replay.
    assert.equal(await sites.countDocuments({tenantId,id:'site-owned',name:'Synthetic site'}),1);
    assert.equal(await cameras.countDocuments({tenantId,id:'registry-camera',cameraId:'camera-local',siteId:'site-owned',agentId:'agent-owned'}),1);
    const { TopologyDomainService } = r.product('topology', 'domains/topology/topology.service');
    const { TopologyDomainController } = r.product('topology', 'domains/topology/topology.controller');
    const { CamerasService } = r.product('topology', 'services/cameras.service'), { SitesService } = r.product('topology', 'services/sites.service');
    const topology = await r.serve(TopologyDomainController, TopologyDomainService, new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites)));
    apps.push(topology.app);
    process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topology.port);
    const { AlertTypesService } = r.product('alerts', 'services/alert-types.service');
    const taxonomy = new AlertTypesService(types); assert.equal(await types.countDocuments({tenantId}),20);
    const { AppService } = r.product('alerts', 'app.service'), { AlertsDomainService } = r.product('alerts', 'domains/alerts/alerts.service'), { AlertsDomainController } = r.product('alerts', 'domains/alerts/alerts.controller');
    const { AlertsOutboxStore } = r.product('alerts', 'workflow/alerts-outbox.store');
    const { AlertsIncidentJournalService } = r.product('alerts', 'services/alerts-incident-journal.service'), { AlertsIncidentChangesService } = r.product('alerts', 'services/alerts-incident-changes.service');
    const appService = new AppService(alerts, cameras, zones, agents, taxonomy, { isEnabled: () => false }, { notify: async event => { notifierCalls.push({ id: event.id }); } }, {}, new AlertsOutboxStore(workflows), incidents, new AlertsIncidentJournalService(journal, journalCursor), new AlertsIncidentChangesService(changes, changeCursor, alerts));
    const domain = new AlertsDomainService(appService, taxonomy, {}, {}, {});
    const create = domain.create.bind(domain);
    domain.create = async payload => {
      const fault = mode;
      if (fault === 'outage') { ownerCalls.push({ phase: 'refused_before_owner', alertId: payload.body.id }); throw new ServiceUnavailableException('controlled Alerts outage'); }
      const response = await create(payload);
      ownerCalls.push({ phase: 'durable_owner_result', id: response.id, ts: payload.body.ts, cameraId: payload.body.cameraId, fault });
      return response;
    };
    const alertsOwner = await r.serve(AlertsDomainController, AlertsDomainService, domain); apps.push(alertsOwner.app);
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(alertsOwner.port);
    return { models, ownerCalls, notifierCalls, setMode(value) { mode = value; }, async close() {
      await appService.topologyClient.close();
      for (const app of apps.reverse()) await app.close();
    } };
  } catch(error) { for (const app of apps.reverse()) await app.close(); throw error; }
}
module.exports = { owners };
