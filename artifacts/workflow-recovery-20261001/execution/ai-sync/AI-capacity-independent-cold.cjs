'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto'), { Pool } = require('pg');
async function main() {
  const source = path.resolve(process.argv[2]); assert.equal(path.dirname(source), __dirname);
  const before = JSON.parse(fs.readFileSync(source, 'utf8'));
  assert.equal(before.status, 'passed'); assert.equal(before.cleanupErrors.length, 0);
  assert(/^wake_[a-f0-9]{32}$/.test(before.database));
  const pool = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: before.database, connectionTimeoutMillis: 5000 });
  const result = { runId: before.runId, sourceReceipt: path.basename(source), capturedAt: new Date().toISOString(), checks: [] };
  try {
    await pool.query('BEGIN READ ONLY');
    for (const [key, table, order] of [['jobs','forensics_ai_jobs','job_id'], ['searches','forensics_searches','search_id'],
      ['tasks','forensics_search_tasks','task_id'], ['notices','forensics_ai_notices','notice_id'], ['results','forensics_results','result_row_id']]) {
      const rows = (await pool.query(`SELECT * FROM ${table} WHERE tenant_id=$1 ORDER BY ${order}`, [before.tenantId])).rows;
      assert.deepEqual({ count: rows.length, sha256: createHash('sha256').update(JSON.stringify(rows)).digest('hex') }, before.capacityCold[key]);
      result.checks.push({ dataset: key, passed: true, count: rows.length });
    }
    await pool.query('COMMIT'); result.status = 'passed';
  } catch (error) { result.status = 'failed'; result.error = { name: error.name, code: error.code }; process.exitCode = 1; }
  finally { await pool.end(); result.closedAt = new Date().toISOString(); }
  const output = path.join(__dirname, `AI-capacity-independent-cold-${result.capturedAt.replaceAll(':','-')}-${before.runId}.json`);
  fs.writeFileSync(output, JSON.stringify(result,null,2)+'\n'); console.log(JSON.stringify({output,status:result.status,checks:result.checks.length}));
}
main().catch(error => { console.error(error.name); process.exitCode=1; });
