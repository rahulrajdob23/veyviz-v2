'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const sha=x=>createHash('sha256').update(x).digest('hex'),dir=__dirname;
const old=path.join(dir,'R04-policy-actor-gap-native.cjs');assert.equal(sha(fs.readFileSync(old)),'39066e212eb5bf47b94242293a226c01dc284f1d5d4add9025806c3e43a57917');
let s=fs.readFileSync(old,'utf8');
s=s.replace('`R04-policy-actor-gap-${startedAt','`R04-actor-count-policy-unavailable-after-${startedAt');
s=s.replace("  ['reports', 'models/report-settings.model'],","  ['reports', 'models/report-settings.model'], ['reports', 'services/report-enterprise-html.renderer'],");
s=s.replace('function preflight() {',`function preflight() {
  // The only after guard advances permitted are this reviewed bounded product lease.
  const reviewed=JSON.parse(fs.readFileSync(path.join(__dirname,'R04-after-reviewed-native-pins.json'),'utf8'));
  const allowed=['services/lpr/src/domains/lpr-read.service.ts','libs/contracts/src/report-owner-summary.ts','services/reports/src/services/report-site-facts.ts','services/reports/src/services/report-summary-facts.ts','services/reports/src/services/report-enterprise-html.renderer.ts'];
  assert.deepEqual(Object.keys(reviewed).sort(),allowed.sort());for(const [p,h]of Object.entries(reviewed)){assert.match(h,/^[a-f0-9]{64}$/);sourcePins[p]=h;}
  proof.reviewedAfterSourceAdvances=reviewed;`);
const marker="    assert.ok(gap.siteFacts.sources.lprPolicyHits?.reason&&gap.siteFacts.sources.lprActors?.reason,'R04 report omits policy-hit and actor availability/evidence despite actual retained owner inputs; inventory and decision totals cannot substitute');";
assert.equal(s.split(marker).length,2);
s=s.replace(marker,`    const actorFacts=gap.siteFacts.sources.lprActors,policyFacts=gap.siteFacts.sources.lprPolicyHits;
    assert.equal(gapSummary.actors.events,9);assert.equal(gapSummary.actors.distinctActors,3);assert.equal(gapSummary.actors.unknownActorEvents,0);
    assert.equal(gapSummary.actors.basis,'decision_time_retained_principals');assert.equal(gapSummary.actors.completeness,'partial');assert.equal(gapSummary.actors.dataThrough,null);
    assert.equal(actorFacts.status,'partial');assert.deepEqual(actorFacts.metrics,{decisionEvents:9,distinctActors:3,unknownActorEvents:0});assert.equal(actorFacts.basis,'decision_time_retained_principals');assert.match(actorFacts.timeBasis,/\\[from,to\\)/);
    assert.equal(gapSummary.policyHits.completeness,'unavailable');assert.equal(gapSummary.policyHits.basis,'historical_policy_evaluations_not_retained');assert.match(gapSummary.policyHits.reason,/immutable/i);
    assert.equal(policyFacts.status,'unavailable');assert.equal(policyFacts.metrics,undefined);assert.match(policyFacts.reason,/immutable/i);assert.equal(policyFacts.basis,'historical_policy_evaluations_not_retained');
    const {renderEnterpriseReportHtml}=product('reports','services/report-enterprise-html.renderer'),{buildSummaryCatalogue}=product('reports','services/report-summary-facts');
    proof.actorLocaleOutput=[];
    for(const locale of ['en','ar']){
      const data={...gap,meta:{...gap.meta,locale}},catalogue=buildSummaryCatalogue(data),html=renderEnterpriseReportHtml({data,localeInput:{locale,timezone:'UTC'}});
      assert.ok(catalogue['S-lprActors']);assert.equal(catalogue['S-lprPolicyHits'],undefined);assert.ok(html.includes(policyFacts.reason));assert.ok(!html.includes('undefined'));
      for(const value of [...actors,...policies.map(p=>p.plateText),'private-actor-0@example.invalid'])assert.ok(!html.includes(value)&&!JSON.stringify(catalogue).includes(value));
      proof.actorLocaleOutput.push({locale,sentence:catalogue['S-lprActors'],htmlSha256:sha(html)});
    }
    check('Actual owner and frozen Reports expose only partial decision-time actor counts9events/3actors/unknown0; historical policy hits explicitly unavailable with immutable-history reason and no invented count', {actors:actorFacts,policyHits:policyFacts});
    const beforeMissingPrincipal=await ownerDigest(),missingPrincipal=r.decision(tenantId,hitVisits[0],'resolved','R04-missing-principal-'+runId);delete missingPrincipal.principalId;missingPrincipal.body.actorId=actors[0];
    await assert.rejects(lpr.controller.recordVisitDecision(missingPrincipal),/principalId is required/);assert.equal(await ownerDigest(),beforeMissingPrincipal);
    check('Supported decision write refuses missing trusted principal despite body actor spoof and leaves all durable rows unchanged', {refused:true});
    const legacyDb=dbName+'_legacy',legacy=await bounded('R04_legacy_initial_database',()=>r.connection(legacyDb)),legacyCold=await r.connection(legacyDb);
    let legacyRead,legacyColdRead;
    try{
      const lm=r.lprModels(legacy),cm=r.lprModels(legacyCold);
      const initial={tenantId,id:'R04-declared-legacy-initial-'+runId,siteId,cameraId:registryId,entryAt:from-1,operatorActions:[{id:'R04-declared-legacy-action-'+runId,action:'visit_decision',decision:'resolved',createdAt:from+50000,createdBySubject:'R04-spoofed-legacy-subject',createdBy:'private-legacy-display@example.invalid',actorId:actors[0]}]};
      // This is declared INITIAL legacy input, separate from every supported baseline write.
      await lm.visits.create(initial);
      const makeRead=(connection,models)=>new LprReadService(models.recognitions,models.visits,models.policies,models.purposes,new LprWorkflowStore(connection.model('R04LegacyWorkflowOutbox',LprWorkflowOutboxSchema),connection.model('R04LegacyProjection',LprReadModelProjectionSchema)));
      legacyRead=makeRead(legacy,lm);legacyColdRead=makeRead(legacyCold,cm);
      const legacyTcp=await bounded('R04_legacy_native_read_tcp',()=>r.serve(LprReadController,LprReadService,legacyRead));apps.push(legacyTcp.app);process.env.LPR_SERVICE_PORT=String(legacyTcp.port);
      const lc=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port:legacyTcp.port}});clients.push(lc);
      const ls=await r.withClock(capturedAt,()=>firstValueFrom(lc.send({cmd:'lpr.report_summary'},{...request,internalToken:process.env.INTERNAL_SERVICE_TOKEN}).pipe(timeout(5000))));
      assert.equal(ls.decisions.events,1);assert.equal(ls.actors.events,1);assert.equal(ls.actors.distinctActors,0);assert.equal(ls.actors.unknownActorEvents,1);assert.equal(ls.policyHits.completeness,'unavailable');
      const coldLs=await r.withClock(capturedAt,()=>legacyColdRead.getReportSummary({...request,internalToken:process.env.INTERNAL_SERVICE_TOKEN}));assert.deepEqual(coldLs,ls);
      const lr=legacy.model('ReportRun',ReportRunSchema),lcr=legacyCold.model('ReportRun',ReportRunSchema),store=new ReportSnapshotsService(lr),cs=new ReportSnapshotsService(lcr);await lr.createIndexes();
      const lo=makeReports(legacy,store),co=makeReports(legacyCold,cs),ctx={...context,reportRunId:context.reportRunId+'-declared-legacy-unknown'};
      const data=await bounded('R04_legacy_native_report',()=>build(lo,ctx),35000),row=await cs.readRun(tenantId,ctx.reportRunId);assert.deepEqual(data.siteFacts.sources.lprActors.metrics,{decisionEvents:1,distinctActors:0,unknownActorEvents:1});assert.equal(data.siteFacts.sources.lprActors.status,'partial');assert.equal(data.siteFacts.sources.lprPolicyHits.status,'unavailable');
      const frozenBefore=JSON.stringify(row);assert.deepEqual(await build(co,ctx),data);assert.equal(JSON.stringify(await cs.readRun(tenantId,ctx.reportRunId)),frozenBefore);
      assert.ok(!frozenBefore.includes('R04-spoofed-legacy-subject')&&!frozenBefore.includes('private-legacy-display@example.invalid')&&!frozenBefore.includes(actors[0]));
      proof.declaredLegacyUnknown={dbName:legacyDb,inputBasis:'isolated synthetic INITIAL legacy action, not a successful supported write',actors:ls.actors,reportActors:data.siteFacts.sources.lprActors,snapshotSha256:sha(frozenBefore),rawRowsUnchanged:sha(JSON.stringify(await lm.visits.find({}).lean()))===sha(JSON.stringify(await cm.visits.find({}).lean()))};assert.equal(proof.declaredLegacyUnknown.rawRowsUnchanged,true);
      check('Separate declared legacy initial input yields actual native owner/report/cold unknown1 and distinctActors0; spoofed subject/display/body identities cannot create a verified actor',proof.declaredLegacyUnknown);
    }finally{
      for(const reader of [legacyRead,legacyColdRead]){reader?.topologyClient?.close();reader?.alertsClient?.close();reader?.recordingsClient?.close();}
      await legacyCold.close();await legacy.close();
    }
    unchanged();proof.acceptance='R04 partial only: actor aggregation proven, historical policy-hit authority remains unavailable; original full oracle is not waived';`);
fs.writeFileSync(path.join(dir,'R04-actor-count-policy-unavailable-after-native.cjs'),s,{flag:'wx'});
console.log(sha(s));
