'use strict';
// Qualifies retained transport bytes only. A fresh authenticated gate remains mandatory.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), assert=require('node:assert/strict');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const pin=p=>({path:p,sha256:hash(p)}), read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const verify=p=>{assert.equal(hash(p.path),p.sha256);return read(p.path);};
// Native serializers may trim fractional-second zeroes; retain every significant digit.
const normalize=v=>Array.isArray(v)?v.map(normalize):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,normalize(v[k])])):typeof v==='string'?v.replace(/(T\d{2}:\d{2}:\d{2}\.\d*?[1-9])0+Z$/,'$1Z').replace(/(T\d{2}:\d{2}:\d{2})\.0+Z$/,'$1Z'):v;
const sameCapture=(a,b)=>JSON.stringify(normalize(a))===JSON.stringify(normalize(b));
const stem=path.join(__dirname,'full38-admission-after-history-fix-20261007-');
const closurePath=stem+'iam-four-authenticated-full38-closure01.json';
assert.equal(hash(closurePath),'419e50af92b278c6591bc3b905c33297573a66e6b4b2af66e7c6d0d485290962');
const closure=read(closurePath), result=verify(closure.actualFinalResult), ready=verify(closure.rootReadyCommand);
assert.equal(closure.admissionPassed,true);assert.equal(closure.selectedProofsPassed,38);
assert.equal(result.completed,true);assert.equal(result.failure,null);assert.equal(result.selectedProofsPassed,38);
assert.deepEqual(result.request,ready.packet);assert.deepEqual(closure.packet,ready.packet);
const continuation=verify(closure.packet), plan=verify(closure.selectedPlan);
assert.equal(new Set(closure.verifiedReports.map(r=>r.jobId)).size,38);
const entries=[];let objects=0;
for(const row of closure.verifiedReports){
 const selected=plan.selected.find(s=>s.key===row.key);assert(selected);assert.equal(selected.job.id,row.jobId);
 const terminal=result.selectedProofs.find(s=>s.key===row.key);assert(terminal);assert.deepEqual(terminal.report,row.report);
 const report=verify(row.report), r=report.results[0], proof=r.proof;
 assert.equal(report.schema,1);assert.equal(report.mode,'Proof');assert.equal(report.authenticatedReadOnly,true);assert.equal(report.allAdmitted,true);assert.equal(report.results.length,1);
 for(const field of ['cloudSubmissions','remoteObjectWrites','permissionsChanges','deployments'])assert.equal(report[field],0);
 assert.equal(r.nativeStatus,'SUCCESS');assert.equal(r.admitted,true);assert.equal(r.nativeProofEligible,true);assert.equal(r.id,row.jobId);assert.equal(r.key,row.key);
 assert.deepEqual(proof.objects,row.objects);assert.equal(proof.security.nativeBuildId,row.jobId);assert.equal(proof.kmsVerification.nativeBuildId,row.jobId);assert.equal(proof.kmsVerification.atBuildTime,true);
 assert.equal(proof.imageRef,selected.job.record.imageRef);assert.equal(proof.originBuildId,selected.job.record.originBuildId);assert.equal(proof.security.criticalActive,0);
 assert(Date.parse(proof.security.expiresAt)>Date.now());assert.equal(proof.currentPolicySHA256,continuation.currentSecurityPolicy.sha256);
 const requestPath=path.join(path.dirname(row.report.path),row.key+'.proof.request.json'), request=read(requestPath);
 assert.equal(request.mode,'Proof');assert.deepEqual(request.job,selected.job);assert.deepEqual(request.continuation,continuation);
 const build=verify(selected.build), origin=verify(selected.origin);assert.equal(build.id,row.jobId);assert.equal(build.status,'SUCCESS');assert.equal(origin.id,proof.originBuildId);assert.equal(origin.status,'SUCCESS');
 assert(sameCapture(read(request.buildPath),build),'retained native build changed beyond timestamp serialization');assert(sameCapture(read(request.originPath),origin),'retained native origin changed beyond timestamp serialization');assert.equal(request.objects.length,3);
 for(const object of request.objects){
  const authenticated=proof.objects.find(o=>o.uri===object.uri), expected=selected.objects.find(o=>o.uri===object.uri);assert(authenticated);assert(expected);
  for(const field of ['uri','generation','sha256','md5']){assert.equal(object[field],authenticated[field]);assert.equal(object[field],expected[field]);}
  const bytes=fs.readFileSync(object.contentPath);assert.equal(hash(object.contentPath),authenticated.sha256);assert.equal(crypto.createHash('md5').update(bytes).digest('base64'),authenticated.md5);objects++;
 }
 entries.push({key:row.key,id:row.jobId,request:pin(requestPath),report:row.report});
}
assert.equal(entries.length,38);assert.equal(objects,114);
const out=path.join(__dirname,'original-authenticated-byte-receipts-ROOT-20261007.actual.json');
fs.writeFileSync(out,JSON.stringify({kind:'ROOT-qualified-original-authenticated-transport-byte-custody',originalClosure:pin(closurePath),originalNativeResult:closure.actualFinalResult,qualified:true,entries,objects,freshAuthenticationRequired:true,cachedAdmissionAllowed:false,cloudCalls:0,owners:0,verifiedUtc:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({receipt:pin(out),qualifiedOriginalJobs:entries.length,qualifiedBytes:objects,freshAuthenticationRequired:true,cloudCalls:0}));
