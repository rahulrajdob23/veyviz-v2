'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),{MongoClient}=require('mongodb'),{EJSON}=require('bson');
const root=path.resolve(__dirname,'../../../..'),base=__dirname;
const sha=value=>createHash('sha256').update(value).digest('hex');
const name='workflow_basic_aa0a87613e174ac5bdb61d3b23156eb2';
const tenant='drawing-basic-aa0a8761-3e17-4ac5-bdb6-1d3b23156eb2';
const originalFile='D01-D02-D04-D05-2026-10-03T15-02-42.056Z-aa0a8761-3e17-4ac5-bdb6-1d3b23156eb2.json';
const acceptedFile='D01-D02-D04-D05-resume-2026-10-03T15-12-12.428Z-7e8c3213-06f7-4599-8886-e9dd17f0f160.json';
const original=JSON.parse(fs.readFileSync(path.join(base,originalFile)));
const accepted=JSON.parse(fs.readFileSync(path.join(base,acceptedFile)));
const creation=fs.readFileSync(path.join(base,'D01-D02-D04-D05-connected.cjs'),'utf8');
const runner=fs.readFileSync(path.join(base,'D06-selected-copy-resume-connected.cjs'),'utf8');
const receipt={readOnly:true,target:{host:'127.0.0.1',port:51469,database:name,sibling:name+'_analytics',tenantId:tenant},checks:[],provenance:{originalFile,originalSha:sha(fs.readFileSync(path.join(base,originalFile))),acceptedFile,acceptedSha:sha(fs.readFileSync(path.join(base,acceptedFile))),creationSource:'D01-D02-D04-D05-connected.cjs',creationSha:sha(creation)},command:'rtk proxy node artifacts/workflow-recovery-20261001/execution/drawing/D06-selected-copy-resume-connected.cjs',bounds:{productOperations:'UI save original restoration, edit retained duplicate, delete original draft geometry and its rules, publish version4, reopen',otherDatabase:'Analytics sibling read only; equality to accepted original checked',network:'Mongo loopback51469; existing local Gateway3001/Web3100 and dynamic native loopback TCP; disabled MQTT; unavailable Operations loopback leaf; no provider/message/staging target',fixtureOnly:true}};
const check=(name)=>receipt.checks.push({name,passed:true});
async function whole(db){const rows={};for(const {name}of(await db.listCollections({}, {nameOnly:true}).toArray()).sort((a,b)=>a.name.localeCompare(b.name)))rows[name]=EJSON.serialize(await db.collection(name).find({}).sort({_id:1}).toArray(),{relaxed:false});return rows;}
(async()=>{const client=new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{serverSelectionTimeoutMS:5000});try{
 assert.equal(original.dbName,name);assert.equal(accepted.dbName,name);assert.equal(original.tenantId,tenant);assert.equal(accepted.tenantId,tenant);
 assert(creation.includes("rtspUrl:'rtsp://127.0.0.1/owned-synthetic'"));assert(runner.includes("TOPOLOGY_SYNC_MQTT_ENABLED:'false'"));assert(runner.includes("[`${owner}_SERVICE_HOST`]:'127.0.0.1'"));
 assert(!/https:\/\/staging\.|sendEmail|sendWhatsApp|smtp/.test(runner));check('exact_owned_synthetic_creation_and_local_runner_bounds');
 await client.connect();const db=client.db(name),analytics=client.db(name+'_analytics');
 const before={topology:await whole(db),analytics:await whole(analytics)};
 const rows=Object.values(before.topology).flat();const camera=rows.find(r=>r.id==='coordinate-camera'&&r.cameraId==='coordinate-video');assert(camera);assert.equal(camera.tenantId,tenant);assert.equal(camera.rtspUrl,'rtsp://127.0.0.1/owned-synthetic');
 receipt.fixture={cameraId:camera.id,canonicalCameraId:camera.cameraId,siteId:camera.siteId,agentId:camera.agentId,rtspUrl:camera.rtspUrl,frameId:original.frame.sourceFrameId,frameHash:original.frame.frameHash,originalAlertTypeKey:original.ownedType.key};
 for(const row of rows)if(row.tenantId!==undefined)assert.equal(row.tenantId,tenant);check('current_database_rows_belong_to_exact_retained_fixture_tenant');
 assert.deepEqual(before.analytics,accepted.snapshots.final.analytics);check('other_analytics_database_equal_original_accepted_snapshot');
 const after={topology:await whole(db),analytics:await whole(analytics)};assert.deepEqual(after,before);check('whole_current_before_after_readonly_unchanged');
 receipt.wholeBefore=before;receipt.wholeAfter=after;receipt.currentWholeSha=sha(JSON.stringify(before));receipt.completed=true;
 }catch(e){receipt.completed=false;receipt.error={name:e.name,code:e.code,message:e.message.split('\n')[0]};process.exitCode=1;}finally{await client.close();fs.writeFileSync(path.join(base,'D06-isolated-fixture-readonly-preflight-corrected.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify({completed:receipt.completed,checks:receipt.checks.length,error:receipt.error,artifact:'D06-isolated-fixture-readonly-preflight-corrected.json'}));}})();
