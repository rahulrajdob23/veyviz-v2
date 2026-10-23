'use strict';
const assert = require('node:assert/strict');
const r = require('./runtime.cjs');
const { firstValueFrom, timeout } = require('rxjs');
const { ClientProxyFactory, Transport, MessagePattern } = require('@nestjs/microservices');
const { Controller, ServiceUnavailableException } = require('@nestjs/common');
async function main() {
  const dbName = `workflow_lpr_analytics_${r.randomUUID().replaceAll('-', '')}`, checks = [], evidence = {}, owners = [];
  let conn, cold, receiver, client, failReceiver = false;
  const check = (name, pass, actual) => checks.push({ name, pass: Boolean(pass), actual });
  try {
    conn = await r.connection(dbName); const models = r.lprModels(conn);
    const { LprAnalyticsSummaryFactSchema } = r.product('analytics', 'models/lpr-analytics-summary-fact.model');
    const facts = conn.model('LprAnalyticsSummaryFact', LprAnalyticsSummaryFactSchema, 'lpr_analytics_summary_facts');
    await r.deadline(Promise.all([models.outbox.createIndexes(), facts.createIndexes()]), 'indexes');
    const { LprSummaryFactService } = r.product('analytics', 'domains/lpr/lpr-summary-fact.service');
    const { LprController } = r.product('analytics', 'domains/lpr/lpr.controller');
    const actualController = new LprController(undefined, new LprSummaryFactService(facts));
    const receiverCalls = [];
    // Fault seam wraps the actual authenticated controller; never fabricates its success response.
    class ControlledTransport {
      async ingest(payload) {
        if (failReceiver) { receiverCalls.push({ failedBeforeCommit: true }); throw new ServiceUnavailableException('controlled Analytics unavailable'); }
        const ack = await actualController.ingestSummaryFact(payload); receiverCalls.push({ ack }); return ack;
      }
    }
    Controller()(ControlledTransport);
    MessagePattern({ cmd: 'analytics.lpr_summary_facts.ingest' })(ControlledTransport.prototype, 'ingest', Object.getOwnPropertyDescriptor(ControlledTransport.prototype, 'ingest'));
    receiver = await r.serve(ControlledTransport, LprSummaryFactService, new LprSummaryFactService(facts));
    client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: receiver.port } });
    const deliver = event => firstValueFrom(client.send({ cmd: 'analytics.lpr_summary_facts.ingest' }, { tenantId: event.tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, fact: event.payload }).pipe(timeout(5000)));
    const { LprOutboxService } = r.product('lpr', 'domains/lpr-outbox.service');
    const makeEvent = async suffix => {
      const tenantId = `fixture-${suffix}-${r.randomUUID()}`, visitId = `recognition-${r.randomUUID()}`;
      const owner = r.lprOwner(models); owners.push(owner);
      // Supported actual recognition materializer creates visit; no outbox-completion seeding.
      const made = await owner.materializer.materialize({ tenantId, sourceEventId: visitId, registryId: 'registry-camera', siteId: 'site-owned', plateText: 'SYN5678', ts: Date.now() }); assert.equal(made.materialized, true);
      const decision = await owner.controller.recordVisitDecision(r.decision(tenantId, visitId, 'denied_entry'));
      assert.equal(decision.status, 'recorded');
      const event = await models.outbox.findOne({ tenantId, eventType: 'lpr.analytics-summary-fact.v1' }).lean(); assert.ok(event);
      return { tenantId, visitId, event, decision };
    };
    cold = await r.connection(dbName); const coldModels = r.lprModels(cold), restarted = new LprOutboxService(coldModels.outbox);
    const initial = new LprOutboxService(models.outbox);
    const first = await makeEvent('stale-ack');
    const t0 = Date.now() + 1000, oldClaim = await initial.claimPendingAnalyticsSummaryFact(new Date(t0));
    assert.equal(oldClaim.eventId, first.event.eventId);
    const oldAck = await deliver(oldClaim); assert.equal(oldAck.accepted, true);
    assert.equal(await restarted.claimPendingAnalyticsSummaryFact(new Date(t0 + 29999)), null);
    const newClaim = await restarted.claimPendingAnalyticsSummaryFact(new Date(t0 + 31000)); assert.equal(newClaim.eventId, oldClaim.eventId); assert.equal(newClaim.attemptCount, 2);
    const beforeStaleAck = await coldModels.outbox.findOne({ eventId: newClaim.eventId }).lean();
    const staleAckWrite = await initial.markPublished(oldClaim, new Date(t0 + 31001));
    const afterStaleAck = await coldModels.outbox.findOne({ eventId: newClaim.eventId }).lean();
    check('Active Analytics claim remains exclusive before expiry', beforeStaleAck.status === 'processing' && beforeStaleAck.attemptCount === 2, { oldAttempt: oldClaim.attemptCount, reclaimedAttempt: newClaim.attemptCount });
    check('Expired claim reuses exact event and stale acknowledged worker cannot finish new lease', staleAckWrite.modifiedCount === 0 && afterStaleAck.status === 'processing' && afterStaleAck.attemptCount === 2, { modifiedCount: staleAckWrite.modifiedCount, retainedStatus: afterStaleAck.status });
    const newAck = await deliver(newClaim); assert.equal(newAck.accepted, true); assert.equal(newAck.replayed, true);
    const newWrite = await restarted.markPublished(newClaim, new Date(t0 + 31002));
    evidence.staleAck = { tenantId: first.tenantId, eventId: oldClaim.eventId, oldAck, newAck, staleModified: staleAckWrite.modifiedCount, newModified: newWrite.modifiedCount, status: (await coldModels.outbox.findOne({ eventId: oldClaim.eventId }).lean()).status };
    check('Duplicate real receiver receipt remains one cold fact', await cold.collection('lpr_analytics_summary_facts').countDocuments({ tenantId: first.tenantId }) === 1, await cold.collection('lpr_analytics_summary_facts').countDocuments({ tenantId: first.tenantId }));
    const second = await makeEvent('stale-failure');
    const t1 = Date.now() + 1000, failedClaim = await initial.claimPendingAnalyticsSummaryFact(new Date(t1)); assert.equal(failedClaim.eventId, second.event.eventId);
    failReceiver = true; let refusal; try { await deliver(failedClaim); } catch (error) { refusal = error; } assert.ok(refusal); failReceiver = false;
    const replacement = await restarted.claimPendingAnalyticsSummaryFact(new Date(t1 + 31000)); assert.equal(replacement.eventId, failedClaim.eventId);
    const staleFailureWrite = await initial.markDeliveryFailed(failedClaim, new Error('actual controlled RPC refusal'), new Date(t1 + 31001));
    const afterStaleFailure = await coldModels.outbox.findOne({ eventId: replacement.eventId }).lean();
    check('Stale failed worker cannot overwrite reclaimed lease', staleFailureWrite.modifiedCount === 0 && afterStaleFailure.status === 'processing', { modifiedCount: staleFailureWrite.modifiedCount, retainedStatus: afterStaleFailure.status, attemptCount: afterStaleFailure.attemptCount });
    const replacementAck = await deliver(replacement); assert.equal(replacementAck.accepted, true);
    await restarted.markPublished(replacement, new Date(t1 + 31002));
    // If baseline stale failure changed the lease, recover through another real claim/ACK.
    let finalRow = await coldModels.outbox.findOne({ eventId: replacement.eventId }).lean();
    if (finalRow.status !== 'published') { const recoveryClaim = await restarted.claimPendingAnalyticsSummaryFact(new Date(t1 + 60000)); assert.equal(recoveryClaim.eventId, replacement.eventId); const ack = await deliver(recoveryClaim); assert.equal(ack.replayed, true); await restarted.markPublished(recoveryClaim, new Date(t1 + 60001)); finalRow = await coldModels.outbox.findOne({ eventId: replacement.eventId }).lean(); }
    evidence.staleFailure = { tenantId: second.tenantId, eventId: replacement.eventId, staleModified: staleFailureWrite.modifiedCount, retainedBeforeRecovery: afterStaleFailure.status, finalStatus: finalRow.status, refusal: r.safeError(refusal) };
    check('Analytics secondary failure never loses native decision; real replay/restart converges', finalRow.status === 'published' && (await coldModels.visits.findOne({ tenantId: second.tenantId }).lean()).operatorActions.length === 1 && await cold.collection('lpr_analytics_summary_facts').countDocuments({ tenantId: second.tenantId }) === 1, evidence.staleFailure);
    evidence.receiverCalls = receiverCalls;
    r.receipt('analytics-lease-real-mongo', { completed: checks.every(c => c.pass), dbName, fixturesRetained: true, checks, evidence, limitations: ['Actual native LPR decision/outbox and real Analytics authenticated TCP/controller/Mongo receipts', 'Crash seam stops after actual claim; clock arguments model expired lease without row seeding or physical process crash', 'Secondary unavailable transport is controlled loopback; no provider/external send, Gateway or browser acceptance'] });
    if (checks.some(c => !c.pass)) process.exitCode = 1;
  } catch (error) { r.receipt('analytics-lease-real-mongo', { completed: false, dbName, fixturesRetained: true, checks, evidence, error: r.safeError(error) }); process.exitCode = 1; }
  finally { if (client) await client.close(); for (const owner of owners) await owner.authority.alertsClient.close(); if (receiver) await receiver.app.close(); if (cold) await cold.close(); if (conn) await conn.close(); }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
