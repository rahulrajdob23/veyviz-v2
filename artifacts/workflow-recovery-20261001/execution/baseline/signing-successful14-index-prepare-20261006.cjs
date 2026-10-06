// Local immutable custody packaging; no authentication calls, proof reevaluation or admission.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{isDeepStrictEqual:same}=require('node:util');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p,'utf8')),pin=p=>({path:p,sha256:hash(p)});
const [nextPath,nextSHA,prefix]=process.argv.slice(2);
assert(/^[a-f0-9]{64}$/.test(nextSHA||'')&&/^[A-Za-z0-9_-]+$/.test(prefix||''));assert.equal(hash(nextPath),nextSHA);
const sourcePath='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2/artifacts/deploy/veyviz-staging-greenfield/customer-native-44d8dfb14df7-20261004-prep01/image-signing-builds/continuations/native-three-20261006-attempt02/admission.json';
const diagnosisPath=path.join(__dirname,'signing-attempt02-saved-diagnosis-actual-20261006.json');assert.equal(hash(diagnosisPath),'0112c5c449d25bc2052459f2446cae378e30b8715b47d1a54c4b495d47da46a6');
const prior=read(sourcePath),next=read(nextPath),d=read(diagnosisPath),expected=structuredClone(prior);
expected.executorCommit=next.executorCommit;expected.executorConfigDigest=next.executorConfigDigest;expected.validator.sha256=next.validator.sha256;
if(!expected.acceptedSigningConfigDigests.includes(next.executorConfigDigest)) expected.acceptedSigningConfigDigests.push(next.executorConfigDigest);
assert(same(expected,next),'only executor commit/config, wrapper SHA and exact appended executor digest may advance');assert.equal(hash(next.validator.path),next.validator.sha256);
const nativeBuilds=prior.jobs.map(j=>({...pin(path.join(path.dirname(sourcePath),`${j.key}.${j.id}.describe.json`)),key:j.key,id:j.id}));
const retainedProofs=d.savedCoreProofs.map(p=>{
 assert.equal(hash(p.request.path),p.request.sha256);assert.equal(hash(p.result.path),p.result.sha256);
 const q=read(p.request.path),r=read(p.result.path);assert(same(q.continuation,prior),'saved request admission changed');assert.equal(r.valid,true);assert.equal(q.job.id,p.buildId);assert.equal(r.proof.buildId,p.buildId);
 return {key:p.key,id:p.buildId,request:p.request,result:p.result,build:pin(q.buildPath),origin:pin(q.originPath),project:pin(q.projectPath),objects:q.objects.map(o=>({uri:o.uri,metadata:pin(o.metadataPath),content:pin(o.contentPath)}))};
});
assert.equal(retainedProofs.length,14);assert.equal(new Set(retainedProofs.map(x=>x.id)).size,14);
const index={schema:2,kind:'authenticated-successful14',originalRecords:38,originalSubmittedIds:15,sourceContinuation:pin(sourcePath),actualDiagnosis:pin(diagnosisPath),continuationDelta:{executorCommit:next.executorCommit,executorConfigDigest:next.executorConfigDigest,validatorSha256:next.validator.sha256},authenticatedProject:retainedProofs[0].project,nativeBuilds,retainedProofs};
const out=path.join(__dirname,prefix+'.json');fs.writeFileSync(out,JSON.stringify(index,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({index:pin(out),nextContinuation:pin(nextPath),custodyPackagedOnly:true,currentCoreRevalidationStillRequired:true,remoteCalls:0}));
