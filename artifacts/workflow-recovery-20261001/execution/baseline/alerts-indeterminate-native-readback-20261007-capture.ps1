[CmdletBinding()]
param([ValidatePattern('^[0-9]{2}$')][string]$Attempt='01')
$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Utility
$base=Join-Path $PSScriptRoot "alerts-indeterminate-native-readback-20261007-describe$Attempt.json"
if(Test-Path -LiteralPath $base){throw 'immutable native capture exists'}
$credentialPath='C:/secure/veyviz-staging-terraform-sa.json'
$credential=Get-Content -LiteralPath $credentialPath -Raw|ConvertFrom-Json
if($credential.project_id -cne 'veyviz-staging' -or $credential.type -cne 'service_account'){throw 'known staging credential required'}
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
 $env:GOOGLE_APPLICATION_CREDENTIALS=$credentialPath;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath
 $result=@(& gcloud.cmd builds describe 6ffc2322-7c58-4e2e-a999-3db7a73b9f6b --project=veyviz-staging --region=asia-south1 --format=json --quiet 2> "$base.stderr.txt")
 $code=$LASTEXITCODE
 [IO.File]::WriteAllText($base,($result -join "`n")+"`n",[Text.UTF8Encoding]::new($false))
 if($code -ne 0){throw 'native readonly describe failed; capture retained'}
 $build=Get-Content -LiteralPath $base -Raw|ConvertFrom-Json
 if($build.id -cne '6ffc2322-7c58-4e2e-a999-3db7a73b9f6b' -or $build.projectId -cne 'veyviz-staging'){throw 'native build identity mismatch'}
 @{readOnly=$true;status=$build.status;buildId=$build.id;nativePath=$base;nativeSHA256=(Get-FileHash -LiteralPath $base).Hash.ToLowerInvariant();steps=@($build.steps|ForEach-Object{@{id=$_.id;status=$_.status}})}|ConvertTo-Json -Depth 5 -Compress
}finally{$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK}
