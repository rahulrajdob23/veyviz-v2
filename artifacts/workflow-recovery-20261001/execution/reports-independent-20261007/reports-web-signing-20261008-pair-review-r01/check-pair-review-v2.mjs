import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import Module from 'node:module';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),base=path.dirname(here),managed='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2';
const baseline=path.join(base,'../baseline/iam-successor-runtime-20261008'),readbackDir=path.join(base,'reports-web-signing-20261008-readback-r01'),prefix=path.basename(readbackDir);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),ref=p=>({path:p.replaceAll('\\','/'),sha256:hash(fs.readFileSync(p))}),read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const pinned=p=>{assert.equal(ref(p.path).sha256,p.sha256,p.path);return read(p.path);};
const write=(name,data)=>{const p=path.join(here,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(data,null,2)+'\n',{flag:'wx'});return ref(p);};
const prepared=read(path.join(here,'patch-prepared.json')),sealRef=ref(path.join(readbackDir,prefix+'-HANDOFF.json')),seal=pinned(sealRef);
assert.equal(sealRef.sha256,'70a1beaa3097ef0f5cf37b5a42fafac4267c6182a7ece2b8879b491f408c7e2c');
const runtimeReadyRef=ref(path.join(baseline,'final-runtime-READY03.json')),runtimeReady=pinned(runtimeReadyRef);
assert.equal(runtimeReadyRef.sha256,'01a6c9a76dbc14994a4b41f2bc82025280d3e907f69fd6b57975cb318665ac3f');
const currentRef=runtimeReady.signingContinuation,current=pinned(currentRef);
const proofRef=ref(path.join(baseline,'final-successor38-actual-result02.json')),proof=pinned(proofRef),qualifiedRef=proof.request,qualified=pinned(qualifiedRef);
const pairKeys=['reports-service','web'];
const newImports=seal.images.map(image=>{
 const custody=pinned(image.custodyCandidate);
 assert.equal(custody.registrationSchema,null);
 return {schema:7,...Object.fromEntries(Object.entries(custody).filter(([k])=>!['schemaVersion','kind','registrationSchema'].includes(k)))};
});
function produce(priorRef,reviewedFixture,label){
 const prior=pinned(priorRef),c=structuredClone(prior),oldManifest=pinned(prior.finalCandidate);
 c.effectiveRecords=prior.effectiveRecords.map(r=>newImports.find(s=>s.key===r.key)?.job.record??r);
 c.importedSelectedProofs=prior.importedSelectedProofs.map(s=>newImports.find(n=>n.key===s.key)??s);
 for(const s of newImports) if(!c.acceptedSigningConfigDigests.includes(s.job.signingConfigDigest))c.acceptedSigningConfigDigests.push(s.job.signingConfigDigest);
 c.replacements=prior.replacements.map(r=>{const s=newImports.find(s=>s.key===r.key);return s?{...r,effective:s.job.record,originEvidence:s.nativeOrigin}:r;});
 c.retiredSubmissions=prior.retiredSubmissions.map(r=>{const s=newImports.find(s=>s.key===r.key);return s?{...r,replacement:{...r.replacement,effective:s.job.record}}:r;});
 c.rootReviewed=reviewedFixture;c.submissionReady=reviewedFixture;
 const manifest={schema:5,kind:'five-native-ReportsWeb-successor-root-review',rootReviewed:reviewedFixture,submissionBudget:0,
   predecessor:priorRef,predecessorProof:proofRef,iamSuccessor:oldManifest.iamSuccessor,reportsWebReadback:sealRef,
   selected:oldManifest.selected.map(s=>newImports.find(n=>n.key===s.key)??s)};
 c.finalCandidate=write(`test-fixtures-v2/${label}.manifest.json`,manifest);
 const packet=write(`test-fixtures-v2/${label}.packet.json`,c);
 return {prior,priorRef,c,manifest,packet,reviewedFlagsAreTestFixtureOnly:reviewedFixture};
}
const actualReview=produce(currentRef,false,'current-ROOT03-unadmitted-review');
const currentFixture=produce(currentRef,true,'current-ROOT03-simulated-review-flags');
const qualifiedFixture=produce(qualifiedRef,true,'qualified-READY02-simulated-review-flags');
const controls=[];function ok(name,p){assert(p,name);controls.push({name,passed:true});}
function load(pin){assert.equal(ref(pin.path).sha256,pin.sha256);const body=fs.readFileSync(pin.path,'utf8'),m=new Module(pin.path);m.paths=Module._nodeModulePaths(path.dirname(path.join(managed,'tools/deploy/signing-validator-native-20261006.cjs')));m._compile(body+'\nmodule.exports.candidateSelection=candidateSelection;\n',pin.path);return m.exports;}
const old=load(prepared.originalNative),candidate=load(prepared.native);
const bindingCheck=pinned(seal.pairBindingCheck);
ok('prior27-binding-controls-retained-without-rerun',bindingCheck.pass===true&&bindingCheck.controls.length===27);
ok('current-ROOT03-physical-producer-pin',current.effectiveRecords.length===38&&current.importedSelectedProofs.length===8);
ok('current-other36-preserved',candidate.canonical(current.effectiveRecords.filter(r=>!pairKeys.includes(r.key)))===candidate.canonical(actualReview.c.effectiveRecords.filter(r=>!pairKeys.includes(r.key))));
ok('current-six-other-imports-preserved',candidate.canonical(current.importedSelectedProofs.filter(r=>!pairKeys.includes(r.key)))===candidate.canonical(actualReview.c.importedSelectedProofs.filter(r=>!pairKeys.includes(r.key))));
ok('current-exact-eight-active-imports',actualReview.c.importedSelectedProofs.length===8&&new Set(actualReview.c.importedSelectedProofs.map(s=>s.key)).size===8);
ok('old-pair-imports-retained-in-pinned-predecessor',pinned(actualReview.manifest.predecessor).importedSelectedProofs.filter(s=>pairKeys.includes(s.key)).length===2);
for(const key of ['jobs','original','retainedExternalSelectedProofs'])ok('current-original-history-preserved-'+key,candidate.canonical(current[key])===candidate.canonical(actualReview.c[key]));
ok('current-retired-native-jobs-and-terminal-custody-preserved',candidate.canonical(current.retiredSubmissions.map(({replacement,...x})=>x))===candidate.canonical(actualReview.c.retiredSubmissions.map(({replacement,...x})=>x)));
ok('current-pair-retired-targets-corrected-without-other-retired-changes',actualReview.c.retiredSubmissions.every(r=>candidate.canonical(r.replacement.effective)===candidate.canonical(actualReview.c.effectiveRecords.find(x=>x.key===r.key))));
ok('current-original-replacement-records-preserved',candidate.canonical(current.replacements.map(r=>r.original))===candidate.canonical(actualReview.c.replacements.map(r=>r.original)));
ok('original-consumer-refuses-new-schema5-review',capture(()=>old.candidateSelection(actualReview.c))==='final_candidate_exact_three_required');
ok('candidate-refuses-unreviewed-current-manifest',capture(()=>candidate.candidateSelection(actualReview.c))==='iam_candidate_exact_four_required');
const currentStop=capture(()=>candidate.candidateSelection(currentFixture.c));
ok('candidate-current-packet-refuses-stale-completed-predecessor-proof',currentStop==='iam_candidate_completed_predecessor_required');
const parsed=candidate.candidateSelection(qualifiedFixture.c);
ok('candidate-qualified-pinned-predecessor-transition-physical-call',parsed.manifest.schema===5);
for(const s of newImports){const result=candidate.importedSelection(qualifiedFixture.c,s.job);ok(s.key+'-actual-generation-native14-policy-import-physical-call',result.selection.job.id===s.job.id&&result.selection.admission.sha256===s.admission.sha256);}
for(const [name,alter,expected] of [
 ['other36-record',c=>{c.effectiveRecords.find(r=>r.key==='iam-service').imageRef+='x'},'reports_web_candidate_current36_changed'],
 ['other-six-import',c=>{c.importedSelectedProofs.find(r=>r.key==='iam-service').job.id+='x'},'iam_candidate_retained_imports_changed'],
 ['retired-history',c=>{c.retiredSubmissions[0].id+='x'},'reports_web_current_targets_or_history_changed'],
 ['current-target',c=>{const row=c.replacements.find(r=>r.key==='web');row.effective=structuredClone(row.effective);row.effective.originBuildId+='x'},'reports_web_current_targets_or_history_changed'],
 ['original-job',c=>{c.jobs[0].id+='x'},'iam_candidate_original_custody_changed:jobs'],
 ['duplicate-import',c=>{c.importedSelectedProofs.push(c.importedSelectedProofs[0])},'iam_candidate_retained_imports_changed'],
 ['pair-image',c=>{c.importedSelectedProofs.find(r=>r.key==='web').job.record.imageRef+='x'},'iam_candidate_selected_custody_mismatch'],
 ['pair-native-ID',c=>{c.importedSelectedProofs.find(r=>r.key==='web').job.id+='x'},'iam_candidate_selected_custody_mismatch'],
 ['unaccepted-pair-config',c=>{c.acceptedSigningConfigDigests=c.acceptedSigningConfigDigests.filter(x=>x!==newImports[0].job.signingConfigDigest)},'imported_selected_unadmitted_config'],
 ]) {
 const c=structuredClone(qualifiedFixture.c);alter(c);
 const stopped=capture(()=>name==='unaccepted-pair-config'?candidate.importedSelection(c,newImports[0].job):candidate.candidateSelection(c));
 ok('negative-'+name+'-refused',stopped===expected);
}
// Non-admission fixture flags exercise the selector; no fixture is a ROOT-reviewed packet.
const fixtureIndex=write('test-fixture-index-v2.json',{actualReview:{packet:actualReview.packet,rootReviewed:false},currentFixture:{packet:currentFixture.packet,rootReviewedSimulatedForCheckOnly:true},qualifiedFixture:{packet:qualifiedFixture.packet,rootReviewedSimulatedForCheckOnly:true},newImports,neverExecuteRuntime:true});
const result=write('native-pair-check-v2.actual.json',{passed:true,controls,controlsPassed:controls.length,
 originalConsumerStop:'final_candidate_exact_three_required',candidateCurrentRefusal:currentStop,
 failedOperands:{completedRequest:proof.request,currentPredecessor:currentRef,requestEqualsPredecessor:candidate.canonical(proof.request)===candidate.canonical(currentRef),selectedPlanPacket:pinned(proof.selectedPlan).packet},
 qualifiedPredecessorPositiveUsesActualProof:proofRef,testFixtureFlagsAreNotRootAdmission:true,fixtures:fixtureIndex,
 original27NotRerun:true,securityReview:ref(path.join(base,'reports-web-signing-20261008-security-review-r01/HANDOFF.json')),
 noSandboxAnd65IgnoredCriticalUnchanged:true,full38RegistrationPASS:false,managedSourceChanged:false,cloudCalls:0,scans:0,remoteWrites:0});
console.log(JSON.stringify({result,controls:controls.length,currentStop,originalConsumerStop:'final_candidate_exact_three_required',full38RegistrationPASS:false}));
function capture(fn){try{fn();return 'DID_NOT_REFUSE';}catch(e){return e.message;}}
