'use strict';
// Native generated artifact followed by an actual supported recipient assignment revocation.
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{spawn}=require('node:child_process'),mongoose=require('mongoose');
const {Module,ForbiddenException}=require('@nestjs/common'),{NestFactory,Reflector}=require('@nestjs/core');
const {I18nModule,I18nJsonLoader}=require('nestjs-i18n');
const {freePort,tcpOwner,deadline,safeError}=require('../ai-sync/runtime.cjs');
const root=path.resolve(__dirname,'../../../..'),runId=randomUUID(),tenantId=`generation-ui-${runId}`;
const dbName=`generation_ui_${runId.replaceAll('-','')}`,uri='mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const prefix=path.join(__dirname,`generation-delivery-browser-${new Date().toISOString().replaceAll(':','-')}-${runId}`);
const spec='apps/web/tests/e2e/report-generation-delivery-connected-owner.spec.ts',email=`g-${runId.slice(0,8)}@fixture.invalid`;
const sha=x=>createHash('sha256').update(Buffer.isBuffer(x)||typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const cleanup=[],sources=[],barriers=[],effects={writes:0,signs:0,renders:0,smtpConnections:0};let armed=null,domain;
const proof={runId,tenantId,dbName,capturedAt:new Date().toISOString(),stage:'preflight',completed:false,limits:[
 'Actual compiled Web/BFF, guarded Gateway and native Reports/Topology/Alerts TCP/Mongo; native PDFKit and StorageService immutable-generation/digest verification. No fulfilled product routes or manufactured run/delivery replies.',
 'Synthetic tenant/site/camera/settings inputs through native owners. Local E2E identity/IAM/legal and scoped Gateway permission resolver are declared leaves, not Keycloak/live IAM or machine authentication proof.',
 'One declared SDK signing barrier after original committed artifact: actual ReportsDomainService settings mutation reassigns original recipient from siteA to siteB, then native delivery authorization runs. No failure is injected into sendEmail.',
 'SMTP is strictly loopback and connection-counted; any connection fails the proof. No external provider messages, signing/GCS, staging, forecast coverage, or complete report-family claim.',
 'Absent Analytics/LPR/Watchlist/Recordings owners remain genuinely unavailable. Actual empty Alerts snapshot is owner-created from isolated Mongo. Dashboard unrelated reads may be unavailable; no data success is synthesized.',
 'Process Date constructor and clock remain native. No shared withClock usage. Read-only cold diagnostic uses a separate Mongo connection and native snapshot service.'
]};
function product(owner,file){const source=path.join(root,'services',owner,'src',`${file}.ts`),dist=path.join(root,'services',owner,'dist',owner==='reports'?'services/reports/src':'',`${file}.js`);
 assert(fs.statSync(dist).mtimeMs>=fs.statSync(source).mtimeMs,`stale_owner:${owner}/${file}`);sources.push({source:path.relative(root,source),dist:path.relative(root,dist),sourceSha256:sha(fs.readFileSync(source)),distSha256:sha(fs.readFileSync(dist))});return require(dist);}
function mark(stage){proof.stage=stage;console.log(`[generation-delivery-browser] ${stage}`);}
async function assertFree(port){const server=net.createServer();await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});await new Promise(ok=>server.close(ok));}
function exited(p){return new Promise((ok,no)=>{if(p.exitCode!==null||p.signalCode!==null)return ok(p.exitCode);p.once('error',no);p.once('exit',ok);});}
function child(args,env,log){const fd=fs.openSync(log,'wx');cleanup.push(()=>fs.closeSync(fd));const p=spawn(process.execPath,args,{cwd:path.join(root,'apps/web'),env,stdio:['ignore',fd,fd],windowsHide:true});p.on('error',e=>p.fixtureError=safeError(e));cleanup.push(async()=>{if(p.exitCode===null&&p.signalCode===null){const end=exited(p);p.kill();await deadline(end,'child_stop',5000);}});return p;}
async function main(){try{
 await assertFree(3001);await assertFree(3100);
 const build=path.join(root,'apps/web/.next/BUILD_ID'),webSources=['app/[locale]/reports/page.tsx','components/dashboard/hub-dashboard.tsx','lib/report-delivery-status.ts','lib/report-run.ts','i18n/messages/reports.ts','i18n/messages/dashboard.ts'];
 for(const file of webSources)assert(fs.statSync(build).mtimeMs>=fs.statSync(path.join(root,'apps/web',file)).mtimeMs,`stale_web:${file}`);
 proof.buildId=fs.readFileSync(build,'utf8').trim();assert.equal(proof.buildId,'G6mk9yIcCnkxln_evUt2B','Review fresh Web build pin before launch');
 proof.hashes={runner:sha(fs.readFileSync(__filename)),spec:sha(fs.readFileSync(path.join(root,spec))),webSources:Object.fromEntries(webSources.map(f=>[f,sha(fs.readFileSync(path.join(root,'apps/web',f)))]))};
 for(const k of Object.keys(process.env))if(/^(SMTP_|CLAMAV_|API_BASE_|REPORT_EMAIL_TO$|REPORTS_GATEWAY_BASE_URL$|INTERNAL_SERVICE_TOKEN_FILE$|REPORT_SUMMARY_LLM_API_KEY$|REDIS_URL_FILE$)/.test(k))delete process.env[k];
 Object.assign(process.env,{NODE_ENV:'test',INTERNAL_SERVICE_TOKEN:randomUUID(),INTERNAL_SERVICE_TLS_ENABLED:'false',REPORTS_SERVICE_TLS_ENABLED:'false',REPORT_SUMMARY_LLM_ENABLED:'false',REPORTS_NATS_PUBLISH_ENABLED:'false',REPORT_RENDERER:'pdfkit',REPORT_EMAIL_ENABLED:'true',REPORTS_INCIDENT_SOURCE_MODE:'legacy',GCS_REPORTS_BUCKET:`fixture-generation-${runId}`,REDIS_URL:'redis://127.0.0.1:51471'});
 for(const owner of ['TOPOLOGY','ALERTS','ANALYTICS','LPR','WATCHLIST','RECORDINGS'])Object.assign(process.env,{[`${owner}_SERVICE_HOST`]:'127.0.0.1',[`${owner}_SERVICE_TLS_ENABLED`]:'false'});
 for(const owner of ['ANALYTICS','LPR','WATCHLIST','RECORDINGS'])process.env[`${owner}_SERVICE_PORT`]=String(await freePort());
 const conn=await deadline(mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:15000}).asPromise(),'mongo');cleanup.push(()=>conn.close());
 const actual=(name,owner,file,schema)=>conn.model(name,product(owner,file)[schema]);
 const generic=name=>conn.models[name]??conn.model(name,new mongoose.Schema({},{strict:false,id:false,versionKey:false}),name);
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
 const noAlertEffects=async()=>{throw Error('Alert effects outside this report-generation fixture');};
 const alertRuntime=new AppService(alerts,generic('alert_camera_copies'),generic('alert_zones'),generic('alert_agents'),new AlertTypesService(types),
  {isEnabled:()=>false},{notify:noAlertEffects},{},{ensureEnqueued:noAlertEffects},undefined,new AlertsIncidentJournalService(journalRows,journalCursors),changeOwner);
 cleanup.push(()=>{alertRuntime.topologyClient?.close();alertRuntime.redis?.disconnect();});
 const alertDomain=new AlertsDomainService(alertRuntime,new AlertTypesService(types),undefined,undefined,undefined,undefined,undefined,alerts,types,changeOwner);
 const alertPort=await freePort(),alertApp=await tcpOwner([AlertsDomainController],[{provide:AlertsDomainService,useValue:alertDomain}],alertPort,new HttpRpcExceptionFilter());cleanup.push(()=>alertApp.close());process.env.ALERTS_SERVICE_PORT=String(alertPort);
 const smtp=net.createServer(socket=>{assert.equal(socket.remoteAddress,'127.0.0.1');effects.smtpConnections++;socket.destroy();});
 await new Promise((ok,no)=>{smtp.once('error',no);smtp.listen(0,'127.0.0.1',ok);});cleanup.push(()=>new Promise(ok=>smtp.close(ok)));
 Object.assign(process.env,{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.address().port),SMTP_SECURE:'false',SMTP_USER:`fixture-${runId}`,SMTP_PASS:randomUUID(),SMTP_FROM:'sender@fixture.invalid'});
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
   getSignedUrl:async input=>{assert.equal(input.queryParams.generation,options?.generation);effects.signs++;if(armed){const caseName=armed;armed=null;
    const row=await runs.findOne({tenantId,'artifact.objectKey':key}).lean().exec();assert(row?.artifact,'Barrier requires actual committed run/artifact');assert.equal(row.artifact.generation,options.generation);
    const frozenHash=sha(row),objectHash=sha(await read());await configure(['siteB']);const saved=await settings.getSettings(tenantId);assert.deepEqual(saved.delivery.email.recipientSites,[{email,siteIds:['siteB']}]);
    barriers.push({caseName,reportId:row.reportRunId,version:row.artifact.sha256,frozenHash,objectHash,assignment:['siteB'],scope:row.snapshot.accessScope});}
    return['http://127.0.0.1:1/fixture-only/original-pdf'];}};
 }};}};
 const {ReportsService}=product('reports','services/reports.service'),{ReportSummaryLlmService}=product('reports','services/report-summary-llm.service'),{DeliveryOutboxService}=product('reports','services/delivery-outbox.service');
 const outbox=new DeliveryOutboxService(jobs,attempts,events);outbox.requestDrain=()=>{};cleanup.push(()=>outbox.onModuleDestroy());
 const reports=new ReportsService(...['occupancy_counts','alerts_copy','camera_live_states','recordings','report_agents','report_cameras','perimeters','perimeter_events','scheduled_report_ticks'].map(generic),storage,settings,new ReportSummaryLlmService(),snapshots,undefined,outbox);
 const render=reports.renderBrandedPdf.bind(reports);reports.renderBrandedPdf=async(...args)=>{effects.renders++;return render(...args);};cleanup.push(()=>reports.onModuleDestroy());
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
 const grants={resolvePermissions:async()=>['report.summary.read','report.jobs.execute','report.recipients.read','report.recipients.configure','topology.sites.read'],resolveAllowedCameraIds:async()=>['registryA','cameraA','registryB','cameraB'],hasAnyScopedPermission:async()=>false,recordPolicyDecision:async()=>{}};
 class GatewayModule{}Module({imports:[I18nModule.forRoot({fallbackLanguage:'en',loader:I18nJsonLoader,loaderOptions:{path:path.join(root,'services/api-gateway/src/i18n'),watch:false},resolvers:[RequestLanguageResolver]})],controllers:[ReportsController,SitesController],providers:[ReportsProxy,SettingsProxy,SitesProxy,AppI18nService,{provide:PermissionsResolverService,useValue:grants}]})(GatewayModule);
 const gateway=await deadline(NestFactory.create(GatewayModule,{logger:false,abortOnError:false}),'gateway');cleanup.push(()=>gateway.close());for(const t of [ReportsProxy,SettingsProxy,SitesProxy])cleanup.push(()=>gateway.get(t).alertsClient?.close());
 gateway.use((req,_res,next)=>{if(req.headers.authorization==='Bearer local-e2e-access-token-admin')req.user={sub:'local-admin',tenantId,principalType:'user',principalIds:['local-admin'],roles:['admin'],permissions:[],raw:{}};next();});
 gateway.useGlobalGuards(new RolesGuard(new Reflector()),new PermissionsGuard(new Reflector(),grants));gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
 const leafControl=randomUUID();gateway.use('/qa/generation-leaf',async(req,res)=>{if(req.headers['x-qa-leaf-control']!==leafControl)return res.status(403).end();let cold;try{
  if(req.method==='POST'&&(req.query.prepare==='true'||['reports','dashboard'].includes(req.query.arm))){assert(!armed,'Only one armed generation');await configure(['siteA']);if(req.query.prepare!=='true')armed=req.query.arm;return res.json({armed,assigned:['siteA']});}
  if(req.method!=='GET')return res.status(405).end();cold=await mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000,autoCreate:false,autoIndex:false}).asPromise();
  const native=new ReportSnapshotsService(cold.model('ColdGenerationRun',product('reports','models/report-run.model').ReportRunSchema));
  const rows=await cold.collection(runs.collection.name).find({tenantId}).toArray(),saved=[];for(const row of rows){const frozen=await native.readRun(tenantId,row.reportRunId);const object=await cold.collection('fixture_generation_objects').findOne({tenantId,key:frozen.artifact.objectKey});
   saved.push({reportId:frozen.reportRunId,filename:frozen.artifact.filename,version:frozen.artifact.sha256,sizeBytes:frozen.artifact.sizeBytes,frozenHash:sha(frozen),objectHash:sha(object),pdfSha256:sha(Buffer.from(object.bytes.buffer)),scope:frozen.snapshot.accessScope});}
  res.json({armed,barriers,effects,rows:saved,counts:{runs:rows.length,objects:await cold.collection('fixture_generation_objects').countDocuments({tenantId}),jobs:await cold.collection(jobs.collection.name).countDocuments({tenantId}),attempts:await cold.collection(attempts.collection.name).countDocuments({tenantId})}});
 }catch(e){res.status(500).json(safeError(e));}finally{if(cold)await cold.close();}});
 await deadline(gateway.listen(3001,'127.0.0.1'),'gateway_listen');const gatewayUrl='http://127.0.0.1:3001',webUrl='http://127.0.0.1:3100';
 for(const route of ['/api/sites','/api/reports/recipients','/api/reports/history']){
  const response=await fetch(gatewayUrl+route,{headers:{authorization:'Bearer local-e2e-access-token-admin'},signal:AbortSignal.timeout(10000)});
  (proof.preflight??=[]).push({route,status:response.status,body:await response.json()});assert.equal(response.status,200,`preflight:${route}`);
 }
 const manifest=`${prefix}-manifest.json`;fs.writeFileSync(manifest,JSON.stringify({runId,tenantId,dbName,gatewayUrl,webUrl,leafControl,evidencePrefix:prefix,email},null,2),{flag:'wx'});
 const upstreams=path.join(__dirname,'../notifications-ui/local-upstreams.cjs');proof.hashes.localUpstreams=sha(fs.readFileSync(upstreams));
 const env={...process.env,NODE_ENV:'production',APP_HOST:'127.0.0.1',API_BASE_CORE:gatewayUrl,API_BASE_ALERTS:'http://api-gateway-alerts:3001',API_BASE_TOPOLOGY:'http://api-gateway-core:3001',API_BASE_REPORTS:'http://api-gateway-core:3001',E2E_AUTH_MODE:'local',E2E_DEFAULT_TENANT:tenantId,KEYCLOAK_ALLOWED_TENANTS:tenantId,NEXTAUTH_SECRET:'playwright-smoke-secret-2026',NEXTAUTH_URL:webUrl,E2E_WEB_BASE_URL:webUrl,E2E_WEB_NO_SERVER:'1',REPORT_GENERATION_DELIVERY_MANIFEST:manifest};
 mark('fresh compiled Web startup');const web=child(['--require',upstreams,require.resolve('next/dist/bin/next',{paths:[path.join(root,'apps/web')]}),'start','-p','3100','-H','127.0.0.1'],env,`${prefix}-web.log`);
 let ready=false;const until=Date.now()+45000;while(Date.now()<until){if(web.fixtureError||web.exitCode!==null||web.signalCode!==null)throw Error('Owned Web startup failed');try{if((await fetch(webUrl+'/en/reports',{signal:AbortSignal.timeout(1000)})).status<500){ready=true;break;}}catch{}await new Promise(ok=>setTimeout(ok,250));}assert(ready,'Web startup deadline');
 mark('connected native generation/refusal consumers');const browser=child([require.resolve('@playwright/test/cli',{paths:[path.join(root,'apps/web')]}),'test','tests/e2e/report-generation-delivery-connected-owner.spec.ts','--project=chromium','--workers=1','--retries=0','--reporter=line',`--output=${prefix}-test-results`],env,`${prefix}-browser.log`);
 assert.equal(await deadline(exited(browser),'browser',240000),0,'Retain actual failure; no oracle waived');assert.equal(barriers.length,2);assert.equal(effects.smtpConnections,0);assert.equal(await jobs.countDocuments({tenantId}),0);assert.equal(await attempts.countDocuments({tenantId}),0);assert.equal(await runs.countDocuments({tenantId}),2);
 for(const b of barriers){const row=await snapshots.readRun(tenantId,b.reportId),object=await objects.findOne({tenantId,key:row.artifact.objectKey});assert.equal(sha(row),b.frozenHash);assert.equal(sha(object),b.objectHash);assert.equal(sha(Buffer.from(object.bytes.buffer)),b.version);}
 for(const p of sources){assert.equal(sha(fs.readFileSync(path.join(root,p.source))),p.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,p.dist))),p.distSha256);}proof.completed=true;mark('complete');
 }catch(e){proof.error=safeError(e);process.exitCode=1;}finally{for(const close of cleanup.reverse())try{await deadline(Promise.resolve().then(close),'cleanup',10000);}catch(e){(proof.cleanupErrors??=[]).push(safeError(e));proof.completed=false;process.exitCode=1;}proof.sources=sources;proof.effects=effects;proof.barriers=barriers;fs.writeFileSync(`${prefix}.json`,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({receipt:path.basename(`${prefix}.json`),completed:proof.completed,stage:proof.stage,error:proof.error}));}}
main().catch(e=>{console.error(safeError(e));process.exitCode=1;});
