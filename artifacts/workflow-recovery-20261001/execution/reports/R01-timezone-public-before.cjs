'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{Module}=require('@nestjs/common'),{NestFactory,Reflector}=require('@nestjs/core');
const {I18nModule,I18nJsonLoader}=require('nestjs-i18n');
const root=path.resolve(__dirname,'../../../..'),id=randomUUID(),tenantId=`r01-${id}`,sha=x=>createHash('sha256').update(x).digest('hex');
const proof={id,tenantId,capturedAt:new Date().toISOString(),checks:[],observations:[],sources:[],completed:false,limits:['Synthetic authenticated human and permission grants; actual compiled Gateway controller, strict pipes and public HTTP. Reports RPC endpoints genuinely unserved, no owner success synthesized. No browser/build/physical sends.']};
const load=file=>{const source=`services/api-gateway/src/${file}.ts`,dist=`services/api-gateway/dist/${file}.js`;assert(fs.statSync(path.join(root,dist)).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,source);proof.sources.push({source,dist,sourceSha256:sha(fs.readFileSync(path.join(root,source))),distSha256:sha(fs.readFileSync(path.join(root,dist)))});return require(path.join(root,dist));};
async function main(){let app;try{
 process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';process.env.REPORTS_SERVICE_TLS_ENABLED='false';process.env.REPORTS_SERVICE_HOST='127.0.0.1';process.env.REPORTS_SERVICE_PORT='1';process.env.INTERNAL_SERVICE_TOKEN=randomUUID();delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
 const {ReportsController}=load('api/reports/reports.controller'),{ReportsService}=load('services/reports.service'),{ReportSettingsService}=load('services/report-settings.service');
 const {RolesGuard}=load('auth/roles.guard'),{PermissionsGuard}=load('auth/permissions.guard'),{AppI18nService}=load('i18n/app-i18n.service'),{RequestLanguageResolver}=load('i18n/request-language.resolver'),{ProblemDetailsFilter}=load('common/problem.filter');
 class Fixture{}Module({imports:[I18nModule.forRoot({fallbackLanguage:'en',loader:I18nJsonLoader,loaderOptions:{path:path.join(root,'services/api-gateway/src/i18n'),watch:false},resolvers:[RequestLanguageResolver]})],controllers:[ReportsController],providers:[ReportsService,ReportSettingsService,AppI18nService]})(Fixture);
 app=await NestFactory.create(Fixture,{logger:false,abortOnError:false});
 app.use((req,res,next)=>{if(req.headers.authorization==='Bearer fixture-human')req.user={sub:'fixture-human',tenantId,principalType:'user',principalIds:['fixture-human'],roles:['admin'],permissions:[],raw:{}};next();});
 const grants={resolvePermissions:async()=>['report.template_data.read','report.jobs.execute'],hasAnyScopedPermission:async()=>false,recordPolicyDecision:async()=>{}};
 app.useGlobalGuards(new RolesGuard(new Reflector()),new PermissionsGuard(new Reflector(),grants));app.useGlobalFilters(new ProblemDetailsFilter(app.get(AppI18nService)));
 let rpcCalls=0;for(const owner of [ReportsService,ReportSettingsService]){const client=app.get(owner).alertsClient,native=client.send.bind(client);client.send=(...args)=>{rpcCalls++;return native(...args);};}
 await app.listen(0,'127.0.0.1');const base=await app.getUrl(),timezone='America/New_York';assert.notEqual(timezone,new Intl.DateTimeFormat().resolvedOptions().timeZone);
 for(const [method,route]of [['GET','/api/reports/template-data'],['POST','/api/reports/template-data'],['POST','/api/reports/run']]){
  const payload={site:'siteA',windowMs:3600000,idempotencyKey:`r01-${id}`,timezone},query=method==='GET'?`?${new URLSearchParams(Object.entries(payload).map(([k,v])=>[k,String(v)]))}`:'';
  const response=await fetch(base+route+query,{method,headers:{authorization:'Bearer fixture-human','content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(payload)}:{}),signal:AbortSignal.timeout(5000)});
  const body=await response.json();proof.observations.push({method,route,status:response.status,timezone,title:body.title,detail:body.detail});assert.equal(response.status,400,'Legitimate explicitly chosen timezone is rejected');
 }
 assert.equal(rpcCalls,0);proof.checks.push('Three public valid explicit-timezone requests rejected400 before any native RPC');proof.completed=true;
}catch(error){proof.error={name:error.name,message:error.message};process.exitCode=1;}finally{
 if(app){for(const token of ['services/reports.service','services/report-settings.service'])try{const exported=load(token),type=exported.ReportsService??exported.ReportSettingsService;app.get(type).alertsClient.close();}catch{}await app.close();}
 const file=path.join(__dirname,`R01-timezone-public-before-${new Date().toISOString().replaceAll(':','-')}-${id}.json`);fs.writeFileSync(file,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({file:path.basename(file),completed:proof.completed,observations:proof.observations.map(x=>({method:x.method,status:x.status})),error:proof.error}));
}}
main();
