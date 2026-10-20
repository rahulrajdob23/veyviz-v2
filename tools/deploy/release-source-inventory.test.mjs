import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {RELEASE_APPLICATION_SOURCE,releaseIntegrationControlFiles,assertReviewedReleaseSource} from './release-source-inventory.mjs';

assert.equal(process.platform,'linux','Release source controls execute in Cloud Build only');
const git=args=>execFileSync('git',args,{cwd:process.cwd(),encoding:undefined,maxBuffer:8*1024*1024});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fixture=()=>{
  const executorCommit=git(['rev-parse','HEAD']).toString().trim();
  const sourceControl={imageSourceCommit:'400a92a6420b3aa30bbd863b5aca9210836048e7',executorCommit,allowedFiles:[...releaseIntegrationControlFiles],fileHashes:Object.fromEntries(releaseIntegrationControlFiles.map(name=>[name,sha(git(['show',executorCommit+':'+name]))]))};
  const anchor=git(['rev-parse','951a0fb46']).toString().trim();
  return {sourceControl,reportsComponentReuse:{kind:'reports-application-component-reuse-v1',reportsSourceCommit:'09ec291c8c68ffe5c8ccf1eaa25f6dda3281fef6',maintenanceSourceAnchor:anchor},reviewedSourceIntegration:{kind:'audited-reports-application-maintenance-source-v1',rootReviewed:true,expiresAt:new Date(Date.now()+60000).toISOString(),sourceAnchor:anchor,executorCommit,sourceControl:structuredClone(sourceControl)}};
};

test('actual published Cloud checkout satisfies exact reviewed source-only inventory',()=>{
  assert.deepEqual(assertReviewedReleaseSource(fixture(),git),releaseIntegrationControlFiles);
});
test('source-only review refuses changed executor, application anchor, expiry and absent review',()=>{
  for(const [field,value] of [['executorCommit','0'.repeat(40)],['sourceAnchor','0'.repeat(40)],['expiresAt','2000-01-01T00:00:00Z'],['rootReviewed',false]]){
    const selection=fixture();selection.reviewedSourceIntegration[field]=value;assert.throws(()=>assertReviewedReleaseSource(selection,git));
  }
});
test('closed maintenance inventory refuses missing, additional and wrong-byte source pins',()=>{
  for(const mutate of [s=>s.sourceControl.allowedFiles.pop(),s=>s.sourceControl.allowedFiles.push('services/iam/src/tenant-client-reconcile.module.ts'),s=>s.sourceControl.fileHashes[releaseIntegrationControlFiles[0]]='0'.repeat(64)]){
    const selection=fixture();mutate(selection);selection.reviewedSourceIntegration.sourceControl=structuredClone(selection.sourceControl);assert.throws(()=>assertReviewedReleaseSource(selection,git));
  }
});
test('full ancestry diff and real checkout guard reject a product path or dirty working source',()=>{
  const source=fixture();
  const injectedDiff=args=>args[0]==='diff'&&args.includes(source.reviewedSourceIntegration.sourceAnchor+'..'+source.sourceControl.executorCommit)?Buffer.concat([git(args),Buffer.from('\nservices/api-gateway/src/main.ts\n')]):git(args);
  assert.throws(()=>assertReviewedReleaseSource(source,injectedDiff),/outside reviewed maintenance source/);
  const injectedStatus=args=>args[0]==='status'?Buffer.from(' M tools/deploy/assert-reviewed-runtime-custody.mjs\n'):git(args);
  assert.throws(()=>assertReviewedReleaseSource(source,injectedStatus),/must be clean/);
});
