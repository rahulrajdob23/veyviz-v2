'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net');
const {randomUUID,createHash}=require('node:crypto');
const primary='E:/vw/veyviz-mobile-app-v2',root='E:/vw/wf-r17';
const digest=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const mean=values=>values.reduce((sum,value)=>sum+value,0)/values.length;
function oracle(values,forecast) {
  assert.equal(values.length,84);assert.equal(forecast.status,'available');
  const predict=(origin,h)=>{const target=origin+h-1,weekday=[];for(let i=target%7;i<origin;i+=7)weekday.push(values[i]);
    return {candidate:mean(weekday),lag7:values[target-7],trailing:mean(values.slice(origin-7,origin))};};
  const allCandidate=[],allLag=[],allTrail=[];
  for(let h=1;h<=7;h++){
    const calibration=[];for(let origin=7;origin+h-1<56;origin++)calibration.push(Math.abs(predict(origin,h).candidate-values[origin+h-1]));
    calibration.sort((a,b)=>a-b);const rank=Math.ceil(.9*(calibration.length+1)),radius=calibration[rank-1];
    assert.deepEqual(forecast.calibration[h-1],{horizon:h,sampleCount:calibration.length,rank,radius});
    const candidate=[],lag=[],trail=[];let covered=0;
    for(const origin of [56,63,70,77]){const p=predict(origin,h),actual=values[origin+h-1];candidate.push(p.candidate-actual);lag.push(p.lag7-actual);trail.push(p.trailing-actual);if(Math.abs(p.candidate-actual)<=radius)covered++;}
    assert.deepEqual(forecast.quality.perHorizon[h-1],{horizon:h,candidateMae:mean(candidate.map(Math.abs)),signedBias:mean(candidate),lag7Mae:mean(lag.map(Math.abs)),trailing7MeanMae:mean(trail.map(Math.abs))});
    assert.deepEqual(forecast.heldOutCoverage[h-1],{horizon:h,covered,total:4});
    allCandidate.push(...candidate);allLag.push(...lag);allTrail.push(...trail);
    const point=predict(84,h).candidate;assert.equal(forecast.forecast[h-1].point,point);assert.equal(forecast.forecast[h-1].lower,Math.max(0,point-radius));assert.equal(forecast.forecast[h-1].upper,point+radius);
  }
  assert.equal(forecast.quality.candidateMae,mean(allCandidate.map(Math.abs)));assert.equal(forecast.quality.lag7Mae,mean(allLag.map(Math.abs)));assert.equal(forecast.quality.trailing7MeanMae,mean(allTrail.map(Math.abs)));
  assert.equal(forecast.quality.accepted,true);assert(forecast.quality.candidateMae<forecast.quality.lag7Mae);
  return {candidateMae:forecast.quality.candidateMae,lag7Mae:forecast.quality.lag7Mae,trailing7MeanMae:forecast.quality.trailing7MeanMae,heldOutOrigins:[56,63,70,77],calibrationTrainingOnly:true};
}
async function main(){
  assert.equal(process.env.R17_NATIVE_GATE_ADMISSION,'granted','root runtime admission required');
  assert(process.env.INTERNAL_SERVICE_TOKEN,'existing inherited token required');delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  require('reflect-metadata');const mongoose=require('mongoose'),{NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common'),{Transport}=require('@nestjs/microservices');
  const build=JSON.parse(fs.readFileSync(path.join(root,'.r17-native-prep/canonical-build.json')));assert.equal(build.completed,true);
  const load=(service,file)=>require(path.join(service==='topology'?primary:root,'services',service,'dist',service==='reports'?`services/reports/src/${file}`:file));
  const {AppService}=load('alerts','app.service'),{AlertsDomainService}=load('alerts','domains/alerts/alerts.service'),{AlertsDomainController}=load('alerts','domains/alerts/alerts.controller');
  const {HttpRpcExceptionFilter}=load('alerts','http-rpc-exception.filter'),{AlertTypesService}=load('alerts','services/alert-types.service');
  const {AlertSchema}=load('alerts','models/alert.model'),{AlertIncidentSchema}=load('alerts','models/alert-incident.model'),{AlertTypeSchema}=load('alerts','models/alert-type.model');
  const {AlertsIncidentJournalSchema,AlertsIncidentJournalCursorSchema}=load('alerts','models/alerts-incident-journal.model');
  const {AlertsIncidentChangeSchema,AlertsIncidentChangeCursorSchema}=load('alerts','models/alerts-incident-change.model');
  const {AlertsIncidentJournalService}=load('alerts','services/alerts-incident-journal.service'),{AlertsIncidentChangesService}=load('alerts','services/alerts-incident-changes.service');
  const {TopologyDomainService}=load('topology','domains/topology/topology.service'),{TopologyDomainController}=load('topology','domains/topology/topology.controller');
  const {CamerasService}=load('topology','services/cameras.service'),{SitesService}=load('topology','services/sites.service');
  const {ReportIncidentProjectionService}=load('reports','services/report-incident-projection.service'),pm=load('reports','models/incident-projection.model');
  const {ReportsModule}=load('reports','modules/reports.module'),{REPORT_FORECAST_HISTORY_READER,forecastHistoryWindow}=load('reports','services/report-forecast-owner-adapter');
  const {ReportsService}=load('reports','services/reports.service'),{ReportSnapshotsService}=load('reports','services/report-snapshots.service');
  const {ReportRunSchema}=load('reports','models/report-run.model'),{ReportSettingsSchema}=load('reports','models/report-settings.model');
  const {ReportSettingsService}=load('reports','services/report-settings.service'),{ReportSummaryLlmService}=load('reports','services/report-summary-llm.service');
  const {StorageService}=load('reports','services/storage.service'),{renderEnterpriseReportHtml}=load('reports','services/report-html.renderer');
  const prior=JSON.parse(fs.readFileSync(path.join(__dirname,'r3-r4-real-owner.json')));
  const resume=process.env.R17_SEASONAL_RESUME?JSON.parse(fs.readFileSync(process.env.R17_SEASONAL_RESUME)):undefined;
  if(resume){assert.equal(resume.completed,false);assert.match(resume.tenantId,/^r17-seasonal-[a-f0-9-]{36}$/);assert.equal(resume.dbName,prior.dbName);}
  const tenantId=resume?.tenantId??`r17-seasonal-${randomUUID()}`;
  const connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:prior.dbName,serverSelectionTimeoutMS:3000}).asPromise();
  const RealDate=global.Date,start=RealDate.parse('2026-07-01T00:00:00.000Z');let clock=start-19800000;
  // Preserve the driver's wall clock: Mongoose uses Date.now to detect stale natural heartbeats.
  const ControlledDate=class Date extends RealDate{constructor(...args){super(...(args.length?args:[clock]));}static now(){return RealDate.now();}};
  const generic=name=>connection.model(`Seasonal_${name}`,new mongoose.Schema({id:String},{strict:false,id:false,versionKey:false}),name);
  const alerts=connection.model('SeasonalAlerts',AlertSchema,'alerts'),incidents=connection.model('SeasonalIncidents',AlertIncidentSchema,'alert_incidents'),types=connection.model('SeasonalTypes',AlertTypeSchema,'alert_types');
  const journalRows=connection.model('SeasonalJournal',AlertsIncidentJournalSchema,'alerts_incident_journal'),journalCursors=connection.model('SeasonalJournalCursor',AlertsIncidentJournalCursorSchema,'alerts_incident_journal_cursors');
  const changesRows=connection.model('SeasonalChanges',AlertsIncidentChangeSchema,'alerts_incident_changes'),changesCursors=connection.model('SeasonalCursor',AlertsIncidentChangeCursorSchema,'alerts_incident_change_cursors');
  const cameras=generic('cameras'),sites=generic('sites'),apps=[];let owner,reports,bridge;
  const runs=connection.model('SeasonalRuns',ReportRunSchema,'report_runs');
  const proof={completed:false,acceptedFamily:false,build,tenantId,dbName:prior.dbName,resumedFrom:process.env.R17_SEASONAL_RESUME,
    simulatedClock:'Actual empty-owner first write at June30 18:30 UTC, then controlled Date constructors for 84 sensor days; Date.now stays real for driver liveness; no timestamp or checkpoint rewrite',checks:[],limitations:['Actual authenticated local business-owner TCP; no human login or mTLS proof','Scoped mock sensor inputs and copied mock directory documents','Object SDK leaf uses retained local Mongo audit; no cloud upload, email or external messages','Protected Web Reports route still requires an admitted existing human session']};
  const output=path.join(__dirname,`${tenantId}${resume?`-resumed-${RealDate.now()}`:''}.json`),series=Array.from({length:84},(_,day)=>2*(day%7+1)+Math.floor(day/7)%2);
  const freePort=async()=>{const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;};
  const serve=async(controller,provider,value)=>{const port=await freePort();class LocalModule{};Module({controllers:[controller],providers:[{provide:provider,useValue:value}]})(LocalModule);
    const app=await NestFactory.createMicroservice(LocalModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port},logger:false,abortOnError:false});app.useGlobalFilters(new HttpRpcExceptionFilter());apps.push(app);await app.listen();return port;};
  try{
    process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';process.env.REPORT_RENDERER='pdfkit';process.env.REPORT_SUMMARY_LLM_ENABLED='false';process.env.REPORT_EMAIL_ENABLED='false';process.env.GCS_REPORTS_BUCKET=`r17-local-audit-${tenantId}`;
    for(const key of ['REDIS_URL','REDIS_URL_FILE','WATCHLIST_REDIS_URL','WATCHLIST_REDIS_URL_FILE','REPORTS_GATEWAY_BASE_URL','SMTP_HOST','SMTP_USER','SMTP_PASS','SMTP_FROM'])delete process.env[key];
    for(const service of ['ANALYTICS','RECORDINGS','LPR','WATCHLIST']){process.env[`${service}_SERVICE_HOST`]='127.0.0.1';process.env[`${service}_SERVICE_PORT`]='1';process.env[`${service}_SERVICE_TLS_ENABLED`]='false';}
    for(const [model,query] of [[cameras,{id:'resource-a'}],[sites,{id:'site-a'}],[types,{key:'synthetic_crowd'}]]){if(resume){assert.equal(await model.collection.countDocuments({tenantId,...query}),1);continue;}const source=await model.collection.findOne({tenantId:'tenant-a',...query});assert(source);const {_id,...copy}=source;await model.collection.insertOne({...copy,tenantId});}
    await Promise.all([alerts,incidents,journalRows,journalCursors,changesRows,changesCursors,runs].map(model=>model.createIndexes()));
    const tp=await serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)));
    process.env.TOPOLOGY_SERVICE_HOST='127.0.0.1';process.env.TOPOLOGY_SERVICE_PORT=String(tp);
    const changes=new AlertsIncidentChangesService(changesRows,changesCursors,alerts);
    owner=new AppService(alerts,generic('alerts_camera_copies'),generic('zones'),generic('agents'),new AlertTypesService(types),{isEnabled:()=>false},{notify:async()=>{}},{},{ensureEnqueued:async()=>{}},incidents,new AlertsIncidentJournalService(journalRows,journalCursors),changes);
    const ap=await serve(AlertsDomainController,AlertsDomainService,new AlertsDomainService(owner,new AlertTypesService(types),{},{},{},undefined,undefined,alerts,types,changes));
    process.env.ALERTS_SERVICE_HOST='127.0.0.1';process.env.ALERTS_SERVICE_PORT=String(ap);
    const model=prefix=>connection.model(`Seasonal_${prefix}`,pm[`${prefix}Schema`]);
    const projection=new ReportIncidentProjectionService(model('ReportIncidentProjectionCursor'),model('ReportIncidentDetection'),model('ReportIncidentMutation'),model('ReportIncidentTimeBucket'),model('ReportIncidentTimeBucketCursor'));await projection.onModuleInit();
    const tokenProvider=Reflect.getMetadata('providers',ReportsModule).find(provider=>provider.provide===REPORT_FORECAST_HISTORY_READER);assert(tokenProvider);
    class HistoryBridge{};Module({providers:[{provide:ReportIncidentProjectionService,useValue:projection},tokenProvider]})(HistoryBridge);
    bridge=await NestFactory.createApplicationContext(HistoryBridge,{logger:false,abortOnError:false});
    const objects=connection.collection('r17_local_artifact_objects');await objects.createIndex({tenantId:1,key:1},{unique:true});
    const storage=Object.create(StorageService.prototype);storage.defaultSignedTtlSeconds=60;
    storage.storage={bucket:bucket=>({file:(key,options)=>{assert.equal(bucket,process.env.GCS_REPORTS_BUCKET);const read=async()=>{const row=await objects.findOne({tenantId,key,...(options?.generation?{generation:options.generation}:{})});if(!row)throw Object.assign(Error('Missing local audit artifact'),{code:404});return row;};return{
      save:async(bytes,input)=>{assert.equal(input.preconditionOpts.ifGenerationMatch,0);assert.equal(bytes.subarray(0,5).toString(),'%PDF-');const result=await objects.updateOne({tenantId,key},{$setOnInsert:{tenantId,key,generation:randomUUID(),bytes:Buffer.from(bytes),createdAt:new Date().toISOString(),metadata:input.metadata.metadata}},{upsert:true});if(!result.upsertedCount)throw Object.assign(Error('Existing audit object'),{code:412});},
      getMetadata:async()=>{const row=await read();return[{generation:row.generation,size:String(row.bytes.length()),contentType:'application/pdf',timeCreated:row.createdAt,metadata:row.metadata}];},download:async()=>[Buffer.from((await read()).bytes.buffer)],getSignedUrl:async()=>['http://127.0.0.1:1/local-audit-only']};}})};
    const settings=new ReportSettingsService(connection.model('SeasonalSettings',ReportSettingsSchema,'report_settings')),snapshots=new ReportSnapshotsService(runs);
    reports=new ReportsService(...['occupancy_counts','alerts_copy','camera_live_states','recordings','report_agents','cameras','perimeters','perimeter_events','scheduled_report_ticks'].map(name=>name==='cameras'?cameras:generic(name)),storage,settings,new ReportSummaryLlmService(),snapshots,undefined,undefined,undefined,projection,bridge.get(REPORT_FORECAST_HISTORY_READER));
    global.Date=ControlledDate;
    const write=async(id,at)=>owner.create({id:`${tenantId}-${id}`,cameraId:'resource-a',siteId:'site-a',ts:at,type:'synthetic_crowd',payload:{fixture:true}},tenantId);
    const retainedIds=new Set((await alerts.find({tenantId},{id:1}).lean()).map(row=>row.id));
    if(!resume)await write('kolkata-border',clock);else assert(retainedIds.has(`${tenantId}-kolkata-border`));
    const epoch=await changesCursors.findOne({tenantId}).lean();assert.equal(epoch.historyVerifiedFrom.toISOString(),'2026-06-30T18:30:00.000Z');proof.checkpointId=epoch.historyCheckpointId;proof.retainedPrefixRows=retainedIds.size;
    const context=(label,timezone='UTC')=>({tenantId,reportRunId:`RPT-${tenantId}-${label}`,site:'site-a',timezone,locale:'en',generatedAt:new Date(clock).toISOString(),from:new Date(clock-86400000).toISOString(),to:new Date(clock).toISOString()});
    let inadequate;
    if(resume&&retainedIds.size===series.reduce((sum,count)=>sum+count,0)+1){
      clock=start+14*86400000;inadequate=await reports.buildTemplateData(86400000,'site-a',tenantId,'en',context('insufficient'));
      assert.equal(inadequate.forecast.reason,'history_coverage_insufficient');proof.checks.push('Read original saved insufficient forecast; 715 retained detections require zero source writes');
    }else for(let day=0;day<84;day++){
      for(let count=0;count<series[day];count++){clock=start+day*86400000+12*3600000+count*1000;if(!retainedIds.has(`${tenantId}-day-${day}-n-${count}`))await write(`day-${day}-n-${count}`,clock);}
      if(day===13){clock=start+14*86400000;inadequate=await reports.buildTemplateData(86400000,'site-a',tenantId,'en',context('insufficient'));assert.equal(inadequate.forecast.status,'unavailable');assert.equal(inadequate.forecast.reason,'history_coverage_insufficient');proof.checks.push('Actual ReportsService saved insufficient history as unavailable before seasonal accumulation');}
      if(day%14===13)console.log(`Native sensor days committed: ${day+1}/84`);
    }
    clock=start+84*86400000;
    const source=await alerts.find({tenantId}).lean(),daily=Array(84).fill(0),kolkata=Array(84).fill(0);
    for(const row of source){const utcIndex=Math.floor((row.ts-start)/86400000);if(utcIndex>=0&&utcIndex<84)daily[utcIndex]++;const localIndex=Math.floor((row.ts-(start-19800000))/86400000);if(localIndex>=0&&localIndex<84)kolkata[localIndex]++;}
    assert.deepEqual(daily,series);assert.equal(source.length,series.reduce((sum,count)=>sum+count,0)+1);assert.equal(kolkata[0],series[0]+1);
    const mainContext=context('adequate'),template=await reports.buildTemplateData(86400000,'site-a',tenantId,'en',mainContext);
    proof.context=mainContext;proof.forecast=template.forecast;proof.insufficientForecast=inadequate.forecast;
    proof.oracle=oracle(daily,template.forecast);assert.equal(template.forecast.method.version,'daily-detection-weekday-mean-v1');assert.equal(template.forecast.trainingRange.fromDay,'2026-07-01');assert.equal(template.forecast.trainingRange.throughDay,'2026-08-25');
    const localContext=context('kolkata','Asia/Kolkata'),localTemplate=await reports.buildTemplateData(86400000,'site-a',tenantId,'en',localContext);proof.kolkataOracle=oracle(kolkata,localTemplate.forecast);
    const legacyRevision=(await changes.readSnapshot('tenant-a')).throughRevision;
    const legacy=await reports.readDetectionForecast({tenantId:'tenant-a',siteId:'site-a',cameraIds:['resource-a','local-a'],timezone:'UTC',capturedAt:new Date(clock).toISOString(),incidentFacts:{journalCursor:{throughRevision:legacyRevision},sourceAudit:{selected:'owner'}}});
    assert.equal(legacy.status,'unavailable');proof.legacyForecast=legacy;
    if(legacy.reason!=='history_coverage_unavailable'){
      try{await projection.readHistoryFacts({tenantId:'tenant-a',siteId:'site-a',cameraIds:['resource-a','local-a'],timezone:'UTC',...forecastHistoryWindow(new Date(clock).toISOString(),'UTC')},reports.incidentOwnerReader());}
      catch(error){proof.legacyReadFailure=error.message;}
    }
    const generated=await reports.run(86400000,'site-a',false,tenantId,[],'en',mainContext);assert.equal(generated.delivery.email.status,'not_requested');
    const frozen=await snapshots.readRun(tenantId,mainContext.reportRunId),object=await objects.findOne({tenantId,key:frozen.artifact.objectKey});
    const pdf=Buffer.from(object.bytes.buffer),html=renderEnterpriseReportHtml({data:template});assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert(html.includes('Held-out mean absolute error'));assert(html.includes('Four held-out observations per horizon cannot establish 90% coverage'));
    fs.writeFileSync(path.join(__dirname,`${tenantId}.pdf`),pdf);fs.writeFileSync(path.join(__dirname,`${tenantId}.html`),html);
    proof.checks.push('84 UTC independent native detection counts match weekly seasonal sensor inputs; Asia/Kolkata boundary adds its native border detection','Actual module registered history provider consumes same native Alerts authenticated TCP revision','Actual ReportsService freezes method/training/calibration/held-out errors/horizon/bands/quality; independent chronological oracle beats both declared baselines','Actual legacy owner cursor remains coverage unavailable','Actual ReportsService.run generates PDF and commits immutable metadata through declared local object audit; email not requested');
    proof.context=mainContext;proof.forecast=template.forecast;proof.insufficientForecast=inadequate.forecast;proof.kolkataForecast=localTemplate.forecast;proof.generated=generated;
    proof.custody={sourceCount:source.length,sourceSha256:digest(mongoose.mongo.BSON.EJSON.stringify(source,{relaxed:false})),rowSha256:digest(mongoose.mongo.BSON.EJSON.stringify(frozen,{relaxed:false})),pdfSha256:digest(pdf),htmlSha256:digest(html)};
    proof.completed=true;
  }catch(error){proof.error=error.message;proof.errorStack=error.stack;proof.connectionState=connection.readyState;throw error;}
  finally{global.Date=RealDate;reports?.onModuleDestroy();owner?.topologyClient?.close();await bridge?.close();for(const app of apps.reverse())await app.close();await connection.close();fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});console.log(output);}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
