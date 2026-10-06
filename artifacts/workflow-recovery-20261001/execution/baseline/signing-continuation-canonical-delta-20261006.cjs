'use strict';
// Produces an exact review patch; never writes the product worktree.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),root=path.resolve(__dirname,'../../../..'),baseline='artifacts/workflow-recovery-20261001/execution/baseline/',target='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',sha=b=>crypto.createHash('sha256').update(b).digest('hex'),ref=p=>({path:p,sha256:sha(fs.readFileSync(path.resolve(root,p)))}),originalBytes=fs.readFileSync(target),original=originalBytes.toString('utf8').replaceAll('\r\n','\n'),functions=fs.readFileSync(path.resolve(root,baseline+'signing-continuation-functions-20261006.ps1'),'utf8').trimEnd(),deltas=[];
function delta(before,after){assert.equal(original.split(before).length-1,1,'exact canonical hook:'+before.slice(0,90));deltas.push({before,after});}
delta("[ValidateSet('All', 'BootstrapProject', 'BootstrapState', 'Foundation', 'Builds', 'Runtime', 'Edge', 'Dns', 'Certificates', 'Proof')]","[ValidateSet('All', 'BootstrapProject', 'BootstrapState', 'Foundation', 'Builds', 'Signing', 'Runtime', 'Edge', 'Dns', 'Certificates', 'Proof')]");
delta('  [switch]$SkipImageSigning\n)',`  [switch]$SkipImageSigning,
  # Exact reviewed continuation admission; never a global sourceRunId override.
  [string]$SigningContinuationPath = '',
  [string]$SigningContinuationSha256 = '',
  [string]$SigningAttemptId = ''
)`);
delta('if (@($selectedPhases).Count -eq 0) {',`if ($Phase -contains 'Signing') {
  if (@($Phase).Count -ne 1 -or -not $SigningContinuationPath) { throw 'Signing is continuation-only and must be selected alone.' }
  $selectedPhases = @('Signing')
}
if ($SigningContinuationPath -and (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -notin @('Signing','Runtime') -or $SkipImageSigning)) {
  throw 'Signing continuation requires Signing or Runtime alone with full signing proof.'
}
if (@($selectedPhases).Count -eq 0) {`);
delta("function Update-ReleaseRunManifest {\n  if ($preview) { return }","function Update-ReleaseRunManifest {\n  if ($preview -or $SigningContinuationPath) { return } # Original RunId evidence stays immutable; continuation attempts retain their own manifests.");
delta("    $existing = Get-Content -LiteralPath $runManifestPath -Raw | ConvertFrom-Json\n    if ($existing.source.commit",`    $existing = Get-Content -LiteralPath $runManifestPath -Raw | ConvertFrom-Json
    if ($SigningContinuationPath) {
      Assert-SigningContinuationResume -Existing $existing -CurrentSource $currentSource -CurrentConfig $currentConfig
      $script:sourceProvenance = $existing.source
      $script:releaseConfigSnapshot = $existing.config
      return
    }
    if ($existing.source.commit`);
delta('  Update-ReleaseRunManifest\n}\nfunction Get-HelmMongoState {',"  if ($SigningContinuationPath) { throw 'Signing continuation requires the original existing RunId evidence.' }\n  Update-ReleaseRunManifest\n}\nfunction Get-HelmMongoState {");
delta('function Invoke-ReleaseImageSigning {',functions+'\n\nfunction Invoke-ReleaseImageSigning {');
delta("  param([string]$SourceRevision, [string]$SourceUri, [string]$ReleaseServiceAccount, [string]$ReleaseConfigDigest, [string]$EvidenceBucket)\n\n  Invoke-NativeCommand -Stage 'Builds'",`  param([string]$SourceRevision, [string]$SourceUri, [string]$ReleaseServiceAccount, [string]$ReleaseConfigDigest, [string]$EvidenceBucket)
  if ($SigningContinuationPath) {
    if (-not $preview) { $null = Invoke-SigningContinuation }
    return
  }

  Invoke-NativeCommand -Stage 'Builds'`);
delta("function Assert-ReleaseImageSigningEvidence {\n  Assert-Artifact",`function Assert-ReleaseImageSigningEvidence {
  if ($SigningContinuationPath) {
    if ($preview) { return }
    $continuation = Read-SigningContinuation $SigningContinuationPath $SigningContinuationSha256
    $proof = Invoke-SigningContinuation -ReadOnly
    Assert-SigningContinuationRuntimeImages -Continuation $continuation -Proof $proof
    return
  }
  Assert-Artifact`);
delta("    'Runtime' {\n      Assert-Artifact -Path $firstPartyBuildPath",`    'Signing' {
      # No image Builds submissions, local web compilation or Terraform state mutation.
      Invoke-ReleaseImageSigning
    }
    'Runtime' {
      Assert-Artifact -Path $firstPartyBuildPath`);
let modified=original;for(const d of deltas)modified=modified.replace(d.before,()=>d.after);
// Non-overlapping one-context-line hunks keep the review focused on these exact hooks.
const ordered=deltas.map(d=>({...d,offset:original.indexOf(d.before)})).sort((a,b)=>a.offset-b.offset);let adjustment=0,patch='--- a/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1\n+++ b/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1\n';
for(const d of ordered){const from=original.lastIndexOf('\n',d.offset-1)+1,end=original.indexOf('\n',d.offset+d.before.length),to=end<0?original.length:end,prefix=original.slice(from,d.offset),suffix=original.slice(d.offset+d.before.length,to),start=original.slice(0,from).split('\n').length,oldLines=(prefix+d.before+suffix).split('\n'),newLines=(prefix+d.after+suffix).split('\n');patch+=`@@ -${start},${oldLines.length} +${start+adjustment},${newLines.length} @@\n`+oldLines.map(x=>'-'+x).join('\n')+'\n'+newLines.map(x=>'+'+x).join('\n')+'\n';adjustment+=newLines.length-oldLines.length;}
const patchPath=baseline+'signing-continuation-canonical-FINAL-20261006.patch';fs.writeFileSync(path.resolve(root,patchPath),patch,{flag:'wx'});
const review={kind:'canonical-signing-only-exact-continuation-delta',target,originalSha256:sha(originalBytes),modifiedNormalizedSha256:sha(modified),patch:ref(patchPath),functions:ref(baseline+'signing-continuation-functions-20261006.ps1'),exactReplacements:deltas,existingSourceRunIdGuardRetained:true,explicitPinnedSigningOrRuntimeAdmissionOnly:true,BuildsAndLocalWebPreflightBypassedBySigningRoute:true,originalRunManifestAnd38ImageManifestImmutable:true,allSubmittedIDsBeforeNewJobs:true,reusedOriginalConfigDigestNeverRelabeled:true,currentRealValidatorRequired:true,RuntimeSameEffective38AndInputs:true,immutableAttemptCloudPrefix:true,productWorktreeEdits:0,cloudCalls:0,storageMutations:0,deploys:0};const reviewPath=baseline+'signing-continuation-canonical-review-FINAL-20261006.json';fs.writeFileSync(path.resolve(root,reviewPath),JSON.stringify(review,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({review:ref(reviewPath),patch:ref(patchPath),targetOriginalSha256:review.originalSha256,functions:review.functions,exactHookCount:deltas.length,productEdits:0,cloudCalls:0}));
