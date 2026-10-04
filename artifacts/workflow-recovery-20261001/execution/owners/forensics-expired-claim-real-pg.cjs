// Actual PostgreSQL outbox claim crash seam. UUID fixtures retained; no AI result adapter.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
require('reflect-metadata');
process.env.NODE_ENV = 'test';
const load = file => require(path.resolve('services/forensics/dist', file));
const { ForensicsDbService } = load('persistence/forensics-db.service');
const { ForensicsStore } = load('services/forensics.store');
const { ForensicsDispatchOutboxStore } = load('orchestrator/forensics-outbox.store');
const { ForensicsDispatchWorker } = load('workers/forensics-dispatch.worker');

async function main() {
  const dbName = `workflow_forensics_claim_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: 'workflow_forensics_root' });
  try { await admin.query(`CREATE DATABASE ${dbName}`); } finally { await admin.end(); }
  Object.assign(process.env, { FORENSICS_DB_HOST: '127.0.0.1', FORENSICS_DB_PORT: '51470',
    FORENSICS_DB_NAME: dbName, FORENSICS_DB_USER: 'workflow_forensics', FORENSICS_DB_SSLMODE: 'disable',
    FORENSICS_RUN_MIGRATIONS: 'true', FORENSICS_DISPATCH_LEASE_MS: '30000' });
  const db = new ForensicsDbService(); await db.onModuleInit();
  let restartedDb;
  try {
    const store = new ForensicsStore(db), outbox = new ForensicsDispatchOutboxStore(db, store);
    const searchId = randomUUID(), taskId = randomUUID(), now = new Date().toISOString();
    const person = { personId: 'synthetic-person', personName: 'Synthetic claim fixture', faceUrl: 'https://fixture.example.test/face.jpg' };
    const source = { type: 'recording', recordingId: 'synthetic-recording', cameraId: 'synthetic-camera', url: 'https://fixture.example.test/clip.mp4' };
    await outbox.persistSearchAndDispatches({ id: searchId, tenantId: 'synthetic-tenant', status: 'queued', createdAt: now, updatedAt: now,
      source, people: [person], tasks: [{ taskId, personId: person.personId, personName: person.personName, status: 'queued',
        internalStatus: 'dispatch_pending', submittedAt: now, updatedAt: now, results: [] }], results: [], errors: [] },
    [{ target: 'processor', searchId, taskId, tenantId: 'synthetic-tenant', person, source, callbackUrl: 'https://fixture.example.test/ingest-api/api/forensics/callbacks/search-results' }]);
    const first = await outbox.claimDueDispatches(1, ['processor']); assert.equal(first.length, 1);
    assert.equal((await outbox.claimDueDispatches(1, ['processor'])).length, 0, 'Active claim must remain exclusive');
    // Test-only clock seam: represent crashed process whose persisted lease has elapsed.
    await db.query("UPDATE forensics_dispatch_attempts SET lease_until=NOW()-INTERVAL '1 second', next_attempt_at=NOW()-INTERVAL '1 second' WHERE outbox_id=$1", [first[0].id]);
    await db.onModuleDestroy();
    restartedDb = new ForensicsDbService(); await restartedDb.onModuleInit();
    const restarted = new ForensicsDispatchOutboxStore(restartedDb, new ForensicsStore(restartedDb));
    const claimed = await restarted.claimDueDispatches(1, ['processor']);
    const row = (await restartedDb.query('SELECT status,attempt_count,lease_until,next_attempt_at FROM forensics_dispatch_attempts WHERE outbox_id=$1', [first[0].id])).rows[0];
    const receipt = { status: claimed.length === 1 ? 'passed' : 'reproduced_failure', dbName, searchId, taskId,
      before: { status: first[0].status, attemptCount: first[0].attemptCount }, afterRestart: row, reclaimed: claimed.length,
      expected: 'Expired processing lease is reclaimed exactly once with identical outbox/search/task identity',
      scope: 'Actual Forensics migrations/store/outbox and real PostgreSQL; no dispatch or recognition claim', capturedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(__dirname, 'forensics-expired-claim-real-pg.json'), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify(receipt, null, 2));
    assert.equal(claimed.length, 1, 'Expired processing lease is stranded after owner restart');
    assert.equal(claimed[0].id, first[0].id); assert.equal(claimed[0].taskId, taskId); assert.equal(claimed[0].attemptCount, first[0].attemptCount + 1);
    assert.equal((await restarted.claimDueDispatches(1, ['processor'])).length, 0);
    for (const [operation, value] of [['markAccepted', 'stale-job'], ['markRetry', 'stale-retry'], ['markDead', 'stale-dead']]) {
      await assert.rejects(restarted[operation](first[0], value), /dispatch claim lost/);
      const unchanged = (await restartedDb.query('SELECT status,attempt_count FROM forensics_dispatch_attempts WHERE outbox_id=$1', [first[0].id])).rows[0];
      assert.deepEqual(unchanged, { status: 'processing', attempt_count: claimed[0].attemptCount });
    }
    await restarted.markAccepted(claimed[0], 'owned-current-job');
    assert.equal((await restarted.claimDueDispatches(1, ['processor'])).length, 0, 'Accepted receipt must remain terminal');
    await assert.rejects(restarted.markDead(claimed[0], 'late-current-dead'), /dispatch claim lost/);
    receipt.staleWriterRefusals = ['accepted', 'retry', 'dead', 'accepted-to-dead'];
    // Exhausted claim crash: next claim recovers responsibility, but must never dispatch again.
    await restartedDb.query("UPDATE forensics_dispatch_attempts SET status='processing', attempt_count=max_attempts, lease_until=NOW()-INTERVAL '1 second', next_attempt_at=NOW()-INTERVAL '1 second' WHERE outbox_id=$1", [first[0].id]);
    let externalSubmissions = 0;
    const config = { resolveProcessorEndpointUrl: async () => { externalSubmissions += 1; throw new Error('Must not resolve over-budget processor'); } };
    const processor = { isEnabled: () => true, submitSearchTask: async () => { externalSubmissions += 1; throw new Error('Must not submit over-budget job'); } };
    await new ForensicsDispatchWorker(restarted, config, processor, new ForensicsStore(restartedDb)).drainOnce();
    assert.equal(externalSubmissions, 0);
    const terminal = (await restartedDb.query('SELECT status,attempt_count,max_attempts FROM forensics_dispatch_attempts WHERE outbox_id=$1', [first[0].id])).rows[0];
    assert.equal(terminal.status, 'dead'); assert.equal(terminal.attempt_count, terminal.max_attempts + 1);
    const failedSearch = await new ForensicsStore(restartedDb).getSearch('synthetic-tenant', searchId);
    assert.equal(failedSearch.tasks[0].internalStatus, 'failed');
    receipt.overBudgetRecovery = { externalSubmissions, ...terminal, internalStatus: failedSearch.tasks[0].internalStatus };
    receipt.capturedAt = new Date().toISOString();
    fs.writeFileSync(path.join(__dirname, 'forensics-expired-claim-real-pg.json'), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ status: 'passed', staleWriterRefusals: receipt.staleWriterRefusals, overBudgetRecovery: receipt.overBudgetRecovery }, null, 2));
  } finally { await restartedDb?.onModuleDestroy(); await db.onModuleDestroy(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
