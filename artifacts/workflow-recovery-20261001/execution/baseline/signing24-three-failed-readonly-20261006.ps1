$ErrorActionPreference='Stop'
$statusPath=Join-Path $PSScriptRoot 'signing24-native-status-20261006-0820.json'
$failed=@(Get-Content -LiteralPath $statusPath -Raw|ConvertFrom-Json|Where-Object{$_.status -ceq 'FAILURE'})
if ($failed.Count -ne 3) { throw 'exact_failed_three_required' }
$jobDirectory='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2/artifacts/deploy/veyviz-staging-greenfield/customer-native-44d8dfb14df7-20261004-prep01/image-signing-builds/continuations/native-retained14-20261006-attempt03'
$jobs=@(Get-ChildItem -LiteralPath $jobDirectory -Filter '*.submitted.json' -File|ForEach-Object{Get-Content -LiteralPath $_.FullName -Raw|ConvertFrom-Json})
$gcloud=(Get-Command gcloud.ps1 -ErrorAction Stop).Source
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldOverride=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
  $env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'
  $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
  $summary=@()
  foreach($failure in $failed) {
    $job=@($jobs|Where-Object{$_.id -ceq $failure.id});if($job.Count -ne 1){throw 'failed_native_id_not_exactly_submitted'}
    $out=Join-Path $PSScriptRoot "signing24-threefailed-$($job[0].key)-actual-20261006.describe.json"
    if(Test-Path -LiteralPath $out){throw 'immutable_native_capture_already_exists'}
    $text=& $gcloud builds describe $failure.id --project=veyviz-staging --region=asia-south1 --format=json 2> "$out.stderr.txt"
    if($LASTEXITCODE -ne 0){throw 'authenticated_native_describe_failed'}
    $document=($text -join "`n")|ConvertFrom-Json
    if($document.id -cne $failure.id -or $document.projectId -cne 'veyviz-staging' -or $document.substitutions._IMAGE_REF -cne $job[0].record.imageRef){throw 'native_failed_job_image_binding_mismatch'}
    $stream=[IO.File]::Open($out,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try {$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($text -join "`n")+"`n");$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
    $summary += [pscustomobject]@{key=$job[0].key;id=$document.id;imageRef=$document.substitutions._IMAGE_REF;status=$document.status;failure=$document.failureInfo;failedSteps=@($document.steps|Where-Object{$_.status -ceq 'FAILURE'}|Select-Object id,status,exitCode);capture=$out;sha256=(Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant()}
  }
  $summary|ConvertTo-Json -Depth 8 -Compress
}finally{$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldOverride}
