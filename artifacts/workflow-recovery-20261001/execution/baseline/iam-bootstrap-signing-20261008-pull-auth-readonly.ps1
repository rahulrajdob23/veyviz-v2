$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'
$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'
$taskCredential=Get-Content -LiteralPath $env:GOOGLE_APPLICATION_CREDENTIALS -Raw|ConvertFrom-Json
if($taskCredential.project_id -cne 'veyviz-staging' -or $taskCredential.type -cne 'service_account'){throw 'existing_staging_ADC_required'}
$taskConfig=Get-Content -LiteralPath (Join-Path $env:USERPROFILE '.docker/config.json') -Raw|ConvertFrom-Json
$taskHost='asia-south1-docker.pkg.dev'
if(-not $taskConfig.PSObject.Properties['credHelpers'] -or -not $taskConfig.credHelpers.PSObject.Properties[$taskHost]){throw 'existing_registry_credential_helper_missing_no_configuration_write'}
$taskHelperName=$taskConfig.credHelpers.PSObject.Properties[$taskHost].Value
if($taskHelperName -cne 'gcloud'){throw 'existing_reviewed_gcloud_registry_helper_required'}
$taskHelper=Get-Command docker-credential-gcloud.cmd -ErrorAction Stop
$taskPrevious=$ErrorActionPreference
try{$ErrorActionPreference='Continue';$taskRaw=@($taskHost|& $taskHelper.Source get 2> $null);$taskExit=$LASTEXITCODE}finally{$ErrorActionPreference=$taskPrevious}
if($taskExit -ne 0){throw 'existing_registry_helper_read_failed_no_repair'}
$taskPrivate=($taskRaw -join "`n")|ConvertFrom-Json
if(-not $taskPrivate.PSObject.Properties['Secret'] -or [string]::IsNullOrWhiteSpace([string]$taskPrivate.Secret)){throw 'existing_registry_helper_credential_unavailable'}
$taskPrivate=$null;$taskRaw=$null;$taskCredential=$null;$taskConfig=$null
$taskSafe=@{checkedAtUtc=[DateTime]::UtcNow.ToString('o');registry=$taskHost;existingHelper=$taskHelperName;privateCredentialReturned=$true;rawCredentialPrintedOrSaved=$false;configurationWrites=0;imagePulls=0}
$taskPath=Join-Path $PSScriptRoot 'iam-bootstrap-signing-20261008-pull-auth-readonly.actual.json'
$taskStream=[IO.File]::Open($taskPath,[IO.FileMode]::CreateNew)
try{$taskBytes=[Text.UTF8Encoding]::new($false).GetBytes(($taskSafe|ConvertTo-Json)+"`n");$taskStream.Write($taskBytes,0,$taskBytes.Length)}finally{$taskStream.Dispose()}
$taskSafe|ConvertTo-Json -Compress
