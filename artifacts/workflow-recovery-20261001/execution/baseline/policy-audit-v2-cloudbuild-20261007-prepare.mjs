import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const repo='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2';
const source='74c8fa70f34f6bb5fd96482674dea30d91890846';
const out=path.dirname(fileURLToPath(import.meta.url)), prefix='policy-audit-v2-cloudbuild-20261007-';
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const pin=file=>({path:file,sha256:sha(file)});
const write=(name,value)=>{const file=path.join(out,prefix+name),data=typeof value==='string'?value:JSON.stringify(value,null,2)+'\n';if(fs.existsSync(file))assert.equal(fs.readFileSync(file,'utf8'),data,'frozen preparation changed');else fs.writeFileSync(file,data,{flag:'wx'});return pin(file);};
const git=args=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:4*1024*1024}).trim();
assert.equal(git(['rev-parse','HEAD']),source);assert.equal(git(['status','--porcelain=v1','--untracked-files=all']),'');
const checkoutBranch=git(['branch','--show-current']);assert.equal(checkoutBranch,'codex/acceptance-integration');
assert.equal(git(['remote','get-url','origin']),'https://github.com/accumenbridge/veyviz-mobile-app-v2.git');
git(['merge-base','--is-ancestor',source,'origin/codex/release-v2']);
const yaml=createRequire(repo+'/package.json')('js-yaml');
const planner=repo+'/tools/deploy/compute-image-build-set.mjs';
const {narrowCloudBuildConfig,deriveImageInputsFromRepo}=await import(pathToFileURL(planner));
const original=yaml.load(fs.readFileSync(repo+'/cloudbuild.images.yaml','utf8'));
const selection={build:['policy-audit-service'],target:source,reason:'Root-authorized replacement of demonstrated invalid audit chain image; independent single-image build, no retained-image rebuild or signing.'};
const narrowed=narrowCloudBuildConfig(original,selection);assert(narrowed.valid,narrowed.issues.join(';'));
assert.deepEqual(narrowed.config.steps.map(row=>row.id),['verify-release-provenance','buildx-init','policy-audit-service']);
assert.equal(narrowed.config.images.length,1);
for(const step of narrowed.config.steps)assert.deepEqual(step,original.steps.find(row=>row.id===step.id));
const config=write('policy-only.yaml',yaml.dump(narrowed.config,{lineWidth:-1,noRefs:true}));
const canonicalInputs=deriveImageInputsFromRepo().manifest;
const inputRow=canonicalInputs.images?.['policy-audit-service'] ?? canonicalInputs['policy-audit-service'];
assert(inputRow,'canonical policy-audit input manifest required');
const sourceTree=git(['rev-parse',source+'^{tree}']);
const ownedFiles=['policy-audit-chain-integrity.ts','policy-audit-runtime.service.ts','policy-audit-chain-integrity.spec.ts','policy-audit-runtime.service.spec.ts','policy-audit-jsonb.integration.spec.ts'].map(name=>pin(repo+'/services/policy-audit/src/'+name));
for(const file of ownedFiles){const raw=fs.readFileSync(file.path,'utf8');assert(!/-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}/.test(raw),'source secret-pattern check');}
const origin=repo+'/artifacts/deploy/veyviz-staging-greenfield/acceptance-d16ff265d-20261006-builds03/cloudbuild-first-party.json';
const native=JSON.parse(fs.readFileSync(origin));assert.equal(native.status,'SUCCESS');assert.equal(native.id,'5b33a6d3-3abb-487d-8d57-d1784a259e9e');
const oldAudit=native.results.images.find(row=>row.name.includes('/policy-audit-service:'));assert.equal(oldAudit.digest,'sha256:ce6750a050e583b424d911a4870a5254e48b09bf1014df6494baed6dc4276dfd');
let collector=fs.readFileSync(path.join(out,'gateway-only-config-collect-20261007.ps1'),'utf8');
for(const [a,b] of [
 ['C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2',repo],
 ['acceptance-gateway-c0724751-20261007-build01','acceptance-policy-audit-v2-74c8fa70f-20261007-build01'],
 ["'api-gateway'","'policy-audit-service'"],
 ['c0724751e5d71525a975236b94ef3068bd161ffc',source],
 ['gateway-only-candidate-config-c0724751-20261007.json',prefix+'config.json'],
 ['gateway-only-build-admission-DRAFT-20261007.json',prefix+'DRAFT.json'],
 ['gateway-only-build-admission-PREPARED-20261007.json',prefix+'PREPARED.json'],
 [" -or @($taskConfig.files).Count -ne 123",''],
 ['root review of source, executor and packet; fresh native origin/26 registry verification execute before submission','root review of single-policy submission; authenticated target/source/config guards required; no retained signing repetition'],
 ["function Write-New($Path,$Value){$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 100)+\"`n\");$stream=", "function Write-New($Path,$Value){$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 100)+\"`n\");if(Test-Path -LiteralPath $Path){if([Convert]::ToBase64String([IO.File]::ReadAllBytes($Path)) -cne [Convert]::ToBase64String($bytes)){throw 'frozen collection changed'};return};$stream="],
 ]){assert(collector.includes(a),'existing canonical collector anchor missing');collector=collector.split(a).join(b);}
const collectorPin=write('collect.ps1',collector);
const packet={schemaVersion:1,rootExecutorAdmissionPending:true,scope:'one policy-audit-service Cloud Build; no retained image rebuild, signing, Terraform mutation, or rollout',
 sourceCommit:source,sourceTree,repoRoot:repo,checkoutBranch,publishedBranch:'codex/release-v2',project:'veyviz-staging',projectNumber:'687844045024',region:'asia-south1',
 repositoryResource:'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2',
 registry:'asia-south1-docker.pkg.dev/veyviz-staging/veyviz',serviceAccount:'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com',
 ExpectedBuildImages:'policy-audit-service',runId:'acceptance-policy-audit-v2-74c8fa70f-20261007-build01',config,canonicalPlanner:pin(planner),committedCloudBuild:pin(repo+'/cloudbuild.images.yaml'),dedicatedServiceCloudBuild:pin(repo+'/cloudbuild.policy-audit-service.yaml'),
 canonicalInputManifest:pin(repo+'/tools/deploy/image-input-manifest.json'),canonicalOrchestrator:pin(repo+'/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'),canonicalWrapper:pin(repo+'/tools/deploy/invoke-veyviz-staging-deploy.ps1'),
 collector:collectorPin,sourcePins:ownedFiles,releaseConfig:null,oldCandidate:{imageRef:oldAudit.name.replace(/:[^/]+$/,'')+'@'+oldAudit.digest,nativeOrigin:pin(origin)},
 sourceArchiveCustody:{mode:'connected-repository exact revision; Google creates source archive, no local upload',localSourceArchiveCreated:false,sourceTree,sourceUntrackedExcluded:true,
  gcloudIgnore:pin(repo+'/.gcloudignore'),dockerIgnore:pin(repo+'/.dockerignore'),gcloudIgnoreAppliedToConnectedFetch:false,dockerContextExcluded:['artifacts','backups','logs','context','node_modules','**/dist','.archex','.tokensave','.claude','.codex','.env*'],canonicalPolicyInput:inputRow},
 preSubmitChecks:['Exact reviewed packet/config/helper hashes','Clean release checkout and pushed exact commit/source tree','Inherited staging credential and authenticated project mapping','Canonical release service account/source staging outputs','Only three unchanged canonical steps and one image','Fresh exclusive root submission gate; immutable attempt directory absent','Capture native build ID once; never retry unknown submission outcome'],
 proof:{sourceFixed:true,pureTestsPassed:7,realPostgresPassed:1,noEmitPassed:true,oldVerifierCannotVerifyV2:true,legacyInvalidRemainsInvalid:true},
 effects:{cloudCalls:0,buildSubmissions:0,sourceEdits:0,retainedSigningSubmissions:0,deployments:0},familyAccepted:false,blockingInput:'root review of single-policy submission; authenticated target/source/config guards required; no retained signing repetition',
 buildGateCustody:[pin(path.join(out,'retained-signing-nextpair-20261007-ROOT-ADMITTED05.json')),pin(repo+'/artifacts/deploy/veyviz-staging-greenfield/acceptance-d16ff265d-20261006-builds03/image-signing-summary.json'),pin(repo+'/artifacts/deploy/veyviz-staging-greenfield/acceptance-d16ff265d-20261006-builds03/image-signing-manifest.json'),pin(path.join(out,'legal-effective38-20261007-validation02.json')),pin(path.join(out,'legal-effective38-20261007-merger-preview.json')),pin(path.join(out,'policy-audit-v2-real-pg-actual01-20261007.json')),pin(path.join(out,'policy-audit-v2-owned-schema-closure-20261007.json'))]};
console.log(JSON.stringify(write('DRAFT.json',packet)));
