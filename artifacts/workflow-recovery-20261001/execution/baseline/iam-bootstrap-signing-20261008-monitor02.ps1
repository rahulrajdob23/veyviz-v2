$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$taskPrevious=Get-ChildItem -LiteralPath $PSScriptRoot -Filter 'iam-bootstrap-signing-20261008-terminal-*.json' | Where-Object {$_.Name -match 'terminal-\d{8}T\d{9}Z\.json$'} | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
if($taskPrevious){$taskElapsed=([DateTime]::UtcNow-$taskPrevious.LastWriteTimeUtc).TotalSeconds;if($taskElapsed -lt 45){@{apiCallSkipped=$true;remainingIntervalSeconds=[math]::Ceiling(45-$taskElapsed);minimumUnchangedPollIntervalSeconds=45}|ConvertTo-Json -Compress;return}}
$job='02230c21-c636-404f-815c-4e9f6f2f9d61'
$stamp=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
$prefix=Join-Path $PSScriptRoot "iam-bootstrap-signing-20261008-terminal-$stamp"
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS
$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
$oldContainerADC=$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS
try{
 $env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
 $env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'
 $output=@(& gcloud.cmd builds describe $job --project=veyviz-staging --region=asia-south1 --format=json --quiet 2> "$prefix.stderr.txt")
 $exit=$LASTEXITCODE
 [IO.File]::WriteAllText("$prefix.json",($output -join "`n")+"`n",[Text.UTF8Encoding]::new($false))
 if($exit -ne 0){throw 'retained build describe failed; private captured output retained'}
 $metadata=($output -join "`n")|ConvertFrom-Json
 @{id=$metadata.id;status=$metadata.status;path="$prefix.json";sha256=(Get-FileHash -LiteralPath "$prefix.json").Hash.ToLowerInvariant();observedAtUtc=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json -Compress
}finally{
 $env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK
 $env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS=$oldContainerADC
}
