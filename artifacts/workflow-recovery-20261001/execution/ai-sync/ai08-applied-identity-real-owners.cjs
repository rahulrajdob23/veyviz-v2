'use strict';
require('reflect-metadata');
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createConnection}=require('mongoose');
const {ClientProxyFactory,Transport}=require('@nestjs/microservices');
const {firstValueFrom,timeout}=require('rxjs');
const {fs,path,root,product,hashes,deadline,freePort,tcpOwner,safeError,randomUUID}=require('./runtime.cjs');
const {prepare:preparePublication}=require('./publication.cjs');
const uri='mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const names=['opaque-nonexistent','opaque-older','race-a-first','race-b-first','readiness'];
const selected=process.argv.find(value=>value.startsWith('--case='))?.slice(7)??'all';
assert.ok(selected==='all'||names.includes(selected),'Unknown --case');
const runId=randomUUID(),receipt={runId,capturedAt:new Date().toISOString(),status:'running',cases:[],stages:[],proofLimits:[
  'Actual compiled Topology publication/report/readiness owners, internal-token validation, native TCP transport and independent cold Mongo readback.',
  'Service-client ID, association version and worker application assertions are synthetic; DeviceIdentity/PostgreSQL/current association, Gateway and mTLS admission are NOT exercised.',
  'Aggregate revision is an opaque worker assertion. The helper calibration_N label is synthesized, not an owner-issued aggregate revision or event-to-configuration binding.',
  'Publication fixtures use actual V2 save/publish but controlled initial camera/site Mongo rows and header-only PNG; no human onboarding, media decode, inference or independent worker execution.',
  'Exact criteria readiness variants use supported legacy criteria activation, separately labeled from V2 geometry/rule identity.',
  'Selected Web pure helper is evaluated from its actual TypeScript source; no browser/UI journey or every-surface claim.',
  'No deployment, external notification, broker wake, relay or new database-engine startup.'
]};
const sha=value=>createHash('sha256').update(value).digest('hex');
const serial=value=>JSON.stringify(value);
const output=()=>path.join(__dirname,'ai08-applied-identity-'+runId+'.json');
function save(){fs.writeFileSync(output(),JSON.stringify(receipt,null,2)+'\n');}
function stage(name){receipt.stages.push({name,at:new Date().toISOString()});save();console.log('[AI08] '+name);}
function status(error){return Number(error?.getStatus?.()??error?.status??error?.statusCode);}
function note(entry,name,passed,observed,classification){entry.checks.push({name,passed,observed,classification});}
// Source bytes are pinned during preparation; dist must also be newer than its paired source.
const guardPairs=[
  ['services/topology/src/services/ai-sync-report.service.ts','services/topology/dist/services/ai-sync-report.service.js'],
  ['services/topology/src/services/camera-calibration-readiness.service.ts','services/topology/dist/services/camera-calibration-readiness.service.js'],
  ['services/topology/src/services/camera-calibrations.service.ts','services/topology/dist/services/camera-calibrations.service.js'],
  ['services/topology/src/services/ai-rule-criteria.service.ts','services/topology/dist/services/ai-rule-criteria.service.js'],
  ['services/topology/src/domains/topology/topology.service.ts','services/topology/dist/domains/topology/topology.service.js'],
  ['libs/shared/src/domain/camera-calibration.ts','libs/shared/dist/domain/camera-calibration.js'],
  ['libs/contracts/src/ai-wakeup-v1.ts','libs/contracts/dist/ai-wakeup-v1.js'],
];
const preparedSourceHashes={
  "services/topology/src/services/ai-sync-report.service.ts": "b38054ed0d94b0d84bac5b157caa66ce9c059c6f7ebfad0bd9396735ca8fd781",
  "services/topology/src/services/camera-calibration-readiness.service.ts": "b22a2fd9e80c377cb48dd14cf9c9422997798d0bb18e97eb66c1ffe7473991ba",
  "services/topology/src/services/camera-calibrations.service.ts": "669cdd2519fd4982cd80de65a48a79f429fa7cf964ecb9e040c9b26100620a22",
  "services/topology/src/services/ai-rule-criteria.service.ts": "17a2594cfc3dfd35f93d02d0d4586ebafd5471f6a698ffea5f313b56f8065ca2",
  "services/topology/src/domains/topology/topology.service.ts": "2c705890d99abbb17a0e6921334c4da8979efe633e2331878858d811258ccbda",
  "libs/shared/src/domain/camera-calibration.ts": "c32c316486bfb1c608d318e0195c3729771694d7022045dc908610572dd9c7ba",
  "libs/contracts/src/ai-wakeup-v1.ts": "22e05cd5c04059ba888f987e577ea571233c52f7fd437339da973eba711e3a86"
};
function guard(){
  const actual={};
  for(const [source,dist]of guardPairs){
    for(const file of [source,dist])actual[file]=sha(fs.readFileSync(path.join(root,file)));
    assert.equal(actual[source],preparedSourceHashes[source],'Owner source changed since preparation: '+source);
    assert.ok(fs.statSync(path.join(root,dist)).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,
      'Compiled owner is older than source; root must rebuild before execution: '+source);
  }
  if(receipt.sourceDistGuard)assert.deepEqual(actual,receipt.sourceDistGuard,'Owner source/dist changed during execution');
  else receipt.sourceDistGuard=actual;
}
async function connect(database,cleanup){
  assert.ok(Buffer.byteLength(database)<=63,'Mongo namespace must be <=63 bytes');
  const connection=await deadline(createConnection(uri,{dbName:database,serverSelectionTimeoutMS:3000,socketTimeoutMS:10000}).asPromise(),'mongo_connect',10000);
  cleanup.push(()=>connection.close());return connection;
}
function registered(connection,key){
  const {AiSyncReportEntity,AiSyncReportSchema}=product('topology','models/ai-sync-report.model.js');
  const {TopologySyncEventEntity,TopologySyncEventSchema}=product('topology','models/topology-sync-event.model.js');
  return{reports:connection.model(AiSyncReportEntity.name,AiSyncReportSchema),events:connection.model(TopologySyncEventEntity.name,TopologySyncEventSchema),key};
}
async function cold(entry){
  const connection=await deadline(createConnection(uri,{dbName:entry.database,serverSelectionTimeoutMS:3000,socketTimeoutMS:10000}).asPromise(),'cold_read',10000);
  try{return await registered(connection).reports.find({tenantId:entry.tenantId,serviceClientId:entry.clientId}).sort({_id:1}).lean().exec();}
  finally{await connection.close();}
}
async function setup(entry,cleanup){
  const token='owned-ai08-'+randomUUID();
  for(const key of Object.keys(process.env))if(/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE)/.test(key)&&/TOKEN|TLS|CERT|KEY/.test(key))delete process.env[key];
  Object.assign(process.env,{INTERNAL_SERVICE_TOKEN:token,INTERNAL_SERVICE_TLS_ENABLED:'false',TOPOLOGY_SERVICE_TLS_ENABLED:'false',
    ANALYTICS_SERVICE_TLS_ENABLED:'false',MEASUREMENT_V2_INGEST_ENABLED:'true',MEASUREMENT_V2_RULE_ENGINE_MODE:'active',
    MEASUREMENT_V2_TENANT_ALLOWLIST:entry.tenantId,TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK:'false',TOPOLOGY_SYNC_MQTT_ENABLED:'false'});
  const connection=await connect(entry.database,cleanup);
  const publication=await deadline(preparePublication(connection,entry.tenantId,cleanup),'supported_publication_setup',45000),m=publication.models;
  const {TopologySyncService}=product('topology','services/topology-sync.service.js');
  const {AiSyncReportService}=product('topology','services/ai-sync-report.service.js');
  const {CameraCalibrationReadinessService}=product('topology','services/camera-calibration-readiness.service.js');
  const {CameraCalibrationReadinessEntity,CameraCalibrationReadinessSchema}=product('topology','models/camera-calibration-readiness.model.js');
  const {TopologyDomainService}=product('topology','domains/topology/topology.service.js');
  const {TopologyDomainController}=product('topology','domains/topology/topology.controller.js');
  const {AiSyncReportController}=product('topology','domains/topology/ai-sync-report.controller.js');
  const {HttpRpcExceptionFilter}=product('topology','http-rpc-exception.filter.js');
  const readiness=connection.model(CameraCalibrationReadinessEntity.name,CameraCalibrationReadinessSchema);await readiness.init();
  const readinessOwner=new CameraCalibrationReadinessService(readiness,m.cameras,m.calibrations,m.events,m.criteria);
  const sync=new TopologySyncService(m.sites,m.zones,m.cameras,m.calibrations,m.agents,m.events,m.criteria);
  const endpoints=[];
  for(let index=0;index<2;index++){
    const store=registered(await connect(entry.database,cleanup));await store.reports.init();
    const owner=new AiSyncReportService(store.reports,store.events);
    const dependencies=Array(18).fill(undefined);dependencies[9]=sync;dependencies[11]=readinessOwner;
    const domain=new TopologyDomainService(...dependencies),port=await freePort();
    const app=await tcpOwner([TopologyDomainController,AiSyncReportController],
      [{provide:TopologyDomainService,useValue:domain},{provide:AiSyncReportService,useValue:owner}],port,new HttpRpcExceptionFilter());cleanup.push(()=>app.close());
    const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port}});cleanup.push(()=>client.close());
    const call=(command,payload)=>firstValueFrom(client.send({cmd:command},{tenantId:entry.tenantId,internalToken:token,...payload}).pipe(timeout(8000)));
    endpoints.push({store,call,send:report=>call('topology.ai-sync.report',{serviceClientId:entry.clientId,reportType:'applied',report})});
  }
  return{publication,m,readiness,endpoints};
}
function claim(entry,published){return{tenantId:entry.tenantId,serviceClientId:entry.clientId,connectorAgentId:'synthetic-connector',associationVersion:1,
  family:'topology',revision:published.revision,cursor:published.cursor,status:'applied'};}
async function outcome(action){try{return{accepted:true,body:await action()};}catch(error){return{accepted:false,status:status(error),error:safeError(error)};}}
async function publicationFacts(context,published,entry){
  const saved=await context.m.calibrations.findOne({tenantId:entry.tenantId,id:published.result.data.id}).lean().exec();
  const batch=await context.m.events.find({tenantId:entry.tenantId,correlationId:published.batch[0].correlationId}).sort({seq:1}).lean().exec();
  assert.equal(saved.drawingRuleSet.rules.length,2);assert.deepEqual(batch,published.batch);
  return{cursor:published.cursor,calibrationId:saved.id,calibrationVersion:saved.calibrationVersion,
    ownerPublishedRules:saved.drawingRuleSet.rules,events:batch,
    fixtureWorkerRevision:published.revision,revisionAuthority:'opaque synthesized helper label, not owner aggregate identity'};
}
async function opaque(entry,context,older){
  const a=await context.publication.publish(1),ackA=claim(entry,a);
  assert.deepEqual(await context.endpoints[0].send(ackA),{accepted:true,idempotent:false});
  const before=await cold(entry);assert.equal(before.length,1);assert.equal(before[0].appliedRevision,ackA.revision);
  const b=await context.publication.publish(2);assert.ok(Number(b.cursor)>Number(a.cursor));
  const unknown='never-published-'+randomUUID(),revision=older?a.revision:unknown;
  const assertion={...claim(entry,b),revision},result=await outcome(()=>context.endpoints[1].send(assertion));
  const after=await cold(entry),unchanged=serial(before)===serial(after);
  entry.actual={publicationA:await publicationFacts(context,a,entry),publicationB:await publicationFacts(context,b,entry),ackA,before,assertion,result,after};
  // There is no authoritative aggregate revision contract: acceptance is a gap observation, not a fabricated rejection oracle.
  const refused=result.accepted===false&&[400,403,409,410,422].includes(result.status)&&unchanged;
  const accepted=result.accepted===true&&after.length===1&&after[0].report.cursor===b.cursor&&after[0].appliedRevision===revision;
  assert.ok(refused||accepted,'Unexpected transport/owner outcome must not masquerade as identity refusal');
  note(entry,'new-cursor '+(older?'older':'nonexistent')+' opaque applied revision remains unverified',refused,
    {accepted,result,unchanged,appliedRevision:after[0]?.appliedRevision},'observed_opaque_contract_gap_if_accepted');
  if(accepted)entry.finding='Authenticated internal owner accepts an unverified opaque worker revision at a newer retained cursor; no aggregate identity authority contract has been established.';
}
function writeBarrier(model,label,orderingValue,entry){
  const native=model.findOneAndUpdate;let armed=true,enter,release;
  const entered=new Promise(resolve=>{enter=resolve;}),released=new Promise(resolve=>{release=resolve;});
  model.findOneAndUpdate=function(...args){
    const query=native.apply(this,args),exec=query.exec;
    if(armed){armed=false;query.exec=async function(...parameters){
      assert.equal(args[1].$set.orderingValue,orderingValue);
      entry.barriers.push({owner:label,at:'native_update_pre_exec',orderingValue});enter();
      await deadline(released,'release_'+label,20000);
      const value=await exec.apply(this,parameters);entry.barriers.push({owner:label,at:'native_update_completed',orderingValue});return value;
    };}return query;
  };
  return{entered,release,restore:()=>{model.findOneAndUpdate=native;}};
}
async function race(entry,context,bFirst){
  const a=await context.publication.publish(1),b=await context.publication.publish(2),ackA=claim(entry,a),ackB=claim(entry,b);
  entry.barriers=[];
  const left=writeBarrier(context.endpoints[0].store.reports,'A',Number(a.cursor),entry),right=writeBarrier(context.endpoints[1].store.reports,'B',Number(b.cursor),entry);
  const aResult=outcome(()=>context.endpoints[0].send(ackA)),bResult=outcome(()=>context.endpoints[1].send(ackB));
  let first,second,intermediate;
  try{
    await deadline(Promise.all([left.entered,right.entered]),'both_actual_owners_read_and_update',15000);
    (bFirst?right:left).release();first=await deadline(bFirst?bResult:aResult,'first_actual_write',12000);
    assert.equal(first.accepted,true);assert.deepEqual(first.body,{accepted:true,idempotent:false});
    intermediate=await cold(entry);assert.equal(intermediate.length,1);assert.equal(intermediate[0].report.cursor,bFirst?b.cursor:a.cursor);
    (bFirst?left:right).release();second=await deadline(bFirst?aResult:bResult,'second_actual_write',12000);
  }finally{left.release();right.release();left.restore();right.restore();}
  if(bFirst){assert.equal(second.accepted,false);assert.equal(second.status,409);}else{assert.equal(second.accepted,true);assert.equal(second.body.idempotent,false);}
  const final=await cold(entry);assert.equal(final.length,1);assert.deepEqual(final[0].report,ackB);assert.equal(final[0].orderingValue,Number(b.cursor));assert.equal(final[0].appliedRevision,ackB.revision);
  const stale=await outcome(()=>context.endpoints[0].send(ackA));assert.equal(stale.accepted,false);assert.equal(stale.status,409);assert.equal(serial(await cold(entry)),serial(final));
  const replay=await context.endpoints[1].send(ackB);assert.deepEqual(replay,{accepted:true,idempotent:true});assert.equal(serial(await cold(entry)),serial(final));
  entry.actual={publicationA:await publicationFacts(context,a,entry),publicationB:await publicationFacts(context,b,entry),ackA,ackB,first,second,intermediate,final,stale,replay};
  note(entry,'forced '+(bFirst?'B-before-A':'A-before-B')+' native owner CAS retains newest B; stale refusal/exact replay has one row',true,
    {finalCursor:b.cursor,finalStatus:final[0].report.status,rowCount:final.length},'actual_ordering_proof_only');
}
function webHelper(){
  const ts=require('typescript'),file=path.join(root,'apps/web/lib/calibration/camera-calibration-readiness.ts');
  const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const module={exports:{}};new Function('exports','module',compiled)(module.exports,module);return module.exports;
}
async function readinessCase(entry,context){
  const {TopologySyncOutboxService}=product('topology','services/topology-sync-outbox.service.js');
  const {CameraCalibrationFramesService}=product('topology','services/camera-calibration-frames.service.js');
  const {AiRuleCriteriaService}=product('topology','services/ai-rule-criteria.service.js');
  const {CameraCalibrationsService}=product('topology','services/camera-calibrations.service.js'),m=context.m,registryId='camera-sibling';
  const outbox=new TopologySyncOutboxService(m.events,m.counters,m.agents),frames=new CameraCalibrationFramesService(m.frames,m.cameras);
  const criteria=new AiRuleCriteriaService(m.criteria,m.cameras,m.calibrations,outbox,context.publication.taxonomy);
  const owner=new CameraCalibrationsService(m.calibrations,m.cameras,frames,outbox,criteria,m.agents,m.zones);
  const capture=await frames.create(entry.tenantId,registryId,{streamVariant:'hd_ai',width:640,height:360,rotationDegrees:0,mirrored:false,capturedAt:new Date().toISOString(),mimeType:'image/png',imageBase64:Buffer.from([137,80,78,71,13,10,26,10,0]).toString('base64')});
  const draft={frame:{sourceFrameId:capture.data.frameId,frameHash:capture.data.frameHash,streamVariant:'hd_ai',width:640,height:360,rotationDegrees:0,mirrored:false},entranceLines:[],ignoreRegions:[],expectedDraftUpdatedAt:null,
    perimeterPolygons:[0,1].map(index=>({id:'legacy-geometry-'+index,name:'Legacy queue '+index,areaType:'queue',enabled:true,points:[{x:0.1+index*0.4,y:0.1},{x:0.4+index*0.4,y:0.1},{x:0.4+index*0.4,y:0.4}],rule:{ruleId:'legacy-rule-'+index,intent:'queue_zone',objectClass:'person',countBehavior:'count_latest'}}))};
  const actor={actorId:'owned-ai08-fixture-operator'},saved=await owner.saveDraft(entry.tenantId,registryId,draft,actor);
  const published=await owner.publishDraft(entry.tenantId,registryId,actor,{}, {expectedDraftUpdatedAt:saved.data.audit.updatedAt,publishRequestId:'ai08-legacy-'+randomUUID()});
  for(let index=0;index<2;index++)await criteria.activateRevision(entry.tenantId,registryId,{calibrationVersion:published.data.calibrationVersion,geometryId:'legacy-geometry-'+index,ruleId:'legacy-rule-'+index,
    criteriaRevisionId:'criteria-ai08-'+randomUUID(),criteriaHash:'sha256:'+'0'.repeat(64),intent:'queue_zone',objectClass:'person',active:true,enabled:true,severity:'medium',queueDepthThreshold:10+index,countBehavior:'count_latest',schedule:{mode:'always_active',timezone:'Asia/Kolkata'}},actor);
  const active=await m.criteria.find({tenantId:entry.tenantId,registryId,active:true,calibrationVersion:published.data.calibrationVersion}).sort({ruleId:1}).lean().exec();
  assert.equal(active.length,2);active.forEach(row=>{assert.match(row.criteriaHash,/^sha256:[a-f0-9]{64}$/);assert.notEqual(row.criteriaHash,'sha256:'+'0'.repeat(64));});
  const latest=await m.events.findOne({tenantId:entry.tenantId}).sort({seq:-1}).lean().exec(),camera=await m.cameras.findOne({tenantId:entry.tenantId,id:registryId}).lean().exec();
  const time=Date.now()-10000,ruleReadiness=active.map(row=>({ruleId:row.criteria.ruleId,geometryId:row.criteria.geometryId,intent:row.criteria.intent,criteriaRevisionId:row.criteria.criteriaRevisionId,criteriaHash:row.criteria.criteriaHash,status:'ready',supportedMetricKinds:['queue_depth']}));
  const valid={tenantId:entry.tenantId,siteId:camera.siteId,agentId:camera.agentId,cameraId:camera.cameraId,registryId,status:'ready',calibrationVersion:published.data.calibrationVersion,topologyCursor:String(latest.seq),streamVariant:'hd_ai',checkedAt:new Date(time).toISOString(),appliedAt:new Date(time-1).toISOString(),processorGeneration:'synthetic-worker-generation',ruleReadiness};
  const call=body=>context.endpoints[0].call('camera-calibration-readiness.ingest',{body});
  const read=async()=>{const connection=await deadline(createConnection(uri,{dbName:entry.database,serverSelectionTimeoutMS:3000}).asPromise(),'cold_readiness');try{return await connection.model(context.readiness.modelName,context.readiness.schema).find({tenantId:entry.tenantId,registryId}).lean().exec();}finally{await connection.close();}};
  const accepted=await call(valid),baseline=await read();assert.equal(baseline.length,1);assert.equal(baseline[0].status,'ready');assert.ok(baseline[0].appliedAt);assert.deepEqual(baseline[0].ruleReadiness,accepted.data.ruleReadiness);
  entry.actual={provenance:'supported legacy publication/criteria activation; not V2 criteria materialization',activeCriteria:active,publishedCalibration:published.data,valid,baseline,variants:[]};
  const ui=webHelper();
  const variants=[['wrong-criteria-hash',body=>{body.ruleReadiness[0].criteriaHash='sha256:'+'f'.repeat(64);}],
    ['wrong-criteria-revision',body=>{body.ruleReadiness[0].criteriaRevisionId='never-activated-'+randomUUID();}],
    ['one-blocked-rule-overall-ready',body=>{body.ruleReadiness[0].status='blocked';body.ruleReadiness[0].errors=[{code:'fixture_rejected',message:'Synthetic worker rejected this rule'}];}]];
  for(let index=0;index<variants.length;index++){
    const [name,modify]=variants[index],before=await read(),body=JSON.parse(serial(valid));body.checkedAt=new Date(time+index+1).toISOString();modify(body);
    const result=await outcome(()=>call(body)),after=await read(),unchanged=serial(before)===serial(after);
    const selectedRule=ui.pickCameraCalibrationRuleReadiness(result.body?.data??null,ruleReadiness[0]);
    if(name==='one-blocked-rule-overall-ready'){
      assert.equal(result.accepted,true,'Partial rejection is valid diagnostic intake, not an aggregate refusal oracle');
      assert.equal(after.length,1);assert.equal(after[0].ruleReadiness[0].status,'blocked');
      assert.equal(selectedRule?.status,'blocked');
      entry.actual.variants.push({name,body,result,before,after,unchanged,selectedWebHelper:{target:ruleReadiness[0],selectedRule,
        scope:'actual selected-rule pure helper preserves blocked status; no every-surface or browser claim'}});
      note(entry,'partial rule rejection remains readable and selected rule is not promoted to ready',true,
        {overallStatus:after[0].status,calibrationAppliedAt:after[0].appliedAt,selectedRuleStatus:selectedRule.status},'per_rule_diagnostic_only');
      continue;
    }
    const refused=!result.accepted&&[400,403,409,422].includes(result.status)&&unchanged;
    const falseReady=result.accepted&&after.length===1&&after[0].status==='ready'&&Boolean(after[0].appliedAt);
    assert.ok(refused||falseReady,'A setup/transport error is not evidence of per-rule identity refusal');
    entry.actual.variants.push({name,body,result,before,after,unchanged,selectedWebHelper:{target:ruleReadiness[0],selectedRule,scope:'actual pure helper only; no UI/browser or every-surface assertion'}});
    note(entry,name+' does not persist false ready/applied receipt',refused,{accepted:result.accepted,unchanged,selectedRuleStatus:selectedRule?.status??null},'actual_legacy_per_rule_identity_or_partial_application');
  }
}
const watchdog=setTimeout(()=>{receipt.status='runtime_budget_exceeded';receipt.finishedAt=new Date().toISOString();save();process.exit(1);},360000);watchdog.unref();
(async()=>{
  try{
    guard();stage('source_dist_guard_passed');
    for(const name of names.filter(name=>selected==='all'||selected===name)){
      const suffix=randomUUID().replaceAll('-',''),entry={name,database:'workflow_ai08_'+suffix,tenantId:'ai08-'+suffix.slice(0,16),clientId:'synthetic-worker-'+suffix.slice(0,12),checks:[],status:'running'},cleanup=[];receipt.cases.push(entry);
      try{stage(name+'_setup');const context=await deadline(setup(entry,cleanup),name+'_setup',60000);stage(name+'_actual_path');
        await deadline(name==='readiness'?readinessCase(entry,context):name.startsWith('race')?race(entry,context,name==='race-b-first'):opaque(entry,context,name==='opaque-older'),name+'_body',60000);
        entry.status=entry.checks.every(check=>check.passed)?'passed_with_declared_boundaries':name.startsWith('opaque')?'observed_contract_gap':'reproduced_gap';
      }catch(error){entry.status='failed';entry.error=safeError(error);try{entry.coldFailure=await cold(entry);}catch(readError){entry.coldFailureError=safeError(readError);}}
      finally{for(const close of cleanup.reverse())try{await deadline(Promise.resolve().then(close),'owned_cleanup',10000);}catch(error){(entry.cleanupErrors??=[]).push(safeError(error));}save();}
    }
    receipt.status=receipt.cases.every(entry=>entry.status==='passed_with_declared_boundaries')?'passed_with_declared_boundaries':'observed_gaps_or_failures';
  }catch(error){receipt.status='failed_setup';receipt.error=safeError(error);}
  finally{clearTimeout(watchdog);receipt.finishedAt=new Date().toISOString();try{guard();receipt.sourceHashes=hashes();}catch(error){receipt.hashError=safeError(error);receipt.status='failed_source_guard';}
    save();console.log(JSON.stringify({status:receipt.status,receipt:path.basename(output()),cases:receipt.cases.map(({name,status})=>({name,status}))}));
    if(receipt.status!=='passed_with_declared_boundaries'||receipt.cases.some(entry=>entry.cleanupErrors?.length))process.exitCode=1;}
})();
