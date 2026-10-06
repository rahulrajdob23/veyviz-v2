'use strict';
// Independent fresh process: actual compiled owner/projection readers and raw Mongo count oracles.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const file=path.resolve(process.argv[2]||''),sha=x=>createHash('sha256').update(x).digest('hex');let root;
const proof={family:'R10',acceptedFamily:false,status:'not-started',mainReceipt:file,checks:[]};let conn,watchdog,rssGuard;
const load=(service,name)=>require(path.join(root,'services',service,'dist',service==='reports'?'services/reports/src':'',name+'.js'));
function nativeFacts(row){return {sourceEventId:row.id||String(row._id),incidentId:row.incidentId,occurredAt:Number(row.ts),cameraId:row.cameraId,...Object.fromEntries(['siteId','floorId','floorName','zoneId','zoneName','category'].filter(k=>row[k]).map(k=>[k,row[k]])),type:row.type,severity:row.severity};}
function independentCounts(rows,scope,facts){
  const selected=rows.filter(row=>row.ts>=scope.from&&row.ts<scope.to&&(scope.siteId==='all'||row.siteId===scope.siteId||scope.cameraIds.includes(row.cameraId)));
  assert.equal(facts.detectionTotal,selected.length);assert.equal(facts.total,new Set(selected.map(row=>row.incidentId)).size);
  for(const[field,duration]of [['hourly',3600000],['daily',86400000]]){
    const froms=[...new Set(selected.map(row=>Math.floor(row.ts/duration)*duration))].sort((a,b)=>a-b);
    const expected=froms.map(from=>{const bucket=selected.filter(row=>row.ts>=from&&row.ts<from+duration);return {from,to:from+duration,incidentCount:new Set(bucket.map(row=>row.incidentId)).size,detectionCount:bucket.length};});
    assert.deepEqual(facts[field],expected,field+' independent persisted source counts');
  }
}
(async()=>{let main;try{
  assert.equal(process.env.R10_NATIVE_ADMISSION,'granted','coordinator sole runtime read lease required');
  proof.freshFreeMiB=Number(execFileSync('powershell.exe',['-NoProfile','-Command','[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)'],{encoding:'utf8',windowsHide:true}).trim());
  assert(proof.freshFreeMiB>=1536,'fresh host RAM below cold admission floor');
  assert.equal(path.dirname(file),__dirname);assert.match(path.basename(file),/^R10-native-missing-tail-main-20261005-01\.json$/);
  main=JSON.parse(fs.readFileSync(file));assert.equal(main.status,'passed');assert.equal(main.cleanupClosed,true);
  root=main.sourceRoot;assert(['E:/vw/wf-r17','E:/vw/veyviz-mobile-app-v2'].includes(root),'unapproved source root');
  assert.equal(main.dbName,'workflow_reports_forecast_49257e38aa3145bbac8bde52c7623446');
  assert.equal(sha(fs.readFileSync(__filename)),main.coldSha);assert.equal(sha(fs.readFileSync(path.join(__dirname,'R10-native-missing-tail.cjs'))),main.mainSha);
  for(const pin of main.compiledCustody){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha);assert.equal(sha(fs.readFileSync(pin.compiled)),pin.compiledSha);}
  require('reflect-metadata');const mongoose=require('mongoose'),E=mongoose.mongo.BSON.EJSON,raw=x=>E.stringify(x,{relaxed:false});
  const {AlertSchema}=load('alerts','models/alert.model'),cm=load('alerts','models/alerts-incident-change.model'),pm=load('reports','models/incident-projection.model');
  const {AlertsIncidentChangesService}=load('alerts','services/alerts-incident-changes.service'),{ReportIncidentProjectionService}=load('reports','services/report-incident-projection.service');
  watchdog=setTimeout(()=>{proof.error='90s cold timeout; resource closure unconfirmed';fs.writeFileSync(path.join(__dirname,`R10-native-missing-tail-cold-${main.runId}.json`),JSON.stringify(proof,null,2),{flag:'wx'});process.exit(2);},90000);
  rssGuard=setInterval(()=>{proof.peakRssMiB=Math.max(proof.peakRssMiB||0,Math.ceil(process.memoryUsage().rss/1048576));if(proof.peakRssMiB>850){proof.error='owned RSS exceeds850MiB; closure unconfirmed';fs.writeFileSync(path.join(__dirname,`R10-native-missing-tail-cold-${main.runId}.json`),JSON.stringify(proof,null,2),{flag:'wx'});process.exit(2);}},2000);
  conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:main.dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:10000,autoCreate:false,autoIndex:false}).asPromise();
  const rows=(name,filter={})=>conn.db.collection(name).find(filter).sort({_id:1}).maxTimeMS(5000).toArray();
  const originals=async()=>{const result={};for(const name of Object.keys(main.originalCustody)){const data=await rows(name,name==='alerts'?{tenantId:{$nin:[main.capTenant,main.overflowTenant]}}:{});result[name]={count:data.length,sha:sha(raw(data))};}return result;};
  const projectionNames=Object.keys(main.projectionCustody),projected=async()=>{const result={};for(const name of projectionNames)result[name]=sha(raw(await rows(main.prefix+name)));return result;};
  assert.deepEqual(await originals(),main.originalCustody);assert.deepEqual(await projected(),main.projectionCustody);
  const alerts=conn.model('ColdR10Source',AlertSchema,'alerts'),changes=conn.model('ColdR10Changes',cm.AlertsIncidentChangeSchema,'alerts_incident_changes'),cursor=conn.model('ColdR10OwnerCursor',cm.AlertsIncidentChangeCursorSchema,'alerts_incident_change_cursors');
  const owner=new AlertsIncidentChangesService(changes,cursor,alerts),version='alerts.incidents.changes.page.v2';
  const modelNames=['ReportIncidentProjectionCursor','ReportIncidentDetection','ReportIncidentMutation','ReportIncidentTimeBucket','ReportIncidentTimeBucketCursor'];
  const models=modelNames.map((name,i)=>conn.model('ColdR10_'+name,pm[name+'Schema'],main.prefix+projectionNames[i]));
  const projection=new ReportIncidentProjectionService(...models);
  const reader={readSnapshot:tenantId=>owner.readSnapshot(tenantId),readPage:input=>owner.readPage(input.tenantId,input.afterRevision,input.limit,input.throughRevision)};
  for(const scope of [main.legacyScope,main.faultScope]){
    const fact=await projection.readFacts(scope,new Date().toISOString(),reader),source=await rows('alerts',{tenantId:scope.tenantId});
    independentCounts(source,scope,fact);assert.equal((await models[0].findOne({tenantId:scope.tenantId}).lean()).sourceContractVersion,version);
    assert.equal(await models[2].countDocuments({tenantId:scope.tenantId}),0);
    assert.equal(await models[1].countDocuments({tenantId:scope.tenantId}),source.length);
    proof.checks.push('Fresh native projection reads durable v2 checkpoint and exact nonduplicated hour/day facts for '+scope.tenantId);
  }
  const faultSnapshot=await owner.readSnapshot(main.faultTenant);assert.equal(faultSnapshot.throughRevision,4);assert.equal(faultSnapshot.detections.length,3);assert.equal(faultSnapshot.historyCoverage.valid,false);
  assert.equal(await changes.countDocuments({tenantId:main.faultTenant,revision:1}),0);
  const originalLegacy=await conn.db.collection('report_incident_projection_cursors').findOne({tenantId:'tenant-a'});assert.equal(originalLegacy.sourceContractVersion,undefined);
  const atNFile=path.join(__dirname,main.capAtNFile),atNRaw=fs.readFileSync(atNFile,'utf8');assert.equal(sha(atNRaw),main.capAtNSha);
  const recordedN=E.parse(atNRaw,{relaxed:true}),liveN=await owner.readSnapshot(main.capTenant),inputN=await rows('alerts',{tenantId:main.capTenant});
  assert.equal(inputN.length,10000);assert.equal(sha(raw(inputN)),main.capSourceSha);assert.equal(new Set(inputN.map(row=>row.id)).size,10000);
  assert.equal(liveN.sourceContractVersion,version);assert.equal(liveN.detections.length,10000);assert.equal(liveN.totalAlerts,10000);assert.equal(liveN.overflow,false);assert.equal(liveN.resetRequired,false);assert.equal(liveN.baselineComplete,true);assert.equal(liveN.historyCoverage,undefined);
  const expectedN=inputN.sort((a,b)=>a.ts-b.ts).map(nativeFacts);assert.deepEqual(liveN.detections,expectedN);assert.deepEqual(recordedN.detections,expectedN);
  assert.deepEqual({...liveN,capturedAt:'<now>'},{...recordedN,capturedAt:'<now>'});
  const inputOverflow=await rows('alerts',{tenantId:main.overflowTenant});assert.equal(inputOverflow.length,10001);assert.equal(sha(raw(inputOverflow)),main.overflowSourceSha);assert.equal(new Set(inputOverflow.map(row=>row.id)).size,10001);
  const overflow=await owner.readSnapshot(main.overflowTenant);assert.deepEqual({...overflow,capturedAt:'<now>'},{...main.capOverflow,capturedAt:'<now>'});
  assert.equal(overflow.detections.length,0);assert.equal(overflow.baselineComplete,false);assert.equal(overflow.historyCoverage,undefined);
  assert.equal(await cursor.countDocuments({tenantId:{$in:[main.capTenant,main.overflowTenant]}}),0);assert.equal(await changes.countDocuments({tenantId:{$in:[main.capTenant,main.overflowTenant]}}),0);
  proof.checks.push('Independent raw source counts/hashes and actual cold native N=10000 full snapshot and N+1=10001 overflow refusal agree; no fixture deletion or replay');
  assert.deepEqual(await originals(),main.originalCustody);assert.deepEqual(await projected(),main.projectionCustody);
  proof.checks.push('All original owner/legacy/catalog/frozen reports and main R10 projection rows unchanged after actual cold reads');
  proof.peakRssMiB=Math.max(proof.peakRssMiB||0,Math.ceil(process.memoryUsage().rss/1048576));assert(proof.peakRssMiB<=850);proof.status='passed';
}catch(error){proof.status='failed';proof.error={name:error.name,message:String(error.message).replace(/eyJ[A-Za-z0-9_.-]+/g,'[token]').slice(0,350)};process.exitCode=1;}
finally{clearTimeout(watchdog);clearInterval(rssGuard);try{await conn?.close();proof.cleanupClosed=true;}catch(error){proof.cleanupClosed=false;proof.cleanupError=String(error.message).slice(0,150);process.exitCode=1;}proof.finishedAt=new Date().toISOString();const output=path.join(__dirname,`R10-native-missing-tail-cold-${main?.runId||'unadmitted'}.json`);fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({file:output,status:proof.status,checks:proof.checks,error:proof.error,cleanupClosed:proof.cleanupClosed}));}})();
