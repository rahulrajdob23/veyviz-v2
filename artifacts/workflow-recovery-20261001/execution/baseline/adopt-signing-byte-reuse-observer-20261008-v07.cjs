// ROOT-only local adoption; no cloud calls, collector start, signing or Helm.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const pin=p=>({path:p,sha256:hash(p)}),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const samePath=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
const samePin=(a,b)=>a.sha256===b.sha256&&samePath(a.path,b.path);
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const jsonHash=v=>crypto.createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const verify=p=>{assert.match(p.sha256,/^[a-f0-9]{64}$/);assert.equal(hash(p.path),p.sha256);return read(p.path);};
const output=(p,o)=>{fs.writeFileSync(p,JSON.stringify(o,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({output:pin(p),cloudCalls:0,remoteWrites:0}));};
const value=k=>{const i=process.argv.indexOf(k);assert(i>=0,'missing '+k);return process.argv[i+1];};
(async()=>{
 const mode=value('--mode'), instructionPin={path:value('--instruction'),sha256:value('--sha256')}, d=verify(instructionPin);
 assert.equal(d.rootReviewed,true,'ROOT must adopt exact instruction pins');
 if(mode==='qualify-cache'){
  const m=verify(d.manifest),q=verify(d.original38Qualification),plans=[verify(d.actual25Plan),verify(d.actual5Plan)],batches=[verify(d.actual25Result),verify(d.actual5Result)];
  assert.equal(q.qualified,true);assert.equal(q.entries.length,38);assert.equal(q.objects,114);
  const liveStart=verify(d.actual5RootStart);assert.equal(liveStart.kind,'ROOT-observed-live-native-five-only-executor');assert.equal(liveStart.nativePtySession,98995);assert.equal(liveStart.pid,batches[1].pid);assert.match(liveStart.birth,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{7}Z$/);assert.match(batches[1].birth,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{7}Z$/);assert.equal(liveStart.birth.replace(/(\.\d{6})\dZ$/,'$1Z'),batches[1].birth.replace(/(\.\d{6})\dZ$/,'$1Z'));assert.equal(liveStart.planSha256,d.actual5Plan.sha256);assert(samePath(liveStart.planPath,d.actual5Plan.path));assert.equal(liveStart.runnerSha256,plans[1].runner.sha256);assert.equal(hash(liveStart.executable),liveStart.executableSha256);assert.equal(liveStart.completeRuntimeAdmissionClaim,false);assert(liveStart.commandLine.includes(d.actual5Plan.sha256));assert(liveStart.commandLine.includes('run-signing-object-byte-reuse-prequal5-remaining-20261008.ps1'));
  assert(samePin(plans[1].priorExecutedPlan,d.actual25Plan));assert(samePin(plans[1].priorPartialResult,d.actual25Result));
  assert.equal(plans[0].jobs.length,25);assert.equal(plans[1].jobs.length,5);
  for(let i=0;i<5;i++)for(const field of ['key','id','callerRequest','callerBuild','callerObjects','fullOriginalJobSHA256'])assert.deepEqual(plans[1].jobs[i][field],plans[0].jobs[i+20][field]);
  const approvedIds=new Set(m.entries.map(x=>x.id));assert.equal(approvedIds.size,63);const entries=[...q.entries];
  for(let batchIndex=0;batchIndex<2;batchIndex++){
  const plan=plans[batchIndex],batch=batches[batchIndex],planPin=batchIndex===0?d.actual25Plan:d.actual5Plan;
  assert.equal(plan.rootReviewed,true);assert.equal(plan.executeAuthorized,true);assert.equal(plan.submissionBudget,0);
  if(batchIndex===0){assert.equal(batch.passed,false);assert.equal(batch.rows.length,20);assert.equal(batch.failure.code,'native_readonly_memory_admission_refused');assert.equal(batch.failure.id,plans[1].jobs[0].id);assert.equal(batch.failure.key,plans[1].jobs[0].key);}
  else{assert.equal(batch.passed,true);assert.equal(batch.failure,null);assert.equal(batch.rows.length,5);}
  assert.deepEqual(batch.rows.map(x=>({key:x.key,id:x.id})),plan.jobs.slice(0,batchIndex===0?20:5).map(x=>({key:x.key,id:x.id})));
  assert.equal(batch.sourceCommit,'3f0f04f6431854c04fd05ff0e4cc13d870e4cae1');assert(samePin(batch.plan,planPin));
  assert.equal(batch.nativePowerShell,'7.6.5');assert.equal(batch.culture,'en-IN');assert.equal(batch.credentialEnvironmentRestored,true);assert.equal(batch.runtimeAdmissionClaim,false);
  for(const field of ['newJobs','newScans','remoteWrites','deployments'])assert.equal(batch[field],0);
  assert.deepEqual(batch.program,{runner:plan.runner,validator:plan.validator,core:plan.core,controller:plan.controller});
  assert.equal(batch.currentPolicy.sha256,'f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b');assert(samePin(batch.historicContinuation,plan.continuation));
  const historic=verify(plan.continuation), invocation=read(path.join(plan.rawOutputRoot,'invocation.json'));
  for(const k of ['plan','sourceCommit','program','currentPolicy','historicContinuation','nativePowerShell','culture','pid','birth','argv','startedUtc'])assert.deepEqual(invocation[k],batch[k]);
  assert(batch.argv.some(x=>samePath(x,plan.runner.path)));assert(batch.argv.includes(planPin.sha256));
  for(const row of batch.rows){
   const expected=plan.jobs.find(x=>x.id===row.id);assert(expected);assert.equal(row.key,expected.key);assert.equal(row.passed,true);assert.equal(row.wrapperReturnedTrue,true);assert.equal(row.nativeCoreExitCode,0);assert(approvedIds.has(row.id));
   assert(samePath(row.request.path,expected.publicRequestPath));assert(samePath(row.report.path,expected.publicReportPath));
   const call=verify(row.actualInvocation);assert.equal(call.mode,'Proof');assert.equal(call.id,row.id);assert.equal(call.key,row.key);assert(samePin(call.continuation,plan.continuation));assert(samePin(call.callerRequest,expected.callerRequest));assert(samePin(call.validator,plan.validator));assert.equal(call.OutputDirectory,expected.nativeOutputDirectory);assert.equal(call.fullJobSHA256,expected.fullOriginalJobSHA256);
   const report=verify(row.report),request=verify(row.request),caller=verify(expected.callerRequest),result=report.results[0],proof=result.proof;
   assert.deepEqual(request.job,caller.job);assert.equal(jsonHash(request.job),expected.fullOriginalJobSHA256);assert.deepEqual(request.continuation,historic);
   assert.equal(report.schema,1);assert.equal(report.mode,'Proof');assert.equal(report.authenticatedReadOnly,true);assert.equal(report.allAdmitted,true);assert.equal(report.results.length,1);assert.equal(result.id,row.id);assert.equal(result.key,row.key);assert.equal(result.admitted,true);assert.equal(result.nativeProofEligible,true);assert.equal(result.nativeStatus,'SUCCESS');
   for(const field of ['cloudSubmissions','remoteObjectWrites','permissionsChanges','deployments'])assert.equal(report[field],0);
   assert.equal(proof.currentPolicySHA256,batch.currentPolicy.sha256);assert(Date.parse(proof.security.expiresAt)>Date.now());assert.equal(proof.security.criticalActive,0);assert.equal(proof.security.nativeBuildId,row.id);assert.equal(proof.kmsVerification.nativeBuildId,row.id);assert.equal(proof.kmsVerification.atBuildTime,true);
   const native=read(request.buildPath),origin=read(request.originPath);assert.equal(native.id,row.id);assert.equal(native.status,'SUCCESS');assert.equal(origin.id,proof.originBuildId);assert.equal(origin.status,'SUCCESS');assert.equal(native.projectId,'veyviz-staging');assert.equal(origin.projectId,'veyviz-staging');assert.equal(native.steps.length,14);assert(native.steps.every(x=>x.status==='SUCCESS'&&(x.exitCode===undefined||x.exitCode===0)));
   assert.equal(proof.imageRef,request.job.record.imageRef);assert.equal(proof.originBuildId,request.job.record.originBuildId);assert.equal(proof.signingConfigDigest,request.job.signingConfigDigest);assert.equal(request.objects.length,3);assert.equal(proof.objects.length,3);assert.deepEqual(row.objects,proof.objects);
   for(const object of request.objects){const authenticated=proof.objects.find(x=>x.uri===object.uri);assert(authenticated);for(const field of ['generation','sha256','md5'])assert.equal(object[field],authenticated[field]);assert.equal(hash(object.contentPath),authenticated.sha256);assert.equal(crypto.createHash('md5').update(fs.readFileSync(object.contentPath)).digest('base64'),authenticated.md5);const metadata=read(object.metadataPath);assert.equal(object.uri,'gs://'+metadata.bucket+'/'+metadata.name);assert.equal(object.generation,String(metadata.generation));assert.equal(object.md5,metadata.md5_hash);}
   entries.push({key:row.key,id:row.id,request:row.request,report:row.report});
  }
  }
  assert.equal(entries.length,63);assert.equal(new Set(entries.map(x=>x.id)).size,63);assert(entries.every(x=>approvedIds.has(x.id)));
  output(d.output,{kind:'ROOT-qualified-authenticated-object-byte-reuse-custody',qualified:true,originalManifest:d.manifest,original38Qualification:d.original38Qualification,actual25Plan:d.actual25Plan,actual25Result:d.actual25Result,actual5Plan:d.actual5Plan,actual5Result:d.actual5Result,actual5RootStart:d.actual5RootStart,successfulOriginalBatchJobs:20,successfulRemainingBatchJobs:5,rootWitnessedNativeBatchRequired:true,independentRootInstruction:instructionPin,entries,objects:189,original38ObjectsRechecked:false,freshAuthenticationRequired:true,cachedAdmissionAllowed:false,cloudCalls:0});
 }else if(mode==='seal-start'){
  const plan=verify(d.plan),custody=verify(d.custody);assert.equal(plan.rootReviewed,true);assert.equal(plan.remoteWrites,0);assert(samePin(custody.externalCreationReceiptCollector.plan,d.plan));
  const {nativeProcess,verifyObserver}=await import(require('node:url').pathToFileURL(d.guard.path));assert.equal(hash(d.guard.path),d.guard.sha256);
  const actual=nativeProcess(d.pid);assert(actual);const bytes=fs.readFileSync(plan.output),end=bytes.indexOf(10)+1;assert(end>0);assert.equal(end,bytes.length,'only ready row may exist');
  const descriptor={schema:1,kind:'native-iam-creation-observer-start',rootReviewed:true,pid:actual.pid,birth:actual.birth,executable:pin(actual.executablePath),argv:actual.argv,helper:pin(plan.collector),plan:d.plan,journal:plan.output,readyPrefix:{bytes:end,sha256:crypto.createHash('sha256').update(bytes.subarray(0,end)).digest('hex')}};
  output(d.descriptorOutput,descriptor);custody.externalCreationReceiptCollector.startDescriptor=pin(d.descriptorOutput);custody.externalCreationReceiptCollector.schedulingMarginSeconds=d.schedulingMarginSeconds;
  verifyObserver(custody,1800,actual);output(d.custodyOutput,custody);
 }else if(mode==='seal-continuation'){
  const original=verify(d.priorContinuation),cache=verify(d.qualifiedCache),custody=verify(d.custody),source=verify(d.source),config=verify(d.config);
  assert.equal(cache.qualified,true);assert.equal(cache.cachedAdmissionAllowed,false);assert.equal(source.clean,true);assert.equal(source.pushedReachable,true);assert.match(source.commit,/^[a-f0-9]{40}$/);
  assert.equal(config.digest,'sha256:'+crypto.createHash('sha256').update(config.files.map(x=>x.path+'='+x.sha256).join('\n')).digest('hex'));
  const guard=config.files.find(x=>x.path==='reviewed-runtime-observer-checker');assert(guard);assert.equal(guard.sha256,'sha256:'+d.guard.sha256);assert.equal(hash(d.guard.path),d.guard.sha256);
  const custodyConfig=config.files.find(x=>x.path==='reviewed-runtime-custody');assert(custodyConfig);assert.equal(custodyConfig.sha256,'sha256:'+d.custody.sha256);
  const observer=custody.externalCreationReceiptCollector;
  if(observer.lateStart){
   assert.equal(observer.lateStart.mode,'canonical-after-proof-render');assert.equal(observer.startDescriptor,undefined);
   const observerPlan=verify(observer.plan);assert.equal(hash(observer.source.path),observer.source.sha256);assert.equal(hash(observer.lateStart.executable.path),observer.lateStart.executable.sha256);
   assert(samePath(observerPlan.collector,observer.source.path));assert.equal(observerPlan.collectorSHA256,observer.source.sha256);
   assert.equal(observerPlan.sourceCommit,source.commit);assert.equal(typeof custody.runId,'string');assert(custody.runId.length>0);
   const outputs=[observerPlan.output,observerPlan.stopPath,observer.lateStart.descriptorPath];assert(outputs.every(x=>typeof x==='string'&&x.length>0));assert.equal(new Set(outputs.map(x=>path.resolve(x).toLowerCase())).size,outputs.length);assert(outputs.every(x=>!fs.existsSync(x)));
  }else verify(observer.startDescriptor);
  assert.equal(hash(d.executor.path),d.executor.sha256);assert.equal(hash(d.validator.path),d.validator.sha256);assert.equal(hash(original.validatorCore.path),original.validatorCore.sha256);
  const c=structuredClone(original);c.executorCommit=source.commit;c.executor=d.executor;c.executorConfigDigest=config.digest;c.releaseConfigDigest=config.digest;c.releaseConfig=config;c.configSnapshot=d.config;c.executorConfigSnapshot=d.config;c.runtimeExecutorSource=d.source;c.runtimeCustody=d.custody;c.validator=d.validator;
  c.authenticatedObjectByteReuse=cache.entries;c.authenticatedObjectByteReuseCustody=d.qualifiedCache;
  for(const k of ['original','jobs','effectiveRecords','replacements','retiredSubmissions','importedSelectedProofs','acceptedSigningConfigDigests','currentSigningConfig','currentSecurityPolicy','validatorCore','nativeCore','finalCandidate'])assert.deepEqual(c[k],original[k]);
  assert.equal(c.submissionBudget,0);assert.deepEqual(c.newEligibleKeys,[]);assert.deepEqual(c.retryBuildIds,[]);
  output(d.output,c);
 }else throw Error('unsupported mode');
})().catch(()=>{console.error('ROOT local byte-custody adoption refused');process.exitCode=1;});
