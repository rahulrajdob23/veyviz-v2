'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'../../../..'),KINDS=['sync','outbox','playback','schedule'],sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
function admit(d,scope){
 assert.equal(d.kind,'C08-attached-workflow-SLO');assert.equal(d.rootReviewed,true,'root reviewed workflow limits required');assert.equal(d.readOnlyBaselineReused,false);
 assert.deepEqual(d.scope,scope,'exact existing parent scope required');assert.match(scope.database,/^workflow_[a-z0-9_]+$/);assert(scope.tenantId&&scope.cameraId&&scope.actorId);
 const l=d.limits;assert.equal(l.concurrency,1,'existing snapshot worker is stateful; parallel fetch/apply is not admitted');
 for(const k of ['repeats','minDurationMs','maxDurationMs','maxOperations','maxOperationsPerSecond','coldDeadlineMs'])assert(Number.isFinite(l[k])&&l[k]>0,k);
 assert(Number.isInteger(l.repeats)&&l.repeats>=2&&l.repeats<=10);assert.equal(l.maxOperations,l.repeats*4);
 assert(l.minDurationMs>=60000&&l.maxDurationMs>l.minDurationMs&&l.maxDurationMs<=540000);assert(l.maxOperationsPerSecond<=1);assert(l.coldDeadlineMs<=75000);
 for(const k of KINDS){assert(l.deadlinesMs[k]>0&&l.deadlinesMs[k]<=l.maxDurationMs);assert(l.maxFailureRate[k]>=0&&l.maxFailureRate[k]<=.01);}
 assert(l.deadlinesMs.outbox>=30000,'stale notification claim is naturally eligible after30s');assert(l.deadlinesMs.schedule>=60000,'natural scheduler period is one minute');
 assert.equal(l.maxLostEffects,0);assert.equal(l.maxDuplicateEffects,0);assert.equal(l.maxBacklogAtCold,0);assert.equal(d.externalSendsAllowed,0);
 assert(Array.isArray(d.sourcePins)&&d.sourcePins.length>=4);
 for(const pin of d.sourcePins){assert.equal(sha(fs.readFileSync(path.join(ROOT,pin.path))),pin.sha256,'actual source/config pin:'+pin.path);}
 for(const kind of KINDS){const p=d.producerBindings[kind];assert(p&&p.path&&p.sha256&&p.export,'exact existing producer handoff:'+kind);assert.equal(sha(fs.readFileSync(path.join(ROOT,p.path))),p.sha256);}
 return d;
}
function verifyRows(rows){
 assert(rows.length>0,'native committed artifact rows required');const keys=new Set();
 for(const row of rows){assert(row.collection&&row.query&&/^sha256:[a-f0-9]{64}$/.test(row.sha256));const k=row.collection+stable(row.query);assert(!keys.has(k),'duplicate committed row identity');keys.add(k);}
}
async function nativeRows(graph,scope,declared){
 const EJSON=require(path.join(ROOT,'node_modules/mongodb')).BSON.EJSON,refs=[];
 for(const ref of declared){assert(ref.collection&&ref.query);assert.equal(ref.query.tenantId,scope.tenantId,'native scope must be in full query');
  const rows=await graph.connection.db.collection(ref.collection).find(ref.query).limit(2).toArray();assert.equal(rows.length,1,'exact one native committed artifact');
  const row=rows[0];assert(ref.idField&&String(row[ref.idField])===String(ref.id));
  refs.push({collection:ref.collection,query:ref.query,idField:ref.idField,id:ref.id,sha256:'sha256:'+sha(EJSON.stringify(row,{relaxed:false}))});
 }verifyRows(refs);return refs;
}
function summarize(operations,limits){
 const result={};for(const kind of KINDS){const rows=operations.filter(x=>x.kind===kind),times=rows.map(x=>x.latencyMs).sort((a,b)=>a-b),failures=rows.filter(x=>!x.pass).length;
  result[kind]={operations:rows.length,failures,failureRate:rows.length?failures/rows.length:1,p95Ms:times.length?times[Math.max(0,Math.ceil(times.length*.95)-1)]:null,maxMs:times.at(-1)??null};
  assert.equal(rows.length,limits.repeats,'each workflow must actually repeat');assert.equal(failures,0,'failed or uncertain effects cannot disappear from the proof');assert(result[kind].maxMs<=limits.deadlinesMs[kind]);assert(result[kind].failureRate<=limits.maxFailureRate[kind]);
 }return result;
}
// Deadline failure stops native owners and joins the losing producer before cleanup can qualify an inverse.
async function settledDeadline(produce,input,deadlineMs,stopOwnedProducers){
 const controller=new AbortController();let timer;const work=Promise.resolve().then(()=>produce({...input,signal:controller.signal}));
 try{return await Promise.race([work,new Promise((_,no)=>{timer=setTimeout(()=>no(Error('C08_native_workflow_deadline:'+input.kind)),deadlineMs);})]);}
 catch(error){controller.abort(error);const results=await Promise.allSettled([work,Promise.resolve().then(stopOwnedProducers)]);if(results[1].status==='rejected')throw new AggregateError([error,results[1].reason],'C08_native_stop_failed_inverse_refused');throw error;}
 finally{clearTimeout(timer);}
}
async function start({graph,session,receipt,guard,cleanup,save,descriptorPath,descriptorSha256,persistInverse,stopOwnedProducers,prefix}){
 assert.equal(sha(fs.readFileSync(descriptorPath)),descriptorSha256);const scope={database:graph.fixture.database,tenantId:graph.fixture.scope.tenantId,cameraId:graph.fixture.camera.id,actorId:graph.human.sub};
 const descriptor=admit(JSON.parse(fs.readFileSync(descriptorPath)),scope);
 assert(session.context&&typeof session.context.storageState==='function');assert(receipt.auth.some(x=>x.sub===scope.actorId&&x.sessionFromNativeCallback===true),'same genuine parent actor required');
 assert.equal(typeof persistInverse,'function','existing parent typed inverse registration required');assert(path.isAbsolute(prefix));
 assert.equal(typeof stopOwnedProducers,'function','root native stop-and-join handoff before inverse required');
 const custody=await persistInverse({scope,phases:KINDS,descriptorSha256,registerBeforeEffects:true,requireProducerSettlement:true,assertBeforeEachRestoreWrite:()=>assert.equal(receipt.c08?.producersSettled,true,'C08 inverse write requires confirmed producer closure and settlement')});
 assert(custody.path&&custody.sha256&&custody.registeredBeforeEffects===true&&custody.currentUserDPAPI===true);assert(path.resolve(custody.path).toLowerCase().startsWith(path.resolve('C:/secure').toLowerCase()+path.sep));assert.equal(sha(fs.readFileSync(custody.path)),custody.sha256);
 const out=receipt.c08={kind:'C08-attached-owner-workflow',scope,descriptor:{path:descriptorPath,sha256:descriptorSha256},privateEffectsCustody:custody,operations:[],startedAt:new Date().toISOString(),workflowComplete:false,independentColdComplete:false,producersSettled:true,cleanupQualified:false,familyAccepted:false};save();
 const started=Date.now(),ids=new Set(),refs=[],artifacts=[];let lastLaunch=0,closed=false,active=false,child,pending,quiescence;
 let nativeStop;const stopNative=()=>nativeStop??=Promise.resolve().then(stopOwnedProducers).then(native=>{assert.equal(native?.settled,true,'native producers must be stopped and joined');return native;});
 const quiesce=()=>quiescence??=(async()=>{out.producersSettled=false;save();await stopNative();if(pending)await Promise.allSettled([pending]);out.producersSettled=true;save();})();
 cleanup.push(async()=>{closed=true;await quiesce();if(child&&child.exitCode===null&&child.signalCode===null){await new Promise((yes,no)=>{child.once('close',yes);child.once('error',no);child.kill();});}});
 async function collect(kind,{operationId,produce}){
  assert(KINDS.includes(kind));assert.equal(closed,false);assert.equal(active,false,'same native worker cannot have concurrent fetch/apply');guard.assert();assert(Date.now()-started<descriptor.limits.maxDurationMs);
  assert(typeof produce==='function');assert(operationId&&operationId.length<=160&&!ids.has(operationId));assert(out.operations.length<descriptor.limits.maxOperations);assert(out.operations.filter(x=>x.kind===kind).length<descriptor.limits.repeats);
  const pause=Math.max(0,1000/descriptor.limits.maxOperationsPerSecond-(Date.now()-lastLaunch));if(pause)await new Promise(r=>setTimeout(r,pause));guard.assert();
  active=true;out.producersSettled=false;ids.add(operationId);lastLaunch=Date.now();const op={kind,operationId,startedAt:new Date(lastLaunch).toISOString(),pass:false,latencyMs:0,scope,producerSource:descriptor.producerBindings[kind]};out.operations.push(op);save();
  let timer;try{
   pending=settledDeadline(produce,{operationId,scope,kind,deadlineMs:descriptor.limits.deadlinesMs[kind]},descriptor.limits.deadlinesMs[kind],stopNative);const result=await pending;
   assert.equal(result.tenantId,scope.tenantId);assert.equal(result.cameraId,scope.cameraId);assert.equal(result.actorId,scope.actorId);assert.equal(result.operationId,operationId);assert.equal(result.externalSends,0);
   op.status=result.status;op.backlogBefore=result.backlogBefore;op.backlogAfter=result.backlogAfter;assert(Number.isInteger(op.backlogBefore)&&op.backlogBefore>=0);assert.equal(op.backlogAfter,0,'no unfinished backlog can enter cold');
   op.nativeRows=await nativeRows(graph,scope,result.committedRows);refs.push(...op.nativeRows);
   if(kind==='sync'){assert(result.nativeAppliedCursor&&result.activeConfigSHA256);assert.equal(result.receivedCursor,result.nativeAppliedCursor);op.sync={cursor:result.nativeAppliedCursor,activeConfigSHA256:result.activeConfigSHA256,syntheticProcessor:result.syntheticProcessor,inferenceClaimed:false};}
   if(kind==='outbox'){
    assert(result.visitId&&result.actionId&&result.alertId&&result.commandOutboxId&&result.alertOutboxId);assert.equal(result.notificationStatus,'emitted');assert.equal(result.commandOutboxStatus,'pending');assert(result.analyticsOutboxId&&result.receiverFactId);assert.equal(result.analyticsOutboxStatus,'published');assert.equal(result.commandPublishedClaimed,false);
    const visits=await graph.connection.db.collection('lpr_visit_sessions').find({tenantId:scope.tenantId,id:result.visitId}).limit(2).toArray();assert.equal(visits.length,1);assert.equal(visits[0].cameraId,scope.cameraId);
    const actions=visits[0].operatorActions.filter(x=>x.id===result.actionId&&x.principalId===scope.actorId&&x.idempotencyKey===operationId);assert.equal(actions.length,1);assert.equal(actions[0].notificationIntent.status,'emitted');
    const alerts=await graph.connection.db.collection('alerts').find({tenantId:scope.tenantId,'payload.lpr.actionId':result.actionId}).limit(2).toArray();assert.equal(alerts.length,1);assert.equal(alerts[0].id,result.alertId);
    const events=await graph.connection.db.collection('lpr_outbox_events').find({tenantId:scope.tenantId,aggregateId:result.visitId,idempotencyKey:'lpr.visit_sessions.decision:action:'+result.actionId}).limit(2).toArray();assert.equal(events.length,1);assert.equal(events[0].status,'pending');const facts=await graph.connection.db.collection('lpr_outbox_events').find({tenantId:scope.tenantId,eventId:result.analyticsOutboxId,eventType:'lpr.analytics-summary-fact.v1','payload.causationEventId':events[0].eventId}).limit(2).toArray();assert.equal(facts.length,1);assert.equal(facts[0].status,'published');const receivers=await graph.connection.db.collection('lpr_analytics_summary_facts').find({tenantId:scope.tenantId,factId:result.receiverFactId,causationEventId:events[0].eventId}).limit(2).toArray();assert.equal(receivers.length,1);assert.equal(receivers[0].factId,facts[0].payload.factId);assert.equal(receivers[0].idempotencyKey,facts[0].payload.idempotencyKey);assert.equal(receivers[0].aggregate.id,events[0].aggregateId);assert.equal(receivers[0].summary.command,'lpr.visit_sessions.decision');assert.equal(receivers[0].summary.decision,'escalated');
    op.outbox={actionId:result.actionId,alertId:result.alertId,commandOutboxId:result.commandOutboxId,alertOutboxId:result.alertOutboxId,commandOutboxStatus:result.commandOutboxStatus,analyticsOutboxId:result.analyticsOutboxId,receiverFactId:result.receiverFactId,analyticsOutboxStatus:result.analyticsOutboxStatus};
   }
   if(kind==='playback'){assert.equal(result.status,200);assert.equal(result.sha256,result.expectedSHA256);assert(result.durationSeconds>0&&result.readyState>=2);assert(Math.abs(result.currentTime-result.expectedOffsetSeconds)<.2);assert(result.route&&result.sha256);artifacts.push({route:result.route,sha256:result.sha256});op.playback={sha256:result.sha256,bytes:result.bytes,currentTime:result.currentTime,durationSeconds:result.durationSeconds};}
   if(kind==='schedule'){
    assert(result.tickKey&&result.reportRunId&&result.pdfRoute&&result.pdfSHA256);assert.equal(result.completedTick,true);assert.equal(result.nativeClockMutation,false);assert.equal(result.nativeCronObserved,true);
    const ticks=await graph.connection.db.collection('report_scheduled_ticks').find({tenantId:scope.tenantId,tickKey:result.tickKey}).limit(2).toArray();assert.equal(ticks.length,1);assert(ticks[0].completedAt);assert.equal(ticks[0].executionContext.reportRunId,result.reportRunId);
    const runs=await graph.connection.db.collection('reportRuns').find({tenantId:scope.tenantId,reportRunId:result.reportRunId}).limit(2).toArray();assert.equal(runs.length,1);assert.equal(runs[0].artifact.sha256,result.pdfSHA256);
    artifacts.push({route:result.pdfRoute,sha256:result.pdfSHA256});op.schedule={tickKey:result.tickKey,reportRunId:result.reportRunId,pdfSHA256:result.pdfSHA256};
   }
   op.pass=true;
  }catch(error){closed=true;op.error={name:error.name,code:'native_workflow_or_accounting_failed'};await quiesce();throw error;}finally{clearTimeout(timer);active=false;op.latencyMs=Date.now()-lastLaunch;op.endedAt=new Date().toISOString();save();}
  return op;
 }
 async function finish({stopOwnedSchedule,backlogReadback}){
  assert.equal(active,false);assert.equal(closed,false,'failed workflow requires owner closure, never replay');guard.assert();assert.equal(typeof stopOwnedSchedule,'function');await stopOwnedSchedule();await quiesce();
  const remaining=descriptor.limits.minDurationMs-(Date.now()-started);if(remaining>0)await new Promise(r=>setTimeout(r,remaining));guard.assert();assert(Date.now()-started<=descriptor.limits.maxDurationMs);
  out.metrics=summarize(out.operations,descriptor.limits);assert.equal(typeof backlogReadback,'function');out.finalBacklog=await backlogReadback(scope);for(const value of Object.values(out.finalBacklog))assert.equal(value,0);assert(Object.keys(out.finalBacklog).length>=2);
  for(const kind of ['outbox','schedule']){const values=out.operations.filter(x=>x.kind===kind).map(x=>kind==='outbox'?x.outbox.actionId:x.schedule.tickKey);assert.equal(new Set(values).size,values.length,'duplicate committed workflow effect');}
  // Re-read settled rows after all producers/schedulers are stopped; never relabel an earlier hash.
  const unique=[...new Map(refs.map(x=>[x.collection+stable(x.query),x])).values()];out.settledRows=await nativeRows(graph,scope,unique);out.workflowComplete=true;save();
  child=require('node:child_process').fork(__filename,['--cold-read'],{windowsHide:true,execArgv:['--max-old-space-size=128'],stdio:['ignore','pipe','pipe','ipc']});guard.addPid(child.pid);
  let stdout='',stderr='';child.stdout.on('data',b=>{stdout+=b;assert(stdout.length<65536);});child.stderr.on('data',b=>{stderr+=b;assert(stderr.length<65536);});
  child.send({scope,rows:out.settledRows,artifacts:[...new Map(artifacts.map(x=>[x.route,x])).values()],webUrl:graph.http.webUrl,storageState:await session.context.storageState()});
  let timer;const code=await Promise.race([new Promise((yes,no)=>{child.once('error',no);child.once('close',yes);}),new Promise((_,no)=>{timer=setTimeout(()=>{child.kill();no(Error('C08_independent_cold_deadline'));},descriptor.limits.coldDeadlineMs);})]).finally(()=>clearTimeout(timer));
  const result=stdout.split('\n').flatMap(line=>{try{return[JSON.parse(line)];}catch{return[];}}).find(x=>x.kind==='C08-independent-cold');out.independentCold={code,pid:child.pid,stdoutSHA256:sha(stdout),stderrSHA256:sha(stderr),result};save();assert.equal(code,0);assert(result?.completed);assert.deepEqual(result.scope,scope);assert.equal(result.rows,out.settledRows.length);assert.equal(result.artifacts,new Set(artifacts.map(x=>x.route)).size);out.independentColdComplete=true;closed=true;save();return out;
 }
 function qualifyCleanup({rootCustodyPath,rootCustodySha256}){assert(out.workflowComplete&&out.independentColdComplete&&out.producersSettled);assert.equal(sha(fs.readFileSync(rootCustodyPath)),rootCustodySha256);const c=JSON.parse(fs.readFileSync(rootCustodyPath));assert.equal(c.authorizedBy,'root');assert.equal(c.resourcesClosed,true);assert.equal(c.ownerDataQualified,true);assert.equal(c.database,scope.database);out.cleanupQualified=true;out.cleanupCustody={path:rootCustodyPath,sha256:rootCustodySha256};save();return out;}
 return{sync:x=>collect('sync',x),outbox:x=>collect('outbox',x),playback:x=>collect('playback',x),schedule:x=>collect('schedule',x),finish,qualifyCleanup,receipt:out};
}
if(process.argv.includes('--cold-read'))process.once('message',async input=>{let connection,browser,context;const result={kind:'C08-independent-cold',scope:input.scope,completed:false,authFlows:0,ownerWrites:0};try{
 assert.match(input.scope.database,/^workflow_[a-z0-9_]+$/);const web=new URL(input.webUrl);assert(['127.0.0.1','localhost'].includes(web.hostname));
 const mongoose=require(path.join(ROOT,'node_modules/mongoose')),EJSON=require(path.join(ROOT,'node_modules/mongodb')).BSON.EJSON;
 connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:input.scope.database,autoCreate:false,autoIndex:false,maxPoolSize:1,serverSelectionTimeoutMS:5000}).asPromise();
 for(const ref of input.rows){assert.equal(ref.query.tenantId,input.scope.tenantId);const rows=await connection.db.collection(ref.collection).find(ref.query).limit(2).toArray();assert.equal(rows.length,1);assert.equal('sha256:'+sha(EJSON.stringify(rows[0],{relaxed:false})),ref.sha256);}
 const{chromium}=require(path.join(ROOT,'apps/web/node_modules/@playwright/test'));browser=await chromium.launch({headless:true});context=await browser.newContext({storageState:input.storageState});
 for(const artifact of input.artifacts){const target=new URL(artifact.route,input.webUrl);assert.equal(target.origin,web.origin);const response=await context.request.get(target.href,{timeout:15000,maxRedirects:0});assert.equal(response.status(),200);assert.equal(sha(await response.body()),artifact.sha256);}
 result.rows=input.rows.length;result.artifacts=input.artifacts.length;result.completed=true;
 }catch(error){result.error={name:error.name,code:'cold_scope_row_or_authenticated_artifact_failed'};process.exitCode=1;}finally{for(const close of [()=>context?.close(),()=>browser?.close(),()=>connection?.close()])try{await close();}catch{result.completed=false;process.exitCode=1;}console.log(JSON.stringify(result));}});
module.exports={start,admit,verifyRows,summarize,KINDS,settledDeadline};
