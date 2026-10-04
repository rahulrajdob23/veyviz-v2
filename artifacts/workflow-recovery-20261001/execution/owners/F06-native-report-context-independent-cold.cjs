'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{Pool}=require('pg'),mongoose=require('mongoose');
const input=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../../..');
assert.equal(path.dirname(input),__dirname);assert(path.basename(input).startsWith('F06-native-report-context-'));
const before=JSON.parse(fs.readFileSync(input,'utf8'));assert.equal(before.status,'passed');assert.equal(before.cleanupErrors.length,0);
assert(/^f06_[a-f0-9]{32}$/.test(before.database));assert(/^f06_context_[a-f0-9]{32}$/.test(before.reportContext.database));
const sha=b=>createHash('sha256').update(b).digest('hex');
const receipt={runId:before.runId,sourceReceipt:path.basename(input),capturedAt:new Date().toISOString(),checks:[],limits:['Fresh PostgreSQL/Mongo readers verify retained callback outcomes and frozen owner fact snapshot. No full ReportsService generation, rendered Report or browser/clip handoff claim.']};
(async()=>{let pool,connection;
try{
 for(const[source,pair]of Object.entries(before.sourceDistAfter)){assert.equal(sha(fs.readFileSync(path.join(root,source))),pair.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,pair.dist))),pair.distSha256);}
 receipt.checks.push({name:'exact native source/dist custody',passed:true,pairs:Object.keys(before.sourceDistAfter).length});
 pool=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:before.database,connectionTimeoutMillis:5000});
 await pool.query('BEGIN READ ONLY');
 for(const[key,table,order]of [['searches','forensics_searches','search_id'],['tasks','forensics_search_tasks','task_id'],['results','forensics_results','result_row_id'],['callbacks','forensics_callback_events','event_id'],['audit','forensics_audit_events','audit_id']]){
  const rows=(await pool.query(`SELECT * FROM ${table} WHERE tenant_id=$1 ORDER BY ${order}`,[before.tenantId])).rows;
  assert.deepEqual({count:rows.length,sha256:sha(JSON.stringify(rows))},before.cold[key]);receipt.checks.push({dataset:key,passed:true,count:rows.length});
 }
 await pool.query('COMMIT');
 connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/'+before.reportContext.database+'?replicaSet=workflowRecoveryLocal',{serverSelectionTimeoutMS:5000}).asPromise();
 const {ReportRunSchema}=require(path.join(root,'services/reports/dist/services/reports/src/models/report-run.model.js'));
 const {ReportSnapshotsService}=require(path.join(root,'services/reports/dist/services/reports/src/services/report-snapshots.service.js'));
 const model=connection.model('F06ReportRun',ReportRunSchema),snapshots=new ReportSnapshotsService(model);
 const saved=await snapshots.readRun(before.tenantId,before.reportContext.reportRunId);
 assert.equal(sha(JSON.stringify(saved.snapshot)),before.reportContext.frozenSha256);assert.deepEqual(saved.snapshot.siteFacts,before.reportContext.siteFacts);
 assert.equal(await model.countDocuments({tenantId:before.tenantId}),1);
 receipt.checks.push({name:'one frozen Reports fact snapshot equals retained native owner facts',passed:true});
 const serial=JSON.stringify(saved.snapshot);for(const row of before.observations)for(const value of [row.searchId,row.taskId,row.expected.personId,row.expected.personName])assert(!serial.includes(value));
 receipt.checks.push({name:'frozen aggregate excludes person/search/task identifiers',passed:true});receipt.status='passed';
}catch(error){receipt.status='failed';receipt.error={name:error.name,code:error.code};process.exitCode=1;}
finally{
 receipt.cleanupErrors=[];for(const close of [()=>connection?.close(),()=>pool?.end()])try{await close();}catch(error){receipt.cleanupErrors.push({name:error.name,code:error.code});process.exitCode=1;}
 receipt.closedAt=new Date().toISOString();receipt.driverSha256=sha(fs.readFileSync(__filename));const output=path.join(__dirname,`F06-native-report-context-independent-cold-${receipt.capturedAt.replaceAll(':','-')}-${before.runId}.json`);
 fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({output,status:receipt.status,checks:receipt.checks.length,cleanupErrors:receipt.cleanupErrors}));
}})();
