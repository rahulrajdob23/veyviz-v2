param([Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9-]{36}$')][string]$BuildId,[Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9_-]+$')][string]$CapturePrefix)
$ErrorActionPreference='Stop'
$packetPath=Join-Path $PSScriptRoot 'signing24-threefailed-diagnostic-root-review-DRAFT-20261006.json'
if((Get-FileHash -LiteralPath $packetPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'a184c3e9f11b7992babc70a84693febef509b61c37223d463de52adfd9497689'){throw 'diagnostic_packet_changed'}
$packet=Get-Content -LiteralPath $packetPath -Raw|ConvertFrom-Json
$directory=Join-Path $PSScriptRoot $CapturePrefix
if(Test-Path -LiteralPath $directory){throw 'diagnostic_capture_prefix_exists_choose_new_prefix'}
$null=New-Item -ItemType Directory -Path $directory
function Save-NativeJson([string[]]$Arguments,[string]$Path){
  $text=& $script:gcloud @Arguments 2> "$Path.stderr.txt"
  if($LASTEXITCODE -ne 0){throw 'diagnostic_authenticated_read_failed'}
  [IO.File]::WriteAllText($Path,($text -join "`n")+"`n",[Text.UTF8Encoding]::new($false))
  return (($text -join "`n")|ConvertFrom-Json)
}
function Get-Pin([string]$Path){return [pscustomobject]@{path=$Path;sha256=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}}
$gcloud=(Get-Command gcloud.ps1 -ErrorAction Stop).Source
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldOverride=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try{
  $env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json';$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS
  $buildPath=Join-Path $directory 'diagnostic-native-build.json'
  $native=Save-NativeJson @('builds','describe',$BuildId,'--project=veyviz-staging','--region=asia-south1','--format=json') $buildPath
  if($native.id -cne $BuildId -or $native.projectId -cne 'veyviz-staging' -or $native.serviceAccount -cne $packet.serviceAccount -or $native.status -cne 'FAILURE'){throw 'diagnostic_native_identity_or_terminal_status_required'}
  $last=@($native.steps|Where-Object{$_.id -ceq 'diagnostic-only-final-refusal'})
  if($last.Count -ne 1 -or $last[0].status -cne 'FAILURE' -or $last[0].exitCode -ne 2){throw 'diagnostic_final_refusal_not_reached_reports_may_be_incomplete'}
  $reports=@()
  foreach($image in $packet.images){
    $export=@($native.steps|Where-Object{$_.id -ceq ($image.key+'.export-vulnerability-evidence')})
    if($export.Count -ne 1 -or $export[0].status -cne 'SUCCESS'){throw 'diagnostic_report_export_not_success'}
    $uri=$image.reportUri.Replace('${BUILD_ID}',$BuildId)
    $metadataPath=Join-Path $directory ($image.key+'.object.json')
    $metadata=Save-NativeJson @('storage','objects','describe',$uri,'--format=json') $metadataPath
    if([string]$metadata.generation -notmatch '^\d+$' -or -not $metadata.md5_hash -or $metadata.bucket -cne 'veyviz-staging-release-evidence' -or ('gs://'+$metadata.bucket+'/'+$metadata.name) -cne $uri){throw 'diagnostic_authenticated_generation_identity_missing'}
    $contentPath=Join-Path $directory ($image.key+'.vulnerabilities.json')
    $null=& $gcloud storage cp "$uri#$($metadata.generation)" $contentPath --quiet 2> "$contentPath.stderr.txt"
    if($LASTEXITCODE -ne 0){throw 'diagnostic_generation_locked_download_failed'}
    $stream=[IO.File]::OpenRead($contentPath);try{$md5=[Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($stream))}finally{$stream.Dispose()}
    if($md5 -cne $metadata.md5_hash){throw 'diagnostic_authenticated_object_md5_mismatch'}
    $reports+=[pscustomobject]@{key=$image.key;imageRef=$image.imageRef;originalFailedBuildId=$image.originalFailedBuildId;uri=$uri;generation=[string]$metadata.generation;md5=$md5;metadata=(Get-Pin $metadataPath);content=(Get-Pin $contentPath)}
  }
  $manifest=[pscustomobject]@{schema=1;diagnosticOnly=$true;buildId=$BuildId;packet=(Get-Pin $packetPath);nativeBuild=(Get-Pin $buildPath);reports=$reports;releaseAcceptance=$false}
  $out=Join-Path $directory 'authenticated-report-captures.json'
  [IO.File]::WriteAllText($out,($manifest|ConvertTo-Json -Depth 12)+"`n",[Text.UTF8Encoding]::new($false))
  [pscustomobject]@{captureManifest=$out;sha256=(Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant();readOnly=$true;downloads=3}|ConvertTo-Json -Compress
}finally{$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldOverride}
