import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),base=path.dirname(here),managed='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2';
const frozen=path.join(base,'reports-web-signing-20261008-security-review-r01/source-review-copy');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),ref=p=>({path:p.replaceAll('\\','/'),sha256:hash(fs.readFileSync(p))});
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const write=(name,data)=>{const p=path.join(here,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'});return ref(p);};
function replace(s,old,next){assert.equal(s.split(old).length-1,1,'one exact replacement: '+old.slice(0,90));return s.replace(old,()=>next);}
function section(s,start,end,change){const at=s.indexOf(start),last=s.indexOf(end,at);assert(at>=0&&last>at);return s.slice(0,at)+change(s.slice(at,last))+s.slice(last);}
const nativePath='tools/deploy/signing-validator-native-20261006.cjs',controllerPath='tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
const nativeOriginal=fs.readFileSync(path.join(frozen,nativePath),'utf8'),controllerOriginal=fs.readFileSync(path.join(frozen,controllerPath),'utf8');
assert.equal(hash(nativeOriginal),'86b7cca11bde8c52a22b805ea6a825b7e279834c0a2bb9944c02c9a87ba2bb87');
assert.equal(hash(controllerOriginal),'16b8b9256426a2b2587472ccbb04280812e9d223e7aff308308066be3bccb689');
let native=section(nativeOriginal,'function candidateSelection(c) {','function importedSelection(c, j) {',s=>{
 s=replace(s,'m.schema === 2 || m.schema === 3 || m.schema === 4','m.schema === 2 || m.schema === 3 || m.schema === 4 || m.schema === 5');
 s=replace(s,"iamSuccessor = m.schema === 4,\n      changedKey = auditSuccessor ? 'policy-audit-service' : 'iam-service',\n      predecessorSchema = iamSuccessor ? 3 : auditSuccessor ? 2 : 1;","iamSuccessor = m.schema === 4,\n      pairSuccessor = m.schema === 5,\n      changedKey = auditSuccessor ? 'policy-audit-service' : 'iam-service',\n      changedKeys = pairSuccessor ? ['reports-service', 'web'] : [changedKey],\n      predecessorSchema = pairSuccessor ? 4 : iamSuccessor ? 3 : auditSuccessor ? 2 : 1;");
 s=replace(s,"...(auditSuccessor || iamSuccessor ? ['policy-audit-service'] : []),","...(auditSuccessor || iamSuccessor || pairSuccessor ? ['policy-audit-service'] : []),");
 s=replace(s,"(iamSuccessor\n          ? 'five-native-IAM-successor-root-review'","(pairSuccessor\n          ? 'five-native-ReportsWeb-successor-root-review'\n          : iamSuccessor\n          ? 'five-native-IAM-successor-root-review'");
 s=replace(s,"prior.effectiveRecords.filter((r) => r.key !== changedKey)","prior.effectiveRecords.filter((r) => !changedKeys.includes(r.key))");
 s=replace(s,"c.effectiveRecords.filter((r) => r.key !== changedKey)","c.effectiveRecords.filter((r) => !changedKeys.includes(r.key))");
 s=replace(s,"'iam_candidate_current37_changed'","pairSuccessor ? 'reports_web_candidate_current36_changed' : 'iam_candidate_current37_changed'");
 s=replace(s,'prior.importedSelectedProofs.length === (auditSuccessor || iamSuccessor ? 8 : 7)','prior.importedSelectedProofs.length === (auditSuccessor || iamSuccessor || pairSuccessor ? 8 : 7)');
 s=replace(s,'auditSuccessor || iamSuccessor\n            ? prior.importedSelectedProofs.filter((s) => s.key !== changedKey)','auditSuccessor || iamSuccessor || pairSuccessor\n            ? prior.importedSelectedProofs.filter((s) => !changedKeys.includes(s.key))');
 s=replace(s,'auditSuccessor || iamSuccessor ? s.key !== changedKey : s.schema !== 5','auditSuccessor || iamSuccessor || pairSuccessor ? !changedKeys.includes(s.key) : s.schema !== 5');
 s=replace(s,'s.key === changedKey\n            ? s.schema === (iamSuccessor ? 6 : auditSuccessor ? 1 : 5)','changedKeys.includes(s.key)\n            ? s.schema === (pairSuccessor ? 7 : iamSuccessor ? 6 : auditSuccessor ? 1 : 5)');
 s=replace(s,'    if (iamSuccessor) {',`    if (pairSuccessor) {
      demand(m.reportsWebReadback?.sha256 === '70a1beaa3097ef0f5cf37b5a42fafac4267c6182a7ece2b8879b491f408c7e2c', 'reports_web_exact_readback_required');
      const readback = JSON.parse(pin(m.reportsWebReadback));
      demand(canonical(m.iamSuccessor) === canonical(qualified.manifest.iamSuccessor) && readback.images?.length === 2 &&
        canonical(readback.images.map((x) => x.key).sort()) === canonical(changedKeys), 'reports_web_inherited_authority_changed');
      for (const image of readback.images) {
        const custody = JSON.parse(pin(image.custodyCandidate));
        const expected = Object.fromEntries(Object.entries(custody).filter(([k]) => !['schemaVersion', 'kind', 'registrationSchema'].includes(k)));
        demand(custody.registrationSchema === null && canonical(m.selected.find((s) => s.key === image.key)) === canonical({ schema: 7, ...expected }), 'reports_web_exact_native_custody_required');
      }
      demand(canonical(prior.retainedExternalSelectedProofs) === canonical(c.retainedExternalSelectedProofs), 'reports_web_external_history_changed');
      const replacements = prior.replacements.map((r) => changedKeys.includes(r.key) ? {
        ...r, effective: m.selected.find((s) => s.key === r.key).job.record,
        originEvidence: m.selected.find((s) => s.key === r.key).nativeOrigin,
      } : r);
      const retired = prior.retiredSubmissions.map((r) => changedKeys.includes(r.key) ? {
        ...r, replacement: { ...r.replacement, effective: m.selected.find((s) => s.key === r.key).job.record },
      } : r);
      demand(canonical(replacements) === canonical(c.replacements) && canonical(retired) === canonical(c.retiredSubmissions), 'reports_web_current_targets_or_history_changed');
    }
    if (iamSuccessor) {`);
 return s;
});
native=section(native,'function importedSelection(c, j) {','function importedLegacySelection(c, s) {',s=>{
 s=replace(s,'[2, 3, 4].includes(candidate?.manifest.schema)','[2, 3, 4, 5].includes(candidate?.manifest.schema)');
 s=replace(s,"(candidate?.manifest.schema === 4 && s.schema === 6 && s.key === 'iam-service'))","([4, 5].includes(candidate?.manifest.schema) && s.schema === 6 && s.key === 'iam-service') ||\n        (candidate?.manifest.schema === 5 && s.schema === 7 && ['reports-service', 'web'].includes(s.key)))");
 s=replace(s,"(s.schema === 3\n        ? 'one-native-LPR-signing-root-review'","(s.schema === 7\n        ? 'one-native-ReportsWeb-image-signing-root-review'\n        : s.schema === 3\n        ? 'one-native-LPR-signing-root-review'");
 s=replace(s,'[3, 4].includes(candidate?.manifest.schema)','[3, 4, 5].includes(candidate?.manifest.schema)');
 s=replace(s,'candidate?.manifest.schema === 4 &&\n        (p.importedSelectionSchema','[4, 5].includes(candidate?.manifest.schema) &&\n        (p.importedSelectionSchema');
 s=replace(s,'    run.runId === p.runId &&',`    (s.schema === 7 ?
      p.importedSelectionSchema === 1 && p.submissionBudget === 1 && p.imageBuildBudget === 0 && p.rolloutBudget === 0 &&
      p.rootReviewPending === false && run.rootReviewPending === false && run.rootExecutorAdmissionPending === false &&
      run.runId === p.originRunId && canonical(run.configSnapshot) === canonical(s.configSnapshot) : run.runId === p.runId) &&`);
 s=replace(s,"snapshot.digest === p.releaseConfigDigest &&","snapshot.digest === p.releaseConfigDigest &&");
 return s;
});
let controller=section(controllerOriginal,'function Get-SigningContinuationFinalCandidate {','function Get-SigningContinuationImportedSelection {',s=>{
 s=replace(s,'$manifest.schema -in @(2,3,4)','$manifest.schema -in @(2,3,4,5)');
 s=replace(s,"    $iamSuccessor = $manifest.schema -eq 4\n    $changedKey", "    $iamSuccessor = $manifest.schema -eq 4\n    $pairSuccessor = $manifest.schema -eq 5\n    $changedKeys = if ($pairSuccessor) { @('reports-service','web') } elseif ($auditSuccessor) { @('policy-audit-service') } else { @('iam-service') }\n    $changedKey");
 s=replace(s,'if ($iamSuccessor) { 3 } elseif ($auditSuccessor) { 2 } else { 1 }','if ($pairSuccessor) { 4 } elseif ($iamSuccessor) { 3 } elseif ($auditSuccessor) { 2 } else { 1 }');
 s=replace(s,"if ($auditSuccessor -or $iamSuccessor) { @('policy-audit-service') }", "if ($auditSuccessor -or $iamSuccessor -or $pairSuccessor) { @('policy-audit-service') }");
 s=replace(s,"if ($iamSuccessor) { 'five-native-IAM-successor-root-review' }", "if ($pairSuccessor) { 'five-native-ReportsWeb-successor-root-review' } elseif ($iamSuccessor) { 'five-native-IAM-successor-root-review' }");
 s=replace(s,'$prior.effectiveRecords | Where-Object key -CNE $changedKey','$prior.effectiveRecords | Where-Object { $_.key -cnotin $changedKeys }');
 s=replace(s,'$Continuation.effectiveRecords | Where-Object key -CNE $changedKey','$Continuation.effectiveRecords | Where-Object { $_.key -cnotin $changedKeys }');
 s=replace(s,"throw 'IAM candidate current37 changed.'", "throw $(if ($pairSuccessor) { 'Reports/Web candidate current36 changed.' } else { 'IAM candidate current37 changed.' })");
 s=replace(s,'$retainedImports = if ($auditSuccessor -or $iamSuccessor) { @($prior.importedSelectedProofs | Where-Object key -CNE $changedKey) }','$retainedImports = if ($auditSuccessor -or $iamSuccessor -or $pairSuccessor) { @($prior.importedSelectedProofs | Where-Object { $_.key -cnotin $changedKeys }) }');
 s=replace(s,'$currentRetainedImports = if ($auditSuccessor -or $iamSuccessor) { @($Continuation.importedSelectedProofs | Where-Object key -CNE $changedKey) }','$currentRetainedImports = if ($auditSuccessor -or $iamSuccessor -or $pairSuccessor) { @($Continuation.importedSelectedProofs | Where-Object { $_.key -cnotin $changedKeys }) }');
 s=replace(s,'if ($auditSuccessor -or $iamSuccessor) { 8 } else { 7 }','if ($auditSuccessor -or $iamSuccessor -or $pairSuccessor) { 8 } else { 7 }');
 s=replace(s,'$entry.key -ceq $changedKey -and $entry.schema -ne $(if ($iamSuccessor) { 6 }','$entry.key -cin $changedKeys -and $entry.schema -ne $(if ($pairSuccessor) { 7 } elseif ($iamSuccessor) { 6 }');
 s=replace(s,'$entry.key -cne $changedKey -and (ConvertTo-SigningContinuationCanonicalJson $entry)','$entry.key -cnotin $changedKeys -and (ConvertTo-SigningContinuationCanonicalJson $entry)');
 s=replace(s,'    if ($iamSuccessor) {',`    if ($pairSuccessor) {
      if ($manifest.reportsWebReadback.sha256 -cne '70a1beaa3097ef0f5cf37b5a42fafac4267c6182a7ece2b8879b491f408c7e2c' -or
          (Get-SigningContinuationHash $manifest.reportsWebReadback.path) -cne $manifest.reportsWebReadback.sha256) { throw 'Reports/Web exact readback required.' }
      $readback = Get-Content -LiteralPath $manifest.reportsWebReadback.path -Raw | ConvertFrom-Json
      if ((ConvertTo-SigningContinuationCanonicalJson $manifest.iamSuccessor) -cne (ConvertTo-SigningContinuationCanonicalJson $priorManifest.iamSuccessor) -or
          @($readback.images).Count -ne 2 -or (ConvertTo-SigningContinuationCanonicalJson @($readback.images.key | Sort-Object)) -cne (ConvertTo-SigningContinuationCanonicalJson $changedKeys)) { throw 'Reports/Web inherited authority changed.' }
      foreach ($image in $readback.images) {
        if ((Get-SigningContinuationHash $image.custodyCandidate.path) -cne $image.custodyCandidate.sha256) { throw 'Reports/Web custody pin changed.' }
        $custody = Get-Content -LiteralPath $image.custodyCandidate.path -Raw | ConvertFrom-Json
        $expected = [ordered]@{schema=7}
        foreach ($property in $custody.PSObject.Properties) { if ($property.Name -cnotin @('schemaVersion','kind','registrationSchema')) { $expected[$property.Name]=$property.Value } }
        if ($null -ne $custody.registrationSchema -or (ConvertTo-SigningContinuationCanonicalJson $expected) -cne (ConvertTo-SigningContinuationCanonicalJson @($manifest.selected | Where-Object key -CEQ $image.key)[0])) { throw 'Reports/Web exact native custody required.' }
      }
      if ((ConvertTo-SigningContinuationCanonicalJson $prior.retainedExternalSelectedProofs) -cne (ConvertTo-SigningContinuationCanonicalJson $Continuation.retainedExternalSelectedProofs)) { throw 'Reports/Web external history changed.' }
      $expectedState = $prior | ConvertTo-Json -Depth 100 | ConvertFrom-Json
      foreach ($row in $expectedState.replacements) { if ($row.key -cin $changedKeys) { $selectedPair=@($manifest.selected | Where-Object key -CEQ $row.key)[0]; $row.effective=$selectedPair.job.record; $row.originEvidence=$selectedPair.nativeOrigin } }
      foreach ($row in $expectedState.retiredSubmissions) { if ($row.key -cin $changedKeys) { $row.replacement.effective=@($manifest.selected | Where-Object key -CEQ $row.key)[0].job.record } }
      if ((ConvertTo-SigningContinuationCanonicalJson $expectedState.replacements) -cne (ConvertTo-SigningContinuationCanonicalJson $Continuation.replacements) -or
          (ConvertTo-SigningContinuationCanonicalJson $expectedState.retiredSubmissions) -cne (ConvertTo-SigningContinuationCanonicalJson $Continuation.retiredSubmissions)) { throw 'Reports/Web current targets or history changed.' }
    }
    if ($iamSuccessor) {`);
 return s;
});
controller=section(controller,'function Get-SigningContinuationImportedSelection {','function Assert-SigningContinuationResume {',s=>{
 s=replace(s,'$candidateSchema -in @(2,3,4)','$candidateSchema -in @(2,3,4,5)');
 s=replace(s,"-not ($candidateSchema -eq 4 -and $entry.schema -eq 6 -and $entry.key -ceq 'iam-service'))", "-not ($candidateSchema -in @(4,5) -and $entry.schema -eq 6 -and $entry.key -ceq 'iam-service') -and\n         -not ($candidateSchema -eq 5 -and $entry.schema -eq 7 -and $entry.key -cin @('reports-service','web')))");
 s=replace(s,'$candidateSchema -in @(3,4)','$candidateSchema -in @(3,4,5)');
 s=replace(s,'$candidateSchema -ne 4 -or ($admission.importedSelectionSchema','$candidateSchema -notin @(4,5) -or ($admission.importedSelectionSchema');
 s=replace(s,"  if ($selection.schema -in @(4,5,6) -and", `  if ($selection.schema -eq 7 -and ($admission.kind -cne 'one-native-ReportsWeb-image-signing-root-review' -or $admission.schemaVersion -ne 1 -or
      $admission.importedSelectionSchema -ne 1 -or $admission.rootReviewPending -ne $false -or $admission.submissionBudget -ne 1 -or $admission.imageBuildBudget -ne 0 -or $admission.rolloutBudget -ne 0 -or
      (ConvertTo-SigningContinuationCanonicalJson $admission.record) -cne (ConvertTo-SigningContinuationCanonicalJson $Job.record) -or
      $admission.sourceCommit -cne $Job.record.sourceRevision -or $admission.releaseConfigDigest -cne $Job.signingConfigDigest -or
      $Job.record.releaseConfigDigest -cne $admission.releaseConfigDigest)) { throw 'Reports/Web genuine native role/record required.' }
  if ($selection.schema -in @(4,5,6) -and`);
 return s;
});
const nativeRef=write('candidate/'+nativePath,native),controllerRef=write('candidate/'+controllerPath,controller);
const originalNativeRef=write('original/'+nativePath,nativeOriginal),originalControllerRef=write('original/'+controllerPath,controllerOriginal);
for(const [label,oldRef,newRef] of [['native',originalNativeRef,nativeRef],['controller',originalControllerRef,controllerRef]]) {
 const diff=cp.spawnSync('git',['diff','--no-index','--',oldRef.path,newRef.path],{encoding:'utf8',windowsHide:true});assert([0,1].includes(diff.status));write(label+'.patch',diff.stdout);
}
write('patch-prepared.json',{reviewCopyOnly:true,managedSourceChanged:false,rootReviewPending:true,sourceCommit:'9a8f130f76190b6001dccdf8dbdd85c64ce23471',native:nativeRef,controller:controllerRef,originalNative:originalNativeRef,originalController:originalControllerRef,securityWaiver:false,rolloutAuthorized:false});
console.log(JSON.stringify({native:nativeRef,controller:controllerRef,managedSourceChanged:false}));
