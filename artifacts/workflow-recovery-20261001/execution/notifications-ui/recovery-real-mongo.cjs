'use strict';
const assert = require('node:assert/strict'), http = require('node:http');
const r = require('../lpr-effects/runtime.cjs');
const { ConfigService } = require('@nestjs/config');
const { DeliveryOutboxService } = r.product('alerts', 'services/delivery-outbox.service');
const { NotificationService } = r.product('alerts', 'notification.service');
const { DeliveryJobSchema } = r.product('alerts', 'models/delivery-job.model');
const { DeliveryAttemptSchema } = r.product('alerts', 'models/delivery-attempt.model');
const hash = value => require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function main() {
  const dbName = `workflow_notify_recovery_${r.randomUUID().replaceAll('-', '')}`, tenantId = `fixture-${r.randomUUID()}`;
  const checks = [], evidence = {}, workers = []; let conn, cold, receiver, physicalRequests = 0;
  const check = (name, pass, actual) => checks.push({ name, pass: Boolean(pass), actual });
  const save = () => {
    const proof = { capturedAt: new Date().toISOString(), completed: checks.length === 5 && checks.every(c => c.pass), dbName, tenantId, checks, evidence, physicalRequests, fixturesRetained: true, hashes: r.hashes(), limitations: [
      'Actual durable Alerts outbox/Mongo and NotificationService HTTP adapter, capped loopback receiver only; no external message or human auth/browser proof.',
      'Abandoned claim is the actual owner claim method followed by cold recreation before provider execution; explicit future lease clock, not a physical process kill.',
      'Queued provider replacement checks routing and immutable captured payload/recipient; no real vendor configuration change or complete N08 acceptance.',
    ] };
    proof.hashes['artifacts/workflow-recovery-20261001/execution/notifications-ui/recovery-real-mongo.cjs'] = require('node:crypto').createHash('sha256').update(r.fs.readFileSync(__filename)).digest('hex');
    const unique = `recovery-real-mongo-${proof.capturedAt.replaceAll(':', '-')}-${r.randomUUID()}.json`;
    for (const name of [unique, 'recovery-real-mongo.json']) r.fs.writeFileSync(r.path.join(__dirname, name), JSON.stringify(proof, null, 2));
    console.log(JSON.stringify({ artifact: unique, completed: proof.completed, checks, physicalRequests }));
    if (!proof.completed) process.exitCode = 1;
  };
  try {
    conn = await r.connection(dbName);
    const jobs = conn.model('DeliveryJob', DeliveryJobSchema), attempts = conn.model('DeliveryAttempt', DeliveryAttemptSchema);
    await r.deadline(Promise.all([jobs.init(), attempts.init()]), 'indexes');
    receiver = http.createServer((req, res) => {
      let raw = ''; req.on('data', chunk => raw += chunk); req.on('end', () => {
        physicalRequests += 1; evidence.received = { bodyHash: hash(JSON.parse(raw)), templateParams: JSON.parse(raw).templateParams };
        res.setHeader('content-type', 'application/json');
        if (physicalRequests > 1) { res.statusCode = 503; res.end('{}'); return; }
        res.end(JSON.stringify({ id: 'isolated-provider-receipt' }));
      });
    });
    await new Promise((resolve, reject) => { receiver.once('error', reject); receiver.listen(0, '127.0.0.1', resolve); });
    const values = { ALERTS_WHATSAPP_PROVIDER: 'aisensy', ALERTS_EMAIL_ENABLED: 'false', AISENSY_DRY_RUN: 'false', AISENSY_API_CAMPAIGN_KEY: 'synthetic-local-only', AISENSY_API_BASE_URL: `http://127.0.0.1:${receiver.address().port}`, AISENSY_REQUEST_TIMEOUT_MS: '1000' };
    const config = new ConfigService(); config.get = key => values[key];
    const adapter = new NotificationService(config).createAisensyWhatsappAdapter();
    const outbox = new DeliveryOutboxService(jobs, attempts); workers.push(outbox);
    const input = sourceId => ({ tenantId, sourceDomain: 'alerts', sourceId, recipient: '+10000000000', channel: 'whatsapp', provider: 'aisensy', idempotencyKey: `fixture:${sourceId}`, payload: { destination: '10000000000', campaignName: 'isolated-original-template', attributes: { camera: 'Synthetic camera' }, templateParams: ['Original saved context'] } });
    const queued = await outbox.enqueue(input('queued-provider-change'), new Date());
    const before = await jobs.findById(queued.record._id).lean();
    cold = await r.connection(dbName);
    const coldJobs = cold.model('DeliveryJob', DeliveryJobSchema), coldAttempts = cold.model('DeliveryAttempt', DeliveryAttemptSchema);
    const restarted = new DeliveryOutboxService(coldJobs, coldAttempts); workers.push(restarted);
    restarted.registerAdapter({ channel: 'whatsapp', provider: 'meta', send: async () => { throw new Error('Different provider must never receive old job'); } });
    await r.deadline(restarted.processDueJobs(), 'replacement_provider_drain');
    const afterReplacement = await coldJobs.findById(before._id).lean();
    check('Cold replacement provider does not reroute queued original provider job', afterReplacement.provider === 'aisensy' && afterReplacement.status === 'queued' && physicalRequests === 0, { provider: afterReplacement.provider, state: afterReplacement.status, physicalRequests });
    check('Queued recipient and captured template stay unchanged after provider replacement', afterReplacement.recipientHash === before.recipientHash && hash(afterReplacement.payload) === hash(before.payload), { sameRecipientHash: afterReplacement.recipientHash === before.recipientHash, payloadHash: hash(afterReplacement.payload) });
    restarted.registerAdapter(adapter);
    let delivered;
    for (let i = 0; i < 150; i++) {
      delivered = await coldJobs.findById(before._id).lean();
      if (delivered.providerAcceptanceState === 'accepted' && !restarted.draining && !restarted.drainRequested) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    check('Restored original adapter submits exactly once with the saved template', delivered.providerAcceptanceState === 'accepted' && physicalRequests === 1 && evidence.received.templateParams[0] === 'Original saved context', { providerAcceptanceState: delivered.providerAcceptanceState, physicalRequests, sameTemplate: evidence.received.templateParams[0] === 'Original saved context' });
    // A real persisted claim is abandoned before invoking its adapter. No terminal row is seeded.
    const crashed = await outbox.enqueue(input('abandoned-claim'), new Date());
    const claim = await outbox.claimDueJob({ adapter, supportsProviderIdempotency: false }, new Date());
    assert.equal(String(claim._id), String(crashed.record._id)); assert.equal(claim.status, 'sending');
    const snapshot = { recipientHash: claim.recipientHash, payloadSummaryHash: hash(claim.payloadSummary), jobId: String(claim._id) };
    const recovery = new DeliveryOutboxService(coldJobs, coldAttempts); workers.push(recovery);
    recovery.registerAdapter(adapter);
    await r.deadline(recovery.processDueJobs(new Date(new Date(claim.claimExpiresAt).getTime() + 1)), 'expired_claim_recovery');
    const recovered = await coldJobs.findById(claim._id).lean();
    check('Cold non-idempotent expired claim becomes unknown without a second physical send', recovered.providerAcceptanceState === 'indeterminate' && recovered.status === 'retry_dead' && physicalRequests === 1, { providerAcceptanceState: recovered.providerAcceptanceState, status: recovered.status, physicalRequests });
    await recovery.retryForTenant({ tenantId, sourceId: 'abandoned-claim' });
    await recovery.processDueJobs(new Date(Date.now() + 3600000));
    const final = await coldJobs.findById(claim._id).lean(), publicRows = await recovery.listForTenant({ tenantId, sourceId: 'abandoned-claim' });
    check('Unknown recovery retains exact recipient/context identity and refuses automatic resend', final.recipientHash === snapshot.recipientHash && hash(final.payloadSummary) === snapshot.payloadSummaryHash && final.payload === undefined && publicRows[0].state === 'unknown' && physicalRequests === 1, { sameJob: String(final._id) === snapshot.jobId, sameRecipientHash: final.recipientHash === snapshot.recipientHash, sameContextHash: hash(final.payloadSummary) === snapshot.payloadSummaryHash, state: publicRows[0].state, physicalRequests });
  } catch (error) { evidence.error = r.safeError(error); process.exitCode = 1; }
  finally { for (const worker of workers) worker.onModuleDestroy(); if (receiver) await new Promise(resolve => receiver.close(resolve)); if (cold) await cold.close(); if (conn) await conn.close(); save(); }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
