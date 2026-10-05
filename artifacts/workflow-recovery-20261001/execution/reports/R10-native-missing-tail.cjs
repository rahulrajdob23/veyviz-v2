'use strict';
// Finite controlled consumer checkpoint + sensor fixture inputs; all product replies are native.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net');
const {createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=process.env.R10_SOURCE_ROOT||'E:/vw/wf-r17',runId='20261005-01';
const dbName='workflow_reports_forecast_49257e38aa3145bbac8bde52c7623446';
const faultTenant='r17-checkpoint-107d426e-58f0-4989-a9f5-0b2335f97058',capTenant=`r10-snapshot-N-${runId}`,overflowTenant=`r10-snapshot-Nplus1-${runId}`;
const version='alerts.incidents.changes.page.v2',prefix='r10_native_20261005_01_';
const originalNames=['alerts','alert_incidents','alerts_incident_changes','alerts_incident_change_cursors','alerts_incident_journal','alerts_incident_journal_cursors','report_incident_projection_cursors','report_incident_detections','report_incident_mutations','report_incident_time_buckets','report_incident_time_bucket_cursors','report_runs','cameras','sites','alert_types'];
const projectedNames=['report_incident_projection_cursors','report_incident_detections','report_incident_mutations','report_incident_time_buckets','report_incident_time_bucket_cursors'];
const modelPrefixes=['ReportIncidentProjectionCursor','ReportIncidentDetection','ReportIncidentMutation','ReportIncidentTimeBucket','ReportIncidentTimeBucketCursor'];
const proof={family:'R10',runId,acceptedFamily:false,status:'not-started',checks:[],trace:[],dbName,faultTenant,capTenant,overflowTenant,prefix,
  limitations:['Unknown retained projection checkpoint migration to the advertised existing native v2 contract; no native persisted v1 projection or future version is invented.',
    'Gap input is a new R10-only consumer checkpoint at the already-proved empty-owner epoch R0; retained R4 owner, missing revision1, source and legacy rows are immutable.',
    'Cap inputs are two synthetic business tenant labels inserted through actual AlertSchema model, not public AppService ingestion or Tenancy provisioning. No history checkpoint is created; historical coverage remains unknown.',
    'N=10000 and N+1=10001 named source fixtures are retained intact for live main and fresh cold native boundary reads; 20001 new compatible business rows, no deletion or replay.',
    'No IAM/user/device identity, grant, sign-in, real message, legacy source mutation, timestamp rewrite or closed late-event/R17 workflow replay.']};
let conn,app,client,watchdog,rssGuard;const sha=x=>createHash('sha256').update(x).digest('hex');
const output=path.join(__dirname,`R10-native-missing-tail-main-${runId}.json`),progress=path.join(__dirname,`R10-native-missing-tail-progress-${runId}.json`);
const saveProgress=stage=>{proof.stage=stage;fs.writeFileSync(progress,JSON.stringify(proof,null,2));};
const load=(service,file)=>require(path.join(root,'services',service,'dist',service==='reports'?'services/reports/src':'',`${file}.js`));
const deadline=(promise,label,ms=15000)=>{let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label+' deadline')),ms);})]).finally(()=>clearTimeout(timer));};
function fields(row){return {sourceEventId:row.id||String(row._id),incidentId:row.incidentId,occurredAt:Number(row.ts),cameraId:row.cameraId,...Object.fromEntries(['siteId','floorId','floorName','zoneId','zoneName','category'].filter(k=>row[k]).map(k=>[k,row[k]])),type:row.type,severity:row.severity};}
function oracle(rows,scope,facts){
  const selected=rows.map(fields).filter(x=>x.occurredAt>=scope.from&&x.occurredAt<scope.to&&(scope.siteId==='all'||x.siteId===scope.siteId||scope.cameraIds.includes(x.cameraId)));
  assert.equal(facts.detectionTotal,selected.length);assert.equal(facts.total,new Set(selected.map(x=>x.incidentId)).size);
  for(const[field,ms]of [['hourly',3600000],['daily',86400000]]){
    const buckets=new Map();for(const row of selected){const from=Math.floor(row.occurredAt/ms)*ms;const b=buckets.get(from)||{from,to:from+ms,incidentIds:new Set(),detectionCount:0};b.incidentIds.add(row.incidentId);b.detectionCount++;buckets.set(from,b);}
    assert.deepEqual(facts[field],[...buckets.values()].sort((a,b)=>a.from-b.from).map(b=>({from:b.from,to:b.to,incidentCount:b.incidentIds.size,detectionCount:b.detectionCount})),field+' independent UTC counts');
  }
  return {detectionTotal:selected.length,total:new Set(selected.map(x=>x.incidentId)).size};
}
(async()=>{try{
  assert.equal(process.env.R10_NATIVE_ADMISSION,'granted','coordinator sole runtime/effect lease required');
  assert(['E:/vw/wf-r17','E:/vw/veyviz-mobile-app-v2'].includes(root),'unapproved source root');
  assert(process.env.INTERNAL_SERVICE_TOKEN,'inherited existing local internal token required; never written');
  assert(!fs.existsSync(output),'one-shot tail already attempted; retain prefix and diagnose, never replay');
  const free=Number(execFileSync('powershell.exe',['-NoProfile','-Command','[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)'],{encoding:'utf8',windowsHide:true}).trim());
  assert(free>=1536,'fresh host RAM below native admission floor');proof.freshFreeMiB=free;
  const admission=JSON.parse(fs.readFileSync(path.join(__dirname,'R10-native-missing-tail-preparation-20261005.json')));
  for(const[relative,hash]of Object.entries(admission.sourcePins))assert.equal(sha(fs.readFileSync(path.join(root,relative))),hash,'approved R10 source changed '+relative);
  for(const[name,hash]of Object.entries(admission.helperPins))assert.equal(sha(fs.readFileSync(path.join(__dirname,name))),hash,'prepared R10 helper changed '+name);
  const buildReceipt=process.env.R10_BUILD_RECEIPT||path.join(__dirname,'R10-canonical-build-20261005.json');
  const build=JSON.parse(fs.readFileSync(buildReceipt));
  assert.equal(build.completed,true);assert.equal(path.resolve(build.sourceRoot),path.resolve(root),'canonical producer/consumer build source root mismatch');
  assert.deepEqual(build.services.map(x=>[x.service,x.exitCode]),[['alerts',0],['reports',0]]);proof.build=build;
  proof.sourceRoot=root;proof.sourceCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();proof.buildReceipt=buildReceipt;proof.compiledCustody=[];
  for(const[service,file]of [['alerts','app.service'],['alerts','domains/alerts/alerts.service'],['alerts','domains/alerts/alerts.controller'],['alerts','services/alerts-incident-changes.service'],['alerts','models/alerts-incident-change.model'],['reports','services/reports.service'],['reports','services/report-incident-projection.service'],['reports','models/incident-projection.model'],['reports','services/report-incident-facts']]){
    const source=path.join(root,'services',service,'src',file+'.ts'),compiled=path.join(root,'services',service,'dist',service==='reports'?'services/reports/src':'',file+'.js');
    assert(fs.statSync(compiled).mtimeMs>=fs.statSync(source).mtimeMs,'stale canonical compiled input '+file);
    proof.compiledCustody.push({source,compiled,sourceSha:sha(fs.readFileSync(source)),compiledSha:sha(fs.readFileSync(compiled))});
  }
  require('reflect-metadata');const mongoose=require('mongoose'),{NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common');
  const {Transport}=require('@nestjs/microservices'),{firstValueFrom,timeout}=require('rxjs');
  const E=mongoose.mongo.BSON.EJSON,raw=x=>E.stringify(x,{relaxed:false});
  const {AlertSchema}=load('alerts','models/alert.model'),cm=load('alerts','models/alerts-incident-change.model'),jm=load('alerts','models/alerts-incident-journal.model');
  const {AlertsIncidentChangesService}=load('alerts','services/alerts-incident-changes.service'),{AlertsIncidentJournalService}=load('alerts','services/alerts-incident-journal.service');
  const {AppService}=load('alerts','app.service'),{AlertsDomainService}=load('alerts','domains/alerts/alerts.service'),{AlertsDomainController}=load('alerts','domains/alerts/alerts.controller');
  const {HttpRpcExceptionFilter}=load('alerts','http-rpc-exception.filter'),pm=load('reports','models/incident-projection.model');
  const {ReportIncidentProjectionService}=load('reports','services/report-incident-projection.service');
  const {ReportsService}=load('reports','services/reports.service');
  watchdog=setTimeout(()=>{proof.error='180s bounded main timeout; resources closing is not confirmed';fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});process.exit(2);},180000);
  rssGuard=setInterval(()=>{proof.peakRssMiB=Math.max(proof.peakRssMiB||0,Math.ceil(process.memoryUsage().rss/1048576));if(proof.peakRssMiB>850){proof.error='owned RSS exceeds850MiB; resource closure unconfirmed';fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});process.exit(2);}},2000);
  conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:10000,autoIndex:false,autoCreate:false}).asPromise();
  const collectionRows=async(name,filter={})=>conn.db.collection(name).find(filter).sort({_id:1}).maxTimeMS(5000).toArray();
  const originalCustody=async()=>{const result={};for(const name of originalNames){const rows=await collectionRows(name,name==='alerts'?{tenantId:{$nin:[capTenant,overflowTenant]}}:{});result[name]={count:rows.length,sha:sha(raw(rows))};}return result;};
  proof.originalCustody=await originalCustody();
  assert.equal(await conn.db.collection('alerts').countDocuments({tenantId:capTenant}),0,'cap prefix already exists; no replay');
  assert.equal(await conn.db.collection('alerts').countDocuments({tenantId:overflowTenant}),0,'overflow prefix already exists; no replay');
  for(const name of projectedNames)assert.equal(await conn.db.collection(prefix+name).countDocuments({}),0,'R10 projection prefix already exists; no replay');
  const alerts=conn.model('R10Source',AlertSchema,'alerts'),changes=conn.model('R10Changes',cm.AlertsIncidentChangeSchema,'alerts_incident_changes'),ownerCursors=conn.model('R10OwnerCursors',cm.AlertsIncidentChangeCursorSchema,'alerts_incident_change_cursors');
  const journal=conn.model('R10Journal',jm.AlertsIncidentJournalSchema,'alerts_incident_journal'),journalCursors=conn.model('R10JournalCursors',jm.AlertsIncidentJournalCursorSchema,'alerts_incident_journal_cursors');
  const owner=new AlertsIncidentChangesService(changes,ownerCursors,alerts);
  // Real native AppService read method, with its actual read dependencies only; no product reply stub.
  const appOwner=Object.create(AppService.prototype);appOwner.alertModel=alerts;appOwner.incidentJournal=new AlertsIncidentJournalService(journal,journalCursors);
  const domain=new AlertsDomainService(appOwner,undefined,undefined,undefined,undefined,undefined,undefined,alerts,undefined,owner);
  const probe=net.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  class LocalAlerts{};Module({controllers:[AlertsDomainController],providers:[{provide:AlertsDomainService,useValue:domain}]})(LocalAlerts);
  app=await NestFactory.createMicroservice(LocalAlerts,{transport:Transport.TCP,options:{host:'127.0.0.1',port},logger:false,abortOnError:false});app.useGlobalFilters(new HttpRpcExceptionFilter());await app.listen();
  process.env.ALERTS_SERVICE_HOST='127.0.0.1';process.env.ALERTS_SERVICE_PORT=String(port);process.env.ALERTS_SERVICE_TLS_ENABLED='false';
  const call=(cmd,input)=>firstValueFrom(client.send({cmd},{...input,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(15000)));
  const models=modelPrefixes.map((name,i)=>conn.model('R10_'+name,pm[name+'Schema'],prefix+projectedNames[i]));
  const projection=new ReportIncidentProjectionService(...models);await projection.onModuleInit();
  // Existing native Reports consumer and its TLS-aware client factory; wrapper records only telemetry.
  const reports=Object.create(ReportsService.prototype);reports.incidentProjection=projection;
  const nativeReader=ReportsService.prototype.incidentOwnerReader;
  reports.incidentOwnerReader=()=>{const ownerReader=nativeReader.call(reports);return {
    readSnapshot:async tenantId=>{const x=await ownerReader.readSnapshot(tenantId);proof.trace.push({kind:'snapshot',tenantId,revision:x.throughRevision,contract:x.sourceContractVersion,overflow:x.overflow});return x;},
    readPage:async input=>{const x=await ownerReader.readPage(input);proof.trace.push({kind:'page',tenantId:input.tenantId,afterRevision:input.afterRevision,highWatermark:x.highWatermark,resetRequired:x.resetRequired,contract:x.sourceContractVersion});return x;}};};
  const reader=reports.incidentOwnerReader(),readOwnerFacts=async scope=>{try{return await reports.readIncidentFactsSource(scope.tenantId,scope.siteId,scope.cameraIds,scope.from,scope.to,scope.timezone,'owner');}finally{client=reports.alertsFactsClient;}};
  saveProgress('copy honest retained unknown projection into R10-only collections');
  const originalCursor=await conn.db.collection(projectedNames[0]).findOne({tenantId:'tenant-a'});assert(originalCursor);assert.equal(originalCursor.sourceContractVersion,undefined,'retained unknown checkpoint already changed');
  for(const name of projectedNames){const rows=await collectionRows(name,{tenantId:'tenant-a'});if(rows.length)await conn.db.collection(prefix+name).insertMany(rows,{ordered:true});}
  proof.copiedUnknownCursor={ownerRevision:originalCursor.ownerRevision,baselineRevision:originalCursor.baselineRevision,sourceContractVersion:'missing/unknown'};
  const legacyScope=JSON.parse(fs.readFileSync(path.join(__dirname,'R10-late-tail-admission-20261005.json'))).scope;
  const legacyFacts=await deadline(readOwnerFacts(legacyScope),'unknown legacy migration');client=reports.alertsFactsClient;
  proof.legacyScope=legacyScope;proof.legacyTotals=oracle(await collectionRows('alerts',{tenantId:'tenant-a'}),legacyScope,legacyFacts);
  assert.equal((await models[0].findOne({tenantId:'tenant-a'}).lean()).sourceContractVersion,version);
  assert.equal(await models[2].countDocuments({tenantId:'tenant-a'}),0);proof.checks.push('Retained unversioned consumer rows become an identified v2 checkpoint only after native snapshot verification; exact UTC counts, no duplicate receipts');
  saveProgress('retained native fault owner gap repair');
  const faultRows=await collectionRows('alerts',{tenantId:faultTenant}),faultCursor=await ownerCursors.findOne({tenantId:faultTenant}).lean();
  assert.equal(faultRows.length,3);assert.equal(faultCursor.revision,4);assert.equal(faultCursor.historyValid,false);assert.equal(await changes.countDocuments({tenantId:faultTenant,revision:1}),0);
  assert.equal(faultCursor.historyCheckpointId,'ae83210a-4a75-4537-8875-01ea52a3dc3c');assert.equal(faultCursor.historyVerifiedFrom.toISOString(),'2026-07-01T00:00:00.000Z');
  // Declared new consumer checkpoint input at the proven empty-owner epoch, never a source cursor rewrite.
  await models[0].create({tenantId:faultTenant,ownerRevision:0,baselineRevision:0,baselineComplete:true,resetRequired:false,sourceContractVersion:version});
  const faultScope={tenantId:faultTenant,siteId:'site-a',cameraIds:['resource-a'],from:Date.parse('2026-07-01T00:00:00Z'),to:Date.parse('2026-07-03T00:00:00Z'),timezone:'UTC'};
  const faultFacts=await deadline(readOwnerFacts(faultScope),'real retained gap recovery');
  proof.faultScope=faultScope;proof.faultTotals=oracle(faultRows,faultScope,faultFacts);assert.equal(faultFacts.journalCursor.throughRevision,4);
  assert(proof.trace.some(x=>x.kind==='page'&&x.tenantId===faultTenant&&x.afterRevision===0&&x.resetRequired===true));
  assert(proof.trace.some(x=>x.kind==='snapshot'&&x.tenantId===faultTenant&&x.revision===4));
  assert.equal(await models[1].countDocuments({tenantId:faultTenant}),3);assert.equal(await models[2].countDocuments({tenantId:faultTenant}),0);
  proof.checks.push('Actual missing revision1 native page forces production snapshot reset; R4 snapshot reconstructs three unique facts and exact hour/day buckets without restoring historical continuity');
  saveProgress('actual existing v1 route incompatibility refusal');
  const nativeV1Cursor=await journalCursors.findOne({tenantId:faultTenant}).lean();assert(nativeV1Cursor);
  const wrongReader={readSnapshot:reader.readSnapshot,readPage:()=>call('alerts.incidents.journal.page.v1',{tenantId:faultTenant,afterRevision:nativeV1Cursor.revision,throughRevision:nativeV1Cursor.revision,limit:1})};
  const projectionCustody=async()=>{const result={};for(const name of projectedNames)result[name]=sha(raw(await collectionRows(prefix+name)));return result;};
  const beforeWrong=await projectionCustody();await assert.rejects(projection.readFacts(faultScope,new Date().toISOString(),wrongReader),/contract/);assert.deepEqual(await projectionCustody(),beforeWrong);
  proof.checks.push('Actual supported v1 journal terminal-page advertisement is refused by v2 consumer before any projection mutation; no fictional v1 projection upgrade claimed');
  saveProgress('create one named 10000-row synthetic native-model snapshot fixture');
  const fixtureRow=(tenantId,index)=>({tenantId,id:`${tenantId}-${index}`,dedupeKey:`${tenantId}-${index}`,incidentId:`${tenantId}-incident`,ts:Date.parse('2026-10-01T00:00:00Z')+index,cameraId:'r10-cap-camera',siteId:'r10-cap-site',type:'synthetic_crowd',category:'crowd',severity:'low',payload:{fixture:'R10 finite native snapshot bound'}});
  proof.fixtureRowsCommitted={};
  for(const[tenantId,total]of [[capTenant,10000],[overflowTenant,10001]])for(let start=0;start<total;start+=500){const size=Math.min(500,total-start);await deadline(alerts.insertMany(Array.from({length:size},(_,offset)=>fixtureRow(tenantId,start+offset)),{ordered:true}),'cap input batch',15000);proof.fixtureRowsCommitted[tenantId]=start+size;saveProgress('native fixture prefix '+tenantId+' '+(start+size)+'/'+total);}
  const atN=await reader.readSnapshot(capTenant);assert.equal(atN.sourceContractVersion,version);assert.equal(atN.totalAlerts,10000);assert.equal(atN.detections.length,10000);assert.equal(atN.baselineComplete,true);assert.equal(atN.overflow,false);assert.equal(atN.resetRequired,false);assert.equal(atN.historyCoverage,undefined);
  const nativeInput=await collectionRows('alerts',{tenantId:capTenant});assert.deepEqual(atN.detections,nativeInput.sort((a,b)=>a.ts-b.ts).map(fields));
  proof.capAtNFile=`R10-native-cap-at-N-${runId}.ejson`;const atNRaw=raw(atN);fs.writeFileSync(path.join(__dirname,proof.capAtNFile),atNRaw,{flag:'wx'});proof.capAtNSha=sha(atNRaw);
  saveProgress('native N+1 refusal');
  const overflow=await reader.readSnapshot(overflowTenant);assert.deepEqual({...overflow,capturedAt:'<now>'},{sourceContractVersion:version,tenantId:overflowTenant,throughRevision:0,capturedAt:'<now>',detections:[],totalAlerts:10001,baselineComplete:false,overflow:true,resetRequired:true});
  assert.equal(await ownerCursors.countDocuments({tenantId:{$in:[capTenant,overflowTenant]}}),0);assert.equal(await changes.countDocuments({tenantId:{$in:[capTenant,overflowTenant]}}),0);
  proof.checks.push('Actual native owner returns every one of10000 rows, then refuses10001 with no truncated facts or coverage; original source history checkpoint is unchanged');
  assert.deepEqual(await originalCustody(),proof.originalCustody,'every original owner/legacy/catalog/saved-report row must remain exact');
  proof.projectionCustody=await projectionCustody();proof.capSourceSha=sha(raw(await collectionRows('alerts',{tenantId:capTenant})));proof.overflowSourceSha=sha(raw(await collectionRows('alerts',{tenantId:overflowTenant})));proof.capOverflow=overflow;
  for(const pin of proof.compiledCustody){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha);assert.equal(sha(fs.readFileSync(pin.compiled)),pin.compiledSha);}
  proof.coldSha=sha(fs.readFileSync(path.join(__dirname,'R10-native-missing-tail-cold.cjs')));proof.mainSha=sha(fs.readFileSync(__filename));proof.status='passed';
}catch(error){proof.status='failed';proof.error={name:error.name,message:String(error.message).replace(/eyJ[A-Za-z0-9_.-]+/g,'[token]').slice(0,350)};process.exitCode=1;}
finally{clearTimeout(watchdog);clearInterval(rssGuard);let cleanupError;try{client?.close();await app?.close();await conn?.close();}catch(error){cleanupError=String(error.message).slice(0,150);process.exitCode=1;}proof.cleanupClosed=!cleanupError;proof.cleanupError=cleanupError;proof.finishedAt=new Date().toISOString();fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({file:output,status:proof.status,stage:proof.stage,checks:proof.checks,error:proof.error,cleanupClosed:proof.cleanupClosed}));}})();
