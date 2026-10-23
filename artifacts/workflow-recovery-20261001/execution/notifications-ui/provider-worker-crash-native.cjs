'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { fork } = require('node:child_process'), { createHash } = require('node:crypto');
const r = require('../lpr-effects/runtime.cjs');
const { ConfigService } = require('@nestjs/config');
const { DeliveryOutboxService } = r.product('alerts', 'services/delivery-outbox.service');
const { NotificationService } = r.product('alerts', 'notification.service');
const { DeliveryJobSchema } = r.product('alerts', 'models/delivery-job.model');
const { DeliveryAttemptSchema } = r.product('alerts', 'models/delivery-attempt.model');
const config = provider => new ConfigService({ ALERTS_WHATSAPP_PROVIDER: provider, ALERTS_EMAIL_ENABLED: 'false', AISENSY_DRY_RUN: 'false', AISENSY_API_CAMPAIGN_KEY: 'synthetic-crash-no-send', META_WHATSAPP_TOKEN: 'synthetic-crash-no-send', META_PHONE_NUMBER_ID: '1234567890', ATTACH_IMAGE: 'true' });
const models = c => ({ jobs: c.model('DeliveryJob', DeliveryJobSchema), attempts: c.model('DeliveryAttempt', DeliveryAttemptSchema) });
process.env.NOTIFICATION_DELIVERY_WORKER_INTERVAL_MS = '100';
delete process.env.NOTIFICATION_DELIVERY_WORKER_LEASE_MS;
let physicalCalls = 0;
global.fetch = async () => { physicalCalls++; throw Error('All external transport refused in worker crash proof'); };
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if (process.argv[2] === '--owned-child') {
  (async () => {
    const conn = await r.connection(process.argv[3]), m = models(conn), worker = new DeliveryOutboxService(m.jobs, m.attempts);
    const claim = worker.claimDueJob.bind(worker);
    worker.claimDueJob = async (...args) => {
      const row = await claim(...args);
      if (row && String(row._id) === process.argv[4]) {
        process.send({ stage: 'actual-native-claim-committed', pid: process.pid, jobId: String(row._id), physicalCalls });
        // A scheduling barrier after the actual durable claim and before provider I/O.
        await new Promise(() => {});
      }
      return row;
    };
    new NotificationService(config('meta'), worker);
    worker.onModuleInit();
  })().catch(error => { process.send?.({ stage: 'child-error', error: r.safeError(error) }); process.exitCode = 1; });
} else {
  (async () => {
    const runId = r.randomUUID(), dbName = `workflow_crash_${runId.replaceAll('-', '')}`, tenantId = `fixture-${runId}`;
    const receipt = path.join(__dirname, `provider-worker-crash-native-${new Date().toISOString().replaceAll(':', '-')}-${runId}.json`);
    const proof = { status: 'running', dbName, tenantId, checks: [], limitations: ['Synthetic source/provider configuration; native outbox enqueue and actual child-process worker claim commit to real Mongo.', 'Only the child created by this runner is terminated after verified IPC PID/job ID. Native default 30-second lease expires using real wall time; no Date override, seeded success, manual adapter restoration or external send.', 'Crash occurs after claim and before provider I/O. Existing non-idempotent policy honestly marks the abandoned claim indeterminate; it does not manufacture acceptance or blindly resend.'], sourcePins: r.hashes() };
    let conn, cold, worker, child;
    try {
      conn = await r.connection(dbName); const m = models(conn);
      await Promise.all([m.jobs.createIndexes(), m.attempts.createIndexes()]);
      const initial = new DeliveryOutboxService(m.jobs, m.attempts);
      const { record } = await initial.enqueue({ tenantId, sourceDomain: 'alerts', sourceId: `source-${runId}`, recipient: '10000000000', channel: 'whatsapp', provider: 'meta', idempotencyKey: 'synthetic-crash-input', payload: { to: '10000000000', original: 'Frozen synthetic intent' } }, new Date());
      const before = await m.jobs.findById(record._id).lean();
      assert.equal(before.status, 'queued'); assert.equal(before.attemptCount, 0);
      child = fork(__filename, ['--owned-child', dbName, String(record._id)], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
      const entered = await r.deadline(new Promise((resolve, reject) => {
        child.once('error', reject); child.once('exit', () => reject(Error('Owned child exited before claim')));
        child.on('message', message => message.stage === 'child-error' ? reject(Error(message.error.message)) : message.stage === 'actual-native-claim-committed' && resolve(message));
      }), 'actual_child_claim', 15000);
      assert.equal(entered.physicalCalls, 0); assert.equal(entered.pid, child.pid); assert.equal(entered.jobId, String(record._id));
      const claimed = await m.jobs.findById(record._id).lean();
      assert.equal(claimed.status, 'sending'); assert.equal(claimed.providerAcceptanceState, 'pending'); assert.equal(claimed.attemptCount, 1);
      const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
      assert.equal(child.kill('SIGTERM'), true); proof.ownedChildExit = await r.deadline(exited, 'owned_child_exit', 5000);
      proof.ownedChildPid = entered.pid; proof.claimLeaseMs = claimed.claimExpiresAt.getTime() - claimed.claimedAt.getTime();
      assert.equal(proof.claimLeaseMs, 30000);
      cold = await r.connection(dbName); const cm = models(cold);
      worker = new DeliveryOutboxService(cm.jobs, cm.attempts); new NotificationService(config('aisensy'), worker); worker.onModuleInit();
      const end = Date.now() + 68000; let recovered;
      while (Date.now() < end) { recovered = await cm.jobs.findById(record._id).lean(); if (recovered.status === 'retry_dead') break; await new Promise(resolve => setTimeout(resolve, 100)); }
      assert.equal(recovered.status, 'retry_dead'); assert.equal(recovered.providerAcceptanceState, 'indeterminate');
      assert.equal(recovered.payload, undefined, 'Native terminal privacy policy removes private payload');
      for (const field of ['provider', 'sourceId', 'recipientHash', 'idempotencyKey', 'providerRequestKey', 'payloadSummary']) assert.deepEqual(recovered[field], before[field]);
      assert.equal(await cm.jobs.countDocuments({ tenantId }), 1); assert.equal(recovered.attemptCount, 1); assert.equal(physicalCalls, 0);
      assert.ok(Date.now() >= claimed.claimExpiresAt.getTime());
      proof.checks.push({ name: 'Real worker termination after native claim, cold provider switch and actual lease expiry preserve one honest indeterminate intent without a send', status: 'pass', defaultLeaseMs: proof.claimLeaseMs, physicalCalls, nativeJobs: 1, attemptCount: 1 });
      proof.status = 'passed';
    } catch (error) { proof.status = 'failed'; proof.error = r.safeError(error); process.exitCode = 1; }
    finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      worker?.onModuleDestroy(); if (cold) await cold.close(); if (conn) await conn.close();
      proof.sourcePinsUnchanged = Object.entries(proof.sourcePins).every(([file, value]) => hash(path.join(r.root, file)) === value);
      assert.ok(proof.sourcePinsUnchanged); proof.resourcesClosed = true; proof.driverSha256 = hash(__filename);
      fs.writeFileSync(receipt, JSON.stringify(proof, null, 2)); console.log(JSON.stringify({ receipt, status: proof.status, checks: proof.checks, error: proof.error, resourcesClosed: true }));
    }
  })().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
}
