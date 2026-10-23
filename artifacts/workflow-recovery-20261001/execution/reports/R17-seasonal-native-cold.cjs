'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net'),{createHash}=require('node:crypto');
const digest=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
async function main(){
  assert.equal(process.env.R17_NATIVE_GATE_ADMISSION,'granted');assert(process.env.INTERNAL_SERVICE_TOKEN);delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const filename=process.argv[2],proof=JSON.parse(fs.readFileSync(filename));assert.equal(proof.completed,true);
  require('reflect-metadata');const mongoose=require('mongoose'),{NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common'),{Transport}=require('@nestjs/microservices');
  const root='E:/vw/wf-r17',load=(service,file)=>require(path.join(root,'services',service,'dist',service==='reports'?`services/reports/src/${file}`:file));
  const {AlertSchema}=load('alerts','models/alert.model'),{AlertsIncidentChangeSchema,AlertsIncidentChangeCursorSchema}=load('alerts','models/alerts-incident-change.model');
  const {AlertsIncidentChangesService}=load('alerts','services/alerts-incident-changes.service'),{AlertsDomainService}=load('alerts','domains/alerts/alerts.service'),{AlertsDomainController}=load('alerts','domains/alerts/alerts.controller');
  const {ReportsService}=load('reports','services/reports.service'),{ReportSnapshotsService}=load('reports','services/report-snapshots.service'),{ReportRunSchema}=load('reports','models/report-run.model');
  const {ReportIncidentProjectionService}=load('reports','services/report-incident-projection.service'),pm=load('reports','models/incident-projection.model');
  const {ReportsModule}=load('reports','modules/reports.module'),{REPORT_FORECAST_HISTORY_READER}=load('reports','services/report-forecast-owner-adapter');
  const {StorageService}=load('reports','services/storage.service'),{renderEnterpriseReportHtml}=load('reports','services/report-html.renderer');
  const connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:proof.dbName,serverSelectionTimeoutMS:3000}).asPromise();
  const RealDate=global.Date,clock=RealDate.parse(proof.context.generatedAt);const ControlledDate=class Date extends RealDate{constructor(...args){super(...(args.length?args:[clock]));}static now(){return RealDate.now();}};
  const generic=name=>connection.model(`Cold_${name}`,new mongoose.Schema({id:String},{strict:false,id:false,versionKey:false}),name);
  const alerts=connection.model('ColdAlerts',AlertSchema,'alerts'),changeRows=connection.model('ColdChanges',AlertsIncidentChangeSchema,'alerts_incident_changes'),cursors=connection.model('ColdCursor',AlertsIncidentChangeCursorSchema,'alerts_incident_change_cursors');
  const changes=new AlertsIncidentChangesService(changeRows,cursors,alerts);let app,bridge,reports;
  try{
    process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';process.env.REPORT_SUMMARY_LLM_ENABLED='false';
    const socket=net.createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
    class AlertsReader{};Module({controllers:[AlertsDomainController],providers:[{provide:AlertsDomainService,useValue:new AlertsDomainService({},undefined,undefined,undefined,undefined,undefined,undefined,alerts,undefined,changes)}]})(AlertsReader);
    app=await NestFactory.createMicroservice(AlertsReader,{transport:Transport.TCP,options:{host:'127.0.0.1',port},logger:false,abortOnError:false});await app.listen();process.env.ALERTS_SERVICE_HOST='127.0.0.1';process.env.ALERTS_SERVICE_PORT=String(port);
    const model=prefix=>connection.model(`Seasonal_${prefix}`,pm[`${prefix}Schema`]);
    const projection=new ReportIncidentProjectionService(model('ReportIncidentProjectionCursor'),model('ReportIncidentDetection'),model('ReportIncidentMutation'),model('ReportIncidentTimeBucket'),model('ReportIncidentTimeBucketCursor'));
    const provider=Reflect.getMetadata('providers',ReportsModule).find(value=>value.provide===REPORT_FORECAST_HISTORY_READER);class Bridge{};Module({providers:[{provide:ReportIncidentProjectionService,useValue:projection},provider]})(Bridge);bridge=await NestFactory.createApplicationContext(Bridge,{logger:false,abortOnError:false});
    const runs=connection.model('ColdRuns',ReportRunSchema,'report_runs'),snapshots=new ReportSnapshotsService(runs),objects=connection.collection('r17_local_artifact_objects');
    const storage=Object.create(StorageService.prototype);storage.storage={bucket:bucket=>({file:(key,options)=>{const read=async()=>{const row=await objects.findOne({tenantId:proof.tenantId,key,generation:options?.generation});assert(row);return row;};return{getMetadata:async()=>{const row=await read();return[{generation:row.generation,size:String(row.bytes.length()),contentType:'application/pdf',timeCreated:row.createdAt,metadata:row.metadata}];},download:async()=>[Buffer.from((await read()).bytes.buffer)],save:async()=>{throw Error('Cold artifact write forbidden');}};}})};
    reports=new ReportsService(...['occupancy_counts','alerts_copy','camera_live_states','recordings','report_agents','cameras','perimeters','perimeter_events','scheduled_report_ticks'].map(generic),storage,undefined,undefined,snapshots,undefined,undefined,undefined,projection,bridge.get(REPORT_FORECAST_HISTORY_READER));
    global.Date=ControlledDate;
    const source=await alerts.find({tenantId:proof.tenantId}).lean();assert.equal(source.length,715);assert.equal(digest(mongoose.mongo.BSON.EJSON.stringify(source,{relaxed:false})),proof.custody.sourceSha256);
    const live=await reports.readIncidentFactsSource(proof.tenantId,'site-a',['resource-a','local-a'],RealDate.parse(proof.context.from),clock,'UTC','owner');
    const forecast=await reports.readDetectionForecast({tenantId:proof.tenantId,siteId:'site-a',cameraIds:['resource-a','local-a'],timezone:'UTC',capturedAt:proof.context.generatedAt,incidentFacts:{...live,sourceAudit:{selected:'owner'}}});assert.deepEqual(forecast,proof.forecast);
    const legacyRevision=(await changes.readSnapshot('tenant-a')).throughRevision;
    const legacy=await reports.readDetectionForecast({tenantId:'tenant-a',siteId:'site-a',cameraIds:['resource-a','local-a'],timezone:'UTC',capturedAt:proof.context.generatedAt,incidentFacts:{journalCursor:{throughRevision:legacyRevision},sourceAudit:{selected:'owner'}}});assert.equal(legacy.reason,'history_coverage_unavailable');
    const row=await snapshots.readRun(proof.tenantId,proof.context.reportRunId);assert.equal(digest(mongoose.mongo.BSON.EJSON.stringify(row,{relaxed:false})),proof.custody.rowSha256);
    const template=await reports.buildTemplateData(86400000,'site-a',proof.tenantId,'en',proof.context),html=renderEnterpriseReportHtml({data:template});assert.equal(digest(html),proof.custody.htmlSha256);
    const artifact=await reports.readArtifact(proof.tenantId,proof.context.reportRunId,['resource-a'],true),pdf=Buffer.from(artifact.bytesBase64,'base64');assert.equal(digest(pdf),proof.custody.pdfSha256);
    const outcome={completed:true,acceptedFamily:false,input:filename,tenantId:proof.tenantId,checkpointId:proof.checkpointId,
      checks:['Fresh actual native Alerts authenticated TCP + real registered Reports history provider recompute identical stored forecast','Actual legacy current revision reads coverage unavailable','Actual frozen ReportsService consumer preserves exact row/HTML/PDF hashes and authorized native artifact bytes'],
      custody:proof.custody,legacyForecast:legacy,limitations:['Protected Web Reports user route remains unadmitted; renderer browser does not establish that acceptance']};
    const output=filename.replace(/\.json$/,'-cold.json');fs.writeFileSync(output,JSON.stringify(outcome,null,2),{flag:'wx'});console.log(output);
  }finally{global.Date=RealDate;reports?.onModuleDestroy();await bridge?.close();await app?.close();await connection.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
