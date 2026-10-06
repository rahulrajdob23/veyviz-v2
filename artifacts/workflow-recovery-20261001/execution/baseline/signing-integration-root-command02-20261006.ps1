# ROOT REVIEW/INVOCATION ONLY. Worker has not executed this file.
# Exactly three paths: canonical source plus the reviewed validator pair.
# No Cloud command, dependency install, push, or deployment occurs.
$ErrorActionPreference='Stop'
$reviewRoot='C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2'
$preparedPath='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\baseline\signing-integration-prepared02-20261006.json'
function Get-IntegrationHash([string]$Path) {
  $s=[IO.File]::OpenRead($Path)
  try {return ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($s))).Replace('-','').ToLowerInvariant()}finally{$s.Dispose()}
}
if((Get-IntegrationHash $preparedPath) -cne '41c3a59fd774d686716bf0f624c983b4093eb262bf22d0c56bd81703c87e5148'){throw 'reviewed_integration_packet_changed'}
$p=Get-Content -LiteralPath $preparedPath -Raw|ConvertFrom-Json
foreach($pin in @($p.targetOriginal,$p.canonicalCandidate,$p.candidateCore,$p.candidateWrapper)){if((Get-IntegrationHash $pin.path) -cne $pin.sha256){throw 'reviewed_three_file_input_changed'}}
$relativePaths=@('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/signing-validator-native-20261006.cjs','tools/deploy/signing-validator-authenticated-20261006.ps1')
$main=Join-Path $reviewRoot $relativePaths[0]
$core=Join-Path $reviewRoot $relativePaths[1]
$wrapper=Join-Path $reviewRoot $relativePaths[2]
if($main -cne $p.targetOriginal.path.Replace('/','\') -or (Test-Path -LiteralPath $core) -or (Test-Path -LiteralPath $wrapper)){throw 'reviewed_target_or_new_validator_paths_changed'}
# Hold the original main exclusively and compare its bytes immediately before
# creating the pair; an intervening source edit refuses rather than overwrites.
$stream=[IO.File]::Open($main,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
  $actual=([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream))).Replace('-','').ToLowerInvariant()
  if($actual -cne $p.targetOriginal.sha256){throw 'canonical_original_changed_before_write'}
  [IO.File]::Copy($p.candidateCore.path,$core,$false)
  [IO.File]::Copy($p.candidateWrapper.path,$wrapper,$false)
  $bytes=[IO.File]::ReadAllBytes($p.canonicalCandidate.path)
  $stream.Position=0;$stream.SetLength($bytes.Length);$stream.Write($bytes,0,$bytes.Length);$stream.Flush()
}finally{$stream.Dispose()}
foreach($pair in @(@($main,$p.canonicalCandidate.sha256),@($core,$p.candidateCore.sha256),@($wrapper,$p.candidateWrapper.sha256))){if((Get-IntegrationHash $pair[0]) -cne $pair[1]){throw 'integrated_file_hash_mismatch'}}
& git -C $reviewRoot diff --check -- @relativePaths
if($LASTEXITCODE -ne 0){throw 'narrow_diff_check_failed'}
& git -C $reviewRoot add -- @relativePaths
if($LASTEXITCODE -ne 0){throw 'narrow_add_failed'}
# --only preserves unrelated staged changes and commits these exact paths.
& git -C $reviewRoot commit --only -m 'Resume canonical signing with authenticated proof admission' -- @relativePaths
if($LASTEXITCODE -ne 0){throw 'narrow_commit_failed'}
& git -C $reviewRoot show --stat --oneline HEAD -- @relativePaths
