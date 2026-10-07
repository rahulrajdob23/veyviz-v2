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
  const m=verify(d.manifest),current=verify(m.originalContinuation),q=verify(d.original38Qualification);
  assert.equal(q.qualified,true);assert.equal(q.entries.length,38);assert.equal(q.objects,114);assert(samePin(q.originalClosure,m.originalRootClosure));
  const accepted=[];
  for(const entry of m.entries){
   const original=q.entries.find(x=>x.id===entry.id);
   if(original){assert.equal(entry.key,original.key);assert(samePin(entry.request,original.request));assert(samePin(entry.report,original.report));accepted.push(entry);continue;}
   const request=verify(entry.request),report=verify(entry.report),row=report.results[0],proof=row.proof;
   assert.equal(report.schema,1);assert.equal(report.mode,'Proof');assert.equal(report.authenticatedReadOnly,true);assert.equal(report.allAdmitted,true);assert.equal(report.results.length,1);
   assert.equal(row.id,entry.id);assert.equal(row.key,entry.key);assert.equal(row.nativeStatus,'SUCCESS');assert.equal(row.admitted,true);assert.equal(row.nativeProofEligible,true);
   assert.equal(proof.buildId,entry.id);assert.equal(request.job.id,entry.id);assert.equal(request.job.key,entry.key);
   assert.equal(proof.currentPolicySHA256,current.currentSecurityPolicy.sha256);assert(Date.parse(proof.security.expiresAt)>Date.now());
   const mapping=m.mappings.find(x=>x.id===entry.id);assert(mapping);assert.equal(jsonHash(request.job),mapping.originalJobSHA256,'complete original job DTO changed');
   const native=verify(mapping.originalNativeBuild),origin=verify(mapping.originalNativeOrigin);assert.equal(native.id,entry.id);assert.equal(native.status,'SUCCESS');assert.equal(origin.id,proof.originBuildId);assert.equal(origin.status,'SUCCESS');assert.equal(native.projectId,current.project);assert.equal(origin.projectId,current.project);
   for(const [k,v] of Object.entries(request.job.substitutions))assert.equal(native.substitutions[k],v);
   assert.equal(native.steps.length,14);assert(native.steps.every(x=>x.status==='SUCCESS' && (x.exitCode===undefined || x.exitCode===0)));
   assert.equal(proof.security.criticalActive,0);assert.equal(hash(current.validatorCore.path),current.validatorCore.sha256);
   const evaluated=require(current.validatorCore.path).evaluate(request);assert.equal(evaluated.valid,true,'retained native core program/policy/object validation refused');
   assert.equal(proof.imageRef,request.job.record.imageRef);assert.equal(proof.originBuildId,request.job.record.originBuildId);assert.equal(proof.signingConfigDigest,request.job.signingConfigDigest);
   assert.equal(proof.kmsVerification.nativeBuildId,entry.id);assert.equal(proof.kmsVerification.atBuildTime,true);assert.equal(proof.security.nativeBuildId,entry.id);
   assert.equal(request.objects.length,3);assert.equal(proof.objects.length,3);
   for(const o of request.objects){const t=proof.objects.find(x=>x.uri===o.uri);assert(t);for(const k of ['generation','sha256','md5'])assert.equal(o[k],t[k]);assert.equal(hash(o.contentPath),t.sha256);assert.equal(crypto.createHash('md5').update(fs.readFileSync(o.contentPath)).digest('base64'),t.md5);const meta=read(o.metadataPath);assert.equal(o.uri,'gs://'+meta.bucket+'/'+meta.name);assert.equal(o.generation,String(meta.generation));assert.equal(o.md5,meta.md5_hash);}
   {
    // This explicit ROOT instruction is the independent trust anchor: it must identify
    // the native capture invocation and pin each original report, not merely its flags.
    const anchor=d.authenticatedOriginalReportCustody.find(x=>x.id===entry.id);assert(anchor,'missing independently qualified historical custody');assert.deepEqual(anchor.report,entry.report);assert.deepEqual(anchor.request,entry.request);assert(anchor.originalNativeCaptureInvocation);verify(anchor.originalNativeCaptureInvocation);
   }
   accepted.push(entry);
  }
  assert.equal(new Set(accepted.map(x=>x.id)).size,accepted.length);
  output(d.output,{kind:'ROOT-qualified-authenticated-object-byte-reuse-custody',qualified:true,originalManifest:d.manifest,original38Qualification:d.original38Qualification,independentRootInstruction:instructionPin,entries:accepted,objects:accepted.length*3,freshAuthenticationRequired:true,cachedAdmissionAllowed:false,cloudCalls:0});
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
  const custodyConfig=config.files.find(x=>x.path==='reviewed-runtime-custody');assert(custodyConfig);assert.equal(custodyConfig.sha256,'sha256:'+d.custody.sha256);verify(custody.externalCreationReceiptCollector.startDescriptor);
  assert.equal(hash(d.executor.path),d.executor.sha256);assert.equal(hash(d.validator.path),d.validator.sha256);assert.equal(hash(original.validatorCore.path),original.validatorCore.sha256);
  const c=structuredClone(original);c.executorCommit=source.commit;c.executor=d.executor;c.executorConfigDigest=config.digest;c.releaseConfigDigest=config.digest;c.releaseConfig=config;c.configSnapshot=d.config;c.executorConfigSnapshot=d.config;c.runtimeExecutorSource=d.source;c.runtimeCustody=d.custody;c.validator=d.validator;
  c.authenticatedObjectByteReuse=cache.entries;c.authenticatedObjectByteReuseCustody=d.qualifiedCache;
  for(const k of ['original','jobs','effectiveRecords','replacements','retiredSubmissions','importedSelectedProofs','acceptedSigningConfigDigests','currentSigningConfig','currentSecurityPolicy','validatorCore','nativeCore','finalCandidate'])assert.deepEqual(c[k],original[k]);
  assert.equal(c.submissionBudget,0);assert.deepEqual(c.newEligibleKeys,[]);assert.deepEqual(c.retryBuildIds,[]);
  output(d.output,c);
 }else throw Error('unsupported mode');
})().catch(()=>{console.error('ROOT local byte-custody adoption refused');process.exitCode=1;});
