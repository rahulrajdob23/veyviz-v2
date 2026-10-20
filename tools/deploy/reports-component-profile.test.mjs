import { createHash } from 'node:crypto';
import { assertReviewedReleaseSource, RELEASE_APPLICATION_SOURCE, releaseIntegrationControlFiles } from './release-source-inventory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SOURCE400, REPORTS_SOURCE, componentControlFiles, proveReportsSourceDelta, proveReportsApplicationDelta, resolveReportsComponentBuild } from './reports-component-reuse.mjs';
import { withReportsProfileControls, QUALIFIED_REPORTS_IMAGE, QUALIFIED_REPORTS_PROFILE } from './reports-seccomp-custody.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { mergeFirstPartyBuildEvidence, mergeSelectedFirstPartyBuildEvidence } from './merge-first-party-build-evidence.mjs';
import { EXTERNAL_IMAGES } from './generate-helm-image-values.mjs';

assert.equal(process.platform, 'linux', 'Cloud only');
// Synthetic native/Git fixtures exercise the actual resolver and maintained merger;
// they are contract evidence, never substitutes for retained provider originals.
function fixture(profile = true) {
  const install = '  && apt-get install -y --no-install-recommends ca-certificates libssl3 fonts-freefont-ttf fonts-dejavu-core';
  const browser = '  && node node_modules/playwright/cli.js install --with-deps --only-shell chromium \\\n';
  const guard = '  && dpkg --compare-versions "$(dpkg-query -W -f=\'${Version}\' perl-base)" ge \'5.36.0-7+deb12u4\' \\\n';
  const before = install + '\n' + browser;
  const after = before.replace(install, install + ' perl-base').replace(browser, browser + guard);
  const git = args => {
    if (args[0] === 'merge-base') return Buffer.from('');
    if (args[0] === 'diff') return Buffer.from(args.includes('--numstat') ? '2\t1\tservices/reports/Dockerfile' : 'services/reports/Dockerfile');
    if (args[0] === 'ls-tree') return Buffer.from('unchanged shared blob inventory');
    assert.equal(args[0], 'show');
    return Buffer.from(args[1].endsWith(':services/reports/Dockerfile') ? (args[1].startsWith(SOURCE400) ? before : after) : 'same global input bytes');
  };
  const native = (id, revision, keys) => ({ id, projectId: 'veyviz-staging', status: 'SUCCESS',
    source: { connectedRepository: { revision } },
    substitutions: { _SOURCE_REVISION: revision, _RELEASE_CONFIG_DIGEST: 'sha256:' + 'c'.repeat(64) },
    results: { images: keys.map(key => ({ name: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key + ':fixture',
      digest: key === 'reports-service' && revision === REPORTS_SOURCE ? QUALIFIED_REPORTS_IMAGE.split('@')[1] : 'sha256:' + 'b'.repeat(64) })) } });
  const original = native('00000000-0000-0000-0000-000000000001', SOURCE400, EXPECTED_IMAGES);
  const reports = native('00000000-0000-0000-0000-000000000002', REPORTS_SOURCE, ['reports-service']);
  const merged = mergeFirstPartyBuildEvidence({ base: original, narrowBuilds: [reports], registry: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz' });
  assert(merged.valid);
  const selection = { unsignedIteration: {}, sourceControl: { executorCommit: 'a'.repeat(40) }, firstPartyBuild: 'merged',
    reportsComponentReuse: { kind: 'reports-perl-security-component-reuse-v1', rootReviewed: true,
      expiresAt: new Date(Date.now() + 600000).toISOString(), baseSourceCommit: SOURCE400,
      reportsSourceCommit: REPORTS_SOURCE, executorCommit: 'a'.repeat(40), sourceDeltaProof: 'proof', originalNative: 'original', reportsNative: 'reports' } };
  if (profile) selection.reportsSeccompProvisioning = { kind: 'reports-seccomp-provisioning-v1', reportsImage: QUALIFIED_REPORTS_IMAGE, profileSHA256: QUALIFIED_REPORTS_PROFILE };
  selection.sourceControl.allowedFiles = withReportsProfileControls(selection, componentControlFiles);
  const pins = { proof: proveReportsSourceDelta(REPORTS_SOURCE, git), original, reports, merged: merged.evidence };
  const resolve = () => resolveReportsComponentBuild(selection, pin => JSON.stringify(pins[pin]), EXPECTED_IMAGES, mergeFirstPartyBuildEvidence, git);
  return { selection, pins, resolve, git };
}

test('actual Reports resolver accepts exact typed profile allowlist and original native origin', () => {
  const f = fixture(); assert.deepEqual(f.resolve(), f.pins.merged);
});
test('legacy Reports resolver remains unchanged without profile descriptor', () => {
  const f = fixture(false); assert.deepEqual(f.resolve(), f.pins.merged);
});
for (const [name, mutate] of [
  ['extra source file', f => f.selection.sourceControl.allowedFiles.push('services/reports/src/main.ts')],
  ['missing profile helper', f => f.selection.sourceControl.allowedFiles.pop()],
  ['wrong typed descriptor', f => f.selection.reportsSeccompProvisioning.kind = 'other'],
  ['old profile', f => f.selection.reportsSeccompProvisioning.profileSHA256 = '0'.repeat(64)],
  ['different admitted image', f => f.selection.reportsSeccompProvisioning.reportsImage = QUALIFIED_REPORTS_IMAGE.replace('a00dea', 'b00dea')],
  ['native digest mismatch', f => f.pins.reports.results.images[0].digest = 'sha256:' + 'd'.repeat(64)],
  ['native failure', f => f.pins.reports.status = 'FAILURE'],
  ['native source mismatch', f => f.pins.reports.source.connectedRepository.revision = SOURCE400],
  ['native config mismatch', f => f.pins.reports.substitutions._RELEASE_CONFIG_DIGEST = 'sha256:' + 'e'.repeat(64)],
  ['mixed ordinary selection', f => f.selection.ordinaryComponentReuse = {}],
  ['mixed identity selection', f => f.selection.identityComponentReuse = {}],
  ['mixed Reports hold', f => f.selection.reportsContainmentHold = {}],
]) test('actual Reports resolver rejects ' + name, () => { const f = fixture(); mutate(f); assert.throws(f.resolve); });

function integratedFixture(){
 const f=fixture(),executor=f.selection.sourceControl.executorCommit;
 const bytes=Buffer.from('synthetic committed maintenance bytes');
 const control={executorCommit:executor,allowedFiles:[...releaseIntegrationControlFiles],fileHashes:Object.fromEntries(releaseIntegrationControlFiles.map(name=>[name,createHash('sha256').update(bytes).digest('hex')]))};
 f.selection.sourceControl=control;
 f.selection.reviewedSourceIntegration={kind:'audited-release-maintenance-source-v1',rootReviewed:true,expiresAt:new Date(Date.now()+600000).toISOString(),sourceAnchor:RELEASE_APPLICATION_SOURCE,executorCommit:executor,sourceControl:control};
 const git=args=>{
  if(args[0]==='rev-parse')return Buffer.from(executor);
  if(args[0]==='status')return Buffer.from('');
  if(args[0]==='diff'&&args.includes(RELEASE_APPLICATION_SOURCE+'..'+executor))return Buffer.from(releaseIntegrationControlFiles.join('\n'));
  if(args[0]==='show'&&args[1].startsWith(executor+':'))return bytes;
  return f.git(args);
 };
 const resolve=(adapter=git)=>resolveReportsComponentBuild(f.selection,pin=>JSON.stringify(f.pins[pin]),EXPECTED_IMAGES,mergeFirstPartyBuildEvidence,adapter);
 return {...f,git,resolve};
}
test('actual Reports resolver independently validates shared source-only authority',()=>{
 const f=integratedFixture();assert.deepEqual(f.resolve(),f.pins.merged);
});
for(const [name,mutate]of[
 ['expired source authority',f=>f.selection.reviewedSourceIntegration.expiresAt='2000-01-01'],
 ['unreviewed source authority',f=>f.selection.reviewedSourceIntegration.rootReviewed=false],
 ['changed source hash',f=>f.selection.sourceControl.fileHashes[releaseIntegrationControlFiles[0]]='0'.repeat(64)],
 ['ordinary effects',f=>f.selection.ordinaryComponentReuse={}],
 ['identity effects',f=>f.selection.identityComponentReuse={}],
 ['Reports hold',f=>f.selection.reportsContainmentHold={}],
])test('shared source authority does not admit '+name,()=>{const f=integratedFixture();mutate(f);assert.throws(()=>f.resolve());});
test('actual Reports resolver refuses unreviewed source diff and dirty HEAD',()=>{
 const f=integratedFixture();
 assert.throws(()=>f.resolve(args=>args[0]==='status'?Buffer.from(' M changed'):f.git(args)));
 assert.throws(()=>f.resolve(args=>args[0]==='diff'&&args.includes(RELEASE_APPLICATION_SOURCE+'..'+f.selection.sourceControl.executorCommit)?Buffer.from('services/reports/src/main.ts'):f.git(args)));
});

// Append to existing reports-component-profile.test.mjs; import EXTERNAL_IMAGES
// from generate-helm-image-values.mjs and mergeSelectedFirstPartyBuildEvidence.
function sameCaptureFixture(){
  const f=integratedFixture(),registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const pin=(name,value)=>{const bytes=Buffer.from(JSON.stringify(value));f.pins[name]=value;return {path:name,sha256:createHash('sha256').update(bytes).digest('hex')};};
  const nativeBuild=pin('reports',f.pins.reports);
  f.selection.reportsComponentReuse.reportsNative=nativeBuild;
  const images=Object.fromEntries([...EXPECTED_IMAGES,...EXTERNAL_IMAGES].map(key=>[key,{repository:registry+'/'+key,digest:'sha256:'+'d'.repeat(64),sourceRevision:'f'.repeat(40),originBuildId:'00000000-0000-0000-0000-000000000003',releaseConfigDigest:'sha256:'+'e'.repeat(64)}]));
  const liveInventory=pin('inventory',{revision:143,images});
  const liveSnapshot=pin('snapshot',{capturedUtc:new Date().toISOString(),namespace:'veyviz-staging',context:'gke_veyviz-staging_asia-south1_veyviz-staging-gke-asia-south1',helm:{revision:143,status:'deployed'},workloads:[{containers:[{image:images['api-gateway'].repository+'@'+images['api-gateway'].digest}]}]});
  const selection={schemaVersion:1,rootReviewed:true,authorizedBy:'root',project:'veyviz-staging',nativeBuild,liveInventory,liveSnapshot,selectedKeys:['reports-service']};
  const readPin=ref=>Buffer.from(JSON.stringify(f.pins[typeof ref==='string'?ref:ref.path]));
  const merged=mergeSelectedFirstPartyBuildEvidence({selection,nativeBytes:readPin(nativeBuild),inventoryBytes:readPin(liveInventory),snapshotBytes:readPin(liveSnapshot)});
  assert(merged.valid,merged.issues?.join('\n'));
  f.pins.merged=merged.evidence;
  f.selection.reportsComponentReuse.mergeSelection=pin('merge-selection',selection);
  const resolve=()=>resolveReportsComponentBuild(f.selection,readPin,EXPECTED_IMAGES,mergeFirstPartyBuildEvidence,f.git);
  return {...f,resolve,selection:f.selection,mergeSelection:selection,runtimeSelection:f.selection,images,readPin};
}
test('actual Reports resolver retains later successful live images through maintained same-capture merger',()=>{
  const f=sameCaptureFixture(),actual=f.resolve();
  assert.deepEqual(actual,f.pins.merged);
  for(const key of EXPECTED_IMAGES.filter(key=>key!=='reports-service')){
    assert.equal(actual.imageOrigins[key].buildId,f.images[key].originBuildId);
    assert.equal(actual.results.images.find(row=>row.name.split(':')[0].endsWith('/'+key)).digest,f.images[key].digest);
  }
});

function applicationFixture() {
  const f=sameCaptureFixture(),base='c'.repeat(40),source='b'.repeat(40),anchor='f'.repeat(40);
  f.selection=f.runtimeSelection;
  const file='services/reports/src/services/reports.service.ts';
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const proof={kind:'reviewed-reports-application-source-delta-v1',rootReviewed:true,
    baseSourceCommit:base,reportsSourceCommit:source,
    files:[{path:file,beforeSHA256:digest('before'),afterSHA256:digest('after')}]};
  const oldGit=f.git;
  const git=args=>{
    if(args[0]==='diff'&&args.includes(base+'..'+source))return Buffer.from(file);
    if(args[0]==='diff'&&args.includes(source+'..'+anchor))return Buffer.from('');
    if(args[0]==='diff'&&args.includes(anchor+'..'+f.selection.sourceControl.executorCommit))return Buffer.from(releaseIntegrationControlFiles.join('\n'));
    if(args[0]==='show'&&args[1]===base+':'+file)return Buffer.from('before');
    if(args[0]==='show'&&args[1]===source+':'+file)return Buffer.from('after');
    return oldGit(args);
  };
  f.pins.proof=proof;
  f.pins.reports.source.connectedRepository.revision=source;
  f.pins.reports.substitutions._SOURCE_REVISION=source;
  f.selection.reportsComponentReuse.reportsNative.sha256=digest(f.readPin(f.selection.reportsComponentReuse.reportsNative));
  Object.assign(f.selection.reportsComponentReuse,{kind:'reports-application-component-reuse-v1',
    reportsSourceCommit:source,maintenanceSourceAnchor:anchor,buildId:f.pins.reports.id,
    digest:f.pins.reports.results.images[0].digest,
    releaseConfigDigest:f.pins.reports.substitutions._RELEASE_CONFIG_DIGEST});
  Object.assign(f.selection.reviewedSourceIntegration,{kind:'audited-reports-application-maintenance-source-v1',sourceAnchor:anchor});
  delete f.selection.reportsSeccompProvisioning;
  const result=mergeSelectedFirstPartyBuildEvidence({selection:f.selection.reportsComponentReuse.mergeSelection&&f.pins['merge-selection'],
    nativeBytes:f.readPin(f.selection.reportsComponentReuse.reportsNative),
    inventoryBytes:f.readPin(f.pins['merge-selection'].liveInventory),snapshotBytes:f.readPin(f.pins['merge-selection'].liveSnapshot)});
  assert(result.valid);f.pins.merged=result.evidence;
  return {...f,git,resolve:()=>resolveReportsComponentBuild(f.selection,f.readPin,EXPECTED_IMAGES,mergeFirstPartyBuildEvidence,git)};
}

test('reviewed Reports application delta uses actual native origin and preserves other current images',()=>{
  const f=applicationFixture();assert.deepEqual(f.resolve(),f.pins.merged);
  for(const key of EXPECTED_IMAGES.filter(key=>key!=='reports-service'))
    assert.equal(f.resolve().imageOrigins[key].buildId,f.images[key].originBuildId);
});
for(const [name,mutate] of [
  ['unreviewed application source',f=>f.pins.proof.rootReviewed=false],
  ['changed application bytes',f=>f.pins.proof.files[0].afterSHA256='0'.repeat(64)],
  ['different application source',f=>f.pins.proof.reportsSourceCommit='d'.repeat(40)],
  ['extra application path',f=>f.pins.proof.files.push({path:'services/api-gateway/src/main.ts',beforeSHA256:null,afterSHA256:'0'.repeat(64)})],
  ['missing same-capture merge',f=>delete f.selection.reportsComponentReuse.mergeSelection],
  ['wrong actual image digest',f=>f.selection.reportsComponentReuse.digest='sha256:'+'0'.repeat(64)],
  ['wrong native origin ID',f=>f.selection.reportsComponentReuse.buildId='00000000-0000-0000-0000-000000000099'],
  ['wrong image source',f=>f.pins.reports.source.connectedRepository.revision='d'.repeat(40)],
])test('Reports application resolver refuses '+name,()=>{const f=applicationFixture();mutate(f);assert.throws(()=>f.resolve());});

test('Reports application review refuses non-Reports changes and post-image source changes',()=>{
  const f=applicationFixture(),proof=f.pins.proof;
  assert.throws(()=>proveReportsApplicationDelta(proof,args=>args[0]==='diff'?Buffer.from('services/api-gateway/src/main.ts'):f.git(args)),/reports-only/);
  assert.throws(()=>assertReviewedReleaseSource(f.selection,args=>args[0]==='diff'&&args.includes(proof.reportsSourceCommit+'..'+f.selection.reportsComponentReuse.maintenanceSourceAnchor)?Buffer.from('services/reports/src/main.ts'):f.git(args)),/image inputs changed/);
});
for(const [name,mutate]of[
  ['stale capture',f=>f.pins.snapshot.capturedUtc='2000-01-01'],
  ['changed inventory bytes',f=>f.pins.inventory.images.web.digest='sha256:'+'a'.repeat(64)],
  ['changed native bytes',f=>f.pins.reports.status='FAILURE'],
  ['changed native ref',f=>f.pins['merge-selection'].nativeBuild.path='original'],
  ['extra selected image',f=>f.pins['merge-selection'].selectedKeys.push('web')],
  ['missing source review',f=>delete f.selection.reviewedSourceIntegration],
  ['relabel retained native origin',f=>f.pins.merged.imageOrigins.web.buildId=f.pins.original.id],
  ['changed source delta proof',f=>f.pins.proof.afterDockerfileSHA256='0'.repeat(64)],
  ['changed profile image',f=>f.selection.reportsSeccompProvisioning.reportsImage=f.images['reports-service'].repository+'@'+f.images['reports-service'].digest],
])test('actual Reports same-capture resolver refuses '+name,()=>{const f=sameCaptureFixture();mutate(f);assert.throws(f.resolve);});
