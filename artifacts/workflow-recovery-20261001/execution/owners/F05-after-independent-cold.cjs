const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Pool}=require('pg'),{MongoClient}=require('mongodb');
const file='F05-private-evidence-e924d925-9f6f-4eb5-9a29-f8ffecff5892.json',bytes=fs.readFileSync(path.join(__dirname,file)),run=JSON.parse(bytes),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const pg=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:run.pgDbName}),mongo=new MongoClient('mongodb://127.0.0.1:51469');
(async()=>{try{
 assert.equal(run.status,'passed');assert.deepEqual(run.sourcePins,run.preflightPins);assert.equal(run.reads.length,11);assert.deepEqual(run.reads.map(x=>x.status),[200,206,410,401,404,404,403,404,503,200,404]);assert.equal(run.physical.length,8);
 const custody=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../ai-sync/AI06-AI07-source-before/manifest.json'))),qualified=[];
 const allowed=new Set(['services/forensics/src/services/forensics-ai-execution-config.service.ts','services/device-identity/src/domain/service-client-ai-assignment.ts','services/device-identity/src/domain/topology-identity-dependencies.client.ts']);
 for(const [file,expected]of Object.entries(run.sourcePins)){
  const current=sha(fs.readFileSync(file));if(current===expected)continue;
  assert(allowed.has(file),'Unreviewed post-run source difference '+file);const retained=custody.files[file];assert(retained,'No exact before custody '+file);
  assert.equal(retained.sha256,expected);assert.equal(sha(fs.readFileSync(retained.copy)),expected);
  qualified.push({file,expected,current,custody:retained.copy,qualification:'Exact original source bytes captured by assigned AI worker before approved subsequent edits. Closed F05 runtime used unchanged compiled pair; no current edited-runtime acceptance claim.'});
 }
 await mongo.connect();const tables={};for(const name of ['forensics_searches','forensics_search_tasks','forensics_results'])tables[name]=(await pg.query(`SELECT * FROM ${name} WHERE tenant_id=$1 AND search_id=$2 ORDER BY 1,2`,['tenant-a',run.searchId])).rows;
 assert.equal(tables.forensics_searches.length,1);assert.equal(tables.forensics_searches[0].status,'running');assert.equal(tables.forensics_search_tasks.length,1);assert.equal(tables.forensics_results.length,1);
 const result=tables.forensics_results[0].result_payload_json;for(const [key,value]of Object.entries({personId:'person-a',cameraId:'resource-a',siteId:'site-a',zoneId:'zone-a',capturedAt:'2026-10-02T00:00:02.000Z',id:'F05-owned-evidence',confidence:.93}))assert.equal(result[key],value,key);
 assert.equal(tables.forensics_results[0].result_id,'F05-owned-evidence');
 assert.equal(result.frameUrl,'https://storage.googleapis.com/f05-private-evidence/tenants/tenant-a/f05/result.jpg?X-Goog-Date=20000101T000000Z&X-Goog-Expires=1&X-Goog-Signature=synthetic-expired');
 const bindings=await mongo.db(run.mongoDbName).collection('iam_principal_bindings').find({tenantId:'tenant-a',id:'binding-a'}).toArray();assert.equal(bindings.length,0);
 const whole={tables,bindings},proof={status:'passed',capturedAt:new Date().toISOString(),receipt:file,receiptSha256:sha(bytes),pgDbName:run.pgDbName,mongoDbName:run.mongoDbName,searchId:run.searchId,sourcePaths:Object.keys(run.sourcePins).length,qualified,wholeColdSha256:sha(JSON.stringify(whole)),wholeCold:whole,qualification:'Root independent PG/Mongo cold read and exact source/dist audit after driver observed EXIT0; only enumerated post-run AI source deltas qualify against exact before custody. Native privacy and media pass; browser unavailable/denied presentation remains pending, so full F05 is open.'};fs.writeFileSync(path.join(__dirname,'F05-after-independent-cold.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify({status:proof.status,sourcePaths:proof.sourcePaths,qualified:qualified.map(x=>x.file),wholeColdSha256:proof.wholeColdSha256}));
}finally{await pg.end();await mongo.close();}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
