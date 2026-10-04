const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=__dirname;
let code=fs.readFileSync(path.join(dir,'R04-actor-count-after-profile-native.cjs'),'utf8');
function replace(from,to){assert.ok(code.includes(from),'missing clone anchor '+from.slice(0,70));code=code.replace(from,to);}
replace('R04-actor-count-after-profile-${startedAt','R04-retained-hit-after-${startedAt');
replace('R04-after-profile-reviewed-native-pins.json','R04-retained-hit-after-reviewed-native-pins.json');
replace("const allowed=['services/lpr/src/domains/lpr-read.service.ts','libs/contracts/src/report-owner-summary.ts','services/reports/src/services/report-site-facts.ts','services/reports/src/services/report-summary-facts.ts','services/reports/src/services/report-enterprise-html.renderer.ts'];",
  "const allowed=['services/lpr/src/domains/lpr-read.service.ts','services/lpr/src/domains/lpr-read.schemas.ts','services/lpr/src/domains/lpr-recognition-materializer.service.ts','services/topology/src/services/cameras.service.ts','libs/contracts/src/report-owner-summary.ts','services/reports/src/services/report-site-facts.ts','services/reports/src/services/report-summary-facts.ts','services/reports/src/services/report-enterprise-html.renderer.ts'];");
replace('const m = r.lprModels(conn), coldLpr = r.lprModels(cold);',`const nativeModels = connection => {
      const models=r.lprModels(connection),{createLprLnprEventSchema}=product('lpr','domains/lpr-read.schemas');
      models.recognitions=connection.model('R04NativeLnprV1',createLprLnprEventSchema(),'lnpr_events');return models;
    };
    const m = nativeModels(conn), coldLpr = nativeModels(cold);`);
replace('[m.outbox, sites, cameras].map(model => model.createIndexes())','[m.outbox, m.recognitions, sites, cameras].map(model => model.createIndexes())');
replace("const reply=await r.withClock(ts,()=>lpr.controller.ingestRecognition", "const reply=await r.withClock(capturedAt-500,()=>lpr.controller.ingestRecognition");
replace('plateText:policy.plateText,ts}));','plateText:policy.plateText,ts,policyEvaluation:{schemaVersion:1,policyStatus:\'spoofed-device-value\'}}));');
replace('hitInputs.push({id,tenantId:inputTenant,cameraId:camera,siteId:inputSite,ts,mode:row.policyStatus,policyId:row.policyId});return id;',`const event=await coldLpr.recognitions.findOne({tenantId:inputTenant,sourceEventId:id}).lean();
      assert.equal(event.policyEvaluation.policyStatus,policy.mode);assert.equal(event.policyEvaluation.evaluatedAt,new RealDate(capturedAt-500).toISOString());
      assert.equal(event.ts,ts);assert.equal(event.policyEvaluation.basis,'current_policy_at_first_recognition_commit');
      hitInputs.push({id,tenantId:inputTenant,cameraId:camera,siteId:inputSite,ts,mode:row.policyStatus,policyId:row.policyId,evaluatedAt:event.policyEvaluation.evaluatedAt});return id;`);
replace("assert.equal(gapSummary.policyHits.completeness,'unavailable');assert.equal(gapSummary.policyHits.basis,'historical_policy_evaluations_not_retained');assert.match(gapSummary.policyHits.reason,/immutable/i);",
  "assert.equal(gapSummary.policyHits.completeness,'partial');assert.equal(gapSummary.policyHits.basis,'first_commit_retained_policy_observations');assert.equal(gapSummary.policyHits.total,5);assert.equal(gapSummary.policyHits.evaluated,5);assert.equal(gapSummary.policyHits.matched,4);assert.equal(gapSummary.policyHits.noMatch,1);assert.equal(gapSummary.policyHits.unknown,0);assert.deepEqual(gapSummary.policyHits.byMode,byMode);assert.equal(gapSummary.policyHits.evaluatedThrough,new RealDate(capturedAt-500).toISOString());assert.ok(RealDate.parse(gapSummary.policyHits.evaluatedThrough)>to);");
replace("assert.equal(policyFacts.status,'unavailable');assert.equal(policyFacts.metrics,undefined);assert.match(policyFacts.reason,/immutable/i);assert.equal(policyFacts.basis,'historical_policy_evaluations_not_retained');",
  "assert.equal(policyFacts.status,'partial');assert.deepEqual(policyFacts.metrics,{recognitionEvents:5,evaluatedRecognitionEvents:5,policyHitEvents:4,noPolicyMatchEvents:1,unknownPolicyEvaluationEvents:0,...byMode});assert.match(policyFacts.timeBasis,/not necessarily in force/);assert.equal(policyFacts.evaluatedThrough,gapSummary.policyHits.evaluatedThrough);");
replace("assert.ok(catalogue['S-lprActors']);assert.equal(catalogue['S-lprPolicyHits'],undefined);", "assert.ok(catalogue['S-lprActors']);assert.ok(catalogue['S-lprPolicyHits']);assert.ok(catalogue['S-lprPolicyHits'].includes(gapSummary.policyHits.evaluatedThrough));assert.ok(catalogue['S-lprPolicyHits'].includes(new RealDate(from).toISOString()));");
replace("check('Actual owner and frozen Reports expose only partial decision-time actor counts9events/3actors/unknown0; historical policy hits explicitly unavailable with immutable-history reason and no invented count'", "check('Actual native owner and frozen Reports retain four policy observations separately from inventory, nine decisions/three actors, no-match coverage and distinct first-processing times in both locales'");
replace("unchanged();proof.acceptance='R04 partial only: actor aggregation proven, historical policy-hit authority remains unavailable; original full oracle is not waived';",`process.env.LPR_SERVICE_PORT=String(lprTcp.port);
    const beforeEvidence=JSON.stringify(await coldLpr.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
    await lpr.controller.upsertVehiclePolicy({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,idempotencyKey:'R04-post-hit-policy-change-'+runId,body:{id:monitor.id,mode:'restrict'}});
    const retained=await rpc(request);assert.deepEqual(retained.policyHits,gapSummary.policyHits);assert.equal(retained.policies.byMode.monitor,0);
    const replayInput=hitInputs.find(x=>x.id===hitVisits[0]);
    await lpr.controller.ingestRecognition({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,sourceEventId:replayInput.id,idempotencyKey:'R04-native-replay-'+runId,registryId:registryId,cameraId:registryId,siteId,plateText:policies[0].plateText,ts:replayInput.ts});
    await lpr.controller.rebuildVisitSessions({tenantId,internalToken:process.env.INTERNAL_SERVICE_TOKEN,idempotencyKey:'R04-report-rebuild-'+runId,siteId,cameraId:registryId,fromTs:from,toTs:to,clearExisting:true});
    assert.equal(JSON.stringify(await coldLpr.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),beforeEvidence);
    const rebuilt=await rpc(request);assert.deepEqual(rebuilt.policyHits,gapSummary.policyHits);assert.equal(rebuilt.decisions.events,0);
    assert.equal(sha(JSON.stringify((await coldSnapshots.readRun(tenantId,gapContext.reportRunId)).snapshot)),proof.gapFreeze.snapshotSha256);
    check('Policy inventory mutation, supported recognition replay and actual scoped visit rebuild preserve immutable hit counts and original frozen actor/report snapshot',{matched:rebuilt.policyHits.matched,rebuiltDecisions:0,originalFrozenDecisions:9});
    const legacyId='R04-declared-initial-legacy-recognition-'+runId;
    const legacyRecord={tenantId,siteId,cameraId:registryId,agentId:'fixture-floor',sourceEventId:legacyId,ts:from+50000,plateText:'PRIVATELEGACY99'};
    await m.recognitions.collection.insertMany([legacyRecord,{...legacyRecord,ts:from+50001},{...legacyRecord,sourceEventId:legacyId+'-invalid',policyEvaluation:{schemaVersion:1,basis:'current_policy_at_first_recognition_commit',scopeBasis:'topology_at_first_processing',inputDigest:'a'.repeat(64),evaluatedAt:'invalid-date',outcome:'matched',policyStatus:'monitor',policyId:'private-invalid-policy',alertOnDetection:true,automateGateAccess:false,restrictEntry:false}}]);
    const initialLegacy=JSON.stringify(await coldLpr.recognitions.find({tenantId,sourceEventId:{$in:[legacyId,legacyId+'-invalid']}}).sort({_id:1}).lean());
    const partial=await rpc(request);assert.equal(partial.policyHits.total,7);assert.equal(partial.policyHits.evaluated,5);assert.equal(partial.policyHits.matched,4);assert.equal(partial.policyHits.unknown,2);assert.deepEqual(partial.policyHits.byMode,byMode);
    const partialContext={...context,reportRunId:context.reportRunId+'-legacy-unknown'},partialData=await bounded('R04_partial_legacy_report',()=>build(reportOwner,partialContext),35000),partialRow=await coldSnapshots.readRun(tenantId,partialContext.reportRunId);
    assert.equal(partialData.siteFacts.sources.lprPolicyHits.metrics.unknownPolicyEvaluationEvents,2);assert.equal(partialData.siteFacts.sources.lprPolicyHits.status,'partial');
    const independentFinal=await bounded('R04_final_independent_cold',()=>r.connection(dbName));
    try{const ims=nativeModels(independentFinal),ir=new LprReadService(ims.recognitions,ims.visits,ims.policies,ims.purposes,new LprWorkflowStore(independentFinal.model('FinalWorkflow',LprWorkflowOutboxSchema),independentFinal.model('FinalProjection',LprReadModelProjectionSchema)));
      try{const actual=await r.withClock(capturedAt,()=>ir.getReportSummary({...request,internalToken:process.env.INTERNAL_SERVICE_TOKEN}));assert.deepEqual(actual.policyHits,partial.policyHits);}finally{ir.topologyClient.close();ir.alertsClient.close();ir.recordingsClient.close();}
      const irm=independentFinal.model('ReportRun',ReportRunSchema),istore=new ReportSnapshotsService(irm),io=makeReports(independentFinal,istore);
      assert.deepEqual(await build(io,partialContext),partialData);assert.deepEqual(await istore.readRun(tenantId,partialContext.reportRunId),partialRow);
      assert.equal(sha(JSON.stringify((await istore.readRun(tenantId,gapContext.reportRunId)).snapshot)),proof.gapFreeze.snapshotSha256);
    }finally{await independentFinal.close();}
    assert.equal(JSON.stringify(await coldLpr.recognitions.find({tenantId,sourceEventId:{$in:[legacyId,legacyId+'-invalid']}}).sort({_id:1}).lean()),initialLegacy);
    for(const locale of ['en','ar']){const data={...partialData,meta:{...partialData.meta,locale}},cat=buildSummaryCatalogue(data),html=renderEnterpriseReportHtml({data,localeInput:{locale,timezone:'UTC'}});assert.ok(cat['S-lprPolicyHits'].includes(partial.policyHits.evaluatedFrom));assert.ok(cat['S-lprPolicyHits'].includes(partial.policyHits.evaluatedThrough));assert.ok(!html.includes('undefined'));for(const value of ['PRIVATELEGACY99','private-invalid-policy',legacyId])assert.ok(!html.includes(value)&&!JSON.stringify(partialRow.snapshot).includes(value));}
    proof.retainedHitPartial={policyHits:partial.policyHits,reportFacts:partialData.siteFacts.sources.lprPolicyHits,snapshotSha256:sha(JSON.stringify(partialRow.snapshot)),initialLegacyRowsUnchanged:true};
    check('Declared initial duplicate legacy and invalid timestamp controls remain unknown2 without backfill; native owner/report and independent cold frozen en/ar output preserve original four hits',proof.retainedHitPartial);
    unchanged();proof.acceptance='Retained server-owned first-commit policy observations and decision actors are proven; legacy or policy-in-force history remains explicitly unknown and no physical gate execution is inferred';`);
replace('lpr?.authority.onModuleDestroy();','lpr?.materializer?.onModuleDestroy(); lpr?.authority.onModuleDestroy();');
replace('const gapSummary=await rpc(request);','const gapSummary=await r.withClock(capturedAt,()=>rpc(request));');
replace('const retained=await rpc(request);','const retained=await r.withClock(capturedAt,()=>rpc(request));');
replace('const rebuilt=await rpc(request);','const rebuilt=await r.withClock(capturedAt,()=>rpc(request));');
replace('const partial=await rpc(request);','const partial=await r.withClock(capturedAt,()=>rpc(request));');
const pins=JSON.parse(fs.readFileSync(path.join(dir,'R04-after-profile-reviewed-native-pins.json'))),core=JSON.parse(fs.readFileSync(path.join(dir,'R04-core-camera-after-reviewed-pins.json'))),freeze=JSON.parse(fs.readFileSync(path.join(dir,'R04-HIT-FOCUSED-SOURCE-FREEZE.json')));
for(const p of ['services/lpr/src/domains/lpr-read.schemas.ts','services/lpr/src/domains/lpr-recognition-materializer.service.ts','services/topology/src/services/cameras.service.ts'])pins[p]=core[p];
for(const x of freeze.sources)if(Object.hasOwn(pins,x.path))pins[x.path]=x.afterSha256;
fs.writeFileSync(path.join(dir,'R04-retained-hit-after-reviewed-native-pins.json'),JSON.stringify(pins,null,2)+'\n');
fs.writeFileSync(path.join(dir,'R04-retained-hit-after-native.cjs'),code);
