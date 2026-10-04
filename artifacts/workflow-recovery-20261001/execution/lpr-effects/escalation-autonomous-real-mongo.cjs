'use strict';
// Runnable owner proof. No provider send; only outage/lost-ACK/legacy-data seams are controlled.
const assert = require('node:assert/strict');
const r = require('./runtime.cjs');
const { ServiceUnavailableException } = require('@nestjs/common');

async function main() {
  const dbName = `workflow_lpr_autonomous_${r.randomUUID().replaceAll('-', '')}`;
  const tenantId = `fixture-${r.randomUUID()}`, apps = [], owners = [], checks = [], evidence = {};
  let conn, cold, appService, mode = 'outage', releaseHeld, enteredHeld;
  const ownerCalls = [], notifierCalls = [];
  const check = (name, pass, actual) => checks.push({ name, pass: Boolean(pass), actual });
  const waitFor = async (label, predicate) => r.deadline((async () => {
    while (!(await predicate())) await new Promise(resolve => setTimeout(resolve, 40));
  })(), label, 12_000);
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
    await sites.create({ tenantId, id: 'site-owned', name: 'Synthetic site' });
    await cameras.create({ tenantId, id: 'registry-camera', cameraId: 'camera-local', siteId: 'site-owned', agentId: 'agent-owned', name: 'Synthetic camera' });
    const { TopologyDomainService } = r.product('topology', 'domains/topology/topology.service');
    const { TopologyDomainController } = r.product('topology', 'domains/topology/topology.controller');
    const { CamerasService } = r.product('topology', 'services/cameras.service'), { SitesService } = r.product('topology', 'services/sites.service');
    const topology = await r.serve(TopologyDomainController, TopologyDomainService, new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites)));
    apps.push(topology.app);
    process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1'; process.env.TOPOLOGY_SERVICE_PORT = String(topology.port);
    const { AlertTypesService } = r.product('alerts', 'services/alert-types.service');
    const taxonomy = new AlertTypesService(types); await taxonomy.loadDefaults(tenantId);
    const { AppService } = r.product('alerts', 'app.service'), { AlertsDomainService } = r.product('alerts', 'domains/alerts/alerts.service'), { AlertsDomainController } = r.product('alerts', 'domains/alerts/alerts.controller');
    const { AlertsOutboxStore } = r.product('alerts', 'workflow/alerts-outbox.store');
    const { AlertsIncidentJournalService } = r.product('alerts', 'services/alerts-incident-journal.service'), { AlertsIncidentChangesService } = r.product('alerts', 'services/alerts-incident-changes.service');
    appService = new AppService(alerts, cameras, zones, agents, taxonomy, { isEnabled: () => false }, { notify: async event => { notifierCalls.push({ id: event.id }); } }, {}, new AlertsOutboxStore(workflows), incidents, new AlertsIncidentJournalService(journal, journalCursor), new AlertsIncidentChangesService(changes, changeCursor, alerts));
    const domain = new AlertsDomainService(appService, taxonomy, {}, {}, {});
    const create = domain.create.bind(domain);
    domain.create = async payload => {
      const fault = mode;
      if (fault === 'outage') { ownerCalls.push({ phase: 'refused_before_owner', alertId: payload.body.id }); throw new ServiceUnavailableException('controlled Alerts outage'); }
      if (fault === 'hold') { enteredHeld(); await new Promise(resolve => { releaseHeld = resolve; }); }
      const response = await create(payload);
      ownerCalls.push({ phase: 'durable_owner_result', id: response.id, ts: payload.body.ts, cameraId: payload.body.cameraId, fault });
      if (fault === 'lost_ack') throw new ServiceUnavailableException('controlled response lost after durable owner commit');
      return response;
    };
    const alertsOwner = await r.serve(AlertsDomainController, AlertsDomainService, domain); apps.push(alertsOwner.app);
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(alertsOwner.port);
    cold = await r.connection(dbName);
    const coldModels = r.lprModels(cold);
    const newOwner = () => { const owner = r.lprOwner(coldModels); owners.push(owner); return owner; };
    const initial = r.lprOwner(models); owners.push(initial);
    const read = async (visitId, actionId) => {
      const session = await cold.collection('lpr_visit_sessions').findOne({ tenantId, id: visitId });
      const action = session.operatorActions.find(item => item.id === actionId), id = action.notificationIntent.alertId;
      return { action, cameraId: session.cameraId, actionCount: session.operatorActions.length,
        sourceAlertCount: id ? await cold.collection('alerts').countDocuments({ tenantId, id }) : 0,
        workflowCount: id ? await cold.collection('alerts_workflow_outbox').countDocuments({ tenantId, eventType: 'alerts.alert.created.v1', aggregateId: id }) : 0 };
    };
    const saveOutage = async suffix => {
      mode = 'outage'; const visitId = await r.visit(initial, tenantId, suffix);
      const receipt = await initial.controller.recordVisitDecision(r.decision(tenantId, visitId));
      assert.equal(receipt.status, 'recorded');
      return { visitId, receipt, first: await read(visitId, receipt.actionId) };
    };
    const pending = await saveOutage('autonomous'); evidence.initial = pending;
    check('Actual outage retains one decision and pending intent before any durable Alert', pending.first.actionCount === 1 && pending.first.action.notificationIntent.status === 'pending' && pending.first.sourceAlertCount === 0, pending.first);
    await initial.authority.alertsClient.close();
    const lostWorker = newOwner(), firstDue = pending.first.action.notificationIntent.nextAttemptAt;
    mode = 'lost_ack';
    await r.withClock(firstDue, async () => {
      lostWorker.authority.onModuleInit();
      try { await waitFor('actual_poller_lost_ack', async () => {
        const current = await read(pending.visitId, pending.receipt.actionId);
        return current.sourceAlertCount === 1 && current.action.notificationIntent.status === 'pending' && current.action.notificationIntent.nextAttemptAt > firstDue;
      }); } finally { lostWorker.authority.onModuleDestroy(); }
    });
    evidence.afterLostAck = await read(pending.visitId, pending.receipt.actionId);
    await lostWorker.authority.alertsClient.close();
    const coldWorker = newOwner(); mode = 'none';
    await r.withClock(evidence.afterLostAck.action.notificationIntent.nextAttemptAt, async () => {
      coldWorker.authority.onModuleInit();
      try { await waitFor('actual_poller_recovery', async () => (await read(pending.visitId, pending.receipt.actionId)).action.notificationIntent.status === 'emitted'); }
      finally { coldWorker.authority.onModuleDestroy(); }
    });
    evidence.afterRecovery = await read(pending.visitId, pending.receipt.actionId);
    check('Cold adaptive poller recovers exact durable Alert without another human request', evidence.afterRecovery.sourceAlertCount === 1 && evidence.afterRecovery.workflowCount === 1 && evidence.afterRecovery.action.notificationIntent.status === 'emitted' && evidence.afterRecovery.actionCount === 1, evidence.afterRecovery);
    const sameIdCalls = ownerCalls.filter(call => call.phase === 'durable_owner_result' && call.id === pending.first.action.notificationIntent.alertId);
    check('Lost ACK and cold retry preserve stored Alert id, camera, and decision time', sameIdCalls.length === 2 && sameIdCalls.every(call => call.ts === pending.first.action.createdAt && call.cameraId === pending.first.cameraId), sameIdCalls);

    const leased = await saveOutage('expired-lease');
    const oldWorker = newOwner(), workerA = newOwner(), workerB = newOwner();
    const leaseStart = leased.first.action.notificationIntent.nextAttemptAt;
    // Correct source object from the actual owner row; no direct status seeding.
    const leaseSession = await coldModels.visits.findOne({ tenantId, id: leased.visitId }).lean();
    const claimId = await r.withClock(leaseStart, () => oldWorker.authority.claimDecisionEffect(tenantId, leaseSession._id, leased.receipt.actionId, true));
    assert.ok(claimId);
    mode = 'hold';
    let signalEntered; const entered = new Promise(resolve => { signalEntered = resolve; }); enteredHeld = signalEntered;
    await r.withClock(leaseStart + 31_000, async () => {
      const deliveries = Promise.all([workerA.authority.recoverEscalatedDecisions(), workerB.authority.recoverEscalatedDecisions()]);
      try {
        await r.deadline(entered, 'reclaimed_owner_call', 6000);
        const staleEmitted = await oldWorker.authority.markDecisionEffect(tenantId, leaseSession._id, leased.receipt.actionId, claimId, 'emitted');
        const stalePending = await oldWorker.authority.markDecisionEffect(tenantId, leaseSession._id, leased.receipt.actionId, claimId, 'pending');
        const current = await read(leased.visitId, leased.receipt.actionId);
        check('Expired lease is reclaimed once and stale success/failure cannot overwrite it', !staleEmitted && !stalePending && current.action.notificationIntent.status === 'processing' && current.action.notificationIntent.claimId !== claimId, { staleEmitted, stalePending, status: current.action.notificationIntent.status });
      } finally { releaseHeld?.(); }
      evidence.concurrent = await r.deadline(deliveries, 'concurrent_recovery');
    });
    evidence.afterConcurrent = await read(leased.visitId, leased.receipt.actionId);
    check('Concurrent cold workers produce one durable source Alert/workflow', evidence.afterConcurrent.sourceAlertCount === 1 && evidence.afterConcurrent.workflowCount === 1 && evidence.afterConcurrent.action.notificationIntent.status === 'emitted', evidence.afterConcurrent);

    const missingLease = await saveOutage('historical-missing-lease'), legacyWorker = newOwner();
    const legacySession = await coldModels.visits.findOne({ tenantId, id: missingLease.visitId }).lean();
    await r.withClock(missingLease.first.action.notificationIntent.nextAttemptAt, async () => {
      assert.ok(await legacyWorker.authority.claimDecisionEffect(tenantId, legacySession._id, missingLease.receipt.actionId, true));
      // Explicit historical lease shape seam after a real atomic claim.
      await coldModels.visits.updateOne({ tenantId, id: missingLease.visitId }, { $unset: { 'operatorActions.0.notificationIntent.claimedAt': '' } });
      mode = 'none';
      await legacyWorker.authority.recoverEscalatedDecisions();
    });
    const afterMissingLease = await read(missingLease.visitId, missingLease.receipt.actionId);
    check('Historical processing intent without claimedAt is recovered without human replay', afterMissingLease.action.notificationIntent.status === 'emitted' && afterMissingLease.sourceAlertCount === 1, afterMissingLease);

    const malformed = await saveOutage('malformed-history'), following = await saveOutage('following-history');
    // Explicit isolated historical corruption seam; normal owner API cannot create this malformed row.
    await coldModels.visits.updateOne({ tenantId, id: malformed.visitId }, { $unset: {
      'operatorActions.0.notificationIntent.alertId': '', 'operatorActions.0.notificationIntent.nextAttemptAt': '',
    } });
    const fairnessWorker = newOwner(); mode = 'none';
    await r.withClock(following.first.action.notificationIntent.nextAttemptAt, async () => {
      evidence.fairnessFirst = await fairnessWorker.authority.recoverEscalatedDecisions(1);
      evidence.fairnessSecond = await fairnessWorker.authority.recoverEscalatedDecisions(1);
      const malformedRow = await read(malformed.visitId, malformed.receipt.actionId), followingRow = await read(following.visitId, following.receipt.actionId);
      check('Malformed historical intent is backed off and cannot monopolize bounded recovery', malformedRow.action.notificationIntent.status === 'pending' && malformedRow.action.notificationIntent.nextAttemptAt > Date.now() && followingRow.action.notificationIntent.status === 'emitted' && followingRow.sourceAlertCount === 1, { malformedStatus: malformedRow.action.notificationIntent.status, nextAttemptAt: malformedRow.action.notificationIntent.nextAttemptAt, following: followingRow });
    });
    evidence.ownerCalls = ownerCalls; evidence.notifierCalls = notifierCalls;
    r.receipt('escalation-autonomous-real-mongo', { completed: checks.every(item => item.pass), dbName, tenantId, fixturesRetained: true, checks, evidence, limitations: [
      'Actual compiled LPR authority/controller and adaptive poller; actual Alerts authenticated TCP/Topology/taxonomy/Mongo owners',
      'Cold worker objects/connections and controlled clock advance model restart/crash/lease expiry; no physical kill or deployed scheduler proof',
      'External notifier is a controlled leaf; no provider delivery, Ledger, Gateway human authentication, or browser acceptance',
      'Malformed historical row uses an explicitly labeled isolated mutation seam; source IDs and normal durable rows are owner-created',
    ] });
    if (checks.some(item => !item.pass)) process.exitCode = 1;
  } catch (error) { r.receipt('escalation-autonomous-real-mongo', { completed: false, dbName, tenantId, fixturesRetained: true, checks, evidence, error: r.safeError(error) }); process.exitCode = 1; }
  finally {
    releaseHeld?.();
    for (const owner of owners) { owner.authority.onModuleDestroy(); await owner.authority.alertsClient.close(); }
    if (appService) await appService.topologyClient.close();
    for (const app of apps.reverse()) await app.close();
    if (cold) await cold.close(); if (conn) await conn.close();
  }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
