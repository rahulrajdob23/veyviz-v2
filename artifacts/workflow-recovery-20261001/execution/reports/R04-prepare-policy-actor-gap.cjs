'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const dir=__dirname,old=path.join(dir,'lpr-facts-admission-real-owner.cjs'),sha=x=>createHash('sha256').update(x).digest('hex');
assert.equal(sha(fs.readFileSync(old)),'394839e4d08a3c8eb3b44b648e322e8cae8f3e6576de13fac6aa96b71f4ac102');
let source=fs.readFileSync(old,'utf8');
const reviewed={
 'services/topology/src/domains/topology/topology.service.ts':'b6a770e9e5cf4ddeb87edf4446c74234baa6d182044a6b8e42ba26b5c4b4ce58',
 'services/alerts/src/app.service.ts':'e525da84bef8f9e73c4d122cd2ef8d26aab89aedeb32cfb0b9c8991c561d2cd3',
 'services/reports/src/services/reports.service.ts':'86ada49fe9c7912e7ba30e5506128d0b55b28786832bd3d8643c4027567a5788',
 'services/reports/src/services/report-site-facts.ts':'97352dbac40997eea76fe6a4d1a9ec258b724c735aee2aa50b8d2782c185dd6f',
 'services/reports/src/services/report-summary-facts.ts':'a0db5e83685acb995536d470f2e123f194d2a202d7e57c6b7fbdc61b52e8d5cc',
 'services/reports/src/services/report-settings.service.ts':'ababe11b044cd4d2530eeebca3eb129fdaa3bacc9c9b2b09b285b4110006d437',
 'services/reports/src/models/report-settings.model.ts':'2745c265cc65e9d5f53e0a012a6572a76aa14191c7813ff41c18d1f12695eaa1',
};
for(const [file,hash] of Object.entries(reviewed)){
 assert.equal(sha(fs.readFileSync(file)),hash,file);
 const re=new RegExp('("'+file.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'": ")[a-f0-9]{64}("[,\\n])');
 assert.ok(re.test(source),file);source=source.replace(re,'$1'+hash+'$2');
}
source=source.replace('`lpr-facts-admission-${startedAt','`R04-policy-actor-gap-${startedAt');
source=source.replace('policy-hit effects, schedule or full R04 acceptance','physical policy effects, schedule or full R04 acceptance');
const marker='    unchanged(); proof.status = \'passed\';';assert.equal(source.split(marker).length,2);
source=source.replace(marker,`    // Preserve all six original oracles first; supported new writes exercise the missing dimensions.
    await lpr.controller.upsertVehiclePolicy({tenantId,policyId:monitor.id,internalToken:process.env.INTERNAL_SERVICE_TOKEN,idempotencyKey:'R04-restore-monitor-'+runId,body:{id:monitor.id,mode:'monitor'}});
    const hitInputs=[];
    async function recognize(policy,ts,label,inputTenant=tenantId,camera=registryId,inputSite=siteId){
      const id='R04-'+label+'-'+runId;
      const reply=await r.withClock(ts,()=>lpr.controller.ingestRecognition({tenantId:inputTenant,internalToken:process.env.INTERNAL_SERVICE_TOKEN,sourceEventId:id,idempotencyKey:'R04-recognition:'+id,registryId:camera,cameraId:camera,siteId:inputSite,plateText:policy.plateText,ts}));
      assert.equal(reply.materialized.materialized,true);
      const row=await coldLpr.visits.findOne({tenantId:inputTenant,id}).lean();assert.ok(row.policyId);assert.equal(row.policyStatus,policy.mode);assert.equal(row.entryAt,ts);
      hitInputs.push({id,tenantId:inputTenant,cameraId:camera,siteId:inputSite,ts,mode:row.policyStatus,policyId:row.policyId});return id;
    }
    const hitVisits=[];for(const [index,policy] of policies.entries())hitVisits.push(await recognize(policy,from+30000+index*1000,policy.mode));
    await recognize(policies[0],from-1,'before');await recognize(policies[1],to,'exact-to');
    await recognize(policies[2],from+35000,'wrong-site',tenantId,'other-camera','site-other');
    await recognize({plateText:'FOREIGN99',mode:'monitor'},from+36000,'foreign',foreignTenant);
    const actors=['R04-owned-actor-a-'+runId,'R04-owned-actor-b-'+runId];
    const actorActions=[];for(const [index,actor] of actors.entries()){
      const input=r.decision(tenantId,hitVisits[0],'authorized_by_manager','R04-actor-'+index+'-'+runId,actor);
      input.body.actorDisplayName='private-actor-'+index+'@example.invalid';
      const action=await r.withClock(from+40000+index*1000,()=>lpr.controller.recordVisitDecision(input));assert.equal(action.status,'recorded');actorActions.push(action.actionId);
      const replay=await r.withClock(from+40000+index*1000,()=>lpr.controller.recordVisitDecision(input));assert.equal(replay.replayed,true);assert.equal(replay.actionId,action.actionId);
    }
    const hitRows=await coldLpr.visits.find({tenantId,siteId,cameraId:registryId,policyId:{$exists:true},entryAt:{$gte:from,$lt:to}}).lean();assert.equal(hitRows.length,4);
    const byMode={log_only:0,monitor:0,restrict:0,auto_allow:0};for(const row of hitRows)byMode[row.policyStatus]++;assert.deepEqual(byMode,{log_only:1,monitor:1,restrict:1,auto_allow:1});
    const selectedActions=(await coldLpr.visits.find({tenantId,siteId,cameraId:registryId}).lean()).flatMap(v=>(v.operatorActions??[]).filter(a=>a.action==='visit_decision'&&a.createdAt>=from&&a.createdAt<to));
    assert.equal(selectedActions.length,9);assert.equal(new Set(selectedActions.map(a=>a.createdBySubject)).size,3);assert.equal(selectedActions.filter(a=>actors.includes(a.createdBySubject)).length,2);
    const gapSummary=await rpc(request);assert.equal(gapSummary.visits.total,5);assert.equal(gapSummary.decisions.events,9);assert.equal(gapSummary.decisions.distinctVisits,3);assert.equal(gapSummary.decisions.byDecision.authorized_by_manager,3);assert.deepEqual(gapSummary.policies.byMode,expected.policies.byMode);
    proof.gapInputs={hitInputs,actorActionIds:actorActions,expectedPolicyHits:{total:4,byMode},expectedActorAggregate:{decisionEvents:9,distinctActors:3,unknownActorEvents:0}};
    proof.gapNativeSummary=gapSummary;
    check('Actual supported recognition writes retain four scoped period policy evaluations; before/exact-to/wrong-site/foreign evaluations excluded independently of inventory or decisions',{policyHits:4,byMode,decisions:9,actors:3});
    const gapContext={...context,reportRunId:context.reportRunId+'-R04-policy-actors'},gap=await bounded('R04_native_policy_actor_admission',()=>build(coldOwner,gapContext),35000);
    const gapRow=await coldSnapshots.readRun(tenantId,gapContext.reportRunId);assert.ok(gapRow);assert.equal(gap.siteFacts.sources.lpr.metrics.totalVisits,5);assert.equal(gap.siteFacts.sources.lprDecisions.metrics.decisionEvents,9);
    for(const value of [...actors,...policies.map(p=>p.plateText),...hitInputs.map(p=>p.id),'private-actor-0@example.invalid','private-actor-1@example.invalid'])assert.ok(!JSON.stringify(gapRow.snapshot).includes(value),'No plate/actor/visit PII may enter frozen aggregate facts');
    const independent=await bounded('R04_independent_cold',()=>r.connection(dbName));
    try{
      const independentRun=independent.model('ReportRun',ReportRunSchema),store=new ReportSnapshotsService(independentRun),owner=makeReports(independent,store);
      const saved=await store.readRun(tenantId,gapContext.reportRunId);assert.deepEqual(saved,gapRow);const reopen=await build(owner,gapContext);assert.deepEqual(reopen,gap);
      assert.equal(sha(JSON.stringify((await store.readRun(tenantId,context.reportRunId)).snapshot)),frozenHash);
    }finally{await independent.close();}
    proof.gapFreeze={reportRunId:gapContext.reportRunId,siteFacts:gap.siteFacts,snapshotSha256:sha(JSON.stringify(gapRow.snapshot))};
    proof.missingDimensions={ownerPolicyHits:gapSummary.policyHits??null,ownerActors:gapSummary.actors??null,reportPolicyHits:gap.siteFacts.sources.lprPolicyHits??null,reportActors:gap.siteFacts.sources.lprActors??null};
    check('Native fresh Reports freezes aggregate facts without PII; independent cold owner retains new and original report facts exactly',{runs:await coldRunModel.countDocuments({tenantId}),gapSnapshotSha256:proof.gapFreeze.snapshotSha256});
    unchanged();
    assert.ok(gap.siteFacts.sources.lprPolicyHits?.reason&&gap.siteFacts.sources.lprActors?.reason,'R04 report omits policy-hit and actor availability/evidence despite actual retained owner inputs; inventory and decision totals cannot substitute');
    proof.status = 'passed';`);
fs.writeFileSync(path.join(dir,'R04-policy-actor-gap-native.cjs'),source,{flag:'wx'});
fs.writeFileSync(path.join(dir,'R04-policy-actor-gap-prepared.json'),JSON.stringify({originalSha256:sha(fs.readFileSync(old)),reviewedAdvances:reviewed,driverSha256:sha(source)},null,2)+'\n',{flag:'wx'});
console.log(sha(source));
