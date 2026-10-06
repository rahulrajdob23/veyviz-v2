# ROOT ONLY, after exact native Keycloak capture and local three-replacement finalization review.
param(
 [Parameter(Mandatory=$true)][string]$ApprovedContinuationPath,
 [Parameter(Mandatory=$true)][string]$ApprovedContinuationSha256,
 [Parameter(Mandatory=$true)][string]$SigningAttemptId
)
$ErrorActionPreference='Stop'
if($ApprovedContinuationSha256 -notmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $ApprovedContinuationPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $ApprovedContinuationSha256){throw 'root_reviewed_continuation_pin_required'}
$c=Get-Content -LiteralPath $ApprovedContinuationPath -Raw|ConvertFrom-Json
if($c.rootReviewed -ne $true -or $c.submissionReady -ne $true -or $c.pendingKeycloakReplacement -or @($c.replacements).Count -ne 3 -or @($c.effectiveRecords).Count -ne 38 -or ($c.replacements.key|Sort-Object) -join ',' -cne 'keycloak,tailscale-operator,tailscale-proxy'){throw 'final_three_native_replacements_and_root_admission_required'}
& 'C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2\tools\deploy\invoke-veyviz-staging-deploy.ps1' `
 -Phase Signing `
 -RunId 'customer-native-44d8dfb14df7-20261004-prep01' `
 -SigningContinuationPath $ApprovedContinuationPath `
 -SigningContinuationSha256 $ApprovedContinuationSha256 `
 -SigningAttemptId $SigningAttemptId `
 -GoogleCredentialsPath 'C:\secure\veyviz-staging-terraform-sa.json' `
 -Execute
