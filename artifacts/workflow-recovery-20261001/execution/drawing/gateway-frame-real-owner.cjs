// Actual HTTP controller/validation/camera guard -> actual TCP Analytics controller -> real Mongo.
// Identity middleware and IAM permission lookup are controlled seams: this is not mTLS proof.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
require('reflect-metadata');
const mongoose=require('mongoose');
const {NestFactory}=require('@nestjs/core'),{Module}=require('@nestjs/common');
const {Transport}=require('@nestjs/microservices');
const {I18nModule,I18nJsonLoader,I18nService}=require('nestjs-i18n');
const load=(service,file)=>require(path.join(process.cwd(),'services',service,'dist',file));
process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TLS_ENABLED='false';
process.env.INTERNAL_SERVICE_TOKEN=randomUUID();delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';
process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a,tenant-b';
const {MeasurementV2Service}=load('analytics','services/measurement-v2.service');
const {MeasurementConfigProjectionService}=load('analytics','services/measurement-config-projection.service');
const {MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MEASUREMENT_V2_DURABLE_MODELS}=load('analytics','models/measurement-v2.model');
const {projectionFixture}=load('analytics','services/__fixtures__/measurement-config.fixture');
const {AnalyticsCoreController}=load('analytics','domains/analytics-core/analytics-core.controller');
const {AnalyticsDomainService}=load('analytics','domains/analytics/analytics.service');
const {AiRuleMeasurementsController}=load('api-gateway','api/topology/ai-rule-measurements.controller');
const {AiRuleMeasurementsService}=load('api-gateway','api/topology/ai-rule-measurements.service');
const {InternalOrServiceClientMediaIngestGuard}=load('api-gateway','auth/internal-or-service-client-media-ingest.guard');
const {PermissionsResolverService}=load('api-gateway','auth/permissions-resolver.service');
const {ProblemDetailsFilter}=load('api-gateway','common/problem.filter');
const {AppI18nService}=load('api-gateway','i18n/app-i18n.service');

async function main(){
 const dbName=`workflow_gateway_frame_${randomUUID().replaceAll('-','')}`;
 const connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName,serverSelectionTimeoutMS:3000}).asPromise();
 const apps=[],checks=[];let runtime,gateway;
 const proof={capturedAt:new Date().toISOString(),dbName,completed:false,seams:['controlled identity middleware; no certificate verification','controlled IAM permissions/camera grants','loopback TCP; TLS has separate owner checks','no Alerts drain or external worker application in this check'],checks};
 try{
  const projection=new MeasurementConfigProjectionService(connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema));
  for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)connection.model(name,schema);
  runtime=new MeasurementV2Service(connection);await projection.onModuleInit();await runtime.onModuleInit();runtime.onModuleDestroy();
  const config=projectionFixture();await projection.project('tenant-a',config);
  class AnalyticsModule{}
  Module({controllers:[AnalyticsCoreController],providers:[{provide:AnalyticsDomainService,useValue:{}},{provide:MeasurementConfigProjectionService,useValue:projection},{provide:MeasurementV2Service,useValue:runtime}]})(AnalyticsModule);
  // Reserve an ephemeral port and immediately hand it to Nest; bounded local-only runner.
  const probe=require('node:net').createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const analytics=await NestFactory.createMicroservice(AnalyticsModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port},logger:false});apps.push(analytics);await analytics.listen();
  process.env.ANALYTICS_SERVICE_HOST='127.0.0.1';process.env.ANALYTICS_SERVICE_PORT=String(port);
  gateway=new AiRuleMeasurementsService();
  const grants={resolvePermissions:async()=>['topology.ai_rule_measurements.ingest'],resolveAllowedCameraIds:async()=>['resource-a']};
  class GatewayModule{}
  Module({imports:[I18nModule.forRoot({fallbackLanguage:'en',loader:I18nJsonLoader,loaderOptions:{path:path.join(process.cwd(),'services/api-gateway/src/i18n'),watch:false},resolvers:[]})],controllers:[AiRuleMeasurementsController],providers:[{provide:AiRuleMeasurementsService,useValue:gateway},{provide:PermissionsResolverService,useValue:grants},InternalOrServiceClientMediaIngestGuard]})(GatewayModule);
  const http=await NestFactory.create(GatewayModule,{logger:false});apps.push(http);
  http.useGlobalFilters(new ProblemDetailsFilter(new AppI18nService(http.get(I18nService))));
  http.use((req,res,next)=>{
   const identity=req.headers['x-qa-identity'];
   if(identity)req.user={sub:identity==='publisher-b'?'publisher-b':'publisher-a',tenantId:identity==='foreign'?'tenant-b':'tenant-a',principalType:identity==='human'?'user':'client',authnMethod:identity==='bearer'?'bearer':identity==='human'?'oidc':'service-client-mtls',permissions:[]};
   next();
  });await http.listen(0,'127.0.0.1');const base=await http.getUrl();
  const now=Date.now()-15000;
  const frame=(eventId,sequence,value=12,offset=0,targets=['queue-rule'])=>({schemaVersion:2,eventId,sourceInstanceId:'source-a',sequence,occurredAt:new Date(now+offset).toISOString(),emittedAt:new Date(now+offset).toISOString(),registryId:config.registryId,calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:config.rules.filter(r=>targets.includes(r.ruleId)).map(r=>({ruleId:r.ruleId,ruleRevisionId:r.ruleRevisionId,ruleHash:r.ruleHash})),observations:config.bindings.map(b=>({geometryId:b.geometryId,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,objectClass:'person',measurementKind:b.measurementKind,...(b.measurementKind==='queue_depth'?{queueDepth:value}:{occupancy:0})}))});
  const post=async(body,identity='machine',headers={})=>{
   const response=await fetch(`${base}/api/topology/measurement-frames/v2`,{method:'POST',headers:{'content-type':'application/json',...(identity?{'x-qa-identity':identity}:{}),...headers},body:JSON.stringify(body)});
   return {status:response.status,body:await response.json()};
  };
  const input=frame('http-open',1);
  for(const identity of [null,'human','bearer']){const r=await post(input,identity,{'x-machine-ingress-kind':'service-client','x-internal-token':process.env.INTERNAL_SERVICE_TOKEN});assert.ok([401,403].includes(r.status));}
  assert.equal(await connection.model('MeasurementInbox').countDocuments({}),0);checks.push('anonymous/human/bearer and spoofed machine/internal headers cannot write');
  const denied=await post({...input,registryId:'resource-outside-grant'});assert.equal(denied.status,403);checks.push('camera outside controlled grant denied before owner writes');
  const malformed=await post({...input,publisherId:'spoofed'});assert.equal(malformed.status,400);checks.push('strict HTTP schema rejects publisher override');
  const opened=await post(input);assert.equal(opened.status,201);assert.deepEqual(opened.body,{data:{eventId:input.eventId,result:'accepted'}});
  assert.equal((await connection.model('MeasurementCurrentState').findOne({measurementBindingId:'queue'}).lean()).publisherId,'publisher-a');
  assert.equal(await connection.model('RuleEpisode').countDocuments({active:true}),1);checks.push('actual HTTP/TCP commit returns accepted; publisher sourced from authenticated principal; one targeted episode');
  assert.equal((await post(input)).body.data.result,'duplicate');
  assert.equal((await post({...input,observations:frame('ignored',2,13).observations})).body.data.result,'conflict');
  assert.equal(await connection.model('MeasurementInbox').countDocuments({eventId:input.eventId}),1);checks.push('exact replay duplicate and changed same event conflict without extra episode');
  assert.equal((await post(frame('http-observe',2,15,3000))).body.data.result,'accepted');
  assert.equal(await connection.model('RuleEpisode').countDocuments({active:true}),1);
  assert.equal(await connection.model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.observe'}),1);checks.push('fresh repeated true appends one observe intent to same episode');
  const foreign=await post(frame('http-foreign',3,12,4000),'foreign');assert.equal(foreign.body.data.reason,'configuration_unavailable');
  assert.equal(await connection.model('MeasurementInbox').countDocuments({tenantId:'tenant-b'}),0);checks.push('foreign tenant cannot resolve projection or write current state');
  assert.equal((await post(frame('http-measure',3,12,5000,[]))).body.data.result,'accepted');assert.equal(await connection.model('RuleEpisode').countDocuments({}),1);checks.push('explicit measure-only frame has no implicit rule fanout');
  assert.equal((await post(frame('http-clear',4,0,7000))).body.data.result,'accepted');assert.equal(await connection.model('RuleEpisode').countDocuments({active:true}),0);
  assert.equal(await connection.model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.close'}),1);checks.push('fresh false commits condition-cleared and one durable close intent');
  proof.completed=true;
 }finally{
  runtime?.onModuleDestroy();gateway?.analyticsClient?.close();gateway?.topologyClient?.close();
  for(const app of apps.reverse())await app.close();await connection.close();
  fs.writeFileSync(path.join(__dirname,'gateway-frame-real-owner.json'),JSON.stringify(proof,null,2)+'\n');
 }
 console.log(JSON.stringify({completed:proof.completed,checks:checks.length,dbName}));
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
