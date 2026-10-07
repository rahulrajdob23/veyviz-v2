'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{pathToFileURL}=require('node:url');
const base=__dirname,prefix='full38-admission-after-history-fix-20261007-',read=p=>JSON.parse(fs.readFileSync(p,'utf8')),pin=p=>({path:p,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});
const write=(name,value)=>{const p=path.join(base,prefix+name);fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n',{flag:'wx'});return pin(p);};
(async()=>{
const oldPacketPath=path.join(base,prefix+'import-continuation-ROOT-READY.json'),c=read(oldPacketPath),before=structuredClone(c),coverage=read(path.join(base,prefix+'exact-coverage02.json')),core=require(c.nativeCore.path),corrections=[];
for(const row of coverage.rows.filter(r=>!r.passed)){
  if(['analytics-service','api-gateway','device-identity-service'].includes(row.key))continue;
  const job=c.jobs.find(j=>j.id===row.nativeJobId);
  if(!job)throw Error('same_run_immutable_job_missing:'+row.key);
  const native=read(row.nativeBuild.path),effective=c.effectiveRecords.find(r=>r.key===row.key);
  if(native.id!==job.id||native.substitutions._EVIDENCE_PREFIX.split('/')[1]!==c.runId||native.substitutions._SOURCE_REVISION!==(job.record.sourceRevision||c.originalSourceCommit)||native.substitutions._RELEASE_CONFIG_DIGEST!==job.signingConfigDigest)throw Error('native_default_source_config_not_exact:'+row.key);
  const priorFields=structuredClone(effective),newFields=structuredClone(job.record);delete priorFields.sourceRevision;delete priorFields.releaseConfigDigest;delete newFields.sourceRevision;delete newFields.releaseConfigDigest;
  if(core.canonical(priorFields)!==core.canonical(newFields))throw Error('change_outside_input_metadata:'+row.key);
  corrections.push({key:row.key,priorEnrichedRecord:effective,immutableRecord:job.record,immutableJobPin:job.originalSubmitted,nativeSigning:row.nativeBuild,sourceDefault:c.originalSourceCommit,nativeSourceRevision:native.substitutions._SOURCE_REVISION,nativeSigningConfigDigest:native.substitutions._RELEASE_CONFIG_DIGEST});
  c.effectiveRecords[c.effectiveRecords.findIndex(r=>r.key===row.key)]=structuredClone(job.record);
}
if(corrections.length!==14)throw Error('expected_exact_fourteen_D16_input_metadata_corrections');
const original=read(c.original.manifest.path).records;
c.replacements=c.effectiveRecords.filter(r=>core.canonical(r)!==core.canonical(original.find(x=>x.key===r.key))).map(r=>{const old=c.replacements.find(x=>x.key===r.key);if(!old)throw Error('prior_origin_custody_missing');return{...old,original:original.find(x=>x.key===r.key),effective:r};});
const first=read(c.runtimeInputs.firstPartyBuild.path);
first.resolvedSigningSourceConfigClaims=corrections.map(x=>({key:x.key,nativeSourceRevision:x.nativeSourceRevision,nativeSigningConfigDigest:x.nativeSigningConfigDigest,sourceDefault:x.sourceDefault,immutableJob:x.immutableJobPin,nativeSigning:x.nativeSigning,previousEnrichedRecord:x.priorEnrichedRecord}));
for(const x of corrections){if(!first.imageOrigins[x.key])throw Error('runtime_image_origin_missing');first.imageOrigins[x.key].sourceRevision=x.immutableRecord.sourceRevision;first.imageOrigins[x.key].releaseConfigDigest=x.immutableRecord.releaseConfigDigest;}
c.runtimeInputs.firstPartyBuild=write('corrected-runtime-first-party-DRAFT.json',first);
const {buildImageSigningManifest}=await import(pathToFileURL('C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/generate-image-signing-manifest.mjs'));
const manifest=buildImageSigningManifest({firstPartyBuild:first,externalBuild:read(c.runtimeInputs.externalBuild.path),externalEvidence:read(c.runtimeInputs.externalEvidence.path)});
if(!manifest.valid||core.canonical(manifest.records)!==core.canonical(c.effectiveRecords))throw Error('corrected_runtime_manifest_full_record_mismatch');
if(core.canonical(before.jobs)!==core.canonical(c.jobs)||core.canonical(before.original)!==core.canonical(c.original)||core.canonical(before.importedSelectedProofs)!==core.canonical(c.importedSelectedProofs)||core.canonical(before.acceptedSigningConfigDigests)!==core.canonical(c.acceptedSigningConfigDigests))throw Error('unapproved_custody_change');
c.rootReviewed=false;c.submissionReady=false;c.rootReviewScope.full38AdmissionReviewed=false;c.rootReviewDecision={priorReviewed:pin(oldPacketPath),kind:'immutable-job-record-input-correction-DRAFT',requestedByRoot:true,exactCorrectionReviewPending:true,sourceDefaultAndSigningConfigBoundByExistingNativeChecks:true,sourceOrConfigProjectionPerformed:false};
c.resolvedSigningSourceConfigClaims=first.resolvedSigningSourceConfigClaims;
const packet=write('corrected-continuation-DRAFT.json',c),manifestPin=write('corrected-manifest-DRAFT.json',manifest),review=write('corrected-input-review.json',{kind:'fourteen-immutable-record-input-corrections',rootReviewed:false,sourceFilesChanged:0,priorPacket:pin(oldPacketPath),packet,manifest:manifestPin,runtimeFirstParty:c.runtimeInputs.firstPartyBuild,corrections,originalInventoryPreserved:true,allJobDtosPreserved:true,sameSourceDefaultsVerified:true,allNativeConfigSubstitutionsVerified:true,fullRuntimeManifestEqual:true,legacy3Untouched:true,seventhDigestAdded:false,newCloudJobs:0,newScans:0,newApiReads:0});
console.log(JSON.stringify({packet,review,corrected14:corrections.length,fullRuntimeManifestEqual:true,seventhDigestAdded:false}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
