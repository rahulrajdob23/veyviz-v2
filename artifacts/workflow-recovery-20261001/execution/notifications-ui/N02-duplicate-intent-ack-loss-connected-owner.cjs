// N02 duplicate-intent extension: actual NotificationService/DeliveryOutbox, loopback-only provider.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose');
const { ConfigService } = require('@nestjs/config');
const root = process.cwd();
const dir = __dirname;
const load = (service, file) => require(path.join(root, 'services', service, 'dist', file));
const { DeliveryOutboxService } = load('alerts', 'services/delivery-outbox.service');
const { NotificationService } = load('alerts', 'notification.service');
const { DeliveryJobEntity, DeliveryJobSchema } = load('alerts', 'models/delivery-job.model');
const { DeliveryAttemptEntity, DeliveryAttemptSchema } = load('alerts', 'models/delivery-attempt.model');
const bounded = async (name, promise, ms = 15000) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${name} deadline`)), ms); })]); }
  finally { clearTimeout(timer); }
};
const hash = value => createHash('sha256').update(value).digest('hex');
const hashFile = file => hash(fs.readFileSync(file));
const safeHash = value => hash(String(value));
const relevant = [
  'services/alerts/src/notification.service.ts',
  'services/alerts/dist/notification.service.js',
  'services/alerts/src/services/delivery-outbox.service.ts',
  'services/alerts/dist/services/delivery-outbox.service.js',
  'services/alerts/src/models/delivery-job.model.ts',
  'services/alerts/dist/models/delivery-job.model.js',
  'services/alerts/src/models/delivery-attempt.model.ts',
  'services/alerts/dist/models/delivery-attempt.model.js',
  'libs/shared/src/domain/delivery-outbox.ts',
  'libs/shared/dist/domain/delivery-outbox.js',
];
const fingerprints = () => Object.fromEntries(relevant.map(file => [file, hashFile(path.join(root, file))]));
const loadedModules = () => Object.keys(require.cache)
  .filter(file => file.includes(`${path.sep}services${path.sep}alerts${path.sep}dist${path.sep}`) || file.includes(`${path.sep}libs${path.sep}shared${path.sep}dist${path.sep}`))
  .map(file => path.relative(root, file).replaceAll(path.sep, '/')).sort();
const loadedModuleDigest = modules => hash(JSON.stringify(modules.map(file => [file, hashFile(path.join(root, file))])));
const connect = dbName => mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
const waitUnknown = async (outbox, jobs, tenantId, sourceId) => {
  for (let i = 0; i < 300; i++) {
    const row = await jobs.findOne({ tenantId, sourceId }).lean();
    if (row?.status === 'retry_dead' && row.providerAcceptanceState === 'indeterminate' && !outbox.draining && !outbox.drainRequested) return row;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Lost-ACK intent did not reach durable unknown state within 7.5 seconds');
};
async function main() {
  const runId = randomUUID().replaceAll('-', '');
  const tenantId = `n02-${runId.slice(0, 20)}`;
  const sourceId = `duplicate-intent-${runId}`;
  const dbName = `n02_dup_${runId}`;
  const proofPath = path.join(dir, `N02-duplicate-intent-owner-${new Date().toISOString().replaceAll(':', '-')}-${runId}.json`);
  const proof = {
    completed: false,
    runId,
    tenantId,
    sourceId,
    dbName,
    output: path.relative(root, proofPath).replaceAll(path.sep, '/'),
    scenario: 'same actual alert event notified twice; local provider accepts request body then drops its ACK; cold owner re-notifies and retries same intent',
    stage: 'preflight',
    checks: [],
    receiver: { bind: '127.0.0.1', acceptedEffects: 0, requestBodyHashes: [] },
    productResponsesFulfilled: false,
    providerDeduplication: 'AiSensy adapter exposes send(payload) only; no provider idempotency/reconciliation method is registered. The persisted request key is recorded but not transmitted as an idempotency contract. Exact-once physical delivery outside this single loopback run is not claimed.',
    limitations: ['Actual compiled NotificationService, DeliveryOutbox and Mongo models; one synthetic local alert and recipient only.', 'Provider transport is a capped loopback HTTP sink; no external provider, inbox, callback, deployment, browser, or staging proof.', 'Unknown acceptance blocks application retry; absence of a second observed local request does not establish provider-side exactly-once semantics.'],
  };
  const save = () => fs.writeFileSync(proofPath, `${JSON.stringify(proof, null, 2)}\n`, { flag: 'w' });
  const initialModules = loadedModules();
  const initialModuleDigest = loadedModuleDigest(initialModules);
  proof.currentLoadedModuleCount = initialModules.length;
  proof.currentLoadedModuleDigest = initialModuleDigest;
  proof.relevantSourceDistSha256 = fingerprints();
  save();
  let connection, coldConnection, receiver, outbox, coldOutbox;
  try {
    connection = await connect(dbName);
    const hello = await connection.db.admin().command({ hello: 1 });
    assert.equal(hello.setName, 'workflowRecoveryLocal');
    assert.equal(hello.isWritablePrimary, true);
    const jobs = connection.model(DeliveryJobEntity.name, DeliveryJobSchema);
    const attempts = connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema);
    await Promise.all([jobs.init(), attempts.init()]);
    outbox = new DeliveryOutboxService(jobs, attempts);
    let acceptCount = 0;
    receiver = http.createServer((request, response) => {
      request.resume();
      request.on('end', () => {
        acceptCount += 1;
        proof.receiver.acceptedEffects = acceptCount;
        proof.receiver.requestBodyHashes.push(hash(request.rawHeaders.join('\n') + '\n' + (request.headers['content-length'] ?? '') + '\n' + request.method + '\n' + request.url));
        save();
        if (acceptCount === 1) {
          // Sink has consumed the full request; lose only its acknowledgement.
          request.socket.destroy();
          return;
        }
        response.statusCode = 503;
        response.end();
      });
    });
    await new Promise((resolve, reject) => { receiver.once('error', reject); receiver.listen(0, '127.0.0.1', resolve); });
    assert.equal(receiver.address().address, '127.0.0.1');
    const providerUrl = `http://127.0.0.1:${receiver.address().port}/accept`;
    assert.equal(new URL(providerUrl).hostname, '127.0.0.1');
    const config = new ConfigService({
      ALERTS_WHATSAPP_PROVIDER: 'aisensy',
      ALERTS_EMAIL_ENABLED: 'false',
      ALERTS_TWILIO_ENABLED: 'false',
      AISENSY_DRY_RUN: 'false',
      AISENSY_API_CAMPAIGN_KEY: 'synthetic-local-only',
      AISENSY_API_BASE_URL: providerUrl,
      AISENSY_API_CAMPAIGN: 'synthetic-local-only',
      AISENSY_API_REQUEST_TIMEOUT_MS: '1000',
    });
    const notification = new NotificationService(config, outbox);
    const alert = {
      id: sourceId,
      tenantId,
      deviceId: `camera-${runId}`,
      type: 'delivery_test',
      category: 'operational',
      severity: 'high',
      level: 'warning',
      message: 'Synthetic duplicate intent test',
      notifications: { whatsapp: ['+10000000000'], email: [] },
      payload: {},
      createdAt: new Date().toISOString(),
    };
    proof.stage = 'duplicate enqueue + lost provider ACK';
    save();
    await Promise.all([notification.notify(alert), notification.notify(alert)]);
    const firstRow = await waitUnknown(outbox, jobs, tenantId, sourceId);
    assert.equal(acceptCount, 1);
    assert.equal(firstRow.status, 'retry_dead');
    assert.equal(firstRow.providerAcceptanceState, 'indeterminate');
    assert.equal((await outbox.listForTenant({ tenantId, sourceDomain: 'alerts', sourceId })).length, 1);
    const firstAttemptCount = await attempts.countDocuments({ tenantId });
    assert.equal(firstAttemptCount, 1);
    proof.checks.push({ name: 'same concurrent alert intent deduplicates to one durable job', passed: true, result: { jobId: String(firstRow._id), acceptedLoopbackEffects: acceptCount, attempts: firstAttemptCount } });
    proof.firstOwner = { jobId: String(firstRow._id), idempotencyKeyHash: safeHash(firstRow.idempotencyKey), providerRequestKeyHash: safeHash(firstRow.providerRequestKey), status: firstRow.status, providerAcceptanceState: firstRow.providerAcceptanceState, customerState: (await outbox.listForTenant({ tenantId, sourceId }))[0].state, attemptCount: firstRow.attemptCount };
    outbox.onModuleDestroy();
    outbox = undefined;
    proof.stage = 'cold owner re-enqueue and retry';
    save();
    coldOutbox = new DeliveryOutboxService(jobs, attempts);
    const coldNotification = new NotificationService(config, coldOutbox);
    await coldNotification.notify(alert);
    const coldRows = await coldOutbox.listForTenant({ tenantId, sourceDomain: 'alerts', sourceId });
    assert.equal(coldRows.length, 1);
    assert.equal(coldRows[0].state, 'unknown');
    assert.equal(coldRows[0].status, 'retry_dead');
    assert.equal(coldRows[0].providerAcceptanceState, 'indeterminate');
    await coldOutbox.retryForTenant({ tenantId, sourceDomain: 'alerts', sourceId });
    await coldOutbox.processDueJobs(new Date(Date.now() + 60 * 60 * 1000));
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(acceptCount, 1);
    assert.equal(await jobs.countDocuments({ tenantId }), 1);
    assert.equal(await attempts.countDocuments({ tenantId }), 1);
    proof.checks.push({ name: 'cold same-intent enqueue and retry preserve unknown without second send', passed: true, result: { jobId: String(firstRow._id), state: coldRows[0].state, providerAcceptanceState: coldRows[0].providerAcceptanceState, acceptedLoopbackEffects: acceptCount } });
    proof.coldOwner = { jobId: String(coldRows[0].id), state: coldRows[0].state, status: coldRows[0].status, providerAcceptanceState: coldRows[0].providerAcceptanceState, secondSend: false };
    proof.currentCountsBeforeColdRead = { jobs: await jobs.countDocuments({ tenantId }), attempts: await attempts.countDocuments({ tenantId }), acceptedLoopbackEffects: acceptCount };
    proof.stage = 'closing owners before independent reader';
    save();
  } catch (error) {
    proof.failure = { name: error.name, message: String(error.message ?? '').slice(0, 180), frames: String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line)).slice(0, 5) };
    process.exitCode = 1;
  } finally {
    try { outbox?.onModuleDestroy(); coldOutbox?.onModuleDestroy(); } catch { process.exitCode = 1; }
    if (receiver) {
      receiver.closeAllConnections?.();
      await new Promise(resolve => receiver.close(() => resolve()));
    }
    await coldConnection?.close().catch(() => { process.exitCode = 1; });
    await connection?.close().catch(() => { process.exitCode = 1; });
    const finalModules = loadedModules();
    proof.loadedModulesUnchanged = initialModuleDigest === loadedModuleDigest(finalModules) && JSON.stringify(initialModules) === JSON.stringify(finalModules);
    proof.finalLoadedModuleCount = finalModules.length;
    proof.finalLoadedModuleDigest = loadedModuleDigest(finalModules);
    proof.finalRelevantSourceDistSha256 = fingerprints();
    proof.sourceDistUnchanged = JSON.stringify(proof.relevantSourceDistSha256) === JSON.stringify(proof.finalRelevantSourceDistSha256);
    proof.finishedAt = new Date().toISOString();
    proof.completed = !proof.failure && proof.checks.length === 2 && proof.loadedModulesUnchanged && proof.sourceDistUnchanged;
    proof.stage = 'closed';
    save();
  }
  if (proof.completed) console.log(JSON.stringify({ completed: true, receipt: proof.output, dbName, checks: proof.checks.length, acceptedEffects: proof.receiver.acceptedEffects, sourceDistUnchanged: proof.sourceDistUnchanged, loadedModulesUnchanged: proof.loadedModulesUnchanged }));
  else { console.error(JSON.stringify({ completed: false, receipt: proof.output, stage: proof.stage, failure: proof.failure ?? null })); process.exitCode = 1; }
}
main().catch(error => { console.error(JSON.stringify({ fatal: error.name, message: String(error.message ?? '').slice(0, 180) })); process.exitCode = 1; });
