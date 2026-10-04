const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Pool}=require('pg');require('reflect-metadata');
const root=path.resolve(__dirname,'../../../..');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sourceReceipt='f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json';
const input=JSON.parse(fs.readFileSync(path.join(__dirname,sourceReceipt)));
const receipt={status:'started',sourceReceipt,sourceReceiptHash:sha(path.join(__dirname,sourceReceipt)),checks:[],limits:['Read-only independent retained native PostgreSQL/ForensicsStore audit; synthetic inference/edge/storage input limits remain original']};
const {ForensicsStore}=require(path.join(root,'services/forensics/dist/services/forensics.store.js'));
async function main(){
  for(const row of input.loadedSourcePins){assert.equal(sha(path.join(root,row.source)),row.sourceHash);assert.equal(sha(path.join(root,row.dist)),row.distHash);}
  assert.match(input.pgDbName,/^workflow_forensics_[a-f0-9]{32}$/);assert.ok(input.pgDbName.length<=63);
  const pool=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:input.pgDbName,connectionTimeoutMillis:5000,statement_timeout:8000});
  const client=await pool.connect();
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const store=new ForensicsStore({withClient:run=>run(client)});
    const record=await store.getSearch('tenant-a',input.searchId);assert.ok(record);
    const empty=record.tasks.find(x=>x.personId==='person-empty'),failed=record.tasks.find(x=>x.personId==='person-error');
    assert.equal(empty.internalStatus,'completed');assert.deepEqual(empty.results,[]);
    assert.equal(failed.internalStatus,'failed');assert.equal(failed.error,'Controlled synthetic worker failure');assert.deepEqual(failed.results,[]);
    assert.equal(record.errors.find(x=>x.personId==='person-error').message,'Controlled synthetic worker failure');
    const raw=(await client.query('SELECT COUNT(*)::int total,COUNT(DISTINCT result_payload_json->>\'id\')::int identities FROM forensics_results WHERE tenant_id=$1 AND search_id=$2',['tenant-a',input.searchId])).rows[0];
    assert.deepEqual(raw,{total:2,identities:2});
    const denied=(await client.query("SELECT (SELECT COUNT(*) FROM forensics_searches WHERE source_json->>'recordingId'='recording-hidden')::int hidden_recording_jobs,(SELECT COUNT(*) FROM forensics_search_tasks WHERE person_id='foreign-owned-face')::int missing_face_tasks")).rows[0];
    assert.deepEqual(denied,{hidden_recording_jobs:0,missing_face_tasks:0});
    receipt.terminal={searchId:record.id,status:record.status,empty:{taskId:empty.taskId,status:empty.status,results:empty.results.length},failed:{taskId:failed.taskId,status:failed.status,error:failed.error},rawResults:raw,denied};
    receipt.checks=['Independent current native owner reader retains exact completed-empty and failed-with-original-worker-message outcomes','Two raw result rows have two distinct identities; denied hidden recording and missing owned face create no retained job/task rows'];
    await client.query('ROLLBACK');receipt.status='passed';
  }finally{client.release();await pool.end();}
}
main().catch(error=>{receipt.status='failed';receipt.error={name:error.name,message:String(error.message).slice(0,400)};process.exitCode=1;}).finally(()=>{
  receipt.capturedAt=new Date().toISOString();const name=`f01-f02-current-cold-audit-${receipt.capturedAt.replaceAll(':','-')}-${crypto.randomUUID()}.json`;
  fs.writeFileSync(path.join(__dirname,name),JSON.stringify(receipt,null,2));console.log(JSON.stringify({receipt:name,...receipt}));
});
