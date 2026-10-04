'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{Pool}=require('pg');
const input=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../../..');
assert.equal(path.dirname(input),__dirname);assert(path.basename(input).startsWith('F06-callback-context-native-'));
const before=JSON.parse(fs.readFileSync(input,'utf8'));assert(['passed','reproduced_gap'].includes(before.status));assert.equal(before.cleanupErrors.length,0);
assert(/^f06_[a-f0-9]{32}$/.test(before.database));const sha=b=>createHash('sha256').update(b).digest('hex');
const result={runId:before.runId,sourceReceipt:path.basename(input),capturedAt:new Date().toISOString(),checks:[]};
(async()=>{const pool=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:before.database,connectionTimeoutMillis:5000});
try{for(const[source,pair]of Object.entries(before.sourceDistAfter)){assert.equal(sha(fs.readFileSync(path.join(root,source))),pair.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,pair.dist))),pair.distSha256);}
result.checks.push({name:'exact native source/dist custody',passed:true,pairs:Object.keys(before.sourceDistAfter).length});
await pool.query('BEGIN READ ONLY');for(const[key,table,order]of [['searches','forensics_searches','search_id'],['tasks','forensics_search_tasks','task_id'],['results','forensics_results','result_row_id'],['callbacks','forensics_callback_events','event_id'],['audit','forensics_audit_events','audit_id']]){
const rows=(await pool.query(`SELECT * FROM ${table} WHERE tenant_id=$1 ORDER BY ${order}`,[before.tenantId])).rows;
assert.deepEqual({count:rows.length,sha256:sha(JSON.stringify(rows))},before.cold[key]);result.checks.push({dataset:key,passed:true,count:rows.length});}
await pool.query('COMMIT');result.status='passed';}
catch(error){result.status='failed';result.error={name:error.name,code:error.code};process.exitCode=1;}
finally{await pool.end();result.closedAt=new Date().toISOString();const output=path.join(__dirname,`F06-callback-context-independent-cold-${result.capturedAt.replaceAll(':','-')}-${before.runId}.json`);fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({output,status:result.status,checks:result.checks.length}));}})();
