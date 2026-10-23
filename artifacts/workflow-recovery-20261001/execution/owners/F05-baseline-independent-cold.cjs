const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict'), crypto=require('node:crypto');
const {Pool}=require('pg'), {MongoClient}=require('mongodb');
const baseline=JSON.parse(fs.readFileSync(path.join(__dirname,'F05-evidence-revocation-baseline-4bcfb012-19e3-4bc9-bff4-7a804aec43d2.json')));
const original=JSON.parse(fs.readFileSync(path.join(__dirname,'F05-scope-evidence-native.json')));
const pg=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:original.pgDbName});
const mongo=new MongoClient('mongodb://127.0.0.1:51469');
(async()=>{
 try {
  await mongo.connect();
  const tables={};
  for(const name of ['forensics_searches','forensics_search_tasks','forensics_results']) {
   tables[name]=(await pg.query(`SELECT * FROM ${name} WHERE tenant_id=$1 AND search_id=$2 ORDER BY 1,2`,['tenant-a',baseline.searchId])).rows;
  }
  assert.equal(tables.forensics_searches.length,1);
  assert.equal(tables.forensics_searches[0].status,'running');
  assert.equal(tables.forensics_search_tasks.length,1);
  assert.equal(tables.forensics_results.length,1);
  const result=tables.forensics_results[0].result_payload_json;
  assert.equal(result.personId,'person-a'); assert.equal(result.cameraId,'resource-a');
  assert.equal(result.siteId,'site-a'); assert.equal(result.zoneId,'zone-a');
  assert.equal(result.capturedAt,'2026-10-02T00:00:02.000Z');
  assert.match(result.frameUrl,/^https:\/\/fixture\.example\.test:\d+\/face\.jpg$/);
  const bindings=await mongo.db(original.mongoDbName).collection('iam_principal_bindings').find({tenantId:'tenant-a',id:'binding-a'}).toArray();
  assert.equal(bindings.length,0);
  const whole=JSON.stringify({tables,bindings});
  const file=path.join(__dirname,'F05-baseline-independent-cold.json');
  if(fs.existsSync(file)) throw new Error('Cold before exists; preserve');
  fs.writeFileSync(file,JSON.stringify({capturedAt:new Date().toISOString(),status:'passed',originalDb:original.pgDbName,
   originalMongoDb:original.mongoDbName,searchId:baseline.searchId,wholeSha256:crypto.createHash('sha256').update(whole).digest('hex'),
   tables,bindings,qualification:'New independent PG/Mongo connections read the retained running job/result and absent permission binding. This does not recreate the now-closed external TLS server or claim authenticated evidence success.'},null,2));
  console.log(JSON.stringify({status:'passed',searches:1,tasks:1,results:1,revokedBindings:0}));
 } finally {await pg.end();await mongo.close();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
