'use strict';
const admission = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
const assert = require('node:assert/strict');
assert.equal(admission.admitted, true, 'actual resource admission required');
assert.ok(Date.now()-Date.parse(admission.capturedAt)<120000, 'fresh single resource admission');
const parentProbe = JSON.parse(require('node:fs').readFileSync(admission.parentProbe, 'utf8'));
const workerProbe = JSON.parse(require('node:fs').readFileSync(admission.workerProbe, 'utf8'));
assert.ok(admission.hostAvailableMiB >= Math.ceil((parentProbe.memory.rss+workerProbe.memory.rss)/1048576)+64, 'measured aggregate load plus 64MiB margin');
const c = require('./LP06-common.cjs'), { r } = c;
const { fork, execFileSync } = require('node:child_process');
require('./LP06-resume-load-probe.cjs');
const { owners } = require('./LP06-owners-resume.cjs');
const { Controller } = require('@nestjs/common'), { MessagePattern } = require('@nestjs/microservices');
const failedReceipt='LP06-main-2026-10-04T07-13-23.955Z-406d6062-a238-4053-9985-ffd09e3067e8.json';
const previous=JSON.parse(c.fs.readFileSync(c.path.join(__dirname,failedReceipt),'utf8'));
const run = r.randomUUID(), fixture = {...previous.fixture};
const result = { capturedAt: new Date().toISOString(), completed: false, stage: 'admission', fixture, admission, checks: [], evidence: {}, limitations: [
  'Local native Mongo/TCP owners and physical termination of one test-owned child; controlled external notifier, no provider send or recognition accuracy.',
  'Retained concurrency/duplicate and supported tenant-purge 404 race are separate graphs; no replay or invented visit-close lifecycle.',
  'Child fault barrier wraps only actual native claim completion; restarted child uses unmodified native pollers and real 30-second claim expiry.'
] };
let conn, nativeOwners, initial, analyticsApp, child, childLog;
const check = (name, condition) => { assert.ok(condition, name); result.checks.push({ name, pass: true }); };
const waitFor = async (label, predicate, ms=75000) => r.deadline((async()=>{ for (;;) { const value=await predicate(); if(value) return value; await new Promise(resolve=>setTimeout(resolve,250)); } })(),label,ms);
function start(mode, manifestPath) {
  assert.ok(!child, 'only one owned child at a time');
  childLog = c.fs.openSync(c.path.join(__dirname, `LP06-${run}-${mode}.log`), 'wx');
  const messages = [], target = fork(c.path.join(__dirname,'LP06-worker-resume.cjs'),[manifestPath,mode],{ execArgv:['--max-old-space-size=128'], env:process.env, stdio:['ignore',childLog,childLog,'ipc'] });
  target.on('message', message=>messages.push(message));
  const exited = new Promise(resolve=>target.once('exit',(code,signal)=>resolve({code,signal,exitedAt:Date.now()})));
  child = { target, messages, exited, mode }; return child;
}
async function stopOwned(force=false) {
  if(!child) return;
  const running=child; if(force) running.target.kill('SIGKILL'); else running.target.send({stage:'shutdown'});
  const exit = await r.deadline(running.exited,'owned_child_exit',12000);
  c.fs.closeSync(childLog); childLog=undefined; child=undefined; return exit;
}
async function main() {
  try {
    result.pins = {...parentProbe.pins,...workerProbe.pins}; c.verifyPins(result.pins);
    for(const [file,digest] of Object.entries(c.pins())) assert.equal(result.pins[file],digest,'frozen parent dependency:'+file);
    result.stage='original_graph_guards'; c.verifyPins(previous.pins); result.failedReceipt=failedReceipt; result.originalBefore=await c.originals(); assert.deepEqual(result.originalBefore,previous.originalBefore);
    conn=await r.connection(fixture.dbName); result.sameOwnedBefore=await c.whole(conn); nativeOwners=await owners(conn,fixture.tenantId); result.nativeRecognitionIndexes=nativeOwners.models.nativeRecognitionIndexes; assert.deepEqual(await c.whole(conn),result.sameOwnedBefore);
    const { LprAnalyticsSummaryFactSchema }=r.product('analytics','models/lpr-analytics-summary-fact.model');
    const facts=conn.model('LP06Facts',LprAnalyticsSummaryFactSchema,'lpr_analytics_summary_facts'); await facts.init();
    const { LprSummaryFactService }=r.product('analytics','domains/lpr/lpr-summary-fact.service');
    const { LprController }=r.product('analytics','domains/lpr/lpr.controller');
    const analyticsController=new LprController(undefined,new LprSummaryFactService(facts));
    class AnalyticsReceiver { ingest(payload) { return analyticsController.ingestSummaryFact(payload); } }
    Controller()(AnalyticsReceiver); MessagePattern({cmd:'analytics.lpr_summary_facts.ingest'})(AnalyticsReceiver.prototype,'ingest',Object.getOwnPropertyDescriptor(AnalyticsReceiver.prototype,'ingest'));
    analyticsApp=await r.serve(AnalyticsReceiver,LprSummaryFactService,new LprSummaryFactService(facts));
    process.env.ANALYTICS_SERVICE_HOST='127.0.0.1'; process.env.ANALYTICS_SERVICE_PORT=String(analyticsApp.port);
    result.stage='native_owned_decision'; initial=r.lprOwner(nativeOwners.models);
    const retainedRecognition=await conn.collection('lpr_outbox_events').find({tenantId:fixture.tenantId,eventType:'lpr.recognition.ingest.requested'}).toArray();
    assert.equal(retainedRecognition.length,1,'reuse exact queued recognition from failed setup');
    const command=retainedRecognition[0]; fixture.visitId=command.payload.sourceEventId;
    assert.ok(fixture.visitId); result.retainedRecognitionIdentity={eventId:command.eventId,idempotencyKey:command.idempotencyKey,sourceEventId:fixture.visitId,payloadHash:c.hash(c.canonical(command.payload))};
    const materialized=await initial.controller.ingestRecognition({...command.payload,idempotencyKey:command.idempotencyKey,internalToken:process.env.INTERNAL_SERVICE_TOKEN});
    assert.equal(materialized.eventId,command.eventId); assert.equal(materialized.materialized.materialized,true);
    const receipt=await initial.controller.recordVisitDecision(r.decision(fixture.tenantId,fixture.visitId,'escalated','LP06-owned-click','LP06-owned-human'));
    fixture.actionId=receipt.actionId; result.evidence.nativeReceipt=receipt;
    result.evidence.initial=await c.state(conn,fixture);
    check('Native decision, command and summary precede crash',result.evidence.initial.action.notificationIntent.status==='pending' && result.evidence.initial.commands.length===1 && result.evidence.initial.summaries.length===1 && result.evidence.initial.alerts.length===0);
    await initial.authority.alertsClient.close(); initial.materializer.onModuleDestroy(); initial=undefined; nativeOwners.setMode('none');
    c.verifyPins(result.pins);
    const manifestPath=c.path.join(__dirname,`LP06-${run}-manifest.json`);
    c.fs.writeFileSync(manifestPath,JSON.stringify({fixture,pins:result.pins},null,2),{flag:'wx'}); result.manifest=manifestPath;
    result.stage='physical_claim_barrier'; const crashed=start('crash',manifestPath);
    const claimMessage=await waitFor('native_claim_after_real_pending_due',()=>{
      const failure=crashed.messages.find(m=>m.stage==='worker_error'); if(failure) throw Error('child:'+failure.error.message);
      assert.equal(crashed.target.exitCode,null,'claim child remains alive');
      return crashed.messages.find(m=>m.stage==='native_claim_committed');
    });
    result.evidence.beforeKill=await c.state(conn,fixture); const intent=result.evidence.beforeKill.action.notificationIntent;
    check('External Mongo verifies actual durable CAS before physical kill',intent.status==='processing' && intent.claimId===claimMessage.claimId && Number.isFinite(intent.claimedAt) && result.evidence.beforeKill.alerts.length===0);
    const processInfo=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Get-CimInstance Win32_Process -Filter 'ProcessId = ${crashed.target.pid}' | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress`],{encoding:'utf8',windowsHide:true}));
    check('Physical termination is restricted to owned worker',processInfo.ProcessId===crashed.target.pid && processInfo.ParentProcessId===process.pid && processInfo.CommandLine.includes('LP06-worker-resume.cjs') && processInfo.CommandLine.includes(manifestPath));
    result.evidence.physicalTermination={pid:processInfo.ProcessId,parentPid:processInfo.ParentProcessId,claimId:intent.claimId,claimedAt:intent.claimedAt,killRequestedAt:Date.now(),mechanism:'Node SIGKILL/Windows TerminateProcess',exit:await stopOwned(true)};
    result.stage='normal_native_restart'; const restarted=start('restart',manifestPath);
    const recovered=await waitFor('native_lease_expiry_recovery_and_fact',async()=>{
      const failure=restarted.messages.find(m=>m.stage==='worker_error'); if(failure) throw Error('child:'+failure.error.message);
      assert.equal(restarted.target.exitCode,null,'restart child remains alive');
      const value=await c.state(conn,fixture);
      return value.action.notificationIntent.status==='emitted' && value.facts.length===1 && value.summaries[0]?.status==='published' ? value : false;
    });
    c.assertRecovered(recovered,result.evidence.initial,intent);
    result.evidence.recovered=recovered; result.evidence.workerMessages=[...crashed.messages,...restarted.messages];
    result.evidence.restartExit=await stopOwned();
    check('Physical crash recovers one escalation, native Analytics fact and authenticated history',true);
    result.evidence.ownerCalls=nativeOwners.ownerCalls; result.evidence.notifierCalls=nativeOwners.notifierCalls;
    check('One durable Alerts owner result after recovery',nativeOwners.ownerCalls.filter(call=>call.phase==='durable_owner_result').length===1);
    result.stage='post_runtime_custody'; result.originalAfter=await c.originals(); assert.deepEqual(result.originalAfter,result.originalBefore);
    check('Both retained graphs remain wholly unchanged',true);
    c.verifyPins(result.pins); result.ownedAfter=await c.whole(conn); result.stage='main_complete'; result.completed=true;
  } catch(error) { result.error=r.safeError(error); process.exitCode=1; }
  finally {
    if(child) { try { result.cleanupExit=await stopOwned(true); } catch(error) { result.cleanupError=r.safeError(error); } }
    await initial?.authority.alertsClient.close(); initial?.materializer.onModuleDestroy(); await nativeOwners?.close(); await analyticsApp?.app.close(); await conn?.close();
    c.write('LP06-resume-main',result);
  }
}
main().catch(error=>{console.error(r.safeError(error));process.exitCode=1;});
