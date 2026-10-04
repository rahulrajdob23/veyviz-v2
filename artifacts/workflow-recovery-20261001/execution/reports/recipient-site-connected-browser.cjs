'use strict';
// Actual Web/BFF -> guarded Gateway -> native Reports settings and Topology TCP/Mongo.
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const assert = require('node:assert/strict'), {randomUUID, createHash} = require('node:crypto');
const {spawn} = require('node:child_process'), mongoose = require('mongoose');
const {Module, ForbiddenException} = require('@nestjs/common'), {NestFactory, Reflector} = require('@nestjs/core');
const {I18nModule, I18nJsonLoader} = require('nestjs-i18n');
const {freePort, tcpOwner, deadline, safeError} = require('../ai-sync/runtime.cjs');
const root = path.resolve(__dirname, '../../../..'), runId = randomUUID();
const tenantId = `recipient-ui-${runId}`, foreignTenant = `recipient-foreign-${runId}`;
const dbName = `recipient_ui_${runId.replaceAll('-', '')}`;
const prefix = path.join(__dirname, `recipient-site-browser-${new Date().toISOString().replaceAll(':','-')}-${runId}`);
const spec = 'apps/web/tests/e2e/report-recipient-sites-connected-owner.spec.ts';
const sha = value => createHash('sha256').update(value).digest('hex');
const cleanup = [], sources = [];
const proof = {runId, tenantId, dbName, capturedAt: new Date().toISOString(), completed: false, stage: 'preflight', checks: [], limits: [
  'Actual compiled Web/BFF, Gateway RolesGuard/PermissionsGuard and DTO, Reports settings/domain and actual Topology TCP/Mongo. No product route fulfillment or synthesized owner replies.',
  'Native local E2E human session and IAM/legal leaves plus controlled Gateway permission resolver. No Keycloak, live IAM, machine authentication or deployment proof.',
  'Two isolated SiteSchema fixture rows and an empty native camera registry. This tests assignment editing and selected-site UI availability; it does not establish camera/report fact completeness.',
  'No report generation, storage, signing, renderer or email submission. Native original-run/attachment/SMTP policy proof remains the independent recipient-site owner harness.',
  'A private loopback diagnostic GET uses a fresh Mongo connection and actual ReportSettingsService for each cold read. It does not write or manufacture permissions.',
  'Existing process-only local-upstreams DNS leaf maps the product-allowlisted Gateway aliases to this loopback Gateway; product URL allowlists are unchanged.',
]};
function product(owner, file) {
  const source = path.join(root, 'services', owner, 'src', `${file}.ts`);
  const dist = path.join(root, 'services', owner, 'dist', owner === 'reports' ? 'services/reports/src' : '', `${file}.js`);
  assert(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `stale_owner:${owner}/${file}`);
  sources.push({source: path.relative(root, source), dist: path.relative(root, dist), sourceSha256: sha(fs.readFileSync(source)), distSha256: sha(fs.readFileSync(dist))});
  return require(dist);
}
function mark(stage) {proof.stage = stage; console.log(`[recipient-site-browser] ${stage}`);}
async function assertFree(port) {
  const server = net.createServer();
  await new Promise((resolve,reject) => {server.once('error',reject); server.listen(port,'127.0.0.1',resolve);});
  await new Promise(resolve => server.close(resolve));
}
function exited(child) {return new Promise((resolve,reject) => {if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode); child.once('error',reject); child.once('exit',resolve);});}
function child(args, cwd, env, filename) {
  const fd = fs.openSync(filename,'wx'); cleanup.push(() => fs.closeSync(fd));
  const proc = spawn(process.execPath,args,{cwd,env,stdio:['ignore',fd,fd],windowsHide:true});
  proc.on('error',error => {proc.fixtureError = safeError(error);});
  cleanup.push(async () => {if (proc.exitCode === null && proc.signalCode === null) {const done=exited(proc); proc.kill(); await deadline(done,'child_stop',5000);}});
  return proc;
}
async function main() {
  try {
    await assertFree(3001); await assertFree(3100);
    const build = path.join(root,'apps/web/.next/BUILD_ID');
    const webSources = ['app/[locale]/settings/page.tsx','app/[locale]/reports/page.tsx','app/web-api/reports/recipients/route.ts',
      'hooks/use-report-recipients-offline.ts','lib/pwa/report-recipients.ts','i18n/messages/settings.ts','i18n/messages/reports.ts'];
    for (const file of webSources) assert(fs.statSync(build).mtimeMs >= fs.statSync(path.join(root,'apps/web',file)).mtimeMs,`stale_web:${file}`);
    proof.buildId = fs.readFileSync(build,'utf8').trim();
    proof.hashes = {runner: sha(fs.readFileSync(__filename)), spec: sha(fs.readFileSync(path.join(root,spec))),
      localUpstreams: sha(fs.readFileSync(path.join(__dirname,'../notifications-ui/local-upstreams.cjs'))),
      webSources: Object.fromEntries(webSources.map(file => [file,sha(fs.readFileSync(path.join(root,'apps/web',file)))]))};
    Object.assign(process.env,{NODE_ENV:'test',INTERNAL_SERVICE_TOKEN:randomUUID(),INTERNAL_SERVICE_TLS_ENABLED:'false',
      TOPOLOGY_SERVICE_HOST:'127.0.0.1',TOPOLOGY_SERVICE_TLS_ENABLED:'false',REPORTS_SERVICE_TLS_ENABLED:'false',
      REPORT_SUMMARY_LLM_ENABLED:'false',REPORT_EMAIL_ENABLED:'false'});
    for (const key of Object.keys(process.env)) if (/^(SMTP_|REPORT_EMAIL_TO$|GCS_REPORTS_BUCKET$|REPORTS_GATEWAY_BASE_URL$|INTERNAL_SERVICE_TOKEN_FILE$|REPORT_SUMMARY_LLM_API_KEY$)/.test(key)) delete process.env[key];
    mark('fresh owned Mongo and actual Topology');
    const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
    const conn = await deadline(mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:15000}).asPromise(),'mongo');
    cleanup.push(() => conn.close());
    const generic = name => conn.model(name,new mongoose.Schema({},{strict:false,id:false,versionKey:false}),name);
    const {SiteSchema} = product('topology','models/site.model'), {CameraSchema} = product('topology','models/camera.model');
    const sites = conn.model('RecipientBrowserSite',SiteSchema), cameras = conn.model('RecipientBrowserCamera',CameraSchema);
    await Promise.all([sites,cameras].map(model => model.createIndexes()));
    const siteRows = [{tenantId,id:'siteA',name:'Synthetic Site A'},{tenantId,id:'siteB',name:'Synthetic Site B'}];
    await sites.create(siteRows);
    const {TopologyDomainController} = product('topology','domains/topology/topology.controller');
    const {TopologyDomainService} = product('topology','domains/topology/topology.service');
    const {SitesService} = product('topology','services/sites.service'), {CamerasService} = product('topology','services/cameras.service');
    const {HttpRpcExceptionFilter} = product('reports','http-rpc-exception.filter');
    const topologyPort = await freePort();
    const topology = await tcpOwner([TopologyDomainController],[{provide:TopologyDomainService,
      useValue:new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites))}],topologyPort,new HttpRpcExceptionFilter());
    cleanup.push(() => topology.close()); process.env.TOPOLOGY_SERVICE_PORT = String(topologyPort);
    const {ReportSettingsSchema} = product('reports','models/report-settings.model'), {ReportSettingsService} = product('reports','services/report-settings.service');
    const {ReportRunSchema} = product('reports','models/report-run.model'), {ReportSnapshotsService} = product('reports','services/report-snapshots.service');
    const {ReportsService} = product('reports','services/reports.service'), {ReportSummaryLlmService} = product('reports','services/report-summary-llm.service');
    const settingsModel = conn.model('RecipientBrowserSettings',ReportSettingsSchema);
    const jobs = conn.model('RecipientBrowserJobs',product('reports','models/delivery-job.model').DeliveryJobSchema);
    const attempts = conn.model('RecipientBrowserAttempts',product('reports','models/delivery-attempt.model').DeliveryAttemptSchema);
    const runs = conn.model('RecipientBrowserRuns',ReportRunSchema);
    const settings = new ReportSettingsService(settingsModel), snapshots = new ReportSnapshotsService(runs);
    const reports = new ReportsService(...['occupancy_counts','alerts','camera_live_states','recordings','agents','cameras_unused','perimeters','perimeter_events','scheduled_report_ticks'].map(generic),
      {isEnabled:()=>false},settings,new ReportSummaryLlmService(),snapshots);
    cleanup.push(() => reports.onModuleDestroy());
    const {ReportsDomainService} = product('reports','domains/reports/reports.service'), {ReportsDomainController} = product('reports','domains/reports/reports.controller');
    const {ReportsTenantPurgeService} = product('reports','domains/reports/tenant-purge.service');
    const domain = new ReportsDomainService(settings,reports,undefined);
    const email = `a-${runId.slice(0,8)}@fixture.invalid`, unassignedEmail = `u-${runId.slice(0,8)}@fixture.invalid`, newEmail = `n-${runId.slice(0,8)}@fixture.invalid`;
    await domain.reportSettingsSet({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,emails:[email,unassignedEmail],
      schedule:{enabled:false},delivery:{email:{enabled:true,useConfiguredRecipients:true,recipientSites:[{email,siteIds:['siteB']}]}}});
    const reportPort = await freePort();
    const owner = await tcpOwner([ReportsDomainController],[{provide:ReportsDomainService,useValue:domain},
      {provide:ReportsTenantPurgeService,useValue:{purgeTenant:()=>{throw new ForbiddenException('Purge outside owned recipient fixture');}}}],reportPort,new HttpRpcExceptionFilter());
    cleanup.push(() => owner.close()); Object.assign(process.env,{REPORTS_SERVICE_HOST:'127.0.0.1',REPORTS_SERVICE_PORT:String(reportPort)});
    mark('actual Gateway controllers and current permission guards');
    const {ReportsController} = product('api-gateway','api/reports/reports.controller'), {ReportsService:ReportsProxy} = product('api-gateway','services/reports.service');
    const {ReportSettingsService:SettingsProxy} = product('api-gateway','services/report-settings.service');
    const {SitesController} = product('api-gateway','api/sites/sites.controller'), {SitesService:SitesProxy} = product('api-gateway','api/sites/sites.service');
    const {PermissionsResolverService} = product('api-gateway','auth/permissions-resolver.service');
    const {RolesGuard} = product('api-gateway','auth/roles.guard'), {PermissionsGuard} = product('api-gateway','auth/permissions.guard');
    const {AppI18nService} = product('api-gateway','i18n/app-i18n.service'), {RequestLanguageResolver} = product('api-gateway','i18n/request-language.resolver');
    const {ProblemDetailsFilter} = product('api-gateway','common/problem.filter');
    const grants = {resolvePermissions:async (_tenant,_type,principals) => principals.includes('local-viewer') ? ['topology.sites.read'] :
      ['report.summary.read','report.jobs.execute','report.recipients.read','report.recipients.configure','topology.sites.read'],
      resolveAllowedCameraIds:async()=>[],hasAnyScopedPermission:async()=>false,recordPolicyDecision:async()=>{}};
    class GatewayModule {}
    Module({imports:[I18nModule.forRoot({fallbackLanguage:'en',loader:I18nJsonLoader,loaderOptions:{path:path.join(root,'services/api-gateway/src/i18n'),watch:false},resolvers:[RequestLanguageResolver]})],
      controllers:[ReportsController,SitesController],providers:[ReportsProxy,SettingsProxy,SitesProxy,AppI18nService,{provide:PermissionsResolverService,useValue:grants}]})(GatewayModule);
    const gateway = await deadline(NestFactory.create(GatewayModule,{logger:false,abortOnError:false}),'gateway'); cleanup.push(() => gateway.close());
    for (const token of [ReportsProxy,SettingsProxy,SitesProxy]) cleanup.push(() => gateway.get(token).alertsClient?.close());
    gateway.use((req,_res,next) => {const match=/^Bearer local-e2e-access-token-(admin|viewer)$/.exec(req.headers.authorization??'');
      const foreign=req.headers['x-qa-principal']==='foreign'; if(match||foreign) {const principal=foreign?'foreign':`local-${match[1]}`;
        req.user={sub:principal,tenantId:foreign?foreignTenant:tenantId,principalType:'user',principalIds:[principal],roles:[foreign?'admin':match[1]],permissions:[],raw:{}};} next();});
    gateway.useGlobalGuards(new RolesGuard(new Reflector()),new PermissionsGuard(new Reflector(),grants));
    gateway.useGlobalFilters(new ProblemDetailsFilter(gateway.get(AppI18nService)));
    const leafControl=randomUUID();
    gateway.use('/qa/recipient-cold-read',async (req,res) => {
      if(req.method!=='GET'||req.headers['x-qa-leaf-control']!==leafControl)return res.status(403).end();
      let cold; try {cold=await mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000}).asPromise();
        const native=new ReportSettingsService(cold.model('ColdRecipientBrowserSettings',ReportSettingsSchema));
        const value=await native.getSettings(tenantId);
        const counts={jobs:await cold.collection(jobs.collection.name).countDocuments({tenantId}),attempts:await cold.collection(attempts.collection.name).countDocuments({tenantId}),
          runs:await cold.collection(runs.collection.name).countDocuments({tenantId}),
          foreignSettings:await cold.collection(settingsModel.collection.name).countDocuments({tenantId:foreignTenant})};
        res.json({settings:value,counts});
      } catch(error){res.status(500).json(safeError(error));} finally {if(cold)await cold.close();}
    });
    await deadline(gateway.listen(3001,'127.0.0.1'),'gateway_listen');
    const gatewayUrl='http://127.0.0.1:3001',webUrl='http://127.0.0.1:3100';
    for(const route of ['/api/sites','/api/reports/recipients','/api/reports/history']) {
      const reply=await fetch(`${gatewayUrl}${route}`,{headers:{authorization:'Bearer local-e2e-access-token-admin'},signal:AbortSignal.timeout(10000)});
      assert.equal(reply.status,200,`public_preflight:${route}`);
      if(route==='/api/sites')assert.deepEqual((await reply.json()).data.map(row=>row.id).sort(),['siteA','siteB']);
    }
    const manifestFile=`${prefix}-manifest.json`;
    fs.writeFileSync(manifestFile,JSON.stringify({runId,tenantId,dbName,gatewayUrl,webUrl,email,unassignedEmail,newEmail,siteRows,leafControl,evidencePrefix:prefix},null,2),{flag:'wx'});
    const upstreams=path.join(__dirname,'../notifications-ui/local-upstreams.cjs');
    const env={...process.env,NODE_ENV:'production',APP_HOST:'127.0.0.1',API_BASE_CORE:gatewayUrl,API_BASE_ALERTS:'http://api-gateway-alerts:3001',API_BASE_TOPOLOGY:'http://api-gateway-core:3001',API_BASE_REPORTS:'http://api-gateway-core:3001',
      E2E_AUTH_MODE:'local',E2E_DEFAULT_TENANT:tenantId,KEYCLOAK_ALLOWED_TENANTS:tenantId,NEXTAUTH_SECRET:'playwright-smoke-secret-2026',NEXTAUTH_URL:webUrl,E2E_WEB_BASE_URL:webUrl,E2E_WEB_NO_SERVER:'1',REPORT_RECIPIENT_SITES_MANIFEST:manifestFile};
    mark('fresh compiled Web startup');
    const web=child(['--require',upstreams,require.resolve('next/dist/bin/next',{paths:[path.join(root,'apps/web')]}),'start','-p','3100','-H','127.0.0.1'],path.join(root,'apps/web'),env,`${prefix}-web.log`);
    let ready=false; const until=Date.now()+45000;
    while(Date.now()<until){if(web.fixtureError||web.exitCode!==null||web.signalCode!==null)throw new Error('Owned Web startup failed');
      try {if((await fetch(`${webUrl}/en/reports`,{signal:AbortSignal.timeout(1000)})).status<500){ready=true;break;}}catch{} await new Promise(resolve=>setTimeout(resolve,250));}
    assert(ready,'Compiled Web startup deadline');
    mark('actual settings, scope availability, offline and denial browser journeys');
    const browser=child([require.resolve('@playwright/test/cli',{paths:[path.join(root,'apps/web')]}),'test','tests/e2e/report-recipient-sites-connected-owner.spec.ts','--project=chromium','--workers=1','--retries=0','--reporter=line',`--output=${prefix}-test-results`],path.join(root,'apps/web'),env,`${prefix}-browser.log`);
    assert.equal(await deadline(exited(browser),'browser',360000),0,'Retain browser failure; no product assertion waived');
    const final=await settings.getSettings(tenantId); proof.finalSettings=final;
    assert.equal(await jobs.countDocuments({tenantId}),0);
    assert.equal(await attempts.countDocuments({tenantId}),0);
    assert.equal(await runs.countDocuments({tenantId}),0);
    assert.equal(await settingsModel.countDocuments({tenantId:foreignTenant}),0);
    assert.equal(await sites.countDocuments({tenantId}),2); assert.equal(await cameras.countDocuments({tenantId}),0);
    for(const pair of sources){assert.equal(sha(fs.readFileSync(path.join(root,pair.source))),pair.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,pair.dist))),pair.distSha256);}
    proof.checks=['Actual settings UI writes and cold native owner readback','Selected-site Send availability without any sends','Emails-only offline replay does not resurrect a server-revoked assignment','Keyboard/Arabic390px controls and public viewer/foreign-scope denials'];
    proof.completed=true; mark('complete');
  } catch(error){proof.error=safeError(error);process.exitCode=1;}
  finally {for(const close of cleanup.reverse())try{await deadline(Promise.resolve().then(close),'cleanup',10000);}catch(error){(proof.cleanupErrors??=[]).push(safeError(error));proof.completed=false;process.exitCode=1;}
    proof.sources=sources;fs.writeFileSync(`${prefix}.json`,JSON.stringify(proof,null,2),{flag:'wx'});
    console.log(JSON.stringify({receipt:path.basename(`${prefix}.json`),completed:proof.completed,stage:proof.stage,error:proof.error}));}
}
main().catch(error=>{console.error(safeError(error));process.exitCode=1;});
