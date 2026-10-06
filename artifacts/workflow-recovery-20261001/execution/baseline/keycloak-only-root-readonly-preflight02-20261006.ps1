[CmdletBinding()]
param([ValidateSet('keycloak')][string]$ExpectedBuildImages='keycloak',[switch]$VerifyRegistryDigests)
$ErrorActionPreference='Stop'
$repo='C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2'
$leaves='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\baseline'
$target='17e46f626cc6fe1300b855ea3a6bfd39c5b34272'
$pins=@{
  'keycloak-only-native-origin-baseline02-20261006.json'='3f3ce496a20854caf941a9d53005200dea7f9f159149ea1819825d587946a0e0'
  'keycloak-only-source-selection02-20261006.json'='ab87b36565af8c60bd870e0d8b9fc1287de64429fa87cbfe0f2bfbc0c5199034'
  'keycloak-only-canonical-cloudbuild02-20261006.yaml'='ae734c4291f7074e59171374605296068faf84d49ac3e16721bbe72ab9dd5f9c'
}
foreach($pin in $pins.GetEnumerator()) {if((Get-FileHash -LiteralPath (Join-Path $leaves $pin.Key) -Algorithm SHA256).Hash.ToLowerInvariant() -cne $pin.Value){throw ('evidence_pin_mismatch:'+ $pin.Key)}}
if((& git -C $repo rev-parse HEAD).Trim() -cne $target -or (& git -C $repo status --porcelain)){throw 'exact_clean_source_required'}
$planner=Join-Path $repo 'tools\deploy\compute-image-build-set.mjs'
if((Get-FileHash -LiteralPath $planner -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'dbcdff48a90b03e0c257bfbab3431574163629e977544caa35c201e12f1dc83b'){throw 'canonical_planner_pin_mismatch'}
$plan=Get-Content -LiteralPath (Join-Path $leaves 'keycloak-only-source-selection02-20261006.json') -Raw | ConvertFrom-Json
if($plan.fullRebuild -or ($plan.build -join ',') -cne $ExpectedBuildImages -or @($plan.reuse).Count -ne 26){throw 'ExpectedBuildImages differs; no build submitted'}
if($VerifyRegistryDigests){
  $fresh=Join-Path $leaves ('keycloak-only-registry-selection-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'.json')
  $oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS
  $oldCloudSDKCredential=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
  try {
    $env:GOOGLE_APPLICATION_CREDENTIALS='C:\secure\veyviz-staging-terraform-sa.json'
    $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
    & node --max-old-space-size=100 $planner --baseline (Join-Path $leaves 'keycloak-only-native-origin-baseline02-20261006.json') --target $target --out $fresh --verify-digests
    if($LASTEXITCODE -ne 0){throw 'canonical_registry_planner_failed; no build submitted'}
    $readback=Get-Content -LiteralPath $fresh -Raw | ConvertFrom-Json
    if($readback.fullRebuild -or ($readback.build -join ',') -cne $ExpectedBuildImages -or @($readback.reuse).Count -ne 26){throw 'actual_registry_selection_changed; no build submitted'}
  }finally{$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldCloudSDKCredential}
}
Write-Output 'SOURCE SELECTION: keycloak only; 26 genuine image origins preserved. No Cloud Build submitted.'
Write-Output 'BUILD ADMISSION BLOCKED: canonical route has no pinned recorded-baseline input and unconditionally submits external mirror build. Root must review a narrow admission route before submission.'
