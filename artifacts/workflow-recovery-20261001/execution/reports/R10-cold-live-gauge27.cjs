'use strict';
// Independent read only: retained native count gauge27 versus frozen Reports7.
// No ingest, fixture creation, provider lifecycle, indexes, freeze or source writes.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const root='E:/vw/veyviz-mobile-app-v2',sha=x=>createHash('sha256').update(x).digest('hex');
const priorFile=path.join(__dirname,'summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json');
const output=path.join(__dirname,'R10-cold-live-gauge27-20261005-01.json');
const proof={family:'R10',acceptedFamily:false,status:'not-started',stage:'admission',priorReceipt:priorFile,checks:[],sourceRoot:root};
const apps=[],clients=[];let conn,configurationOwner,watchdog,rssGuard;
const load=(owner,file)=>{const filename=path.join(root,'services',owner,'dist',owner==='reports'?'services/reports/src':'',file+'.js');proof.compiledCustody??={};proof.compiledCustody[filename]=sha(fs.readFileSync(filename));return require(filename);};
const port=async()=>{const s=net.createServer();await new Promise((yes,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',yes);});const p=s.address().port;await new Promise(yes=>s.close(yes));return p;};
(async()=>{try{
  assert(!fs.existsSync(output),'receipt exists: no replay');assert.equal(process.env.R10_NATIVE_ADMISSION,'granted');assert(process.env.INTERNAL_SERVICE_TOKEN?.length>15,'existing private service token required');
  proof.sourceCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();assert.equal(proof.sourceCommit,'f9a4c75787188da33fb32c012a7eed80cc393eea');
  proof.freshFreeMiB=Number(execFileSync('powershell.exe',['-NoProfile','-Command','[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)'],{encoding:'utf8',windowsHide:true}).trim());assert(proof.freshFreeMiB>=1536);
  proof.helperSha=sha(fs.readFileSync(__filename));proof.priorReceiptSha=sha(fs.readFileSync(priorFile));const prior=JSON.parse(fs.readFileSync(priorFile));assert.equal(prior.completed,true);
  proof.tenantId=prior.tenantId;proof.dbName=prior.dbName;const siteId='site-a',at=Date.parse(prior.fixedClock)+1000;
  proof.observationClock=new Date(at).toISOString();proof.limitations=['Native legacy count_zone owner, not AnalyticsV2 or physical sensor accuracy.','Explicit reader constructor clock at retained synthetic fixture observation time; actual Date constructor/Date.now and BSON types remain intact.','Internal loopback service token is not a human or machine identity. Literal persisted-v1 predecessor absent; no historical v1 upgrade claim.'];
  watchdog=setTimeout(()=>{console.error('bounded native read exceeded90s');process.exit(2);},90000);
  rssGuard=setInterval(()=>{proof.peakRssMiB=Math.max(proof.peakRssMiB||0,Math.ceil(process.memoryUsage().rss/1048576));if(proof.peakRssMiB>850)process.exit(2);},2000);
  require('reflect-metadata');const mongoose=require('mongoose'),{NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common');
  const {Transport,ClientProxyFactory}=require('@nestjs/microservices'),{firstValueFrom,timeout}=require('rxjs');
  process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';process.env.ANALYTICS_EXACT_CROSSING_ENABLED='false';
  for(const owner of ['TOPOLOGY','ANALYTICS']){process.env[owner+'_SERVICE_HOST']='127.0.0.1';process.env[owner+'_SERVICE_TLS_ENABLED']='false';}
  const {ANALYTICS_DEFAULT_DATABASE}=load('analytics','config/analytics-database');assert.equal(prior.dbName,ANALYTICS_DEFAULT_DATABASE);
  conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:prior.dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:10000,autoIndex:false,autoCreate:false}).asPromise();
  const custody=async()=>{const result={};const names=(await conn.db.listCollections({}, {nameOnly:true}).toArray()).map(x=>x.name).filter(n=>!n.startsWith('system.')).sort();for(const name of names){const rows=await conn.db.collection(name).find({tenantId:prior.tenantId},{raw:true}).sort({_id:1}).maxTimeMS(5000).toArray();result[name]={count:rows.length,rawBsonSha:sha(Buffer.concat(rows.flatMap(row=>{assert(Buffer.isBuffer(row),'raw BSON buffers required');const size=Buffer.alloc(4);size.writeUInt32LE(row.length);return [size,row];})))};}return result;};
  proof.stage='before_custody';proof.before=await custody();
  const model=(file,entity)=>conn.model('R10Cold_'+entity,load('topology','models/'+file+'.model')[entity.replace(/Entity$/,'Schema')]);
  const m={};for(const [key,file,entity]of [['sites','site','SiteEntity'],['cameras','camera','CameraEntity'],['agents','agent','AgentEntity'],['zones','zone','ZoneEntity'],['calibrations','camera-calibration','CameraCalibrationEntity'],['readiness','camera-calibration-readiness','CameraCalibrationReadinessEntity'],['configuration','site-operator-fact-configuration','SiteOperatorFactConfigurationEntity']])m[key]=model(file,entity);
  const {DerivedMeasurementConfigurationService}=load('topology','services/derived-measurement-configuration.service');
  const {SiteOperatorFactConfigurationService}=load('topology','services/site-operator-fact-configuration.service');
  const {TopologyDomainService}=load('topology','domains/topology/topology.service');
  const {SiteOperatorFactConfigurationController}=load('topology','domains/topology/site-operator-fact-configuration.controller');
  const derived=new DerivedMeasurementConfigurationService(m.cameras,m.calibrations,m.readiness,m.agents,m.zones);
  const configuration=new SiteOperatorFactConfigurationService(m.configuration,m.sites,m.cameras,derived);
  const args=Array(17).fill(undefined);args[16]=configuration;
  const serve=async(controllers,providers)=>{const p=await port();class ReadOnlyModule{}Module({controllers,providers})(ReadOnlyModule);const app=await NestFactory.createMicroservice(ReadOnlyModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port:p},logger:false,abortOnError:false});apps.push(app);await app.listen();return p;};
  proof.stage='native_current_read';process.env.TOPOLOGY_SERVICE_PORT=String(await serve([SiteOperatorFactConfigurationController],[{provide:TopologyDomainService,useValue:new TopologyDomainService(...args)}]));
  const {TopologyOperatorFactConfigurationOwner}=load('analytics','operator-facts/topology-operator-fact-configuration.owner');
  const {buildTopologyBackedOperatorFactReader}=load('analytics','operator-facts/topology-operator-fact-runtime');
  const {OperatorFactSiteReader}=load('analytics','operator-facts/operator-fact-site-reader');
  configurationOwner=new TopologyOperatorFactConfigurationOwner();const runtime=buildTopologyBackedOperatorFactReader(configurationOwner,conn);
  // Reuse all actual factory owners/limits; select the native reader's supported clock argument.
  const reader=new OperatorFactSiteReader(runtime.configurationOwner,runtime.dataOwner,runtime.limits,()=>new Date(at),runtime.corrections);
  const {OperatorFactController,OPERATOR_FACT_SITE_READER}=load('analytics','operator-facts/operator-fact.controller');
  const analyticsPort=await serve([OperatorFactController],[{provide:OPERATOR_FACT_SITE_READER,useValue:reader}]);
  const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:analyticsPort}});clients.push(client);
  const fact=await firstValueFrom(client.send({cmd:'analytics.operator_facts.current'},{tenantId:prior.tenantId,siteId,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(8000)));
  assert.equal(fact.tenantId,prior.tenantId);assert.equal(fact.siteId,siteId);assert.equal(fact.areas.length,1);assert.equal(fact.areas[0].status,'available');assert.equal(fact.areas[0].value,27);
  proof.current={value:fact.areas[0].value,status:fact.areas[0].status,factSha:sha(JSON.stringify(fact))};proof.checks.push('Fresh native TCP Analytics/Topology reader returns retained current gauge27, not additive34');
  proof.stage='frozen_report_reads';const {ReportRunSchema}=load('reports','models/report-run.model'),{ReportSnapshotsService}=load('reports','services/report-snapshots.service');
  const snapshots=new ReportSnapshotsService(conn.model('R10ColdReportRun',ReportRunSchema));proof.frozen=[];
  for(const run of prior.runs){const row=await snapshots.readRun(prior.tenantId,run.context.reportRunId);assert(row);assert.equal(row.snapshot.template.operatorFacts.areas[0].currentPeople.value,7);const snapshotSha=sha(JSON.stringify(JSON.parse(JSON.stringify(row.snapshot))));assert.equal(snapshotSha,run.snapshotHash);proof.frozen.push({reportRunId:run.context.reportRunId,value:7,snapshotSha});}
  proof.checks.push('All four native frozen Reports reads remain7 and match original snapshot hashes');
  proof.stage='after_custody';proof.after=await custody();assert.deepEqual(proof.after,proof.before);proof.checks.push('Every retained tenant document raw BSON and all database collection names unchanged');
  proof.status='passed';
}catch(error){proof.status='failed';proof.error={name:error.name,message:String(error.message).replace(/eyJ[A-Za-z0-9_.-]+/g,'[token]').slice(0,450)};process.exitCode=1;}
finally{clearTimeout(watchdog);clearInterval(rssGuard);proof.cleanup=[];for(const client of clients){try{client.close();proof.cleanup.push('client_closed');}catch{process.exitCode=1;}}try{await configurationOwner?.onModuleDestroy();proof.cleanup.push('configuration_owner_closed');}catch{process.exitCode=1;}for(const app of apps.reverse()){try{await app.close();proof.cleanup.push('native_tcp_closed');}catch{process.exitCode=1;}}try{await conn?.close();proof.cleanup.push('mongo_connection_closed');}catch{process.exitCode=1;}proof.cleanupClosed=process.exitCode!==1||proof.cleanup.length===clients.length+apps.length+2;proof.finishedAt=new Date().toISOString();proof.peakRssMiB=Math.max(proof.peakRssMiB||0,Math.ceil(process.memoryUsage().rss/1048576));fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({file:output,status:proof.status,stage:proof.stage,checks:proof.checks,error:proof.error,cleanupClosed:proof.cleanupClosed}));}})();
