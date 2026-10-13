import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {assertReviewedReleaseSource} from './release-source-inventory.mjs';
import {mergeSelectedFirstPartyBuildEvidence} from './merge-first-party-build-evidence.mjs';
export const HOME_KEYS=Object.freeze(['alerts-service','mobile-experience-service','api-gateway']);
export const HOME_KIND='home-alerts-mobile-gateway-image-only-runtime-follow-up';
export const homeMergeNative=native=>({...native,substitutions:{...native.substitutions,_RELEASE_CONFIG_DIGEST:'sha256:'+native.substitutions._RELEASE_CONFIG_DIGEST}});
const equal=(a,b,message)=>assert.deepEqual(a,b,message);
const registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/';
export const HOME_SOURCE_FILES=Object.freeze(['libs/contracts/src/mobile-v1.ts','services/mobile-experience/src/contracts.ts','services/mobile-experience/src/contracts.spec.ts','services/mobile-experience/src/mobile-experience.controller.ts','services/mobile-experience/src/mobile-experience.service.ts','services/mobile-experience/src/mobile-experience.service.spec.ts','services/api-gateway/src/api/mobile/mobile-experience.client.ts','services/api-gateway/src/api/mobile/mobile-experience.client.spec.ts','services/api-gateway/src/api/mobile/mobile-read.controller.ts','services/api-gateway/src/api/mobile/mobile-read.service.ts','services/alerts/src/domains/alerts/alerts.service.ts','libs/contracts/src/api-gateway-commands.ts']);
export function assertHomeQualification(component,native,readPin){
  const bytes=Buffer.from(readPin(component.qualification));
  assert(createHash('sha256').update(bytes).digest('hex')===component.qualification.sha256,'Home qualification pin changed');
  const q=JSON.parse(bytes),storage=native.sourceProvenance?.resolvedStorageSource;
  assert(q.schema==='H0-qualification-v1'&&q.qualified===true&&q.buildId===native.id&&q.head===component.homeSourceCommit,'Home successful qualification/build/base HEAD required');
  const uri=storage&&'gs://'+storage.bucket+'/'+storage.object+'#'+storage.generation;
  assert(q.sourceGenerationUri===uri&&/^gs:\/\/veyviz-staging-release-evidence\/.+#\d+$/.test(uri??''),'Exact immutable Home archive generation required');
  equal(native.source?.storageSource,storage,'Home native source generation changed');
  assert(/^[a-f0-9]{64}$/.test(q.sourceArchiveSha256??'')&&q.sourceArchiveSha256===native.substitutions?._SOURCE_ARCHIVE_SHA256&&q.configInputDigest===native.substitutions?._RELEASE_CONFIG_DIGEST&&component.releaseConfigDigest==='sha256:'+q.configInputDigest,'Home archive/config checksum binding changed');
  const hashes=native.sourceProvenance.fileHashes?.[uri]?.fileHash??[];
  assert(hashes.some(row=>row.type==='SHA256'&&Buffer.from(row.value,'base64').toString('hex')===q.sourceArchiveSha256),'Native provider archive checksum required');
  equal(Object.keys(q.checks??{}).sort(),['setup','mobile-build','gateway-build','alerts-build','mobile-jest','gateway-jest','alerts-jest','contracts-node'].sort(),'Home full qualification check set required');
  assert(Object.values(q.checks).every(code=>code===0),'Home all qualification gates must pass');
  equal(Object.keys(q.suites??{}).sort(),['alerts-jest','gateway-jest','mobile-jest'],'Home complete suite groups required');
  for(const [key,count] of [['mobile-jest',3],['gateway-jest',3],['alerts-jest',4]]){const suite=q.suites[key];assert(suite.allPassed===true&&suite.suiteCount===count&&suite.passedTests>0&&suite.failedTests===0&&suite.pendingTests===0,'Home original suites incomplete');}
  equal(q.integrated?.files?.map(row=>row.path),HOME_SOURCE_FILES,'Home exact twelve source/fixture leaves required');
  for(const row of q.integrated.files)assert(/^[a-f0-9]{64}$/.test(row.afterSha256??'')&&q.qualifiedInputHashes?.files?.[row.path]===row.afterSha256,'Home integrated leaf changed after qualification');
  assert(/^[a-f0-9]{64}$/.test(q.sourceFreezeSha256??'')&&/^gs:\/\/veyviz-staging-release-evidence\/.+\/source\/h0-qualified-source\.tar\.gz$/.test(q.sourceFreezeObject??'')&&/^[a-f0-9]{64}$/.test(q.qualifiedInputHashes?.catalogSha256??''),'Home qualified source freeze/catalog required');
  return q;
}
export function homeNativeOrigins(component,native,readPin){
  assert(component?.kind==='closed-home-three-image-reuse-v1'&&component.rootReviewed===true&&Date.parse(component.expiresAt)>Date.now(),'Fresh fixed Home native authority required');
  assert(/^[a-f0-9]{40}$/.test(component.homeSourceCommit??'')&&/^sha256:[a-f0-9]{64}$/.test(component.releaseConfigDigest??''),'Exact Home source/config required');
  assert(native.status==='SUCCESS'&&native.projectId==='veyviz-staging'&&!native.evidenceType&&!native.imageOrigins&&!native.sourceControlOnly&&native.id===component.buildId&&native.substitutions?._SOURCE_REVISION===component.homeSourceCommit,'Actual qualified Home native source/build required');
  const q=assertHomeQualification(component,native,readPin);
  equal(Object.keys(component.digests??{}).sort(),[...HOME_KEYS].sort(),'Exact three Home digests required');
  assert(native.results?.images?.length===3,'Home native build must contain exactly three images');
  return HOME_KEYS.map(key=>{
    const rows=native.results.images.filter(row=>row.name?.split(':')[0]===registry+key);
    assert(rows.length===1&&/^sha256:[a-f0-9]{64}$/.test(component.digests[key])&&rows[0].digest===component.digests[key],'Exact Home native image/digest required');
    return {key,imageRef:registry+key+'@'+component.digests[key],classification:'first-party',originBuildId:native.id,sourceRevision:component.homeSourceCommit,releaseConfigDigest:component.releaseConfigDigest,sourceArchiveSha256:q.sourceArchiveSha256,sourceGenerationUri:q.sourceGenerationUri,sourceFreezeSha256:q.sourceFreezeSha256,mirroredSource:'NONE'};
  });
}
export function resolveHomeComponentBuild(selection,readPin,git){
  const component=selection.homeComponentReuse;
  assert(selection.kind===HOME_KIND&&selection.unsignedIteration&&!['ordinaryComponentReuse','identityComponentReuse','gatewayComponentReuse','topologyAnalyticsComponentReuse','reportsContainmentHold','reportsComponentReuse','reportsSeccompProvisioning','bootstrapRetirement','operationsBootstrapAddition'].some(key=>Object.hasOwn(selection,key)),'Fixed unsigned Home image-only authority required');
  equal(selection.selectedKeys,HOME_KEYS,'Home selected keys changed');
  equal(component.sourceControl,selection.sourceControl,'Home source control changed');
  assert(component.executorCommit===selection.sourceControl.executorCommit,'Home executor changed');
  equal(component.reviewedSourceIntegration,selection.reviewedSourceIntegration,'Home maintenance review changed');
  assertReviewedReleaseSource(selection,git);
  const bytes=Buffer.from(readPin(component.nativeBuild));
  assert(createHash('sha256').update(bytes).digest('hex')===component.nativeBuild.sha256,'Home native pin changed');
  homeNativeOrigins(component,JSON.parse(bytes),readPin);
  const merge=JSON.parse(readPin(component.mergeSelection));
  equal(merge.selectedKeys,HOME_KEYS,'Home merger scope changed');
  equal(merge.nativeBuild,component.nativeBuild,'Home merger native changed');
  const result=mergeSelectedFirstPartyBuildEvidence({selection:merge,nativeBytes:bytes,homeComponent:component,readPin,inventoryBytes:Buffer.from(readPin(merge.liveInventory)),snapshotBytes:Buffer.from(readPin(merge.liveSnapshot))});
  assert(result.valid,'Home maintained native merge refused');
  equal(JSON.parse(readPin(selection.firstPartyBuild)),result.evidence,'Home merged evidence changed');
  return result.evidence;
}
