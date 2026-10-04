// Independent fresh-process whole Mongo read for an N02 duplicate-intent receipt.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const root = process.cwd();
const hash = value => createHash('sha256').update(value).digest('hex');
const hashFile = file => hash(fs.readFileSync(path.join(root, file)));
const relevant = [
  'services/alerts/src/notification.service.ts', 'services/alerts/dist/notification.service.js',
  'services/alerts/src/services/delivery-outbox.service.ts', 'services/alerts/dist/services/delivery-outbox.service.js',
  'services/alerts/src/models/delivery-job.model.ts', 'services/alerts/dist/models/delivery-job.model.js',
  'services/alerts/src/models/delivery-attempt.model.ts', 'services/alerts/dist/models/delivery-attempt.model.js',
  'libs/shared/src/domain/delivery-outbox.ts', 'libs/shared/dist/domain/delivery-outbox.js',
];
async function main() {
  const input = process.argv[2];
  if (!input) throw new Error('Pass the retained N02 owner receipt path');
  const receiptPath = path.resolve(input);
  const owner = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  assert.equal(owner.completed, true);
  const proofPath = path.join(path.dirname(receiptPath), `N02-duplicate-intent-independent-cold-${owner.runId}.json`);
  const proof = { completed: false, runId: owner.runId, tenantId: owner.tenantId, sourceId: owner.sourceId, dbName: owner.dbName, ownerReceipt: path.relative(root, receiptPath).replaceAll(path.sep, '/'), independentProcess: true, stage: 'fresh Mongo connection' };
  let connection;
  try {
    connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: owner.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
    const hello = await connection.db.admin().command({ hello: 1 });
    assert.equal(hello.setName, 'workflowRecoveryLocal');
    assert.equal(hello.isWritablePrimary, true);
    const jobs = await connection.collection('notification_delivery_jobs').find({ tenantId: owner.tenantId, sourceId: owner.sourceId }).sort({ _id: 1 }).toArray();
    const attempts = await connection.collection('notification_delivery_attempts').find({ tenantId: owner.tenantId, sourceId: owner.sourceId }).sort({ attemptNumber: 1, _id: 1 }).toArray();
    assert.equal(jobs.length, 1);
    assert.equal(attempts.length, 1);
    const job = jobs[0], attempt = attempts[0];
    assert.equal(String(job._id), owner.firstOwner.jobId);
    assert.equal(String(attempt.deliveryJobId), owner.firstOwner.jobId);
    assert.equal(job.status, 'retry_dead');
    assert.equal(job.providerAcceptanceState, 'indeterminate');
    assert.equal(attempt.providerAcceptanceState, 'indeterminate');
    assert.equal(job.attemptCount, 1);
    assert.equal(attempt.attemptNumber, 1);
    assert.equal(hash(String(job.idempotencyKey)), owner.firstOwner.idempotencyKeyHash);
    assert.equal(hash(String(job.providerRequestKey)), owner.firstOwner.providerRequestKeyHash);
    const wholeJobHash = hash(JSON.stringify(job));
    const wholeAttemptHash = hash(JSON.stringify(attempt));
    proof.wholeColdRows = {
      jobs: jobs.length,
      attempts: attempts.length,
      job: { id: String(job._id), sourceId: job.sourceId, sourceDomain: job.sourceDomain, channel: job.channel, provider: job.provider, status: job.status, providerAcceptanceState: job.providerAcceptanceState, attemptCount: job.attemptCount, idempotencyKeyHash: hash(String(job.idempotencyKey)), providerRequestKeyHash: hash(String(job.providerRequestKey)), rawWholeDocumentSha256: wholeJobHash },
      attempt: { deliveryJobId: String(attempt.deliveryJobId), attemptNumber: attempt.attemptNumber, status: attempt.status, providerAcceptanceState: attempt.providerAcceptanceState, rawWholeDocumentSha256: wholeAttemptHash },
      totalForIntent: { jobs: jobs.length, attempts: attempts.length },
    };
    proof.requestEffectAccounting = { acceptedLoopbackEffectsFromOwnerReceipt: owner.receiver.acceptedEffects, receiptFieldCorrection: 'owner receipt requestBodyHashes are request-metadata hashes, not body hashes; no payload-hash claim is made here.' };
    proof.relevantSourceDistSha256 = Object.fromEntries(relevant.map(file => [file, hashFile(file)]));
    assert.deepEqual(proof.relevantSourceDistSha256, owner.finalRelevantSourceDistSha256);
    proof.sourceDistMatchesOwnerReceipt = true;
    proof.finishedAt = new Date().toISOString();
    proof.completed = true;
    proof.stage = 'closed';
  } catch (error) {
    proof.failure = { name: error.name, message: String(error.message ?? '').slice(0, 180), frames: String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line)).slice(0, 5) };
    process.exitCode = 1;
  } finally {
    await connection?.close().catch(() => { process.exitCode = 1; });
    proof.finishedAt ??= new Date().toISOString();
    fs.writeFileSync(proofPath, `${JSON.stringify(proof, null, 2)}\n`, { flag: 'wx' });
  }
  if (proof.completed) console.log(JSON.stringify({ completed: true, receipt: path.relative(root, proofPath).replaceAll(path.sep, '/'), jobs: proof.wholeColdRows.jobs, attempts: proof.wholeColdRows.attempts, sourceDistMatchesOwnerReceipt: proof.sourceDistMatchesOwnerReceipt }));
  else { console.error(JSON.stringify({ completed: false, receipt: path.relative(root, proofPath).replaceAll(path.sep, '/'), failure: proof.failure ?? null })); process.exitCode = 1; }
}
main().catch(error => { console.error(JSON.stringify({ fatal: error.name, message: String(error.message ?? '').slice(0, 180) })); process.exitCode = 1; });
