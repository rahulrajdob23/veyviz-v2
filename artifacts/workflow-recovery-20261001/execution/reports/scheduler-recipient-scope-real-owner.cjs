// Native R12/R13 single-site recovery proof. Root launches serially; loopback fixture only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net');
const {randomUUID,createHash}=require('node:crypto');
require('reflect-metadata');
const mongoose=require('mongoose');
const r=require('../lpr-effects/runtime.cjs'),{freePort}=require('../ai-sync/runtime.cjs');
const root=process.cwd(),sha=x=>createHash('sha256').update(x).digest('hex');
const runId=randomUUID(),dbName=`scheduler_scope_${runId.replaceAll('-','')}`,uri='mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const proof={status:'prepared_running',runId,dbName,startedAt:new Date().toISOString(),cases:[],stages:[],pins:[],fixturesRetained:true,
  limitations:['Fresh UUID synthetic Topology site/camera inputs; empty actual Alerts journal, unavailable Analytics/other owner facts remain explicit.',
    'Actual PDFKit render, native frozen run/tick/outbox persistence and TCP Topology/Alerts; no Gateway/browser/enterprise-layout acceptance.',
    'Conditional Mongo object/signing leaf stores actual PDF bytes; no GCS signing/download acceptance.',
    'Only native SMTP adapter may connect to a verified 127.0.0.1 receiver and fixture.invalid addresses. No external messages.',
    'Controlled Date clock, post-commit independent settings-connection close, manual drain timing and cold owner reconstruction are declared seams; no physical process kill.']};
const connections=[],owners=[],apps=[];let topologyModels,alertRuntime,smtp;
function load(service,file){
  const source=`services/${service}/src/${file}.ts`,dist=service==='reports'?`services/reports/dist/services/reports/src/${file}.js`:`services/${service}/dist/${file}.js`;
  assert.ok(fs.statSync(path.join(root,dist)).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,`Stale compiled owner: ${source}`);
  if(!proof.pins.some(p=>p.source===source))proof.pins.push({source,dist,sourceSha256:sha(fs.readFileSync(path.join(root,source))),distSha256:sha(fs.readFileSync(path.join(root,dist)))});
  return require(path.join(root,dist));
}
const report=file=>load('reports',file),alert=file=>load('alerts',file),topology=file=>load('topology',file);
let ReportsService,ReportsDomainService,ReportSettingsService,ReportSnapshotsService,ReportSummaryLlmService,DeliveryOutboxService,
  reportArtifactSchema,AppService,AlertsDomainService,AlertTypesService,AlertsIncidentJournalService;
function loadOwners(){
  ({ReportsService}=report('services/reports.service'));({ReportsDomainService}=report('domains/reports/reports.service'));
  ({ReportSettingsService}=report('services/report-settings.service'));({ReportSnapshotsService}=report('services/report-snapshots.service'));
  ({ReportSummaryLlmService}=report('services/report-summary-llm.service'));({DeliveryOutboxService}=report('services/delivery-outbox.service'));
  ({reportArtifactSchema}=report('services/report-artifact'));({AppService}=alert('app.service'));({AlertsDomainService}=alert('domains/alerts/alerts.service'));
  ({AlertTypesService}=alert('services/alert-types.service'));({AlertsIncidentJournalService}=alert('services/alerts-incident-journal.service'));
  alert('http-rpc-exception.filter');
}
async function bounded(stage,work,ms=30000){proof.stages.push({stage,at:new Date().toISOString()});console.log(`[scheduler-site] ${stage}`);return r.deadline(Promise.resolve().then(work),stage,ms);}
async function withSchedulerClock(instant, work) {
  const RealDate = global.Date;
  global.Date = class Date extends RealDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  };
  try { return await work(); } finally { global.Date = RealDate; }
}
async function connect(options={}){const c=await mongoose.createConnection(uri,{dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:15000,...options}).asPromise();connections.push(c);return c;}
function models(c){
  const actual=(name,file,exported)=>c.model(name,report(file)[exported]);
  const input=collection=>c.model(collection,new mongoose.Schema({id:String},{strict:false,id:false,versionKey:false}),collection);
  return {input,settings:actual('Settings','models/report-settings.model','ReportSettingsSchema'),runs:actual('Runs','models/report-run.model','ReportRunSchema'),
    ticks:actual('Ticks','models/scheduled-report-tick.model','ScheduledReportTickSchema'),jobs:actual('Jobs','models/delivery-job.model','DeliveryJobSchema'),
    attempts:actual('Attempts','models/delivery-attempt.model','DeliveryAttemptSchema'),events:actual('Events','models/report-delivery-event.model','ReportDeliveryEventSchema'),
    alerts:c.model('Alerts',alert('models/alert.model').AlertSchema),types:c.model('Types',alert('models/alert-type.model').AlertTypeSchema),
    journal:c.model('Journal',alert('models/alerts-incident-journal.model').AlertsIncidentJournalSchema),cursor:c.model('Cursor',alert('models/alerts-incident-journal.model').AlertsIncidentJournalCursorSchema),
    objects:c.model('LocalObjects',new mongoose.Schema({key:{type:String,unique:true},artifact:Object,bytes:Buffer},{versionKey:false}),'fixture_scheduler_objects'),
    effects:c.model('LocalEffects',new mongoose.Schema({tenantId:String,sourceId:String,pdfSha256:String,destination:String,mimeSha256:String},{versionKey:false}),'fixture_scheduler_effects')};
}
function storage(m){
  async function inspect(bucket,key,binding,expected){
    const row=await m.objects.findOne({key:`${bucket}/${key}`}).lean().exec();if(!row)return null;
    const artifact=reportArtifactSchema.parse(row.artifact),buffer=Buffer.isBuffer(row.bytes)?row.bytes:Buffer.from(row.bytes.buffer??row.bytes);
    assert.equal(sha(buffer),artifact.sha256);assert.equal(buffer.length,artifact.sizeBytes);assert.equal(binding(artifact.rendererVersion),artifact.reportBinding);
    if(expected)assert.deepEqual(artifact,reportArtifactSchema.parse(expected));return {artifact,buffer};
  }
  return {isEnabled:()=>true,inspectReportArtifact:inspect,createReportArtifact:async({bucket,objectKey,buffer,filename,rendererVersion,binding})=>{
    assert.equal(buffer.subarray(0,5).toString(),'%PDF-');
    const artifact=reportArtifactSchema.parse({bucket,objectKey,filename,rendererVersion,generation:randomUUID(),sha256:sha(buffer),sizeBytes:buffer.length,
      contentType:'application/pdf',createdAt:new Date().toISOString(),reportBinding:binding(rendererVersion)});
    try{await m.objects.updateOne({key:`${bucket}/${objectKey}`},{$setOnInsert:{artifact,bytes:buffer}},{upsert:true}).exec();}catch(e){if(e.code!==11000)throw e;}
    return inspect(bucket,objectKey,binding);
  },signReportArtifact:async artifact=>`http://127.0.0.1:1/diagnostic-only/${artifact.sha256}`};
}
async function owner(){
  const connection=await connect(),m=models(connection);await Promise.all([m.settings,m.runs,m.ticks,m.jobs,m.attempts,m.events,m.objects,m.effects].map(x=>x.createIndexes()));
  const settingsConnection=await connect({bufferCommands:false}),settingsModel=settingsConnection.model('SettingsAuthority',report('models/report-settings.model').ReportSettingsSchema);
  const settings=new ReportSettingsService(settingsModel),snapshots=new ReportSnapshotsService(m.runs),outbox=new DeliveryOutboxService(m.jobs,m.attempts,m.events);
  outbox.requestDrain=()=>{}; // Timing seam only: actual persisted enqueue/claim/attempt/receipt and native SMTP adapter stay intact.
  const objectStorage=storage(m),reports=new ReportsService(m.input('occupancy_counts'),m.alerts,m.input('camera_live_states'),m.input('recordings'),
    m.input('report_agents'),m.input('report_cameras'),m.input('perimeters'),m.input('perimeter_events'),m.ticks,objectStorage,settings,new ReportSummaryLlmService(),snapshots,undefined,outbox);
  const o={connection,settingsConnection,m,settings,snapshots,outbox,reports,storage:objectStorage,domain:new ReportsDomainService(settings,reports,outbox)};owners.push(o);return o;
}
async function closeOwner(o){o.outbox.onModuleDestroy();o.reports.onModuleDestroy();if(o.settingsConnection.readyState)await o.settingsConnection.close();if(o.connection.readyState)await o.connection.close();}
async function startOwners(){
  const c=await connect(),sites=c.model('TopologySites',topology('models/site.model').SiteSchema),cameras=c.model('TopologyCameras',topology('models/camera.model').CameraSchema);
  await Promise.all([sites,cameras].map(x=>x.createIndexes()));topologyModels={sites,cameras};
  const {TopologyDomainController}=topology('domains/topology/topology.controller'),{TopologyDomainService}=topology('domains/topology/topology.service');
  const {SitesService}=topology('services/sites.service'),{CamerasService}=topology('services/cameras.service');
  const t=await r.serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)));
  apps.push(t.app);process.env.TOPOLOGY_SERVICE_PORT=String(t.port);
  const m=models(await connect()),types=new AlertTypesService(m.types);await Promise.all([m.alerts,m.journal,m.cursor].map(x=>x.createIndexes()));
  const noEffects=async()=>{throw Error('Alert effects outside scheduler fixture');};
  alertRuntime=new AppService(m.alerts,m.input('alert_camera_copies'),m.input('zones'),m.input('agents'),types,{isEnabled:()=>false},{notify:noEffects},{},
    {ensureEnqueued:noEffects},undefined,new AlertsIncidentJournalService(m.journal,m.cursor));
  const {AlertsDomainController}=alert('domains/alerts/alerts.controller');
  const a=await r.serve(AlertsDomainController,AlertsDomainService,new AlertsDomainService(alertRuntime,types,{},{},{},undefined,undefined,m.alerts,m.types));
  apps.push(a.app);process.env.ALERTS_SERVICE_PORT=String(a.port);
}
async function configure(o,tenantId,email,assignment){
  await topologyModels.sites.create([{tenantId,id:'siteA',name:'Synthetic scheduler A'},{tenantId,id:'siteB',name:'Synthetic scheduler B'}]);
  await topologyModels.cameras.create([{tenantId,id:'cameraA',cameraId:'localA',siteId:'siteA',agentId:'fixture',name:'Synthetic camera A',rtspUrl:'rtsp://example.invalid/unused'}]);
  process.env.REPORT_TENANT_CATALOG_JSON=JSON.stringify({[tenantId]:{siteScope:'siteA',siteName:'Synthetic scheduler A'}});
  const saved=await o.domain.reportSettingsSet({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,emails:[email],locale:'en',timezone:'UTC',
    schedule:{enabled:true,cron:'0 * * * *',timezone:'UTC'},delivery:{email:{enabled:true,useConfiguredRecipients:true,recipients:[email],recipientSites:[{email,siteIds:[assignment]}]}}});
  assert.deepEqual(saved.delivery.email.recipientSites,[{email,siteIds:[assignment]}]);return saved;
}
async function cold(tenantId){
  const c=await connect(),m=models(c);
  try{
    const [runs,ticks,jobs,attempts,effects]=await Promise.all([m.runs.find({tenantId}).lean(),m.ticks.find({tenantId}).lean(),m.jobs.find({tenantId}).lean(),m.attempts.find({tenantId}).lean(),m.effects.find({tenantId}).lean()]);
    const objects=await m.objects.find({'artifact.objectKey':{$in:runs.map(x=>x.artifact?.objectKey).filter(Boolean)}}).lean();
    return {counts:{runs:runs.length,ticks:ticks.length,jobs:jobs.length,attempts:attempts.length,effects:effects.length,objects:objects.length},
      frozen:runs.map(x=>({reportRunId:x.reportRunId,scope:x.scope,snapshotSha256:sha(JSON.stringify(x.snapshot)),summary:x.summary,artifact:x.artifact,
        accessScope:x.snapshot.accessScope,context:x.snapshot.template.meta.runContext,sourceAvailability:x.snapshot.template.sourceAvailability,
        analyticsStatus:x.snapshot.template.operatorFacts?.status})),
      ticks:ticks.map(x=>({tickKey:x.tickKey,executionContext:x.executionContext,completedAt:x.completedAt,lastError:x.lastError,claimToken:x.claimToken})),
      jobs:jobs.map(x=>({sourceId:x.sourceId,status:x.status,providerAcceptanceState:x.providerAcceptanceState,attemptCount:x.attemptCount,
        channel:x.channel,provider:x.provider,retryAfter:x.retryAfter,claimExpiresAt:x.claimExpiresAt,
        hasPayload:Object.hasOwn(x,'payload'),hasPendingLifecycleEvent:Object.hasOwn(x,'pendingLifecycleEvent')})),
      effects:effects.map(x=>({sourceId:x.sourceId,pdfSha256:x.pdfSha256,destination:x.destination})),
      objectBytes:objects.map(x=>({key:x.key,generation:x.artifact.generation,sha256:sha(Buffer.isBuffer(x.bytes)?x.bytes:Buffer.from(x.bytes.buffer??x.bytes))}))};
  }finally{await c.close();}
}
function observeRun(o,entry){const native=o.reports.run.bind(o.reports);o.reports.run=async(...args)=>{entry.calls.push({site:args[1],tenantId:args[3],context:args[6]});const result=await native(...args);entry.results.push(result);return result;};}
async function scenario(name,assignment,outage,now){
  const tenantId=`scheduler-${randomUUID()}`,email=`recipient-${randomUUID()}@fixture.invalid`,entry={name,tenantId,email,status:'running',calls:[],results:[]};proof.cases.push(entry);
  let o=await owner();entry.settings=await configure(o,tenantId,email,assignment);observeRun(o,entry);
  if(outage){const native=o.storage.signReportArtifact;let closed=false;o.storage.signReportArtifact=async artifact=>{
    const href=await native(artifact);if(!closed){const row=await o.snapshots.readRun(tenantId,(await o.m.runs.findOne({tenantId}).lean()).reportRunId);
      assert.deepEqual(row.artifact,artifact);await o.settingsConnection.close();assert.equal(o.settingsConnection.readyState,0);assert.equal(o.connection.readyState,1);closed=true;entry.postCommitBarrier={settingsReaderClosed:true,outboxConnectionOpen:true,artifactSha256:artifact.sha256};}return href;};}
  const beforeSmtp=smtp.metrics.messages;
  await withSchedulerClock(now,()=>o.reports.runScheduled());entry.initial=await cold(tenantId);
  assert.equal(entry.calls.length,1);assert.equal(entry.results.length,1);assert.equal(entry.results[0].site,'siteA');
  assert.deepEqual(entry.initial.counts,{runs:1,ticks:1,jobs:0,attempts:0,effects:0,objects:1});
  assert.equal(entry.initial.frozen[0].accessScope.siteId,'siteA');assert.deepEqual(entry.initial.frozen[0].accessScope.cameraIds,['cameraA']);
  assert.equal(entry.initial.frozen[0].sourceAvailability.scope,'available');assert.equal(entry.initial.frozen[0].analyticsStatus,'unavailable');
  assert.equal(smtp.metrics.messages,beforeSmtp);assert.equal(entry.initial.ticks[0].claimToken,undefined);
  if(outage){assert.equal(entry.results[0].delivery.email.retryable,true);assert.equal(entry.results[0].delivery.email.status,'unknown');
    assert.equal(entry.results[0].delivery.email.providerAcceptanceState,'not_started');assert.equal(entry.initial.ticks[0].completedAt,undefined);
    assert.equal(entry.initial.ticks[0].lastError,'scheduled_tick_delivery_unavailable');}
  else{assert.equal(entry.results[0].delivery.email.retryable,false);assert.equal(entry.results[0].delivery.email.status,'failed');
    assert.ok(entry.initial.ticks[0].completedAt);assert.notEqual(entry.results[0].delivery.email.providerAcceptanceState,'accepted');}
  await closeOwner(o);o=await owner();observeRun(o,entry);
  await withSchedulerClock(now+6*60000,()=>o.reports.runScheduled());
  if(outage){
    entry.preDrain={at:new Date().toISOString(),adapterKeys:[...o.outbox.adapters.keys()],draining:o.outbox.draining,
      workerBatchSize:o.outbox.workerBatchSize,facts:await cold(tenantId)};
    entry.drain=await o.outbox.processDueJobs();
  }
  entry.restored=await cold(tenantId);
  assert.deepEqual(entry.restored.frozen,entry.initial.frozen,'Original run/context/snapshot/summary/receipt must remain identical');
  assert.deepEqual(entry.restored.objectBytes,entry.initial.objectBytes,'Original generation and actual PDF bytes unchanged');
  assert.ok(entry.restored.ticks[0].completedAt);
  if(outage){assert.equal(entry.calls.length,2);assert.deepEqual(entry.calls[1].context,entry.calls[0].context);
    assert.deepEqual(entry.restored.counts,{runs:1,ticks:1,jobs:1,attempts:1,effects:1,objects:1});
    assert.equal(entry.restored.jobs[0].providerAcceptanceState,'accepted');assert.equal(entry.restored.effects[0].sourceId,entry.initial.frozen[0].reportRunId);
    assert.equal(entry.restored.effects[0].pdfSha256,entry.initial.frozen[0].artifact.sha256);assert.equal(entry.restored.effects[0].destination,email);
    assert.equal(smtp.metrics.messages,beforeSmtp+1);
  }else{assert.equal(entry.calls.length,1);assert.deepEqual(entry.restored.counts,entry.initial.counts);assert.equal(smtp.metrics.messages,beforeSmtp);}
  await withSchedulerClock(now+7*60000,()=>o.reports.runScheduled());await o.outbox.processDueJobs();entry.repeated=await cold(tenantId);
  assert.deepEqual(entry.repeated,entry.restored,'Completed tick must never regenerate or submit again');entry.status='passed';await closeOwner(o);
}
async function startSmtp(){
  const c=await connect(),m=models(c),sockets=new Set(),metrics={messages:0,accepted:0,connections:0,failures:[]};
  const server=net.createServer(socket=>{
    if(++metrics.connections>6)return socket.end('421 fixture connection cap\r\n');sockets.add(socket);socket.once('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    socket.setTimeout(15000,()=>socket.destroy());socket.write('220 localhost scheduler fixture\r\n');let buffer='',data=false,busy=false,recipients=[];
    async function accept(message){
      assert.equal(recipients.length,1);assert.match(recipients[0],/@fixture\.invalid$/);assert.ok(++metrics.messages<=1,'At most one SMTP message allowed');
      const part=message.split(/\r\n--[^\r\n]+\r\n/).find(x=>/Content-Type:\s*application\/pdf/i.test(x));assert.ok(part);
      const bytes=Buffer.from(part.slice(part.indexOf('\r\n\r\n')+4).split(/\r\n--/)[0].replace(/\s/g,''),'base64');assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
      const pdfSha256=sha(bytes),rows=await m.runs.find({'artifact.sha256':pdfSha256}).lean();assert.equal(rows.length,1);
      await m.effects.create({tenantId:rows[0].tenantId,sourceId:rows[0].reportRunId,pdfSha256,destination:recipients[0],mimeSha256:sha(message)});
      metrics.accepted++;socket.write('250 accepted-loopback\r\n');
    }
    function pump(){
      if(busy)return;if(Buffer.byteLength(buffer)>512*1024)return socket.destroy();
      if(data){const end=buffer.indexOf('\r\n.\r\n');if(end<0)return;const message=buffer.slice(0,end).replace(/\r\n\.\./g,'\r\n.');buffer=buffer.slice(end+5);data=false;busy=true;
        accept(message).catch(e=>{metrics.failures.push(r.safeError(e));socket.end('550 fixture validation failed\r\n');}).finally(()=>{recipients=[];busy=false;pump();});return;}
      while(buffer.includes('\r\n')){const end=buffer.indexOf('\r\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
        if(/^EHLO/i.test(line))socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if(/^AUTH PLAIN/i.test(line))socket.write('235 authenticated-fixture\r\n');
        else if(/^MAIL FROM:/i.test(line)){recipients=[];socket.write('250 ok\r\n');}
        else if(/^RCPT TO:/i.test(line)){const to=/^RCPT TO:<([^>]+)>/i.exec(line)?.[1]?.toLowerCase();if(!to||!/@fixture\.invalid$/.test(to)||recipients.length)socket.write('550 destination refused\r\n');else{recipients.push(to);socket.write('250 ok\r\n');}}
        else if(/^DATA$/i.test(line)){data=true;socket.write('354 end with dot\r\n');pump();return;}
        else if(/^QUIT$/i.test(line)){socket.end('221 goodbye\r\n');return;}else socket.write('250 ok\r\n');
      }
    }socket.on('data',chunk=>{buffer+=chunk.toString();pump();});
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});assert.equal(server.address().address,'127.0.0.1');
  return {metrics,port:server.address().port,close:async()=>{for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve));await c.close();}};
}
async function main(){
  await bounded('verify and load current compiled owners',loadOwners);
  proof.helperHashes=Object.fromEntries(['../lpr-effects/runtime.cjs','../ai-sync/runtime.cjs'].map(p=>[p,sha(fs.readFileSync(path.join(__dirname,p)))]));
  process.env.NODE_ENV='test';process.env.INTERNAL_SERVICE_TOKEN=randomUUID();process.env.INTERNAL_SERVICE_TLS_ENABLED='false';
  process.env.REPORTS_INCIDENT_SOURCE_MODE='legacy';process.env.REPORT_SUMMARY_LLM_ENABLED='false';process.env.REPORT_RENDERER='pdfkit';process.env.GCS_REPORTS_BUCKET=`fixture-scheduler-${runId}`;process.env.REPORT_WINDOW_MS='3600000';
  for(const k of ['INTERNAL_SERVICE_TOKEN_FILE','REDIS_URL','REDIS_URL_FILE','REPORT_TENANT_CATALOG_SOURCE','REPORTS_GATEWAY_BASE_URL','SMTP_USER_FILE','SMTP_PASS_FILE'])delete process.env[k];
  for(const service of ['TOPOLOGY','ALERTS','ANALYTICS','LPR','WATCHLIST','RECORDINGS']){process.env[`${service}_SERVICE_HOST`]='127.0.0.1';process.env[`${service}_SERVICE_TLS_ENABLED`]='false';}
  const unavailable=await freePort();for(const service of ['ANALYTICS','LPR','WATCHLIST','RECORDINGS'])process.env[`${service}_SERVICE_PORT`]=String(unavailable);
  smtp=await bounded('start verified loopback SMTP',startSmtp);process.env.SMTP_HOST='127.0.0.1';process.env.SMTP_PORT=String(smtp.port);process.env.SMTP_SECURE='false';
  process.env.SMTP_USER=`fixture-${randomUUID()}`;process.env.SMTP_PASS=randomUUID();process.env.SMTP_FROM='sender@fixture.invalid';
  await bounded('start actual Topology and empty Alerts TCP owners',startOwners);
  const now=Math.floor(Date.now()/3600000)*3600000;proof.controlledClock=new Date(now).toISOString();
  await bounded('post-commit settings outage and cold same-tick recovery',()=>scenario('retryable-settings-reader-outage','siteA',true,now),90000);
  await bounded('terminal wrong-site refusal and completed tick cold replay',()=>scenario('terminal-wrong-site','siteB',false,now),90000);
  assert.equal(smtp.metrics.messages,1);assert.equal(smtp.metrics.accepted,1);assert.deepEqual(smtp.metrics.failures,[]);
  for(const p of proof.pins){assert.equal(sha(fs.readFileSync(path.join(root,p.source))),p.sourceSha256);assert.equal(sha(fs.readFileSync(path.join(root,p.dist))),p.distSha256);}
  for(const [p,h]of Object.entries(proof.helperHashes))assert.equal(sha(fs.readFileSync(path.join(__dirname,p))),h);
  proof.status='passed';
}
const watchdog=setTimeout(()=>{console.error('scheduler-scope overall deadline exceeded');process.exit(1);},240000);watchdog.unref();
main().catch(e=>{proof.status='failed_setup_or_oracle';proof.failure={...r.safeError(e),stage:proof.stages.at(-1)?.stage,stack:String(e.stack).split('\n').slice(0,5)};}).finally(async()=>{
  for(const o of owners)try{await closeOwner(o);}catch(e){(proof.cleanupErrors??=[]).push(r.safeError(e));}
  alertRuntime?.topologyClient?.close();for(const a of apps.reverse())try{await a.close();}catch(e){(proof.cleanupErrors??=[]).push(r.safeError(e));}
  if(smtp){proof.smtp=smtp.metrics;await smtp.close();}for(const c of connections)if(c.readyState)await c.close();clearTimeout(watchdog);
  proof.finishedAt=new Date().toISOString();const file=`scheduler-recipient-scope-real-owner-${proof.finishedAt.replaceAll(':','-')}-${runId}.json`;
  fs.writeFileSync(path.join(__dirname,file),JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({status:proof.status,receipt:file,cases:proof.cases.map(({name,status})=>({name,status}))}));
  if(proof.status!=='passed')process.exitCode=1;
});
