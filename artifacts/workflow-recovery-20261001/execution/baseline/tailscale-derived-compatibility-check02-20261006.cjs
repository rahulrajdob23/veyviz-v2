const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),vm=require('node:vm'),assert=require('node:assert/strict');
const root='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2',base=__dirname;
const reqRoot=path.join(root,'tools/deploy'),{createRequire}=require('node:module'),req=createRequire(path.join(reqRoot,'signing-validator-native-20261006.cjs')),yaml=req('js-yaml');
const core=req('./signing-validator-native-20261006.cjs'),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),pin=p=>({path:p,sha256:hash(fs.readFileSync(p))});
const configPath=path.join(root,'cloudbuild.sign-image.yaml'),currentText=fs.readFileSync(configPath,'utf8'),current=yaml.load(currentText);
const originalText=cp.execFileSync('git',['-C',root,'show','44d8dfb14df7323319e93c528d8ca0af7bd1e4ae:cloudbuild.sign-image.yaml'],{encoding:'utf8'}),original=yaml.load(originalText);
const previousText=cp.execFileSync('git',['-C',root,'show','cdb8f65c322f873c1ed7702c75275354466de82a:cloudbuild.sign-image.yaml'],{encoding:'utf8'}),previous=yaml.load(previousText);
assert.equal(hash(originalText),'ed3ee9cbedb073ade92c4d0106976d4fd508d8fbd3a1f99060770663262c8cf4');
assert.equal(hash(previousText),'4089251ae25816a8ab51de11e16df4b9edd32d7576aeb312c0faf4b656990ad7');
const previousPath=path.join(root,'artifacts/deploy/tailscale-derived-compatibility-20261006/previous-signing-config.yaml');
fs.mkdirSync(path.dirname(previousPath),{recursive:true});
if(!fs.existsSync(previousPath))fs.writeFileSync(previousPath,previousText,{flag:'wx'});
assert.equal(pin(previousPath).sha256,hash(previousText));
const program=(config,id)=>config.steps.find(s=>s.id===id).args[1];
const FixedDate=class extends Date {constructor(...args){super(...(args.length?args:['2026-10-06T06:00:00.000Z']));}static now(){return Date.parse('2026-10-06T06:00:00.000Z');}};
function execute(code,args){let output;vm.runInNewContext(code,{require:n=>{assert.equal(n,'node:fs');return {writeFileSync:(_p,data)=>{output=data;}};},process:{argv:['node',...args],env:{}},Date:FixedDate,console:{log:()=>{}},Buffer},{timeout:1000});assert.equal(typeof output,'string');return output;}
const receiptPath=path.join(base,'signing-validator-readback-20261006T052743160Z-78a7a553c45b4f5a992e58b99e6e5d2b/report.json');
assert.equal(pin(receiptPath).sha256,'9ca52e62c2ef013d959aae1aae525ec323ca261b954971fcb47a5c6bf6b9108b');
const receipt=JSON.parse(fs.readFileSync(receiptPath));let proofs=0,objects=0;const results=[];
for(const row of receipt.results.filter(r=>r.nativeProofEligible)) {
  const requestPath=row.retainedProof?row.retainedProof.path.replace('.result.json','.request.json'):path.join(path.dirname(receiptPath),row.key+'.proof.request.json');
  const request=JSON.parse(fs.readFileSync(requestPath));
  request.continuation.currentSigningConfig=pin(previousPath);request.continuation.currentSecurityPolicy=pin(previousPath);
  const prior=core.evaluate(request);
  request.continuation.currentSigningConfig=pin(configPath);request.continuation.currentSecurityPolicy=pin(configPath);
  const after=core.evaluate(request);assert.equal(after.blocker,'root_reviewed_integrated_executor_admission_required');assert.equal(after.admittedReuse,false);
  const a=structuredClone(prior.verifiedNativeConditions),b=structuredClone(after.verifiedNativeConditions);delete a.currentPolicySHA256;delete b.currentPolicySHA256;assert.deepEqual(a,b);
  const r=request.job.record,policyArgs=[r.classification,r.imageRef,'policy'];
  assert.equal(execute(program(original,'write-vulnerability-policy'),policyArgs),execute(program(current,'write-vulnerability-policy'),policyArgs));
  const provenanceArgs=[r.imageRef,'provenance','veyviz-staging','asia-south1',request.continuation.sourceUri,r.sourceRevision||request.continuation.originalSourceCommit,r.originBuildId,r.classification,r.mirroredSource];
  assert.equal(execute(program(original,'generate-provenance-predicate'),provenanceArgs),execute(program(current,'generate-provenance-predicate'),[...provenanceArgs,'NONE','NONE']));
  assert.equal(execute(program(previous,'generate-provenance-predicate'),provenanceArgs),execute(program(current,'generate-provenance-predicate'),[...provenanceArgs,'NONE','NONE']));
  proofs++;objects+=request.objects.length;results.push({key:row.key,originalBuildId:row.id,originalSigningConfigDigest:after.verifiedNativeConditions.signingConfigDigest,eligible:true,objectCount:request.objects.length,currentDatabaseExpiresAt:after.verifiedNativeConditions.security.expiresAt});
}
assert.equal(proofs,14);assert.equal(objects,42);
const protectedIds=['generate-image-sbom','scan-image-vulnerabilities','cosign-sign','cosign-attest-sbom','cosign-attest-provenance','cosign-verify','cosign-verify-sbom-attestation','cosign-verify-provenance-attestation','export-release-evidence','export-provenance-evidence','export-vulnerability-evidence'];
for(const id of protectedIds){const a=original.steps.find(s=>s.id===id),b=current.steps.find(s=>s.id===id);assert(a&&b,id);assert.deepEqual(a,b,id);}
for(const classification of ['first-party','mirrored-support'])for(const key of ['keycloak','mongodb','kubectl','web']){const args=[classification,'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+key+'@sha256:'+'a'.repeat(64),'policy'];assert.equal(execute(program(previous,'write-vulnerability-policy'),args),execute(program(current,'write-vulnerability-policy'),args));}
const derivedRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/tailscale-proxy@sha256:'+'d'.repeat(64),baseRef='docker.io/tailscale/tailscale:v1.102.4@sha256:9482efa70e5e37180a74ad17e01fb0a43ec4b629cdde1a28a9fb79597bca63e2',originConfig='sha256:'+'e'.repeat(64);
const args=[derivedRef,'provenance','veyviz-staging','asia-south1','https://github.com/accumenbridge/veyviz-mobile-app-v2.git','f'.repeat(40),'derived-id','derived-support','NONE',baseRef,originConfig];
const derived=JSON.parse(execute(program(current,'generate-provenance-predicate'),args));assert.equal(derived.invocation.parameters.baseImageRef,baseRef);assert.equal(derived.materials.length,4);assert.equal(derived.materials[2].digest.sha256,baseRef.split('@sha256:')[1]);assert.equal(derived.materials[3].digest.sha256,'e'.repeat(64));
assert.throws(()=>execute(program(current,'generate-provenance-predicate'),args.slice(0,9)));
for(const key of ['mongodb','kubectl','keycloak'])assert.equal(execute(program(current,'write-vulnerability-policy'),['derived-support','registry/'+key+'@sha256:'+'a'.repeat(64),'policy']),'# generated by cloudbuild.sign-image.yaml\nonly-fixed: true\nignore: []\n');
const review={schema:1,kind:'executed-derived-signing-legacy-compatibility',rootReviewed:false,passed:true,originalSigningConfigSHA256:hash(originalText),previousSigningConfigSHA256:hash(previousText),currentSigningConfigSHA256:hash(currentText),currentValidatorSHA256:pin(path.join(reqRoot,'signing-validator-native-20261006.cjs')).sha256,authenticatedCompleted14ReceiptSHA256:pin(receiptPath).sha256,actualEligibleProofCount:proofs,authenticatedObjectCount:objects,legacyPolicyProgramsEquivalent:true,legacyProvenanceProgramsEquivalent:true,scannerExportKmsStepsUnchanged:true,unchangedLegacyPolicyComparedAtPreviousExecutor:true,derivedBaseMaterialsExecuted:true,missingDerivedBaseRefused:true,derivedInheritedExceptions:0,eligibilityRecheckedAtUtc:new Date().toISOString(),originalSignaturesNotRelabeled:true,provenanceBuildIdOmissionPreserved:true,admittedExecutionReuses:0,rootExecutorAdmissionPending:true,remoteCalls:0,newCloudJobs:0,storageMutations:0,results};
const out=path.join(base,'tailscale-derived-signing-compatibility-executed02-20261006.json');fs.writeFileSync(out,JSON.stringify(review,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({receipt:pin(out),eligible:14,objects:42,remoteCalls:0}));
