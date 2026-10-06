# ROOT ONLY after shared business lease is closed. Actual isolated candidate main+cold; no staging/shared KC mutation.
$ErrorActionPreference='Stop'
$dir='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\baseline'
$packetPath=Join-Path $dir 'keycloak-2675-isolated-compat-preparation-20261006.json'
if((Get-FileHash -LiteralPath $packetPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne '421246fb440a686e324675fe3a460c12f4b760462ed065a71ece4735593b2651'){throw 'reviewed_compat_packet_changed'}
$p=Get-Content -LiteralPath $packetPath -Raw|ConvertFrom-Json
foreach($pin in @($p.nativeOriginBuild)+@($p.helpers)+@($p.dependencies)+@($p.historicalHarness)){
 if((Get-FileHash -LiteralPath $pin.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $pin.sha256){throw ('compatibility_consumed_source_changed:'+ $pin.path)}
}
$oldGate=$env:VYVIZ_NATIVE_KEYCLOAK_RUN_GATE
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS
$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
 $env:VYVIZ_NATIVE_KEYCLOAK_RUN_GATE='ready'
 $env:GOOGLE_APPLICATION_CREDENTIALS='C:\secure\veyviz-staging-terraform-sa.json'
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
 # The reused runner checks host/VM memory before its own Docker create; it generates secrets in child env only.
 $runtimeOutput=& node --max-old-space-size=100 (Join-Path $dir 'keycloak-2675-isolated-runtime-20261006.cjs')
 if($LASTEXITCODE -ne 0){throw 'actual_candidate_main_failed; own runner stopped its container and preserved receipt; inspect before continuation'}
 $result=($runtimeOutput -join "`n")|ConvertFrom-Json
 if($result.completed -ne $true -or $result.containerStopped -ne $true){throw 'actual_candidate_main_not_closed'}
 $runtimePath=Join-Path $dir $result.receipt
 $warm=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
 if($warm.imageDigest -cne 'sha256:a8ef580d1b49bab60215a97131248447a720cec14e1c9e4b9789cfb1b47ea45f' -or $warm.runId -notmatch '^[a-f0-9-]{36}$'){throw 'actual_new_candidate_receipt_identity_mismatch'}
 $main=@(Get-ChildItem -LiteralPath $dir -File -Filter ("customer-native-policy-keycloak-*-$($warm.runId).json"))
 if($main.Count -ne 1){throw 'exact_owned_new_main_receipt_required'}
 $coldOutput=& node --max-old-space-size=128 (Join-Path $dir 'keycloak-2675-isolated-cold-20261006.cjs') $main[0].FullName $runtimePath
 if($LASTEXITCODE -ne 0){throw 'actual_candidate_cold_failed; inspect retained stopped-owner receipt'}
 $cold=($coldOutput -join "`n")|ConvertFrom-Json
 if($cold.status -cne 'pass' -or $cold.stopped -ne $true){throw 'actual_candidate_cold_not_closed'}
 Write-Output ($runtimeOutput -join "`n")
 Write-Output ($coldOutput -join "`n")
}finally{
 $env:VYVIZ_NATIVE_KEYCLOAK_RUN_GATE=$oldGate
 $env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK
}
