'use strict';
// Read only the retained failed N05 UUID dataset, never callbacks or provider sends.
const assert = require('node:assert/strict'), { createHash } = require('node:crypto');
const r = require('../lpr-effects/runtime.cjs');
const { DeliveryJobSchema } = r.product('alerts', 'models/delivery-job.model');
const { DeliveryAttemptSchema } = r.product('alerts', 'models/delivery-attempt.model');
const { DeliveryOutboxService } = r.product('alerts', 'services/delivery-outbox.service');
const name = 'N05-meta-callback-connected-owner-2026-10-02T23-54-42.851Z-079a5d8b-4773-4f0d-a2be-133e48bcecda.json';
const original = JSON.parse(r.fs.readFileSync(r.path.join(__dirname, name)));
assert.match(original.dbName, /^n05_meta_[a-f0-9]{32}$/);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function main() {
  let conn, owner;
  try {
    conn = await r.connection(original.dbName);
    const jobs = conn.model('N05PostFailureJob', DeliveryJobSchema), attempts = conn.model('N05PostFailureAttempt', DeliveryAttemptSchema);
    owner = new DeliveryOutboxService(jobs, attempts);
    const before = { jobs: await jobs.find().sort({ _id: 1 }).lean(), attempts: await attempts.find().sort({ _id: 1 }).lean() };
    const observed = original.checks.find(c => c.name === 'Mixed batch raw observation before final oracle').actual;
    assert.equal(hash(before), observed.afterSha); assert.equal(before.jobs.length, 2); assert.equal(before.attempts.length, 2);
    const rows = await Promise.all([
      owner.listForTenant({ tenantId: original.tenantId, sourceId: 'forward-transitions' }),
      owner.listForTenant({ tenantId: original.tenantId + '-other', sourceId: 'failure-recovery' }),
    ]);
    assert.equal(rows[0][0].state, 'read'); assert.equal(rows[1][0].state, 'delivered');
    const after = { jobs: await jobs.find().sort({ _id: 1 }).lean(), attempts: await attempts.find().sort({ _id: 1 }).lean() };
    assert.deepEqual(after, before);
    const proof = { status: 'confirmed_partial_write_readonly', originalReceipt: name, originalReceiptSha: createHash('sha256').update(r.fs.readFileSync(r.path.join(__dirname, name))).digest('hex'), dbName: original.dbName,
      jobs: 2, attempts: 2, rejectedBatchStatus: observed.status, A: 'read', B: 'delivered', rawAfterSha: hash(after), readDidNotMutate: true,
      recordedPrivacyChecks: original.logProof, noCallbackOrProviderInvoked: true, capturedAt: new Date().toISOString() };
    const file = 'N05-meta-callback-postfailure-cold-' + proof.capturedAt.replaceAll(':', '-') + '.json';
    r.fs.writeFileSync(r.path.join(__dirname, file), JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' }); console.log(JSON.stringify({ file, ...proof }));
  } finally { await owner?.onModuleDestroy(); await conn?.close(); }
}
main().catch(e => { console.error(r.safeError(e)); process.exitCode = 1; });
