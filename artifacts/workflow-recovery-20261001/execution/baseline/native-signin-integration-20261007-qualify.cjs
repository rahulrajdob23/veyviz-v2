'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const repo='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2',execution=path.resolve(__dirname,'..'),prefix=path.join(__dirname,'native-signin-integration-20261007-');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),pin=file=>({path:file,sha256:sha(fs.readFileSync(file))});
function git(args){const r=spawnSync('git',args,{cwd:repo,windowsHide:true,maxBuffer:16*1024*1024});if(r.error)throw r.error;return r;}
function text(args){const r=git(args);assert.equal(r.status,0,'exact_readonly_git_succeeded');return r.stdout.toString('utf8').trim();}
const refs={published:'3193425e415ba03ce0e83fc8248ac70d9fac0e03',release:'74c8fa70f34f6bb5fd96482674dea30d91890846',D16:'d16ff265daa5317733ec487808b2bea3f306296e'},six='9cba1d0b156bc61de4ac41c641f19fac3eb3b5b9',two='67885b8f3d33d7762a4c85ec07b0dfe820c724f9',guard='44d8dfb14df7323319e93c528d8ca0af7bd1e4ae';
assert.equal(text(['rev-parse','origin/codex/customer-native-signin']),refs.published);assert.equal(text(['rev-parse','origin/codex/release-v2']),refs.release);assert.equal(text(['rev-parse','HEAD']),refs.release);assert.equal(text(['status','--porcelain','--untracked-files=no']),'','tracked_integration_clean');
const files=[
 'services/tenancy/src/iam-identity-provisioner.ts','services/tenancy/src/iam-identity-provisioner.spec.ts',
 'services/iam/src/tenant-client-reconcile.main.ts','services/iam/src/tenant-client-reconcile.main.spec.ts',
 'deploy/helm/veyviz-hub/templates/tenant-client-reconcile-job.yaml','deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
 'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml','deploy/k8s/base/platform-core/tenancy/deployment.yaml'];
const ancestor=[];for(const commit of [six,two,guard])for(const [target,ref] of Object.entries(refs)){const r=git(['merge-base','--is-ancestor',commit,ref]);assert([0,1].includes(r.status));ancestor.push({commit,target,ref,ancestor:r.status===0,nativeGitExitCode:r.status});}
assert(ancestor.every(x=>x.ancestor),'reviewed_commits_already_ancestors');
const predicates={
 [files[0]]:["nativeCredentialLoginEnabled: process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED === 'true'"],
 [files[1]]:['MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED','nativeCredentialLoginEnabled'],
 [files[2]]:["env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED === 'true' || nativeEnabled.has(tenantId)","value === 'master' || value === env.PLATFORM_OPERATOR_REALM?.trim()"],
 [files[3]]:['MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED','PLATFORM_OPERATOR_REALM'],
 [files[4]]:['MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED','PLATFORM_OPERATOR_REALM','MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS'],
 [files[5]]:['- name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED','(.Values.mobileApi.nativeCredentialLoginEnabled | default false)'],
 [files[6]]:['- name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED','(.Values.mobileApi.nativeCredentialLoginEnabled | default false)'],
 [files[7]]:['- name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED']};
const comparisons=files.map(file=>{const blobs={};for(const [name,ref] of Object.entries(refs)){const r=git(['cat-file','blob',ref+':'+file]);assert.equal(r.status,0);const value=r.stdout.toString('utf8');const checks=predicates[file].map(valueExpected=>({predicate:valueExpected,present:value.includes(valueExpected)}));assert(checks.every(x=>x.present),'native_fix_still_present');blobs[name]={gitBlob:text(['rev-parse',ref+':'+file]),sha256:sha(r.stdout),bytes:r.stdout.length,checks};}return {file,...blobs,releaseByteEqualPublished:blobs.release.sha256===blobs.published.sha256,D16ByteEqualPublished:blobs.D16.sha256===blobs.published.sha256,releaseByteEqualD16:blobs.release.sha256===blobs.D16.sha256,nativeFixPresentInAll:true};});
const numstat=text(['diff','--numstat',refs.published,refs.release,'--',...files]);
const proofs=[];for(const relative of [
 'native-device/native-policy-review-worktree.json','native-device/customer-native-manifest-publication.json','native-device/customer-native-source-followup-readiness.json',
 'native-device/customer-native-policy-render-check.json','native-device/customer-native-canonical-render-check.json',
 'baseline/customer-native-policy-keycloak-2026-10-06T08-01-41.327Z-e9f1312e-9ead-4cd3-a597-8464ea8f81a8.json',
 'baseline/customer-native-policy-keycloak-cold-2026-10-06T08-01-58.318Z-e9f1312e-9ead-4cd3-a597-8464ea8f81a8.json',
 'baseline/customer-native-policy-keycloak-2026-10-06T20-11-43.584Z-9c798acf-145b-4528-b9c4-e2c39284d0f8.json',
 'baseline/customer-native-policy-keycloak-cold-2026-10-06T20-11-51.659Z-9c798acf-145b-4528-b9c4-e2c39284d0f8.json']){const proofFile=path.join(execution,relative),dto=JSON.parse(fs.readFileSync(proofFile));proofs.push({...pin(proofFile),status:dto.status??dto.phase??null,keycloakVersion:dto.keycloakVersion??null,checks:Array.isArray(dto.checks)?dto.checks.length:null,limits:dto.limits??null,proofClass:relative.includes('keycloak-')?'actual local native component, not staging/native installed workflow':relative.includes('render')?'historical render/source component, not deployment':'historical source/publication custody'});}
const focused=text(['show','--format=','--name-only',six]).split('\n');assert.equal(focused.length,6);const manifests=text(['show','--format=','--name-only',two]).split('\n');assert.equal(manifests.length,2);assert.deepEqual([...focused,...manifests].sort(),files.toSorted());
const result={kind:'readonly-native-signin-already-integrated-source-qualification',refs,commits:{reviewedSix:six,manifestPropagationTwo:two,optionalBuildSetGuard:guard},trackedIntegrationClean:true,ancestry:ancestor,files:comparisons,eightFileDiffNumstatPublishedToRelease:numstat,allNativeFixPredicatesPresent:true,wholePublishedFilesByteEqualRelease:comparisons.every(x=>x.releaseByteEqualPublished),releaseD16FileEquality:comparisons.every(x=>x.releaseByteEqualD16),missingNativeSigninChanges:[],affectedImagesIfAbsent:['iam-service','tenancy-service'],newImagesRequiredForTheseEightChanges:[],mergeRequired:false,smallestMergeCommand:'None. Both reviewed native-signin commits and optional guard are ancestors of release74 and D16. Do not merge the older published branch or replace evolved release files.',reusedProofs:proofs,remaining:'Existing source integration does not establish deployed IAM/Tenancy digests, deployed native policy propagation, tenant client convergence or installed human sign-in. Read-only staging/native candidate binding is the next distinction; invalid_client remains open.',cloudCalls:0,paidJobs:0,newTests:0,deviceAttempts:0,configMutations:0,sourceEdits:0,indexEdits:0};
fs.writeFileSync(prefix+'qualification.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
fs.writeFileSync(prefix+'eight-file-diff.numstat',numstat+'\n',{flag:'wx'});
console.log(JSON.stringify({report:pin(prefix+'qualification.json'),alreadyIntegrated:true,missingFiles:0,newImagesRequired:[],comparisons:comparisons.map(x=>({file:x.file,releaseByteEqualPublished:x.releaseByteEqualPublished,releaseByteEqualD16:x.releaseByteEqualD16}))}));
