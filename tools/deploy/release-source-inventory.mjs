import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Source-only custody: runtime effect authority remains in each typed component resolver.
export const RELEASE_APPLICATION_SOURCE = '5d2d6d48629fece7b465a2b8458f86c935b5d3c0';
export const releaseIntegrationControlFiles = Object.freeze([
  "cloudbuild.staging-runtime-controls.yaml",
  "cloudbuild.staging-runtime.yaml",
  "deploy/helm/veyviz-hub/files/reports-seccomp-installer.cjs",
  "deploy/helm/veyviz-hub/files/reports-seccomp.json",
  "deploy/helm/veyviz-hub/templates/_helpers.tpl",
  "deploy/helm/veyviz-hub/templates/forensics-ai-notice-network-policy.yaml",
  "deploy/helm/veyviz-hub/templates/forensics-dependency-facade.yaml",
  "deploy/helm/veyviz-hub/templates/mongodb.yaml",
  "deploy/helm/veyviz-hub/templates/recordings-topology-network-policy.yaml",
  "deploy/helm/veyviz-hub/templates/reports-seccomp.yaml",
  "deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml",
  "deploy/helm/veyviz-hub/templates/runtime-bundle.yaml",
  "deploy/helm/veyviz-hub/templates/scoped-owners-topology-network-policy.yaml",
  "deploy/helm/veyviz-hub/templates/watchlist-ai-notice-network-policy.yaml",
  "deploy/helm/veyviz-hub/values.yaml",
  "tools/deploy/assert-reviewed-runtime-custody.mjs",
  "tools/deploy/cloud-runtime.ps1",
  "tools/deploy/cloud-runtime/cloud-native-custody.test.mjs",
  "tools/deploy/cloud-runtime/component-selection.mjs",
  "tools/deploy/cloud-runtime/component-selection.test.mjs",
  "tools/deploy/cloud-runtime/finalize-cloud-runtime.mjs",
  "tools/deploy/cloud-runtime/initialized-auth-cloud01.cjs",
  "tools/deploy/cloud-runtime/install-toolchain.sh",
  "tools/deploy/cloud-runtime/issue-cloud-runtime.mjs",
  "tools/deploy/cloud-runtime/prepare-cloud-runtime.mjs",
  "tools/deploy/cloud-runtime/render-cloud-runtime.mjs",
  "tools/deploy/cloud-runtime/review-cloud-runtime.mjs",
  "tools/deploy/current-application-image-reuse.mjs",
  "tools/deploy/current-application-image-reuse.test.mjs",
  "tools/deploy/dashboard-runtime-activation.mjs",
  "tools/deploy/dashboard-runtime-activation.test.mjs",
  "tools/deploy/dashboard-runtime-scoping.test.mjs",
  "tools/deploy/gateway-component-reuse.mjs",
  "tools/deploy/gateway-component-reuse.test.mjs",
  "tools/deploy/generate-image-signing-manifest.mjs",
  "tools/deploy/helm-runtime-bundle-parity.test.mjs",
  "tools/deploy/helm-runtime-chart.test.mjs",
  "tools/deploy/home-component-reuse.mjs",
  "tools/deploy/home-component-reuse.test.mjs",
  "tools/deploy/identity-component-reuse.mjs",
  "tools/deploy/identity-component-reuse.test.mjs",
  "tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1",
  "tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs",
  "tools/deploy/merge-first-party-build-evidence.mjs",
  "tools/deploy/narrow-runtime-operation-budget.json",
  "tools/deploy/narrow-runtime-operation-budget.mjs",
  "tools/deploy/narrow-runtime-operation-budget.test.mjs",
  "tools/deploy/ordinary-component-reuse.mjs",
  "tools/deploy/ordinary-component-reuse.test.mjs",
  "tools/deploy/release-source-inventory.mjs",
  "tools/deploy/release-source-inventory.test.mjs",
  "tools/deploy/render-helm-runtime-bundle.mjs",
  "tools/deploy/reports-component-profile.test.mjs",
  "tools/deploy/reports-component-reuse.mjs",
  "tools/deploy/reports-seccomp-custody.mjs",
  "tools/deploy/reports-seccomp-custody.test.mjs",
  "tools/deploy/reports-seccomp-resource-admission.mjs",
  "tools/deploy/reports-seccomp-resource-admission.test.mjs",
  "tools/deploy/retained-baseline-origins.mjs",
  "tools/deploy/retained-baseline-origins.test.mjs",
  "tools/deploy/topology-analytics-component-reuse.mjs",
  "tools/deploy/topology-analytics-component-reuse.test.mjs",
]);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonical=value=>JSON.stringify(value,(_,item)=>item&&!Array.isArray(item)&&typeof item==='object'?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const equal=(actual,expected,message)=>assert(canonical(actual)===canonical(expected),message);
export function assertReviewedReleaseSource(selection,git){
  const authority=selection?.reviewedSourceIntegration,control=selection?.sourceControl;
  const reports=selection?.reportsComponentReuse;
  const application=authority?.kind==='audited-reports-application-maintenance-source-v1'&&reports?.kind==='reports-application-component-reuse-v1';
  assert((application||authority?.kind==='audited-release-maintenance-source-v1')&&authority.rootReviewed===true&&Date.parse(authority.expiresAt)>Date.now(),'Fresh exact release maintenance source review required');
  const anchor=application?reports.maintenanceSourceAnchor:RELEASE_APPLICATION_SOURCE;
  assert(authority.sourceAnchor===anchor&&/^[a-f0-9]{40}$/.test(anchor??''),'Application source anchor changed');
  if(application){
    git(['merge-base','--is-ancestor',reports.reportsSourceCommit,anchor]);
    const imageChanges=git(['diff','--no-renames','--name-only',reports.reportsSourceCommit+'..'+anchor,'--','services/reports','libs/contracts','libs/data-authority','libs/shared','patches','.dockerignore','docker','package.json','pnpm-lock.yaml','pnpm-workspace.yaml','tsconfig.base.json']).toString().trim();
    assert(imageChanges==='','Reviewed Reports image inputs changed after image source');
  }
  assert(/^[a-f0-9]{40}$/.test(control?.executorCommit??'')&&authority.executorCommit===control.executorCommit,'Release maintenance executor changed');
  equal(authority.sourceControl,control,'Reviewed source inventory binding changed');
  equal(control.allowedFiles,releaseIntegrationControlFiles,'Closed release maintenance source inventory changed');
  equal(Object.keys(control.fileHashes??{}).sort(),releaseIntegrationControlFiles,'Exact maintenance source hashes required');
  assert(git(['rev-parse','HEAD']).toString().trim()===control.executorCommit,'Actual release executor HEAD changed');
  assert(git(['status','--porcelain','--untracked-files=all']).toString().trim()==='','Release executor source must be clean');
  git(['merge-base','--is-ancestor',anchor,control.executorCommit]);
  const changed=git(['diff','--no-renames','--name-only',anchor+'..'+control.executorCommit,'--']).toString().trim().split(/\r?\n/).filter(Boolean).sort();
  assert(changed.every(name=>releaseIntegrationControlFiles.includes(name)),'Release executor changed outside reviewed maintenance source');
  for(const name of releaseIntegrationControlFiles){
    assert(/^[a-f0-9]{64}$/.test(control.fileHashes[name]),'Maintenance source SHA256 missing');
    assert(digest(git(['show',control.executorCommit+':'+name]))===control.fileHashes[name],'Actual maintenance source bytes changed');
  }
  return releaseIntegrationControlFiles;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    assert(process.argv.length===6&&process.argv[2]==='--verify-custody','Exact source-only custody verification arguments required');
    const [, , ,repo,file,expectedSHA]=process.argv;
    assert(path.isAbsolute(repo)&&path.isAbsolute(file)&&/^[a-f0-9]{64}$/.test(expectedSHA));
    const bytes=fs.readFileSync(file);assert(digest(bytes)===expectedSHA,'Original custody source pin changed');
    const packet=JSON.parse(bytes),git=args=>execFileSync('git',['-C',repo,...args],{timeout:10000,maxBuffer:8*1024*1024});
    console.log(JSON.stringify(assertReviewedReleaseSource(packet.selectedImages,git)));
  }catch{console.error('REVIEWED_RELEASE_SOURCE_REFUSED');process.exitCode=1;}
}
