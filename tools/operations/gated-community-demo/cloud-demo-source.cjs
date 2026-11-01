'use strict';
// Controlled Cloud simulator. Uses deployed owners; never changes application code or indexes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const TARGET = Object.freeze({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',agentId:'kgf-studio',zoneId:'kgf-studio-entrance'});
const GENERATION='gated-dashboard-demo-20261029-v1';
const PUBLISHER='gated-dashboard-demo';
const LABEL='SYNTHETIC DASHBOARD DEMO';
let stage='initializing';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function compileSource(calibration) {
  assert.ok(calibration&&typeof calibration==='object','demo_configuration_missing');
  assert.equal(calibration.tenantId,TARGET.tenantId,'demo_tenant_changed');
  assert.equal(calibration.registryId,TARGET.registryId,'demo_camera_changed');
  assert.equal(calibration.siteId,TARGET.siteId,'demo_site_changed');
  assert.equal(calibration.status,'published','demo_not_published');
  assert.equal(calibration.calibrationVersion,1,'demo_version_changed');
  const line=calibration.entranceLines.find(x=>x.id==='gated-dashboard-demo-door');
  const area=calibration.perimeterPolygons.find(x=>x.id==='gated-dashboard-demo-area');
  assert.equal(calibration.entranceLines.length,1,'other_lines_present');
  assert.equal(calibration.perimeterPolygons.length,1,'other_areas_present');
  assert.ok(line?.enabled&&line.isMallEntry&&line.rule?.objectClass==='person'&&line.enterFrom!=='unknown','demo_line_invalid');
  assert.ok(area?.enabled&&area.rule?.intent==='count_zone'&&area.rule.objectClass==='person','demo_area_invalid');
  assert.ok(line.name.startsWith(LABEL)&&area.name.startsWith(LABEL),'demo_labels_changed');
  assert.equal(line.measurementTarget.floorId,TARGET.agentId,'demo_line_target_changed');
  assert.equal(area.measurementTarget.floorId,TARGET.agentId,'demo_area_target_changed');
  assert.equal(line.points.length,2,'demo_line_geometry_invalid');
  for(const point of [...line.points,...area.points]) assert.ok(point.x>=0&&point.x<=1&&point.y>=0&&point.y<=1,'demo_geometry_invalid');
  return Object.freeze({calibration,line,area,geometryDigest:sha(JSON.stringify([line.points,line.enterFrom,area.points])),generation:GENERATION});
}
function sample(sequence,balance) {
  assert.ok(Number.isSafeInteger(sequence)&&sequence>0,'sequence_invalid');
  assert.ok(Number.isSafeInteger(balance)&&balance>=0,'balance_invalid');
  const entries=(sequence-1)%12<6?2:0;
  const exits=entries?0:Math.min(2,balance);
  return {entries,exits,balance:balance+entries-exits};
}
function measurementFrame(projection,sequence,balance,at) {
  assert.equal(projection.tenantId,TARGET.tenantId,'projection_tenant_changed');
  assert.equal(projection.registryId,TARGET.registryId,'projection_camera_changed');
  assert.equal(projection.rules.length,0,'demo_incident_rules_present');
  assert.equal(projection.bindings.length,1,'demo_bindings_changed');
  const binding=projection.bindings[0];
  assert.equal(binding.measurementBindingId,'gated-dashboard-demo-occupancy','demo_binding_changed');
  assert.ok(binding.enabled&&binding.currentAnalyticsEnabled&&binding.historyAnalyticsEnabled,'demo_analytics_disabled');
  assert.ok(Number.isSafeInteger(sequence)&&sequence>0&&Number.isSafeInteger(balance)&&balance>=0,'measurement_value_invalid');
  return {schemaVersion:2,eventId:GENERATION+':occupancy:'+sequence,sourceInstanceId:GENERATION,sequence,occurredAt:at,emittedAt:at,tenantId:TARGET.tenantId,registryId:TARGET.registryId,calibrationVersion:1,projectionSeq:projection.projectionSeq,ruleTargets:[],deliveryMode:'replay',observations:[{geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',measurementKind:'occupancy',occupancy:balance}]};
}
function client(prefix,host) {
  const {createInternalTcpClient}=require('./dist/common/internal-tcp-client');
  return createInternalTcpClient({hostEnvKeys:[prefix+'_SERVICE_HOST',prefix+'_HOST'],portEnvKeys:[prefix+'_SERVICE_PORT',prefix+'_PORT'],defaultHost:host,defaultPort:7001});
}
function internalToken() {return process.env.INTERNAL_SERVICE_TOKEN?.trim()||fs.readFileSync(process.env.INTERNAL_SERVICE_TOKEN_FILE,'utf8').trim();}
function safeFailure(error) {
  const words=String(error?.message??error?.error??'').toLowerCase();
  return {name:error?.name??typeof error,code:error?.code??null,status:typeof error?.status==='number'?error.status:typeof error?.statusCode==='number'?error.statusCode:null,fields:error&&typeof error==='object'?Object.keys(error).filter(k=>/^[a-zA-Z_]{1,40}$/.test(k)):[],labels:['unauthorized','forbidden','permission','timeout','mongo','validation','not found','unsupported','unavailable','internal server error','connect','certificate','tls','auth'].filter(k=>words.includes(k))};
}
function isTransientFailure(error) {
  return ['MongoServerSelectionError','MongoNetworkError'].includes(error?.name)||/connection operation buffering timed out|server selection timed out|ECONNRESET|ECONNREFUSED/i.test(String(error?.message??''));
}
async function rpc(connection,cmd,body) {
  const {firstValueFrom,timeout}=require('rxjs');
  return firstValueFrom(connection.send({cmd},{tenantId:TARGET.tenantId,internalToken:internalToken(),...body}).pipe(timeout(20000)));
}
async function applySource() {
  const topology=client('TOPOLOGY','topology-service');
  try {
    const reply=await rpc(topology,'topology.sync.snapshot',{});
    const snapshot=reply.data;
    const source=compileSource(snapshot.cameraCalibrations.find(c=>c.registryId===TARGET.registryId));
    // This process actually loads/validates the published geometry before acknowledging it.
    const current=await rpc(topology,'camera-calibration-readiness.get',{registryId:TARGET.registryId});
    const prior=current.data.items.find(r=>r.calibrationVersion===source.calibration.calibrationVersion&&r.processorGeneration===GENERATION&&r.status==='ready'&&r.appliedAt);
    if(prior){console.log(JSON.stringify({kind:'demo-source-already-applied',registryId:TARGET.registryId,appliedAt:prior.appliedAt,generation:GENERATION}));return;}
    const appliedAt=new Date().toISOString();
    const body={...TARGET,status:'ready',calibrationVersion:source.calibration.calibrationVersion,topologyCursor:snapshot.nextCursor,streamVariant:source.calibration.frame.streamVariant,checkedAt:appliedAt,appliedAt,processorGeneration:GENERATION,errors:[],warnings:[],
      ruleReadiness:[{ruleId:source.line.rule.ruleId,geometryId:source.line.id,intent:'entry_line',status:'ready',supportedMetricKinds:['line_crossing'],errors:[],warnings:[]},{ruleId:source.area.rule.ruleId,geometryId:source.area.id,intent:'count_zone',status:'ready',supportedMetricKinds:['count'],errors:[],warnings:[]}],
      workerId:PUBLISHER,sourceSystem:LABEL,modelVersion:'deterministic-demo-v1'};
    // Public readiness shape uses registryId, not the internal alias field.
    delete body.zoneId;
    const schema=require('@veyviz/shared/dist/domain/camera-calibration').CameraCalibrationReadinessIngestSchema;
    schema.parse(body);
    await rpc(topology,'camera-calibration-readiness.ingest',{body});
    console.log(JSON.stringify({kind:'demo-source-applied',...TARGET,generation:GENERATION,appliedAt,geometryDigest:source.geometryDigest,physicalCameraMeasurements:false}));
  } finally {topology.close();}
}
async function importRecording(input) {
  // The pod-bound binary probe qualified native client initialization before stdin read.
  stage='create_recordings_client';
  const recordings=client('RECORDINGS','recordings-service');
  const id='gated-demo-floor-entrance-20261029-v1';
  try {
    stage='read_replay_bytes';
    assert.equal(input.clipSha256,'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f','clip_hash_selection_changed');
    const bytes=fs.readFileSync(0);
    assert.equal(bytes.length,4392489,'clip_size_changed');
    assert.equal(sha(bytes),input.clipSha256,'clip_bytes_changed');
    stage='read_recording_owner';
    const listing=await rpc(recordings,'recordings.list',{query:{siteId:TARGET.siteId,cameraId:TARGET.registryId,page:1,limit:100}});
    const existing=listing.data.find(row=>row.id===id);
    if(existing){console.log(JSON.stringify({kind:'demo-recording-already-indexed',id,registryId:TARGET.registryId}));return;}
    assert.ok(Number.isSafeInteger(input.recordingStart)&&input.recordingStart<=Date.now(),'recording_time_invalid');
    const request={recordingId:id,camera:{id:TARGET.registryId},floor:{id:TARGET.agentId},fileName:'SYNTHETIC-DEMO-Floor-Entrance',contentType:'video/mp4',ttlSeconds:300};
    stage='request_recording_upload';
    const upload=await rpc(recordings,'recordings.media_upload_url',{body:request});
    const location=new URL(upload.uploadUrl);
    assert.equal(location.protocol,'https:','upload_protocol_changed');
    assert.ok(location.hostname==='storage.googleapis.com'||location.hostname.endsWith('.storage.googleapis.com'),'upload_host_changed');
    stage='upload_recording_bytes';
    const response=await fetch(upload.uploadUrl,{method:'PUT',headers:upload.headers,body:bytes,signal:AbortSignal.timeout(90000)});
    assert.ok(response.ok,'recording_upload_failed');
    const body={recordingId:id,camera:{id:TARGET.registryId,name:'Floor Entrance'},site:{id:TARGET.siteId,name:'Aluva'},floor:{id:TARGET.agentId,name:'pi-box-floor'},zone:{id:TARGET.zoneId,name:'Entrance'},time:{start:input.recordingStart,end:input.recordingStart+16467},media:{bucket:upload.bucket,objectKey:upload.objectKey,sizeBytes:bytes.length,durationSeconds:16.466667},metadata:{label:LABEL+' - Floor Entrance replay',synthetic:true,sourceClipSha256:input.clipSha256,physicalCameraEvidence:false}};
    stage='ingest_recording_metadata';
    const receipt=await rpc(recordings,'recordings.ingest',{body});
    assert.equal(receipt.id,id,'recording_receipt_changed');
    console.log(JSON.stringify({kind:'demo-recording-indexed',id,...TARGET,bytes:bytes.length,sha256:input.clipSha256,playbackVerified:false}));
  }finally{recordings.close();}
}
async function seedAnalytics() {
  const topology=client('TOPOLOGY','topology-service');
  const analytics=client('ANALYTICS','analytics-service');
  try {
    const {data:projection}=await rpc(topology,'measurement-config-projection.read',{registryId:TARGET.registryId,calibrationVersion:1});
    assert.equal(projection.registryId,TARGET.registryId,'projection_camera_changed');
    assert.equal(projection.rules.length,0,'demo_incident_rules_present');
    assert.equal(projection.bindings.length,1,'demo_bindings_changed');
    const binding=projection.bindings[0];
    assert.equal(binding.measurementBindingId,'gated-dashboard-demo-occupancy','demo_binding_changed');
    assert.ok(binding.enabled&&binding.currentAnalyticsEnabled&&binding.historyAnalyticsEnabled,'demo_analytics_disabled');
    const at=new Date().toISOString();
    const body=measurementFrame(projection,1,10,at);
    require('@veyviz/shared/dist/domain/measurement-v2').CanonicalCameraMeasurementFrameV2Schema.parse(body);
    const receipt=await rpc(analytics,'analytics.measurement-frame.submit',{publisherId:PUBLISHER,body});
    assert.ok(['accepted','duplicate'].includes(receipt.data.result),'analytics_sample_rejected');
    console.log(JSON.stringify({kind:'demo-analytics-sample',...TARGET,sequence:1,value:10,receipt:receipt.data,occurredAt:at,physicalCameraMeasurements:false}));
  }finally{topology.close();analytics.close();}
}
async function probe(input) {
  if(input.rpcProbe){
    const outcomes=[];
    for(const [prefix,host,cmd,body] of [['TOPOLOGY','topology-service','cameras.registry',{}],['ANALYTICS','analytics-service','analytics.measurement-capabilities.read',{}],['RECORDINGS','recordings-service','recordings.list',{query:{siteId:TARGET.siteId,cameraId:TARGET.registryId,page:1,limit:100}}]]){
      const row={prefix,command:cmd};let c;
      try{
        c=client(prefix,host);const options=c.options??{},tls=c.tlsOptions??options.tlsOptions;
        row.connection={host:c.host??options.host??null,port:c.port??options.port??null,tlsEnabled:Boolean(tls),servername:tls?.servername??null,rejectUnauthorized:tls?.rejectUnauthorized??null};
        row.configuredInputs=Object.fromEntries(['_SERVICE_HOST','_HOST','_SERVICE_PORT','_PORT','_SERVICE_TLS_ENABLED','_TLS_ENABLED'].map(s=>[prefix+s,process.env[prefix+s]??null]));
        const reply=await rpc(c,cmd,body);row.ok=true;row.count=Array.isArray(reply.data)?reply.data.length:Array.isArray(reply.items)?reply.items.length:null;row.available=reply.data?.available??null;row.total=reply.meta?.total??null;
      }catch(error){row.ok=false;row.error=safeFailure(error);}finally{if(c)c.close();}
      outcomes.push(row);
    }
    console.log(JSON.stringify({kind:'gated-demo-native-owner-readonly',outcomes,writes:0,signedUrlRequests:0}));return;
  }
  if(input.binaryProbe){
    const result={kind:'recording-binary-module-probe',cwd:process.cwd(),writes:0};
    const make=phase=>{try{const c=client('RECORDINGS','recordings-service');c.close();result[phase]={constructed:true};}catch(error){result[phase]={code:error.code,stack:error.stack.split('\n').slice(0,16)};}};
    make('before');const bytes=fs.readFileSync(0);result.bytes=bytes.length;result.sha256=sha(bytes);make('after');console.log(JSON.stringify(result));return;
  }
  const modules=['tslib','@nestjs/microservices','./dist/common/internal-tcp-client'];
  const resolutions=modules.map(name=>{try{return {name,path:require.resolve(name)}}catch(error){return {name,error:error.code}}});
  const outcomes=[];
  for(const [prefix,host] of [['TOPOLOGY','topology-service'],['ANALYTICS','analytics-service'],['RECORDINGS','recordings-service']]){
    try{const value=client(prefix,host);value.close();outcomes.push({prefix,constructed:true});}
    catch(error){outcomes.push({prefix,constructed:false,error:error.code,module:error.message.match(/Cannot find module '([^']+)'/)?.[1],stack:error.stack.split('\n').slice(0,6)});}
  }
  console.log(JSON.stringify({kind:'gated-demo-module-probe',cwd:process.cwd(),resolutions,outcomes,writes:0}));
}
async function feed(input) {
  assert.ok(Number.isInteger(input.durationSeconds)&&input.durationSeconds>=30&&input.durationSeconds<=28800,'duration_out_of_range');
  assert.ok(Number.isInteger(input.intervalSeconds)&&input.intervalSeconds>=10&&input.intervalSeconds<=15,'interval_out_of_range');
  assert.equal(typeof input.includeDashboard,'boolean','dashboard_selection_required');
  const {createConnection}=require('mongoose');
  const {resolveServiceMongoAuthority}=require('@veyviz/shared/dist/config/service-mongo');
  const models=require('./dist/models/measurement-v2.model');
  const {MeasurementV2Service}=require('./dist/services/measurement-v2.service');
  const {TopologyOperatorFactConfigurationOwner}=require('./dist/operator-facts/topology-operator-fact-configuration.owner');
  const {loadExactCrossingAdapterConfig,ExactCrossingBridgeAdapter}=require('./dist/operator-first/exact-crossing-bridge-adapter');
  const {buildSiteEstimateHistoryReader}=require('./dist/operator-facts/topology-operator-fact-runtime');
  const authority=resolveServiceMongoAuthority({serviceName:'analytics',envPrefix:'ANALYTICS',defaultDatabase:'veyviz_prod_analytics',env:process.env,readFile:p=>fs.readFileSync(p,'utf8')});
  const topology=client('TOPOLOGY','topology-service');
  const owner=new TopologyOperatorFactConfigurationOwner();
  const analytics=client('ANALYTICS','analytics-service');
  let connection,watchdog,stopped=false,lastHeartbeat=Date.now();
  const heartbeat=()=>{lastHeartbeat=Date.now();},closed=()=>{stopped=true;};
  process.stdin.on('data',heartbeat);process.stdin.on('end',closed);process.stdin.resume();
  watchdog=setInterval(()=>{if(Date.now()-lastHeartbeat>20000)stopped=true;},1000);
  try {
    stage='feed_preflight';
    const topologySnapshot=(await rpc(topology,'topology.sync.snapshot',{})).data;
    const source=compileSource(topologySnapshot.cameraCalibrations.find(c=>c.registryId===TARGET.registryId));
    const legacyCriteria=topologySnapshot.aiRuleCriteria.find(c=>c.registryId===TARGET.registryId&&c.calibrationVersion===1&&c.geometryId===source.area.id&&c.ruleId===source.area.rule.ruleId&&c.active);
    assert.ok(legacyCriteria?.criteriaHash&&legacyCriteria.criteriaRevisionId,'demo_count_criteria_missing');
    assert.equal(legacyCriteria.enabled,false,'demo_alert_evaluation_enabled');
    connection=await createConnection(authority.uri,{dbName:authority.dbName,autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:10000}).asPromise();
    connection.model(models.MeasurementConfigProjectionEntity.name,models.MeasurementConfigProjectionSchema);
    for(const {name,schema} of models.MEASUREMENT_V2_DURABLE_MODELS)connection.model(name,schema);
    const projected=await connection.model(models.MeasurementConfigProjectionEntity.name).findOne({tenantId:TARGET.tenantId,registryId:TARGET.registryId}).lean();
    assert.ok(projected,'analytics_projection_not_applied');
    const projection=projected.projection;
    measurementFrame(projection,1,10,new Date().toISOString());
    const current=await connection.model('MeasurementCurrentState').findOne({tenantId:TARGET.tenantId,registryId:TARGET.registryId,measurementBindingId:'gated-dashboard-demo-occupancy'}).lean();
    if(current?.publisherId)assert.ok(current.publisherId===PUBLISHER&&current.sourceInstanceId===GENERATION,'another_publisher_owns_demo_binding');
    let sequence=current?.sequence??0,balance=current?.observation?.occupancy??10,crossingSequence=0,through;
    const service=new MeasurementV2Service(connection);
    assert.ok(service.capabilities(TARGET.tenantId).data.available,'analytics_capability_disabled');
    let adapter,assignment,baseline,snapshotHash;
    if(input.includeDashboard){
      const config=loadExactCrossingAdapterConfig(process.env);
      assert.ok(config&&config.contractVersion===2,'dashboard_counting_not_enabled');
      const snapshot=await owner.read({tenantId:TARGET.tenantId,siteId:TARGET.siteId});
      const set=snapshot.authority.boundarySets.find(s=>s.id==='site:'+TARGET.siteId);
      assert.ok(set&&set.assignments.length===1&&set.assignments[0].cameraId===TARGET.registryId&&set.assignments[0].boundaryId===source.line.id,'dashboard_demo_boundary_not_exclusive');
      const approval=snapshot.approvals.find(a=>a.boundarySetId===set.id);
      assert.ok(approval?.completeExteriorCoverage&&approval.nonOverlapping&&approval.openingBaseline,'dashboard_opening_count_not_approved');
      baseline=approval.openingBaseline;
      assert.ok(Date.now()-Date.parse(baseline.asOf)<86400000,'demo_baseline_older_than_24_hours');
      snapshotHash=sha(JSON.stringify(snapshot));
      assignment=config.assignments.find(a=>a.tenantId===TARGET.tenantId&&a.canonicalCameraId===TARGET.registryId&&a.boundaryId===source.line.id);
      assert.ok(assignment&&assignment.publisherId===PUBLISHER&&assignment.publisherGeneration===GENERATION,'dedicated_demo_publisher_not_admitted');
      const scope={tenantId:TARGET.tenantId,cameraId:TARGET.registryId,boundaryId:source.line.id};
      const existing=await connection.db.collection('operator_first_exact_crossings').find(scope,{maxTimeMS:5000}).limit(config.limits.maxAggregateEvents+1).toArray();
      assert.ok(existing.length<config.limits.maxAggregateEvents&&existing.every(e=>e.publisherId===PUBLISHER&&e.producerGeneration===GENERATION&&e.sourceEventId.startsWith(GENERATION+':crossing:')),'other_crossing_history_present');
      assert.equal(await connection.db.collection('occupancy_corrections').countDocuments({tenantId:TARGET.tenantId,siteId:TARGET.siteId},{maxTimeMS:5000}),0,'customer_correction_present');
      const last=await connection.db.collection('operator_first_crossing_progress').find({...scope,publisherId:PUBLISHER,producerGeneration:GENERATION},{maxTimeMS:5000}).sort({observationSequence:-1}).limit(1).toArray();
      crossingSequence=last[0]?.observationSequence??0;through=last[0]?.progress.completeThrough??baseline.asOf;
      adapter=await ExactCrossingBridgeAdapter.initialize(config,connection);
      if(crossingSequence){
        const history=await buildSiteEstimateHistoryReader(owner,connection).read({tenantId:TARGET.tenantId,siteId:TARGET.siteId,from:baseline.asOf,to:new Date().toISOString(),limit:500});
        const latest=history.points.filter(p=>p.value!==null).at(-1);assert.ok(latest,'existing_demo_balance_unavailable');balance=latest.value;
      }else balance=baseline.value;
    }
    const deadline=Date.now()+input.durationSeconds*1000;
    console.log(JSON.stringify({kind:'gated-demo-feed-started',...TARGET,includeDashboard:input.includeDashboard,intervalSeconds:input.intervalSeconds,durationSeconds:input.durationSeconds,sourceGeneration:GENERATION,sequence,physicalCameraMeasurements:false}));
    while(!stopped&&Date.now()<deadline){
      stage='feed_tick';
      if(input.includeDashboard)assert.equal(sha(JSON.stringify(await owner.read({tenantId:TARGET.tenantId,siteId:TARGET.siteId}))),snapshotHash,'site_setup_changed_during_feed');
      const at=new Date(Date.now()-10).toISOString();
      const next=sample(sequence+1,balance);
      if(input.includeDashboard){
        assert.ok(Date.parse(at)>Date.parse(through),'crossing_clock_not_advanced');
        crossingSequence++;
        await adapter.acceptFootfallItems(['publisher_id',PUBLISHER,'publisher_generation',GENERATION,'source_stream',assignment.sourceStream,'source_message_id',Date.parse(at)+'-0'],{tenantId:TARGET.tenantId,canonicalCameraId:TARGET.registryId,siteId:TARGET.siteId},[{line_entrance_id:assignment.itemKey,name:LABEL,in:next.entries,out:next.exits,sourceEventId:GENERATION+':crossing:'+crossingSequence,observationSequence:crossingSequence,progress:{processedFrom:baseline.asOf,completeThrough:at,unknownIntervals:[]}}],Date.parse(through));
        through=at;
      }
      const receipt=await service.submit(TARGET.tenantId,PUBLISHER,measurementFrame(projection,sequence+1,next.balance,at));
      assert.ok(['accepted','duplicate'].includes(receipt.data.result),'analytics_frame_rejected');
      assert.ok(!receipt.data.reason,'analytics_frame_not_current');
      stage='feed_visible_area_card';
      const legacyEvent={...TARGET,kind:'count_data',intent:'count_zone',calibrationVersion:1,geometryId:source.area.id,ruleId:source.area.rule.ruleId,criteriaHash:legacyCriteria.criteriaHash,criteriaRevisionId:legacyCriteria.criteriaRevisionId,topologyCursor:topologySnapshot.nextCursor,eventId:GENERATION+':direct-area:'+String(sequence+1),occurredAt:at,sourceStreamName:'tenant:'+TARGET.tenantId+':publisher:'+PUBLISHER+':analytics:direct-area',sourceMessageId:Date.parse(at)+'-0',objectClass:'person',occupancy:next.balance,subjectCount:next.balance};
      delete legacyEvent.zoneId;
      require('@veyviz/shared/dist/domain/ai-rule-measurements').AiRuleMeasurementEventSchema.parse(legacyEvent);
      const validation=await rpc(topology,'ai-rule-measurements.validate',{body:legacyEvent});
      assert.equal(validation.data.accepted,true,'demo_direct_area_validation_rejected');
      await rpc(analytics,'analytics.ai_rule_measurements.ingest',{body:validation.data.event,criteria:validation.data.criteria});
      sequence++;balance=next.balance;
      console.log(JSON.stringify({kind:'gated-demo-tick',sequence,crossingSequence,value:balance,entries:next.entries,exits:next.exits,at,includeDashboard:input.includeDashboard}));
      const until=Math.min(deadline,Date.now()+input.intervalSeconds*1000);while(!stopped&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,250));
    }
    console.log(JSON.stringify({kind:'gated-demo-feed-stopped',sequence,crossingSequence,reason:stopped?'controller_closed_or_heartbeat_lost':'duration_complete'}));
  }finally{clearInterval(watchdog);process.stdin.pause();process.stdin.removeListener('data',heartbeat);process.stdin.removeListener('end',closed);analytics.close();topology.close();await owner.onModuleDestroy();if(connection)await connection.close();}
}
async function resilientFeed(input) {
  const deadline=Date.now()+input.durationSeconds*1000;
  for(let attempt=0;attempt<=6;attempt++){
    const remaining=Math.floor((deadline-Date.now())/1000);
    if(remaining<30||process.stdin.readableEnded)return;
    try{return await feed({...input,durationSeconds:remaining});}
    catch(error){
      if(attempt===6||!isTransientFailure(error))throw error;
      console.log(JSON.stringify({kind:'gated-demo-transient-reconnect',attempt:attempt+1,error:safeFailure(error),resumeFromDurableSequence:true}));
      await new Promise(resolve=>setTimeout(resolve,10000));
    }
  }
}
async function main() {
  const input=global.demoInput;
  assert.ok(process.env.KUBERNETES_SERVICE_HOST,'cloud_pod_required');
  if(input.mode==='apply')return applySource();
  if(input.mode==='recording')return importRecording(input);
  if(input.mode==='analytics')return seedAnalytics();
  if(input.mode==='feed')return resilientFeed(input);
  if(input.mode==='probe')return probe(input);
  throw new Error('unsupported_demo_mode');
}
if(global.demoInput) main().catch(error=>{console.error(JSON.stringify({kind:'gated-demo-operation-failed',mode:global.demoInput.mode,stage,error:safeFailure(error),module:error.code==='MODULE_NOT_FOUND'?error.message.match(/Cannot find module '([^']+)'/)?.[1]:undefined,reason:error instanceof assert.AssertionError?error.message:undefined,automaticRetry:false}));process.exitCode=1;});
else module.exports={TARGET,GENERATION,PUBLISHER,LABEL,compileSource,sample,measurementFrame,isTransientFailure};
