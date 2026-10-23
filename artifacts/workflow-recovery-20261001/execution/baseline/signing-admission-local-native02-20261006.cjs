'use strict';
// Local custody check and explicit ROOT admission only. No remote/submission calls.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict'),cp=require('node:child_process');
const leaf=__dirname,repo='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p)),pin=p=>({path:p,sha256:sha(p)}),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const draftPath=leaf+'/signing-three-replacements-DRAFT-native01.json',draftSHA='73648a1b13f3510999ae20067b88cd1ce79cb5c2b0082486aa1c18802f4e069a';
const corePath=repo+'/tools/deploy/signing-validator-native-20261006.cjs',coreSHA='698363a891ac0f49161df9863ef1f6b071671bd52aef33274a0df60166aae925';
assert.equal(sha(draftPath),draftSHA);assert.equal(sha(corePath),coreSHA);const core=require(corePath),c=read(draftPath);assert.equal(c.rootReviewed,false);assert.equal(c.submissionReady,false);
const inputs=new Map();function bound(p){assert(p.path&&/^[a-f0-9]{64}$/.test(p.sha256));assert.equal(sha(p.path),p.sha256,'custody pin '+p.path);inputs.set(p.path,p);return /\.json$/i.test(p.path)?read(p.path):null;}function record(p){const v=pin(p);inputs.set(p,v);return v;}
bound(pin(draftPath));record(corePath);record(__filename);
for(const p of [c.original.run,c.original.manifest,c.validator,c.currentSigningConfig,c.currentSecurityPolicy,c.legacySigningCompatibility,c.derivedSupportBuildConfig,...Object.values(c.runtimeInputs),...Object.values(c.finalizationInputs).filter(x=>x?.path),...c.replacements.map(x=>x.originEvidence)])bound(p);
const original=bound(c.original.manifest);assert.equal(c.jobs.length,15);assert.equal(c.effectiveRecords.length,38);assert.equal(c.replacements.length,3);assert.equal(c.newEligibleKeys.length,24);assert.equal(c.pendingKeycloakReplacement,null);
for(const j of c.jobs)bound(j.originalSubmitted);
const configurations=core.inventory(c),compat=bound(c.legacySigningCompatibility);
assert.equal(compat.rootReviewed,true);assert.equal(compat.passed,true);assert.equal(compat.currentValidatorSHA256,coreSHA);assert.equal(compat.currentSigningConfigSHA256,c.currentSigningConfig.sha256);assert.equal(compat.actualEligibleProofCount,14);assert.equal(compat.authenticatedObjectCount,42);assert.equal(compat.legacyPolicyProgramsEquivalent,true);assert.equal(compat.legacyProvenanceProgramsEquivalent,true);assert.equal(compat.scannerExportKmsStepsUnchanged,true);
for(const r of c.effectiveRecords)core.policy(configurations.current,r);
for(const r of c.replacements)core.origin(c,r.effective,bound(r.originEvidence));
const kp=bound(c.finalizationInputs.keycloakBuildAdmissionPacket),kb=bound(c.finalizationInputs.keycloakNativeCapture);bound(c.finalizationInputs.keycloakNativeReadbackHelper);
const nativeCheck=cp.spawnSync('node',['--max-old-space-size=100',c.finalizationInputs.keycloakNativeReadbackHelper.path,'build',c.finalizationInputs.keycloakBuildAdmissionPacket.path,c.finalizationInputs.keycloakNativeCapture.path,kb.substitutions._TAG],{encoding:'utf8',windowsHide:true,maxBuffer:1024*1024});assert.equal(nativeCheck.status,0,'exact Keycloak native proof');
assert.equal(kp.sourceCommit,c.executorCommit);assert.equal(kp.releaseConfig.digest,c.executorConfigDigest);assert.equal(kb.substitutions._KEYCLOAK_BASE_IMAGE,kp.keycloakBase);
const head=cp.execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim();assert.equal(head,c.executorCommit);assert.equal(cp.execFileSync('git',['-C',repo,'status','--porcelain'],{encoding:'utf8',windowsHide:true}).trim(),'');
const report=bound(c.retainedAuthenticated14.report),index=bound(c.retainedAuthenticated14.proofIndex),project=bound(index.authenticatedProject);assert.equal(project.projectId,c.project);assert.equal(String(project.projectNumber),'687844045024');assert.equal(project.lifecycleState,'ACTIVE');
for(const p of [...index.nativeBuilds,...index.nativeOrigins,...index.retainedProofs.flatMap(x=>[x.request,x.result])])bound(p);
const eligible=report.results.filter(x=>x.nativeProofEligible===true);assert.equal(eligible.length,14);
const mode=process.argv[2]||'--check';
function custodySummary(){return {draft:pin(draftPath),core:pin(corePath),nativeThreeOriginInputsChecked:true,compatibilityPin:c.legacySigningCompatibility,immutableInputs:[...inputs.values()],originalSubmittedIds:15,currentEffectiveRecords:38,unchangedEligibleProofs:14,authenticatedObjects:42,currentCanonicalPolicyChecked:true,rootExecutorMustReread15BeforeAnyNewJobs:true,remoteCalls:0,paidSubmissions:0};}
if(mode==='--check'){
 const results=[];
 for(const row of eligible){
  const requestPath=row.retainedProof?.path?.replace('.result.json','.request.json')||report.receiptDirectory+'/'+row.key+'.proof.request.json';record(requestPath);const q=read(requestPath);q.continuation=c;
  assert.equal(core.canonical(q.job),core.canonical(c.jobs.find(j=>j.key===row.key)));assert.equal(core.canonical(q.job.record),core.canonical(c.effectiveRecords.find(r=>r.key===row.key)));
  const native=index.nativeBuilds.find(x=>x.id===row.id);assert(native);assert.equal(sha(q.buildPath),native.sha256);record(q.buildPath);
  const origin=index.nativeOrigins.find(x=>x.path.endsWith('origin.'+q.job.record.originBuildId+'.json'));assert(origin);assert.equal(sha(q.originPath),origin.sha256);record(q.originPath);
  assert.equal(sha(q.projectPath),index.authenticatedProject.sha256);record(q.projectPath);
  const frozen=row.verifiedNativeConditions.objects;
  for(const o of q.objects){const saved=frozen.find(x=>x.uri===o.uri);assert(saved&&saved.generation===o.generation&&saved.md5===o.md5&&saved.sha256===o.sha256);assert.equal(sha(o.contentPath),o.sha256);record(o.contentPath);record(o.metadataPath);}
  const result=core.evaluate(q);assert.equal(result.valid,false);assert.equal(result.blocker,'root_reviewed_integrated_executor_admission_required');assert(result.verifiedNativeConditions);const proof=result.verifiedNativeConditions;
  assert.equal(proof.buildId,row.id);assert.equal(proof.objects.length,3);assert(Date.parse(proof.security.expiresAt)>Date.now());
  results.push({key:row.key,buildId:row.id,cachedAuthenticatedConditionsPassed:true,databaseBuilt:proof.security.databaseBuilt,expiresAt:proof.security.expiresAt,maximumDatabaseAgeNanoseconds:proof.security.maximumDatabaseAgeNanoseconds,currentPolicySHA256:proof.currentPolicySHA256,objects:proof.objects,admittedReuse:false});
 }
 const receipt={schemaVersion:1,kind:'cached-authenticated-current-contract-check-before-root-admission',checkedAt:new Date().toISOString(),...custodySummary(),helper:pin(__filename),results,passed:true,rootReviewed:false,submissionReady:false,admittedReuses:0,freshRemoteReadbacksPerformed:false};
 const out=leaf+'/signing-admission-cache-check-actual-native01.json';fs.writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({receipt:pin(out),passed:true,cached14:true,rootAdmissionPending:true}));
}else if(mode==='--approve-by-root'){
 const [receiptPath,receiptSHA,approvedHelperSHA]=process.argv.slice(3);assert(/^[a-f0-9]{64}$/.test(receiptSHA||''));assert.equal(sha(__filename),approvedHelperSHA,'explicit root-reviewed helper hash required');assert.equal(sha(receiptPath),receiptSHA);const checked=read(receiptPath);
 assert.equal(checked.passed,true);assert.equal(checked.draft.sha256,draftSHA);assert.equal(checked.core.sha256,coreSHA);assert.equal(checked.helper.sha256,approvedHelperSHA);assert.equal(checked.results.length,14);assert.equal(checked.authenticatedObjects,42);
 for(const p of checked.immutableInputs)assert.equal(sha(p.path),p.sha256);for(const result of checked.results){assert.equal(result.cachedAuthenticatedConditionsPassed,true);assert(Date.parse(result.expiresAt)>Date.now(),'cached database expired before root admission');}
 c.rootReviewed=true;c.submissionReady=true;
 assert.equal(core.evaluate({mode:'Admission',continuation:c,projectPath:index.authenticatedProject.path}).valid,true);
 const out=leaf+'/signing-three-replacements-ROOT-ADMITTED-native01.json';fs.writeFileSync(out,JSON.stringify(c,null,2)+'\n',{flag:'wx'});
 const a={schemaVersion:1,rootExecutedApproval:true,approvalHelper:pin(__filename),checkedReceipt:pin(receiptPath),admittedContinuation:pin(out),onlyDraftFieldChanges:['rootReviewed','submissionReady'],admittedCachedExecutionReuses:0,canonicalExecutorFreshAdmissionAndAll15ReadbacksStillRequired:true,cloudCalls:0,paidSubmissions:0};
 fs.writeFileSync(leaf+'/signing-three-replacements-root-admission-actual-native01.json',JSON.stringify(a,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({admission:pin(out),rootExecutedApproval:true,canonicalFreshReadbacksPending:true}));
}else throw Error('only --check or explicit --approve-by-root supported');
