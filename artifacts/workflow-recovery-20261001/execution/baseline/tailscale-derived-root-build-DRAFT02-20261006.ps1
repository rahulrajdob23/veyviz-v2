# ROOT ONLY: prepared, never executed. Requires reviewed source publication and
# a NEW root-reviewed baseline leaf; the preserved DRAFT remains rootReviewed=false.
param(
  [Parameter(Mandatory=$true)][string]$PublishedCommit,
  [Parameter(Mandatory=$true)][string]$ApprovedBaselinePath,
  [Parameter(Mandatory=$true)][string]$ApprovedBaselineSha256,
  [string]$RunId='customer-native-tailscale-derived-20261006-review01'
)
$ErrorActionPreference='Stop'
$reviewRoot='C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2'
function Get-PreparedHash([string]$Path){$s=[IO.File]::OpenRead($Path);try{return ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($s))).Replace('-','').ToLowerInvariant()}finally{$s.Dispose()}}
$packetPath=Join-Path $PSScriptRoot 'tailscale-derived-source-build-packet02-20261006.json'
if((Get-PreparedHash $packetPath) -cne '8adac6e80f249386f765d60e7283f5f0ca96a654aadcc91688859e44caefd907'){throw 'reviewed_derived_source_packet_changed'}
$packet=Get-Content -LiteralPath $packetPath -Raw|ConvertFrom-Json
foreach($pin in @($packet.sourceChanges)){if((Get-PreparedHash $pin.path) -cne $pin.sha256){throw 'derived_reviewed_source_changed'}}
if($PublishedCommit -notmatch '^[a-f0-9]{40}$'){throw 'explicit_published_source_commit_required'}
$head=& git -C $reviewRoot rev-parse HEAD
if($LASTEXITCODE -ne 0 -or $head -cne $PublishedCommit){throw 'published_commit_not_current_executor'}
$dirty=& git -C $reviewRoot status --porcelain=v1
if($LASTEXITCODE -ne 0 -or $dirty){throw 'derived_source_requires_clean_commit'}
if($ApprovedBaselineSha256 -notmatch '^[a-f0-9]{64}$' -or (Get-PreparedHash $ApprovedBaselinePath) -cne $ApprovedBaselineSha256){throw 'approved_baseline_pin_changed'}
$approved=Get-Content -LiteralPath $ApprovedBaselinePath -Raw|ConvertFrom-Json
if($approved.rootReviewed -ne $true -or $approved.project -cne 'veyviz-staging' -or $approved.region -cne 'asia-south1'){throw 'root_reviewed_baseline_required'}
# The canonical -RequirePushed check still authenticates the declared remote,
# upstream reachability and exact admitted source before this paid submission.
& (Join-Path $reviewRoot 'tools\deploy\invoke-veyviz-staging-deploy.ps1') `
  -Phase Builds -RunId $RunId -BuildTag $RunId `
  -DerivedSupportImages 'tailscale-operator,tailscale-proxy' `
  -DerivedSupportBaselinePath $ApprovedBaselinePath -DerivedSupportBaselineSha256 $ApprovedBaselineSha256 `
  -SourceRepositoryResource projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2 `
  -Execute
