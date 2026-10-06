const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base=__dirname,root='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const pin=p=>({path:p,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});
const git=args=>cp.execFileSync('git',['-C',root,...args],{encoding:'utf8'});
const head=git(['rev-parse','HEAD']).trim();assert.equal(head,'48491b3c6b1c7c9dbbf281096729d4cbc3eb7a8b');
const paths=['docker/tailscale-operator/Dockerfile','docker/tailscale-proxy/Dockerfile','tools/deploy/derived-support-route.test.mjs','tools/deploy/signing-validator-native-20261006.cjs','tools/deploy/signing-validator-authenticated-20261006.ps1'];
for(const key of ['tailscale-operator','tailscale-proxy']) {
  const rel='docker/'+key+'/Dockerfile',prior=git(['show',head+':'+rel]),current=fs.readFileSync(path.join(root,rel),'utf8');
  assert.equal(current,prior.replace('apk upgrade --no-cache libcrypto3=3.5.9-r0 libssl3=3.5.9-r0','apk add --upgrade --no-cache libcrypto3=3.5.9-r0 libssl3=3.5.9-r0'));
}
const config=pin(path.join(root,'cloudbuild.sign-image.yaml'));
assert.equal(config.sha256,crypto.createHash('sha256').update(git(['show',head+':cloudbuild.sign-image.yaml'])).digest('hex'));
const core=pin(path.join(root,'tools/deploy/signing-validator-native-20261006.cjs'));
assert.equal(core.sha256,'698363a891ac0f49161df9863ef1f6b071671bd52aef33274a0df60166aae925');
assert(fs.readFileSync(path.join(root,'tools/deploy/signing-validator-authenticated-20261006.ps1'),'utf8').includes(core.sha256));
git(['diff','--check','--',...paths]);
const patchPath=path.join(base,'tailscale-derived-apk-command-fix-20261006.patch');
fs.writeFileSync(patchPath,git(['diff','--no-ext-diff','--',...paths]),{flag:'wx'});
const compatibilityPath=path.join(base,'tailscale-derived-signing-compatibility-executed02-20261006.json'),compatibility=JSON.parse(fs.readFileSync(compatibilityPath));
assert.equal(compatibility.currentValidatorSHA256,core.sha256);assert.equal(compatibility.actualEligibleProofCount,14);assert.equal(compatibility.authenticatedObjectCount,42);
const packet={kind:'actual-apk-version-constraint-command-fix',rootReviewed:false,sourceHead:head,failedActualCloudBuildId:'0bd2869b-d81c-42b0-9724-770b6763e8f0',failedActualCapture:pin(path.join(base,'tailscale-derived-actual-build-failure-20261006.json')),firstCondition:'apk-tools2.14.10 upgrade matches literal package names; constrained names were not found after successful index fetch.',correctedCommand:'apk add --upgrade --no-cache libcrypto3=3.5.9-r0 libssl3=3.5.9-r0',officialEvidence:[{url:'https://raw.githubusercontent.com/alpinelinux/apk-tools/v2.14.10/doc/apk-add.8.scd',supports:'add accepts constraints; --upgrade upgrades selected packages/dependencies'},{url:'https://raw.githubusercontent.com/alpinelinux/apk-tools/v2.14.10/src/app_upgrade.c',supports:'upgrade passes listed arguments to matching package names and emits exact captured not-found errors'}],exactDiff:pin(patchPath),changedSourceFiles:paths.map(rel=>pin(path.join(root,rel))),sourceFileCount:5,dockerfileChangesOnlyCommand:true,unrelatedPackagesComparisonPreserved:true,basePinsAndApplicationBinaryHashesPreserved:true,runtimeConfigurationInheritancePreserved:true,signingConfigAndPolicyUnchanged:config,focusedTests:{passed:4,failed:0,command:'node --max-old-space-size=128 --test --test-concurrency=1 tools/deploy/derived-support-route.test.mjs'},wrapperParserErrors:0,wrapperCorePinExact:true,diffCheckPassed:true,legacyCompatibility:pin(compatibilityPath),legacyActualEligible:14,legacyAuthenticatedObjects:42,admittedExecutionReuses:0,newCompatibilityRootReviewRequired:true,originalFailedBuildPreserved:true,actualCorrectedApkExecutionNotYetProven:true,paidRetry:0,dockerRuns:0,cloudSubmissions:0,storageMutations:0,commits:0,pushes:0,deployments:0};
const out=path.join(base,'tailscale-derived-apk-command-fix-review-20261006.json');fs.writeFileSync(out,JSON.stringify(packet,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({review:pin(out),patch:pin(patchPath),legacyCompatibility:pin(compatibilityPath),sourceFiles:5}));
