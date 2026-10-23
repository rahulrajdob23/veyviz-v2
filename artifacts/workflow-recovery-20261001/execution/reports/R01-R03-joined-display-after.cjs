'use strict';
// One native preview -> original generation/delivery -> source observation -> frozen replay -> explicit refresh.
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{spawn}=require('node:child_process'),mongoose=require('mongoose');
const {Module,ForbiddenException}=require('@nestjs/common'),{NestFactory,Reflector}=require('@nestjs/core');
const {I18nModule,I18nJsonLoader}=require('nestjs-i18n');
const {freePort,tcpOwner,deadline,safeError}=require('../ai-sync/runtime.cjs');
const root=path.resolve(__dirname,'../../../..'),runId=randomUUID(),tenantId=`report-chain-${runId}`;
const dbName=`report_chain_${runId.replaceAll('-','')}`,uri='mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const prefix=path.join(__dirname,`R01-R03-display-after-${new Date().toISOString().replaceAll(':','-')}-${runId}`);
const spec='apps/web/tests/e2e/report-preview-generation-output-connected-owner.spec.ts',email=`g-${runId.slice(0,8)}@fixture.invalid`;
const sha=x=>createHash('sha256').update(Buffer.isBuffer(x)||typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const cleanup=[],sources=[],effects={writes:0,signs:0,renders:0,notifications:[],workflows:[]};let domain,smtp;
const proof={runId,tenantId,dbName,capturedAt:new Date().toISOString(),stage:'preflight',completed:false,limits:[
 'Actual compiled Web/BFF and native scoped Gateway/Topology/Alerts/Reports TCP/Mongo; genuine PDFKit original-object generation, native outbox and loopback SMTP MIME. No fulfilled product responses.',
 'Synthetic human identity/grants/admission inputs and one native Alert Type/camera/site fixture; actual canonical episode open/observe commits. Notification/workflow leaves are capped local capture, never external sends.',
 'StorageService uses a declared owned Mongo-backed object SDK leaf; signed locator is loopback-only, public download uses native guarded artifact route and verifies actual bytes. No cloud access/physical sensors/recognition accuracy.',
 'Unserved Analytics/LPR/Watchlist/Recordings owners remain unavailable; no fake available aggregate or zero. One report email recipient fixture.invalid, maximum one SMTP submission.',
 'Native Date/clock unchanged. Exact source/dist loaded guards and independent cold connections; no row fabrication, backfill, DB drop or prior-receipt mutation.'
]};
function product(owner,file){const source=path.join(root,'services',owner,'src',`${file}.ts`),dist=path.join(root,'services',owner,'dist',owner==='reports'?'services/reports/src':'',`${file}.js`);
 assert(fs.statSync(dist).mtimeMs>=fs.statSync(source).mtimeMs,`stale_owner:${owner}/${file}`);sources.push({source:path.relative(root,source),dist:path.relative(root,dist),sourceSha256:sha(fs.readFileSync(source)),distSha256:sha(fs.readFileSync(dist))});return require(dist);}
function mark(stage){proof.stage=stage;console.log(`[generation-delivery-browser] ${stage}`);}
async function assertFree(port){const server=net.createServer();await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});await new Promise(ok=>server.close(ok));}
function exited(p){return new Promise((ok,no)=>{if(p.exitCode!==null||p.signalCode!==null)return ok(p.exitCode);p.once('error',no);p.once('exit',ok);});}
function child(args,env,log){const fd=fs.openSync(log,'wx');cleanup.push(()=>fs.closeSync(fd));const p=spawn(process.execPath,args,{cwd:path.join(root,'apps/web'),env,stdio:['ignore',fd,fd],windowsHide:true});p.on('error',e=>p.fixtureError=safeError(e));cleanup.push(async()=>{if(p.exitCode===null&&p.signalCode===null){const end=exited(p);p.kill();await deadline(end,'child_stop',5000);}});return p;}
const prepared=JSON.parse(fs.readFileSync(path.join(__dirname,'R01-R03-display-after-prepared-pins.json'),'utf8'));
const nativePins=new Map(prepared.native.map(p=>[p.dist,p]));
const NativeModule=require('node:module'),originalLoad=NativeModule._load;
NativeModule._load=function(request,parent,isMain){const resolved=NativeModule._resolveFilename(request,parent,isMain);if(typeof resolved==='string'&&resolved.endsWith('.js')){const rel=path.relative(root,resolved).split(path.sep).join('/');if(/^(services|libs)\/.*\/dist\//.test(rel)){const pin=nativePins.get(rel);assert(pin,'Unprepared native dependency:'+rel);assert.equal(sha(fs.readFileSync(resolved)),pin.distSha256,rel);assert.equal(sha(fs.readFileSync(path.join(root,pin.source))),pin.sourceSha256,pin.source);}}return originalLoad.apply(this,arguments);};
async function main(){try{
 for(const [file,h]of Object.entries(prepared.helpers))assert.equal(sha(fs.readFileSync(path.join(__dirname,file))),h,file);
 for(const [file,h]of Object.entries(prepared.web))assert.equal(sha(fs.readFileSync(path.join(root,'apps/web',file))),h,file);
 assert(dbName.length<=63); for(const p of prepared.native){assert.equal(sha(fs.readFileSync(path.join(root,p.source))),p.sourceSha256,p.source);assert.equal(sha(fs.readFileSync(path.join(root,p.dist))),p.distSha256,p.dist);assert(fs.statSync(path.join(root,p.dist)).mtimeMs>=fs.statSync(path.join(root,p.source)).mtimeMs,p.source);} 
 await assertFree(3001);await assertFree(3100);
 const build=path.join(root,'apps/web/.next/BUILD_ID'),webSources=['app/[locale]/reports/template/page.tsx','app/[locale]/reports/page.tsx','components/dashboard/hub-dashboard.tsx','lib/report-delivery-status.ts','lib/report-run.ts','i18n/messages/reports.ts','i18n/messages/dashboard.ts','app/web-api/reports/run/route.ts'];
 for(const file of webSources)assert(fs.statSync(build).mtimeMs>=fs.statSync(path.join(root,'apps/web',file)).mtimeMs,`stale_web:${file}`);
 proof.buildId=fs.readFileSync(build,'utf8').trim();assert.equal(proof.buildId,prepared.webBuildId,'Review fresh Web build pin before launch');
 proof.hashes={runner:sha(fs.readFileSync(__filename)),spec:sha(fs.readFileSync(path.join(root,spec))),webSources:Object.fromEntries(webSources.map(f=>[f,sha(fs.readFileSync(path.join(root,'apps/web',f)))]))};
 for(const k of Object.keys(process.env))if(/^(SMTP_|CLAMAV_|API_BASE_|REPORT_EMAIL_TO$|REPORTS_GATEWAY_BASE_URL$|INTERNAL_SERVICE_TOKEN_FILE$|REPORT_SUMMARY_LLM_API_KEY$|REDIS_URL_FILE$)/.test(k))delete process.env[k];
 Object.assign(process.env,{NODE_ENV:'test',INTERNAL_SERVICE_TOKEN:randomUUID(),INTERNAL_SERVICE_TLS_ENABLED:'false',REPORTS_SERVICE_TLS_ENABLED:'false',REPORT_SUMMARY_LLM_ENABLED:'false',REPORTS_NATS_PUBLISH_ENABLED:'false',REPORT_RENDERER:'pdfkit',REPORT_EMAIL_ENABLED:'true',REPORTS_INCIDENT_SOURCE_MODE:'owner',GCS_REPORTS_BUCKET:`fixture-generation-${runId}`,REDIS_URL:''});
 for(const owner of ['TOPOLOGY','ALERTS','ANALYTICS','LPR','WATCHLIST','RECORDINGS'])Object.assign(process.env,{[`${owner}_SERVICE_HOST`]:'127.0.0.1',[`${owner}_SERVICE_TLS_ENABLED`]:'false'});
 for(const owner of ['ANALYTICS','LPR','WATCHLIST','RECORDINGS'])process.env[`${owner}_SERVICE_PORT`]=String(await freePort());
 const conn=await deadline(mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:15000}).asPromise(),'mongo');cleanup.push(()=>conn.close());
 const actual=(name,owner,file,schema)=>conn.model(name,product(owner,file)[schema]);
 const generic=name=>conn.models[name]??conn.model(name,new mongoose.Schema({id:String},{strict:false,id:false,versionKey:false}),name);
 mark('actual owned Topology and empty Alerts snapshot');
 const sites=actual('GenerationSites','topology','models/site.model','SiteSchema'),cameras=actual('GenerationCameras','topology','models/camera.model','CameraSchema');
 await sites.create([{tenantId,id:'siteA',name:'Synthetic Site A'},{tenantId,id:'siteB',name:'Synthetic Site B'}]);
 await cameras.create([{tenantId,id:'registryA',cameraId:'cameraA',siteId:'siteA',agentId:'fixture',name:'Synthetic A camera',rtspUrl:'rtsp://example.invalid/unused'},
 {tenantId,id:'registryB',cameraId:'cameraB',siteId:'siteB',agentId:'fixture',name:'Synthetic B camera',rtspUrl:'rtsp://example.invalid/unused'}]);
 const {TopologyDomainController}=product('topology','domains/topology/topology.controller'),{TopologyDomainService}=product('topology','domains/topology/topology.service');
 const {SitesService}=product('topology','services/sites.service'),{CamerasService}=product('topology','services/cameras.service'),{HttpRpcExceptionFilter}=product('reports','http-rpc-exception.filter');
 const topologyIam={resolveAllowedCameraIdsForPermission:async input=>{
  assert.equal(input.tenantId,tenantId);assert.equal(input.principalType,'user');assert.deepEqual(input.principalIds,['local-admin']);
  assert.equal(input.permissionId,'topology.sites.read');return new Set(['registryA','cameraA','registryB','cameraB']);
 }};
 proof.limits.push('Topology IAM scope is the same declared controlled human-input leaf as Gateway scope; this is not native IAM resolution proof. Native Topology filtering executes against actual camera records.');
 const topologyPort=await freePort(),topology=await tcpOwner([TopologyDomainController],[{provide:TopologyDomainService,useValue:new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites),undefined,undefined,undefined,undefined,topologyIam)}],topologyPort,new HttpRpcExceptionFilter());cleanup.push(()=>topology.close());process.env.TOPOLOGY_SERVICE_PORT=String(topologyPort);
 const alerts=actual('GenerationAlerts','alerts','models/alert.model','AlertSchema'),types=actual('GenerationTypes','alerts','models/alert-type.model','AlertTypeSchema');
 const changes=actual('GenerationChanges','alerts','models/alerts-incident-change.model','AlertsIncidentChangeSchema'),cursors=actual('GenerationChangeCursor','alerts','models/alerts-incident-change.model','AlertsIncidentChangeCursorSchema');
 const {AlertsIncidentChangesService}=product('alerts','services/alerts-incident-changes.service'),{AlertTypesService}=product('alerts','services/alert-types.service');
 const changeOwner=new AlertsIncidentChangesService(changes,cursors,alerts);await changeOwner.onModuleInit();
 const {AlertsDomainService}=product('alerts','domains/alerts/alerts.service'),{AlertsDomainController}=product('alerts','domains/alerts/alerts.controller');
 const journalRows=actual('GenerationJournal','alerts','models/alerts-incident-journal.model','AlertsIncidentJournalSchema');
 const journalCursors=actual('GenerationJournalCursor','alerts','models/alerts-incident-journal.model','AlertsIncidentJournalCursorSchema');
 const {AlertsIncidentJournalService}=product('alerts','services/alerts-incident-journal.service'),{AppService}=product('alerts','app.service');
 const incidents=actual('JoinedIncidents','alerts','models/alert-incident.model','AlertIncidentSchema');
 const typeOwner=new AlertTypesService(types);await typeOwner.create({key:'report_joined_crowd',label:'Synthetic report joined crowd',category:'operational',defaultSeverity:'medium',enabled:true},tenantId);
 await Promise.all([alerts,incidents,journalRows,journalCursors,changes,cursors].map(m=>m.createIndexes()));
 const noAlertEffects=async event=>{assert(effects.notifications.length<2);effects.notifications.push(event.id);};
 const alertRuntime=new AppService(alerts,generic('alert_camera_copies'),generic('alert_zones'),generic('alert_agents'),new AlertTypesService(types),
  {isEnabled:()=>false},{notify:noAlertEffects},{},{ensureEnqueued:async event=>{assert(effects.workflows.length<3);effects.workflows.push(event.aggregateId);}},incidents,new AlertsIncidentJournalService(journalRows,journalCursors),changeOwner);
 cleanup.push(()=>{alertRuntime.topologyClient?.close();alertRuntime.redis?.disconnect();});
 const alertDomain=new AlertsDomainService(alertRuntime,new AlertTypesService(types),undefined,undefined,undefined,undefined,undefined,alerts,types,changeOwner);
 const alertPort=await freePort(),alertApp=await tcpOwner([AlertsDomainController],[{provide:AlertsDomainService,useValue:alertDomain}],alertPort,new HttpRpcExceptionFilter());cleanup.push(()=>alertApp.close());process.env.ALERTS_SERVICE_PORT=String(alertPort);
 const {startSmtp}=require('./R01-R03-loopback-smtp.cjs');
 smtp=await startSmtp(conn,tenantId,email);cleanup.push(()=>smtp.close());
 Object.assign(process.env,{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.port),SMTP_SECURE:'false',SMTP_USER:'fixture',SMTP_PASS:randomUUID(),SMTP_FROM:'sender@fixture.invalid'});
 const {ReportSettingsService}=product('reports','services/report-settings.service'),settingsModel=actual('GenerationSettings','reports','models/report-settings.model','ReportSettingsSchema');
 const {ReportSnapshotsService}=product('reports','services/report-snapshots.service'),runs=actual('GenerationRuns','reports','models/report-run.model','ReportRunSchema');
 const jobs=actual('GenerationJobs','reports','models/delivery-job.model','DeliveryJobSchema'),attempts=actual('GenerationAttempts','reports','models/delivery-attempt.model','DeliveryAttemptSchema'),events=actual('GenerationDeliveryEvents','reports','models/report-delivery-event.model','ReportDeliveryEventSchema');
 const objects=conn.collection('fixture_generation_objects');await objects.createIndex({tenantId:1,key:1},{unique:true});
 await Promise.all([runs,settingsModel,jobs,attempts,events].map(m=>m.createIndexes()));
 const settings=new ReportSettingsService(settingsModel),snapshots=new ReportSnapshotsService(runs);
 const configure=siteIds=>domain.reportSettingsSet({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,emails:[email],locale:'en',timezone:'UTC',schedule:{enabled:false},delivery:{email:{enabled:true,useConfiguredRecipients:true,recipientSites:[{email,siteIds}]}}});
 const {StorageService}=product('reports','services/storage.service'),storage=Object.create(StorageService.prototype);storage.defaultSignedTtlSeconds=60;
 storage.storage={bucket:bucket=>{assert.equal(bucket,process.env.GCS_REPORTS_BUCKET);return{file:(key,options)=>{
  const read=async()=>{const row=await objects.findOne({tenantId,key,...(options?.generation?{generation:options.generation}:{})});if(!row)throw Object.assign(Error('Owned artifact unavailable'),{code:404});return row;};
  return{save:async(bytes,input)=>{assert.equal(input.preconditionOpts.ifGenerationMatch,0);assert.equal(bytes.subarray(0,5).toString(),'%PDF-');effects.writes++;const result=await objects.updateOne({tenantId,key},{$setOnInsert:{tenantId,key,generation:randomUUID(),bytes:Buffer.from(bytes),createdAt:new Date().toISOString(),metadata:input.metadata.metadata}},{upsert:true});if(!result.upsertedCount)throw Object.assign(Error('Already exists'),{code:412});},
   getMetadata:async()=>{const row=await read();return[{generation:row.generation,size:String(row.bytes.length()),contentType:'application/pdf',timeCreated:row.createdAt,metadata:row.metadata}];},download:async()=>[Buffer.from((await read()).bytes.buffer)],
   getSignedUrl:async input=>{assert.equal(input.queryParams.generation,options?.generation);effects.signs++;    return['http://127.0.0.1:1/fixture-only/original-pdf'];}};
 }};}};
 const {ReportsService}=product('reports','services/reports.service'),{ReportSummaryLlmService}=product('reports','services/report-summary-llm.service'),{DeliveryOutboxService}=product('reports','services/delivery-outbox.service');
 const outbox=new DeliveryOutboxService(jobs,attempts,events);outbox.requestDrain=()=>{};cleanup.push(()=>outbox.onModuleDestroy());
 const projectionModels=product('reports','models/incident-projection.model'),{ReportIncidentProjectionService}=product('reports','services/report-incident-projection.service');
 const model=prefix=>conn.model(projectionModels[prefix+'Entity'].name,projectionModels[prefix+'Schema']);
 const projection=new ReportIncidentProjectionService(model('ReportIncidentProjectionCursor'),model('ReportIncidentDetection'),model('ReportIncidentMutation'),model('ReportIncidentTimeBucket'),model('ReportIncidentTimeBucketCursor'));await projection.onModuleInit();
 const reports=new ReportsService(...['occupancy_counts','alerts_copy','camera_live_states','recordings','report_agents','report_cameras','perimeters','perimeter_events','scheduled_report_ticks'].map(generic),storage,settings,new ReportSummaryLlmService(),snapshots,undefined,outbox,undefined,projection);
 const render=reports.renderBrandedPdf.bind(reports);reports.renderBrandedPdf=async(...args)=>{effects.renders++;proof.renderInput=JSON.parse(JSON.stringify(args[0]));return render(...args);};cleanup.push(()=>reports.onModuleDestroy());
 const {ReportsDomainService}=product('reports','domains/reports/reports.service'),{ReportsDomainController}=product('reports','domains/reports/reports.controller'),{ReportsTenantPurgeService}=product('reports','domains/reports/tenant-purge.service');
 domain=new ReportsDomainService(settings,reports,outbox);
 const nativeReportRun=domain.run.bind(domain);domain.run=async(...args)=>{
  try{return await nativeReportRun(...args);}catch(error){(proof.ownerFailures??=[]).push(safeError(error));throw error;}
 };await configure(['siteA']);
 const reportPort=await freePort(),owner=await tcpOwner([ReportsDomainController],[{provide:ReportsDomainService,useValue:domain},{provide:ReportsTenantPurgeService,useValue:{purgeTenant:()=>{throw new ForbiddenException('Outside fixture');}}}],reportPort,new HttpRpcExceptionFilter());cleanup.push(()=>owner.close());process.env.REPORTS_SERVICE_HOST='127.0.0.1';process.env.REPORTS_SERVICE_PORT=String(reportPort);
 mark('actual scoped Gateway and cold diagnostic leaf');
 const {ReportsController}=product('api-gateway','api/reports/reports.controller'),{ReportsService:ReportsProxy}=product('api-gateway','services/reports.service'),{ReportSettingsService:SettingsProxy}=product('api-gateway','services/report-settings.service');
 const {SitesController}=product('api-gateway','api/sites/sites.controller'),{SitesService:SitesProxy}=product('api-gateway','api/sites/sites.service');
 const {PermissionsResolverService}=product('api-gateway','auth/permissions-resolver.service'),{RolesGuard}=product('api-gateway','auth/roles.guard'),{PermissionsGuard}=product('api-gateway','auth/permissions.guard');
 const {AppI18nService}=product('api-gateway','i18n/app-i18n.service'),{RequestLanguageResolver}=product('api-gateway','i18n/request-language.resolver'),{ProblemDetailsFilter}=product('api-gateway','common/problem.filter');
 const grants={resolvePermissions:async()=>['report.template_data.read','report.summary.read','report.jobs.execute','report.recipients.read','report.recipients.configure','topology.sites.read'],resolveAllowedCameraIds:async()=>['registryA','cameraA','registryB','cameraB'],hasAnyScopedPermission:async()=>false,recordPolicyDecision:async()=>{}};
 class GatewayModule{}Module({imports:[I18nModule.forRoot({fallbackLanguage:'en',loader:I18nJsonLoader,loaderOptions:{path:path.join(root,'services/api-gateway/src/i18n'),watch:false},resolvers:[RequestLanguageResolver]})],controllers:[ReportsController,SitesController],providers:[ReportsProxy,SettingsProxy,SitesProxy,AppI18nService,{provide:PermissionsResolverService,useValue:grants}]})(GatewayModule);
 const gateway=await deadline(NestFactory.create(GatewayModule,{logger:false,abortOnError:false}),'gateway');cleanup.push(()=>gateway.close());for(const t of [ReportsProxy,SettingsProxy,SitesProxy])cleanup.push(()=>gateway.get(t).alertsClient?.close());
 gateway.use((req,_res,next)=>{if(req.headers.authorization==='Bearer local-e2e-access-token-admin')req.user={sub:'local-admin',tenantId,principalType:'user',principalIds:['local-admin'],roles:['admin'],permissions:[],raw:{}};next();});
 gateway.useGlobalGuards(new RolesGuard(new Reflector()),new PermissionsGuard(new Reflector(),grants));gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
 const {ClientProxyFactory,Transport}=require('@nestjs/microservices'),{firstValueFrom,timeout}=require('rxjs');
 const alertClient=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:alertPort}});cleanup.push(()=>alertClient.close());
 const rpc=(cmd,payload)=>firstValueFrom(alertClient.send({cmd},{...payload,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000)));
 const ruleId='report-rule-'+runId,episodeId='report-episode-'+runId;
 const openedAt=new Date(Date.now()-5000).toISOString();
 const opening={tenantId,ruleId,episodeId,ruleRevisionId:'revision-'+runId,ruleHash:'fixture-rule-hash',registryId:'registryA',cameraId:'cameraA',siteId:'siteA',calibrationVersion:1,geometryId:'geometryA',geometryRevisionId:'geometry-revision-'+runId,geometryHash:'fixture-geometry-hash',alertTypeKey:'report_joined_crowd',openedAt,sourceEventId:'open-'+runId,measurementBindingIds:['bindingA'],measuredEvidence:{queueDepth:2,fixture:true}};
 assert.equal((await rpc('alerts.rule-episode.open',opening)).data.status,'accepted');
 const cold=async()=>{const c=await mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000,autoCreate:false,autoIndex:false}).asPromise();try{
  const rows=await c.collection(runs.collection.name).find({tenantId}).sort({reportRunId:1}).toArray();
  return {renderInput:proof.renderInput,runs:rows,objects:await c.collection(objects.collectionName).find({tenantId}).sort({key:1}).toArray(),jobs:await c.collection(jobs.collection.name).find({tenantId}).toArray(),attempts:await c.collection(attempts.collection.name).find({tenantId}).toArray(),smtp:smtp.metrics,sourceCounts:{alerts:await c.collection(alerts.collection.name).countDocuments({tenantId}),journal:await c.collection(journalRows.collection.name).countDocuments({tenantId})}};
 }finally{await c.close();}};
 const leafControl=randomUUID();gateway.use('/qa/report-chain',async(req,res)=>{if(req.headers['x-qa-leaf-control']!==leafControl)return res.status(403).end();try{
  if(req.method==='POST'){if(req.query.operation==='drain')return res.json(await outbox.processDueJobs());assert.equal(req.query.operation,'observe');const occurredAt=new Date().toISOString(),ack=await rpc('alerts.rule-episode.observe',{tenantId,ruleId,episodeId,sourceEventId:'observe-'+runId,occurredAt,measuredEvidence:{queueDepth:3,fixture:true}});assert.equal(ack.data.status,'accepted');return res.json({ack,occurredAt});}
  if(req.method!=='GET')return res.status(405).end();return res.json(await cold());
 }catch(error){res.status(500).json({name:error.name,message:String(error.message).slice(0,200)});}});
 await deadline(gateway.listen(3001,'127.0.0.1'),'gateway_listen');const gatewayUrl='http://127.0.0.1:3001',webUrl='http://127.0.0.1:3100';
 for(const route of ['/api/sites','/api/reports/recipients','/api/reports/history']){
  const response=await fetch(gatewayUrl+route,{headers:{authorization:'Bearer local-e2e-access-token-admin'},signal:AbortSignal.timeout(10000)});
  (proof.preflight??=[]).push({route,status:response.status,body:await response.json()});assert.equal(response.status,200,`preflight:${route}`);
 }
 const manifest=`${prefix}-manifest.json`;fs.writeFileSync(manifest,JSON.stringify({runId,tenantId,dbName,gatewayUrl,webUrl,leafControl,evidencePrefix:prefix,email},null,2),{flag:'wx'});
 const upstreams=path.join(__dirname,'../notifications-ui/local-upstreams.cjs');proof.hashes.localUpstreams=sha(fs.readFileSync(upstreams));
 const env={...process.env,NODE_ENV:'production',APP_HOST:'127.0.0.1',API_BASE_CORE:gatewayUrl,API_BASE_ALERTS:'http://api-gateway-alerts:3001',API_BASE_TOPOLOGY:'http://api-gateway-core:3001',API_BASE_REPORTS:'http://api-gateway-core:3001',E2E_AUTH_MODE:'local',E2E_DEFAULT_TENANT:tenantId,KEYCLOAK_ALLOWED_TENANTS:tenantId,NEXTAUTH_SECRET:'playwright-smoke-secret-2026',NEXTAUTH_URL:webUrl,E2E_WEB_BASE_URL:webUrl,E2E_WEB_NO_SERVER:'1',REPORT_PREVIEW_GENERATION_CHAIN_MANIFEST:manifest};
 mark('fresh compiled Web startup');const web=child(['--require',upstreams,require.resolve('next/dist/bin/next',{paths:[path.join(root,'apps/web')]}),'start','-p','3100','-H','127.0.0.1'],env,`${prefix}-web.log`);
 let ready=false;const until=Date.now()+45000;while(Date.now()<until){if(web.fixtureError||web.exitCode!==null||web.signalCode!==null)throw Error('Owned Web startup failed');try{if((await fetch(webUrl+'/en/reports',{signal:AbortSignal.timeout(1000)})).status<500){ready=true;break;}}catch{}await new Promise(ok=>setTimeout(ok,250));}assert(ready,'Web startup deadline');
 mark('connected native generation/refusal consumers');const browser=child([require.resolve('@playwright/test/cli',{paths:[path.join(root,'apps/web')]}),'test','tests/e2e/report-preview-generation-output-connected-owner.spec.ts','--project=chromium','--workers=1','--retries=0','--reporter=line',`--output=${prefix}-test-results`],env,`${prefix}-browser.log`);
 assert.equal(await deadline(exited(browser),'browser',240000),0,'Retain actual failure; no oracle waived');const finalCold=await cold();assert.equal(finalCold.runs.length,2);assert.equal(finalCold.objects.length,1);assert.equal(finalCold.jobs.length,1);assert.equal(finalCold.attempts.length,1);assert.equal(smtp.metrics.accepted,1);assert.equal(smtp.metrics.failures.length,0);proof.independentCold=finalCold;
 for(const p of prepared.native){assert.equal(sha(fs.readFileSync(path.join(root,p.source))),p.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,p.dist))),p.distSha256);}

 for(const p of sources){assert.equal(sha(fs.readFileSync(path.join(root,p.source))),p.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,p.dist))),p.distSha256);}for(const [file,h]of Object.entries(prepared.web))assert.equal(sha(fs.readFileSync(path.join(root,'apps/web',file))),h);proof.nativePins=prepared.native;proof.completed=true;mark('complete');
 }catch(e){proof.error=safeError(e);process.exitCode=1;}finally{NativeModule._load=originalLoad;for(const close of cleanup.reverse())try{await deadline(Promise.resolve().then(close),'cleanup',10000);}catch(e){(proof.cleanupErrors??=[]).push(safeError(e));proof.completed=false;process.exitCode=1;}proof.sources=sources;proof.effects=effects;proof.smtp=smtp?.metrics;fs.writeFileSync(`${prefix}.json`,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({receipt:path.basename(`${prefix}.json`),completed:proof.completed,stage:proof.stage,error:proof.error}));}}
main().catch(e=>{console.error(safeError(e));process.exitCode=1;});
