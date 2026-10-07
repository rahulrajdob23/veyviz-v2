[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$PacketPath,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RootReviewedPacketSHA256,
 [switch]$Execute
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Import-Module Microsoft.PowerShell.Utility
function Hash([string]$Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Native([string]$File,[string[]]$Arguments,[string]$Capture=''){$result=@(& $File @Arguments);$code=$LASTEXITCODE;$text=($result -join "`n").Trim();if($Capture){[IO.File]::WriteAllText($Capture,$text+"`n",[Text.UTF8Encoding]::new($false))};if($code -ne 0){throw "native command failed: $File; capture retained"};$text}
if((Hash $PacketPath) -cne $RootReviewedPacketSHA256){throw 'reviewed packet changed'}
$p=Get-Content -LiteralPath $PacketPath -Raw|ConvertFrom-Json
if($p.futureAuthorizedBudgetPending.nativeBuildJobs -ne 1 -or $p.futureAuthorizedBudgetPending.affectedImages -ne 2 -or $p.futureAuthorizedBudgetPending.externalMirrors -ne 0 -or $p.futureAuthorizedBudgetPending.retainedImageBuilds -ne 0 -or $p.futureAuthorizedBudgetPending.retainedSigningJobs -ne 0 -or $p.futureAuthorizedBudgetPending.automaticRetries -ne 0){throw 'exact one-job two-image immutable budget required'}
if($p.sourceCommit -cne '42bde70332d7cf44d6a8b80dcdbe2a944c1de106' -or $p.ExpectedBuildImages -cne 'reports-service,web' -or $p.project -cne 'veyviz-staging' -or $p.region -cne 'asia-south1' -or $p.registry -cne 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz' -or $p.repositoryResource -cne 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2' -or $p.serviceAccount -cne 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'){throw 'exact reviewed joint Web/Reports target required'}
if($null -eq $p.releaseConfig -or $p.releaseConfig.digest -cne 'sha256:1c54b550f56996800a28b7b29ac81ddf283134ed2bf7489f8011eb1745b171a1'){throw 'canonical release config required'}
foreach($ref in @($p.config,$p.configSnapshot,$p.collector,$p.submissionGuard,$p.nativeExpectedRequest,$p.canonicalPlanner,$p.committedCloudBuild,$p.canonicalInputManifest,$p.canonicalOrchestrator,$p.canonicalWrapper,$p.sourceArchiveCustody.gcloudIgnore,$p.sourceArchiveCustody.dockerIgnore)+@($p.sourcePins)+@($p.buildGateCustody)){if((Hash $ref.path) -cne $ref.sha256){throw 'custody file changed'}}
foreach($entry in $p.releaseConfig.files){
 if($entry.path -ceq 'runtime-values-selection'){if($entry.sha256 -cne 'sha256:140bedbf9c3f6d56a9846d2ba7088798683f4da0c248231336e6a05679e4fdfe'){throw 'runtime selection changed'};continue}
 if($entry.path -match '(^external/|\.\.)' -or ('sha256:'+(Hash (Join-Path $p.repoRoot $entry.path))) -cne $entry.sha256){throw 'release config inventory changed'}
}
if((Native git @('-C',$p.repoRoot,'rev-parse','HEAD')) -cne $p.sourceCommit -or (Native git @('-C',$p.repoRoot,'status','--porcelain=v1','--untracked-files=all'))){throw 'exact clean integration source required'}
if((Native git @('-C',$p.repoRoot,'rev-parse',"$($p.sourceCommit)^{tree}")) -cne $p.sourceTree){throw 'exact source tree required'}
[void](Native git @('-C',$p.repoRoot,'merge-base','--is-ancestor',$p.sourceCommit,'origin/codex/release-v2'))
$arguments=@('builds','submit',$p.repositoryResource,'--project=veyviz-staging','--region=asia-south1',"--revision=$($p.sourceCommit)","--service-account=$($p.serviceAccount)","--config=$($p.config.path)","--substitutions=_REGISTRY=$($p.registry),_TAG=$($p.runId),_RELEASE_SERVICE_ACCOUNT=$($p.serviceAccount),_SOURCE_REVISION=$($p.sourceCommit),_RELEASE_CONFIG_DIGEST=$($p.releaseConfig.digest),_CACHE_TAG=buildcache",'--async','--format=json','--quiet')
if(-not $Execute){@{preparedOnly=$true;source=$p.sourceCommit;build=@('reports-service','web');canonicalSteps=4;retainedSigningJobs=0;arguments=$arguments}|ConvertTo-Json -Depth 5;return}
$attempt=Join-Path $p.repoRoot "artifacts/deploy/veyviz-staging-greenfield/$($p.runId)"
if(Test-Path -LiteralPath $attempt){throw 'attempt exists: read saved native ID; never resubmit'}
$credentialPath='C:/secure/veyviz-staging-terraform-sa.json'
$credential=Get-Content -LiteralPath $credentialPath -Raw|ConvertFrom-Json
if($credential.project_id -cne 'veyviz-staging' -or $credential.type -cne 'service_account'){throw 'existing staging operator credential required'}
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
 $env:GOOGLE_APPLICATION_CREDENTIALS=$credentialPath;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath
 if((Native gcloud.cmd @('projects','describe','veyviz-staging','--format=value(projectNumber)','--quiet')) -cne '687844045024'){throw 'authenticated staging mapping required'}
 $remote=Native git @('-C',$p.repoRoot,'ls-remote','origin','refs/heads/codex/release-v2')
 if(($remote -split '\s+')[0] -cne $p.sourceCommit){throw 'exact published release commit changed'}
 $tf=Join-Path $p.repoRoot 'deploy/terraform/envs/prod'
 if((Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_service_account_resource')) -cne $p.serviceAccount){throw 'existing canonical release identity output required'}
 if((Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_source_staging_dir')) -cne 'gs://veyviz-staging-cloudbuild-release-source/source'){throw 'existing canonical source staging output required'}
 New-Item -ItemType Directory -Path $attempt|Out-Null
 Copy-Item -LiteralPath $PacketPath -Destination (Join-Path $attempt 'admission.json')
 [IO.File]::WriteAllText((Join-Path $attempt 'submitted-arguments.json'),($arguments|ConvertTo-Json)+"`n",[Text.UTF8Encoding]::new($false))
 # An unknown submission outcome leaves this attempt occupied: no automatic retry.
 $submitted=Native gcloud.cmd $arguments (Join-Path $attempt 'submit-native.json')
 $job=$submitted|ConvertFrom-Json
 if($job.id -notmatch '^[a-f0-9-]{36}
 $expected=Get-Content -LiteralPath $p.nativeExpectedRequest.path -Raw|ConvertFrom-Json
 if($job.projectId -cne $p.project -or $job.serviceAccount -cne $p.serviceAccount -or
    $job.source.connectedRepository.repository -cne $p.repositoryResource -or $job.source.connectedRepository.revision -cne $p.sourceCommit){throw 'native target/source mismatch; attempt occupied, never resubmit'}
 foreach($key in @('_REGISTRY','_TAG','_RELEASE_SERVICE_ACCOUNT','_SOURCE_REVISION','_RELEASE_CONFIG_DIGEST','_CACHE_TAG')){
  if($job.substitutions.PSObject.Properties[$key].Value -cne $expected.substitutions.PSObject.Properties[$key].Value){throw 'native substitution mismatch; attempt occupied, never resubmit'}
 }
 if(@($job.steps).Count -ne 4 -or @($job.images).Count -ne 2 -or $job.images[0] -cne $expected.images[0] -or $job.images[1] -cne $expected.images[1]){throw 'native exact two-image scope mismatch; attempt occupied, never resubmit'}
 if($job.timeout -cne $expected.timeout){throw 'native timeout changed; attempt occupied, never resubmit'}
 foreach($field in $expected.options.PSObject.Properties){if((ConvertTo-Json -InputObject $job.options.PSObject.Properties[$field.Name].Value -Compress -Depth 100) -cne (ConvertTo-Json -InputObject $field.Value -Compress -Depth 100)){throw 'native options changed; attempt occupied, never resubmit'}}
 for($i=0;$i -lt 4;$i++){
  foreach($field in $expected.steps[$i].PSObject.Properties){
   if((ConvertTo-Json -InputObject $job.steps[$i].PSObject.Properties[$field.Name].Value -Compress -Depth 100) -cne
      (ConvertTo-Json -InputObject $field.Value -Compress -Depth 100)){throw 'native retained-step mismatch; attempt occupied, never resubmit'}
  }
 }
 Write-Output "One joint Web/Reports build submitted: $($job.id). Capture digest/security/provenance before any replacement."
} finally {$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK}
){throw 'native ID missing; inspect attempt, never resubmit'}
 [IO.File]::WriteAllText((Join-Path $attempt 'native-job-id.txt'),$job.id+"`n",[Text.UTF8Encoding]::new($false))
 $expected=Get-Content -LiteralPath $p.nativeExpectedRequest.path -Raw|ConvertFrom-Json
 if($job.projectId -cne $p.project -or $job.serviceAccount -cne $p.serviceAccount -or
    $job.source.connectedRepository.repository -cne $p.repositoryResource -or $job.source.connectedRepository.revision -cne $p.sourceCommit){throw 'native target/source mismatch; attempt occupied, never resubmit'}
 foreach($key in @('_REGISTRY','_TAG','_RELEASE_SERVICE_ACCOUNT','_SOURCE_REVISION','_RELEASE_CONFIG_DIGEST','_CACHE_TAG')){
  if($job.substitutions.PSObject.Properties[$key].Value -cne $expected.substitutions.PSObject.Properties[$key].Value){throw 'native substitution mismatch; attempt occupied, never resubmit'}
 }
 if(@($job.steps).Count -ne 4 -or @($job.images).Count -ne 2 -or $job.images[0] -cne $expected.images[0] -or $job.images[1] -cne $expected.images[1]){throw 'native exact two-image scope mismatch; attempt occupied, never resubmit'}
 for($i=0;$i -lt 4;$i++){
  foreach($field in $expected.steps[$i].PSObject.Properties){
   if((ConvertTo-Json -InputObject $job.steps[$i].PSObject.Properties[$field.Name].Value -Compress -Depth 100) -cne
      (ConvertTo-Json -InputObject $field.Value -Compress -Depth 100)){throw 'native retained-step mismatch; attempt occupied, never resubmit'}
  }
 }
 Write-Output "One joint Web/Reports build submitted: $($job.id). Capture digest/security/provenance before any replacement."
} finally {$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK}
