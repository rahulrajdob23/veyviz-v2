// Read-only native PostgreSQL/Forensics owner diagnosis; no fixture or product writes.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
require('reflect-metadata');
const root = path.resolve(__dirname, '../../../..');
const { ForensicsStore } = require(path.join(root, 'services/forensics/dist/services/forensics.store.js'));
const sha = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const prefix = `f04-current-predecessor-order-after-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}`;
const receipt = { status: 'started', driverHash: sha(fs.readFileSync(__filename)), sourceHash: sha(fs.readFileSync(path.join(root, 'services/forensics/src/services/forensics.store.ts'))), distHash: sha(fs.readFileSync(path.join(root, 'services/forensics/dist/services/forensics.store.js'))), fixtures: [], limits: ['Existing retained synthetic fixtures only; READ ONLY transactions and session-local query planner settings', 'Native actual getSearch output unchanged; exact whole-record equality and independent task-ID keyed semantic equality both retained', 'Planner variants diagnose under-specified ordering, not a production planner-frequency claim'] };
const fixtures = [
  { database: 'workflow_forensics_d5ba6ad47f1246d28e2dab71b458c3f9', searchId: 'baddeb63-ca11-4a59-ad64-e73bdb90faf8', prior: 'failed-final-predecessor-equality' },
  { database: 'workflow_forensics_c92079b605444fbf9eefb28706fbb963', searchId: '838fd217-ec20-4836-8751-414f758f3715', prior: 'passed-final-predecessor-equality' },
];
const modes = [
  { name: 'default', settings: [] },
  { name: 'sequential', settings: ['SET LOCAL enable_indexscan=off', 'SET LOCAL enable_bitmapscan=off'] },
  { name: 'index', settings: ['SET LOCAL enable_seqscan=off', 'SET LOCAL enable_bitmapscan=off'] },
  { name: 'bitmap', settings: ['SET LOCAL enable_seqscan=off', 'SET LOCAL enable_indexscan=off'] },
];
async function rawState(client, searchId) {
  const result = {};
  for (const table of ['forensics_searches', 'forensics_search_tasks', 'forensics_callback_events', 'forensics_results', 'forensics_audit_entries']) {
    const rows = await client.query(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE tenant_id=$1 AND search_id=$2 ORDER BY to_jsonb(t)::text`, ['tenant-a', searchId]);
    result[table] = { count: rows.rows.length, hash: sha(rows.rows) };
  }
  return result;
}
async function main() {
  assert.equal(receipt.sourceHash, '9ce5c2656a7f35e9a5eb13865d58b4093d5fb2af2948c6a59f9543a1d0fa7815');
  assert.ok(fs.statSync(path.join(root, 'services/forensics/dist/services/forensics.store.js')).mtimeMs >= fs.statSync(path.join(root, 'services/forensics/src/services/forensics.store.ts')).mtimeMs, 'fresh native Forensics build required');
  for (const fixture of fixtures) {
    const pool = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: fixture.database, connectionTimeoutMillis: 5000, statement_timeout: 8000 });
    const client = await pool.connect();
    const observation = { ...fixture, modes: [] }; receipt.fixtures.push(observation);
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      observation.before = await rawState(client, fixture.searchId);
      observation.timestamps = (await client.query('SELECT task_id,submitted_at,created_at FROM forensics_search_tasks WHERE tenant_id=$1 AND search_id=$2 ORDER BY task_id', ['tenant-a', fixture.searchId])).rows;
      observation.indexes = (await client.query("SELECT indexname,indexdef FROM pg_indexes WHERE tablename='forensics_search_tasks' ORDER BY indexname")).rows;
      const store = new ForensicsStore({ withClient: run => run(client) });
      let original;
      for (const mode of modes) {
        await client.query('SET LOCAL enable_seqscan=on'); await client.query('SET LOCAL enable_indexscan=on'); await client.query('SET LOCAL enable_bitmapscan=on');
        for (const sql of mode.settings) await client.query(sql);
        const record = await store.getSearch('tenant-a', fixture.searchId);
        assert.ok(record);
        if (!original) original = record;
        let wholeEqual = true; try { assert.deepEqual(record, original); } catch { wholeEqual = false; }
        const semantic = { ...record, tasks: [...record.tasks].sort((a,b) => a.taskId.localeCompare(b.taskId)) };
        const plan = await client.query('EXPLAIN (FORMAT JSON) SELECT task_json AS payload_json FROM forensics_search_tasks WHERE tenant_id=$1 AND search_id=$2 ORDER BY submitted_at ASC, created_at ASC, task_id ASC', ['tenant-a', fixture.searchId]);
        observation.modes.push({ mode: mode.name, wholeEqual, wholeHash: sha(record), semanticHash: sha(semantic), taskOrder: record.tasks.map(x=>x.taskId), tasks: record.tasks.map(x=>({ taskId:x.taskId, personId:x.personId, status:x.status, taskHash:sha(x) })), callbackHash: sha(record.callbackHistory), sourceHash:sha(record.source), resultsHash:sha(record.results), plan:plan.rows[0]['QUERY PLAN'] });
      }
      observation.after = await rawState(client, fixture.searchId);
      assert.deepEqual(observation.after, observation.before);
      observation.rawRowsUnchanged = true;
      observation.semanticHashes = [...new Set(observation.modes.map(x=>x.semanticHash))];
      observation.orders = [...new Set(observation.modes.map(x=>JSON.stringify(x.taskOrder)))];
      observation.orderOnlyDiscrepancy = observation.orders.length > 1 && observation.semanticHashes.length === 1;
      assert.equal(observation.orders.length, 1, 'task order remains identical across native planner variants');
      assert.equal(observation.semanticHashes.length, 1);
      assert.ok(observation.modes.every(mode => mode.wholeEqual), 'original whole-record oracle remains exact across all native reads');
      await client.query('ROLLBACK');
    } finally { client.release(); await pool.end(); }
  }
  receipt.status = 'completed';
  assert.equal(sha(fs.readFileSync(path.join(root, 'services/forensics/src/services/forensics.store.ts'))), receipt.sourceHash);
  assert.equal(sha(fs.readFileSync(path.join(root, 'services/forensics/dist/services/forensics.store.js'))), receipt.distHash);
}
main().catch(error => { receipt.status='failed'; receipt.error={name:error.name,message:String(error.message).slice(0,350)}; process.exitCode=1; }).finally(()=> {
  receipt.capturedAt=new Date().toISOString(); fs.writeFileSync(path.join(__dirname,prefix+'.json'),JSON.stringify(receipt,null,2));
  console.log(JSON.stringify({receipt:prefix+'.json',status:receipt.status,fixtures:receipt.fixtures.map(x=>({prior:x.prior,orders:x.orders?.length,semanticHashes:x.semanticHashes?.length,rawRowsUnchanged:x.rawRowsUnchanged,orderOnlyDiscrepancy:x.orderOnlyDiscrepancy})),error:receipt.error}));
});
