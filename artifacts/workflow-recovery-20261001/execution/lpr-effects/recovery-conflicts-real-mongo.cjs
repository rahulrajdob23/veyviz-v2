'use strict';
const assert = require('node:assert/strict');
const r = require('./runtime.cjs');
const { Controller, ServiceUnavailableException } = require('@nestjs/common');
const { MessagePattern } = require('@nestjs/microservices');
async function main() {
  const dbName = `workflow_lpr_effects_${r.randomUUID().replaceAll('-', '')}`, checks = [], evidence = {}, apps = [], owners = [], dispatchers = [];
  let conn, cold, analyticsFailure = true;
  const check = (name, pass, actual) => checks.push({ name, pass: Boolean(pass), actual });
  try {
    conn = await r.connection(dbName); const models = r.lprModels(conn);
    const { LprAnalyticsSummaryFactSchema } = r.product('analytics', 'models/lpr-analytics-summary-fact.model');
    const facts = conn.model('Facts', LprAnalyticsSummaryFactSchema, 'lpr_analytics_summary_facts');
    await r.deadline(Promise.all([models.outbox.createIndexes(), facts.createIndexes()]), 'indexes');
    const { LprSummaryFactService } = r.product('analytics', 'domains/lpr/lpr-summary-fact.service');
    const { LprController } = r.product('analytics', 'domains/lpr/lpr.controller');
    const controller = new LprController(undefined, new LprSummaryFactService(facts));
    const remoteCalls = { alerts: 0, analytics: 0 };
    class AnalyticsReceiver { async ingest(payload) { remoteCalls.analytics += 1; if (analyticsFailure) throw new ServiceUnavailableException('controlled Analytics outage'); return controller.ingestSummaryFact(payload); } }
    Controller()(AnalyticsReceiver); MessagePattern({ cmd: 'analytics.lpr_summary_facts.ingest' })(AnalyticsReceiver.prototype, 'ingest', Object.getOwnPropertyDescriptor(AnalyticsReceiver.prototype, 'ingest'));
    const analytics = await r.serve(AnalyticsReceiver, LprSummaryFactService, new LprSummaryFactService(facts)); apps.push(analytics.app);
    // The unavailable Alerts seam never returns a success, receipt or invented product response.
    class UnavailableAlerts {
      async refuse() { remoteCalls.alerts += 1; throw new ServiceUnavailableException('controlled Alerts outage before owner acceptance'); }
      async notify() { return this.refuse(); }
      async create() { return this.refuse(); }
    }
    Controller()(UnavailableAlerts);
    for (const cmd of ['alerts.notify', 'alerts.create']) {
      const method = cmd === 'alerts.notify' ? 'notify' : 'create';
      MessagePattern({ cmd })(UnavailableAlerts.prototype, method, Object.getOwnPropertyDescriptor(UnavailableAlerts.prototype, method));
    }
    const alerts = await r.serve(UnavailableAlerts, LprSummaryFactService, new LprSummaryFactService(facts)); apps.push(alerts.app);
    process.env.ALERTS_SERVICE_HOST = '127.0.0.1'; process.env.ALERTS_SERVICE_PORT = String(alerts.port);
    process.env.ANALYTICS_SERVICE_HOST = '127.0.0.1'; process.env.ANALYTICS_SERVICE_PORT = String(analytics.port);
    const internalTcp = r.product('lpr', 'common/internal-tcp-client'), originalFactory = internalTcp.createInternalTcpClient, clientRequests = [];
    internalTcp.createInternalTcpClient = options => { clientRequests.push({ hostEnvKeys: options.hostEnvKeys }); return originalFactory(options); };
    let owner = r.lprOwner(models); owners.push(owner);
    const tenantId = `fixture-decisions-${r.randomUUID()}`, visitId = await r.visit(owner, tenantId, 'six-decisions');
    const receipts = [];
    for (const kind of ['denied_entry', 'authorized_once', 'authorized_by_manager', 'false_read', 'escalated', 'resolved']) receipts.push(await owner.controller.recordVisitDecision(r.decision(tenantId, visitId, kind, `decision-${kind}`)));
    const session = await models.visits.findOne({ tenantId, id: visitId }).lean();
    check('All six decisions succeed and preserve actor/history while secondary is unavailable', receipts.every(reply => reply.status === 'recorded') && session.operatorActions.length === 6 && session.operatorActions.every(a => a.principalId === 'fixture-human'), { kinds: session.operatorActions.map(a => a.decision), receiptStatuses: receipts.map(x => x.status) });
    const escalation = session.operatorActions.find(a => a.decision === 'escalated');
    check('Unavailable Alerts leaves truthful pending escalation intent', escalation.notificationIntent.status === 'pending', escalation.notificationIntent.status);
    const { LprAnalyticsSummaryDispatcher } = r.product('lpr', 'domains/lpr-analytics-summary.dispatcher');
    const dispatcher = new LprAnalyticsSummaryDispatcher(owner.outbox); dispatchers.push(dispatcher);
    const summaryCount = await models.outbox.countDocuments({ eventType: 'lpr.analytics-summary-fact.v1' });
    evidence.firstDispatch = await dispatcher.dispatchDue(100);
    check('Unavailable Analytics persists retry without losing decision', evidence.firstDispatch.failed === summaryCount && await facts.countDocuments() === 0 && (await models.visits.findOne({ tenantId }).lean()).operatorActions.length === 6, { summaryCount, ...evidence.firstDispatch });
    await dispatcher.analyticsClient.close(); await owner.authority.alertsClient.close();
    cold = await r.connection(dbName); const coldModels = r.lprModels(cold), restarted = r.lprOwner(coldModels); owners.push(restarted);
    owner = r.lprOwner(models); owners.push(owner);
    analyticsFailure = false; const restartedDispatcher = new LprAnalyticsSummaryDispatcher(restarted.outbox); dispatchers.push(restartedDispatcher);
    const retryAt = Date.now() + 20000;
    evidence.restartedDispatch = await r.withClock(retryAt, () => restartedDispatcher.dispatchDue(100));
    check('Cold actual dispatcher retry converges to exactly one durable Analytics fact per summary', evidence.restartedDispatch.published === summaryCount && await cold.collection('lpr_analytics_summary_facts').countDocuments() === summaryCount && await coldModels.outbox.countDocuments({ eventType: 'lpr.analytics-summary-fact.v1', status: 'published' }) === summaryCount, { summaryCount, ...evidence.restartedDispatch });
    // Stop after a genuine effect claim; owner clock controls lease expiry, not stored completion.
    const crashedClaim = await restarted.authority.claimDecisionEffect(tenantId, session._id, escalation.id); assert.ok(crashedClaim);
    const blockedClaim = await owner.authority.claimDecisionEffect(tenantId, session._id, escalation.id);
    check('Pending escalation claim is exclusive before lease expiry', blockedClaim === null, { claimed: Boolean(crashedClaim), blocked: blockedClaim === null });
    const reclaimed = await r.withClock(Date.now() + 31000, () => owner.authority.claimDecisionEffect(tenantId, session._id, escalation.id)); assert.ok(reclaimed); assert.notEqual(reclaimed, crashedClaim);
    // Obtain an actual remote refusal for the old claimed delivery before calling its failed-writer path.
    let refused;
    try { await owner.authority.notifyEscalatedDecision(tenantId, session, escalation, visitId); } catch (error) { refused = error; }
    assert.ok(refused);
    await restarted.authority.markDecisionEffect(tenantId, session._id, escalation.id, crashedClaim, 'pending');
    const afterOldWriter = (await coldModels.visits.findOne({ tenantId, id: visitId }).lean()).operatorActions.find(a => a.id === escalation.id).notificationIntent;
    check('Expired escalation same action reclaims and old failed writer cannot change new claim', afterOldWriter.status === 'processing' && afterOldWriter.claimId === reclaimed, { retainedStatus: afterOldWriter.status, sameNewClaim: afterOldWriter.claimId === reclaimed });
    // Current replacement also receives a real failure, then returns pending through its owner path.
    try { await owner.authority.notifyEscalatedDecision(tenantId, session, escalation, visitId); } catch (error) { assert.ok(error); }
    await owner.authority.markDecisionEffect(tenantId, session._id, escalation.id, reclaimed, 'pending');
    const replayRequest = r.decision(tenantId, visitId, 'escalated', 'decision-escalated');
    const repeated = await restarted.controller.recordVisitDecision(replayRequest);
    check('Cold escalation receipt retry preserves exact action and pending state under outage', repeated.actionId === escalation.id && repeated.replayed === true && (await coldModels.visits.findOne({ tenantId, id: visitId }).lean()).operatorActions.length === 6 && repeated.notificationStatus === 'pending', { actionId: repeated.actionId, replayed: repeated.replayed, notificationStatus: repeated.notificationStatus });
    // Concurrent same-principal exact replay then distinct authenticated actors using the same caller key.
    const concurrentTenant = `fixture-concurrent-${r.randomUUID()}`, concurrentVisit = await r.visit(restarted, concurrentTenant, 'concurrency'), same = r.decision(concurrentTenant, concurrentVisit, 'authorized_once', 'stable-click');
    const pair = await Promise.all([restarted.controller.recordVisitDecision(same), owner.controller.recordVisitDecision(same)]);
    check('Concurrent exact double-click retains one action and identity', pair[0].actionId === pair[1].actionId && (await coldModels.visits.findOne({ tenantId: concurrentTenant }).lean()).operatorActions.length === 1, pair.map(x => ({ actionId: x.actionId, replayed: x.replayed })));
    const actors = await Promise.all(['actor-one', 'actor-two'].map(principal => restarted.controller.recordVisitDecision(r.decision(concurrentTenant, concurrentVisit, 'denied_entry', 'shared-client-key', principal))));
    const afterActors = await coldModels.visits.findOne({ tenantId: concurrentTenant }).lean();
    check('Concurrent operators retain two independently authenticated action receipts', actors[0].actionId !== actors[1].actionId && afterActors.operatorActions.filter(a => ['actor-one', 'actor-two'].includes(a.principalId)).length === 2, afterActors.operatorActions.map(a => ({ id: a.id, principalId: a.principalId })));
    const decisionSummaries = await coldModels.outbox.find({ tenantId: concurrentTenant, eventType: 'lpr.analytics-summary-fact.v1', 'payload.summary.decision': 'denied_entry' }).lean();
    check('Distinct durable actor actions retain distinct Analytics decision causation', decisionSummaries.length === 2, { sourceActions: 2, summaryEvents: decisionSummaries.length });
    evidence.concurrentDispatch = await restartedDispatcher.dispatchDue(100);
    const actorFacts = await cold.collection('lpr_analytics_summary_facts').find({ tenantId: concurrentTenant, 'summary.decision': 'denied_entry' }).toArray();
    check('Both concurrent actor summaries reach actual Analytics as two distinct cold durable facts', actorFacts.length === 2 && new Set(actorFacts.map(fact => fact.causationEventId)).size === 2, { facts: actorFacts.length, distinctCausation: new Set(actorFacts.map(fact => fact.causationEventId)).size });
    // Confirmation race uses supported scoped tenant-purge owner, isolated fixture tenant only.
    const deletionTenant = `fixture-deletion-${r.randomUUID()}`, deletionVisit = await r.visit(restarted, deletionTenant, 'deletion');
    let release, entered; const barrier = new Promise(resolve => { release = resolve; }), didRead = new Promise(resolve => { entered = resolve; });
    const originalLoad = restarted.authority.loadSession.bind(restarted.authority);
    restarted.authority.loadSession = async payload => { const loaded = await originalLoad(payload); if (payload.tenantId === deletionTenant) { entered(); await barrier; } return loaded; };
    const beforeDeleteOutbox = await coldModels.outbox.countDocuments({ tenantId: deletionTenant });
    const pending = restarted.controller.recordVisitDecision(r.decision(deletionTenant, deletionVisit, 'authorized_once', 'delete-confirmation')).then(value => ({ value }), error => ({ error: r.safeError(error) }));
    await r.deadline(didRead, 'confirmation_read_barrier');
    const purge = await restarted.controller.purgeTenant({ tenantId: deletionTenant, internalToken: process.env.INTERNAL_SERVICE_TOKEN }); assert.equal(purge.ok, true);
    release(); const result = await r.deadline(pending, 'delete_confirmation_outcome'); restarted.authority.loadSession = originalLoad;
    check('Visit deletion while confirmation pending returns defined conflict and writes no decision/effect', [404, 409].includes(result.error?.status) && await coldModels.visits.countDocuments({ tenantId: deletionTenant }) === 0 && await coldModels.outbox.countDocuments({ tenantId: deletionTenant }) === beforeDeleteOutbox, result);
    check('Disabled/unconfigured Ledger is never created, called, or appended as pending effect', !clientRequests.some(call => call.hostEnvKeys.some(key => /ledger/i.test(key))) && await coldModels.outbox.countDocuments({ $or: [{ eventType: /ledger/i }, { consumerService: /ledger/i }] }) === 0 && !JSON.stringify(afterActors.operatorActions).toLowerCase().includes('ledger'), { clientRequests, ledgerPending: 0 });
    evidence.remoteCalls = remoteCalls;
    evidence.closureGap = { supported: false, reason: 'Native LprWriteController commands have no visit close/delete lifecycle operation; tenant purge proves disappearance race only. No closed row was seeded.' };
    r.receipt('recovery-conflicts-real-mongo', { completed: checks.every(c => c.pass), dbName, fixturesRetained: true, checks, evidence, limitations: ['Actual Mongo and native controller/authority/outbox/materializer/purge/dispatcher, real Analytics authenticated TCP and persistence', 'Alerts secondary is unavailable loopback input seam and never reports success; durable Alerts handoff is separate escalation runner', 'Claim crash is owner-method pause/recreation, clock advancement is explicit; no physical process kill', 'Ledger is unconfigured and no native Ledger integration exists; no invented enable/disable flag', 'Closure and autonomous escalation retry remain unsupported source gaps; no browser/Gateway auth or complete LP05/LP06 acceptance'] });
    if (checks.some(c => !c.pass)) process.exitCode = 1;
  } catch (error) { r.receipt('recovery-conflicts-real-mongo', { completed: false, dbName, fixturesRetained: true, checks, evidence, error: r.safeError(error) }); process.exitCode = 1; }
  finally { for (const dispatcher of dispatchers) await dispatcher.analyticsClient.close(); for (const owner of owners) await owner.authority.alertsClient.close(); for (const app of apps.reverse()) await app.close(); if (cold) await cold.close(); if (conn) await conn.close(); }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
