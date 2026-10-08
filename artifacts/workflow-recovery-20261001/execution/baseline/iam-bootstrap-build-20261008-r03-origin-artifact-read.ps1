param([Parameter(Mandatory)][string]$TerminalMetadata)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$m=Get-Content -LiteralPath $TerminalMetadata -Raw|ConvertFrom-Json
if($m.id -cne 'f01d0efd-5d11-4854-80ec-ff26410d17dc' -or $m.status -cne 'SUCCESS' -or @($m.results.images).Count -ne 1){throw 'exact successful retained IAM build required'}
$digest=$m.results.images[0].digest
if($digest -notmatch '^sha256:[a-f0-9]{64}$'){throw 'native sole image digest required'}
$image="asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@$digest"
$prefix=Join-Path $PSScriptRoot 'iam-bootstrap-build-20261008-r03-origin-artifact'
if(Test-Path -LiteralPath "$prefix.json"){throw 'native artifact metadata already captured'}
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE;$oldContainerADC=$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS
try{
 $env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
 $env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'
 $out=@(& gcloud.cmd artifacts docker images describe $image --project=veyviz-staging --show-provenance --format=json --quiet 2> "$prefix.stderr.txt")
 $exit=$LASTEXITCODE
 [IO.File]::WriteAllText("$prefix.json",($out -join "`n")+"`n",[Text.UTF8Encoding]::new($false))
 @{path="$prefix.json";sha256=(Get-FileHash -LiteralPath "$prefix.json").Hash.ToLowerInvariant();exitCode=$exit;imageRef=$image;metadataOnly=$true;imageLayersDownloaded=0}|ConvertTo-Json -Compress
}finally{$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK;$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS=$oldContainerADC}
