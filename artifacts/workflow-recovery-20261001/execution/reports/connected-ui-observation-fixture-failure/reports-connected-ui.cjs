// Actual Web proxy -> Gateway HTTP/guards -> Reports TCP -> Alerts/Topology TCP -> Mongo.
// Local E2E identity and IAM are explicit leaf seams. No report response is fulfilled by a mock.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net');
const {randomUUID}=require('node:crypto'),{spawn}=require('node:child_process');
require('reflect-metadata');
const mongoose=require('mongoose'),{NestFactory,Reflector}=require('@nestjs/core'),{Module,ForbiddenException}=require('@nestjs/common');
const {Transport,ClientProxyFactory}=require('@nestjs/microservices'),{firstValueFrom,timeout,throwError}=require('rxjs');
const {I18nModule,I18nJsonLoader,I18nService}=require('nestjs-i18n');
const root=process.cwd(),load=(service,file)=>require(path.join(root,'services',service,'dist',file));
const report=file=>load('reports',`services/reports/src/${file}`);
const {AppService}=load('alerts','app.service'),{AlertsDomainService}=load('alerts','domains/alerts/alerts.service'),{AlertsDomainController}=load('alerts','domains/alerts/alerts.controller');
const {AlertTypesService}=load('alerts','services/alert-types.service'),{AlertsIncidentJournalService}=load('alerts','services/alerts-incident-journal.service'),{AlertsIncidentChangesService}=load('alerts','services/alerts-incident-changes.service');
const {AlertSchema}=load('alerts','models/alert.model'),{AlertIncidentSchema}=load('alerts','models/alert-incident.model'),{AlertTypeSchema}=load('alerts','models/alert-type.model');
const {AlertsIncidentJournalSchema,AlertsIncidentJournalCursorSchema}=load('alerts','models/alerts-incident-journal.model'),{AlertsIncidentChangeSchema,AlertsIncidentChangeCursorSchema}=load('alerts','models/alerts-incident-change.model');
const {TopologyDomainService}=load('topology','domains/topology/topology.service'),{TopologyDomainController}=load('topology','domains/topology/topology.controller'),{CamerasService}=load('topology','services/cameras.service'),{SitesService}=load('topology','services/sites.service');
const {ReportsService}=report('services/reports.service'),{ReportsDomainService}=report('domains/reports/reports.service'),{ReportsDomainController}=report('domains/reports/reports.controller');
const {ReportsTenantPurgeService}=report('domains/reports/tenant-purge.service');
const {ReportSnapshotsService}=report('services/report-snapshots.service'),{ReportRunSchema}=report('models/report-run.model');
const {ReportSettingsService}=report('services/report-settings.service'),{ReportSettingsSchema}=report('models/report-settings.model');
const {ReportSummaryLlmService}=report('services/report-summary-llm.service'),{ReportIncidentProjectionService}=report('services/report-incident-projection.service'),projectionModels=report('models/incident-projection.model');
const {HttpRpcExceptionFilter}=report('http-rpc-exception.filter');
const {ReportsController}=load('api-gateway','api/reports/reports.controller'),{ReportsService:ReportsProxy}=load('api-gateway','services/reports.service'),{ReportSettingsService:SettingsProxy}=load('api-gateway','services/report-settings.service');
const {RolesGuard}=load('api-gateway','auth/roles.guard'),{PermissionsGuard}=load('api-gateway','auth/permissions.guard'),{ProblemDetailsFilter}=load('api-gateway','common/problem.filter');
const {AppI18nService}=load('api-gateway','i18n/app-i18n.service'),{RequestLanguageResolver}=load('api-gateway','i18n/request-language.resolver');
async function reserve(){const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
async function assertFree(port){const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});await new Promise(resolve=>server.close(resolve));}
const mark=phase=>console.log(`[reports-connected-ui] ${phase}`);
async function bounded(phase,promise,milliseconds=15000){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${phase} exceeded ${milliseconds}ms`)),milliseconds);})]);}finally{clearTimeout(timer);}}
async function createTracked(phase,create,apps){let abandoned=false;const pending=Promise.resolve().then(create).then(async app=>{if(abandoned){await app.close();throw new Error(`${phase} completed after its deadline`);}apps.push(app);return app;});try{return await bounded(phase,pending);}catch(error){abandoned=true;throw error;}}
function childExit(child){return new Promise((resolve,reject)=>{if(child.exitCode!==null||child.signalCode!==null)return resolve(child.exitCode);child.once('error',reject);child.once('exit',resolve);});}
async function stopChild(child){if(!child||child.exitCode!==null||child.signalCode!==null)return;const exited=childExit(child);child.kill();await bounded('owned child shutdown',exited,5000);}
async function main(){
  mark('starting retained isolated fixture');
  process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';process.env.INTERNAL_SERVICE_TOKEN=randomUUID();delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';process.env.REPORT_SUMMARY_LLM_ENABLED='false';
  delete process.env.REDIS_URL;delete process.env.REDIS_URL_FILE;delete process.env.WATCHLIST_REDIS_URL;delete process.env.WATCHLIST_REDIS_URL_FILE;
  const prior=JSON.parse(fs.readFileSync(path.join(__dirname,'r3-r4-real-owner.json'),'utf8'));
  assert.equal(prior.status,'passed');assert.match(prior.dbName,/^workflow_reports_forecast_[a-f0-9]{32}$/);
  await assertFree(3001);await assertFree(3100);
  const connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:prior.dbName,serverSelectionTimeoutMS:3000}).asPromise();
  const generic=name=>connection.model(name,new mongoose.Schema({id:String},{strict:false,id:false,versionKey:false}),name);
  const alerts=connection.model('Alerts',AlertSchema,'alerts'),incidents=connection.model('Incidents',AlertIncidentSchema,'alert_incidents'),types=connection.model('Types',AlertTypeSchema,'alert_types');
  const journalRows=connection.model('Journal',AlertsIncidentJournalSchema,'alerts_incident_journal'),journalCursors=connection.model('JournalCursor',AlertsIncidentJournalCursorSchema,'alerts_incident_journal_cursors'),changeRows=connection.model('Changes',AlertsIncidentChangeSchema,'alerts_incident_changes'),changeCursors=connection.model('ChangeCursor',AlertsIncidentChangeCursorSchema,'alerts_incident_change_cursors');
  const cameras=generic('cameras'),sites=generic('sites'),zones=generic('zones'),agents=generic('agents'),copies=generic('alerts_camera_copies');
  const model=prefix=>connection.model(projectionModels[`${prefix}Entity`].name,projectionModels[`${prefix}Schema`]);
  const projection=new ReportIncidentProjectionService(model('ReportIncidentProjectionCursor'),model('ReportIncidentDetection'),model('ReportIncidentMutation'),model('ReportIncidentTimeBucket'),model('ReportIncidentTimeBucketCursor'));
  const snapshots=new ReportSnapshotsService(connection.model('ReportRun',ReportRunSchema)),settings=new ReportSettingsService(connection.model('ReportSettings',ReportSettingsSchema));
  const apps=[],clients=[],effects={notifications:0,workflows:0};let owner,reports,proxy,settingsProxy,web,browser;let webLog,browserLog;
  const proof={completed:false,capturedAt:new Date().toISOString(),dbName:prior.dbName,buildId:fs.readFileSync(path.join(root,'apps/web/.next/BUILD_ID'),'utf8').trim(),checks:[],limitations:['Web native local E2E session/IAM and Gateway identity/IAM leaf seams; no Keycloak/mTLS claim','Analytics and unstarted site owners explicitly unavailable; no fabricated zero facts','No signed generation/download proof; workload signer403 and unapplied TF binding remain separate','No product forecast availability: authenticated 84-day owner coverage remains absent','Local compiled Web and real owner persistence only; no deployment or external messages']};
  const serve=async(controller,provider,value,extraProviders=[])=>{mark(`creating ${controller.name}`);class LocalModule{};Module({controllers:[controller],providers:[{provide:provider,useValue:value},...extraProviders]})(LocalModule);const port=await reserve();const app=await createTracked(`${controller.name} creation`,()=>NestFactory.createMicroservice(LocalModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port},logger:false,abortOnError:false}),apps);app.useGlobalFilters(new HttpRpcExceptionFilter());await bounded(`${controller.name} listen`,app.listen());mark(`${controller.name} ready on ${port}`);return port;};
  try{
    mark('initializing actual report projection');await bounded('report projection initialization',projection.onModuleInit());
    const topologyPort=await serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)));
    process.env.TOPOLOGY_SERVICE_HOST='127.0.0.1';process.env.TOPOLOGY_SERVICE_PORT=String(topologyPort);process.env.TOPOLOGY_SERVICE_TLS_ENABLED='false';
    const changes=new AlertsIncidentChangesService(changeRows,changeCursors,alerts);
    owner=new AppService(alerts,copies,zones,agents,new AlertTypesService(types),{isEnabled:()=>false},{notify:async()=>effects.notifications++},{},{ensureEnqueued:async()=>effects.workflows++},incidents,new AlertsIncidentJournalService(journalRows,journalCursors),changes);
    const alertsPort=await serve(AlertsDomainController,AlertsDomainService,new AlertsDomainService(owner,new AlertTypesService(types),{},{},{},undefined,undefined,alerts,types,changes));
    process.env.ALERTS_SERVICE_HOST='127.0.0.1';process.env.ALERTS_SERVICE_PORT=String(alertsPort);process.env.ALERTS_SERVICE_TLS_ENABLED='false';
    const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:alertsPort}});clients.push(client);
    const observe=async()=>{
      const incident=await incidents.findOne({tenantId:'tenant-a','canonicalRuleEpisode.ruleId':prior.ruleId,status:'active'}).lean();assert.ok(incident,'retained open fixture episode is required');
      const input={tenantId:'tenant-a',ruleId:prior.ruleId,episodeId:incident.canonicalRuleEpisode.episodeId,sourceEventId:`connected-ui-${randomUUID()}`,occurredAt:new Date().toISOString(),measuredEvidence:{queueDepth:2,fixture:true}};
      const ack=await firstValueFrom(client.send({cmd:'alerts.rule-episode.observe'},{...input,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000)));
      assert.equal(ack.data.status,'accepted');return {operation:'observe',sourceEventId:input.sourceEventId,revision:(await changeCursors.findOne({tenantId:'tenant-a'}).lean()).revision};
    };
    reports=new ReportsService(generic('occupancy_counts'),alerts,generic('camera_live_states'),generic('recordings'),agents,cameras,generic('perimeters'),generic('perimeter_events'),generic('scheduled_report_ticks'),{isEnabled:()=>false},settings,new ReportSummaryLlmService(),snapshots,undefined,undefined,undefined,projection);
    // Explicit unavailable seams, not sample/zero Analytics or site-owner responses.
    reports.analyticsFactsClient={send:()=>throwError(()=>new Error('Analytics outside connected report proof')),close:()=>{}};
    for(const name of ['lpr','watchlist','recordings'])reports.siteFactsClients.set(name,{send:()=>throwError(()=>new Error(`${name} outside connected report proof`)),close:()=>{}});
    delete process.env.REPORTS_GATEWAY_BASE_URL;
    // This read-only fixture never exposes a working tenant deletion capability.
    // Explicit controller dependency only; unrelated providers remain real or unavailable.
    const reportsPort=await serve(ReportsDomainController,ReportsDomainService,new ReportsDomainService(settings,reports,{}),[{provide:ReportsTenantPurgeService,useValue:{purgeTenant:async()=>{throw new ForbiddenException('Tenant purge disabled in connected report fixture');}}}]);
    process.env.REPORTS_SERVICE_HOST='127.0.0.1';process.env.REPORTS_SERVICE_PORT=String(reportsPort);process.env.REPORTS_SERVICE_TLS_ENABLED='false';
    class GatewayModule{}
    Module({imports:[I18nModule.forRoot({fallbackLanguage:'en',loader:I18nJsonLoader,loaderOptions:{path:path.join(root,'services/api-gateway/src/i18n'),watch:false},resolvers:[RequestLanguageResolver]})],controllers:[ReportsController],providers:[ReportsProxy,SettingsProxy,AppI18nService]})(GatewayModule);
    mark('creating actual report Gateway');const http=await createTracked('Gateway creation',()=>NestFactory.create(GatewayModule,{logger:false,abortOnError:false}),apps);proxy=http.get(ReportsProxy);settingsProxy=http.get(SettingsProxy);
    http.use((req,res,next)=>{const match=/^Bearer local-e2e-access-token-(admin|viewer)$/.exec(req.headers.authorization??'');if(match)req.user={sub:`local-${match[1]}`,tenantId:'tenant-a',principalType:'user',principalIds:[`local-${match[1]}`],roles:[match[1]],permissions:[],raw:{}};next();});
    const grants={resolvePermissions:async(_tenant,_type,principal)=>['report.template_data.read','report.summary.read',...(principal==='local-admin'?['report.jobs.execute']:[])],hasAnyScopedPermission:async()=>false,recordPolicyDecision:async()=>{}};
    http.useGlobalGuards(new RolesGuard(new Reflector()),new PermissionsGuard(new Reflector(),grants));
    class FixtureProblemFilter extends ProblemDetailsFilter{catch(error,host){
      // Preserve the actual filter/wire response. Capture only exception class
      // and bounded stack frames, never headers, credentials, or owner payloads.
      if((proof.httpErrors??=[]).length<10)proof.httpErrors.push({path:host.switchToHttp().getRequest().path,name:typeof error?.name==='string'?error.name.slice(0,80):'DownstreamError',frames:typeof error?.stack==='string'?error.stack.split('\n').slice(1,3).map(frame=>frame.slice(0,400)):[]});
      return super.catch(error,host);
    }}
    http.useGlobalFilters(new FixtureProblemFilter(http.get(AppI18nService)));
    // Isolated fixture driver only, loopback-bound. It calls the actual authenticated owner.
    http.use('/qa/observe',async(req,res,next)=>{if(req.method!=='POST')return next();try{res.json(await observe());}catch(error){res.status(500).json({error:String(error.message)});}});
    await bounded('Gateway listen',http.listen(3001,'127.0.0.1'));mark('Gateway ready on 3001');
    const manifest={gatewayUrl:'http://127.0.0.1:3001',webUrl:'http://127.0.0.1:3100',tenantId:'tenant-a',siteId:'site-a',dbName:prior.dbName,runNamespace:randomUUID()};
    const manifestFile=path.join(__dirname,'reports-connected-ui-manifest.json');fs.writeFileSync(manifestFile,JSON.stringify(manifest,null,2));
    // Match playwright.shared.ts:createWebServer's local tenant admission prerequisite.
    // Admit only this fixture realm; native NextAuth/session and report guards still execute.
    // The catchall IAM/legal route eagerly validates every service base before its
    // existing local-session leaf executes. Reports requests use the actual Core
    // URL; unused service bases retain canonical allowlisted names, not loopback.
    const env={...process.env,NODE_ENV:'production',APP_HOST:'127.0.0.1',API_BASE_CORE:manifest.gatewayUrl,API_BASE_ALERTS:'http://api-gateway-alerts:3001',API_BASE_TOPOLOGY:'http://api-gateway-core:3001',API_BASE_REPORTS:'http://api-gateway-core:3001',E2E_AUTH_MODE:'local',E2E_DEFAULT_TENANT:manifest.tenantId,KEYCLOAK_ALLOWED_TENANTS:manifest.tenantId,NEXTAUTH_SECRET:'playwright-smoke-secret-2026',NEXTAUTH_URL:manifest.webUrl,E2E_WEB_BASE_URL:manifest.webUrl,E2E_WEB_NO_SERVER:'1',REPORTS_CONNECTED_MANIFEST:manifestFile};
    webLog=fs.openSync(path.join(__dirname,'reports-connected-ui-web.log'),'w');
    mark('starting compiled Web');web=spawn(process.execPath,[require.resolve('next/dist/bin/next',{paths:[path.join(root,'apps/web')]}),'start','-p','3100','-H','127.0.0.1'],{cwd:path.join(root,'apps/web'),env,stdio:['ignore',webLog,webLog],windowsHide:true});
    let webSpawnError;web.on('error',error=>{webSpawnError=error;});let ready=false;const readyDeadline=Date.now()+45000;while(Date.now()<readyDeadline){if(webSpawnError)throw webSpawnError;if(web.exitCode!==null||web.signalCode!==null)throw new Error(`Web exited ${web.exitCode??web.signalCode}`);try{const response=await fetch(`${manifest.webUrl}/en/reports/template`,{signal:AbortSignal.timeout(1000)});if(response.status<500){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,250));}assert.ok(ready,'local compiled Web did not become ready within 45s');mark('compiled Web ready on 3100');
    browserLog=fs.openSync(path.join(__dirname,'reports-connected-ui-browser.log'),'w');
    mark('starting two actual connected browser cases');browser=spawn(process.execPath,[require.resolve('@playwright/test/cli',{paths:[path.join(root,'apps/web')]}),'test','tests/e2e/report-connected-owner.spec.ts','--project=chromium','--workers=1','--retries=0'],{cwd:path.join(root,'apps/web'),env,stdio:['ignore',browserLog,browserLog],windowsHide:true});
    const status=await bounded('connected browser cases',childExit(browser),240000);assert.equal(status,0,'connected report browser failed; inspect retained log/trace');mark('connected browser cases passed');
    proof.completed=true;proof.checks=['Committed preview response lost; delayed same-key UI retry preserves actual saved run/interval/count after owner observation','Changed scope creates a new key; reused key with different scope gets actual409','Actual Arabic/mobile report iframe and unavailable forecast; no mocked report response'];
    proof.effects=effects;
  }catch(error){proof.error=error.stack??String(error);throw error;}finally{
    mark('closing owned fixture processes and connections');const cleanupErrors=[];
    const cleanup=async(label,action)=>{try{await bounded(label,Promise.resolve().then(action),5000);}catch(error){cleanupErrors.push(`${label}: ${error.message}`);}};
    await cleanup('browser shutdown',()=>stopChild(browser));await cleanup('Web shutdown',()=>stopChild(web));
    for(const [label,fd]of [['Web log',webLog],['browser log',browserLog]])if(fd!==undefined)await cleanup(`${label} close`,()=>fs.closeSync(fd));
    await cleanup('Reports client shutdown',()=>reports?.onModuleDestroy());await cleanup('Gateway report client shutdown',()=>proxy?.alertsClient?.close());await cleanup('Gateway settings client shutdown',()=>settingsProxy?.alertsClient?.close());
    for(const client of clients.reverse())await cleanup('fixture TCP client shutdown',()=>client.close());if(owner)await cleanup('Alerts topology client shutdown',()=>owner.topologyClient.close());for(const app of apps.reverse())await cleanup('Nest fixture shutdown',()=>app.close());await cleanup('fixture Mongo connection shutdown',()=>connection.close());
    if(cleanupErrors.length){proof.cleanupErrors=cleanupErrors;proof.completed=false;process.exitCode=1;}
    fs.writeFileSync(path.join(__dirname,'reports-connected-ui.json'),JSON.stringify(proof,null,2));
    mark('proof and original logs retained');
  }
  console.log(JSON.stringify({completed:proof.completed,dbName:proof.dbName,checks:proof.checks}));
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
