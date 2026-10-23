param([Parameter(Mandatory=$true)][string]$ReviewedPacketSha256)
$ErrorActionPreference='Stop'
$packet=Join-Path $PSScriptRoot 'signing24-threefailed-diagnostic-root-review-DRAFT-20261006.json'
$config=Join-Path $PSScriptRoot 'signing24-threefailed-diagnostic-DRAFT-20261006.cloudbuild.json'
if ($ReviewedPacketSha256 -cne 'a184c3e9f11b7992babc70a84693febef509b61c37223d463de52adfd9497689' -or (Get-FileHash -LiteralPath $packet -Algorithm SHA256).Hash.ToLowerInvariant() -cne $ReviewedPacketSha256 -or (Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'a8495c957432bc930eece47bd319650b64745b84e9f97f66b8c099bc0edb5916') { throw 'exact_root_reviewed_diagnostic_packet_required' }
$out=Join-Path $PSScriptRoot 'signing24-threefailed-diagnostic-submitted-actual01-20261006.json'
if((Test-Path -LiteralPath $out) -or (Test-Path -LiteralPath "$out.stderr.txt")){throw 'diagnostic_attempt_already_submitted_or_ambiguous'}
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldOverride=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
  $env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'
  $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
  $text=& (Get-Command gcloud.ps1 -ErrorAction Stop).Source builds submit --no-source --project=veyviz-staging --region=asia-south1 --service-account=projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com "--config=$config" --async --format=json --quiet 2> "$out.stderr.txt"
  if($LASTEXITCODE -ne 0){throw 'diagnostic_submit_outcome_requires_native_readback_no_automatic_retry'}
  $document=($text -join "`n")|ConvertFrom-Json
  if(-not $document.id){throw 'diagnostic_submit_identity_missing_no_automatic_retry'}
  $stream=[IO.File]::Open($out,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($text -join "`n")+"`n");$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
  [pscustomobject]@{id=$document.id;nativeCapture=$out;diagnosticOnly=$true;expectedFinalExit=2}|ConvertTo-Json -Compress
}finally{$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldOverride}
