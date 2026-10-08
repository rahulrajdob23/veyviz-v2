import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),base=path.dirname(here),managed='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),ref=p=>({path:p.replace(/\\+/g,'/'),sha256:hash(fs.readFileSync(p))}),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const write=(name,data)=>{const p=path.join(here,name);fs.writeFileSync(p,typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'});return ref(p);};
const preparedRef=ref(path.join(here,'patch-prepared-v2.json')),prepared=read(preparedRef.path);
const nativeCheckRef=ref(path.join(here,'native-pair-check-v2.actual.json')),native=read(nativeCheckRef.path);
const controllerCheckRef=ref(path.join(here,'controller-pair-check-v3.actual.json')),controller=read(controllerCheckRef.path);
assert(native.passed&&native.controlsPassed===27&&controller.passed&&controller.checks.length===4);
const sourcePairs=[
 {original:prepared.originalNative,candidate:prepared.native,markers:[['function candidateSelection(c) {','function importedSelection(c, j) {'],['function importedSelection(c, j) {','function importedLegacySelection(c, s) {']]},
 {original:prepared.originalController,candidate:prepared.controller,markers:[['function Get-SigningContinuationFinalCandidate {','function Get-SigningContinuationImportedSelection {'],['function Get-SigningContinuationImportedSelection {','function Assert-SigningContinuationResume {']]},
];
function removeChangedSections(text,markers){for(const [start,end] of markers){const a=text.indexOf(start),b=text.indexOf(end,a);assert(a>=0&&b>a);text=text.slice(0,a)+'__REVIEWED_SELECTOR_ONLY__\n'+text.slice(b);}return text;}
const preserved=sourcePairs.map(pair=>{
 for(const p of [pair.original,pair.candidate])assert.equal(ref(p.path).sha256,p.sha256);
 const original=fs.readFileSync(pair.original.path,'utf8'),candidate=fs.readFileSync(pair.candidate.path,'utf8');
 assert.equal(removeChangedSections(original,pair.markers),removeChangedSections(candidate,pair.markers));
 return {original:pair.original,candidate:pair.candidate,allBytesOutsideTwoSelectorsUnchanged:true,preservedBodySha256:hash(removeChangedSections(original,pair.markers))};
});
const readbackRef=ref(path.join(base,'reports-web-signing-20261008-readback-r01/reports-web-signing-20261008-readback-r01-HANDOFF.json'));
assert.equal(readbackRef.sha256,'70a1beaa3097ef0f5cf37b5a42fafac4267c6182a7ece2b8879b491f408c7e2c');
const securityRef=ref(path.join(base,'reports-web-signing-20261008-security-review-r01/HANDOFF.json'));
assert.equal(securityRef.sha256,'cc184affbe33ebaaee53d5d94cc834e7fec3ea95c3909f76583315d6d1fe1102');
const security=read(securityRef.path),index=read(path.join(here,'test-fixture-index-v2.json'));
const actualReviewPacket=index.actualReview.packet,currentReview=read(actualReviewPacket.path);
assert(currentReview.rootReviewed===false&&currentReview.submissionReady===false);
const primaryIndexPath=cp.execFileSync('git',['-C','E:/vw/veyviz-mobile-app-v2','rev-parse','--path-format=absolute','--git-path','index'],{encoding:'utf8',windowsHide:true}).trim();
const primaryIndex=ref(primaryIndexPath);assert.equal(primaryIndex.sha256,'7edde046c5a4907714ecf47ada189d6c2ff9c3033ebbf92f3c3f47c1f3b71024');
assert.equal(cp.execFileSync('git',['-C',managed,'rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),'9a8f130f76190b6001dccdf8dbdd85c64ce23471');
for(const p of [prepared.originalNative,prepared.originalController])assert.equal(ref(path.join(managed,path.relative(path.join(here,'original'),p.path))).sha256,p.sha256);
const correction=write('prior-security-report-contract-note.json',{
 kind:'append-only-clarification-of-prior-retained-contract-gap-report',priorSecurityPacket:securityRef,
 correction:'The native importer uses the pinned configSnapshot.digest and source run sourceCommit; it does not require sourceRun.config.digest at this branch. The earlier narrative about an additional old config shape requirement was imprecise. The demonstrated incompatibility is sourceRun.runId === signer admission.runId, while the genuine pair build uses admission.originRunId. The patch retains the existing snapshot/config-file checks and adds equality with the genuine build admission configSnapshot.',
 priorPacketsNotOverwritten:true,sourceEvidence:prepared.originalNative,actualPairImporterChecks:nativeCheckRef,
});
const report=write('PAIR-REVIEW.md',[
 '# Reports/Web pair admission: owned review-copy patch', '',
 'The patch changes only the existing candidate and import selectors in the native validator and PowerShell controller. Managed source remains frozen at `9a8f130f76190b6001dccdf8dbdd85c64ce23471`.', '',
 `- [Native diff](${ref(path.join(here,'native.patch')).path}); candidate SHA256 \`${prepared.native.sha256}\`.`,
 `- [Controller diff](${ref(path.join(here,'controller-v2.patch')).path}); candidate SHA256 \`${prepared.controller.sha256}\`.`, '',
 'Manifest schema5 admits exactly this two-image successor from the qualified schema4 IAM predecessor. Import role7 reads the genuine ReportsWeb signer admissions without relabeling them. It pins the sealed70a1 readback and exact custody candidates, separates origin-run identity from signer-run identity, and retains the existing native14/signing policy/KMS/config/generation verification functions unchanged.', '',
 'The producer starts from actual Runtime03 and keeps other36 effective records, six non-pair imports and all original38 jobs. Exactly eight active imports remain. Both prior selected pair imports are retained through the pinned predecessor. It updates only the pair current replacement targets/origin references and pair retired replacement targets; retired native jobs, terminal/source/admission history and other targets remain unchanged.', '',
 `Native check: **27 controls passed**, including physical calls to candidateSelection and importedSelection for both actual signers on the qualified predecessor; [receipt](${nativeCheckRef.path}), SHA256 \`${nativeCheckRef.sha256}\`. The earlier27 binding proof is pinned and retained, not rerun.`, '',
 `PowerShell check: **4 cases passed**, using the actual four pure function definitions extracted by AST; both pair imports and both refusal paths are exercised. [Receipt](${controllerCheckRef.path}), SHA256 \`${controllerCheckRef.sha256}\`. The full controller and runtime entry point were not invoked.`, '',
 'The current packet is intentionally not qualified:', '',
 `- Frozen native consumer refuses the new manifest with \`final_candidate_exact_three_required\`; frozen controller says \`Final candidate requires exactly reviewed LPR/Web/Reports.\`.`,
 '- Patched consumers refuse an unreviewed manifest before admission.',
 `- With simulated review flags strictly confined to test fixtures, patched native consumer refuses current Runtime03 with \`iam_candidate_completed_predecessor_required\`; controller says \`IAM candidate requires exact completed predecessor coverage.\`.`,
 `- Exact failed operand: the completed38-proof result request pins [READY02](${native.failedOperands.completedRequest.path}) / \`${native.failedOperands.completedRequest.sha256}\`, while the current candidate predecessor is [Runtime03](${native.failedOperands.currentPredecessor.path}) / \`${native.failedOperands.currentPredecessor.sha256}\`. The proof selected-plan packet also pins READY02. No alias, hash rewrite or qualification bypass is supplied.`, '',
 `The [actual current producer review packet](${actualReviewPacket.path}) has rootReviewed=false and submissionReady=false. Separate positive fixtures carry clearly disclosed simulated review flags; none is an admitted execution packet. ROOT needs the exact completed authenticated38-proof qualification for the latest predecessor before a pair admission can pass. New integrated executor/config hashes and full canonical proof are also pending.`, '',
 'Preserved stopped checks: the first native negative fixture shared an object alias and reached an earlier custody refusal; v2 disconnects only that fixture alias. The first controller check used paraphrased refusal text. The controller candidate then exposed pipeline-decorated sorted key strings serializing as Length objects; candidate-v2 casts that new branch operand to string[] and preserves the canonical helper. Original files, fixtures and stop records remain retained.', '',
 `Security evidence: [sealed packet](${securityRef.path}), SHA256 \`${securityRef.sha256}\`; [readable report](${security.readableReport.path}), SHA256 \`${security.readableReport.sha256}\`. Reports still launches Chromium with its sandbox disabled and retains65 ignored Critical Chromium findings, unknown fix state/empty fix versions. Active critical0 under unchanged only-fixed policy is not absence or harmlessness. ROOT/Astra security judgment, browser/image/fonts and live isolation remain pending. No waiver or rollout permission is encoded.`, '',
 `Exact native readback: [sealed handoff](${readbackRef.path}), SHA256 \`${readbackRef.sha256}\`. This is70a1, not the earlier signer-preparation handoff. [Append-only prior contract wording clarification](${correction.path}).`, '',
 'No PDF repeat, scan, build, image pull/extraction, browser/owner launch, deployment, remote write, managed-source edit or index rebuild occurred.', '',
].join('\n'));
const sourcePreservation=write('source-preservation.actual.json',{passed:true,allNonSelectorBytesPreserved:preserved,primaryIndex,managedFrozenSourceUnchanged:true});
const stops=['preserved-first-check-stop.json','controller-first-check-stop.json','controller-v2-check-stop.json'].map(n=>ref(path.join(here,n)));
const seal=write('HANDOFF.json',{
 kind:'sealed-Reports-Web-pair-selector-owned-review-copy-with-physical-calls-and-explicit-current-proof-refusal',sealedAt:new Date().toISOString(),
 sourceCommit:'9a8f130f76190b6001dccdf8dbdd85c64ce23471',prepared:preparedRef,
 nativeCandidate:prepared.native,controllerCandidate:prepared.controller,
 nativePatch:ref(path.join(here,'native.patch')),controllerPatch:ref(path.join(here,'controller-v2.patch')),
 report,nativeCheck:nativeCheckRef,controllerCheck:controllerCheckRef,sourcePreservation,
 actualCurrentProducerReviewPacket:actualReviewPacket,currentFailedOperands:native.failedOperands,
 actualReviewFlagsUnreviewed:true,positiveFixtureFlagsSimulatedOnly:true,
 nativeControlsPassed:27,controllerCasesPassed:4,prior27BindingCheckRetainedNotRerun:true,
 activeImports:8,nonPairImportsUnchanged:6,otherRecordsUnchanged:36,originalAndRetiredNativeJobsPreserved:true,oldPairSelectedProofsInPredecessor:true,
 exactNativeReadbackHandoff:readbackRef,sealedSecurityPacket:securityRef,securityReport:security.readableReport,
 ignoredCriticalFindings:65,browserSandboxDisabled:true,securityJudgmentPending:true,contractWordingClarification:correction,
 originalStoppedArtifactsPreserved:stops,primaryIndex,managedSourceUnchanged:true,
 implementationReviewCopyPrepared:true,integrated:false,full38RegistrationPASS:false,runtimeAuthorized:false,
 effects:{scans:0,cloudJobs:0,imageRebuilds:0,imagePulls:0,imageExtractions:0,pdfRenders:0,browserLaunches:0,ownerLaunches:0,deployment:0,remoteWrites:0,sharedSourceWrites:0,indexRebuilds:0},
});
console.log(JSON.stringify({seal,report,nativeCandidate:prepared.native,controllerCandidate:prepared.controller,nativeControls:27,controllerCases:4,currentRefusal:native.candidateCurrentRefusal,securityPacket:securityRef,readback:readbackRef,integrated:false}));
