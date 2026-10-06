'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), assert=require('node:assert/strict');
const dir=__dirname, review='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/effective-retained35-20261006';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const ref=p=>({path:p,sha256:sha(p)});
const old=path.join(review,'signing-continuation-retry-watchlist-vernemq04.json'), draft=path.join(dir,'retained-signing-nextpair-20261007-DRAFT05.json');
const before=read(old), after=read(draft), allowed=['newEligibleKeys','retryBuildIds','deferredKeys','rootReviewed','submissionReady'];
assert.deepEqual(Object.keys(after),Object.keys(before));
for(const key of Object.keys(before))if(!allowed.includes(key))assert.deepEqual(after[key],before[key],`Unreviewed continuation delta ${key}`);
assert.equal(after.jobs.length,38);assert.equal(after.effectiveRecords.length,38);assert.equal(after.deferredKeys.length,36);assert.equal(after.submissionBudget,2);
assert.equal(after.rootReviewed,false);assert.equal(after.submissionReady,false);
assert.deepEqual(after.newEligibleKeys,['kubectl','legal-service']);
assert.deepEqual(after.retryBuildIds,['20f97ac9-99ae-440e-9c0c-c6ef47b61c19','8d0a0b01-4173-4552-9e23-9afe28bd0675']);
const history=structuredClone(after.jobs), historyFiles=[];
function plannedFiles(p){return fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?plannedFiles(path.join(p,e.name)):e.name.endsWith('.planned.json')?[path.join(p,e.name)]:[]);}
// Same immutable planned/native ID reconciliation as canonical Invoke-SigningContinuation.
for(const p of plannedFiles(path.join(after.original.submissionDirectory,'continuations'))){
 const job=read(p), native=p.replace('.planned.json','.native-submit.json'), capture=read(native);assert.ok(capture.id,'Ambiguous native ID');job.id=String(capture.id);
 const same=history.filter(j=>j.id===job.id);assert.ok(same.length<=1);
 if(same.length){for(const k of ['key','record','substitutions','signingConfigDigest'])assert.deepEqual(same[0][k],job[k],`Historical binding ${job.id}/${k}`);}else history.push(job);
 historyFiles.push(...[p,native,p.replace('.planned.json','.submitted.json')].map(ref));
}
assert.equal(history.length,75);assert.equal(new Set(history.map(j=>j.id)).size,75);
const status=path.join(review,'sign03-native-status-20261006T203604087Z.json'), statuses=read(status);
for(const key of after.newEligibleKeys){const record=after.effectiveRecords.find(r=>r.key===key),jobs=history.filter(j=>JSON.stringify(j.record)===JSON.stringify(record));assert.equal(jobs.length,1);assert.ok(after.retryBuildIds.includes(jobs[0].id));const s=statuses.filter(x=>x.id===jobs[0].id);assert.equal(s.length,1);assert.equal(s[0].status,'EXPIRED');assert.deepEqual(jobs[0].record,record);}
const terminal=path.join(dir,'retained-signing-pair04-terminal-native-20261007.json'), metadata=read(terminal);
assert.equal(metadata.project,'veyviz-staging');assert.equal(metadata.region,'asia-south1');assert.equal(metadata.proofAdmissionPending,true);
for(const id of ['161ca9d6-0149-4ba1-8158-e5ba248df211','67780c36-5233-46f3-a808-81093ac3fc5a']){assert.equal(history.filter(j=>j.id===id).length,1);assert.equal(metadata.jobs.filter(j=>j.id===id&&j.status==='SUCCESS').length,1);}
const config=path.join(review,'signing-retry-executor-config04-final-7814f3c3.json');
assert.equal(read(config).digest,after.executorConfigDigest);assert.equal(after.executorConfigDigest,'sha256:75b740ec6e93b94f499a929eaf6cb649d2ba5cf12bfa5bd8e4b1e2167339ecf6');
assert.equal(after.executorCommit,'7814f3c384f27589d5336a8167245b84d18500ed');
const controller='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1', engine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe';
assert.equal(sha(controller),'d60cf1296aff9212bcb3cacaedb5305ae1ed68881b36fe077b12ba86ad7e4039');
for(const r of [after.original.run,after.original.manifest,after.validator,after.currentSigningConfig,after.currentSecurityPolicy])assert.equal(sha(r.path),r.sha256);
const receipt={kind:'nextpair05-immutable-cumulative-custody',originalJobs:38,effectiveRecords:38,cumulativeNativeIds:75,historicalFailuresPreserved:true,previousPairMetadataOnly:true,nativeProofAdmissionPending:true,all75FreshCanonicalReadbacksRequired:true,nativeCloudCalls:0,paidSubmissions:0,runtimeAuthorized:false,selected:after.newEligibleKeys,retryBuildIds:after.retryBuildIds,submissionBudget:2,deferredKeys:36,onlyFiveReviewedFieldsChanged:true,engineVersion:'7.6.5',engineCulture:'en-IN',executorCommit:after.executorCommit,executorConfigDigest:after.executorConfigDigest,control:{path:__filename,sha256:sha(__filename),maxOldSpaceMiB:64,peakRssBytes:process.resourceUsage().maxRSS*1024},inputs:[old,status,terminal,config,after.original.run.path,after.original.manifest.path,after.validator.path,after.currentSigningConfig.path,controller,engine].map(ref),historyFiles,history:history.map(j=>({key:j.key,id:j.id,recordSHA256:crypto.createHash('sha256').update(JSON.stringify(j.record)).digest('hex'),signingConfigDigest:j.signingConfigDigest}))};
const output=path.join(dir,'retained-signing-nextpair-20261007-custody05.json');fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({passed:true,custodyPath:output,sha256:sha(output),originalJobs:38,cumulativeNativeIds:75,selected:after.newEligibleKeys,nativeCloudCalls:0,peakRssBytes:receipt.control.peakRssBytes}));
