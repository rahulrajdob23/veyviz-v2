$ErrorActionPreference='Stop'
$priorADC=$env:GOOGLE_APPLICATION_CREDENTIALS
$priorSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
 $env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
 $raw=& gcloud sql instances describe veyviz-veyviz-staging-keycloak-pg --project=veyviz-staging --format='json(databaseVersion,settings.databaseFlags,settings.availabilityType)'
 if($LASTEXITCODE -ne 0){throw 'readonly_database_config_failed'}
 $dto=($raw -join "`n")|ConvertFrom-Json
 if($dto.databaseVersion -cne 'POSTGRES_16'){throw 'deployed_database_engine_changed'}
 $result=[ordered]@{kind='keycloak-upgrade-deployed-database-readonly';capturedUtc=[DateTime]::UtcNow.ToString('o');project='veyviz-staging';instance='veyviz-veyviz-staging-keycloak-pg';databaseVersion=$dto.databaseVersion;databaseFlags=@($dto.settings.databaseFlags);availabilityType=$dto.settings.availabilityType;databaseWrites=0}
 $out=Join-Path $PSScriptRoot 'keycloak-upgrade-db-readonly-20261007.json'
 if(Test-Path -LiteralPath $out){throw 'immutable_readonly_receipt_exists'}
 $result|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $out -Encoding UTF8
 $result|ConvertTo-Json -Depth 5 -Compress
}finally{
 $env:GOOGLE_APPLICATION_CREDENTIALS=$priorADC
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$priorSDK
}
