import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const out=path.dirname(fileURLToPath(import.meta.url)), prefix='alerts-indeterminate-cloudbuild-20261007-', prior='policy-audit-v2-cloudbuild-20261007-';
const repo='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2',source='74c8fa70f34f6bb5fd96482674dea30d91890846',guardCommit='c658e307c783570ce3171026dc72d33a3fa8cf8a';
const pin=p=>({path:p,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});
const write=(name,v)=>{const p=path.join(out,prefix+name),s=typeof v==='string'?v:JSON.stringify(v,null,2)+'\n';if(fs.existsSync(p))assert.equal(fs.readFileSync(p,'utf8'),s,'frozen preparation changed');else fs.writeFileSync(p,s,{flag:'wx'});return pin(p);};
const git=args=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:1024*1024}).trim();
assert.equal(git(['rev-parse','HEAD']),source);assert.equal(git(['status','--porcelain=v1','--untracked-files=all']),'');
git(['merge-base','--is-ancestor',guardCommit,source]);git(['merge-base','--is-ancestor',source,'origin/codex/release-v2']);
const inheritedPacket=path.join(out,prior+'PREPARED.json'),parent=JSON.parse(fs.readFileSync(inheritedPacket));
assert.equal(pin(inheritedPacket).sha256,'e3d33930fdf60eeb3dabddcdfddd75e9587244d7133ebbf4c40c8ce12b859ca7');
assert.equal(parent.sourceCommit,source);assert.equal(parent.releaseConfig.digest,'sha256:75b740ec6e93b94f499a929eaf6cb649d2ba5cf12bfa5bd8e4b1e2167339ecf6');
const {narrowCloudBuildConfig,deriveImageInputsFromRepo}=await import(pathToFileURL(repo+'/tools/deploy/compute-image-build-set.mjs'));
const yaml=createRequire(repo+'/package.json')('js-yaml'),original=yaml.load(fs.readFileSync(repo+'/cloudbuild.images.yaml','utf8'));
const narrowed=narrowCloudBuildConfig(original,{build:['alerts-service']});assert(narrowed.valid,narrowed.issues.join(';'));
assert.deepEqual(narrowed.config.steps.map(x=>x.id),['verify-release-provenance','buildx-init','alerts-service']);assert.equal(narrowed.config.images.length,1);
for(const step of narrowed.config.steps)assert.deepEqual(step,original.steps.find(x=>x.id===step.id));
const config=write('alerts-only.yaml',yaml.dump(narrowed.config,{lineWidth:-1,noRefs:true}));
let collector=fs.readFileSync(path.join(out,prior+'collect.ps1'),'utf8').split(prior).join(prefix).split('acceptance-policy-audit-v2-74c8fa70f-20261007-build01').join('acceptance-alerts-indeterminate-74c8fa70f-20261007-build01').split("'policy-audit-service'").join("'alerts-service'").split('single-policy').join('single-alerts');
const collectorPin=write('collect.ps1',collector);
let command=fs.readFileSync(path.join(out,prior+'command.ps1'),'utf8').split("'policy-audit-service'").join("'alerts-service'").split('$p.oldCandidate.nativeOrigin').join('$p.predecessorEvidence').split('One Policy Audit build').join('One Alerts build').replace('$p.dedicatedServiceCloudBuild,','').replace('$p.config,$p.configSnapshot,','$p.focusedTestReceipt,$p.preparedCommand,$p.config,$p.configSnapshot,');
const commandPin=write('command.ps1',command);
const sourcePins=['services/alerts/src/notification.service.ts','services/alerts/src/notification.service.spec.ts','services/alerts/src/services/delivery-outbox.service.ts','services/alerts/src/services/delivery-outbox.service.spec.ts','libs/shared/src/domain/delivery-outbox.ts','libs/shared/src/delivery-outbox.contract.test.mjs'].map(n=>pin(repo+'/'+n));
const focusedTestReceipt=pin(path.resolve(out,'../notifications-ui/N09-review05-ready-send-receipt-20261007.json'));
assert.equal(focusedTestReceipt.sha256,'c41dcdd17c98eb8ce4559dcffb63b7998fefda72ed9d04143b1d15565cabb38d');
const sourceProof=JSON.parse(fs.readFileSync(focusedTestReceipt.path)).availableSourceFix;assert.equal(sourceProof.commit,guardCommit);
for(const [name,hash] of Object.entries(sourceProof.localSourceSha256))assert(sourcePins.some(ref=>path.basename(ref.path)===name&&ref.sha256===hash),'focused source bytes');
for(const ref of sourcePins){const s=fs.readFileSync(ref.path,'utf8');assert(!/-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}/.test(s),'source secret pattern');}
const predecessorEvidence=pin(path.join(out,'retained-signing-nextpair-20261007-ROOT-ADMITTED05.json'));
const predecessor=JSON.parse(fs.readFileSync(predecessorEvidence.path)).effectiveRecords.find(x=>x.key==='alerts-service');
assert.equal(predecessor.imageRef,'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/alerts-service@sha256:ad95b2ee0ad5b0f10db3c6bc3a6d2fedb1b6b006257c8076f3533060ae31b46a');
const input=deriveImageInputsFromRepo().manifest.images['alerts-service'];assert(input);
const packet={...parent,rootExecutorAdmissionPending:true,scope:'one Alerts image build carrying source indeterminate-provider-acceptance guard; no external delivery, retained signing duplication, or rollout',
 ExpectedBuildImages:'alerts-service',runId:'acceptance-alerts-indeterminate-74c8fa70f-20261007-build01',config,collector:collectorPin,sourcePins,
 releaseConfig:null,predecessorEvidence,predecessor,guardCommit,guardCommitAncestorVerified:true,sourceArchiveCustody:{...parent.sourceArchiveCustody,canonicalAlertsInput:input},
 inheritedAuditPreparation:pin(inheritedPacket),preparedCommand:commandPin,
 proof:{guardSourcePresent:true,workerReportedActualFocusedPassingCases:6,focusedCasesExecutedByThisWorker:0,candidateExecutedGuardQualified:false,currentDeployedCompiledGuardAbsent:true,N09DeliveryAdmitted:false},
 blockingInput:'root review then one Alerts build; candidate byte/guard qualification and deployment required before N09 sends',
 buildGateCustody:parent.buildGateCustody.filter(x=>!x.path.includes('policy-audit-v2-real-pg-')&&!x.path.includes('policy-audit-v2-owned-schema-')),
 effects:{cloudCalls:0,buildSubmissions:0,sourceEdits:0,retainedSigningSubmissions:0,deployments:0,externalMessages:0},focusedTestReceipt};
delete packet.oldCandidate;delete packet.dedicatedServiceCloudBuild;delete packet.sourceArchiveCustody.canonicalPolicyInput;delete packet.configSnapshot;delete packet.collectionEngine;
console.log(JSON.stringify(write('DRAFT.json',packet)));
